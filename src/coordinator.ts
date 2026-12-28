import type { ElectronBrowserWindow, ElectronIpcRenderer, ElectronRemote } from "./electron_api";
import type { PeerBus } from "./peer_bus";
import { sanitize_shared_settings } from "./settings_schema";
import { save_shared_settings } from "./settings_store";
import { focused_peer, pick_configured_target, pick_switch_target } from "./switch_cycle";
import { build_tray_menu_model, format_tooltip } from "./tray_menu";
import { TrayController } from "./tray_controller";
import type {
	BusMessage,
	OpenVaultOption,
	PeerState,
	SharedSettings,
	SwitchLayoutState,
	VaultSettings,
	WindowBounds,
	WorkspaceState,
} from "./types";
import {
	is_peer_hidden,
	plan_hide_all,
	sort_hidden_lifo,
} from "./visibility";
import type { WindowManager } from "./window_manager";

const DISCOVERY_SETTLE_MS = 350;
const RECONCILE_INTERVAL_MS = 3000;
const RECONCILE_AFTER_BYE_MS = 120;
const PENDING_OPEN_TIMEOUT_MS = 4000;

function basename_of_vault_path(vault_path: string): string {
	const parts = vault_path.split(/[\\/]+/).filter((part) => part.length > 0);
	return parts[parts.length - 1] ?? vault_path;
}

export interface CoordinatorOptions {
	remote: ElectronRemote;
	ipc: ElectronIpcRenderer;
	bus: PeerBus;
	window_manager: WindowManager;
	shared_settings_base_dir: string;
	initial_shared_settings: SharedSettings;
	notify: (message: string) => void;
	clock?: () => number;
	get_workspace_state?: () => WorkspaceState;
	apply_workspace_state?: (state: WorkspaceState) => void;
}

export class Coordinator {
	private readonly remote: ElectronRemote;
	private readonly ipc: ElectronIpcRenderer;
	private readonly bus: PeerBus;
	private readonly window_manager: WindowManager;
	private readonly base_dir: string;
	private readonly notify: (message: string) => void;
	private readonly clock: () => number;
	private readonly get_workspace_state: () => WorkspaceState;
	private readonly apply_workspace_state: ((state: WorkspaceState) => void) | undefined;
	private shared_settings: SharedSettings;
	private own_state: PeerState;
	private workspace_state: WorkspaceState;
	private readonly peers = new Map<number, PeerState>();
	private readonly self_id: number;
	private is_leader = false;
	private discovery_complete = false;
	private disposed = false;
	private settle_timer: number | null = null;
	private reconcile_timer: number | null = null;
	private reconcile_interval: number | null = null;
	private pending_open: {
		path: string;
		switch_action: { source_window_id: number; layout: SwitchLayoutState } | null;
		timer: number;
	} | null = null;
	private readonly registered_hotkeys = new Set<string>();
	private hotkey_signature: string | null = null;
	private readonly tray: TrayController;

	/**
	 * 页面重载（命令面板的「重新加载 Obsidian」走 window.location.reload）不会调用插件 onunload，
	 * 但会派发 pagehide：在这里主动释放 leader 托盘与快捷键，避免旧托盘留在主进程里、重载后又建一个。
	 */
	private readonly handle_pagehide = (): void => {
		this.dispose();
	};

	constructor(options: CoordinatorOptions) {
		this.remote = options.remote;
		this.ipc = options.ipc;
		this.bus = options.bus;
		this.window_manager = options.window_manager;
		this.base_dir = options.shared_settings_base_dir;
		this.notify = options.notify;
		this.clock = options.clock ?? (() => Date.now());
		this.get_workspace_state = options.get_workspace_state ?? (() => ({ leftCollapsed: false, rightCollapsed: false }));
		this.apply_workspace_state = options.apply_workspace_state;
		this.shared_settings = sanitize_shared_settings(options.initial_shared_settings);
		this.workspace_state = this.get_workspace_state();
		this.own_state = this.own_peer_state();
		this.self_id = this.own_state.windowId;
		this.tray = new TrayController({
			remote: this.remote,
			on_toggle: () => this.toggle_windows(),
			on_show_all: () => this.show_all_windows(),
			on_hide_all: () => this.hide_all_windows(),
			on_activate: (window_id) => this.switch_to_window_from_current(window_id),
			on_open_vault: (vault_path) => this.open_vault_from_menu(vault_path),
			on_quit_vault: (window_id) => this.quit_vault_peer(window_id),
			on_relaunch: () => this.relaunch_app(),
			on_quit: () => this.quit_app(),
			on_error: (message) => this.notify(message),
		});
	}

	start(): void {
		this.bus.start();
		this.window_manager.start();
		window.addEventListener?.("pagehide", this.handle_pagehide);
		this.bus.broadcast_state("hello", this.own_peer_state());
		this.settle_timer = window.setTimeout(() => {
			this.settle_timer = null;
			this.discovery_complete = true;
			this.reconcile();
		}, DISCOVERY_SETTLE_MS);
		this.reconcile_interval = window.setInterval(() => {
			this.reconcile();
		}, RECONCILE_INTERVAL_MS);
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		window.removeEventListener?.("pagehide", this.handle_pagehide);
		if (this.settle_timer !== null) window.clearTimeout(this.settle_timer);
		if (this.reconcile_timer !== null) window.clearTimeout(this.reconcile_timer);
		if (this.reconcile_interval !== null) window.clearInterval(this.reconcile_interval);
		this.clear_pending_open();
		this.settle_timer = null;
		this.reconcile_timer = null;
		this.reconcile_interval = null;
		if (this.is_leader) {
			this.is_leader = false;
			this.tray.destroy();
			this.unregister_hotkeys();
		}
		this.bus.broadcast({ type: "bye" });
		this.bus.stop();
		this.tray.destroy();
	}

	apply_vault_settings(settings: VaultSettings): void {
		this.window_manager.set_hide_taskbar(settings.hideTaskbarIcon);
		this.window_manager.set_close_to_tray(settings.closeToTray);
	}

	private own_peer_state(): PeerState {
		return {
			...this.window_manager.get_state(),
			leftCollapsed: this.workspace_state.leftCollapsed,
			rightCollapsed: this.workspace_state.rightCollapsed,
		};
	}

	update_workspace_state(state: WorkspaceState): void {
		if (this.disposed) return;
		const left_collapsed = state.leftCollapsed === true;
		const right_collapsed = state.rightCollapsed === true;
		if (
			this.workspace_state.leftCollapsed === left_collapsed &&
			this.workspace_state.rightCollapsed === right_collapsed
		) {
			return;
		}
		this.workspace_state = { leftCollapsed: left_collapsed, rightCollapsed: right_collapsed };
		this.own_state = this.own_peer_state();
		this.bus.broadcast_state("presence", this.own_state);
		if (this.is_leader) this.render_tray();
	}

	handle_own_state_change(state: PeerState): void {
		if (this.disposed) return;
		this.own_state = {
			...state,
			leftCollapsed: this.workspace_state.leftCollapsed,
			rightCollapsed: this.workspace_state.rightCollapsed,
		};
		this.bus.broadcast_state("presence", this.own_state);
		if (this.is_leader) this.render_tray();
	}

	handle_message(message: BusMessage): void {
		if (this.disposed) return;
		switch (message.type) {
			case "hello":
				if (message.senderId !== message.state.windowId) return;
				this.upsert_peer(message.state);
				this.bus.send_to(message.senderId, { type: "presence", state: this.own_peer_state() });
				this.schedule_reconcile(0);
				break;
			case "presence":
				if (message.senderId !== message.state.windowId) return;
				this.upsert_peer(message.state);
				this.schedule_reconcile(0);
				break;
			case "activate":
				this.window_manager.show_current();
				break;
			case "hide":
				this.window_manager.hide_current(message.hiddenAt);
				break;
			case "close_vault":
				this.window_manager.close_current();
				break;
			case "request_close":
				this.window_manager.request_close_current();
				break;
			case "switch_in":
				this.apply_local_switch_layout(message.layout);
				break;
			case "settings":
				this.shared_settings = sanitize_shared_settings(message.settings);
				this.apply_shared_settings();
				break;
			case "bye":
				this.peers.delete(message.senderId);
				this.schedule_reconcile(RECONCILE_AFTER_BYE_MS);
				if (this.is_leader) this.render_tray();
				break;
			case "reconcile":
				this.schedule_reconcile(60);
				break;
		}
	}

	private upsert_peer(state: PeerState): void {
		if (state.windowId === this.self_id) return;
		this.peers.set(state.windowId, { ...state });
		if (this.pending_open !== null && state.vaultPath === this.pending_open.path) {
			const pending = this.pending_open;
			this.clear_pending_open();
			if (pending.switch_action !== null) {
				this.perform_switch_to_window(
					state.windowId,
					pending.switch_action.source_window_id,
					pending.switch_action.layout,
				);
				if (this.disposed) return;
			} else {
				this.activate_peer(state.windowId);
			}
		}
		if (this.is_leader) this.render_tray();
	}

	private clear_pending_open(): void {
		if (this.pending_open === null) return;
		window.clearTimeout(this.pending_open.timer);
		this.pending_open = null;
	}

	private schedule_reconcile(delay_ms: number): void {
		if (this.disposed) return;
		if (this.reconcile_timer !== null) window.clearTimeout(this.reconcile_timer);
		this.reconcile_timer = window.setTimeout(() => {
			this.reconcile_timer = null;
			this.reconcile();
		}, delay_ms);
	}

	private prune_dead_peers(): void {
		const alive = this.bus.get_alive_window_ids();
		if (alive.size === 0) return;
		let changed = false;
		for (const window_id of Array.from(this.peers.keys())) {
			if (!alive.has(window_id)) {
				this.peers.delete(window_id);
				changed = true;
			}
		}
		if (changed && this.is_leader) this.render_tray();
	}

	private reconcile(): void {
		if (this.disposed) return;
		this.prune_dead_peers();
		if (!this.discovery_complete) return;
		let desired_leader = this.self_id;
		for (const window_id of this.peers.keys()) {
			if (window_id < desired_leader) desired_leader = window_id;
		}
		if (desired_leader === this.self_id) {
			if (!this.is_leader) this.become_leader();
			else this.render_tray();
			return;
		}
		if (this.is_leader) {
			this.is_leader = false;
			this.tray.destroy();
			this.unregister_hotkeys();
			this.bus.broadcast({ type: "reconcile" });
		}
	}

	private become_leader(): void {
		this.is_leader = true;
		this.register_hotkeys();
		this.render_tray();
	}

	private live_peer_states(): PeerState[] {
		const alive = this.bus.get_alive_window_ids();
		const states: PeerState[] = [this.own_peer_state()];
		for (const [window_id, state] of this.peers) {
			if (alive.size === 0 || alive.has(window_id)) states.push({ ...state });
		}
		return states;
	}

	private render_tray(): void {
		if (this.disposed) return;
		if (!this.is_leader) {
			this.tray.destroy();
			return;
		}
		const peers = this.live_peer_states();
		const model = build_tray_menu_model(peers, this.shared_settings.switchVaults);
		const tooltip = format_tooltip(this.shared_settings.trayIconTooltip, peers);
		this.tray.render(model, tooltip, this.shared_settings.trayIconImage, this.shared_settings.enableTrayIcon);
	}

	private register_hotkeys(): void {
		const signature = `${this.shared_settings.toggleHotkey}\u0000${this.shared_settings.switchHotkey}`;
		if (this.hotkey_signature === signature) return;
		this.unregister_hotkeys();
		this.hotkey_signature = signature;
		this.register_one_hotkey(this.shared_settings.toggleHotkey, () => this.toggle_all_windows());
		this.register_one_hotkey(this.shared_settings.switchHotkey, () => this.handle_switch_hotkey());
	}

	private register_one_hotkey(accelerator: string, callback: () => void): void {
		const value = accelerator.trim();
		if (!value) return;
		if (this.registered_hotkeys.has(value)) {
			this.notify(`显示或隐藏快捷键与切换快捷键不能相同：${value}`);
			return;
		}
		try {
			const registered = this.remote.globalShortcut.register(value, callback);
			if (registered) {
				this.registered_hotkeys.add(value);
			} else {
				this.notify(`无法注册全局快捷键 ${value}：可能已被系统或其他程序占用，请在 Tray for One 设置中更换。`);
			}
		} catch {
			this.notify(`无法注册全局快捷键 ${value}：可能已被系统或其他程序占用，请在 Tray for One 设置中更换。`);
		}
	}

	private unregister_hotkeys(): void {
		for (const accelerator of Array.from(this.registered_hotkeys)) {
			try {
				this.remote.globalShortcut.unregister(accelerator);
			} catch {
				// Ignore accelerators already released by the application.
			}
		}
		this.registered_hotkeys.clear();
		this.hotkey_signature = null;
	}

	private apply_shared_settings(): void {
		if (!this.is_leader) return;
		this.register_hotkeys();
		this.render_tray();
	}

	private toggle_windows(): void {
		if (this.disposed) return;
		const peers = this.live_peer_states();
		const hidden = sort_hidden_lifo(peers);
		const top = hidden[0];
		if (top !== undefined) {
			this.activate_peer(top.windowId);
			return;
		}
		this.hide_all_windows();
	}

	/** 显示或隐藏快捷键：有可见窗口时隐藏全部可见窗口，全部隐藏时显示全部。 */
	private toggle_all_windows(): void {
		if (this.disposed) return;
		const peers = this.live_peer_states();
		if (peers.some((peer) => !is_peer_hidden(peer))) {
			this.hide_all_windows();
			return;
		}
		this.show_all_windows();
	}

	private show_all_windows(): void {
		if (this.disposed) return;
		const peers = this.live_peer_states();
		const hidden = peers
			.filter(is_peer_hidden)
			.slice()
			.sort((left, right) => {
				const focus_diff = left.focusedAt - right.focusedAt;
				if (focus_diff !== 0) return focus_diff;
				return left.windowId - right.windowId;
			});
		for (const peer of hidden) this.activate_peer(peer.windowId);
	}

	private hide_all_windows(): void {
		if (this.disposed) return;
		const peers = this.live_peer_states();
		const plan = plan_hide_all(peers, this.clock());
		for (const entry of plan) this.hide_peer(entry.windowId, entry.hiddenAt);
	}

	private handle_switch_hotkey(): void {
		if (this.disposed) return;
		const peers = this.live_peer_states();
		const source = focused_peer(peers);
		if (this.shared_settings.switchOnlyOpen) {
			const target = pick_switch_target(peers, this.shared_settings.switchVaults);
			if (target === null) return;
			this.switch_to_peer(target, source);
			return;
		}
		const entry = pick_configured_target(peers, this.shared_settings.switchVaults);
		if (entry === null) return;
		this.switch_to_entry(entry, peers, source);
	}

	private switch_to_peer(target: PeerState, source: PeerState | null): void {
		if (source === null || target.windowId === source.windowId) {
			this.activate_peer(target.windowId);
			return;
		}
		this.perform_switch_to_window(target.windowId, source.windowId, this.capture_switch_layout(source));
	}

	private switch_to_entry(
		entry: { path: string; name: string },
		peers: PeerState[],
		source: PeerState | null,
	): void {
		if (source !== null && source.vaultPath === entry.path) {
			this.activate_peer(source.windowId);
			return;
		}
		const existing = peers.find((peer) => peer.vaultPath === entry.path);
		if (existing !== undefined) {
			this.switch_to_peer(existing, source);
			return;
		}
		this.open_switch_target(entry.path, entry.name, source);
	}

	private open_switch_target(vault_path: string, vault_name: string, source: PeerState | null): void {
		const switch_action =
			source === null
				? null
				: { source_window_id: source.windowId, layout: this.capture_switch_layout(source) };
		this.open_vault_window(vault_path, vault_name, switch_action);
	}

	private open_vault_from_menu(vault_path: string): void {
		if (this.disposed) return;
		const peers = this.live_peer_states();
		const existing = peers.find((peer) => peer.vaultPath === vault_path);
		if (existing !== undefined) {
			this.activate_peer(existing.windowId);
			return;
		}
		const configured = this.shared_settings.switchVaults.find((entry) => entry.path === vault_path);
		const vault_name = configured?.name ?? basename_of_vault_path(vault_path);
		this.open_vault_window(vault_path, vault_name, null);
	}

	private open_vault_window(
		vault_path: string,
		vault_name: string,
		switch_action: { source_window_id: number; layout: SwitchLayoutState } | null,
	): void {
		let opened = false;
		try {
			opened = this.ipc.sendSync("vault-open", vault_path, false) === true;
		} catch {
			opened = false;
		}
		if (!opened) {
			this.notify(`无法打开库：${vault_name}。请确认库目录仍然存在且可访问。`);
			return;
		}
		this.clear_pending_open();
		const path = vault_path;
		const timer = window.setTimeout(() => {
			if (this.pending_open?.path === path) this.pending_open = null;
		}, PENDING_OPEN_TIMEOUT_MS);
		this.pending_open = { path, switch_action, timer };
	}

	private switch_to_window_from_current(target_window_id: number): void {
		if (this.disposed) return;
		const peers = this.live_peer_states();
		const target = peers.find((peer) => peer.windowId === target_window_id);
		if (target === undefined) return;
		const source = focused_peer(peers);
		if (source === null || source.windowId === target.windowId) {
			this.activate_peer(target.windowId);
			return;
		}
		this.perform_switch_to_window(target.windowId, source.windowId, this.capture_switch_layout(source));
	}

	private find_browser_window(window_id: number): ElectronBrowserWindow | null {
		try {
			for (const win of this.remote.BrowserWindow.getAllWindows()) {
				try {
					if (win.isDestroyed()) continue;
					if (win.webContents.id === window_id) return win;
				} catch {
					continue;
				}
			}
		} catch {
			// Window enumeration is unavailable in a mocked runtime.
		}
		return null;
	}

	private capture_switch_layout(source: PeerState): SwitchLayoutState {
		let bounds: WindowBounds | null = null;
		let maximized = false;
		const win = this.find_browser_window(source.windowId);
		if (win !== null) {
			try {
				maximized = win.isMaximized();
				const normal = maximized && typeof win.getNormalBounds === "function" ? win.getNormalBounds() : win.getBounds();
				if (
					normal !== undefined &&
					Number.isFinite(normal.x) &&
					Number.isFinite(normal.y) &&
					Number.isFinite(normal.width) &&
					Number.isFinite(normal.height)
				) {
					bounds = { x: normal.x, y: normal.y, width: normal.width, height: normal.height };
				}
			} catch {
				bounds = null;
			}
		}
		return {
			bounds,
			maximized,
			leftCollapsed: source.leftCollapsed === true,
			rightCollapsed: source.rightCollapsed === true,
		};
	}

	private apply_local_switch_layout(layout: SwitchLayoutState): void {
		if (this.disposed) return;
		this.workspace_state = {
			leftCollapsed: layout.leftCollapsed,
			rightCollapsed: layout.rightCollapsed,
		};
		this.window_manager.apply_window_layout(layout.bounds, layout.maximized);
		this.apply_workspace_state?.(this.workspace_state);
		this.window_manager.show_current();
		this.own_state = this.own_peer_state();
		this.bus.broadcast_state("presence", this.own_state);
		if (this.is_leader) this.render_tray();
	}

	private perform_switch_to_window(
		target_window_id: number,
		source_window_id: number,
		layout: SwitchLayoutState,
	): void {
		if (this.disposed) return;
		if (target_window_id === this.self_id) {
			this.apply_local_switch_layout(layout);
		} else {
			const sent = this.bus.send_to(target_window_id, { type: "switch_in", layout });
			if (!sent) {
				this.peers.delete(target_window_id);
				if (this.is_leader) this.render_tray();
				return;
			}
		}
		if (source_window_id === target_window_id) return;
		this.close_source_window(source_window_id);
	}

	private close_source_window(source_window_id: number): void {
		if (source_window_id === this.self_id) {
			this.window_manager.request_close_current();
			return;
		}
		const sent = this.bus.send_to(source_window_id, { type: "request_close" });
		if (!sent) {
			this.peers.delete(source_window_id);
			if (this.is_leader) this.render_tray();
		}
	}

	private quit_vault_peer(window_id: number): void {
		if (this.disposed) return;
		if (window_id === this.self_id) {
			this.window_manager.close_current();
			return;
		}
		const sent = this.bus.send_to(window_id, { type: "close_vault" });
		if (!sent) {
			this.peers.delete(window_id);
			if (this.is_leader) this.render_tray();
		}
	}

	private relaunch_app(): void {
		try {
			this.remote.app.relaunch();
			this.remote.app.exit(0);
		} catch {
			this.notify("无法重新启动 Obsidian。");
		}
	}

	private quit_app(): void {
		try {
			this.remote.app.quit();
		} catch {
			this.notify("无法退出 Obsidian。");
		}
	}

	private activate_peer(window_id: number): void {
		if (window_id === this.self_id) {
			this.window_manager.show_current();
			return;
		}
		const sent = this.bus.send_to(window_id, { type: "activate" });
		if (!sent) {
			this.peers.delete(window_id);
			if (this.is_leader) this.render_tray();
		}
	}

	private hide_peer(window_id: number, hidden_at: number): void {
		if (window_id === this.self_id) {
			this.window_manager.hide_current(hidden_at);
			return;
		}
		const sent = this.bus.send_to(window_id, { type: "hide", hiddenAt: hidden_at });
		if (!sent) {
			this.peers.delete(window_id);
			if (this.is_leader) this.render_tray();
		}
	}

	get_shared_settings(): SharedSettings {
		return sanitize_shared_settings(this.shared_settings);
	}

	update_shared_settings(patch: Partial<SharedSettings>): SharedSettings {
		const merged: SharedSettings = { ...this.shared_settings, ...patch };
		const clean = sanitize_shared_settings(merged);
		this.shared_settings = clean;
		try {
			save_shared_settings(this.base_dir, clean);
		} catch {
			this.notify("无法保存共享设置。");
		}
		this.bus.broadcast({ type: "settings", settings: clean });
		this.apply_shared_settings();
		return clean;
	}

	get_open_vaults(): OpenVaultOption[] {
		const peers = this.live_peer_states();
		return peers
			.slice()
			.sort((left, right) => {
				const name_diff = left.vaultName.localeCompare(right.vaultName, "zh-Hans-CN");
				if (name_diff !== 0) return name_diff;
				return left.windowId - right.windowId;
			})
			.map((peer) => ({
				windowId: peer.windowId,
				path: peer.vaultPath,
				name: peer.vaultName,
				isOpen: true,
			}));
	}
}

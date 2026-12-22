import type { ElectronIpcRenderer, ElectronRemote } from "./electron_api";
import type { PeerBus } from "./peer_bus";
import { sanitize_shared_settings } from "./settings_schema";
import { save_shared_settings } from "./settings_store";
import { pick_configured_target, pick_switch_target } from "./switch_cycle";
import { build_tray_menu_model, format_tooltip } from "./tray_menu";
import { TrayController } from "./tray_controller";
import type { BusMessage, OpenVaultOption, PeerState, SharedSettings, VaultSettings } from "./types";
import {
	is_peer_hidden,
	plan_hide_all,
	sort_hidden_lifo,
} from "./visibility";
import type { WindowManager } from "./window_manager";

const DISCOVERY_SETTLE_MS = 350;
const RECONCILE_INTERVAL_MS = 3000;
const RECONCILE_AFTER_BYE_MS = 120;

export interface CoordinatorOptions {
	remote: ElectronRemote;
	ipc: ElectronIpcRenderer;
	bus: PeerBus;
	window_manager: WindowManager;
	shared_settings_base_dir: string;
	initial_shared_settings: SharedSettings;
	notify: (message: string) => void;
	clock?: () => number;
}

export class Coordinator {
	private readonly remote: ElectronRemote;
	private readonly ipc: ElectronIpcRenderer;
	private readonly bus: PeerBus;
	private readonly window_manager: WindowManager;
	private readonly base_dir: string;
	private readonly notify: (message: string) => void;
	private readonly clock: () => number;
	private shared_settings: SharedSettings;
	private own_state: PeerState;
	private readonly peers = new Map<number, PeerState>();
	private readonly self_id: number;
	private is_leader = false;
	private discovery_complete = false;
	private disposed = false;
	private settle_timer: number | null = null;
	private reconcile_timer: number | null = null;
	private reconcile_interval: number | null = null;
	private pending_focus: { path: string; timer: number } | null = null;
	private readonly registered_hotkeys = new Set<string>();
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
		this.shared_settings = sanitize_shared_settings(options.initial_shared_settings);
		this.own_state = this.window_manager.get_state();
		this.self_id = this.own_state.windowId;
		this.tray = new TrayController({
			remote: this.remote,
			on_toggle: () => this.toggle_windows(),
			on_show_all: () => this.show_all_windows(),
			on_hide_all: () => this.hide_all_windows(),
			on_activate: (window_id) => this.activate_peer(window_id),
			on_quit: () => this.quit_app(),
			on_error: (message) => this.notify(message),
		});
	}

	start(): void {
		this.bus.start();
		this.window_manager.start();
		window.addEventListener?.("pagehide", this.handle_pagehide);
		this.bus.broadcast_state("hello", this.window_manager.get_state());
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
		this.clear_pending_focus();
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

	handle_own_state_change(state: PeerState): void {
		if (this.disposed) return;
		this.own_state = state;
		this.bus.broadcast_state("presence", state);
		if (this.is_leader) this.render_tray();
	}

	handle_message(message: BusMessage): void {
		if (this.disposed) return;
		switch (message.type) {
			case "hello":
				if (message.senderId !== message.state.windowId) return;
				this.upsert_peer(message.state);
				this.bus.send_to(message.senderId, { type: "presence", state: this.window_manager.get_state() });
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
		if (this.pending_focus !== null && state.vaultPath === this.pending_focus.path) {
			this.clear_pending_focus();
			this.activate_peer(state.windowId);
		}
		if (this.is_leader) this.render_tray();
	}

	private clear_pending_focus(): void {
		if (this.pending_focus === null) return;
		window.clearTimeout(this.pending_focus.timer);
		this.pending_focus = null;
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
		const states: PeerState[] = [{ ...this.window_manager.get_state() }];
		for (const [window_id, state] of this.peers) {
			if (alive.size === 0 || alive.has(window_id)) states.push({ ...state });
		}
		return states;
	}

	private render_tray(): void {
		if (!this.is_leader) {
			this.tray.destroy();
			return;
		}
		const peers = this.live_peer_states();
		const model = build_tray_menu_model(peers);
		const tooltip = format_tooltip(this.shared_settings.trayIconTooltip, peers);
		this.tray.render(model, tooltip, this.shared_settings.trayIconImage, this.shared_settings.enableTrayIcon);
	}

	private register_hotkeys(): void {
		this.unregister_hotkeys();
		this.register_one_hotkey(this.shared_settings.toggleHotkey, () => this.toggle_windows());
		this.register_one_hotkey(this.shared_settings.switchHotkey, () => this.handle_switch_hotkey());
	}

	private register_one_hotkey(accelerator: string, callback: () => void): void {
		const value = accelerator.trim();
		if (!value) return;
		if (this.registered_hotkeys.has(value)) {
			this.notify(`全局快捷键重复：${value}`);
			return;
		}
		try {
			const registered = this.remote.globalShortcut.register(value, callback);
			if (registered) {
				this.registered_hotkeys.add(value);
			} else {
				this.notify(`无法注册全局快捷键：${value}`);
			}
		} catch {
			this.notify(`无法注册全局快捷键：${value}`);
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
		if (this.shared_settings.switchOnlyOpen) {
			const target = pick_switch_target(peers, this.shared_settings.switchVaults);
			if (target === null) return;
			this.activate_peer(target.windowId);
			return;
		}
		const entry = pick_configured_target(peers, this.shared_settings.switchVaults);
		if (entry === null) return;
		this.open_or_focus_vault(entry.path, entry.name);
	}

	private open_or_focus_vault(vault_path: string, vault_name: string): void {
		const existing = this.live_peer_states().find((peer) => peer.vaultPath === vault_path);
		if (existing !== undefined) {
			this.activate_peer(existing.windowId);
			return;
		}
		let opened = false;
		try {
			opened = this.ipc.sendSync("vault-open", vault_path, false) === true;
		} catch {
			opened = false;
		}
		if (!opened) {
			this.notify(`无法打开库：${vault_name}`);
			return;
		}
		this.clear_pending_focus();
		const path = vault_path;
		const timer = window.setTimeout(() => {
			if (this.pending_focus?.path === path) this.pending_focus = null;
		}, 4000);
		this.pending_focus = { path, timer };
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

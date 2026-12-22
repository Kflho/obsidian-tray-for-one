import type { ElectronBrowserWindow, ElectronEventHandler, ElectronEvent, ElectronRemote } from "./electron_api";
import type { PeerState, WindowBounds } from "./types";

export interface WindowManagerOptions {
	remote: ElectronRemote;
	vaultPath: string;
	vaultName: string;
	version: string;
	on_state_change: (state: PeerState) => void;
}

function clone_state(state: PeerState): PeerState {
	return { ...state };
}

function states_differ(left: PeerState, right: PeerState): boolean {
	return (
		left.visible !== right.visible ||
		left.minimized !== right.minimized ||
		left.focused !== right.focused ||
		left.hiddenAt !== right.hiddenAt ||
		left.focusedAt !== right.focusedAt
	);
}

export class WindowManager {
	private readonly remote: ElectronRemote;
	private readonly window: ElectronBrowserWindow;
	private readonly on_state_change: (state: PeerState) => void;
	private state: PeerState;
	private close_to_tray = false;
	private hide_taskbar = false;
	private pending_hidden_at: number | null = null;
	private before_quit = false;
	private close_requested = false;
	private close_request_reset_timer: number | null = null;
	private disposed = false;
	/** 本次卸载是不是「重新加载 Obsidian」触发的（由重载命令标记） */
	private reload_requested = false;
	private reload_reset_timer: number | null = null;
	private close_cleanup: (() => void) | null = null;
	private dom_cleanup: Array<() => void> = [];

	/**
	 * 标记下一次卸载来自 Obsidian 的「重新加载 Obsidian」命令。
	 * 重载和关闭窗口都会触发 beforeunload；重载时放行卸载，关闭时才隐藏到托盘。
	 */
	mark_reload_requested(): void {
		if (this.disposed) return;
		this.reload_requested = true;
		if (this.reload_reset_timer !== null) window.clearTimeout(this.reload_reset_timer);
		this.reload_reset_timer = window.setTimeout(() => {
			this.reload_reset_timer = null;
			this.reload_requested = false;
		}, 2000);
	}

	private clear_reload_requested(): void {
		if (this.reload_reset_timer !== null) window.clearTimeout(this.reload_reset_timer);
		this.reload_reset_timer = null;
		this.reload_requested = false;
	}

	private readonly app_before_quit = (): void => {
		this.before_quit = true;
		this.clear_close_interceptor();
	};

	private readonly handle_pagehide = (): void => {
		this.dispose();
	};

	private readonly on_before_unload = (event: BeforeUnloadEvent): void => {
		if (this.before_quit || this.close_requested || !this.close_to_tray || this.disposed) return;
		if (this.reload_requested) {
			this.clear_reload_requested();
			return;
		}
		event.preventDefault();
		event.stopImmediatePropagation();
		(event as unknown as { returnValue: boolean }).returnValue = false;
		this.hide_current();
	};

	/** 主进程 close 事件的 preventDefault 经 @electron/remote 传不回主进程，保留作信号与兜底 */
	private readonly on_window_close = (event: unknown): void => {
		if (this.before_quit || this.close_requested || !this.close_to_tray || this.disposed) return;
		if (this.reload_requested) return;
		try {
			(event as ElectronEvent).preventDefault();
		} catch {
			return;
		}
		this.hide_current();
	};

	constructor(options: WindowManagerOptions) {
		this.remote = options.remote;
		this.window = options.remote.getCurrentWindow();
		this.on_state_change = options.on_state_change;
		const now = Date.now();
		const minimized = this.window.isMinimized();
		const visible = this.window.isVisible() && !minimized;
		const focused = this.window.isFocused() && visible;
		this.state = {
			windowId: this.window.webContents.id,
			vaultPath: options.vaultPath,
			vaultName: options.vaultName,
			version: options.version,
			visible,
			minimized,
			focused,
			hiddenAt: visible ? null : now,
			focusedAt: now,
			connectedAt: now,
		};
	}

	start(): void {
		const on_focus = (): void => {
			if (this.disposed || this.before_quit) return;
			const now = Date.now();
			this.patch_state({
				visible: true,
				minimized: false,
				focused: true,
				hiddenAt: null,
				focusedAt: now,
			});
		};
		const on_blur = (): void => {
			if (this.disposed || this.before_quit) return;
			this.sync_from_window();
		};
		const on_visibility = (): void => {
			if (this.disposed || this.before_quit) return;
			this.sync_from_window();
		};
		window.addEventListener("focus", on_focus);
		window.addEventListener("blur", on_blur);
		document.addEventListener("visibilitychange", on_visibility);
		window.addEventListener("pagehide", this.handle_pagehide);
		this.dom_cleanup = [
			() => window.removeEventListener("focus", on_focus),
			() => window.removeEventListener("blur", on_blur),
			() => document.removeEventListener("visibilitychange", on_visibility),
			() => window.removeEventListener("pagehide", this.handle_pagehide),
		];
		try {
			this.remote.app.on("before-quit", this.app_before_quit as unknown as ElectronEventHandler);
		} catch {
			// App-level quit events are optional; window close interception still works.
		}
		this.sync_from_window();
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		if (this.close_request_reset_timer !== null) window.clearTimeout(this.close_request_reset_timer);
		this.close_request_reset_timer = null;
		this.close_requested = false;
		for (const cleanup of this.dom_cleanup) cleanup();
		this.dom_cleanup = [];
		this.clear_reload_requested();
		this.clear_close_interceptor();
		try {
			this.remote.app.removeListener(
				"before-quit",
				this.app_before_quit as unknown as ElectronEventHandler,
			);
		} catch {
			// Ignore missing remote app events.
		}
		if (this.hide_taskbar) {
			try {
				this.window.setSkipTaskbar(false);
			} catch {
				// The window may already be destroyed.
			}
		}
	}

	get_window_id(): number {
		return this.state.windowId;
	}

	get_state(): PeerState {
		return clone_state(this.state);
	}

	private clear_close_interceptor(): void {
		const cleanup = this.close_cleanup;
		this.close_cleanup = null;
		if (cleanup) cleanup();
	}

	private patch_state(patch: Partial<PeerState>): void {
		const next = { ...this.state, ...patch };
		if (!states_differ(this.state, next)) return;
		this.state = next;
		this.on_state_change(clone_state(next));
	}

	private sync_from_window(): void {
		if (this.disposed) return;
		let minimized = false;
		let visible = true;
		let focused = false;
		try {
			minimized = this.window.isMinimized();
			visible = this.window.isVisible() && !minimized;
			focused = this.window.isFocused() && visible;
		} catch {
			return;
		}
		const now = Date.now();
		const hidden = !visible;
		const hidden_at = hidden ? (this.pending_hidden_at ?? this.state.hiddenAt ?? now) : null;
		let focused_at = this.state.focusedAt;
		if (focused && (!this.state.focused || this.state.hiddenAt !== null)) {
			focused_at = now;
		}
		this.pending_hidden_at = null;
		this.patch_state({
			visible,
			minimized,
			focused,
			hiddenAt: hidden_at,
			focusedAt: focused_at,
		});
	}

	hide_current(hidden_at?: number): void {
		if (this.disposed) return;
		const assigned = hidden_at ?? Date.now();
		this.pending_hidden_at = assigned;
		try {
			this.window.hide();
		} catch {
			this.pending_hidden_at = null;
			return;
		}
		this.patch_state({
			visible: false,
			minimized: false,
			focused: false,
			hiddenAt: assigned,
		});
		this.pending_hidden_at = null;
	}

	/** 切换库时应用来源窗口的位置、大小与最大化状态。 */
	apply_window_layout(bounds: WindowBounds | null, maximized: boolean): void {
		if (this.disposed || bounds === null) return;
		try {
			this.window.unmaximize();
			this.window.setBounds(bounds);
			if (maximized) this.window.maximize();
		} catch {
			// Window bounds are unavailable in a mocked or restricted runtime.
		}
	}

	/** 按窗口关闭按钮的路径关闭当前库：开启关闭到托盘时隐藏，关闭时真正关闭。 */
	request_close_current(): void {
		if (this.disposed) return;
		try {
			this.window.close();
		} catch {
			// The window may already be destroyed.
		}
	}

	/** 强制关闭当前库窗口，不受「关闭窗口时隐藏到托盘」拦截；用于退出单个库。 */
	close_current(): void {
		if (this.disposed) return;
		this.close_requested = true;
		if (this.close_request_reset_timer !== null) window.clearTimeout(this.close_request_reset_timer);
		try {
			this.window.close();
		} catch {
			this.close_requested = false;
			return;
		}
		this.close_request_reset_timer = window.setTimeout(() => {
			this.close_request_reset_timer = null;
			this.close_requested = false;
		}, 1500);
	}

	show_current(): void {
		if (this.disposed) return;
		try {
			if (this.window.isMinimized()) this.window.restore();
			this.window.show();
			this.window.focus();
		} catch {
			return;
		}
		this.pending_hidden_at = null;
		const now = Date.now();
		this.patch_state({
			visible: true,
			minimized: false,
			focused: true,
			hiddenAt: null,
			focusedAt: now,
		});
	}

	set_hide_taskbar(enabled: boolean): void {
		this.hide_taskbar = enabled;
		try {
			this.window.setSkipTaskbar(enabled);
		} catch {
			// Taskbar control is not supported on every desktop environment.
		}
	}

	set_close_to_tray(enabled: boolean): void {
		if (this.close_to_tray === enabled) return;
		this.close_to_tray = enabled;
		if (!enabled) {
			this.clear_close_interceptor();
			return;
		}
		if (this.close_cleanup !== null) return;
		window.addEventListener("beforeunload", this.on_before_unload, true);
		try {
			this.window.on("close", this.on_window_close);
		} catch {
			// Window events are unavailable in a mocked or restricted runtime.
		}
		this.close_cleanup = () => {
			window.removeEventListener("beforeunload", this.on_before_unload, true);
			try {
				this.window.removeListener("close", this.on_window_close);
			} catch {
				// The window may already be destroyed.
			}
		};
	}
}

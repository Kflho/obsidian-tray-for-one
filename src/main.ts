import { FileSystemAdapter, Notice, Plugin } from "obsidian";
import { Coordinator } from "./coordinator";
import type { ElectronModule } from "./electron_api";
import { get_electron_module } from "./electron_api";
import { PeerBus } from "./peer_bus";
import { DEFAULT_SHARED_SETTINGS, DEFAULT_VAULT_SETTINGS, sanitize_vault_settings } from "./settings_schema";
import { load_shared_settings } from "./settings_store";
import { TrayForOneSettingTab } from "./settings_tab";
import type { OpenVaultOption, SharedSettings, VaultSettings, WorkspaceState } from "./types";
import { WindowManager } from "./window_manager";

interface ReloadCommand {
	callback?: (...args: unknown[]) => unknown;
}

export default class TrayForOnePlugin extends Plugin {
	private coordinator: Coordinator | null = null;
	private window_manager: WindowManager | null = null;
	private electron_module: ElectronModule | null = null;
	private shared_settings_base_dir = "";
	private vault_settings: VaultSettings = { ...DEFAULT_VAULT_SETTINGS };
	private reload_command: ReloadCommand | null = null;
	private reload_command_original: ((...args: unknown[]) => unknown) | null = null;

	async onload(): Promise<void> {
		this.vault_settings = sanitize_vault_settings(await this.loadData());
		const electron = get_electron_module();
		this.electron_module = electron;
		const adapter = this.app.vault.adapter;
		const vault_path =
			adapter instanceof FileSystemAdapter
				? adapter.getBasePath()
				: ((adapter as { getBasePath?: () => string }).getBasePath?.() ?? "");
		const vault_name = this.app.vault.getName();
		const version = this.manifest.version;
		this.shared_settings_base_dir = electron.remote.app.getPath("userData");
		const shared = load_shared_settings(this.shared_settings_base_dir);

		let coordinator: Coordinator | null = null;
		const window_manager = new WindowManager({
			remote: electron.remote,
			vaultPath: vault_path,
			vaultName: vault_name,
			version,
			on_state_change: (state) => {
				coordinator?.handle_own_state_change(state);
			},
		});
		const bus = new PeerBus({
			remote: electron.remote,
			ipc: electron.ipcRenderer,
			self_id: window_manager.get_window_id(),
			on_message: (message) => {
				coordinator?.handle_message(message);
			},
		});
		coordinator = new Coordinator({
			remote: electron.remote,
			ipc: electron.ipcRenderer,
			bus,
			window_manager,
			shared_settings_base_dir: this.shared_settings_base_dir,
			initial_shared_settings: shared,
			notify: (message) => {
				new Notice(message);
			},
			get_workspace_state: () => this.read_workspace_state(),
			apply_workspace_state: (state) => this.apply_workspace_state(state),
		});
		this.window_manager = window_manager;
		this.coordinator = coordinator;
		const sync_workspace_state = (): void => {
			this.coordinator?.update_workspace_state(this.read_workspace_state());
		};
		this.registerEvent(this.app.workspace.on("layout-change", sync_workspace_state));
		this.registerEvent(this.app.workspace.on("resize", sync_workspace_state));
		this.app.workspace.onLayoutReady(sync_workspace_state);
		this.patch_reload_command();
		this.addSettingTab(new TrayForOneSettingTab(this.app, this));
		coordinator.apply_vault_settings(this.vault_settings);
		coordinator.start();
	}

	private read_workspace_state(): WorkspaceState {
		try {
			const left = this.app.workspace.leftSplit;
			const right = this.app.workspace.rightSplit;
			return {
				leftCollapsed: left?.collapsed === true,
				rightCollapsed: right?.collapsed === true,
			};
		} catch {
			return { leftCollapsed: false, rightCollapsed: false };
		}
	}

	private apply_workspace_state(state: WorkspaceState): void {
		try {
			const left = this.app.workspace.leftSplit;
			const right = this.app.workspace.rightSplit;
			if (left) {
				if (state.leftCollapsed) left.collapse();
				else left.expand();
			}
			if (right) {
				if (state.rightCollapsed) right.collapse();
				else right.expand();
			}
		} catch {
			// Sidebar collapse control is unavailable in a restricted runtime.
		}
	}

	/**
	 * 给 Obsidian 的「重新加载 Obsidian」命令加一个前置标记。
	 *
	 * `app:reload` 走 `window.location.reload()`，与关闭窗口一样会触发 beforeunload；
	 * 关闭到托盘只应拦后者，所以先让 WindowManager 知道这一次卸载是重载。
	 * 命令表在核心命令加载后才可用；找不到就不改，重载本身仍由 pagehide 清理托盘。
	 */
	private patch_reload_command(): void {
		const registry = (this.app as unknown as {
			commands?: { commands?: Record<string, ReloadCommand> };
		}).commands?.commands;
		const command = registry?.["app:reload"];
		if (!command || typeof command.callback !== "function") return;
		const original = command.callback;
		this.reload_command = command;
		this.reload_command_original = original;
		command.callback = (...args: unknown[]): unknown => {
			this.window_manager?.mark_reload_requested();
			return original.apply(command, args);
		};
	}

	private restore_reload_command(): void {
		if (this.reload_command && this.reload_command_original) {
			this.reload_command.callback = this.reload_command_original;
		}
		this.reload_command = null;
		this.reload_command_original = null;
	}

	onunload(): void {
		this.restore_reload_command();
		this.coordinator?.dispose();
		this.window_manager?.dispose();
		this.coordinator = null;
		this.window_manager = null;
		this.electron_module = null;
	}

	get_shared_settings(): SharedSettings {
		if (this.coordinator !== null) return this.coordinator.get_shared_settings();
		if (this.shared_settings_base_dir) return load_shared_settings(this.shared_settings_base_dir);
		return { ...DEFAULT_SHARED_SETTINGS, switchVaults: [] };
	}

	update_shared_settings(patch: Partial<SharedSettings>): void {
		this.coordinator?.update_shared_settings(patch);
	}

	get_vault_settings(): VaultSettings {
		return { ...this.vault_settings };
	}

	async update_vault_settings(patch: Partial<VaultSettings>): Promise<void> {
		this.vault_settings = sanitize_vault_settings({ ...this.vault_settings, ...patch });
		await this.saveData(this.vault_settings);
		this.coordinator?.apply_vault_settings(this.vault_settings);
	}

	get_open_vaults(): OpenVaultOption[] {
		return this.coordinator?.get_open_vaults() ?? [];
	}
}

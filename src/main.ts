import { FileSystemAdapter, Notice, Plugin } from "obsidian";
import { Coordinator } from "./coordinator";
import type { ElectronModule } from "./electron_api";
import { get_electron_module } from "./electron_api";
import { PeerBus } from "./peer_bus";
import { DEFAULT_SHARED_SETTINGS, DEFAULT_VAULT_SETTINGS, sanitize_vault_settings } from "./settings_schema";
import { load_shared_settings } from "./settings_store";
import { TrayForOneSettingTab } from "./settings_tab";
import type { OpenVaultOption, SharedSettings, VaultSettings } from "./types";
import { WindowManager } from "./window_manager";

export default class TrayForOnePlugin extends Plugin {
	private coordinator: Coordinator | null = null;
	private window_manager: WindowManager | null = null;
	private electron_module: ElectronModule | null = null;
	private shared_settings_base_dir = "";
	private vault_settings: VaultSettings = { ...DEFAULT_VAULT_SETTINGS };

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
		});
		this.window_manager = window_manager;
		this.coordinator = coordinator;
		this.addSettingTab(new TrayForOneSettingTab(this.app, this));
		coordinator.apply_vault_settings(this.vault_settings);
		coordinator.start();
	}

	onunload(): void {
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

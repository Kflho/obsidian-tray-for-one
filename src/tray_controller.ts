import type { ElectronMenuItemConstructorOptions, ElectronRemote, ElectronTray } from "./electron_api";
import { create_tray_image } from "./icon_assets";
import type { TrayMenuItemModel } from "./tray_menu";

export interface TrayControllerOptions {
	remote: ElectronRemote;
	on_toggle: () => void;
	on_show_all: () => void;
	on_hide_all: () => void;
	on_activate: (window_id: number) => void;
	on_open_vault: (vault_path: string) => void;
	on_quit_vault: (window_id: number) => void;
	on_relaunch: () => void;
	on_quit: () => void;
	on_error: (message: string) => void;
}

export class TrayController {
	private readonly remote: ElectronRemote;
	private readonly options: TrayControllerOptions;
	private tray: ElectronTray | null = null;
	private icon_key: string | null = null;
	private failed_icon_key: string | null = null;
	private current_tooltip = "";

	constructor(options: TrayControllerOptions) {
		this.options = options;
		this.remote = options.remote;
	}

	private to_electron_item(item: TrayMenuItemModel): ElectronMenuItemConstructorOptions {
		if (item.type === "separator") return { type: "separator" };
		const option: ElectronMenuItemConstructorOptions = { label: item.label, enabled: true };
		if (item.submenu !== undefined) {
			option.submenu = item.submenu.map((child) => this.to_electron_item(child));
			return option;
		}
		if (item.checked !== undefined) {
			option.type = "checkbox";
			option.checked = item.checked;
		}
		if (item.action === "show_all") option.click = () => this.options.on_show_all();
		if (item.action === "hide_all") option.click = () => this.options.on_hide_all();
		if (item.action === "relaunch") option.click = () => this.options.on_relaunch();
		if (item.action === "quit") option.click = () => this.options.on_quit();
		if (item.action === "activate" && item.targetWindowId !== undefined) {
			const target_id = item.targetWindowId;
			option.click = () => this.options.on_activate(target_id);
		}
		if (item.action === "open_vault" && item.targetVaultPath !== undefined) {
			const target_path = item.targetVaultPath;
			option.click = () => this.options.on_open_vault(target_path);
		}
		if (item.action === "quit_vault" && item.targetWindowId !== undefined) {
			const target_id = item.targetWindowId;
			option.click = () => this.options.on_quit_vault(target_id);
		}
		return option;
	}

	private build_menu(model: TrayMenuItemModel[]) {
		const template = model.map((item) => this.to_electron_item(item));
		return this.remote.Menu.buildFromTemplate(template);
	}

	private handle_click = (): void => {
		if (this.remote.process.platform === "darwin") {
			try {
				this.tray?.popUpContextMenu();
			} catch {
				this.options.on_error("无法打开托盘菜单。");
			}
			return;
		}
		this.options.on_toggle();
	};

	private create_tray(icon_data_url: string, tooltip: string, model: TrayMenuItemModel[]): void {
		if (this.failed_icon_key === icon_data_url) return;
		try {
			const image = create_tray_image(this.remote, icon_data_url);
			const tray = new this.remote.Tray(image);
			tray.on("click", this.handle_click);
			tray.setToolTip(tooltip);
			tray.setContextMenu(this.build_menu(model));
			this.tray = tray;
			this.icon_key = icon_data_url;
			this.current_tooltip = tooltip;
			this.failed_icon_key = null;
		} catch {
			this.failed_icon_key = icon_data_url;
			this.options.on_error("无法创建托盘图标。");
		}
	}

	render(
		model: TrayMenuItemModel[],
		tooltip: string,
		icon_data_url: string,
		enabled: boolean,
	): void {
		if (!enabled) {
			this.destroy();
			return;
		}
		if (this.tray !== null && this.icon_key !== icon_data_url) {
			this.destroy();
		}
		if (this.tray === null) {
			this.create_tray(icon_data_url, tooltip, model);
			if (this.tray === null) return;
			return;
		}
		try {
			this.tray.setContextMenu(this.build_menu(model));
			if (tooltip !== this.current_tooltip) {
				this.tray.setToolTip(tooltip);
				this.current_tooltip = tooltip;
			}
		} catch {
			this.destroy();
			this.options.on_error("无法更新托盘菜单。");
		}
	}

	destroy(): void {
		if (this.tray !== null) {
			try {
				this.tray.destroy();
			} catch {
				// Tray may already be gone during shutdown.
			}
		}
		this.tray = null;
		this.icon_key = null;
		this.failed_icon_key = null;
		this.current_tooltip = "";
	}

	is_visible(): boolean {
		return this.tray !== null;
	}
}

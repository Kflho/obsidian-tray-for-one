import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import { DEFAULT_ICON_DATA_URL } from "./icon_assets";
import { DEFAULT_TOOLTIP } from "./settings_schema";
import type { SharedSettings, SwitchVaultEntry } from "./types";
import type TrayForOnePlugin from "./main";

export class TrayForOneSettingTab extends PluginSettingTab {
	private pending_shared: Partial<SharedSettings> = {};
	private save_timer: number | null = null;

	constructor(app: App, private readonly plugin: TrayForOnePlugin) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		const shared = this.plugin.get_shared_settings();
		const vault = this.plugin.get_vault_settings();

		new Setting(containerEl).setName("所有库").setHeading();

		new Setting(containerEl)
			.setName("切换库顺序")
			.setDesc("切换快捷键只在已加入的切换库之间按顺序轮换；切换时关闭当前库窗口并沿用窗口大小与左右侧栏折叠状态。");
		this.switch_list_el = containerEl.createDiv({ cls: "tray-for-one-switch-list" });
		this.render_switch_list();

		new Setting(containerEl)
			.setName("切换范围")
			.setDesc("选择只在已打开的库中切换，或在切换库列表的全部库中切换；未打开的库会在切换时打开。")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("open", "仅在已打开的库中切换")
					.addOption("all", "在设置记录的所有库中切换")
					.setValue(shared.switchOnlyOpen ? "open" : "all")
					.onChange((value) => {
						this.plugin.update_shared_settings({ switchOnlyOpen: value === "open" });
					}),
			);

		new Setting(containerEl)
			.setName("切换到下一个库快捷键")
			.setDesc("Electron 快捷键格式，例如 CommandOrControl+Shift+Tab；留空停用，被其他程序占用时提示注册失败。")
			.addText((text) =>
				text
					.setPlaceholder("CommandOrControl+Shift+Tab")
					.setValue(shared.switchHotkey)
					.onChange((value) => this.queue_shared_settings({ switchHotkey: value })),
			);

		new Setting(containerEl)
			.setName("显示或隐藏快捷键")
			.setDesc("Electron 快捷键格式，例如 CommandOrControl+Shift+Space；有可见窗口时隐藏全部可见窗口，全部隐藏时显示全部窗口；留空停用。")
			.addText((text) =>
				text
					.setPlaceholder("CommandOrControl+Shift+Space")
					.setValue(shared.toggleHotkey)
					.onChange((value) => this.queue_shared_settings({ toggleHotkey: value })),
			);

		new Setting(containerEl)
			.setName("启用托盘图标")
			.setDesc("关闭后不创建托盘图标，全局快捷键仍然有效。")
			.addToggle((toggle) =>
				toggle.setValue(shared.enableTrayIcon).onChange((value) => {
					this.plugin.update_shared_settings({ enableTrayIcon: value });
				}),
			);

		const icon_setting = new Setting(containerEl).setName("托盘图标").setDesc("支持 PNG 与 JPEG 图片。");
		const icon_preview = icon_setting.descEl.createEl("img", {
			cls: "tray-for-one-icon-preview",
			attr: { alt: "" },
		});
		icon_preview.src = shared.trayIconImage;
		const icon_input = icon_setting.controlEl.createEl("input", {
			cls: "tray-for-one-icon-input",
			attr: { type: "file", accept: "image/png,image/jpeg" },
		});
		icon_input.addEventListener("change", () => {
			const file = icon_input.files?.[0];
			if (!file) return;
			const reader = new FileReader();
			reader.onload = () => {
				const result = reader.result;
				if (typeof result !== "string" || !result.startsWith("data:image/")) {
					new Notice("无法读取图片文件。");
					return;
				}
				this.plugin.update_shared_settings({ trayIconImage: result });
				icon_preview.src = result;
			};
			reader.onerror = () => new Notice("无法读取图片文件。");
			reader.readAsDataURL(file);
			icon_input.value = "";
		});
		icon_setting
			.addButton((button) =>
				button.setButtonText("选择图片").onClick(() => {
					icon_input.click();
				}),
			)
			.addButton((button) =>
				button.setButtonText("恢复默认").onClick(() => {
					this.plugin.update_shared_settings({ trayIconImage: DEFAULT_ICON_DATA_URL });
					icon_preview.src = DEFAULT_ICON_DATA_URL;
				}),
			);

		new Setting(containerEl)
			.setName("提示文字")
			.setDesc("支持 {{activeVault}}、{{vaultCount}}、{{vaults}} 与 {{vault}}。")
			.addText((text) =>
				text
					.setPlaceholder(DEFAULT_TOOLTIP)
					.setValue(shared.trayIconTooltip)
					.onChange((value) => this.queue_shared_settings({ trayIconTooltip: value })),
			);

		new Setting(containerEl).setName("当前库").setHeading();

		new Setting(containerEl)
			.setName("关闭窗口时隐藏到托盘")
			.setDesc("开启后点击本库窗口的关闭按钮只隐藏窗口，不退出应用；默认开启。")
			.addToggle((toggle) =>
				toggle.setValue(vault.closeToTray).onChange(async (value) => {
					await this.plugin.update_vault_settings({ closeToTray: value });
				}),
			);

		new Setting(containerEl)
			.setName("隐藏任务栏图标")
			.setDesc("开启后本库窗口不在任务栏显示图标。")
			.addToggle((toggle) =>
				toggle.setValue(vault.hideTaskbarIcon).onChange(async (value) => {
					await this.plugin.update_vault_settings({ hideTaskbarIcon: value });
				}),
			);
	}

	private switch_list_el: HTMLElement | null = null;

	private queue_shared_settings(patch: Partial<SharedSettings>): void {
		this.pending_shared = { ...this.pending_shared, ...patch };
		if (this.save_timer !== null) return;
		this.save_timer = window.setTimeout(() => {
			this.save_timer = null;
			this.flush_shared_settings();
		}, 300);
	}

	private flush_shared_settings(): void {
		if (this.save_timer !== null) {
			window.clearTimeout(this.save_timer);
			this.save_timer = null;
		}
		const patch = this.pending_shared;
		this.pending_shared = {};
		if (Object.keys(patch).length === 0) return;
		this.plugin.update_shared_settings(patch);
	}

	hide(): void {
		this.flush_shared_settings();
		this.switch_list_el = null;
		super.hide();
	}

	private update_switch_list(next: SwitchVaultEntry[]): void {
		this.flush_shared_settings();
		this.plugin.update_shared_settings({ switchVaults: next });
		this.render_switch_list();
	}

	private move_switch_vault(index: number, offset: number): void {
		const list = this.plugin.get_shared_settings().switchVaults.slice();
		const target = index + offset;
		if (target < 0 || target >= list.length) return;
		const moved = list[index];
		if (moved === undefined) return;
		list.splice(index, 1);
		list.splice(target, 0, moved);
		this.update_switch_list(list);
	}

	private remove_switch_vault(index: number): void {
		const list = this.plugin.get_shared_settings().switchVaults.slice();
		list.splice(index, 1);
		this.update_switch_list(list);
	}

	private add_switch_vault(vault: { path: string; name: string }): void {
		const list = this.plugin.get_shared_settings().switchVaults.slice();
		if (list.some((entry) => entry.path === vault.path)) return;
		list.push({ path: vault.path, name: vault.name });
		this.update_switch_list(list);
	}

	private render_switch_list(): void {
		const list_el = this.switch_list_el;
		if (list_el === null) return;
		list_el.empty();
		const shared = this.plugin.get_shared_settings();
		const open_vaults = this.plugin.get_open_vaults();
		const open_paths = new Set(open_vaults.map((vault) => vault.path));
		const configured = shared.switchVaults;

		if (configured.length === 0) {
			list_el.createEl("p", {
				cls: "setting-item-description",
				text: "尚未加入切换库。",
			});
		}

		configured.forEach((entry, index) => {
			const row = new Setting(list_el).setName(entry.name);
			if (!open_paths.has(entry.path)) {
				row.nameEl.createSpan({ cls: "tray-for-one-vault-state", text: "未打开" });
			}
			row
				.addButton((button) =>
					button
						.setIcon("arrow-up")
						.setTooltip("上移")
						.setDisabled(index === 0)
						.onClick(() => this.move_switch_vault(index, -1)),
				)
				.addButton((button) =>
					button
						.setIcon("arrow-down")
						.setTooltip("下移")
						.setDisabled(index === configured.length - 1)
						.onClick(() => this.move_switch_vault(index, 1)),
				)
				.addButton((button) =>
					button
						.setIcon("x")
						.setTooltip("移除")
						.onClick(() => this.remove_switch_vault(index)),
				);
		});

		const available = open_vaults.filter((vault) => !configured.some((entry) => entry.path === vault.path));
		if (available.length > 0) {
			new Setting(list_el).setName("可加入的已打开库").setHeading();
			for (const vault of available) {
				new Setting(list_el)
					.setName(vault.name)
					.addButton((button) =>
						button.setButtonText("加入").onClick(() => this.add_switch_vault(vault)),
					);
			}
		}
	}
}

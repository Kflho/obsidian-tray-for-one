import { DEFAULT_ICON_DATA_URL } from "./generated/icon_data";
import type { SharedSettings, SwitchVaultEntry, VaultSettings } from "./types";

export const DEFAULT_TOOLTIP = "Obsidian · {{vaultCount}} 个库";

export const DEFAULT_SHARED_SETTINGS: SharedSettings = {
	enableTrayIcon: true,
	trayIconImage: DEFAULT_ICON_DATA_URL,
	trayIconTooltip: DEFAULT_TOOLTIP,
	toggleHotkey: "",
	switchHotkey: "",
	switchVaults: [],
	switchOnlyOpen: true,
};

export const DEFAULT_VAULT_SETTINGS: VaultSettings = {
	closeToTray: false,
	hideTaskbarIcon: false,
};

function read_boolean(value: unknown, fallback: boolean): boolean {
	return typeof value === "boolean" ? value : fallback;
}

function read_string(value: unknown, fallback: string): string {
	return typeof value === "string" ? value : fallback;
}

function basename_of_vault_path(vault_path: string): string {
	const parts = vault_path.split(/[\\/]+/).filter((part) => part.length > 0);
	return parts[parts.length - 1] ?? vault_path;
}

export function sanitize_switch_vaults(value: unknown): SwitchVaultEntry[] {
	if (!Array.isArray(value)) return [];
	const seen = new Set<string>();
	const result: SwitchVaultEntry[] = [];
	for (const item of value) {
		if (typeof item !== "object" || item === null) continue;
		const record = item as Record<string, unknown>;
		const vault_path = typeof record.path === "string" ? record.path.trim() : "";
		if (!vault_path || seen.has(vault_path)) continue;
		seen.add(vault_path);
		const vault_name =
			typeof record.name === "string" && record.name.trim().length > 0
				? record.name.trim()
				: basename_of_vault_path(vault_path);
		result.push({ path: vault_path, name: vault_name });
	}
	return result;
}

export function sanitize_shared_settings(value: unknown): SharedSettings {
	const record = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
	const icon =
		typeof record.trayIconImage === "string" && record.trayIconImage.startsWith("data:image/")
			? record.trayIconImage
			: DEFAULT_SHARED_SETTINGS.trayIconImage;
	return {
		enableTrayIcon: read_boolean(record.enableTrayIcon, DEFAULT_SHARED_SETTINGS.enableTrayIcon),
		trayIconImage: icon,
		trayIconTooltip: read_string(record.trayIconTooltip, DEFAULT_SHARED_SETTINGS.trayIconTooltip),
		toggleHotkey: read_string(record.toggleHotkey, "").trim(),
		switchHotkey: read_string(record.switchHotkey, "").trim(),
		switchVaults: sanitize_switch_vaults(record.switchVaults),
		switchOnlyOpen: read_boolean(record.switchOnlyOpen, DEFAULT_SHARED_SETTINGS.switchOnlyOpen),
	};
}

export function sanitize_vault_settings(value: unknown): VaultSettings {
	const record = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
	return {
		closeToTray: read_boolean(record.closeToTray, DEFAULT_VAULT_SETTINGS.closeToTray),
		hideTaskbarIcon: read_boolean(record.hideTaskbarIcon, DEFAULT_VAULT_SETTINGS.hideTaskbarIcon),
	};
}

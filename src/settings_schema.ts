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

// 旧版内置默认图标：共享设置曾把默认图标的 data URL 一起写进 settings.json，
// 升级后仍保存这个值且未自定义图标的库回退到新的默认图标。
export const LEGACY_DEFAULT_ICON_DATA_URL =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAABmJLR0QA/wD/AP+gvaeTAAADuUlEQVRYheWXbWiVZRjHf9fzPOd9OufZ1hptmYSrbR3QldvZOeppskwa0ssWsTDUZkkzKyfGNldHdBpBBIGmor0RQh+Coi8FBkOdqw9+kiD6YlRGbJ5Nh3s9zzlXH+YgYTs752zrQ/0/3XD/n+v63fd93RfPDf93yXw+7qy9vlWQYwrbuy/5v/xXAQ6EBspIGpcRfMANtQh0n/f/nmkcI5vk0Qp1ouZZBJ/LKwDLxOaTKJpxvKwA7NzBI6Br8ooNWj/NZYnfAKizawffWHSAt0KxemCvacGzB3PIKzZ4st2HCIB2t6+LlS8awL7AX76EcgqQuhYP95RbAKwKOqja4gLEZSb0OGjatZURgGeJIyqwouh+k3Cz5465Ta94bx+FbOgMxV5YcICO6sGAKq8ZBjzV4cMw75x35wibWr0AiMp70chw/oIBNDWpaZh6GnDUNLkpLrNm9AUec7KyygHgt+PxwwsGUPbHUAvwyLIig407PbP6RKChzYtpAcqL7cHrD8wbIBrpz8HQKMDmPV6cntT1VXCvyZoGF4BlIt3zBrDj5n6UopIKiwfXO+eyA7CxxYPLKyA83VUbC2YN0LFu4G6S7BWZWr2kebl8eQY1TW4AVOVI1gBGwjiI4Cvf4KSkcubCm03hZjfeXAHRSGd4MJwxQDQ8WApsM0yo3zV74c0md45Q/czULhiJ5P6MAewk+wBHoN6Fv8SczZZSwSY3TregIg1doVhF2gDta4f9qO4QgfDz7qySA3iWCqufcAGIKm1pA1hW/HUEX1nIyV0rs1v9tB7e4poeNqYF8OpmdSnsBqisS+/apdJPPZNTA+HHtAAm+kmK8ifAV0dvcfHsOJrMLvnIDaXvi3EAFLrSAjh1WeJjI/G1oB/acfS7Y6OcaR1m4NdExgDnTo4yMaqI6jfdvf4fZvKkbC0HgrHHEc4AxaYFtc+5iWzzzNmOAa79bHNy5zCaZDJhJB86erHgl5l8KRvR4T7/t7ZhVqrqiYRN8sLn43zQfJMr5yZTHkvChq/fGbnt0fdnSw4Z/BV3BYdWqySPAzUAhfeZPLrDM2Ohfn96jJ6Px0C5arkSgWhP4a15AwBEUcMODW5HeRsoASgNWKzf6mFV0IEI/HbF5qPdwyRskiISOdS7/EKqmFm9C6KRq+74xNJdItoBUgBQuMKkutHN+c/GuNmfRNB3D13Kf3OuWPN6GUUj/Tn2pPkysAco/UfUXsuxPBLtEXtRAab1UpU6CpxDjSK0KepHNdzdl39tIWL/9/U3HvUgHxI1PxUAAAAASUVORK5CYII=";

export const DEFAULT_VAULT_SETTINGS: VaultSettings = {
	closeToTray: true,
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
	const stored_icon =
		typeof record.trayIconImage === "string" && record.trayIconImage.startsWith("data:image/")
			? record.trayIconImage
			: DEFAULT_SHARED_SETTINGS.trayIconImage;
	const icon =
		stored_icon === LEGACY_DEFAULT_ICON_DATA_URL
			? DEFAULT_SHARED_SETTINGS.trayIconImage
			: stored_icon;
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

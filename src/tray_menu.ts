import { pick_checked_peer } from "./visibility";
import type { PeerState, SwitchVaultEntry } from "./types";

export type TrayMenuAction =
	| "show_all"
	| "hide_all"
	| "activate"
	| "open_vault"
	| "quit_vault"
	| "relaunch"
	| "quit";

export interface TrayMenuItemModel {
	label?: string;
	type?: "separator";
	action?: TrayMenuAction;
	checked?: boolean;
	targetWindowId?: number;
	targetVaultPath?: string;
	submenu?: TrayMenuItemModel[];
}

function parent_directory_name(vault_path: string): string {
	const parts = vault_path.split(/[\\/]+/).filter((part) => part.length > 0);
	if (parts.length < 2) return "";
	return parts[parts.length - 2] ?? "";
}

function vault_display_labels(vaults: Array<{ path: string; name: string }>): Map<string, string> {
	const counts = new Map<string, number>();
	for (const vault of vaults) {
		counts.set(vault.name, (counts.get(vault.name) ?? 0) + 1);
	}
	const labels = new Map<string, string>();
	for (const vault of vaults) {
		if ((counts.get(vault.name) ?? 0) <= 1) {
			labels.set(vault.path, vault.name);
			continue;
		}
		const parent = parent_directory_name(vault.path);
		labels.set(vault.path, parent ? `${vault.name} — ${parent}` : vault.path);
	}
	return labels;
}

export function vault_labels(peers: PeerState[]): Map<number, string> {
	const labels_by_path = vault_display_labels(
		peers.map((peer) => ({ path: peer.vaultPath, name: peer.vaultName })),
	);
	const labels = new Map<number, string>();
	for (const peer of peers) {
		labels.set(peer.windowId, labels_by_path.get(peer.vaultPath) ?? peer.vaultName);
	}
	return labels;
}

export function closed_configured_vaults(
	peers: PeerState[],
	configured_vaults: SwitchVaultEntry[],
): SwitchVaultEntry[] {
	const open_paths = new Set(peers.map((peer) => peer.vaultPath));
	return configured_vaults.filter((entry) => !open_paths.has(entry.path));
}

export function sort_peers_for_menu(peers: PeerState[]): PeerState[] {
	return peers.slice().sort((left, right) => {
		const connected_diff = left.connectedAt - right.connectedAt;
		if (connected_diff !== 0) return connected_diff;
		return left.windowId - right.windowId;
	});
}

export function build_tray_menu_model(
	peers: PeerState[],
	configured_vaults: SwitchVaultEntry[] = [],
): TrayMenuItemModel[] {
	const checked = pick_checked_peer(peers);
	const ordered = sort_peers_for_menu(peers);
	const openable = closed_configured_vaults(peers, configured_vaults);
	const all_vaults = new Map<string, { path: string; name: string }>();
	for (const peer of peers) {
		if (!all_vaults.has(peer.vaultPath)) {
			all_vaults.set(peer.vaultPath, { path: peer.vaultPath, name: peer.vaultName });
		}
	}
	for (const entry of configured_vaults) {
		if (!all_vaults.has(entry.path)) {
			all_vaults.set(entry.path, { path: entry.path, name: entry.name });
		}
	}
	const labels_by_path = vault_display_labels(Array.from(all_vaults.values()));
	const items: TrayMenuItemModel[] = [
		{ label: "显示全部窗口", action: "show_all" },
		{ label: "隐藏全部窗口", action: "hide_all" },
	];
	if (ordered.length > 0) {
		items.push({ type: "separator" });
		for (const peer of ordered) {
			items.push({
				label: labels_by_path.get(peer.vaultPath) ?? peer.vaultName,
				action: "activate",
				targetWindowId: peer.windowId,
				checked: checked !== null && checked.windowId === peer.windowId,
			});
		}
	}
	if (openable.length > 0 || ordered.length > 0) {
		items.push({ type: "separator" });
		if (openable.length > 0) {
			items.push({
				label: "打开单个库",
				submenu: openable.map((entry) => ({
					label: labels_by_path.get(entry.path) ?? entry.name,
					action: "open_vault",
					targetVaultPath: entry.path,
				})),
			});
		}
		if (ordered.length > 0) {
			items.push({
				label: "退出单个库",
				submenu: ordered.map((peer) => ({
					label: labels_by_path.get(peer.vaultPath) ?? peer.vaultName,
					action: "quit_vault",
					targetWindowId: peer.windowId,
				})),
			});
		}
	}
	items.push(
		{ type: "separator" },
		{ label: "重新启动 Obsidian", action: "relaunch" },
		{ label: "退出 Obsidian", action: "quit" },
	);
	return items;
}

export function format_tooltip(template: string, peers: PeerState[]): string {
	const active = pick_checked_peer(peers);
	const labels = vault_labels(peers);
	const ordered = sort_peers_for_menu(peers);
	const names = ordered.map((peer) => peer.vaultName).join("、");
	return template
		.replace(/\{\{vaultCount\}\}/g, String(peers.length))
		.replace(/\{\{activeVault\}\}/g, active?.vaultName ?? "")
		.replace(/\{\{vault\}\}/g, active?.vaultName ?? "")
		.replace(/\{\{vaults\}\}/g, names || active?.vaultName || "")
		.replace(/\{\{activeLabel\}\}/g, active ? (labels.get(active.windowId) ?? active.vaultName) : "");
}

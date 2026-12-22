import { pick_checked_peer } from "./visibility";
import type { PeerState } from "./types";

export type TrayMenuAction = "show_all" | "hide_all" | "activate" | "quit_vault" | "relaunch" | "quit";

export interface TrayMenuItemModel {
	label?: string;
	type?: "separator";
	action?: TrayMenuAction;
	checked?: boolean;
	targetWindowId?: number;
	submenu?: TrayMenuItemModel[];
}

function parent_directory_name(vault_path: string): string {
	const parts = vault_path.split(/[\\/]+/).filter((part) => part.length > 0);
	if (parts.length < 2) return "";
	return parts[parts.length - 2] ?? "";
}

export function vault_labels(peers: PeerState[]): Map<number, string> {
	const counts = new Map<string, number>();
	for (const peer of peers) {
		counts.set(peer.vaultName, (counts.get(peer.vaultName) ?? 0) + 1);
	}
	const labels = new Map<number, string>();
	for (const peer of peers) {
		if ((counts.get(peer.vaultName) ?? 0) <= 1) {
			labels.set(peer.windowId, peer.vaultName);
			continue;
		}
		const parent = parent_directory_name(peer.vaultPath);
		labels.set(peer.windowId, parent ? `${peer.vaultName} — ${parent}` : peer.vaultPath);
	}
	return labels;
}

export function sort_peers_for_menu(peers: PeerState[]): PeerState[] {
	return peers.slice().sort((left, right) => {
		const connected_diff = left.connectedAt - right.connectedAt;
		if (connected_diff !== 0) return connected_diff;
		return left.windowId - right.windowId;
	});
}

export function build_tray_menu_model(peers: PeerState[]): TrayMenuItemModel[] {
	const checked = pick_checked_peer(peers);
	const labels = vault_labels(peers);
	const ordered = sort_peers_for_menu(peers);
	const items: TrayMenuItemModel[] = [
		{ label: "显示全部窗口", action: "show_all" },
		{ label: "隐藏全部窗口", action: "hide_all" },
	];
	if (ordered.length > 0) {
		items.push({ type: "separator" });
		for (const peer of ordered) {
			items.push({
				label: labels.get(peer.windowId) ?? peer.vaultName,
				action: "activate",
				targetWindowId: peer.windowId,
				checked: checked !== null && checked.windowId === peer.windowId,
			});
		}
		items.push(
			{ type: "separator" },
			{
				label: "退出单个库",
				submenu: ordered.map((peer) => ({
					label: labels.get(peer.windowId) ?? peer.vaultName,
					action: "quit_vault",
					targetWindowId: peer.windowId,
				})),
			},
		);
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

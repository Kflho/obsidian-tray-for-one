import type { PeerState, SwitchVaultEntry } from "./types";

export function configured_open_targets(
	open_peers: PeerState[],
	switch_vaults: SwitchVaultEntry[],
): PeerState[] {
	const by_path = new Map<string, PeerState>();
	for (const peer of open_peers) {
		if (!by_path.has(peer.vaultPath)) by_path.set(peer.vaultPath, peer);
	}
	const seen = new Set<string>();
	const targets: PeerState[] = [];
	for (const entry of switch_vaults) {
		if (seen.has(entry.path)) continue;
		seen.add(entry.path);
		const peer = by_path.get(entry.path);
		if (peer) targets.push(peer);
	}
	return targets;
}

export function focused_peer(open_peers: PeerState[]): PeerState | null {
	let focused: PeerState | null = null;
	for (const peer of open_peers) {
		if (!peer.focused) continue;
		if (focused === null || peer.focusedAt > focused.focusedAt) focused = peer;
	}
	return focused;
}

export function pick_switch_target(
	open_peers: PeerState[],
	switch_vaults: SwitchVaultEntry[],
): PeerState | null {
	const targets = configured_open_targets(open_peers, switch_vaults);
	if (targets.length === 0) return null;

	const focused = focused_peer(open_peers);
	const first = targets[0] ?? null;
	if (focused === null) return first;
	const current_index = targets.findIndex((peer) => peer.vaultPath === focused.vaultPath);
	if (current_index < 0) return first;
	return targets[(current_index + 1) % targets.length] ?? first;
}

export function pick_configured_target(
	open_peers: PeerState[],
	switch_vaults: SwitchVaultEntry[],
): SwitchVaultEntry | null {
	if (switch_vaults.length === 0) return null;
	const focused = focused_peer(open_peers);
	const first = switch_vaults[0] ?? null;
	if (focused === null) return first;
	const current_index = switch_vaults.findIndex((entry) => entry.path === focused.vaultPath);
	if (current_index < 0) return first;
	return switch_vaults[(current_index + 1) % switch_vaults.length] ?? first;
}

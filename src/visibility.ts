import type { PeerState } from "./types";

export function is_peer_hidden(peer: PeerState): boolean {
	return !peer.visible || peer.minimized;
}

export function sort_hidden_lifo(peers: PeerState[]): PeerState[] {
	return peers
		.filter(is_peer_hidden)
		.slice()
		.sort((left, right) => {
			const time_diff = (right.hiddenAt ?? 0) - (left.hiddenAt ?? 0);
			if (time_diff !== 0) return time_diff;
			return right.windowId - left.windowId;
		});
}

export function order_visible_for_hide_all(peers: PeerState[]): PeerState[] {
	return peers
		.filter((peer) => !is_peer_hidden(peer))
		.slice()
		.sort((left, right) => {
			const focus_diff = left.focusedAt - right.focusedAt;
			if (focus_diff !== 0) return focus_diff;
			return left.windowId - right.windowId;
		});
}

export interface HidePlanEntry {
	windowId: number;
	hiddenAt: number;
}

export function plan_hide_all(peers: PeerState[], now: number): HidePlanEntry[] {
	const visible = order_visible_for_hide_all(peers);
	if (visible.length === 0) return [];
	let base = now;
	for (const peer of peers) {
		if (is_peer_hidden(peer) && peer.hiddenAt !== null && peer.hiddenAt > base) {
			base = peer.hiddenAt;
		}
	}
	return visible.map((peer, index) => ({
		windowId: peer.windowId,
		hiddenAt: base + index + 1,
	}));
}

export function pick_checked_peer(peers: PeerState[]): PeerState | null {
	if (peers.length === 0) return null;
	const focused = peers.filter((peer) => peer.focused);
	const pool = focused.length > 0 ? focused : peers;
	let best = pool[0] ?? null;
	for (const peer of pool.slice(1)) {
		if (best === null || peer.focusedAt > best.focusedAt) best = peer;
	}
	return best;
}

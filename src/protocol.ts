import { sanitize_shared_settings } from "./settings_schema";
import type { BusMessage, BusPayload, PeerState } from "./types";
import { PROTOCOL_VERSION } from "./types";

function is_record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function is_finite_number(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

function is_nullable_number(value: unknown): value is number | null {
	return value === null || is_finite_number(value);
}

export function is_peer_state(value: unknown): value is PeerState {
	if (!is_record(value)) return false;
	return (
		is_finite_number(value.windowId) &&
		typeof value.vaultPath === "string" &&
		typeof value.vaultName === "string" &&
		typeof value.version === "string" &&
		typeof value.visible === "boolean" &&
		typeof value.minimized === "boolean" &&
		typeof value.focused === "boolean" &&
		is_nullable_number(value.hiddenAt) &&
		is_finite_number(value.focusedAt) &&
		is_finite_number(value.connectedAt)
	);
}

export function parse_bus_message(raw: unknown): BusMessage | null {
	if (!is_record(raw)) return null;
	if (raw.protocol !== PROTOCOL_VERSION) return null;
	if (!is_finite_number(raw.senderId)) return null;
	if (typeof raw.type !== "string") return null;

	const sender_id = raw.senderId;
	switch (raw.type) {
		case "hello":
		case "presence":
			if (!is_peer_state(raw.state)) return null;
			return { protocol: PROTOCOL_VERSION, senderId: sender_id, type: raw.type, state: raw.state };
		case "activate":
			return { protocol: PROTOCOL_VERSION, senderId: sender_id, type: "activate" };
		case "hide":
			if (!is_finite_number(raw.hiddenAt)) return null;
			return { protocol: PROTOCOL_VERSION, senderId: sender_id, type: "hide", hiddenAt: raw.hiddenAt };
		case "settings":
			return {
				protocol: PROTOCOL_VERSION,
				senderId: sender_id,
				type: "settings",
				settings: sanitize_shared_settings(raw.settings),
			};
		case "bye":
			return { protocol: PROTOCOL_VERSION, senderId: sender_id, type: "bye" };
		case "reconcile":
			return { protocol: PROTOCOL_VERSION, senderId: sender_id, type: "reconcile" };
		default:
			return null;
	}
}

export function make_envelope(sender_id: number, payload: BusPayload): BusMessage {
	return { protocol: PROTOCOL_VERSION, senderId: sender_id, ...payload };
}

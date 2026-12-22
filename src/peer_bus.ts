import type { ElectronBrowserWindow, ElectronIpcRenderer, ElectronRemote } from "./electron_api";
import { make_envelope, parse_bus_message } from "./protocol";
import type { BusMessage, BusPayload, PeerState } from "./types";
import { BUS_CHANNEL } from "./types";

export interface PeerBusOptions {
	remote: ElectronRemote;
	ipc: ElectronIpcRenderer;
	self_id: number;
	on_message: (message: BusMessage) => void;
}

export class PeerBus {
	private readonly remote: ElectronRemote;
	private readonly ipc: ElectronIpcRenderer;
	private readonly self_id: number;
	private readonly on_message: (message: BusMessage) => void;
	private started = false;
	private readonly handle_message = (_event: unknown, raw: unknown): void => {
		const message = parse_bus_message(raw);
		if (message === null || message.senderId === this.self_id) return;
		this.on_message(message);
	};

	constructor(options: PeerBusOptions) {
		this.remote = options.remote;
		this.ipc = options.ipc;
		this.self_id = options.self_id;
		this.on_message = options.on_message;
	}

	start(): void {
		if (this.started) return;
		this.ipc.on(BUS_CHANNEL, this.handle_message);
		this.started = true;
	}

	stop(): void {
		if (!this.started) return;
		this.ipc.removeListener(BUS_CHANNEL, this.handle_message);
		this.started = false;
	}

	private all_windows(): ElectronBrowserWindow[] {
		try {
			return this.remote.BrowserWindow.getAllWindows();
		} catch {
			return [];
		}
	}

	get_alive_window_ids(): Set<number> {
		const ids = new Set<number>();
		for (const window of this.all_windows()) {
			try {
				if (window.isDestroyed()) continue;
				ids.add(window.webContents.id);
			} catch {
				continue;
			}
		}
		return ids;
	}

	broadcast(payload: BusPayload): void {
		const message = make_envelope(this.self_id, payload);
		for (const window of this.all_windows()) {
			try {
				if (window.isDestroyed()) continue;
				if (window.webContents.id === this.self_id) continue;
				window.webContents.send(BUS_CHANNEL, message);
			} catch {
				continue;
			}
		}
	}

	send_to(target_id: number, payload: BusPayload): boolean {
		const message = make_envelope(this.self_id, payload);
		for (const window of this.all_windows()) {
			try {
				if (window.isDestroyed()) continue;
				if (window.webContents.id !== target_id) continue;
				window.webContents.send(BUS_CHANNEL, message);
				return true;
			} catch {
				return false;
			}
		}
		return false;
	}

	get_self_id(): number {
		return this.self_id;
	}

	broadcast_state(type: "hello" | "presence", state: PeerState): void {
		this.broadcast({ type, state });
	}
}

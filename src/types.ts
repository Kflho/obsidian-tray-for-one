export const PROTOCOL_VERSION = 1;
export const BUS_CHANNEL = "tray-for-one:bus";

export interface SwitchVaultEntry {
	path: string;
	name: string;
}

export interface SharedSettings {
	enableTrayIcon: boolean;
	trayIconImage: string;
	trayIconTooltip: string;
	toggleHotkey: string;
	switchHotkey: string;
	switchVaults: SwitchVaultEntry[];
	switchOnlyOpen: boolean;
}

export interface VaultSettings {
	closeToTray: boolean;
	hideTaskbarIcon: boolean;
}

export interface PeerState {
	windowId: number;
	vaultPath: string;
	vaultName: string;
	version: string;
	visible: boolean;
	minimized: boolean;
	focused: boolean;
	hiddenAt: number | null;
	focusedAt: number;
	connectedAt: number;
	leftCollapsed?: boolean;
	rightCollapsed?: boolean;
}

export interface WorkspaceState {
	leftCollapsed: boolean;
	rightCollapsed: boolean;
}

export interface WindowBounds {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface SwitchLayoutState extends WorkspaceState {
	bounds: WindowBounds | null;
	maximized: boolean;
}

export type BusPayload =
	| { type: "hello"; state: PeerState }
	| { type: "presence"; state: PeerState }
	| { type: "activate" }
	| { type: "hide"; hiddenAt: number }
	| { type: "close_vault" }
	| { type: "request_close" }
	| { type: "switch_in"; layout: SwitchLayoutState }
	| { type: "settings"; settings: SharedSettings }
	| { type: "bye" }
	| { type: "reconcile" };

export type BusMessage = BusPayload & {
	protocol: number;
	senderId: number;
};

export interface OpenVaultOption {
	windowId: number;
	path: string;
	name: string;
	isOpen: boolean;
}

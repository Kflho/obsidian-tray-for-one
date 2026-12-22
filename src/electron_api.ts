export type ElectronEventHandler = (...args: unknown[]) => void;

export interface ElectronEvent {
	preventDefault(): void;
}

export interface ElectronWebContents {
	readonly id: number;
	send(channel: string, ...args: unknown[]): void;
	isDestroyed(): boolean;
}

export interface ElectronApp {
	getPath(name: string): string;
	quit(): void;
	relaunch(): void;
	exit(exit_code?: number): void;
	on(event: string, listener: ElectronEventHandler): unknown;
	removeListener(event: string, listener: ElectronEventHandler): unknown;
}

export interface ElectronRectangle {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface ElectronBrowserWindow {
	readonly webContents: ElectronWebContents;
	isDestroyed(): boolean;
	isVisible(): boolean;
	isMinimized(): boolean;
	isFocused(): boolean;
	isMaximized(): boolean;
	getBounds(): ElectronRectangle;
	getNormalBounds?(): ElectronRectangle;
	setBounds(bounds: ElectronRectangle): void;
	show(): void;
	hide(): void;
	focus(): void;
	restore(): void;
	maximize(): void;
	unmaximize(): void;
	close(): void;
	setSkipTaskbar(flag: boolean): void;
	on(event: string, listener: ElectronEventHandler): unknown;
	removeListener(event: string, listener: ElectronEventHandler): unknown;
}

export interface ElectronNativeImage {
	isEmpty?(): boolean;
}

export interface ElectronTray {
	setToolTip(text: string): void;
	setContextMenu(menu: ElectronMenu): void;
	destroy(): void;
	on(event: string, listener: ElectronEventHandler): unknown;
	popUpContextMenu(): void;
}

export interface ElectronMenu {
	destroy?(): void;
}

export interface ElectronMenuItemConstructorOptions {
	label?: string;
	type?: "normal" | "separator" | "checkbox" | "radio";
	checked?: boolean;
	enabled?: boolean;
	click?: () => void;
	submenu?: ElectronMenuItemConstructorOptions[];
}

export interface ElectronGlobalShortcut {
	register(accelerator: string, callback: () => void): boolean;
	unregister(accelerator: string): void;
}

export interface ElectronRemote {
	readonly app: ElectronApp;
	readonly process: { platform: string };
	readonly BrowserWindow: {
		getAllWindows(): ElectronBrowserWindow[];
	};
	readonly Tray: new (image: ElectronNativeImage) => ElectronTray;
	readonly Menu: {
		buildFromTemplate(template: ElectronMenuItemConstructorOptions[]): ElectronMenu;
	};
	readonly nativeImage: {
		createFromDataURL(dataUrl: string): ElectronNativeImage;
	};
	readonly globalShortcut: ElectronGlobalShortcut;
	getCurrentWindow(): ElectronBrowserWindow;
	getCurrentWebContents(): ElectronWebContents;
}

export interface ElectronIpcRenderer {
	sendSync(channel: string, ...args: unknown[]): unknown;
	on(channel: string, listener: (event: unknown, ...args: unknown[]) => void): void;
	removeListener(channel: string, listener: (event: unknown, ...args: unknown[]) => void): void;
}

export interface ElectronModule {
	readonly remote: ElectronRemote;
	readonly ipcRenderer: ElectronIpcRenderer;
}

export function get_electron_module(): ElectronModule {
	const loader = (window as unknown as { require?: (module_id: string) => unknown }).require;
	if (typeof loader !== "function") {
		throw new Error("Electron require is unavailable in this window.");
	}
	return loader("electron") as ElectronModule;
}

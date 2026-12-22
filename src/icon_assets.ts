import type { ElectronNativeImage, ElectronRemote } from "./electron_api";
import { DEFAULT_ICON_DATA_URL } from "./generated/icon_data";

function image_from_data_url(remote: ElectronRemote, data_url: string): ElectronNativeImage | null {
	if (!data_url.startsWith("data:image/")) return null;
	try {
		const image = remote.nativeImage.createFromDataURL(data_url);
		if (typeof image.isEmpty === "function" && image.isEmpty()) return null;
		return image;
	} catch {
		return null;
	}
}

export function create_tray_image(remote: ElectronRemote, data_url: string): ElectronNativeImage {
	const preferred = image_from_data_url(remote, data_url);
	if (preferred !== null) return preferred;
	const fallback = image_from_data_url(remote, DEFAULT_ICON_DATA_URL);
	if (fallback !== null) return fallback;
	return remote.nativeImage.createFromDataURL(DEFAULT_ICON_DATA_URL);
}

export { DEFAULT_ICON_DATA_URL };

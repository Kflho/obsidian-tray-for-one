import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { sanitize_shared_settings } from "./settings_schema";
import type { SharedSettings } from "./types";

export const SHARED_SETTINGS_DIR = "tray-for-one";
export const SHARED_SETTINGS_FILE = "settings.json";

export function shared_settings_path(base_dir: string): string {
	return path.join(base_dir, SHARED_SETTINGS_DIR, SHARED_SETTINGS_FILE);
}

export function load_shared_settings(base_dir: string): SharedSettings {
	try {
		const raw = fs.readFileSync(shared_settings_path(base_dir), "utf8");
		return sanitize_shared_settings(JSON.parse(raw) as unknown);
	} catch {
		return sanitize_shared_settings({});
	}
}

export function save_shared_settings(base_dir: string, settings: SharedSettings): SharedSettings {
	const clean = sanitize_shared_settings(settings);
	const target = shared_settings_path(base_dir);
	const directory = path.dirname(target);
	fs.mkdirSync(directory, { recursive: true });
	const temp = path.join(
		directory,
		`.settings.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`,
	);
	fs.writeFileSync(temp, `${JSON.stringify(clean, null, 2)}\n`, "utf8");
	try {
		fs.renameSync(temp, target);
	} catch {
		fs.copyFileSync(temp, target);
		fs.unlinkSync(temp);
	}
	return clean;
}

import { readFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { sha256 } from "../spec/save";

const manifestPath = ".trpstack/manifest.json";

export type Manifest = {
	version: 1;
	generatorVersion: string;
	files: Record<string, string>;
};

export async function readManifest(
	projectDir: string,
): Promise<Manifest | undefined> {
	try {
		const parsed: unknown = JSON.parse(
			await readFile(join(projectDir, manifestPath), "utf8"),
		);
		if (!isManifest(parsed)) throw new Error("Invalid TrpStack manifest.");
		return parsed;
	} catch (error) {
		if (isMissing(error)) return undefined;
		throw error;
	}
}

export function serializeManifest(manifest: Manifest): string {
	return `${JSON.stringify(
		{
			version: manifest.version,
			generatorVersion: manifest.generatorVersion,
			files: Object.fromEntries(
				Object.entries(manifest.files).sort(([left], [right]) =>
					left.localeCompare(right),
				),
			),
		},
		null,
		2,
	)}\n`;
}

export function safeOutputPath(
	projectDir: string,
	relativePath: string,
): string {
	if (
		relativePath.length === 0 ||
		relativePath.includes("\0") ||
		relativePath.includes("\\")
	) {
		throw new Error(`Invalid generated path: ${relativePath}`);
	}
	const root = resolve(projectDir);
	const absolute = resolve(root, relativePath);
	const rel = relative(root, absolute);
	if (
		rel === "" ||
		rel === ".." ||
		rel.startsWith(`..${sep}`) ||
		absolute === root
	) {
		throw new Error(`Generated path escapes the project: ${relativePath}`);
	}
	return absolute;
}

function isManifest(value: unknown): value is Manifest {
	if (typeof value !== "object" || value === null) return false;
	const manifest = value as Record<string, unknown>;
	if (
		manifest.version !== 1 ||
		typeof manifest.generatorVersion !== "string" ||
		typeof manifest.files !== "object" ||
		manifest.files === null ||
		Array.isArray(manifest.files)
	)
		return false;
	return Object.entries(manifest.files).every(
		([path, hash]) =>
			path.length > 0 &&
			typeof hash === "string" &&
			/^[a-f0-9]{64}$/.test(hash),
	);
}

function isMissing(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === "ENOENT"
	);
}

export { manifestPath, sha256 };

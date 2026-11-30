import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
	assertOutputPathSafe,
	type Manifest,
	manifestPath,
	readManifest,
	safeOutputPath,
	serializeManifest,
	sha256,
} from "./manifest";

export type GeneratedFile = { path: string; content: string };
export type FileStatus = "create" | "update" | "unchanged" | "conflict";
export type PlannedFile = {
	path: string;
	status: FileStatus;
	contentHash: string;
	diff: string;
	conflict?: "untracked" | "owned_modified";
};
export type WritePlan = {
	projectDir: string;
	files: PlannedFile[];
	manifest: Manifest;
	force: boolean;
	previousHashes: Record<string, string | undefined>;
	previousManifestHash: string | undefined;
};

export async function createPlan(
	projectDir: string,
	generated: readonly GeneratedFile[],
	options: { force?: boolean; generatorVersion: string },
): Promise<WritePlan> {
	const previous = await readManifest(projectDir);
	const owned = previous?.files ?? {};
	const unique = new Map<string, string>();
	for (const file of generated) {
		safeOutputPath(projectDir, file.path);
		if (
			file.path === manifestPath ||
			file.path.startsWith(`${manifestPath}/`) ||
			manifestPath.startsWith(`${file.path}/`)
		) {
			throw new Error(
				`Generated path collides with reserved manifest: ${file.path}`,
			);
		}
		if (unique.has(file.path))
			throw new Error(`Generated path collision: ${file.path}`);
		for (const existing of unique.keys()) {
			if (
				file.path.startsWith(`${existing}/`) ||
				existing.startsWith(`${file.path}/`)
			) {
				throw new Error(
					`Generated path collision: ${existing} and ${file.path}`,
				);
			}
		}
		unique.set(file.path, file.content);
	}
	const nextHashes: Record<string, string> = {};
	const previousHashes: Record<string, string | undefined> = {};
	const files: PlannedFile[] = [];
	for (const [path, content] of [...unique].sort(([left], [right]) =>
		left.localeCompare(right),
	)) {
		const outputPath = await assertOutputPathSafe(projectDir, path);
		const contentHash = sha256(content);
		nextHashes[path] = contentHash;
		let current: string | undefined;
		try {
			current = await readFile(outputPath, "utf8");
		} catch (error) {
			if (!isMissing(error)) throw error;
		}
		previousHashes[path] = current === undefined ? undefined : sha256(current);
		if (current === undefined) {
			files.push({
				path,
				status: "create",
				contentHash,
				diff: makeDiff(path, "", content),
			});
		} else if (sha256(current) === contentHash) {
			files.push({ path, status: "unchanged", contentHash, diff: "" });
		} else if (owned[path] === undefined) {
			files.push({
				path,
				status: "conflict",
				contentHash,
				diff: makeDiff(path, current, content),
				conflict: "untracked",
			});
		} else if (owned[path] === sha256(current)) {
			files.push({
				path,
				status: "update",
				contentHash,
				diff: makeDiff(path, current, content),
			});
		} else {
			files.push({
				path,
				status: options.force ? "update" : "conflict",
				contentHash,
				diff: makeDiff(path, current, content),
				...(options.force ? {} : { conflict: "owned_modified" as const }),
			});
		}
	}
	const manifestContent = serializeManifest({
		version: 1,
		generatorVersion: options.generatorVersion,
		files: nextHashes,
	});
	const manifestPlan = await planManifest(projectDir, manifestContent);
	files.push(...manifestPlan.files);
	files.sort((left, right) => left.path.localeCompare(right.path));
	return {
		projectDir,
		files,
		manifest: {
			version: 1,
			generatorVersion: options.generatorVersion,
			files: nextHashes,
		},
		force: options.force ?? false,
		previousHashes,
		previousManifestHash: manifestPlan.previousHash,
	};
}

export async function applyGeneratedFiles(
	plan: WritePlan,
	generated: readonly GeneratedFile[],
): Promise<{ created: number; updated: number; unchanged: number }> {
	if (plan.files.some((file) => file.status === "conflict"))
		throw new Error("Plan contains file conflicts.");
	const contentByPath = new Map(
		generated.map((file) => [file.path, file.content]),
	);
	let created = 0;
	let updated = 0;
	let unchanged = 0;
	for (const file of plan.files) {
		if (file.status === "unchanged") {
			unchanged += 1;
			continue;
		}
		const content =
			file.path === manifestPath
				? serializeManifest(plan.manifest)
				: contentByPath.get(file.path);
		if (content === undefined)
			throw new Error(`Plan content missing for ${file.path}.`);
		if (sha256(content) !== file.contentHash)
			throw new Error(`Planned content changed for ${file.path}.`);
		await verifyBeforeWrite(plan, file);
		if (file.status === "create") created += 1;
		else updated += 1;
		await atomicWrite(plan.projectDir, file.path, content);
	}
	return { created, updated, unchanged };
}

async function planManifest(
	projectDir: string,
	content: string,
): Promise<{ files: PlannedFile[]; previousHash: string | undefined }> {
	const path = await assertOutputPathSafe(projectDir, manifestPath);
	try {
		const current = await readFile(path, "utf8");
		if (current === content)
			return {
				files: [
					{
						path: manifestPath,
						status: "unchanged",
						contentHash: sha256(content),
						diff: "",
					},
				],
				previousHash: sha256(current),
			};
		return {
			files: [
				{
					path: manifestPath,
					status: "update",
					contentHash: sha256(content),
					diff: makeDiff(manifestPath, current, content),
				},
			],
			previousHash: sha256(current),
		};
	} catch (error) {
		if (!isMissing(error)) throw error;
		return {
			files: [
				{
					path: manifestPath,
					status: "create",
					contentHash: sha256(content),
					diff: makeDiff(manifestPath, "", content),
				},
			],
			previousHash: undefined,
		};
	}
}

async function verifyBeforeWrite(plan: WritePlan, file: PlannedFile) {
	const absolute = await assertOutputPathSafe(plan.projectDir, file.path);
	let exists = true;
	let current = "";
	try {
		current = await readFile(absolute, "utf8");
	} catch (error) {
		if (!isMissing(error)) throw error;
		exists = false;
	}
	if (file.status === "create" && exists)
		throw new Error(`File appeared after planning: ${file.path}`);
	if (file.status === "update" && !exists)
		throw new Error(`File disappeared after planning: ${file.path}`);
	if (file.status === "update") {
		const currentHash = sha256(current);
		if (currentHash === file.contentHash) return;
		const expectedHash =
			file.path === manifestPath
				? plan.previousManifestHash
				: plan.previousHashes[file.path];
		if (currentHash !== expectedHash) {
			throw new Error(
				file.path === manifestPath
					? "Manifest changed after planning."
					: `File changed after planning: ${file.path}`,
			);
		}
	}
}

async function atomicWrite(
	projectDir: string,
	relativePath: string,
	content: string,
) {
	const { mkdir, rename, writeFile, unlink } = await import("node:fs/promises");
	const { dirname, basename, join } = await import("node:path");
	let path = await assertOutputPathSafe(projectDir, relativePath);
	await mkdir(dirname(path), { recursive: true });
	path = await assertOutputPathSafe(projectDir, relativePath);
	const temporary = join(
		dirname(path),
		`.${basename(path)}.${randomUUID()}.tmp`,
	);
	try {
		await writeFile(temporary, content, { encoding: "utf8", flag: "wx" });
		path = await assertOutputPathSafe(projectDir, relativePath);
		await rename(temporary, path);
	} catch (error) {
		await unlink(temporary).catch(() => {});
		throw error;
	}
}

function makeDiff(path: string, before: string, after: string): string {
	return [
		`--- a/${path}`,
		`+++ b/${path}`,
		...before
			.split("\n")
			.filter(Boolean)
			.map((line) => `-${line}`),
		...after
			.split("\n")
			.filter(Boolean)
			.map((line) => `+${line}`),
	]
		.join("\n")
		.slice(0, 16_384);
}

function isMissing(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === "ENOENT"
	);
}

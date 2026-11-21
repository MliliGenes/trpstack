import { createHash, randomUUID } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { parseDocument } from "yaml";
import type { LoadedSpec } from "./load";
import { validateSpec } from "./schema";

export class SpecChangedError extends Error {
	readonly code = "SPEC_CHANGED";

	constructor(path: string) {
		super(`Spec changed outside TrpStack: ${path}. Reopen it before saving.`);
		this.name = "SpecChangedError";
	}
}

export function sha256(value: string | Buffer): string {
	return createHash("sha256").update(value).digest("hex");
}

export async function saveSpec(
	loaded: LoadedSpec,
	expectedHash: string,
): Promise<boolean> {
	// Edits mutate the YAML document, while LoadedSpec.value and diagnostics are
	// snapshots from load time. Validate the document being saved so an edit
	// cannot turn a valid spec invalid (or leave a repaired spec blocked by old
	// diagnostics).
	if (
		loaded.document.errors.length > 0 ||
		validateSpec(loaded.document.toJS()).length > 0
	) {
		throw new Error("Cannot save a spec with validation errors.");
	}
	const nextSource = loaded.document.toString();
	const originalDocument = parseDocument(loaded.source, {
		prettyErrors: false,
		uniqueKeys: true,
	});
	if (nextSource === originalDocument.toString()) return false;

	await assertUnchanged(loaded.path, expectedHash);

	const temporaryPath = join(
		dirname(loaded.path),
		`.${basename(loaded.path)}.${randomUUID()}.tmp`,
	);
	try {
		await writeFile(temporaryPath, nextSource, {
			encoding: "utf8",
			flag: "wx",
		});
		await assertUnchanged(loaded.path, expectedHash);
		await rename(temporaryPath, loaded.path);
	} catch (error) {
		await unlink(temporaryPath).catch(() => {});
		throw error;
	}
	return true;
}

async function assertUnchanged(
	path: string,
	expectedHash: string,
): Promise<void> {
	let currentSource: Buffer;
	try {
		currentSource = await readFile(path);
	} catch (error) {
		if (isMissingFile(error)) throw new SpecChangedError(path);
		throw error;
	}
	if (sha256(currentSource) !== expectedHash) throw new SpecChangedError(path);
}

function isMissingFile(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === "ENOENT"
	);
}

import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSpec } from "../src/spec/load";
import { saveSpec, sha256 } from "../src/spec/save";

const temporaryDirectories: string[] = [];

afterEach(async () => {
	await Promise.all(
		temporaryDirectories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true })),
	);
});

test("malformed YAML reports its source line and column", async () => {
	const path = await createSpec("version: [\nproject: shop\n");
	const loaded = await loadSpec(path);

	expect(loaded.diagnostics[0]).toMatchObject({
		code: "YAML_SYNTAX",
		line: 1,
		column: 12,
	});
});

test("unknown fields report their source path, line, and column", async () => {
	const source =
		"version: 1\nproject: shop\napps:\n  api:\n    kind: hono\n    mystery: true\n";
	const path = await createSpec(source);
	const loaded = await loadSpec(path);

	expect(loaded.diagnostics).toContainEqual(
		expect.objectContaining({
			code: "UNKNOWN_FIELD",
			path: "apps.api.mystery",
			line: 6,
			column: 5,
		}),
	);
});

test("loading and saving a CRLF document without edits preserves every byte", async () => {
	const source = "# project comment\r\nversion: 1\r\nproject: shop\r\n";
	const path = await createSpec(source);
	const loaded = await loadSpec(path);

	expect(await saveSpec(loaded, sha256(source))).toBe(false);
	expect(await readFile(path)).toEqual(Buffer.from(source));
});

async function createSpec(source: string): Promise<string> {
	const directory = await mkdtemp(join(tmpdir(), "trpstack-t03-"));
	temporaryDirectories.push(directory);
	const path = join(directory, "stack.yaml");
	await writeFile(path, source);
	return path;
}

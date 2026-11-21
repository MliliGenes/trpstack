import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyEdit } from "../src/spec/edit";
import { loadSpec } from "../src/spec/load";
import { SpecChangedError, saveSpec, sha256 } from "../src/spec/save";

const temporaryDirectories: string[] = [];

afterEach(async () => {
	await Promise.all(
		temporaryDirectories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true })),
	);
});

test("typed set, add, and delete edits preserve unaffected comments and mapping order", async () => {
	const source = `# project comment\nversion: 1\nproject: shop\napps:\n  # API comment\n  api:\n    kind: hono\n    port: 3000\n  worker:\n    kind: bare\n`;
	const path = await createSpec(source);
	const loaded = await loadSpec(path);

	applyEdit(loaded.document, {
		type: "set_app_port",
		name: "api",
		value: 3001,
	});
	applyEdit(loaded.document, {
		type: "add_app",
		name: "web",
		value: { kind: "vite-react", port: 5173 },
	});
	applyEdit(loaded.document, { type: "delete_app", name: "worker" });
	await saveSpec(loaded, sha256(source));

	const saved = await readFile(path, "utf8");
	expect(saved).toContain("# project comment");
	expect(saved).toContain("# API comment");
	expect(saved).toContain("port: 3001");
	expect(saved).toContain("web:");
	expect(saved).not.toContain("worker:");
	expect(saved.indexOf("api:")).toBeLessThan(saved.indexOf("web:"));
});

test("newly added entries can be edited before saving", async () => {
	const source = "version: 1\nproject: shop\n";
	const path = await createSpec(source);
	const loaded = await loadSpec(path);

	applyEdit(loaded.document, {
		type: "add_app",
		name: "api",
		value: { kind: "hono" },
	});
	applyEdit(loaded.document, {
		type: "set_app_port",
		name: "api",
		value: 3000,
	});
	applyEdit(loaded.document, {
		type: "set_app_package",
		name: "api",
		package: "zod",
		version: "3.23.8",
	});
	await saveSpec(loaded, sha256(source));

	const saved = await readFile(path, "utf8");
	expect(saved).toContain("api:");
	expect(saved).toContain("port: 3000");
	expect(saved).toContain("zod: 3.23.8");
});

test("saving an unchanged document writes zero bytes", async () => {
	const source = "version: 1\nproject: shop\n";
	const path = await createSpec(source);
	const loaded = await loadSpec(path);

	const wrote = await saveSpec(loaded, sha256(source));

	expect(wrote).toBe(false);
	expect(await readFile(path, "utf8")).toBe(source);
});

test("save refuses to overwrite a spec changed outside the session", async () => {
	const source = "version: 1\nproject: shop\n";
	const path = await createSpec(source);
	const loaded = await loadSpec(path);
	applyEdit(loaded.document, { type: "set_project", value: "edited" });
	const externalSource = "version: 1\nproject: external\n";
	await writeFile(path, externalSource);

	await expect(saveSpec(loaded, sha256(source))).rejects.toBeInstanceOf(
		SpecChangedError,
	);
	expect(await readFile(path, "utf8")).toBe(externalSource);
});

async function createSpec(source: string): Promise<string> {
	const directory = await mkdtemp(join(tmpdir(), "trpstack-t04-"));
	temporaryDirectories.push(directory);
	const path = join(directory, "stack.yaml");
	await writeFile(path, source);
	return path;
}

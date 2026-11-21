import { afterEach, expect, test } from "bun:test";
import {
	chmod,
	mkdir,
	mkdtemp,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parse } from "yaml";

const cliPath = resolve("dist/trpstack");
const temporaryDirectories: string[] = [];

afterEach(async () => {
	await Promise.all(
		temporaryDirectories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true })),
	);
});

test("non-TTY no-argument invocation prints help", async () => {
	const directory = await createProject();
	const result = runCli(directory, []);
	expect(result.exitCode).toBe(0);
	expect(result.stdout).toContain("Usage:");
	expect(result.stderr).toBe("");
});

test("explicit tui command launches the companion from PATH and returns its status", async () => {
	const directory = await createProject();
	const binDirectory = join(directory, "bin");
	await mkdir(binDirectory);
	const companion = join(binDirectory, "trpstack-tui");
	await writeFile(
		companion,
		"#!/bin/sh\nprintf 'fake TUI launched\\n'\nexit 7\n",
	);
	await chmod(companion, 0o755);
	const result = Bun.spawnSync([cliPath, "tui"], {
		cwd: directory,
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
		env: { ...process.env, PATH: `${binDirectory}:${process.env.PATH ?? ""}` },
	});
	expect(result.exitCode).toBe(7);
	expect(result.stdout.toString()).toContain("fake TUI launched");
	expect(result.stderr.toString()).toBe("");
});

test("init creates a starter spec and never overwrites an existing one", async () => {
	const directory = await createProject();
	const created = runCli(directory, ["init", "demo", "--json"]);
	expect(created.exitCode).toBe(0);
	expect(parseJson(created.stdout)).toMatchObject({
		ok: true,
		command: "init",
		result: { project: "demo" },
	});
	const specPath = join(directory, "stack.yaml");
	const original = await readFile(specPath, "utf8");

	const second = runCli(directory, ["init", "replacement"]);
	expect(second.exitCode).not.toBe(0);
	expect(second.stderr).toContain("Refusing to overwrite existing file");
	expect(await readFile(specPath, "utf8")).toBe(original);
});

test("generate applies the project once and leaves a safe rerun unchanged", async () => {
	const directory = await createProject();
	expect(runCli(directory, ["init", "safe-rerun"]).exitCode).toBe(0);
	const first = runCli(directory, ["generate", "--json"]);
	expect(first.exitCode).toBe(0);
	expect(parseJson(first.stdout)).toMatchObject({
		ok: true,
		result: { created: expect.any(Number), updated: 0 },
	});

	const second = runCli(directory, ["generate", "--json"]);
	expect(second.exitCode).toBe(0);
	expect(parseJson(second.stdout)).toMatchObject({
		ok: true,
		result: { created: 0, updated: 0, unchanged: expect.any(Number) },
	});
});

test("add app and database edits the spec and generates their outputs", async () => {
	const directory = await createProject();
	expect(runCli(directory, ["init", "add-project"]).exitCode).toBe(0);
	const app = runCli(directory, [
		"add",
		"app",
		"api",
		"--kind",
		"hono",
		"--runtime",
		"node",
		"--port",
		"3000",
		"--package",
		"zod@3.23.8",
		"--json",
	]);
	expect(app.exitCode).toBe(0);
	expect(parseJson(app.stdout)).toMatchObject({
		ok: true,
		command: "add",
		result: {
			saved: { saved: true },
			applied: { updated: expect.any(Number) },
		},
	});
	const spec = parse(await readFile(join(directory, "stack.yaml"), "utf8"));
	expect(spec.apps.api).toMatchObject({
		kind: "hono",
		runtime: "node",
		port: 3000,
		packages: { zod: "3.23.8" },
	});
	const appManifest = JSON.parse(
		await readFile(join(directory, "apps/api/package.json"), "utf8"),
	);
	expect(appManifest.dependencies.zod).toBe("3.23.8");
	expect(appManifest.dependencies["@hono/node-server"]).toBe("2.1.11");

	const database = runCli(directory, [
		"add",
		"db",
		"cache",
		"--engine",
		"redis",
		"--no-volume",
		"--json",
	]);
	expect(database.exitCode).toBe(0);
	expect(
		parse(await readFile(join(directory, "stack.yaml"), "utf8")),
	).toMatchObject({
		databases: { cache: { engine: "redis", volume: false } },
	});
	expect(await readFile(join(directory, "compose.yaml"), "utf8")).toContain(
		"cache:",
	);
});

test("add rejects schema and generator-invalid apps without saving the draft", async () => {
	const directory = await createProject();
	expect(runCli(directory, ["init", "invalid-add"]).exitCode).toBe(0);
	const specPath = join(directory, "stack.yaml");
	const original = await readFile(specPath, "utf8");

	const invalidPort = runCli(directory, [
		"add",
		"app",
		"bad-port",
		"--kind",
		"hono",
		"--port",
		"70000",
		"--json",
	]);
	expect(invalidPort.exitCode).not.toBe(0);
	expect(invalidPort.stderr).toContain("The proposed spec edit is invalid");
	expect(await readFile(specPath, "utf8")).toBe(original);

	const unsupported = runCli(directory, [
		"add",
		"app",
		"bad-runtime",
		"--kind",
		"vite-react",
		"--runtime",
		"deno",
		"--json",
	]);
	expect(unsupported.exitCode).not.toBe(0);
	expect(unsupported.stderr).toContain("not supported with runtime deno");
	expect(await readFile(specPath, "utf8")).toBe(original);
});

test("generate protects owned edits unless forced and never overwrites untracked files", async () => {
	const directory = await createProject();
	expect(runCli(directory, ["init", "force-check"]).exitCode).toBe(0);
	expect(runCli(directory, ["generate"]).exitCode).toBe(0);
	const ownedPath = join(directory, "apps/web/src/App.jsx");
	await writeFile(ownedPath, "user edit\n");

	const blocked = runCli(directory, ["generate"]);
	expect(blocked.exitCode).not.toBe(0);
	expect(blocked.stderr).toContain("Plan contains file conflicts");
	expect(await readFile(ownedPath, "utf8")).toBe("user edit\n");

	const forced = runCli(directory, ["generate", "--force"]);
	expect(forced.exitCode).toBe(0);
	expect(await readFile(ownedPath, "utf8")).toContain("TRPSTACK STARTER");

	const untrackedDirectory = await createProject();
	expect(runCli(untrackedDirectory, ["init", "untracked-check"]).exitCode).toBe(
		0,
	);
	const untrackedPath = join(untrackedDirectory, "apps/web/src/App.jsx");
	await mkdirForFile(untrackedPath);
	await writeFile(untrackedPath, "keep untracked\n");
	const untracked = runCli(untrackedDirectory, ["generate", "--force"]);
	expect(untracked.exitCode).not.toBe(0);
	expect(untracked.stderr).toContain("Plan contains file conflicts");
	expect(await readFile(untrackedPath, "utf8")).toBe("keep untracked\n");
});

test("doctor reports tools and ports without modifying project files", async () => {
	const directory = await createProject();
	expect(runCli(directory, ["init", "doctor-check"]).exitCode).toBe(0);
	const specPath = join(directory, "stack.yaml");
	const before = await readFile(specPath, "utf8");
	const result = runCli(directory, ["doctor", "--json"]);
	expect(result.exitCode).toBe(0);
	const response = parseJson(result.stdout);
	expect(response).toMatchObject({
		ok: true,
		command: "doctor",
		result: {
			tools: {
				bun: { available: true },
				deno: { available: expect.any(Boolean) },
				dockerCompose: { available: expect.any(Boolean) },
			},
			ports: [{ port: 5173, available: expect.any(Boolean) }],
		},
	});
	expect(await readFile(specPath, "utf8")).toBe(before);
	expect(
		await Bun.file(join(directory, ".trpstack/manifest.json")).exists(),
	).toBe(false);
});

test("unknown command and malformed options use nonzero usage exits", async () => {
	const directory = await createProject();
	const unknown = runCli(directory, ["not-a-command"]);
	expect(unknown.exitCode).toBe(2);
	expect(unknown.stderr).toContain("Unknown command");
	const missingOption = runCli(directory, ["add", "app", "api", "--kind"]);
	expect(missingOption.exitCode).toBe(2);
	expect(missingOption.stderr).toContain("--kind requires a value");
});

function runCli(cwd: string, args: string[]) {
	const result = Bun.spawnSync([cliPath, ...args], {
		cwd,
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	return {
		exitCode: result.exitCode,
		stdout: result.stdout.toString(),
		stderr: result.stderr.toString(),
	};
}

function parseJson(output: string): Record<string, unknown> {
	return JSON.parse(output) as Record<string, unknown>;
}

async function createProject(): Promise<string> {
	const directory = await mkdtemp(join(tmpdir(), "trpstack-t14-"));
	temporaryDirectories.push(directory);
	return directory;
}

async function mkdirForFile(path: string): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
}

import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
	MAX_BRIDGE_LINE_BYTES,
	runBridge as runBridgeProtocol,
} from "../src/cli/bridge";
import { CoreSession } from "../src/core/session";

const cliPath = resolve("dist/trpstack");
const temporaryDirectories: string[] = [];
const validSpec = "version: 1\nproject: shop\napps:\n  api:\n    kind: hono\n";

afterEach(async () => {
	await Promise.all(
		temporaryDirectories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true })),
	);
});

test("subprocess handles every operation and echoes request ids", async () => {
	const output = await runBridge(
		[
			{ id: 1, op: "open", args: { path: "stack.yaml" } },
			{
				id: 2,
				op: "edit",
				args: { type: "set_app_port", name: "api", value: 3001 },
			},
			{ id: 3, op: "validate" },
			{ id: 4, op: "preview" },
			{ id: 5, op: "save" },
			{ id: 6, op: "apply" },
			{ id: 7, op: "doctor" },
		].map((request) => JSON.stringify(request)),
	);

	expect(output.exitCode).toBe(0);
	expect(output.stderr).toBe("");
	expect(output.responses).toHaveLength(7);
	expect(output.responses.map(({ id }) => id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
	expect(output.responses[0]).toMatchObject({
		ok: true,
		result: { revision: 0, dirty: false, spec: { project: "shop" } },
	});
	expect(output.responses[1]).toMatchObject({
		ok: true,
		result: { revision: 1, dirty: true, validation: [] },
	});
	expect(output.responses[2]).toMatchObject({
		ok: true,
		result: { revision: 1, dirty: true, validation: [] },
	});
	expect(output.responses[3]).toMatchObject({
		ok: true,
		result: {
			revision: 1,
			unsaved: true,
			files: expect.arrayContaining([
				expect.objectContaining({ path: "compose.yaml", status: "create" }),
			]),
		},
	});
	expect(output.responses[4]).toMatchObject({
		ok: true,
		result: { revision: 1, saved: true, dirty: false },
	});
	expect(output.responses[5]).toMatchObject({
		ok: true,
		result: {
			revision: 1,
			created: expect.any(Number),
			updated: 0,
		},
	});
	expect(output.responses[6]).toMatchObject({
		ok: true,
		result: {
			tools: {
				bun: { available: true },
				docker: { available: expect.any(Boolean) },
			},
			ports: [{ port: 3001, available: expect.any(Boolean) }],
		},
	});
});

test("an unconfigured core session retains GENERATOR_UNAVAILABLE behavior", async () => {
	const responses: string[] = [];
	const directory = await mkdtemp(join(tmpdir(), "trpstack-t14-bridge-"));
	temporaryDirectories.push(directory);
	const specPath = join(directory, "stack.yaml");
	await writeFile(specPath, validSpec);
	const requests = [
		{ id: 1, op: "open", args: { path: specPath } },
		{ id: 2, op: "preview" },
		{ id: 3, op: "save" },
		{ id: 4, op: "apply" },
	]
		.map((request) => `${JSON.stringify(request)}\n`)
		.join("");
	const input = (async function* () {
		yield new TextEncoder().encode(requests);
	})();
	await runBridgeProtocol({
		input,
		session: new CoreSession(),
		write: (line) => responses.push(line),
	});
	const parsed = responses.map((line) => JSON.parse(line));
	expect(parsed[1]).toMatchObject({
		id: 2,
		ok: false,
		error: { code: "GENERATOR_UNAVAILABLE" },
	});
	expect(parsed[3]).toMatchObject({
		id: 4,
		ok: false,
		error: { code: "GENERATOR_UNAVAILABLE" },
	});
});

test("malformed JSON, invalid requests, and unknown operations use stable errors", async () => {
	const output = await runBridge([
		"{",
		JSON.stringify({ op: "validate" }),
		JSON.stringify({ id: 2, op: "not-real" }),
		JSON.stringify({ id: 3, op: "validate", args: [] }),
	]);

	expect(output.responses).toEqual([
		{
			id: null,
			ok: false,
			error: {
				code: "INVALID_JSON",
				message: "Request line is not valid JSON.",
			},
		},
		{
			id: null,
			ok: false,
			error: {
				code: "INVALID_REQUEST",
				message: "Request requires an integer id and string op.",
			},
		},
		{
			id: 2,
			ok: false,
			error: {
				code: "UNKNOWN_OPERATION",
				message: "Unknown operation: not-real",
			},
		},
		{
			id: 3,
			ok: false,
			error: { code: "INVALID_REQUEST", message: "args must be an object." },
		},
	]);
});

test("rejects request lines larger than the protocol limit", async () => {
	const output = await runBridge(["x".repeat(MAX_BRIDGE_LINE_BYTES + 1)]);

	expect(output.responses).toEqual([
		{
			id: null,
			ok: false,
			error: {
				code: "LINE_TOO_LARGE",
				message: `Bridge request line exceeds ${MAX_BRIDGE_LINE_BYTES} bytes.`,
			},
		},
	]);
});

test("keeps protocol JSON on stdout and diagnostics on stderr", async () => {
	const output = await runBridge([
		JSON.stringify({ id: 1, op: "open", args: { path: "." } }),
	]);

	expect(output.responses).toHaveLength(1);
	expect(output.responses[0]).toMatchObject({
		id: 1,
		ok: false,
		error: { code: "OPERATION_FAILED" },
	});
	expect(output.stderr).toContain("bridge operation open failed:");
});

test("a restarted bridge starts a fresh session and the version is enforced", async () => {
	const first = await runBridge([
		JSON.stringify({ id: 1, op: "open", args: { path: "stack.yaml" } }),
		JSON.stringify({
			id: 2,
			op: "edit",
			args: { type: "set_project", value: "unsaved" },
		}),
	]);
	const second = await runBridge([
		JSON.stringify({ id: 3, op: "open", args: { path: "stack.yaml" } }),
	]);
	const unsupported = Bun.spawnSync([cliPath, "bridge", "--protocol", "2"], {
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});

	expect(first.exitCode).toBe(0);
	expect(second.exitCode).toBe(0);
	expect(second.responses[0]).toMatchObject({
		id: 3,
		ok: true,
		result: { revision: 0, spec: { project: "shop" } },
	});
	expect(unsupported.exitCode).toBe(2);
	expect(unsupported.stdout.toString()).toBe("");
	expect(unsupported.stderr.toString()).toContain(
		"Expected: trpstack bridge --protocol 1",
	);
});

async function runBridge(lines: string[]) {
	const directory = await mkdtemp(join(tmpdir(), "trpstack-t08-"));
	temporaryDirectories.push(directory);
	await writeFile(join(directory, "stack.yaml"), validSpec);
	const requestPath = join(directory, "requests.jsonl");
	await writeFile(requestPath, `${lines.join("\n")}\n`);
	const result = Bun.spawnSync([cliPath, "bridge", "--protocol", "1"], {
		cwd: directory,
		stdin: Bun.file(requestPath),
		stdout: "pipe",
		stderr: "pipe",
	});
	const stdout = result.stdout.toString();
	const responses = stdout
		.split("\n")
		.filter(Boolean)
		.map(
			(line) =>
				JSON.parse(line) as { id: number | null; [key: string]: unknown },
		);
	return {
		exitCode: result.exitCode,
		stdout,
		stderr: result.stderr.toString(),
		responses,
	};
}

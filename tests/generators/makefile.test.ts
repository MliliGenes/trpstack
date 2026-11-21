import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { generateMakefile } from "../../src/generators/makefile";
import { resolveSpec } from "../../src/ir/resolve";
import type { StackIR } from "../../src/ir/types";

const temporaryDirectories: string[] = [];

afterEach(async () => {
	await Promise.all(
		temporaryDirectories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true })),
	);
});

test("matches the generated Makefile golden", async () => {
	const ir = await fullStackIR();
	const generated = generateMakefile(ir);
	expect(generated.map(({ path }) => path)).toEqual(["Makefile"]);
	const makefile = generated[0];
	if (!makefile) throw new Error("Expected a generated Makefile.");
	expect(makefile.content).toBe(
		await readFile(
			resolve("tests/fixtures/golden/makefile/full-stack/Makefile"),
			"utf8",
		),
	);
});

test("GNU make dry-run accepts every standard, per-service, and custom target", async () => {
	const ir = await fullStackIR();
	const generated = generateMakefile(ir)[0];
	if (!generated) throw new Error("Expected a generated Makefile.");
	const makefile = generated.content;
	const directory = await mkdtemp(join(tmpdir(), "trpstack-t11-"));
	temporaryDirectories.push(directory);
	const makefilePath = join(directory, "Makefile");
	await writeFile(makefilePath, makefile);
	const services = [
		...ir.apps.map(({ name }) => name),
		...ir.databases.map(({ name }) => name),
	];
	const targets = [
		"help",
		"up",
		"down",
		"build",
		"logs",
		"ps",
		"reset",
		...services.flatMap((name) => [
			`up-${name}`,
			`build-${name}`,
			`stop-${name}`,
			`restart-${name}`,
			`logs-${name}`,
			`ps-${name}`,
		]),
		...Object.keys(ir.make.extraTargets),
	];

	for (const target of targets) {
		const result = Bun.spawnSync(
			["make", "--no-print-directory", "--dry-run", "-f", makefilePath, target],
			{ cwd: directory, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
		);
		expect(
			result.exitCode,
			`${target}: ${result.stderr.toString()}${result.stdout.toString()}`,
		).toBe(0);
	}
});

test("rejects custom names that collide with built-ins or service targets", async () => {
	const ir = await fullStackIR();
	for (const name of ["up", "up-api"]) {
		const collision = withCustomTarget(ir, name);
		expect(() => generateMakefile(collision)).toThrow(
			`Custom Make target collides with generated target: ${name}`,
		);
	}
});

test("rejects invalid custom target names", async () => {
	const ir = await fullStackIR();
	for (const name of ["Uppercase", "bad/name", "-leading"]) {
		expect(() => generateMakefile(withCustomTarget(ir, name))).toThrow(
			`Invalid custom Make target name: ${name}`,
		);
	}
});

test("escapes make dollar expansion while only emitting custom shell text", async () => {
	const directory = await mkdtemp(join(tmpdir(), "trpstack-t11-custom-"));
	temporaryDirectories.push(directory);
	const marker = join(directory, "must-not-exist");
	const ir = await fullStackIR();
	const custom = withCustomTarget(
		ir,
		"print-home",
		`touch ${marker} && printf '%s\\n' "$HOME"`,
	);
	const generated = generateMakefile(custom)[0];
	if (!generated) throw new Error("Expected a generated Makefile.");
	const makefile = generated.content;
	const makefilePath = join(directory, "Makefile");
	await writeFile(makefilePath, makefile);
	const result = Bun.spawnSync(
		[
			"make",
			"--no-print-directory",
			"--dry-run",
			"-f",
			makefilePath,
			"print-home",
		],
		{ cwd: directory, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
	);

	expect(result.exitCode, result.stderr.toString()).toBe(0);
	expect(result.stdout.toString()).toContain(`"$HOME"`);
	expect(await Bun.file(marker).exists()).toBe(false);
});

async function fullStackIR(): Promise<StackIR> {
	const source = await readFile("tests/fixtures/spec/full-stack.yaml", "utf8");
	return resolveSpec(parse(source));
}

function withCustomTarget(
	ir: StackIR,
	name: string,
	command = "echo custom",
): StackIR {
	return {
		...ir,
		make: { extraTargets: { [name]: command } },
	};
}

import { afterEach, expect, test } from "bun:test";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parse } from "yaml";
import { validateSpec } from "../src/spec/schema";

const repository = resolve(".");
const cliPath = join(repository, "dist/trpstack");
const temporaryDirectories: string[] = [];

afterEach(async () => {
	await Promise.all(
		temporaryDirectories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true })),
	);
});

test("README quickstart commands generate a valid project", async () => {
	const readme = await readFile(join(repository, "README.md"), "utf8");
	const quickstart = [...readme.matchAll(/^```sh\n([\s\S]*?)^```/gm)]
		.map((match) => match[1])
		.find((block) => block?.includes("trpstack init hello"));
	expect(quickstart).toBeDefined();
	if (!quickstart) return;

	const executablePath = shellQuote(dirname(cliPath));
	const commands = quickstart.replace(
		/^export PATH="\$PWD\/dist:\$PATH"$/m,
		`export PATH=${executablePath}:"$PATH"`,
	);
	expect(commands).not.toBe(quickstart);

	const directory = await mkdtemp(join(tmpdir(), "trpstack-docs-"));
	temporaryDirectories.push(directory);
	const result = Bun.spawnSync(["sh", "-eu", "-c", commands], {
		cwd: directory,
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	expect(result.exitCode).toBe(0);
	expect(result.stderr.toString()).toBe("");

	const projectDirectory = join(directory, "hello-stack");
	const spec = parse(
		await readFile(join(projectDirectory, "stack.yaml"), "utf8"),
	) as Record<string, unknown>;
	expect(validateSpec(spec)).toEqual([]);
	expect(spec).toMatchObject({
		project: "hello",
		apps: {
			api: {
				kind: "hono",
				runtime: "bun",
				port: 3000,
				packages: { zod: "3.23.8" },
			},
		},
		databases: { db: { engine: "postgres", version: "16" } },
	});
	expect(await Bun.file(join(projectDirectory, "compose.yaml")).exists()).toBe(
		true,
	);
	expect(
		JSON.parse(
			await readFile(join(projectDirectory, "apps/api/package.json"), "utf8"),
		).dependencies.zod,
	).toBe("3.23.8");
});

test("documentation links and YAML example artifacts resolve and validate", async () => {
	const markdownFiles = [
		"README.md",
		"docs/IDEA_AND_IMPLEMENTATION.md",
		"docs/RELEASE_NOTES.md",
		"docs/tui-walkthrough.md",
	];
	for (const markdownFile of markdownFiles) {
		const source = await readFile(join(repository, markdownFile), "utf8");
		for (const [, rawTarget] of source.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
			if (!rawTarget || /^(?:[a-z]+:|\/\/)/i.test(rawTarget)) continue;
			const target = decodeURIComponent(rawTarget.split("#", 1)[0] ?? "");
			const resolvedTarget = resolve(
				dirname(join(repository, markdownFile)),
				target,
			);
			await access(resolvedTarget);
		}
	}

	for (const example of ["minimal", "full-stack"]) {
		const source = await readFile(
			join(repository, `docs/examples/${example}/stack.yaml`),
			"utf8",
		);
		expect(validateSpec(parse(source))).toEqual([]);
	}
});

test("recorded TUI walkthrough is a complete asciinema v2 artifact", async () => {
	const lines = (
		await readFile(join(repository, "docs/tui-walkthrough.cast"), "utf8")
	)
		.trim()
		.split("\n");
	const [headerLine, ...eventLines] = lines;
	expect(headerLine).toBeDefined();
	const header = JSON.parse(headerLine ?? "null");
	expect(header).toMatchObject({ version: 2, width: 120, height: 40 });
	expect(eventLines.length).toBeGreaterThan(1);

	const events = eventLines.map((line) => JSON.parse(line) as unknown[]);
	let previousTime = 0;
	for (const event of events) {
		expect(event).toHaveLength(3);
		expect(typeof event[0]).toBe("number");
		expect(event[0]).toBeGreaterThanOrEqual(previousTime);
		expect(["o", "i"].includes(String(event[1]))).toBe(true);
		expect(typeof event[2]).toBe("string");
		previousTime = event[0] as number;
	}
	const output = events
		.filter((event) => event[1] === "o")
		.map((event) => event[2])
		.join("");
	const visibleText = stripAnsi(output);
	for (const stage of [
		"Project: hello",
		"Apps",
		"Preview",
		"Confirm apply",
		"Doctor",
	]) {
		expect(visibleText).toContain(stage);
	}
});

function shellQuote(value: string): string {
	return `'${value.replaceAll("'", "'\\''")}'`;
}

function stripAnsi(value: string): string {
	let visible = "";
	for (let index = 0; index < value.length; index += 1) {
		if (value.charCodeAt(index) === 27 && value[index + 1] === "[") {
			index += 2;
			while (
				index < value.length &&
				!(value.charCodeAt(index) >= 64 && value.charCodeAt(index) <= 126)
			) {
				index += 1;
			}
			continue;
		}
		visible += value[index];
	}
	return visible;
}

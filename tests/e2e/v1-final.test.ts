import { afterEach, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
	mkdir,
	mkdtemp,
	readFile,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parse } from "yaml";
import {
	applyGeneratedFiles,
	createPlan,
	type GeneratedFile,
} from "../../src/writer/plan";

const root = resolve(".");
const cli = join(root, "dist/trpstack");
const tui = join(root, "target/debug/trpstack-tui");
const reportPath = join(root, "test-results/e2e-report.json");
const dockerAvailable =
	Bun.which("docker") !== null &&
	Bun.spawnSync(["docker", "info", "--format", "{{.ServerVersion}}"], {
		stdin: "ignore",
		stdout: "ignore",
		stderr: "ignore",
	}).exitCode === 0;
const temporaryDirectories: string[] = [];
const activeProjects: Array<{
	directory: string;
	projectName: string;
	report: FixtureReport;
}> = [];
const report: E2eReport = {
	version: 1,
	startedAt: new Date().toISOString(),
	fixtures: [],
	writerSafety: "pending",
	pty: { status: "pending" },
};

type FixtureReport = {
	fixture: string;
	projectName: string;
	generated: boolean;
	composeHealthy: boolean;
	http: Array<{ app: string; url: string; status?: number }>;
	down: "pending" | "passed" | "failed";
};

type E2eReport = {
	version: 1;
	startedAt: string;
	fixtures: FixtureReport[];
	writerSafety: "pending" | "passed";
	pty: { status: "pending" | "passed"; project?: string };
};

const fixtureRuns = [
	{
		fixture: "single-app",
		apps: [{ name: "web", containerPort: 3000, path: "/health" }],
	},
	{
		fixture: "app-db",
		apps: [{ name: "api", containerPort: 3000, path: "/health" }],
	},
	{
		fixture: "full-stack",
		apps: [
			{ name: "web", containerPort: 5173, path: "/" },
			{ name: "api", containerPort: 3000, path: "/health" },
		],
	},
] as const;

afterEach(async () => {
	for (const project of activeProjects.splice(0)) {
		const result = compose(project.directory, project.projectName, [
			"down",
			"--volumes",
			"--remove-orphans",
			"--timeout",
			"20",
		]);
		project.report.down = result.exitCode === 0 ? "passed" : "failed";
	}
	await Promise.all(
		temporaryDirectories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true })),
	);
	await persistReport();
});

test("writer blocks symlink escapes and generated path collisions", async () => {
	const projectDir = await createProject("writer-project");
	const outsideDir = await createProject("writer-outside");
	await symlink(outsideDir, join(projectDir, "escape"), "dir");

	await expect(
		createPlan(
			projectDir,
			[{ path: "escape/outside.txt", content: "unsafe\n" }],
			{ generatorVersion: "0.1.0" },
		),
	).rejects.toThrow("symbolic link");
	await expect(
		createPlan(
			projectDir,
			[
				{ path: "nested", content: "file\n" },
				{ path: "nested/child.txt", content: "child\n" },
			],
			{ generatorVersion: "0.1.0" },
		),
	).rejects.toThrow("Generated path collision");
	await expect(
		createPlan(
			projectDir,
			[{ path: ".trpstack/manifest.json", content: "forged\n" }],
			{ generatorVersion: "0.1.0" },
		),
	).rejects.toThrow("reserved manifest");
	await expect(
		readFile(join(outsideDir, "outside.txt"), "utf8"),
	).rejects.toThrow();

	const generated: GeneratedFile[] = [
		{ path: "output.txt", content: "safe\n" },
	];
	const plan = await createPlan(projectDir, generated, {
		generatorVersion: "0.1.0",
	});
	await symlink(outsideDir, join(projectDir, ".trpstack"), "dir");
	await expect(applyGeneratedFiles(plan, generated)).rejects.toThrow(
		"symbolic link",
	);
	await expect(
		readFile(join(outsideDir, "manifest.json"), "utf8"),
	).rejects.toThrow();
	await expect(
		readFile(join(projectDir, "output.txt"), "utf8"),
	).rejects.toThrow();
	report.writerSafety = "passed";
});

test.skipIf(!dockerAvailable)(
	"generates, boots, checks HTTP, and stops all three project fixtures",
	async () => {
		for (const fixture of fixtureRuns) {
			const directory = await createProject(fixture.fixture);
			const projectName = `trpstack-t22-${fixture.fixture}-${randomUUID().slice(0, 8)}`;
			const fixtureReport: FixtureReport = {
				fixture: fixture.fixture,
				projectName,
				generated: false,
				composeHealthy: false,
				http: [],
				down: "pending",
			};
			report.fixtures.push(fixtureReport);
			activeProjects.push({ directory, projectName, report: fixtureReport });
			await persistReport();

			const source = await readFile(
				join(root, `tests/fixtures/spec/${fixture.fixture}.yaml`),
				"utf8",
			);
			await writeFile(join(directory, "stack.yaml"), source);
			const generate = Bun.spawnSync([cli, "generate", "--json"], {
				cwd: directory,
				stdin: "ignore",
				stdout: "pipe",
				stderr: "pipe",
			});
			expect(
				generate.exitCode,
				`${generate.stdout.toString()}\n${generate.stderr.toString()}`,
			).toBe(0);
			expect(JSON.parse(generate.stdout.toString())).toMatchObject({
				ok: true,
				command: "generate",
			});
			fixtureReport.generated = true;
			await persistReport();

			const appPorts = new Map<string, number>();
			for (const app of fixture.apps) {
				appPorts.set(app.name, await availablePort());
			}
			await writeFile(
				join(directory, ".env"),
				`${[
					"TRPSTACK_DB_USER=trpstack",
					"TRPSTACK_DB_PASSWORD=t22-local-test-only",
					"TRPSTACK_DB_DATABASE=trpstack",
					"TRPSTACK_DB_ROOT_USER=trpstack",
					"TRPSTACK_DB_ROOT_PASSWORD=t22-local-test-only",
					...fixture.apps.map(
						(app) =>
							`TRPSTACK_${app.name.toUpperCase().replaceAll("-", "_")}_PORT=${appPorts.get(app.name)}`,
					),
				].join("\n")}\n`,
			);

			const up = compose(directory, projectName, [
				"up",
				"--detach",
				"--build",
				"--wait",
				"--wait-timeout",
				"240",
			]);
			expect(
				up.exitCode,
				`${up.stdout.toString()}\n${up.stderr.toString()}`,
			).toBe(0);
			fixtureReport.composeHealthy = true;
			await persistReport();

			for (const app of fixture.apps) {
				const hostPort = appPorts.get(app.name);
				if (hostPort === undefined) throw new Error(`No port for ${app.name}`);
				const url = `http://127.0.0.1:${hostPort}${app.path}`;
				const response = await requestEventually(url, directory, projectName);
				expect(response.status).toBe(200);
				if (app.path === "/health") {
					expect(await response.json()).toEqual({ status: "ok" });
				}
				fixtureReport.http.push({
					app: app.name,
					url,
					status: response.status,
				});
				await persistReport();
			}

			const down = compose(directory, projectName, [
				"down",
				"--volumes",
				"--remove-orphans",
				"--timeout",
				"20",
			]);
			expect(down.exitCode, down.stderr.toString()).toBe(0);
			fixtureReport.down = "passed";
			const activeIndex = activeProjects.findIndex(
				(project) => project.projectName === projectName,
			);
			if (activeIndex >= 0) activeProjects.splice(activeIndex, 1);
			await persistReport();
		}
	},
	{ timeout: 1_200_000 },
);

test("PTY edits and saves a spec through the bridge", async () => {
	const directory = await createProject("pty-save");
	const projectName = "pty-before";
	const init = Bun.spawnSync([cli, "init", projectName], {
		cwd: directory,
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	expect(init.exitCode, init.stderr.toString()).toBe(0);
	report.pty = { status: "pending", project: directory };
	await persistReport();

	const result = Bun.spawnSync(
		["python3", join(root, "tests/e2e/pty-save.py"), tui, cli, directory],
		{ stdin: "ignore", stdout: "pipe", stderr: "pipe" },
	);
	expect(
		result.exitCode,
		`${result.stdout.toString()}\n${result.stderr.toString()}`,
	).toBe(0);
	const saved = parse(
		await readFile(join(directory, "stack.yaml"), "utf8"),
	) as { project?: string };
	expect(saved.project).toBe("pty-saved");
	report.pty.status = "passed";
	await persistReport();
});

async function createProject(name: string): Promise<string> {
	const directory = await mkdtemp(join(tmpdir(), `trpstack-t22-${name}-`));
	temporaryDirectories.push(directory);
	return directory;
}

async function availablePort(): Promise<number> {
	const server = createServer();
	await new Promise<void>((resolvePromise, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", resolvePromise);
	});
	const address = server.address();
	if (!address || typeof address === "string") {
		throw new Error("Could not determine an available TCP port.");
	}
	const port = address.port;
	await new Promise<void>((resolvePromise, reject) => {
		server.close((error) => (error ? reject(error) : resolvePromise()));
	});
	return port;
}

function compose(directory: string, projectName: string, args: string[]) {
	return Bun.spawnSync(
		[
			"docker",
			"compose",
			"--project-name",
			projectName,
			"--file",
			"compose.yaml",
			...args,
		],
		{
			cwd: directory,
			stdin: "ignore",
			stdout: "pipe",
			stderr: "pipe",
		},
	);
}

async function requestEventually(
	url: string,
	directory: string,
	projectName: string,
): Promise<Response> {
	let lastFailure = "No response";
	for (let attempt = 0; attempt < 90; attempt += 1) {
		try {
			const response = await fetch(url, {
				signal: AbortSignal.timeout(2_000),
			});
			if (response.status === 200) return response;
			lastFailure = `HTTP ${response.status}`;
		} catch (error) {
			lastFailure = error instanceof Error ? error.message : String(error);
		}
		await Bun.sleep(500);
	}
	const logs = compose(directory, projectName, ["logs", "--no-color"]);
	throw new Error(
		`Timed out waiting for ${url}: ${lastFailure}\n${logs.stdout.toString()}\n${logs.stderr.toString()}`,
	);
}

async function persistReport(): Promise<void> {
	await mkdir(dirname(reportPath), { recursive: true });
	await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
}

import { afterEach, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateDockerfiles } from "../../src/generators/dockerfile";
import type { AppIR, StackIR } from "../../src/ir/types";
import type { Runtime } from "../../src/spec/schema";

const runtimes: Runtime[] = ["node", "bun", "deno"];
const dockerAvailable =
	Bun.which("docker") !== null &&
	Bun.spawnSync(["docker", "info", "--format", "{{.ServerVersion}}"], {
		stdin: "ignore",
		stdout: "ignore",
		stderr: "ignore",
	}).exitCode === 0;
const temporaryDirectories: string[] = [];
const imageTags: string[] = [];

afterEach(async () => {
	await Promise.all(
		temporaryDirectories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true })),
	);
	for (const tag of imageTags.splice(0)) {
		if (dockerAvailable) {
			Bun.spawnSync(["docker", "image", "rm", "--force", tag], {
				stdin: "ignore",
				stdout: "ignore",
				stderr: "ignore",
			});
		}
	}
});

for (const runtime of runtimes) {
	test.skipIf(!dockerAvailable)(
		`builds the ${runtime} Dockerfile runtime target`,
		async () => {
			const projectDir = await mkdtemp(
				join(tmpdir(), `trpstack-t09-${runtime}-`),
			);
			temporaryDirectories.push(projectDir);
			const generated = generateDockerfiles(makeStack(runtime));
			for (const file of generated) {
				const destination = join(projectDir, file.path);
				await mkdir(join(destination, ".."), { recursive: true });
				await writeFile(destination, file.content);
			}
			await writeRuntimeFixtures(projectDir, runtime);

			const tag = `trpstack-t09-${runtime}-${randomUUID().slice(0, 8)}`;
			imageTags.push(tag);
			const result = Bun.spawnSync(
				[
					"docker",
					"build",
					"--target",
					"runtime",
					"--file",
					"apps/api/Dockerfile",
					"--tag",
					tag,
					".",
				],
				{
					cwd: projectDir,
					stdin: "ignore",
					stdout: "pipe",
					stderr: "pipe",
				},
			);
			expect(
				result.exitCode,
				`${result.stdout.toString()}\n${result.stderr.toString()}`,
			).toBe(0);
		},
		{ timeout: 180_000 },
	);
}

async function writeRuntimeFixtures(projectDir: string, runtime: Runtime) {
	const appDir = join(projectDir, "apps", "api");
	await mkdir(appDir, { recursive: true });
	if (runtime === "node") {
		await writeFile(
			join(appDir, "package.json"),
			JSON.stringify(
				{
					name: "trpstack-docker-smoke",
					version: "1.0.0",
					scripts: {
						build: "node -e \"console.log('build')\"",
						start: "node index.js",
					},
				},
				null,
				2,
			),
		);
		await writeFile(join(appDir, "index.js"), "console.log('ok');\n");
		return;
	}
	if (runtime === "bun") {
		await writeFile(
			join(appDir, "package.json"),
			JSON.stringify(
				{
					name: "trpstack-docker-smoke",
					version: "1.0.0",
					scripts: { build: "true", start: "bun run index.ts" },
				},
				null,
				2,
			),
		);
		await writeFile(join(appDir, "index.ts"), "console.log('ok');\n");
		return;
	}
	await writeFile(
		join(appDir, "deno.json"),
		JSON.stringify(
			{
				tasks: {
					build: "deno check main.ts",
					start: "run --allow-net main.ts",
				},
			},
			null,
			2,
		),
	);
	await writeFile(join(appDir, "main.ts"), "console.log('ok');\n");
}

function makeStack(runtime: Runtime): StackIR {
	const app: AppIR = {
		name: "api",
		kind: "hono",
		runtime,
		packages: {},
		port: 3000,
		dependsOn: [],
		env: {},
		healthcheck: {
			command: ["CMD", "node", "-e", "process.exit(0)"],
			intervalSeconds: 30,
			timeoutSeconds: 5,
			retries: 3,
		},
	};
	return {
		version: 1,
		project: "dockerfile-e2e",
		runtime,
		apps: [app],
		databases: [],
		make: { extraTargets: {} },
	};
}

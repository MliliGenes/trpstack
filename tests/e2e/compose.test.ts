import { afterEach, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { generateCompose } from "../../src/generators/compose";
import { generateDockerfiles } from "../../src/generators/dockerfile";
import type { AppIR, DatabaseIR, StackIR } from "../../src/ir/types";

const dockerAvailable =
	Bun.which("docker") !== null &&
	Bun.spawnSync(["docker", "info", "--format", "{{.ServerVersion}}"], {
		stdin: "ignore",
		stdout: "ignore",
		stderr: "ignore",
	}).exitCode === 0;
const activeProjects: Array<{ directory: string; projectName: string }> = [];
const temporaryDirectories: string[] = [];

afterEach(async () => {
	for (const project of activeProjects.splice(0)) {
		compose(project.directory, project.projectName, [
			"down",
			"--volumes",
			"--remove-orphans",
		]);
	}
	await Promise.all(
		temporaryDirectories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true })),
	);
});

test.skipIf(!dockerAvailable)(
	"validates merged production and development Compose configuration",
	async () => {
		const project = await createProject("compose-config");
		const ir = fullStackIR();
		await writeGenerated(project.directory, ir);
		await writeFile(
			join(project.directory, ".env"),
			"TRPSTACK_DB_USER=trpstack\nTRPSTACK_DB_PASSWORD=test-password\nTRPSTACK_DB_DATABASE=shop\nTRPSTACK_WEB_PORT=43173\nTRPSTACK_API_PORT=43174\n",
		);
		const result = compose(project.directory, project.projectName, ["config"]);

		expect(result.exitCode, result.stderr.toString()).toBe(0);
		const config = parse(result.stdout.toString());
		expect(config.services.api.depends_on).toEqual({
			db: { condition: "service_healthy", required: true },
			cache: { condition: "service_healthy", required: true },
		});
		expect(config.services.db.healthcheck.test).toEqual([
			"CMD-SHELL",
			"pg_isready -U $${POSTGRES_USER} -d $${POSTGRES_DB}",
		]);
		expect(config.services.db.volumes).toHaveLength(1);
		expect(config.services.cache.volumes).toBeUndefined();
		expect(config.services.api.command).toEqual(["npm", "run", "dev"]);
		const apiBindMount = config.services.api.volumes.find(
			(mount: { target: string }) => mount.target === "/app",
		);
		expect(apiBindMount).toMatchObject({ type: "bind", target: "/app" });
		expect(apiBindMount.source).toEndWith("/apps/api");
	},
	{ timeout: 30_000 },
);

test.skipIf(!dockerAvailable)(
	"boots Postgres, Redis, and MongoDB with generated healthchecks",
	async () => {
		for (const engine of ["postgres", "redis", "mongodb"] as const) {
			const project = await createProject(`store-${engine}`);
			const database: DatabaseIR = {
				name: "db",
				engine,
				version: engine === "postgres" ? "16" : engine === "redis" ? "7" : "8",
				volume: true,
			};
			await writeGenerated(
				project.directory,
				makeStack(project.projectName, [], [database]),
			);
			await writeFile(join(project.directory, ".env"), databaseEnv(engine));
			const result = compose(project.directory, project.projectName, [
				"up",
				"--detach",
				"--wait",
				"db",
			]);
			expect(result.exitCode, `${engine}: ${result.stderr.toString()}`).toBe(0);
			const down = compose(project.directory, project.projectName, [
				"down",
				"--volumes",
				"--remove-orphans",
			]);
			expect(down.exitCode, `${engine}: ${down.stderr.toString()}`).toBe(0);
			activeProjects.splice(activeProjects.indexOf(project), 1);
		}
	},
	{ timeout: 300_000 },
);

test.skipIf(!dockerAvailable)(
	"development bind mount reflects edits made on the host",
	async () => {
		const project = await createProject("bind-mount");
		const app = makeApp("api", "node", 3000);
		await writeGenerated(
			project.directory,
			makeStack(project.projectName, [app]),
		);
		await mkdir(join(project.directory, "apps", "api"), { recursive: true });
		await writeFile(
			join(project.directory, "apps", "api", "package.json"),
			JSON.stringify(
				{
					name: "trpstack-compose-bind-mount",
					version: "1.0.0",
					scripts: {
						build: "true",
						dev: "node server.js",
						start: "node server.js",
					},
				},
				null,
				2,
			),
		);
		await writeFile(
			join(project.directory, "apps", "api", "server.js"),
			"require('http').createServer((req, res) => res.end(require('fs').readFileSync('/app/message.txt', 'utf8'))).listen(3000, '0.0.0.0');\n",
		);
		const messagePath = join(project.directory, "apps", "api", "message.txt");
		await writeFile(messagePath, "before\n");
		await writeFile(
			join(project.directory, ".env"),
			"TRPSTACK_API_PORT=43175\n",
		);

		const up = compose(project.directory, project.projectName, [
			"up",
			"--detach",
			"--build",
			"api",
		]);
		expect(up.exitCode, up.stderr.toString()).toBe(0);
		const readMounted = () =>
			compose(project.directory, project.projectName, [
				"exec",
				"--no-TTY",
				"api",
				"cat",
				"/app/message.txt",
			]);
		expect(readMounted().stdout.toString()).toBe("before\n");
		await writeFile(messagePath, "after\n");
		expect(readMounted().stdout.toString()).toBe("after\n");
	},
	{ timeout: 180_000 },
);

async function createProject(name: string) {
	const directory = await mkdtemp(join(tmpdir(), `trpstack-t10-${name}-`));
	temporaryDirectories.push(directory);
	const projectName = `t10-${name}-${randomUUID().slice(0, 8)}`;
	const project = { directory, projectName };
	activeProjects.push(project);
	return project;
}

async function writeGenerated(projectDir: string, ir: StackIR) {
	for (const file of [...generateCompose(ir), ...generateDockerfiles(ir)]) {
		const destination = join(projectDir, file.path);
		await mkdir(join(destination, ".."), { recursive: true });
		await writeFile(destination, file.content);
	}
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
			"--file",
			"compose.dev.yaml",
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

function databaseEnv(engine: DatabaseIR["engine"]): string {
	if (engine === "postgres") {
		return "TRPSTACK_DB_USER=trpstack\nTRPSTACK_DB_PASSWORD=test-password\nTRPSTACK_DB_DATABASE=trpstack\n";
	}
	if (engine === "mongodb") {
		return "TRPSTACK_DB_ROOT_USER=trpstack\nTRPSTACK_DB_ROOT_PASSWORD=test-password\n";
	}
	return "";
}

function fullStackIR(): StackIR {
	const web = makeApp("web", "bun", 5173);
	const api = { ...makeApp("api", "node", 3000), dependsOn: ["db", "cache"] };
	return makeStack(
		"shop",
		[web, api],
		[
			{ name: "db", engine: "postgres", version: "16", volume: true },
			{ name: "cache", engine: "redis", version: "7", volume: false },
		],
	);
}

function makeApp(name: string, runtime: AppIR["runtime"], port: number): AppIR {
	return {
		name,
		kind: runtime === "bun" ? "vite-react" : "hono",
		runtime,
		packages: {},
		port,
		dependsOn: [],
		env: {},
		healthcheck: {
			command: ["CMD", "node", "-e", "process.exit(0)"],
			intervalSeconds: 30,
			timeoutSeconds: 5,
			retries: 3,
		},
	};
}

function makeStack(
	project: string,
	apps: AppIR[],
	databases: DatabaseIR[] = [],
): StackIR {
	return {
		version: 1,
		project,
		runtime: "node",
		apps,
		databases,
		make: { extraTargets: {} },
	};
}

import { afterEach, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateAppSkeletons } from "../../src/generators/apps";
import { runtimeImages } from "../../src/generators/dockerfile/catalog";
import type { AppIR, StackIR } from "../../src/ir/types";
import type { AppKind, Runtime } from "../../src/spec/schema";

const dockerAvailable =
	Bun.which("docker") !== null &&
	Bun.spawnSync(["docker", "info", "--format", "{{.ServerVersion}}"], {
		stdin: "ignore",
		stdout: "ignore",
		stderr: "ignore",
	}).exitCode === 0;
const activeContainers: string[] = [];
const temporaryDirectories: string[] = [];
const apiPorts = [3000, 3001, 3002, 3003];
const packageVersions = {
	"@hono/node-server": "2.1.11",
	express: "5.3.0",
	fastify: "5.12.8",
	hono: "4.13.19",
	react: "19.3.1",
	"react-dom": "19.3.1",
	vite: "8.3.8",
};

afterEach(async () => {
	for (const name of activeContainers.splice(0)) {
		Bun.spawnSync(["docker", "rm", "--force", name], {
			stdin: "ignore",
			stdout: "ignore",
			stderr: "ignore",
		});
	}
	await Promise.all(
		temporaryDirectories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true })),
	);
});

test.skipIf(!dockerAvailable)(
	"installs and starts every app kind on Node, Bun, and Deno runtimes",
	async () => {
		for (const runtime of ["node", "bun", "deno"] as const) {
			const directory = await createProject(runtime);
			const ir = makeStack(
				`trpstack-t12-${runtime}-${randomUUID().slice(0, 8)}`,
				runtime,
			);
			for (const file of generateAppSkeletons(ir)) {
				const destination = join(directory, file.path);
				const parent = destination.slice(0, destination.lastIndexOf("/"));
				await mkdir(parent, { recursive: true });
				await writeFile(destination, file.content);
			}
			if (runtime === "deno") {
				await writeDenoConfig(directory);
			} else {
				await writeTestPackageManifest(directory);
			}
			const startScriptPath = join(directory, "start.sh");
			await writeFile(startScriptPath, startScript(runtime));

			const containerName = `trpstack-t12-${runtime}-${randomUUID().slice(0, 8)}`;
			activeContainers.push(containerName);
			const args = ["docker", "run", "--detach", "--name", containerName];
			const ports = runtime === "deno" ? apiPorts : [5173, ...apiPorts];
			for (const port of ports) args.push("--publish", `127.0.0.1::${port}`);
			args.push(
				"--mount",
				`type=bind,source=${directory},target=/workspace`,
				"--workdir",
				"/workspace",
				"--entrypoint",
				"sh",
				runtimeImages[runtime],
				"/workspace/start.sh",
			);
			const started = Bun.spawnSync(args, {
				stdin: "ignore",
				stdout: "pipe",
				stderr: "pipe",
			});
			expect(
				started.exitCode,
				`${started.stdout.toString()}\n${started.stderr.toString()}`,
			).toBe(0);

			const mappedPorts = new Map<number, number>();
			for (const port of ports) {
				mappedPorts.set(port, await hostPort(containerName, port));
			}
			const checks: Array<[number, string]> = [
				[3000, "/health"],
				[3001, "/health"],
				[3002, "/health"],
				[3003, "/health"],
				...(runtime === "deno" ? [] : [[5173, "/"] as [number, string]]),
			];
			for (const [port, path] of checks) {
				const response = await requestEventually(
					`http://127.0.0.1:${mappedPorts.get(port)}${path}`,
					containerName,
				);
				expect(response.status).toBe(200);
				if (path === "/health") {
					expect(await response.json()).toEqual({ status: "ok" });
				}
			}
			if (runtime !== "deno") {
				const viteModule = await requestEventually(
					`http://127.0.0.1:${mappedPorts.get(5173)}/src/App.jsx`,
					containerName,
				);
				expect(await viteModule.text()).toContain("Clicks:");
			}

			Bun.spawnSync(["docker", "rm", "--force", containerName], {
				stdin: "ignore",
				stdout: "ignore",
				stderr: "ignore",
			});
			activeContainers.splice(activeContainers.indexOf(containerName), 1);
		}
	},
	{ timeout: 600_000 },
);

async function createProject(runtime: Runtime): Promise<string> {
	const directory = await mkdtemp(join(tmpdir(), `trpstack-t12-${runtime}-`));
	temporaryDirectories.push(directory);
	return directory;
}

async function writeTestPackageManifest(directory: string) {
	const packageJson = {
		name: "trpstack-app-smoke",
		private: true,
		type: "module",
		dependencies: packageVersions,
	};
	await writeFile(
		join(directory, "package.json"),
		`${JSON.stringify(packageJson, null, 2)}\n`,
	);
}

async function writeDenoConfig(directory: string) {
	const imports = Object.fromEntries(
		Object.entries(packageVersions).map(([name, version]) => [
			name,
			`npm:${name}@${version}`,
		]),
	);
	imports["react-dom/"] = `npm:react-dom@${packageVersions["react-dom"]}/`;
	await writeFile(
		join(directory, "deno.json"),
		`${JSON.stringify({ imports }, null, 2)}\n`,
	);
}

function startScript(runtime: Runtime): string {
	const launch = (app: string) => {
		const entry =
			app === "bare" ? `apps/${app}/server.js` : `apps/${app}/src/server.js`;
		switch (runtime) {
			case "node":
				return `node ${entry}`;
			case "bun":
				return `bun run ${entry}`;
			case "deno":
				return `deno run --allow-all ${entry}`;
		}
	};
	const vite =
		runtime === "node"
			? "./node_modules/.bin/vite apps/web"
			: runtime === "bun"
				? "bun x vite apps/web"
				: "deno run --allow-all npm:vite@8.3.8 apps/web";
	const install =
		runtime === "node"
			? "npm install --no-audit --no-fund"
			: runtime === "bun"
				? "bun install --no-progress"
				: "deno cache apps/hono/src/server.js apps/express/src/server.js apps/fastify/src/server.js apps/bare/server.js";
	const commands = [
		"set -eu",
		install,
		`${launch("hono")} &`,
		`${launch("express")} &`,
		`${launch("fastify")} &`,
		`${launch("bare")} &`,
	];
	if (runtime !== "deno") {
		commands.push(`${vite} --host 0.0.0.0 --port 5173 --strictPort &`);
	}
	commands.push("wait", "");
	return commands.join("\n");
}

async function hostPort(containerName: string, port: number): Promise<number> {
	const result = Bun.spawnSync(
		["docker", "port", containerName, `${port}/tcp`],
		{
			stdin: "ignore",
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	expect(result.exitCode, result.stderr.toString()).toBe(0);
	const mapping = result.stdout
		.toString()
		.trim()
		.split("\n")
		.find((line) => line.startsWith("127.0.0.1:"));
	if (!mapping) throw new Error(`No host port mapping found for ${port}/tcp.`);
	return Number(mapping.slice(mapping.lastIndexOf(":") + 1));
}

async function requestEventually(
	url: string,
	containerName: string,
): Promise<Response> {
	let lastFailure = "No response";
	for (let attempt = 0; attempt < 120; attempt++) {
		try {
			const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
			if (response.status === 200) return response;
			lastFailure = `HTTP ${response.status}`;
		} catch (error) {
			lastFailure = error instanceof Error ? error.message : String(error);
		}
		await Bun.sleep(500);
	}
	const logs = Bun.spawnSync(["docker", "logs", containerName], {
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	throw new Error(
		`Timed out waiting for ${url}: ${lastFailure}\n${logs.stdout.toString()}\n${logs.stderr.toString()}`,
	);
}

function makeStack(project: string, runtime: Runtime): StackIR {
	const specifications: Array<[string, AppKind, number]> = [
		["web", "vite-react", 5173],
		["hono", "hono", 3000],
		["express", "express", 3001],
		["fastify", "fastify", 3002],
		["bare", "bare", 3003],
	];
	const apps: AppIR[] = specifications
		.filter(([, kind]) => !(runtime === "deno" && kind === "vite-react"))
		.map(([name, kind, port]) => ({
			name,
			kind,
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
		}));
	return {
		version: 1,
		project,
		runtime,
		apps,
		databases: [],
		make: { extraTargets: {} },
	};
}

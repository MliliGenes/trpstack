import { afterEach, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { generateAppSkeletons } from "../../src/generators/apps";
import { generateAppManifests } from "../../src/generators/apps/manifest";
import { runtimeImages } from "../../src/generators/dockerfile/catalog";
import { resolveSpec } from "../../src/ir/resolve";
import type { Runtime } from "../../src/spec/schema";

const dockerAvailable =
	Bun.which("docker") !== null &&
	Bun.spawnSync(["docker", "info", "--format", "{{.ServerVersion}}"], {
		stdin: "ignore",
		stdout: "ignore",
		stderr: "ignore",
	}).exitCode === 0;
const activeContainers: string[] = [];
const temporaryDirectories: string[] = [];

afterEach(async () => {
	for (const container of activeContainers.splice(0)) {
		Bun.spawnSync(["docker", "rm", "--force", container], {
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
	"installs generated Node, Bun, and Deno app manifests",
	async () => {
		const directory = await mkdtemp(join(tmpdir(), "trpstack-t13-manifests-"));
		temporaryDirectories.push(directory);
		const source = await readFile(
			"tests/fixtures/spec/app-manifests.yaml",
			"utf8",
		);
		const ir = resolveSpec(parse(source));
		const generated = [
			...generateAppSkeletons(ir),
			...generateAppManifests(ir),
		];
		for (const file of generated) {
			const destination = join(directory, file.path);
			await mkdir(join(destination, ".."), { recursive: true });
			await writeFile(destination, file.content);
		}
		await writeFile(
			join(directory, "package.json"),
			`${JSON.stringify({ private: true, workspaces: ["apps/*"] }, null, 2)}\n`,
		);

		const node = runContainer(
			directory,
			"node",
			"sh",
			"-lc",
			"npm install --workspaces --no-audit --no-fund && npm run build --workspace=nest-node",
		);
		assertSuccess("Node/npm workspace install and Nest build", node);

		const bun = runContainer(
			directory,
			"bun",
			"sh",
			"-lc",
			"bun install --no-progress && cd apps/nest-bun && bun run build",
		);
		assertSuccess("Bun workspace install and Nest build", bun);

		const denoApps = ir.apps
			.filter(({ runtime }) => runtime === "deno")
			.map(({ name }) => name);
		const denoScript = [
			"set -eu",
			...denoApps.map(
				(name) => `cd /workspace/apps/${name} && deno task build`,
			),
		].join(" && ");
		const deno = runContainer(directory, "deno", "sh", "-lc", denoScript);
		assertSuccess("Deno task build for every Deno app", deno);
	},
	{ timeout: 600_000 },
);

function runContainer(
	directory: string,
	runtime: Runtime,
	entrypoint: string,
	...args: string[]
) {
	const name = `trpstack-t13-${runtime}-${randomUUID().slice(0, 8)}`;
	activeContainers.push(name);
	return Bun.spawnSync(
		[
			"docker",
			"run",
			"--rm",
			"--name",
			name,
			"--mount",
			`type=bind,source=${directory},target=/workspace`,
			"--workdir",
			"/workspace",
			"--entrypoint",
			entrypoint,
			runtimeImages[runtime],
			...args,
		],
		{
			stdin: "ignore",
			stdout: "pipe",
			stderr: "pipe",
		},
	);
}

function assertSuccess(
	label: string,
	result: ReturnType<typeof Bun.spawnSync>,
): void {
	expect(
		result.exitCode,
		`${label} failed:\n${result.stdout?.toString() ?? ""}\n${result.stderr?.toString() ?? ""}`,
	).toBe(0);
}

import { afterEach, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateCompose } from "../../src/generators/compose";
import { generateMakefile } from "../../src/generators/makefile";
import type { StackIR } from "../../src/ir/types";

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
		Bun.spawnSync(
			[
				"docker",
				"compose",
				"--project-name",
				project.projectName,
				"--file",
				"compose.yaml",
				"--file",
				"compose.dev.yaml",
				"down",
				"--volumes",
				"--remove-orphans",
			],
			{
				cwd: project.directory,
				stdin: "ignore",
				stdout: "ignore",
				stderr: "ignore",
			},
		);
	}
	await Promise.all(
		temporaryDirectories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true })),
	);
});

test.skipIf(!dockerAvailable)(
	"generated up, ps, and down targets manage a Compose service",
	async () => {
		const directory = await mkdtemp(join(tmpdir(), "trpstack-t11-e2e-"));
		temporaryDirectories.push(directory);
		const projectName = `t11-make-${randomUUID().slice(0, 8)}`;
		activeProjects.push({ directory, projectName });
		const ir: StackIR = {
			version: 1,
			project: projectName,
			runtime: "bun",
			apps: [],
			databases: [
				{ name: "cache", engine: "redis", version: "7", volume: false },
			],
			make: { extraTargets: {} },
		};
		for (const file of [...generateCompose(ir), ...generateMakefile(ir)]) {
			await writeFile(join(directory, file.path), file.content);
		}

		const up = make(directory, "up");
		expect(
			up.exitCode,
			`${up.stdout.toString()}\n${up.stderr.toString()}`,
		).toBe(0);
		const ps = make(directory, "ps");
		expect(
			ps.exitCode,
			`${ps.stdout.toString()}\n${ps.stderr.toString()}`,
		).toBe(0);
		expect(ps.stdout.toString()).toContain("cache");
		const down = make(directory, "down");
		expect(
			down.exitCode,
			`${down.stdout.toString()}\n${down.stderr.toString()}`,
		).toBe(0);
		activeProjects.splice(0, 1);
	},
	{ timeout: 90_000 },
);

function make(directory: string, target: string) {
	return Bun.spawnSync(["make", "--no-print-directory", target], {
		cwd: directory,
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
}

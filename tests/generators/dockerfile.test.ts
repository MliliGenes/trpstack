import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { generateDockerfiles } from "../../src/generators/dockerfile";
import type { AppIR, StackIR } from "../../src/ir/types";
import type { Runtime } from "../../src/spec/schema";

const runtimes: Runtime[] = ["node", "bun", "deno"];

for (const runtime of runtimes) {
	test(`matches Dockerfile goldens for ${runtime}`, async () => {
		const generated = generateDockerfiles(makeStack(runtime));
		expect(generated.map(({ path }) => path)).toEqual([
			".dockerignore",
			"apps/api/Dockerfile",
		]);
		for (const file of generated) {
			const expectedPath = resolve(
				`tests/fixtures/golden/dockerfile/${runtime}/${file.path}`,
			);
			expect(file.content).toBe(await readFile(expectedPath, "utf8"));
		}
	});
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
		project: "dockerfile-golden",
		runtime,
		apps: [app],
		databases: [],
		make: { extraTargets: {} },
	};
}

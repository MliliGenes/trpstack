import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { generateDockerfiles } from "../../src/generators/dockerfile";
import type { AppIR, StackIR } from "../../src/ir/types";
import type { Runtime } from "../../src/spec/schema";

const runtimes: Runtime[] = ["node", "bun", "deno"];
const goldenRoot = "tests/fixtures/golden/dockerfile";

for (const runtime of runtimes) {
	const ir = makeStack(runtime);
	for (const file of generateDockerfiles(ir)) {
		const destination = join(goldenRoot, runtime, file.path);
		await mkdir(dirname(destination), { recursive: true });
		await writeFile(destination, file.content);
	}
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

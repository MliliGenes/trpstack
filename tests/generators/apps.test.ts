import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parse } from "yaml";
import { generateAppSkeletons } from "../../src/generators/apps";
import { resolveSpec } from "../../src/ir/resolve";
import type { AppIR, StackIR } from "../../src/ir/types";
import type { AppKind, Runtime } from "../../src/spec/schema";

test("matches the generated app skeleton and environment example tree", async () => {
	const source = await readFile(
		"tests/fixtures/spec/app-skeletons.yaml",
		"utf8",
	);
	const generated = generateAppSkeletons(resolveSpec(parse(source)));
	const expectedRoot = resolve("tests/fixtures/golden/apps/app-skeletons");

	for (const file of generated) {
		expect(file.content).toBe(
			await readFile(resolve(expectedRoot, file.path), "utf8"),
		);
	}
	expect(generated.map(({ path }) => path)).toContain(".env.example");
});

test("renders each supported app kind for every runtime", () => {
	const kinds: AppKind[] = ["vite-react", "hono", "express", "fastify", "bare"];
	const runtimes: Runtime[] = ["node", "bun", "deno"];
	for (const kind of kinds) {
		for (const runtime of runtimes) {
			if (kind === "vite-react" && runtime === "deno") continue;
			const app = makeApp(kind, runtime);
			const generated = generateAppSkeletons(makeStack(app));
			expect(generated.some(({ path }) => path.startsWith("apps/api/"))).toBe(
				true,
			);
		}
	}
});

test("rejects the unsupported Vite React and Deno combination", () => {
	expect(() =>
		generateAppSkeletons(makeStack(makeApp("vite-react", "deno"))),
	).toThrow("App kind vite-react is not supported with runtime deno.");
});

test("includes local Compose credentials, app ports, and referenced variables", async () => {
	const source = await readFile(
		"tests/fixtures/spec/app-skeletons.yaml",
		"utf8",
	);
	const generated = generateAppSkeletons(resolveSpec(parse(source)));
	const envExample = generated.find(({ path }) => path === ".env.example");
	expect(envExample?.content).toContain("TRPSTACK_DB_USER=trpstack");
	expect(envExample?.content).toContain("TRPSTACK_DB_PASSWORD=change-me");
	expect(envExample?.content).toContain("TRPSTACK_DB_DATABASE=db");
	expect(envExample?.content).toContain("TRPSTACK_MONGO_ROOT_USER=trpstack");
	expect(envExample?.content).toContain(
		"TRPSTACK_MONGO_ROOT_PASSWORD=change-me",
	);
	expect(envExample?.content).toContain("TRPSTACK_API_HONO_NODE_PORT=3000");
	expect(envExample?.content).toContain("TRPSTACK_WEB_PORT=5173");
	expect(envExample?.content).toContain("DATABASE_URL=");
	expect(envExample?.content).not.toMatch(/DATABASE_URL=\$\{DATABASE_URL\}/);
});

function makeApp(kind: AppKind, runtime: Runtime): AppIR {
	return {
		name: "api",
		kind,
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
}

function makeStack(app: AppIR): StackIR {
	return {
		version: 1,
		project: "skeleton-test",
		runtime: app.runtime,
		apps: [app],
		databases: [],
		make: { extraTargets: {} },
	};
}

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parse } from "yaml";
import { generateAppManifests } from "../../src/generators/apps/manifest";
import { resolveSpec } from "../../src/ir/resolve";
import type { AppIR, StackIR } from "../../src/ir/types";

test("matches manifest and Nest configuration goldens for all supported presets", async () => {
	const source = await readFile(
		"tests/fixtures/spec/app-manifests.yaml",
		"utf8",
	);
	const generated = generateAppManifests(resolveSpec(parse(source)));
	const paths = generated.map(({ path }) => path);
	expect(paths).toHaveLength(20);
	expect(paths).toContain("apps/nest-node/tsconfig.json");
	expect(paths).toContain("apps/nest-bun/tsconfig.json");

	for (const file of generated) {
		expect(file.content).toBe(
			await readFile(
				resolve("tests/fixtures/golden/app-manifests", file.path),
				"utf8",
			),
		);
	}
});

test("merges starter and user pins, including overrides and Deno imports", async () => {
	const ir = await fixtureIR();
	const files = generateAppManifests(ir);
	const manifests = new Map(
		files.map(({ path, content }) => [path, JSON.parse(content)]),
	);
	const vite = manifests.get("apps/vite-node/package.json");
	expect(vite.dependencies.react).toBe("19.2.0");
	expect(vite.dependencies.zod).toBe("3.23.8");
	expect(vite.dependencies.vite).toBe("8.3.8");

	const hono = manifests.get("apps/hono-node/package.json");
	expect(hono.dependencies.hono).toBe("4.13.19");
	expect(hono.dependencies["@hono/node-server"]).toBe("2.1.11");

	const deno = manifests.get("apps/express-deno/deno.json");
	expect(deno.imports.express).toBe("npm:express@5.3.0");
	expect(deno.imports.zod).toBe("npm:zod@3.23.8");
	expect(deno.tasks.build).toContain("deno check");
});

test("rejects app/runtime combinations excluded by the compatibility decision", () => {
	for (const kind of ["vite-react", "next", "nest"] as const) {
		const app = makeApp(kind, "deno");
		expect(() => generateAppManifests(makeStack(app))).toThrow(
			`App kind ${kind} is not supported with runtime deno.`,
		);
	}
});

async function fixtureIR(): Promise<StackIR> {
	const source = await readFile(
		"tests/fixtures/spec/app-manifests.yaml",
		"utf8",
	);
	return resolveSpec(parse(source));
}

function makeApp(kind: AppIR["kind"], runtime: AppIR["runtime"]): AppIR {
	return {
		name: "unsupported",
		kind,
		runtime,
		packages: {},
		dependsOn: [],
		env: {},
		healthcheck: {
			command: [],
			intervalSeconds: 30,
			timeoutSeconds: 5,
			retries: 3,
		},
	};
}

function makeStack(app: AppIR): StackIR {
	return {
		version: 1,
		project: "unsupported-runtime",
		runtime: app.runtime,
		apps: [app],
		databases: [],
		make: { extraTargets: {} },
	};
}

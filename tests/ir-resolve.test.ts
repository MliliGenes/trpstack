import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { resolveSpec } from "../src/ir/resolve";

const healthcheck = {
	command: ["CMD", "node", "-e", "process.exit(0)"],
	intervalSeconds: 30,
	timeoutSeconds: 5,
	retries: 3,
};

function resolveFixture(name: string) {
	const source = readFileSync(`tests/fixtures/spec/${name}.yaml`, "utf8");
	return resolveSpec(parse(source));
}

test("resolves a single-app fixture to the exact normalized IR", () => {
	expect(resolveFixture("single-app")).toEqual({
		version: 1,
		project: "web",
		runtime: "bun",
		apps: [
			{
				name: "web",
				kind: "next",
				runtime: "bun",
				packages: {},
				port: 3000,
				dependsOn: [],
				env: {},
				healthcheck,
			},
		],
		databases: [],
		make: { extraTargets: {} },
	});
});

test("resolves an app and database fixture with inherited runtime and defaults", () => {
	expect(resolveFixture("app-db")).toEqual({
		version: 1,
		project: "service",
		runtime: "node",
		apps: [
			{
				name: "api",
				kind: "nest",
				runtime: "node",
				packages: { zod: "3.23.8" },
				port: 3000,
				dependsOn: ["db"],
				env: {},
				healthcheck,
			},
		],
		databases: [{ name: "db", engine: "mongodb", version: "8", volume: true }],
		make: { extraTargets: {} },
	});
});

test("resolves the full-stack fixture with per-app runtime and target mappings", () => {
	expect(resolveFixture("full-stack")).toEqual({
		version: 1,
		project: "shop",
		runtime: "bun",
		apps: [
			{
				name: "web",
				kind: "vite-react",
				runtime: "bun",
				packages: {
					zustand: "4.5.5",
					"@tanstack/react-query": "5.59.20",
				},
				port: 5173,
				dependsOn: [],
				env: {},
				healthcheck,
			},
			{
				name: "api",
				kind: "hono",
				runtime: "node",
				packages: { zod: "3.23.8" },
				port: 3000,
				dependsOn: ["db", "cache"],
				env: {},
				healthcheck,
			},
		],
		databases: [
			{ name: "db", engine: "postgres", version: "16", volume: true },
			{ name: "cache", engine: "redis", version: "7", volume: false },
		],
		make: {
			extraTargets: {
				seed: "docker compose exec api bun run seed",
			},
		},
	});
});

test("uses database defaults when optional values are omitted", () => {
	const ir = resolveSpec({
		version: 1,
		project: "defaults",
		databases: {
			pg: { engine: "postgres" },
			cache: { engine: "redis" },
			mongo: { engine: "mongodb" },
		},
	});

	expect(ir.databases).toEqual([
		{ name: "pg", engine: "postgres", version: "16", volume: true },
		{ name: "cache", engine: "redis", version: "7", volume: false },
		{ name: "mongo", engine: "mongodb", version: "8", volume: true },
	]);
});

test("rejects duplicate ports and invalid service names", () => {
	expect(() =>
		resolveSpec({
			version: 1,
			project: "ports",
			apps: {
				web: { kind: "next", port: 3000 },
				api: { kind: "hono", port: 3000 },
			},
		}),
	).toThrow("apps.api.port: Port 3000 is already published by another app.");

	expect(() =>
		resolveSpec({
			version: 1,
			project: "names",
			apps: { "../api": { kind: "hono" } },
		}),
	).toThrow("apps.../api: Name must start with a lowercase letter");
});

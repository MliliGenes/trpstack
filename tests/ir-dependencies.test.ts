import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { resolveSpec } from "../src/ir/resolve";
import { validateSpec } from "../src/spec/schema";

test("reports the complete dependency cycle path", () => {
	const issues = validateSpec({
		version: 1,
		project: "cycle",
		apps: {
			api: { kind: "hono", depends_on: ["worker"] },
			worker: { kind: "bare", depends_on: ["api"] },
		},
	});

	expect(issues).toContainEqual(
		expect.objectContaining({
			code: "DEPENDENCY_CYCLE",
			path: "apps.api.depends_on",
			message: "Dependency cycle detected: api -> worker -> api.",
		}),
	);
});

test("reports an unknown dependency at its owning app", () => {
	const issues = validateSpec({
		version: 1,
		project: "unknown-dependency",
		apps: { api: { kind: "hono", depends_on: ["missing"] } },
	});

	expect(issues).toContainEqual(
		expect.objectContaining({
			code: "UNKNOWN_DEPENDENCY",
			path: "apps.api.depends_on",
			message: 'Dependency "missing" does not exist.',
		}),
	);
});

test("resolves the env and health fixture to the exact IR", () => {
	const source = readFileSync("tests/fixtures/spec/env-health.yaml", "utf8");
	const spec = parse(source);

	expect(resolveSpec(spec)).toEqual({
		version: 1,
		project: "health",
		runtime: "bun",
		apps: [
			{
				name: "api",
				kind: "hono",
				runtime: "bun",
				packages: {},
				dependsOn: ["db"],
				env: { DATABASE_URL: "$" + "{DATABASE_URL}" },
				healthcheck: {
					command: ["CMD", "node", "-e", "process.exit(0)"],
					intervalSeconds: 30,
					timeoutSeconds: 5,
					retries: 3,
				},
			},
		],
		databases: [
			{ name: "db", engine: "postgres", version: "16", volume: true },
		],
		make: { extraTargets: {} },
	});
});

test("rejects malformed environment names and non-reference values", () => {
	const issues = validateSpec({
		version: 1,
		project: "environment",
		apps: {
			api: {
				kind: "hono",
				env: { "db-url": "postgres://localhost/app" },
			},
		},
	});

	expect(issues.map(({ code }) => code)).toEqual([
		"INVALID_ENV_NAME",
		"INVALID_ENV_REFERENCE",
	]);
});

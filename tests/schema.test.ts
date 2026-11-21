import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { type ValidationIssue, validateSpec } from "../src/spec/schema";

const validFixtures = ["single-app", "app-db", "full-stack"];

for (const fixture of validFixtures) {
	test(`accepts the ${fixture} spec fixture`, () => {
		const source = readFileSync(`tests/fixtures/spec/${fixture}.yaml`, "utf8");
		expect(validateSpec(parse(source))).toEqual([]);
	});
}

const invalidCases: Array<{
	name: string;
	spec: unknown;
	expectedCode: string;
}> = [
	{ name: "non-mapping root", spec: [], expectedCode: "INVALID_ROOT" },
	{
		name: "unsupported version",
		spec: { version: 2, project: "shop" },
		expectedCode: "INVALID_VERSION",
	},
	{
		name: "missing project",
		spec: { version: 1 },
		expectedCode: "REQUIRED_FIELD",
	},
	{
		name: "invalid project name",
		spec: { version: 1, project: "../shop" },
		expectedCode: "INVALID_NAME",
	},
	{
		name: "unknown top-level field",
		spec: { version: 1, project: "shop", mystery: true },
		expectedCode: "UNKNOWN_FIELD",
	},
	{
		name: "unsupported runtime",
		spec: { version: 1, project: "shop", runtime: "php" },
		expectedCode: "INVALID_RUNTIME",
	},
	{
		name: "unsupported app kind",
		spec: { version: 1, project: "shop", apps: { api: { kind: "rails" } } },
		expectedCode: "INVALID_APP_KIND",
	},
	{
		name: "unknown app field",
		spec: {
			version: 1,
			project: "shop",
			apps: { api: { kind: "hono", command: "run" } },
		},
		expectedCode: "UNKNOWN_FIELD",
	},
	{
		name: "un-pinned package version",
		spec: {
			version: 1,
			project: "shop",
			apps: { api: { kind: "hono", packages: { zod: "^3.0.0" } } },
		},
		expectedCode: "INVALID_PACKAGE_VERSION",
	},
	{
		name: "invalid package name",
		spec: {
			version: 1,
			project: "shop",
			apps: { api: { kind: "hono", packages: { "bad name": "1.2.3" } } },
		},
		expectedCode: "INVALID_PACKAGE_NAME",
	},
	{
		name: "port out of range",
		spec: {
			version: 1,
			project: "shop",
			apps: { api: { kind: "hono", port: 65536 } },
		},
		expectedCode: "INVALID_PORT",
	},
	{
		name: "duplicate published ports",
		spec: {
			version: 1,
			project: "shop",
			apps: {
				api: { kind: "hono", port: 3000 },
				web: { kind: "next", port: 3000 },
			},
		},
		expectedCode: "DUPLICATE_PORT",
	},
	{
		name: "unsupported database engine",
		spec: {
			version: 1,
			project: "shop",
			databases: { db: { engine: "mysql" } },
		},
		expectedCode: "INVALID_DATABASE_ENGINE",
	},
	{
		name: "duplicate app and database names",
		spec: {
			version: 1,
			project: "shop",
			apps: { db: { kind: "hono" } },
			databases: { db: { engine: "mongodb" } },
		},
		expectedCode: "DUPLICATE_NAME",
	},
	{
		name: "non-boolean volume",
		spec: {
			version: 1,
			project: "shop",
			databases: { db: { engine: "postgres", volume: "yes" } },
		},
		expectedCode: "INVALID_VOLUME",
	},
];

for (const invalidCase of invalidCases) {
	test(`rejects ${invalidCase.name} with ${invalidCase.expectedCode}`, () => {
		const issues: ValidationIssue[] = validateSpec(invalidCase.spec);
		expect(issues.map(({ code }) => code)).toContain(invalidCase.expectedCode);
	});
}

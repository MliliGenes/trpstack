import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parse } from "yaml";
import { generateCompose } from "../../src/generators/compose";
import { resolveSpec } from "../../src/ir/resolve";

for (const fixture of ["full-stack", "mongodb"]) {
	test(`matches Compose goldens for ${fixture}`, async () => {
		const source = await readFile(
			`tests/fixtures/spec/${fixture}.yaml`,
			"utf8",
		);
		const generated = generateCompose(resolveSpec(parse(source)));
		expect(generated.map(({ path }) => path)).toEqual([
			"compose.yaml",
			"compose.dev.yaml",
		]);
		for (const file of generated) {
			const expectedPath = resolve(
				`tests/fixtures/golden/compose/${fixture}/${file.path}`,
			);
			expect(file.content).toBe(await readFile(expectedPath, "utf8"));
		}
	});
}

for (const [runtime, expected] of [
	["node", ["CMD", "node", "-e", "process.exit(0)"]],
	["bun", ["CMD", "bun", "-e", "process.exit(0)"]],
	["deno", ["CMD", "deno", "eval", "Deno.exit(0)"]],
] as const) {
	test(`uses the ${runtime} executable for its default Compose healthcheck`, () => {
		const ir = resolveSpec({
			version: 1,
			project: "healthcheck",
			runtime,
			apps: { api: { kind: "hono", port: 3000 } },
		});
		const compose = generateCompose(ir).find(
			({ path }) => path === "compose.yaml",
		);
		expect(compose).toBeDefined();
		expect(parse(compose?.content ?? "").services.api.healthcheck.test).toEqual(
			expected,
		);
	});
}

test("preserves an explicitly supplied app healthcheck", () => {
	const ir = resolveSpec({
		version: 1,
		project: "custom-healthcheck",
		runtime: "bun",
		apps: { api: { kind: "hono", port: 3000 } },
	});
	const app = ir.apps[0];
	if (!app) throw new Error("expected resolved app");
	app.healthcheck.command = ["CMD", "custom-check", "--ready"];
	const compose = generateCompose(ir).find(
		({ path }) => path === "compose.yaml",
	);
	expect(compose).toBeDefined();
	expect(parse(compose?.content ?? "").services.api.healthcheck.test).toEqual([
		"CMD",
		"custom-check",
		"--ready",
	]);
});

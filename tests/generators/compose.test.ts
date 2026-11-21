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

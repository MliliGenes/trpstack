import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parse } from "yaml";
import { generateMakefile } from "../../src/generators/makefile";
import { resolveSpec } from "../../src/ir/resolve";

const fixtures = ["full-stack"];
const goldenRoot = "tests/fixtures/golden/makefile";

for (const fixture of fixtures) {
	const source = await readFile(`tests/fixtures/spec/${fixture}.yaml`, "utf8");
	const ir = resolveSpec(parse(source));
	for (const file of generateMakefile(ir)) {
		const destination = join(goldenRoot, fixture, file.path);
		await mkdir(dirname(destination), { recursive: true });
		await writeFile(destination, file.content);
	}
}

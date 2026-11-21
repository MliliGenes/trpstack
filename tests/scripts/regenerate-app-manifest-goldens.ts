import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parse } from "yaml";
import { generateAppManifests } from "../../src/generators/apps/manifest";
import { resolveSpec } from "../../src/ir/resolve";

const source = await readFile("tests/fixtures/spec/app-manifests.yaml", "utf8");
const ir = resolveSpec(parse(source));
const goldenRoot = "tests/fixtures/golden/app-manifests";

for (const file of generateAppManifests(ir)) {
	const destination = join(goldenRoot, file.path);
	await mkdir(dirname(destination), { recursive: true });
	await writeFile(destination, file.content);
}

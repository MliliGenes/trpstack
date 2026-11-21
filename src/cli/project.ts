import { CoreSession } from "../core/session";
import { generateAppSkeletons } from "../generators/apps";
import { generateAppManifests } from "../generators/apps/manifest";
import { generateCompose } from "../generators/compose";
import { generateDockerfiles } from "../generators/dockerfile";
import { generateMakefile } from "../generators/makefile";
import type { StackIR } from "../ir/types";
import type { GeneratedFile } from "../writer/plan";

export function generateProjectFiles(ir: StackIR): GeneratedFile[] {
	return [
		...generateCompose(ir),
		...generateDockerfiles(ir),
		...generateMakefile(ir),
		...generateAppSkeletons(ir),
		...generateAppManifests(ir),
	];
}

export function createProjectSession(): CoreSession {
	return new CoreSession({ generate: generateProjectFiles });
}

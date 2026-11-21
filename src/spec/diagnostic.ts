import type { YAMLParseError, YAMLWarning } from "yaml";

export type SpecDiagnostic = {
	code: string;
	path: string;
	line: number;
	column: number;
	message: string;
	hint: string;
};

export function yamlDiagnostics(
	errors: readonly (YAMLParseError | YAMLWarning)[],
): SpecDiagnostic[] {
	return errors.map((error) => {
		const [start] = error.pos;
		const linePos = error.linePos?.[0];
		return {
			code: error.name === "YAMLWarning" ? "YAML_WARNING" : "YAML_SYNTAX",
			path: "",
			line: linePos?.line ?? 1,
			column: linePos?.col ?? start + 1,
			message: error.message,
			hint: "Correct the YAML syntax near this location.",
		};
	});
}

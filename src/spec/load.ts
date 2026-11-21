import { readFile } from "node:fs/promises";
import { type Document, parseDocument } from "yaml";
import { type SpecDiagnostic, yamlDiagnostics } from "./diagnostic";
import { type ValidationIssue, validateSpec } from "./schema";

export type LoadedSpec = {
	path: string;
	source: string;
	document: Document;
	value: unknown;
	diagnostics: SpecDiagnostic[];
};

export async function loadSpec(path: string): Promise<LoadedSpec> {
	const source = await readFile(path, "utf8");
	const document = parseDocument(source, {
		prettyErrors: false,
		uniqueKeys: true,
	});
	const diagnostics = yamlDiagnostics(document.errors);
	let value: unknown;
	if (document.errors.length === 0) {
		value = document.toJS();
		diagnostics.push(...schemaDiagnostics(validateSpec(value), source));
	}
	return { path, source, document, value, diagnostics };
}

function schemaDiagnostics(
	issues: ValidationIssue[],
	source: string,
): SpecDiagnostic[] {
	return issues.map((issue) => {
		const key = issue.path.split(".").at(-1) ?? "";
		const lines = source.split(/\r?\n/);
		const matchingLine = lines.findIndex((line) =>
			new RegExp(
				`^\\s*(?:"${escapeRegExp(key)}"|'${escapeRegExp(key)}'|${escapeRegExp(key)}):`,
			).test(line),
		);
		return {
			...issue,
			line: matchingLine < 0 ? 1 : matchingLine + 1,
			column:
				matchingLine < 0 ? 1 : (lines[matchingLine]?.search(/\S/) ?? 0) + 1,
		};
	});
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

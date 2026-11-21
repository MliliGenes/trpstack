import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { resolveSpec } from "../ir/resolve";
import type { StackIR } from "../ir/types";
import type { SpecDiagnostic } from "../spec/diagnostic";
import { applyEdit, type EditOperation } from "../spec/edit";
import { type LoadedSpec, loadSpec } from "../spec/load";
import { SpecChangedError, saveSpec, sha256 } from "../spec/save";
import { validateSpec } from "../spec/schema";
import {
	applyGeneratedFiles,
	createPlan,
	type GeneratedFile,
} from "../writer/plan";

export type CoreOperation =
	| "open"
	| "edit"
	| "validate"
	| "preview"
	| "save"
	| "apply"
	| "doctor";

export type CoreErrorCode =
	| "NO_SESSION"
	| "SPEC_NOT_FOUND"
	| "SPEC_CHANGED"
	| "VALIDATION_FAILED"
	| "INVALID_EDIT"
	| "UNSAVED_CHANGES"
	| "GENERATOR_UNAVAILABLE"
	| "OPERATION_FAILED";

export class CoreError extends Error {
	constructor(
		readonly code: CoreErrorCode,
		message: string,
		readonly details?: Record<string, unknown>,
	) {
		super(message);
		this.name = "CoreError";
	}
}

export type Generator = (
	ir: StackIR,
) => readonly GeneratedFile[] | Promise<readonly GeneratedFile[]>;

export type CoreSessionOptions = {
	generate?: Generator;
	generatorVersion?: string;
};

type OpenSession = {
	path: string;
	loaded: LoadedSpec;
	hash: string;
	revision: number;
	savedRevision: number;
};

export class CoreSession {
	private current?: OpenSession;
	private readonly generate: Generator | undefined;
	private readonly generatorVersion: string;

	constructor(options: CoreSessionOptions = {}) {
		this.generate = options.generate;
		this.generatorVersion = options.generatorVersion ?? "0.1.0";
	}

	async execute(
		operation: CoreOperation,
		args: Record<string, unknown> = {},
	): Promise<unknown> {
		switch (operation) {
			case "open":
				return this.open(args);
			case "edit":
				return this.edit(args);
			case "validate":
				return this.validate();
			case "preview":
				return this.preview(args);
			case "save":
				return this.save();
			case "apply":
				return this.apply(args);
			case "doctor":
				return this.doctor();
		}
	}

	private async open(args: Record<string, unknown>) {
		const requestedPath = args.path ?? "stack.yaml";
		if (typeof requestedPath !== "string" || requestedPath.length === 0) {
			throw new CoreError(
				"OPERATION_FAILED",
				"open requires a non-empty path.",
			);
		}
		const path = resolve(requestedPath);
		let loaded: LoadedSpec;
		try {
			loaded = await loadSpec(path);
		} catch (error) {
			if (isMissing(error)) {
				throw new CoreError("SPEC_NOT_FOUND", `Spec file not found: ${path}`);
			}
			throw error;
		}
		this.current = {
			path,
			loaded,
			hash: sha256(loaded.source),
			revision: 0,
			savedRevision: 0,
		};
		return {
			path,
			revision: 0,
			spec: documentValue(loaded),
			validation: this.validation(loaded),
			dirty: false,
		};
	}

	private edit(args: Record<string, unknown>) {
		const session = this.requireSession();
		const operation = readEditOperation(args);
		try {
			applyEdit(session.loaded.document, operation);
		} catch (error) {
			throw new CoreError(
				"INVALID_EDIT",
				error instanceof Error ? error.message : "Edit could not be applied.",
			);
		}
		session.revision += 1;
		return {
			revision: session.revision,
			validation: this.validation(session.loaded),
			dirty: session.revision !== session.savedRevision,
		};
	}

	private validate() {
		const session = this.requireSession();
		return {
			revision: session.revision,
			validation: this.validation(session.loaded),
			dirty: session.revision !== session.savedRevision,
		};
	}

	private async preview(args: Record<string, unknown>) {
		const session = this.requireSession();
		const { plan } = await this.createWritePlan(session, args);
		return {
			revision: session.revision,
			unsaved: session.revision !== session.savedRevision,
			files: plan.files,
		};
	}

	private async save() {
		const session = this.requireSession();
		const currentHash = await this.currentFileHash(session.path);
		if (currentHash !== session.hash) {
			throw new CoreError(
				"SPEC_CHANGED",
				`Spec changed outside TrpStack: ${session.path}. Reopen it before saving.`,
			);
		}
		const validation = this.validation(session.loaded);
		if (validation.length > 0) {
			throw new CoreError("VALIDATION_FAILED", "Cannot save an invalid spec.", {
				validation,
			});
		}
		let saved: boolean;
		try {
			saved = await saveSpec(session.loaded, session.hash);
		} catch (error) {
			if (error instanceof SpecChangedError) {
				throw new CoreError("SPEC_CHANGED", error.message);
			}
			throw error;
		}
		const loaded = await loadSpec(session.path);
		session.loaded = loaded;
		session.hash = sha256(loaded.source);
		session.savedRevision = session.revision;
		return {
			revision: session.revision,
			saved,
			dirty: false,
		};
	}

	private async apply(args: Record<string, unknown>) {
		const session = this.requireSession();
		if (session.revision !== session.savedRevision) {
			throw new CoreError(
				"UNSAVED_CHANGES",
				"Save the current spec revision before applying it.",
			);
		}
		const { plan, generated } = await this.createWritePlan(session, args);
		return {
			revision: session.revision,
			...(await applyGeneratedFiles(plan, generated)),
		};
	}

	private async doctor() {
		const loaded = this.current?.loaded;
		const value = loaded ? documentValue(loaded) : undefined;
		const ports =
			isRecord(value) && isRecord(value.apps)
				? Object.values(value.apps)
						.filter(isRecord)
						.map((app) => app.port)
						.filter((port): port is number => Number.isInteger(port))
				: [];
		const portStatus = await Promise.all(
			ports.map(async (port) => ({
				port,
				available: await isPortAvailable(port),
			})),
		);
		return {
			tools: {
				bun: { available: true, version: Bun.version },
				node: { available: Bun.which("node") !== null },
				docker: { available: Bun.which("docker") !== null },
				make: { available: Bun.which("make") !== null },
			},
			ports: portStatus,
		};
	}

	private async createWritePlan(
		session: OpenSession,
		args: Record<string, unknown>,
	) {
		if (args.force !== undefined && typeof args.force !== "boolean") {
			throw new CoreError("OPERATION_FAILED", "force must be a boolean.");
		}
		const validation = this.validation(session.loaded);
		if (validation.length > 0) {
			throw new CoreError(
				"VALIDATION_FAILED",
				"Cannot generate an invalid spec.",
				{
					validation,
				},
			);
		}
		const generated = await this.generatedFiles(session);
		return {
			generated,
			plan: await createPlan(dirname(session.path), generated, {
				...(args.force === undefined ? {} : { force: args.force }),
				generatorVersion: this.generatorVersion,
			}),
		};
	}

	private async generatedFiles(
		session: OpenSession,
	): Promise<readonly GeneratedFile[]> {
		if (!this.generate) {
			throw new CoreError(
				"GENERATOR_UNAVAILABLE",
				"Project generators are not configured in this build.",
			);
		}
		const spec = documentValue(session.loaded);
		try {
			return await this.generate(resolveSpec(spec));
		} catch (error) {
			if (error instanceof CoreError) throw error;
			throw new CoreError(
				"OPERATION_FAILED",
				error instanceof Error ? error.message : "Generation failed.",
			);
		}
	}

	private validation(loaded: LoadedSpec): SpecDiagnostic[] {
		if (loaded.document.errors.length > 0) {
			return loaded.document.errors.map((error) => ({
				code: "YAML_SYNTAX",
				path: "",
				line: error.linePos?.[0]?.line ?? 1,
				column: error.linePos?.[0]?.col ?? error.pos[0] + 1,
				message: error.message,
				hint: "Correct the YAML syntax near this location.",
			}));
		}
		return validateSpec(loaded.document.toJS()).map((issue) => ({
			...issue,
			line: 1,
			column: 1,
		}));
	}

	private requireSession(): OpenSession {
		if (!this.current) throw new CoreError("NO_SESSION", "Open a spec first.");
		return this.current;
	}

	private async currentFileHash(path: string): Promise<string> {
		try {
			return sha256(await readFile(path));
		} catch (error) {
			if (isMissing(error)) {
				throw new CoreError(
					"SPEC_CHANGED",
					`Spec changed outside TrpStack: ${path}. Reopen it before saving.`,
				);
			}
			throw error;
		}
	}
}

function documentValue(loaded: LoadedSpec): unknown {
	if (loaded.document.errors.length > 0) return null;
	return loaded.document.toJS();
}

function readEditOperation(args: Record<string, unknown>): EditOperation {
	const type = args.type;
	const name = args.name;
	switch (type) {
		case "set_project":
			return { type, value: requiredString(args.value, "value") };
		case "set_runtime":
			return { type, value: requiredString(args.value, "value") };
		case "set_app_port":
			return {
				type,
				name: requiredString(name, "name"),
				value: optionalNumber(args.value, "value"),
			};
		case "set_app_kind":
			return {
				type,
				name: requiredString(name, "name"),
				value: requiredString(args.value, "value"),
			};
		case "set_app_runtime":
			return {
				type,
				name: requiredString(name, "name"),
				value: nullableString(args.value, "value"),
			};
		case "set_app_package":
			return {
				type,
				name: requiredString(name, "name"),
				package: requiredString(args.package, "package"),
				version: nullableString(args.version, "version"),
			};
		case "set_app_dependencies":
			if (
				!Array.isArray(args.value) ||
				!args.value.every((item) => typeof item === "string")
			) {
				throw new CoreError(
					"INVALID_EDIT",
					"value must be a list of service names.",
				);
			}
			return {
				type,
				name: requiredString(name, "name"),
				value: args.value as string[],
			};
		case "add_app":
			return {
				type,
				name: requiredString(name, "name"),
				value: requiredRecord(args.value, "value"),
			};
		case "delete_app":
			return { type, name: requiredString(name, "name") };
		case "add_database":
			return {
				type,
				name: requiredString(name, "name"),
				value: requiredRecord(args.value, "value"),
			};
		case "delete_database":
			return { type, name: requiredString(name, "name") };
		default:
			throw new CoreError("INVALID_EDIT", "Unknown or missing edit type.");
	}
}

function requiredString(value: unknown, name: string): string {
	if (typeof value !== "string" || value.length === 0) {
		throw new CoreError("INVALID_EDIT", `${name} must be a non-empty string.`);
	}
	return value;
}

function nullableString(value: unknown, name: string): string | null {
	if (value === null) return null;
	return requiredString(value, name);
}

function optionalNumber(value: unknown, name: string): number | null {
	if (value === null) return null;
	if (typeof value !== "number" || !Number.isFinite(value)) {
		throw new CoreError("INVALID_EDIT", `${name} must be a number or null.`);
	}
	return value;
}

function requiredRecord(value: unknown, name: string): Record<string, unknown> {
	if (!isRecord(value)) {
		throw new CoreError("INVALID_EDIT", `${name} must be an object.`);
	}
	return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMissing(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === "ENOENT"
	);
}

async function isPortAvailable(port: number): Promise<boolean> {
	return new Promise((resolveAvailable) => {
		const server = createServer();
		server.once("error", () => resolveAvailable(false));
		server.listen(port, "127.0.0.1", () => {
			server.close((error) => resolveAvailable(error === undefined));
		});
	});
}

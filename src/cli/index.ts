import { constants } from "node:fs";
import { access, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { CoreError } from "../core/session";
import type { SpecDiagnostic } from "../spec/diagnostic";
import { appKinds, databaseEngines, runtimes } from "../spec/schema";
import { runBridge } from "./bridge";
import { createProjectSession } from "./project";

type CliErrorOptions = {
	exitCode?: number;
	details?: Record<string, unknown>;
};

class CliError extends Error {
	readonly exitCode: number;
	readonly details: Record<string, unknown> | undefined;

	constructor(message: string, options: CliErrorOptions = {}) {
		super(message);
		this.name = "CliError";
		this.exitCode = options.exitCode ?? 1;
		this.details = options.details;
	}
}

export async function main(args = process.argv.slice(2)): Promise<void> {
	if (args[0] === "bridge") {
		if (args.length !== 3 || args[1] !== "--protocol" || args[2] !== "1") {
			process.stderr.write(
				"Unsupported bridge invocation. Expected: trpstack bridge --protocol 1\n",
			);
			process.exitCode = 2;
			return;
		}
		await runBridge({ session: createProjectSession() });
		return;
	}

	if (args.length === 0) {
		if (process.stdin.isTTY && process.stdout.isTTY) {
			try {
				await launchTui();
			} catch (error) {
				printFailure("tui", error, false);
				process.exitCode = error instanceof CliError ? error.exitCode : 1;
			}
		} else {
			printHelp();
		}
		return;
	}

	const json = args.includes("--json");
	const commandArgs = args.filter((argument) => argument !== "--json");
	if (commandArgs.includes("--help") || commandArgs.includes("-h")) {
		printHelp();
		return;
	}

	const command = commandArgs[0];
	const rest = commandArgs.slice(1);
	try {
		let result: unknown;
		switch (command) {
			case "help":
				if (rest.length > 0) throw usageError("help takes no arguments.");
				printHelp();
				return;
			case "init":
				result = await initCommand(rest);
				break;
			case "generate":
				result = await generateCommand(rest);
				break;
			case "add":
				result = await addCommand(rest);
				break;
			case "doctor":
				result = await doctorCommand(rest);
				break;
			case "tui":
				if (rest.length > 0) throw usageError("tui takes no arguments.");
				await launchTui();
				return;
			case undefined:
				printHelp();
				return;
			default:
				throw usageError(`Unknown command: ${command}`);
		}
		printSuccess(command, result, json);
	} catch (error) {
		printFailure(command ?? "", error, json);
		process.exitCode = error instanceof CliError ? error.exitCode : 1;
	}
}

async function initCommand(args: string[]): Promise<Record<string, unknown>> {
	if (args.length > 1)
		throw usageError("init accepts at most one project name.");
	const project = args[0] ?? currentProjectName();
	if (!/^[a-z][a-z0-9-]*$/.test(project)) {
		throw usageError(
			`Invalid project name: ${project}. Use lowercase letters, digits, and hyphens, starting with a letter.`,
		);
	}
	const path = resolve("stack.yaml");
	const starter = [
		"version: 1",
		`project: ${project}`,
		"runtime: bun",
		"apps:",
		"  web:",
		"    kind: vite-react",
		"    port: 5173",
		"",
	].join("\n");
	try {
		await writeFile(path, starter, { encoding: "utf8", flag: "wx" });
	} catch (error) {
		if (isAlreadyExists(error)) {
			throw new CliError(`Refusing to overwrite existing file: ${path}`, {
				exitCode: 1,
			});
		}
		throw error;
	}
	return { path, project };
}

async function generateCommand(args: string[]): Promise<unknown> {
	const { force, rest } = takeBooleanOption(args, "--force");
	if (rest.length > 0)
		throw usageError(`Unexpected generate argument: ${rest[0]}`);
	const session = createProjectSession();
	await session.execute("open", { path: "stack.yaml" });
	return session.execute("apply", { force });
}

async function addCommand(args: string[]): Promise<unknown> {
	const [type, ...rest] = args;
	if (type === "app") return addApp(rest);
	if (type === "db") return addDatabase(rest);
	throw usageError('Expected "add app" or "add db".');
}

async function addApp(args: string[]): Promise<unknown> {
	const options = parseAddAppOptions(args);
	const value: Record<string, unknown> = { kind: options.kind };
	if (options.runtime !== undefined) value.runtime = options.runtime;
	if (options.port !== undefined) value.port = options.port;
	if (Object.keys(options.packages).length > 0)
		value.packages = options.packages;
	return addAndGenerate("app", options.name, value, options.force);
}

async function addDatabase(args: string[]): Promise<unknown> {
	const options = parseAddDatabaseOptions(args);
	const value: Record<string, unknown> = { engine: options.engine };
	if (options.version !== undefined) value.version = options.version;
	if (options.volume !== undefined) value.volume = options.volume;
	return addAndGenerate("db", options.name, value, options.force);
}

async function addAndGenerate(
	type: "app" | "db",
	name: string,
	value: Record<string, unknown>,
	force: boolean,
): Promise<unknown> {
	const session = createProjectSession();
	await session.execute("open", { path: "stack.yaml" });
	await session.execute("edit", {
		type: type === "app" ? "add_app" : "add_database",
		name,
		value,
	});
	const validation = await session.execute("validate");
	if (!isRecord(validation) || !Array.isArray(validation.validation)) {
		throw new Error("Spec validation returned an unexpected result.");
	}
	if (validation.validation.length > 0) {
		throw new CliError(
			"The proposed spec edit is invalid; stack.yaml was not saved.",
			{
				details: { validation: validation.validation },
			},
		);
	}
	// Preflight generator-specific constraints before persisting the edited spec.
	await session.execute("preview", { force });
	const saved = await session.execute("save");
	const applied = await session.execute("apply", { force });
	return { saved, applied };
}

async function doctorCommand(args: string[]): Promise<unknown> {
	if (args.length > 0)
		throw usageError(`Unexpected doctor argument: ${args[0]}`);
	const session = createProjectSession();
	let validation: unknown[] | undefined;
	try {
		await session.execute("open", { path: "stack.yaml" });
		const result = await session.execute("validate");
		if (isRecord(result) && Array.isArray(result.validation)) {
			validation = result.validation;
		}
	} catch (error) {
		if (!(error instanceof CoreError) || error.code !== "SPEC_NOT_FOUND") {
			throw error;
		}
	}
	const report = await session.execute("doctor");
	if (!isRecord(report)) return report;
	const tools = isRecord(report.tools) ? report.tools : {};
	const enrichedReport = {
		...report,
		tools: {
			...tools,
			deno: commandStatus("deno", ["--version"]),
			dockerCompose: commandStatus("docker", ["compose", "version"]),
		},
	};
	return validation === undefined
		? enrichedReport
		: { ...enrichedReport, validation };
}

type AddAppOptions = {
	name: string;
	kind: (typeof appKinds)[number];
	runtime?: (typeof runtimes)[number];
	port?: number;
	packages: Record<string, string>;
	force: boolean;
};

function parseAddAppOptions(args: string[]): AddAppOptions {
	const name = args[0];
	if (!name || name.startsWith("--")) {
		throw usageError("add app requires a name and --kind.");
	}
	let kind: AddAppOptions["kind"] | undefined;
	let runtime: AddAppOptions["runtime"];
	let port: number | undefined;
	let force = false;
	const packages: Record<string, string> = {};
	const seen = new Set<string>();
	for (let index = 1; index < args.length; index += 1) {
		const flag = args[index];
		if (flag === "--force") {
			if (force) throw usageError("--force may only be used once.");
			force = true;
			continue;
		}
		if (
			flag !== "--kind" &&
			flag !== "--runtime" &&
			flag !== "--port" &&
			flag !== "--package"
		) {
			throw usageError(`Unknown add app option: ${flag}`);
		}
		const value = optionValue(args, index, flag);
		index += 1;
		if (flag !== "--package" && seen.has(flag)) {
			throw usageError(`${flag} may only be used once.`);
		}
		seen.add(flag);
		switch (flag) {
			case "--kind":
				if (!isOneOf(appKinds, value)) {
					throw usageError(`Unsupported app kind: ${value}.`);
				}
				kind = value;
				break;
			case "--runtime":
				if (!isOneOf(runtimes, value)) {
					throw usageError(`Unsupported runtime: ${value}.`);
				}
				runtime = value;
				break;
			case "--port": {
				const parsed = Number(value);
				if (!Number.isInteger(parsed)) {
					throw usageError(`Port must be an integer: ${value}.`);
				}
				port = parsed;
				break;
			}
			case "--package": {
				const separator = value.lastIndexOf("@");
				if (separator < 1 || separator === value.length - 1) {
					throw usageError(
						`Package must use name@exact-version syntax: ${value}.`,
					);
				}
				const packageName = value.slice(0, separator);
				if (packages[packageName] !== undefined) {
					throw usageError(
						`Package was specified more than once: ${packageName}.`,
					);
				}
				packages[packageName] = value.slice(separator + 1);
				break;
			}
		}
	}
	if (kind === undefined) throw usageError("add app requires --kind <kind>.");
	return {
		name,
		kind,
		...(runtime === undefined ? {} : { runtime }),
		...(port === undefined ? {} : { port }),
		packages,
		force,
	};
}

type AddDatabaseOptions = {
	name: string;
	engine: (typeof databaseEngines)[number];
	version?: string;
	volume?: boolean;
	force: boolean;
};

function parseAddDatabaseOptions(args: string[]): AddDatabaseOptions {
	const name = args[0];
	if (!name || name.startsWith("--")) {
		throw usageError("add db requires a name and --engine.");
	}
	let engine: AddDatabaseOptions["engine"] | undefined;
	let version: string | undefined;
	let volume: boolean | undefined;
	let force = false;
	const seen = new Set<string>();
	for (let index = 1; index < args.length; index += 1) {
		const flag = args[index];
		if (flag === "--force") {
			if (force) throw usageError("--force may only be used once.");
			force = true;
			continue;
		}
		if (flag === "--volume" || flag === "--no-volume") {
			if (volume !== undefined)
				throw usageError("Choose only one volume flag.");
			volume = flag === "--volume";
			continue;
		}
		if (flag !== "--engine" && flag !== "--version") {
			throw usageError(`Unknown add db option: ${flag}`);
		}
		const value = optionValue(args, index, flag);
		index += 1;
		if (seen.has(flag)) throw usageError(`${flag} may only be used once.`);
		seen.add(flag);
		if (flag === "--engine") {
			if (!isOneOf(databaseEngines, value)) {
				throw usageError(`Unsupported database engine: ${value}.`);
			}
			engine = value;
		} else {
			version = value;
		}
	}
	if (engine === undefined)
		throw usageError("add db requires --engine <engine>.");
	return {
		name,
		engine,
		...(version === undefined ? {} : { version }),
		...(volume === undefined ? {} : { volume }),
		force,
	};
}

function takeBooleanOption(
	args: string[],
	flag: string,
): { force: boolean; rest: string[] } {
	const count = args.filter((argument) => argument === flag).length;
	if (count > 1) throw usageError(`${flag} may only be used once.`);
	return {
		force: count === 1,
		rest: args.filter((argument) => argument !== flag),
	};
}

function optionValue(args: string[], index: number, flag: string): string {
	const value = args[index + 1];
	if (value === undefined || value.startsWith("--")) {
		throw usageError(`${flag} requires a value.`);
	}
	return value;
}

function isOneOf<const T extends readonly string[]>(
	values: T,
	value: string,
): value is T[number] {
	return (values as readonly string[]).includes(value);
}

function commandStatus(
	command: string,
	args: string[],
): {
	available: boolean;
	version?: string;
} {
	if (!Bun.which(command)) return { available: false };
	const result = Bun.spawnSync([command, ...args], {
		stdin: "ignore",
		stdout: "pipe",
		stderr: "ignore",
	});
	if (result.exitCode !== 0) return { available: false };
	const version = result.stdout.toString().trim().split("\n")[0];
	return { available: true, ...(version ? { version } : {}) };
}

function printSuccess(command: string, result: unknown, json: boolean): void {
	if (json) {
		process.stdout.write(`${JSON.stringify({ ok: true, command, result })}\n`);
		return;
	}
	if (command === "init" && isRecord(result)) {
		process.stdout.write(`Created ${result.path}. Next: trpstack generate\n`);
		return;
	}
	if ((command === "generate" || command === "add") && isRecord(result)) {
		const applied = command === "generate" ? result : result.applied;
		if (isRecord(applied)) {
			process.stdout.write(
				`Generated project files: ${applied.created ?? 0} created, ${applied.updated ?? 0} updated, ${applied.unchanged ?? 0} unchanged.\n`,
			);
			return;
		}
	}
	if (command === "doctor") {
		printDoctor(result);
		return;
	}
	process.stdout.write(`${command} completed.\n`);
}

function printDoctor(result: unknown): void {
	process.stdout.write("TrpStack doctor\n");
	if (!isRecord(result)) return;
	if (isRecord(result.tools)) {
		for (const [name, value] of Object.entries(result.tools)) {
			if (!isRecord(value)) continue;
			const state = value.available ? "available" : "missing";
			const version =
				typeof value.version === "string" ? ` (${value.version})` : "";
			process.stdout.write(`  ${name}: ${state}${version}\n`);
		}
	}
	if (Array.isArray(result.ports)) {
		for (const port of result.ports) {
			if (!isRecord(port) || typeof port.port !== "number") continue;
			process.stdout.write(
				`  port ${port.port}: ${port.available ? "available" : "in use"}\n`,
			);
		}
	}
	if (Array.isArray(result.validation) && result.validation.length > 0) {
		process.stdout.write("  spec diagnostics:\n");
		for (const diagnostic of result.validation) {
			if (isRecord(diagnostic)) {
				process.stdout.write(
					`    ${formatDiagnostic(diagnostic as SpecDiagnostic)}\n`,
				);
			}
		}
	}
}

function printFailure(command: string, error: unknown, json: boolean): void {
	const message = error instanceof Error ? error.message : String(error);
	const details =
		error instanceof CliError || error instanceof CoreError
			? error.details
			: undefined;
	if (json) {
		process.stderr.write(
			`${JSON.stringify({ ok: false, command, error: { message, ...(details === undefined ? {} : { details }) } })}\n`,
		);
		return;
	}
	process.stderr.write(`trpstack: ${message}\n`);
	if (details && Array.isArray(details.validation)) {
		for (const diagnostic of details.validation) {
			if (isRecord(diagnostic)) {
				process.stderr.write(
					`  ${formatDiagnostic(diagnostic as SpecDiagnostic)}\n`,
				);
			}
		}
	}
	if (error instanceof CliError && error.exitCode === 2) {
		process.stderr.write("Run `trpstack --help` for usage.\n");
	}
}

function formatDiagnostic(diagnostic: SpecDiagnostic): string {
	const location =
		typeof diagnostic.line === "number" && typeof diagnostic.column === "number"
			? `${diagnostic.line}:${diagnostic.column}: `
			: "";
	const path = diagnostic.path ? `${diagnostic.path}: ` : "";
	return `${location}${path}${diagnostic.message}${diagnostic.hint ? ` Hint: ${diagnostic.hint}` : ""}`;
}

function printHelp(): void {
	process.stdout.write(
		[
			"TrpStack: YAML-driven Docker Compose project generator",
			"",
			"Usage:",
			"  trpstack                         Open the TUI in a terminal, otherwise show help",
			"  trpstack init [project-name]     Create a starter stack.yaml without overwriting",
			"  trpstack generate [--force]      Generate files from stack.yaml",
			"  trpstack add app <name> --kind <kind> [--runtime <runtime>] [--port <port>] [--package name@version]... [--force]",
			"  trpstack add db <name> --engine <engine> [--version <version>] [--volume|--no-volume] [--force]",
			"  trpstack doctor                  Check host tools, spec diagnostics, and app ports",
			"  trpstack tui                    Open the companion TUI",
			"  trpstack --help                 Show this help",
			"",
			"Append --json to a command for machine-readable output.",
			"",
		].join("\n"),
	);
}

async function launchTui(): Promise<void> {
	const executable = await findTuiExecutable();
	if (!executable) {
		throw new CliError(
			"The companion trpstack-tui binary was not found. Install it beside trpstack or add it to PATH.",
			{ exitCode: 127 },
		);
	}
	const child = Bun.spawn([executable], {
		stdin: "inherit",
		stdout: "inherit",
		stderr: "inherit",
	});
	process.exitCode = await child.exited;
}

async function findTuiExecutable(): Promise<string | undefined> {
	const fromPath = Bun.which("trpstack-tui");
	if (fromPath) return fromPath;
	const candidates = [process.execPath, process.argv[0]]
		.filter((candidate): candidate is string => Boolean(candidate))
		.map((candidate) => join(dirname(resolve(candidate)), "trpstack-tui"));
	for (const candidate of new Set(candidates)) {
		try {
			await access(candidate, constants.X_OK);
			return candidate;
		} catch {
			// Keep searching; an absent TUI companion is reported by the caller.
		}
	}
	return undefined;
}

function currentProjectName(): string {
	const directory = basename(process.cwd()).toLowerCase();
	const slug = directory.replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
	const withLeadingLetter = /^[a-z]/.test(slug) ? slug : `project-${slug}`;
	return withLeadingLetter || "my-project";
}

function usageError(message: string): CliError {
	return new CliError(message, { exitCode: 2 });
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAlreadyExists(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === "EEXIST"
	);
}

if (import.meta.main) await main();

import type {
	AppSpec,
	DatabaseEngine,
	DatabaseSpec,
	Runtime,
	StackSpec,
} from "../spec/schema";
import { validateSpec } from "../spec/schema";
import type { AppIR, DatabaseIR, StackIR } from "./types";

const databaseDefaults: Record<
	DatabaseEngine,
	Pick<DatabaseIR, "version" | "volume">
> = {
	postgres: { version: "16", volume: true },
	redis: { version: "7", volume: false },
	mongodb: { version: "8", volume: true },
};

export function resolveSpec(input: unknown): StackIR {
	const issues = validateSpec(input);
	if (issues.length > 0) {
		const first = issues[0];
		throw new Error(
			`${first?.path || "spec"}: ${first?.message ?? "Invalid spec"}`,
		);
	}
	const spec = input as StackSpec;
	const runtime = spec.runtime ?? "bun";
	return {
		version: 1,
		project: spec.project,
		runtime,
		apps: Object.entries(spec.apps ?? {}).map(([name, app]) =>
			resolveApp(name, app, runtime),
		),
		databases: Object.entries(spec.databases ?? {}).map(([name, database]) =>
			resolveDatabase(name, database),
		),
		make: { extraTargets: { ...(spec.make?.extra_targets ?? {}) } },
	};
}

function resolveApp(
	name: string,
	app: AppSpec,
	defaultRuntime: Runtime,
): AppIR {
	return {
		name,
		kind: app.kind,
		runtime: app.runtime ?? defaultRuntime,
		packages: { ...(app.packages ?? {}) },
		...(app.port === undefined ? {} : { port: app.port }),
		dependsOn: [...(app.depends_on ?? [])],
		env: { ...(app.env ?? {}) },
		healthcheck: {
			command: ["CMD", "node", "-e", "process.exit(0)"],
			intervalSeconds: 30,
			timeoutSeconds: 5,
			retries: 3,
		},
	};
}

function resolveDatabase(name: string, database: DatabaseSpec): DatabaseIR {
	const defaults = databaseDefaults[database.engine];
	return {
		name,
		engine: database.engine,
		version: database.version ?? defaults.version,
		volume: database.volume ?? defaults.volume,
	};
}

export const runtimes = ["node", "bun", "deno"] as const;
export const appKinds = [
	"vite-react",
	"next",
	"hono",
	"express",
	"fastify",
	"nest",
	"bare",
] as const;
export const databaseEngines = ["postgres", "redis", "mongodb"] as const;

export type Runtime = (typeof runtimes)[number];
export type AppKind = (typeof appKinds)[number];
export type DatabaseEngine = (typeof databaseEngines)[number];

export type StackSpec = {
	version: 1;
	project: string;
	runtime?: Runtime;
	apps?: Record<string, AppSpec>;
	databases?: Record<string, DatabaseSpec>;
	make?: { extra_targets?: Record<string, string> };
};

export type AppSpec = {
	kind: AppKind;
	runtime?: Runtime;
	packages?: Record<string, string>;
	port?: number;
	depends_on?: string[];
	env?: Record<string, string>;
};

export type DatabaseSpec = {
	engine: DatabaseEngine;
	version?: string;
	volume?: boolean;
};

export type ValidationIssue = {
	code: string;
	path: string;
	message: string;
	hint: string;
};

const projectNamePattern = /^[a-z][a-z0-9-]*$/;
const npmNamePattern = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
const exactVersionPattern =
	/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function issue(
	issues: ValidationIssue[],
	code: string,
	path: string,
	message: string,
	hint: string,
) {
	issues.push({ code, path, message, hint });
}

function checkKeys(
	value: Record<string, unknown>,
	allowed: readonly string[],
	path: string,
	issues: ValidationIssue[],
) {
	for (const key of Object.keys(value)) {
		if (!allowed.includes(key)) {
			issue(
				issues,
				"UNKNOWN_FIELD",
				path ? `${path}.${key}` : key,
				`Unknown field "${key}".`,
				"Remove this field or use a supported field.",
			);
		}
	}
}

function checkName(name: string, path: string, issues: ValidationIssue[]) {
	if (!projectNamePattern.test(name)) {
		issue(
			issues,
			"INVALID_NAME",
			path,
			"Name must start with a lowercase letter and contain only lowercase letters, digits, or hyphens.",
			"Use a name such as web or api-v2.",
		);
	}
}

function checkPackages(
	value: unknown,
	path: string,
	issues: ValidationIssue[],
) {
	if (!isRecord(value)) {
		issue(
			issues,
			"INVALID_PACKAGES",
			path,
			"Packages must be a map of package names to exact versions.",
			'Use a package map such as { zod: "3.23.8" }.',
		);
		return;
	}
	for (const [name, version] of Object.entries(value)) {
		if (!npmNamePattern.test(name)) {
			issue(
				issues,
				"INVALID_PACKAGE_NAME",
				`${path}.${name}`,
				"Package name is not a valid npm package name.",
				"Use a valid unscoped or @scope/name package name.",
			);
		}
		if (typeof version !== "string" || !exactVersionPattern.test(version)) {
			issue(
				issues,
				"INVALID_PACKAGE_VERSION",
				`${path}.${name}`,
				"Package version must be an exact semantic version.",
				"Pin a version such as 3.23.8.",
			);
		}
	}
}

export function validateSpec(input: unknown): ValidationIssue[] {
	const issues: ValidationIssue[] = [];
	if (!isRecord(input)) {
		return [
			{
				code: "INVALID_ROOT",
				path: "",
				message: "Spec must be a mapping.",
				hint: "Start with version: 1 and project: <name>.",
			},
		];
	}
	checkKeys(
		input,
		["version", "project", "runtime", "apps", "databases", "make"],
		"",
		issues,
	);
	if (input.version !== 1)
		issue(
			issues,
			"INVALID_VERSION",
			"version",
			"Version must be 1.",
			"Set version: 1.",
		);
	if (typeof input.project !== "string")
		issue(
			issues,
			"REQUIRED_FIELD",
			"project",
			"Project name is required.",
			"Set project to a valid lowercase name.",
		);
	else checkName(input.project, "project", issues);
	if (
		input.runtime !== undefined &&
		!(runtimes as readonly unknown[]).includes(input.runtime)
	)
		issue(
			issues,
			"INVALID_RUNTIME",
			"runtime",
			"Runtime must be node, bun, or deno.",
			"Choose one of the supported runtimes.",
		);

	const namedSections: { key: "apps" | "databases"; allowed: string[] }[] = [
		{
			key: "apps",
			allowed: ["kind", "runtime", "packages", "port", "depends_on", "env"],
		},
		{ key: "databases", allowed: ["engine", "version", "volume"] },
	];
	const allNames = new Set<string>();
	const ports = new Set<number>();
	for (const section of namedSections) {
		const entries = input[section.key];
		if (entries === undefined) continue;
		if (!isRecord(entries)) {
			issue(
				issues,
				"INVALID_SECTION",
				section.key,
				`${section.key} must be a mapping.`,
				"Use lowercase service names as mapping keys.",
			);
			continue;
		}
		for (const [name, raw] of Object.entries(entries)) {
			const path = `${section.key}.${name}`;
			checkName(name, path, issues);
			if (allNames.has(name))
				issue(
					issues,
					"DUPLICATE_NAME",
					path,
					`Name "${name}" is already used by another service.`,
					"Choose a unique app or database name.",
				);
			allNames.add(name);
			if (!isRecord(raw)) {
				issue(
					issues,
					"INVALID_ENTRY",
					path,
					"Service configuration must be a mapping.",
					"Provide the required service fields.",
				);
				continue;
			}
			checkKeys(raw, section.allowed, path, issues);
			if (section.key === "apps") {
				if (!(appKinds as readonly unknown[]).includes(raw.kind))
					issue(
						issues,
						"INVALID_APP_KIND",
						`${path}.kind`,
						"App kind is required and must be supported.",
						"Choose vite-react, next, hono, express, fastify, nest, or bare.",
					);
				if (
					raw.runtime !== undefined &&
					!(runtimes as readonly unknown[]).includes(raw.runtime)
				)
					issue(
						issues,
						"INVALID_RUNTIME",
						`${path}.runtime`,
						"Runtime must be node, bun, or deno.",
						"Choose one of the supported runtimes.",
					);
				if (raw.packages !== undefined)
					checkPackages(raw.packages, `${path}.packages`, issues);
				if (raw.port !== undefined) {
					if (
						!Number.isInteger(raw.port) ||
						(raw.port as number) < 1 ||
						(raw.port as number) > 65535
					)
						issue(
							issues,
							"INVALID_PORT",
							`${path}.port`,
							"Port must be an integer from 1 through 65535.",
							"Choose an available TCP port in that range.",
						);
					else if (ports.has(raw.port as number))
						issue(
							issues,
							"DUPLICATE_PORT",
							`${path}.port`,
							`Port ${raw.port} is already published by another app.`,
							"Assign each app a distinct port.",
						);
					else ports.add(raw.port as number);
				}
				if (
					raw.depends_on !== undefined &&
					(!Array.isArray(raw.depends_on) ||
						raw.depends_on.some((item) => typeof item !== "string"))
				)
					issue(
						issues,
						"INVALID_DEPENDENCIES",
						`${path}.depends_on`,
						"depends_on must be a list of service names.",
						"Use a list such as [db, cache].",
					);
				if (raw.env !== undefined) {
					if (!isRecord(raw.env))
						issue(
							issues,
							"INVALID_ENV",
							`${path}.env`,
							"env must map variable names to environment references.",
							"Use values such as $" + "{DB_URL}.",
						);
					else
						for (const [key, value] of Object.entries(raw.env)) {
							if (!/^[A-Z_][A-Z0-9_]*$/.test(key))
								issue(
									issues,
									"INVALID_ENV_NAME",
									`${path}.env.${key}`,
									"Environment variable name is invalid.",
									"Use uppercase letters, digits, and underscores.",
								);
							if (
								typeof value !== "string" ||
								!/^\$\{[A-Z_][A-Z0-9_]*\}$/.test(value)
							)
								issue(
									issues,
									"INVALID_ENV_REFERENCE",
									`${path}.env.${key}`,
									"Environment values must reference a variable.",
									"Use a reference such as $" + "{DB_URL}.",
								);
						}
				}
			} else {
				if (!(databaseEngines as readonly unknown[]).includes(raw.engine))
					issue(
						issues,
						"INVALID_DATABASE_ENGINE",
						`${path}.engine`,
						"Database engine must be postgres, redis, or mongodb.",
						"Choose a supported database engine.",
					);
				if (raw.version !== undefined && typeof raw.version !== "string")
					issue(
						issues,
						"INVALID_DATABASE_VERSION",
						`${path}.version`,
						"Database version must be a string.",
						'Quote the pinned major version, for example "16".',
					);
				if (raw.volume !== undefined && typeof raw.volume !== "boolean")
					issue(
						issues,
						"INVALID_VOLUME",
						`${path}.volume`,
						"volume must be a boolean.",
						"Use true or false.",
					);
			}
		}
	}
	if (isRecord(input.apps)) validateDependencies(input.apps, allNames, issues);
	if (input.make !== undefined) {
		if (!isRecord(input.make))
			issue(
				issues,
				"INVALID_MAKE",
				"make",
				"make must be a mapping.",
				"Use make.extra_targets to define custom targets.",
			);
		else {
			checkKeys(input.make, ["extra_targets"], "make", issues);
			if (input.make.extra_targets !== undefined) {
				if (!isRecord(input.make.extra_targets))
					issue(
						issues,
						"INVALID_TARGETS",
						"make.extra_targets",
						"extra_targets must be a mapping.",
						"Map target names to shell command strings.",
					);
				else
					for (const [name, command] of Object.entries(
						input.make.extra_targets,
					)) {
						if (!projectNamePattern.test(name))
							issue(
								issues,
								"INVALID_TARGET_NAME",
								`make.extra_targets.${name}`,
								"Target name is invalid.",
								"Use lowercase letters, digits, or hyphens.",
							);
						if (typeof command !== "string")
							issue(
								issues,
								"INVALID_TARGET_COMMAND",
								`make.extra_targets.${name}`,
								"Target command must be a string.",
								"Provide the command as text.",
							);
					}
			}
		}
	}
	return issues;
}

function validateDependencies(
	apps: Record<string, unknown>,
	serviceNames: Set<string>,
	issues: ValidationIssue[],
) {
	const graph = new Map<string, string[]>();
	for (const [name, raw] of Object.entries(apps)) {
		if (!isRecord(raw) || !Array.isArray(raw.depends_on)) continue;
		const dependencies = raw.depends_on.filter(
			(dependency): dependency is string => typeof dependency === "string",
		);
		graph.set(name, dependencies);
		for (const dependency of dependencies) {
			if (!serviceNames.has(dependency)) {
				issue(
					issues,
					"UNKNOWN_DEPENDENCY",
					`apps.${name}.depends_on`,
					`Dependency "${dependency}" does not exist.`,
					"Reference an app or database declared in this spec.",
				);
			}
		}
	}
	const visited = new Set<string>();
	const active = new Set<string>();
	const stack: string[] = [];
	function visit(name: string) {
		if (active.has(name)) {
			const start = stack.indexOf(name);
			const cycle = [...stack.slice(start), name];
			issue(
				issues,
				"DEPENDENCY_CYCLE",
				`apps.${name}.depends_on`,
				`Dependency cycle detected: ${cycle.join(" -> ")}.`,
				"Remove one dependency from the cycle.",
			);
			return;
		}
		if (visited.has(name)) return;
		active.add(name);
		stack.push(name);
		for (const dependency of graph.get(name) ?? []) {
			if (graph.has(dependency)) visit(dependency);
		}
		stack.pop();
		active.delete(name);
		visited.add(name);
	}
	for (const name of graph.keys()) visit(name);
}

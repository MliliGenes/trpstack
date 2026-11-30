import { stringify } from "yaml";
import type { AppIR, DatabaseIR, StackIR } from "../../ir/types";
import type { GeneratedFile } from "../../writer/plan";

type ComposeService = Record<string, unknown>;

export function generateCompose(ir: StackIR): GeneratedFile[] {
	const services: Record<string, ComposeService> = {};
	const developmentServices: Record<string, ComposeService> = {};
	const volumes: Record<string, Record<string, never>> = {};

	for (const app of ir.apps) {
		services[app.name] = appService(ir, app);
		developmentServices[app.name] = developmentService(app);
	}
	for (const database of ir.databases) {
		services[database.name] = databaseService(database, volumes);
	}

	const production = {
		name: ir.project,
		services,
		...(Object.keys(volumes).length === 0 ? {} : { volumes }),
	};
	const development = { services: developmentServices };
	return [
		{ path: "compose.yaml", content: stringify(production) },
		{ path: "compose.dev.yaml", content: stringify(development) },
	];
}

function appService(ir: StackIR, app: AppIR): ComposeService {
	const environment: Record<string, string> = {};
	if (app.runtime === "node" || app.runtime === "bun") {
		environment.NODE_ENV = "production";
	}
	Object.assign(environment, app.env);

	const service: ComposeService = {
		build: {
			context: ".",
			dockerfile: `apps/${app.name}/Dockerfile`,
			target: "runtime",
		},
		image: `${ir.project}-${app.name}`,
		init: true,
		restart: "unless-stopped",
	};
	if (app.port !== undefined) {
		const portVariable = `TRPSTACK_${environmentName(app.name)}_PORT`;
		service.ports = [`\${${portVariable}:-${app.port}}:${app.port}`];
	}
	if (app.dependsOn.length > 0) {
		service.depends_on = Object.fromEntries(
			app.dependsOn.map((name) => [name, { condition: "service_healthy" }]),
		);
	}
	if (Object.keys(environment).length > 0) service.environment = environment;
	service.healthcheck = {
		test: appHealthcheck(app),
		interval: `${app.healthcheck.intervalSeconds}s`,
		timeout: `${app.healthcheck.timeoutSeconds}s`,
		retries: app.healthcheck.retries,
	};
	return service;
}

function developmentService(app: AppIR): ComposeService {
	const service: ComposeService = {
		build: { target: "build" },
		command: developmentCommand(app.runtime),
		volumes: [
			`./apps/${app.name}:/app`,
			...(app.runtime === "deno" ? [] : ["/app/node_modules"]),
		],
	};
	if (app.runtime === "node" || app.runtime === "bun") {
		service.environment = { NODE_ENV: "development" };
	}
	return service;
}

function databaseService(
	database: DatabaseIR,
	volumes: Record<string, Record<string, never>>,
): ComposeService {
	const prefix = `TRPSTACK_${environmentName(database.name)}`;
	let service: ComposeService;
	switch (database.engine) {
		case "postgres":
			service = {
				image: `postgres:${database.version}-alpine`,
				environment: {
					POSTGRES_USER: requiredComposeVariable(`${prefix}_USER`),
					POSTGRES_PASSWORD: requiredComposeVariable(`${prefix}_PASSWORD`),
					POSTGRES_DB: requiredComposeVariable(`${prefix}_DATABASE`),
				},
				healthcheck: {
					test: [
						"CMD-SHELL",
						"pg_isready -U $${POSTGRES_USER} -d $${POSTGRES_DB}",
					],
					interval: "5s",
					timeout: "5s",
					retries: 5,
				},
			};
			if (database.volume)
				addVolume(service, volumes, database.name, "/var/lib/postgresql/data");
			return service;
		case "redis":
			service = {
				image: `redis:${database.version}-alpine`,
				healthcheck: {
					test: ["CMD", "redis-cli", "ping"],
					interval: "5s",
					timeout: "3s",
					retries: 5,
				},
			};
			if (database.volume) addVolume(service, volumes, database.name, "/data");
			return service;
		case "mongodb":
			service = {
				image: `mongo:${database.version}`,
				environment: {
					MONGO_INITDB_ROOT_USERNAME: requiredComposeVariable(
						`${prefix}_ROOT_USER`,
					),
					MONGO_INITDB_ROOT_PASSWORD: requiredComposeVariable(
						`${prefix}_ROOT_PASSWORD`,
					),
				},
				healthcheck: {
					test: [
						"CMD-SHELL",
						'mongosh --quiet --username "$${MONGO_INITDB_ROOT_USERNAME}" --password "$${MONGO_INITDB_ROOT_PASSWORD}" --authenticationDatabase admin --eval "db.adminCommand(\'ping\').ok"',
					],
					interval: "10s",
					timeout: "5s",
					retries: 5,
				},
			};
			if (database.volume)
				addVolume(service, volumes, database.name, "/data/db");
			return service;
	}
}

function addVolume(
	service: ComposeService,
	volumes: Record<string, Record<string, never>>,
	name: string,
	containerPath: string,
) {
	const volumeName = `${name}-data`;
	volumes[volumeName] = {};
	service.volumes = [`${volumeName}:${containerPath}`];
}

function developmentCommand(runtime: AppIR["runtime"]): string[] {
	switch (runtime) {
		case "node":
			return ["npm", "run", "dev"];
		case "bun":
			return ["bun", "run", "dev"];
		case "deno":
			return ["task", "dev"];
	}
}

function appHealthcheck(app: AppIR): string[] {
	const defaultCommand = ["CMD", "node", "-e", "process.exit(0)"];
	if (
		app.healthcheck.command.length !== defaultCommand.length ||
		app.healthcheck.command.some(
			(part, index) => part !== defaultCommand[index],
		)
	) {
		return app.healthcheck.command;
	}
	switch (app.runtime) {
		case "node":
			return defaultCommand;
		case "bun":
			return ["CMD", "bun", "-e", "process.exit(0)"];
		case "deno":
			return ["CMD", "deno", "eval", "Deno.exit(0)"];
	}
}

function requiredComposeVariable(name: string): string {
	return `\${${name}:?Set ${name} in .env}`;
}

function environmentName(name: string): string {
	return name.toUpperCase().replaceAll("-", "_");
}

import type { AppKind, DatabaseEngine, Runtime } from "../spec/schema";

export type AppIR = {
	name: string;
	kind: AppKind;
	runtime: Runtime;
	packages: Record<string, string>;
	port?: number;
	dependsOn: string[];
	env: Record<string, string>;
	healthcheck: {
		command: string[];
		intervalSeconds: number;
		timeoutSeconds: number;
		retries: number;
	};
};

export type DatabaseIR = {
	name: string;
	engine: DatabaseEngine;
	version: string;
	volume: boolean;
};

export type StackIR = {
	version: 1;
	project: string;
	runtime: Runtime;
	apps: AppIR[];
	databases: DatabaseIR[];
	make: { extraTargets: Record<string, string> };
};

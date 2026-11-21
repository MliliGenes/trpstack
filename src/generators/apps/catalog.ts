import type { AppIR } from "../../ir/types";
import type { AppKind } from "../../spec/schema";

export type PackageSet = {
	dependencies: Record<string, string>;
	devDependencies: Record<string, string>;
};

export const starterPackages: Record<AppKind, PackageSet> = {
	"vite-react": {
		dependencies: {
			react: "19.3.1",
			"react-dom": "19.3.1",
			vite: "8.3.8",
		},
		devDependencies: {},
	},
	next: {
		dependencies: {
			next: "16.4.6",
			react: "19.3.1",
			"react-dom": "19.3.1",
		},
		devDependencies: {},
	},
	hono: {
		dependencies: { hono: "4.13.19" },
		devDependencies: {},
	},
	express: {
		dependencies: { express: "5.3.0" },
		devDependencies: {},
	},
	fastify: {
		dependencies: { fastify: "5.12.8" },
		devDependencies: {},
	},
	nest: {
		dependencies: {
			"@nestjs/common": "12.6.0",
			"@nestjs/core": "12.6.0",
			"@nestjs/platform-express": "12.6.0",
			express: "5.3.0",
			"reflect-metadata": "0.2.2",
			rxjs: "7.8.2",
		},
		devDependencies: {
			tsx: "4.23.15",
			typescript: "5.9.3",
		},
	},
	bare: { dependencies: {}, devDependencies: {} },
};

export function packagesFor(app: AppIR): PackageSet {
	const starter = starterPackages[app.kind];
	const dependencies = { ...starter.dependencies };
	const devDependencies = { ...starter.devDependencies };
	if (app.kind === "hono" && app.runtime === "node") {
		dependencies["@hono/node-server"] = "2.1.11";
	}
	for (const [name, version] of Object.entries(app.packages)) {
		delete devDependencies[name];
		dependencies[name] = version;
	}
	return { dependencies, devDependencies };
}

export function assertAppRuntimeSupported(app: AppIR): void {
	if (
		app.runtime === "deno" &&
		(app.kind === "vite-react" || app.kind === "next" || app.kind === "nest")
	) {
		throw new Error(`App kind ${app.kind} is not supported with runtime deno.`);
	}
}

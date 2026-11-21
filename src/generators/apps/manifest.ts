import type { AppIR, StackIR } from "../../ir/types";
import type { GeneratedFile } from "../../writer/plan";
import { assertAppRuntimeSupported, packagesFor } from "./catalog";

type PackageManifest = {
	name: string;
	version: string;
	private: true;
	type: "module";
	scripts: Record<string, string>;
	dependencies: Record<string, string>;
	devDependencies?: Record<string, string>;
};

export function generateAppManifests(ir: StackIR): GeneratedFile[] {
	return ir.apps
		.flatMap((app) => {
			assertAppRuntimeSupported(app);
			return app.runtime === "deno" ? denoManifest(app) : nodeManifest(app);
		})
		.sort((left, right) => left.path.localeCompare(right.path));
}

function nodeManifest(app: AppIR): GeneratedFile[] {
	const packages = packagesFor(app);
	const manifest: PackageManifest = {
		name: app.name,
		version: "0.1.0",
		private: true,
		type: "module",
		scripts: scriptsFor(app),
		dependencies: sorted(packages.dependencies),
	};
	if (Object.keys(packages.devDependencies).length > 0) {
		manifest.devDependencies = sorted(packages.devDependencies);
	}
	const files: GeneratedFile[] = [
		{
			path: `apps/${app.name}/package.json`,
			content: `${JSON.stringify(manifest, null, "\t")}\n`,
		},
	];
	if (app.kind === "nest") files.push(...nestConfigFiles(app));
	return files;
}

function denoManifest(app: AppIR): GeneratedFile {
	const packages = packagesFor(app);
	const dependencyEntries = Object.entries({
		...packages.dependencies,
		...packages.devDependencies,
	}).sort(([left], [right]) => left.localeCompare(right));
	const imports: Record<string, string> = {};
	for (const [name, version] of dependencyEntries) {
		imports[name] = `npm:${name}@${version}`;
		imports[`${name}/`] = `npm:${name}@${version}/`;
	}
	const manifest = {
		...(dependencyEntries.length === 0 ? {} : { imports }),
		tasks: denoTasks(app),
	};
	return {
		path: `apps/${app.name}/deno.json`,
		content: `${JSON.stringify(manifest, null, "\t")}\n`,
	};
}

function scriptsFor(app: AppIR): Record<string, string> {
	const port = app.port ?? 3000;
	switch (app.kind) {
		case "vite-react":
			return {
				dev: `vite --host 0.0.0.0 --port ${port}`,
				build: "vite build",
				start: `vite preview --host 0.0.0.0 --port ${port}`,
			};
		case "next":
			return {
				dev: `next dev --hostname 0.0.0.0 --port ${port}`,
				build: "next build",
				start: `next start --hostname 0.0.0.0 --port ${port}`,
			};
		case "nest":
			return {
				dev: "tsx watch src/main.ts",
				build: "tsc -p tsconfig.json",
				start: app.runtime === "bun" ? "bun dist/main.js" : "node dist/main.js",
			};
		case "hono":
		case "express":
		case "fastify":
		case "bare":
			return serverScripts(app);
	}
}

function serverScripts(app: AppIR): Record<string, string> {
	const entry = app.kind === "bare" ? "server.js" : "src/server.js";
	switch (app.runtime) {
		case "node":
			return {
				dev: `node --watch ${entry}`,
				start: `node ${entry}`,
			};
		case "bun":
			return {
				dev: `bun --watch ${entry}`,
				start: `bun ${entry}`,
			};
		case "deno":
			return {
				dev: `deno run --allow-net --watch ${entry}`,
				build: `deno check ${entry}`,
				start: `deno run --allow-net ${entry}`,
			};
	}
}

function denoTasks(app: AppIR): Record<string, string> {
	const entry = app.kind === "bare" ? "server.js" : "src/server.js";
	return {
		dev: `deno run --allow-net --watch ${entry}`,
		build: `deno check ${entry}`,
		start: `deno run --allow-net ${entry}`,
	};
}

function nestConfigFiles(app: AppIR): GeneratedFile[] {
	const root = `apps/${app.name}`;
	const tsconfig = {
		compilerOptions: {
			module: "NodeNext",
			target: "ES2022",
			moduleResolution: "NodeNext",
			outDir: "./dist",
			rootDir: "./src",
			strict: true,
			esModuleInterop: true,
			experimentalDecorators: true,
			emitDecoratorMetadata: true,
			skipLibCheck: true,
		},
	};
	return [
		{
			path: `${root}/tsconfig.json`,
			content: `${JSON.stringify(tsconfig, null, "\t")}\n`,
		},
	];
}

function sorted(record: Record<string, string>): Record<string, string> {
	return Object.fromEntries(
		Object.entries(record).sort(([left], [right]) => left.localeCompare(right)),
	);
}

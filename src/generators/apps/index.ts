import type { AppIR, StackIR } from "../../ir/types";
import type { GeneratedFile } from "../../writer/plan";
import { assertAppRuntimeSupported } from "./catalog";

export { packagesFor, starterPackages } from "./catalog";
export { generateAppManifests } from "./manifest";

export function generateAppSkeletons(ir: StackIR): GeneratedFile[] {
	const files: GeneratedFile[] = [
		{ path: ".env.example", content: renderEnvExample(ir) },
	];
	for (const app of ir.apps) {
		files.push(...renderApp(app));
	}
	return files.sort((left, right) => left.path.localeCompare(right.path));
}

export function renderEnvExample(ir: StackIR): string {
	const variables = new Map<string, string>();
	for (const app of ir.apps) {
		if (app.port !== undefined) {
			variables.set(
				`TRPSTACK_${environmentName(app.name)}_PORT`,
				`${app.port}`,
			);
		}
	}
	for (const app of ir.apps) {
		for (const reference of Object.values(app.env)) {
			const match = /^\$\{([A-Z_][A-Z0-9_]*)\}$/.exec(reference);
			const name = match?.[1];
			if (name && !variables.has(name)) variables.set(name, "");
		}
	}
	for (const database of ir.databases) {
		const prefix = `TRPSTACK_${environmentName(database.name)}`;
		switch (database.engine) {
			case "postgres":
				variables.set(`${prefix}_USER`, "trpstack");
				variables.set(`${prefix}_PASSWORD`, "change-me");
				variables.set(`${prefix}_DATABASE`, database.name);
				break;
			case "mongodb":
				variables.set(`${prefix}_ROOT_USER`, "trpstack");
				variables.set(`${prefix}_ROOT_PASSWORD`, "change-me");
				break;
		}
	}

	const entries = [...variables.entries()]
		.sort(([left], [right]) => left.localeCompare(right))
		.map(([name, value]) => `${name}=${value}`);
	return [
		"# Copy this file to .env for local development.",
		"# Replace placeholder credentials before using this stack outside local development.",
		...(entries.length === 0 ? [] : ["", ...entries]),
		"",
	].join("\n");
}

function renderApp(app: AppIR): GeneratedFile[] {
	assertAppRuntimeSupported(app);
	const root = `apps/${app.name}`;
	switch (app.kind) {
		case "vite-react":
			return [
				{ path: `${root}/index.html`, content: viteHtml(app) },
				{ path: `${root}/src/App.jsx`, content: viteApp(app) },
				{ path: `${root}/src/main.jsx`, content: viteMain() },
				{ path: `${root}/src/style.css`, content: viteStyles() },
			];
		case "hono":
			return [{ path: `${root}/src/server.js`, content: honoServer(app) }];
		case "express":
			return [{ path: `${root}/src/server.js`, content: expressServer(app) }];
		case "fastify":
			return [{ path: `${root}/src/server.js`, content: fastifyServer(app) }];
		case "bare":
			return [{ path: `${root}/server.js`, content: bareServer(app) }];
		case "next":
			return nextSkeleton(root, app);
		case "nest":
			return nestSkeleton(root, app);
	}
}

function nextSkeleton(root: string, app: AppIR): GeneratedFile[] {
	return [
		{
			path: `${root}/app/layout.jsx`,
			content: `export const metadata = {
	title: "${app.name}",
	description: "A TrpStack Next.js starter app.",
};

export default function RootLayout({ children }) {
	return (
		<html lang="en">
			<body>{children}</body>
		</html>
	);
}
`,
		},
		{
			path: `${root}/app/page.jsx`,
			content: `export default function HomePage() {
		return (
			<main>
				<p>TRPSTACK STARTER</p>
				<h1>${app.name}</h1>
				<p>Your app is ready. Start building something useful.</p>
			</main>
		);
}
`,
		},
		{
			path: `${root}/app/health/route.js`,
			content: `export function GET() {
		return Response.json({ status: "ok" });
}
`,
		},
	];
}

function nestSkeleton(root: string, app: AppIR): GeneratedFile[] {
	const port = app.port ?? 3000;
	return [
		{
			path: `${root}/src/app.controller.ts`,
			content: `import { Controller, Get } from "@nestjs/common";

@Controller()
export class AppController {
	@Get("health")
	health() {
		return { status: "ok" };
	}
}
`,
		},
		{
			path: `${root}/src/app.module.ts`,
			content: `import { Module } from "@nestjs/common";
import { AppController } from "./app.controller.js";

@Module({ controllers: [AppController] })
export class AppModule {}
`,
		},
		{
			path: `${root}/src/main.ts`,
			content: `import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module.js";

async function bootstrap() {
	const app = await NestFactory.create(AppModule);
	await app.listen(${port}, "0.0.0.0");
}

await bootstrap();
`,
		},
	];
}

function viteHtml(app: AppIR): string {
	return `<!doctype html>
<html lang="en">
	<head>
		<meta charset="UTF-8" />
		<meta name="viewport" content="width=device-width, initial-scale=1.0" />
		<meta name="theme-color" content="#101417" />
		<title>${app.name}</title>
	</head>
	<body>
		<div id="root"></div>
		<script type="module" src="/src/main.jsx"></script>
	</body>
</html>
`;
}

function viteApp(app: AppIR): string {
	return `import { useState } from "react";

export default function App() {
	const [count, setCount] = useState(0);

	return (
		<main className="app">
			<p className="eyebrow">TRPSTACK STARTER</p>
			<h1>${app.name}</h1>
			<p>Your app is ready. Start building something useful.</p>
			<button type="button" onClick={() => setCount((value) => value + 1)}>
				Clicks: {count}
			</button>
		</main>
	);
}
`;
}

function viteMain(): string {
	return `import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./style.css";

createRoot(document.getElementById("root")).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
`;
}

function viteStyles(): string {
	return `:root {
	font-family: Inter, ui-sans-serif, system-ui, sans-serif;
	color: #e6ebe8;
	background: #101417;
	font-synthesis: none;
	text-rendering: optimizeLegibility;
}

body {
	min-width: 320px;
	min-height: 100vh;
	margin: 0;
}

.app {
	max-width: 48rem;
	margin: 15vh auto;
	padding: 2rem;
}

.eyebrow {
	color: #65d6ad;
	font-size: 0.75rem;
	font-weight: 700;
	letter-spacing: 0.12em;
}

button {
	margin-top: 1rem;
	padding: 0.7rem 1rem;
	border: 0;
	border-radius: 0.5rem;
	color: #101417;
	background: #65d6ad;
	font: inherit;
	cursor: pointer;
}
`;
}

function honoServer(app: AppIR): string {
	const port = app.port ?? 3000;
	const adapterImport =
		app.runtime === "node"
			? 'import { serve } from "@hono/node-server";\n'
			: "";
	const startup = {
		node: `serve({ fetch: app.fetch, hostname: "0.0.0.0", port: ${port} });`,
		bun: `Bun.serve({ fetch: app.fetch, hostname: "0.0.0.0", port: ${port} });`,
		deno: `Deno.serve({ hostname: "0.0.0.0", port: ${port} }, app.fetch);`,
	}[app.runtime];
	return `${adapterImport}import { Hono } from "hono";

const app = new Hono();

app.get("/health", (context) => context.json({ status: "ok" }));

${startup}
`;
}

function expressServer(app: AppIR): string {
	const port = app.port ?? 3000;
	return `import express from "express";

const app = express();
app.get("/health", (_request, response) => response.json({ status: "ok" }));
app.listen(${port}, "0.0.0.0", () => {
	console.log("${app.name} listening on port ${port}");
});
`;
}

function fastifyServer(app: AppIR): string {
	const port = app.port ?? 3000;
	return `import Fastify from "fastify";

const app = Fastify({ logger: true });
app.get("/health", async () => ({ status: "ok" }));
await app.listen({ host: "0.0.0.0", port: ${port} });
`;
}

function bareServer(app: AppIR): string {
	const port = app.port ?? 3000;
	switch (app.runtime) {
		case "node":
			return `import { createServer } from "node:http";

const server = createServer((_request, response) => {
	response.writeHead(200, { "content-type": "application/json" });
	response.end(JSON.stringify({ status: "ok" }));
});
server.listen(${port}, "0.0.0.0", () => {
	console.log("${app.name} listening on port ${port}");
});
`;
		case "bun":
			return `Bun.serve({
	hostname: "0.0.0.0",
	port: ${port},
	fetch() {
		return Response.json({ status: "ok" });
	},
});
`;
		case "deno":
			return `Deno.serve({ hostname: "0.0.0.0", port: ${port} }, () =>\n\tResponse.json({ status: "ok" }),\n);\n`;
	}
}

function environmentName(name: string): string {
	return name.toUpperCase().replaceAll("-", "_");
}

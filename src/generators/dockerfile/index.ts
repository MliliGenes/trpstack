import type { AppIR, StackIR } from "../../ir/types";
import type { GeneratedFile } from "../../writer/plan";
import { dockerIgnore, runtimeImages } from "./catalog";

export function generateDockerfiles(ir: StackIR): GeneratedFile[] {
	const files = ir.apps.map((app) => ({
		path: `apps/${app.name}/Dockerfile`,
		content: renderDockerfile(app),
	}));
	files.push({ path: ".dockerignore", content: `${dockerIgnore}\n` });
	return files.sort((left, right) => left.path.localeCompare(right.path));
}

export function renderDockerfile(app: AppIR): string {
	const image = runtimeImages[app.runtime];
	const port = app.port === undefined ? "" : `EXPOSE ${app.port}\n`;
	switch (app.runtime) {
		case "node":
			return nodeDockerfile(app, image, port);
		case "bun":
			return bunDockerfile(app, image, port);
		case "deno":
			return denoDockerfile(app, image, port);
	}
}

function nodeDockerfile(app: AppIR, image: string, port: string): string {
	return [
		`FROM ${image} AS build`,
		"WORKDIR /app",
		`COPY apps/${app.name}/ ./`,
		"RUN npm install --no-audit --no-fund",
		"RUN npm run build --if-present",
		"RUN npm prune --omit=dev --no-audit --no-fund",
		"",
		`FROM ${image} AS runtime`,
		"WORKDIR /app",
		"ENV NODE_ENV=production",
		"COPY --from=build --chown=node:node /app /app",
		"USER node",
		port.trimEnd(),
		'CMD ["npm", "run", "start"]',
		"",
	]
		.filter(Boolean)
		.join("\n");
}

function bunDockerfile(app: AppIR, image: string, port: string): string {
	return [
		`FROM ${image} AS build`,
		"WORKDIR /app",
		`COPY apps/${app.name}/ ./`,
		"RUN bun install",
		"RUN bun run --if-present build",
		"RUN rm -rf node_modules && bun install --production",
		"",
		`FROM ${image} AS runtime`,
		"WORKDIR /app",
		"ENV NODE_ENV=production",
		"COPY --from=build --chown=bun:bun /app /app",
		"USER bun",
		port.trimEnd(),
		'CMD ["bun", "run", "start"]',
		"",
	]
		.filter(Boolean)
		.join("\n");
}

function denoDockerfile(app: AppIR, image: string, port: string): string {
	return [
		`FROM ${image} AS build`,
		"USER root",
		"WORKDIR /app",
		"ENV DENO_DIR=/deno-dir",
		`COPY apps/${app.name}/ ./`,
		"RUN mkdir -p /deno-dir && deno task build",
		"",
		`FROM ${image} AS runtime`,
		"USER root",
		"WORKDIR /app",
		"ENV DENO_DIR=/deno-dir",
		"ENV DENO_NO_UPDATE_CHECK=1",
		"COPY --from=build --chown=deno:deno /app /app",
		"COPY --from=build --chown=deno:deno /deno-dir /deno-dir",
		"USER deno",
		port.trimEnd(),
		'CMD ["task", "start"]',
		"",
	]
		.filter(Boolean)
		.join("\n");
}

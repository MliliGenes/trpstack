import type { Runtime } from "../../spec/schema";

export const runtimeImages: Record<Runtime, string> = {
	node: "node:26.13.1-alpine3.23",
	bun: "oven/bun:1.4.5-alpine",
	deno: "denoland/deno:alpine-2.9.8",
};

export const dockerIgnore = [
	".git",
	"**/.git",
	"node_modules",
	"**/node_modules",
	"dist",
	"**/dist",
	"coverage",
	"**/coverage",
	"target",
	"**/target",
	".trpstack",
	"stack.yaml",
	".env",
	".env.*",
	"**/.env",
	"**/.env.*",
	"!.env.example",
	"!**/.env.example",
	"*.log",
].join("\n");

#!/usr/bin/env node

import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const packageByPlatform = new Map([
	["linux-x64", "trpstack-platform-linux-x64"],
	["linux-arm64", "trpstack-platform-linux-arm64"],
	["darwin-x64", "trpstack-platform-darwin-x64"],
	["darwin-arm64", "trpstack-platform-darwin-arm64"],
]);
const platform = `${process.platform}-${process.arch}`;
const packageName = packageByPlatform.get(platform);

if (!packageName) {
	fail(
		`No binary pair is published for ${platform}. Supported targets are Linux GNU and macOS on x64 or arm64.`,
	);
}

let packageDirectory;
try {
	packageDirectory = dirname(require.resolve(`${packageName}/package.json`));
} catch {
	fail(
		`The optional ${packageName} binary package is missing. Reinstall trpstack with optional dependencies enabled, or install the matching platform package.`,
	);
}

const cli = join(packageDirectory, "bin", "trpstack");
const tui = join(packageDirectory, "bin", "trpstack-tui");
try {
	await Promise.all([access(cli, constants.X_OK), access(tui, constants.X_OK)]);
} catch {
	fail(
		`The ${packageName} install is incomplete: the matched trpstack/trpstack-tui binary pair is required. Reinstall the platform package.`,
	);
}

const child = spawn(cli, process.argv.slice(2), {
	stdio: "inherit",
	env: process.env,
});
child.once("error", (error) => fail(`Could not launch the native CLI: ${error.message}`));
child.once("exit", (code, signal) => {
	if (signal) {
		process.kill(process.pid, signal);
		return;
	}
	process.exitCode = code ?? 1;
});

function fail(message) {
	process.stderr.write(`trpstack: ${message}\n`);
	process.exit(127);
}

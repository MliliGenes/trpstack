import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(".");
const releaseRoot = join(root, "release");
const temporaryDirectories: string[] = [];

afterEach(async () => {
	await Promise.all(
		temporaryDirectories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true })),
	);
});

test("platform package metadata stays aligned with the npm launcher", async () => {
	const launcher = JSON.parse(
		await readFile(join(releaseRoot, "npm/package.json"), "utf8"),
	) as {
		version: string;
		optionalDependencies: Record<string, string>;
	};
	const targets = ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64"];
	for (const target of targets) {
		const packageName = `trpstack-platform-${target}`;
		const platform = JSON.parse(
			await readFile(
				join(releaseRoot, `npm/platforms/${target}/package.json`),
				"utf8",
			),
		) as {
			name: string;
			version: string;
			os: string[];
			cpu: string[];
			bin: Record<string, string>;
		};
		expect(platform.name).toBe(packageName);
		expect(platform.version).toBe(launcher.version);
		expect(launcher.optionalDependencies[packageName]).toBe(launcher.version);
		expect(platform.bin["trpstack-tui"]).toBe("bin/trpstack-tui");
		expect(platform.os).toEqual([
			target.startsWith("darwin-") ? "darwin" : "linux",
		]);
		expect(platform.cpu).toEqual([target.endsWith("-arm64") ? "arm64" : "x64"]);
	}
});

test("a fresh npm install launches the selected platform CLI and forwards args/status", async () => {
	const target = `${process.platform}-${process.arch}`;
	const platformTemplate = join(
		releaseRoot,
		`npm/platforms/${target}/package.json`,
	);
	if (!(await Bun.file(platformTemplate).exists())) {
		throw new Error(`No release package fixture for this test host: ${target}`);
	}
	const temporary = await mkdtemp(join(tmpdir(), "trpstack-release-install-"));
	temporaryDirectories.push(temporary);
	const tarballs = join(temporary, "tarballs");
	const platformPackage = join(temporary, "platform");
	const fakeBin = join(platformPackage, "bin");
	await mkdir(tarballs);
	await mkdir(fakeBin, { recursive: true });
	await writeFile(
		join(platformPackage, "package.json"),
		await readFile(platformTemplate),
	);
	await writeFile(
		join(fakeBin, "trpstack"),
		"#!/bin/sh\nprintf 'argc=%s\\n' \"$#\"\nfor arg do printf '<%s>\\n' \"$arg\"; done\nexit 17\n",
		{ mode: 0o755 },
	);
	await writeFile(join(fakeBin, "trpstack-tui"), "#!/bin/sh\nexit 0\n", {
		mode: 0o755,
	});

	const launcherTarball = pack(join(releaseRoot, "npm"), tarballs);
	const platformTarball = pack(platformPackage, tarballs);
	const install = join(temporary, "fresh-node-modules");
	const installResult = Bun.spawnSync(
		[
			"npm",
			"install",
			"--prefix",
			install,
			"--ignore-scripts",
			"--omit=optional",
			"--no-audit",
			"--no-fund",
			launcherTarball,
			platformTarball,
		],
		{ cwd: temporary, stdout: "pipe", stderr: "pipe" },
	);
	expect(
		installResult.exitCode,
		`npm install failed: ${installResult.stderr.toString()}`,
	).toBe(0);

	const launcher = join(install, "node_modules/.bin/trpstack");
	const result = Bun.spawnSync([launcher, "alpha beta", "--help"], {
		cwd: temporary,
		stdout: "pipe",
		stderr: "pipe",
	});
	expect(result.exitCode).toBe(17);
	expect(result.stdout.toString()).toContain("argc=2");
	expect(result.stdout.toString()).toContain("<alpha beta>");
	expect(result.stdout.toString()).toContain("<--help>");
});

test("an npm install without its optional native pair reports an actionable error", async () => {
	const temporary = await mkdtemp(join(tmpdir(), "trpstack-release-missing-"));
	temporaryDirectories.push(temporary);
	const tarballs = join(temporary, "tarballs");
	await mkdir(tarballs);
	const launcherTarball = pack(join(releaseRoot, "npm"), tarballs);
	const install = join(temporary, "missing-pair");
	const installed = Bun.spawnSync(
		[
			"npm",
			"install",
			"--prefix",
			install,
			"--ignore-scripts",
			"--omit=optional",
			"--no-audit",
			"--no-fund",
			launcherTarball,
		],
		{ cwd: temporary, stdout: "pipe", stderr: "pipe" },
	);
	expect(installed.exitCode).toBe(0);
	const result = Bun.spawnSync(
		[join(install, "node_modules/.bin/trpstack"), "--help"],
		{ cwd: temporary, stdout: "pipe", stderr: "pipe" },
	);
	expect(result.exitCode).toBe(127);
	expect(result.stderr.toString()).toContain("optional trpstack-platform-");
	expect(result.stderr.toString()).toContain(
		"Reinstall trpstack with optional dependencies enabled",
	);
});

test("the packaged CLI gives an explicit diagnostic for an unsupported bridge protocol", () => {
	const result = Bun.spawnSync(
		[join(root, "dist/trpstack"), "bridge", "--protocol", "2"],
		{
			cwd: root,
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	expect(result.exitCode).toBe(2);
	expect(result.stderr.toString()).toContain("Unsupported bridge invocation");
	expect(result.stderr.toString()).toContain(
		"Expected: trpstack bridge --protocol 1",
	);
	expect(result.stdout.toString()).toBe("");
});

function pack(source: string, destination: string): string {
	const result = Bun.spawnSync(
		["npm", "pack", source, "--pack-destination", destination, "--silent"],
		{ cwd: root, stdout: "pipe", stderr: "pipe" },
	);
	if (result.exitCode !== 0) {
		throw new Error(`npm pack failed: ${result.stderr.toString()}`);
	}
	const filename = result.stdout.toString().trim().split("\n").at(-1);
	if (!filename) throw new Error("npm pack did not report its tarball name");
	return join(destination, filename);
}

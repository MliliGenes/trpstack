import { afterEach, expect, test } from "bun:test";
import {
	mkdtemp,
	readFile,
	rm,
	stat,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	applyGeneratedFiles,
	createPlan,
	type GeneratedFile,
} from "../src/writer/plan";

const temporaryDirectories: string[] = [];
const generatorVersion = "0.1.0";

afterEach(async () => {
	await Promise.all(
		temporaryDirectories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true })),
	);
});

test("an unchanged rerun reports no writes and preserves file inodes", async () => {
	const projectDir = await createProject();
	const generated: GeneratedFile[] = [
		{ path: "README.md", content: "# Demo\n" },
	];
	const firstPlan = await createPlan(projectDir, generated, {
		generatorVersion,
	});
	await applyGeneratedFiles(firstPlan, generated);
	const outputPath = join(projectDir, "README.md");
	const manifestPath = join(projectDir, ".trpstack", "manifest.json");
	const before = await Promise.all([stat(outputPath), stat(manifestPath)]);

	const secondPlan = await createPlan(projectDir, generated, {
		generatorVersion,
	});
	const result = await applyGeneratedFiles(secondPlan, generated);
	const after = await Promise.all([stat(outputPath), stat(manifestPath)]);

	expect(result).toEqual({ created: 0, updated: 0, unchanged: 2 });
	expect(after.map(({ ino }) => ino)).toEqual(before.map(({ ino }) => ino));
});

test("owned edits conflict unless force is explicit", async () => {
	const projectDir = await createProject();
	const original: GeneratedFile[] = [
		{ path: "owned.txt", content: "generated\n" },
	];
	const firstPlan = await createPlan(projectDir, original, {
		generatorVersion,
	});
	await applyGeneratedFiles(firstPlan, original);
	await writeFile(join(projectDir, "owned.txt"), "user edit\n");
	const next: GeneratedFile[] = [{ path: "owned.txt", content: "updated\n" }];

	const blockedPlan = await createPlan(projectDir, next, { generatorVersion });
	expect(
		blockedPlan.files.find(({ path }) => path === "owned.txt"),
	).toMatchObject({
		status: "conflict",
		conflict: "owned_modified",
	});
	await expect(applyGeneratedFiles(blockedPlan, next)).rejects.toThrow(
		"Plan contains file conflicts.",
	);

	const forcedPlan = await createPlan(projectDir, next, {
		generatorVersion,
		force: true,
	});
	await applyGeneratedFiles(forcedPlan, next);
	expect(await readFile(join(projectDir, "owned.txt"), "utf8")).toBe(
		"updated\n",
	);
});

test("updates untouched owned files when generator output changes", async () => {
	const projectDir = await createProject();
	const original: GeneratedFile[] = [{ path: "owned.txt", content: "v1\n" }];
	const firstPlan = await createPlan(projectDir, original, {
		generatorVersion,
	});
	await applyGeneratedFiles(firstPlan, original);
	const updated: GeneratedFile[] = [{ path: "owned.txt", content: "v2\n" }];
	const updatePlan = await createPlan(projectDir, updated, {
		generatorVersion,
	});

	expect(
		updatePlan.files.find(({ path }) => path === "owned.txt"),
	).toMatchObject({ status: "update" });
	expect(
		updatePlan.files.find(({ path }) => path === ".trpstack/manifest.json"),
	).toMatchObject({ status: "update" });
	expect(await applyGeneratedFiles(updatePlan, updated)).toEqual({
		created: 0,
		updated: 2,
		unchanged: 0,
	});
	expect(await readFile(join(projectDir, "owned.txt"), "utf8")).toBe("v2\n");
});

test("rejects manifest changes made after planning, even when force was requested", async () => {
	const projectDir = await createProject();
	const original: GeneratedFile[] = [{ path: "owned.txt", content: "v1\n" }];
	const firstPlan = await createPlan(projectDir, original, {
		generatorVersion,
	});
	await applyGeneratedFiles(firstPlan, original);
	const updated: GeneratedFile[] = [{ path: "owned.txt", content: "v2\n" }];
	const updatePlan = await createPlan(projectDir, updated, {
		generatorVersion,
		force: true,
	});
	const manifestPath = join(projectDir, ".trpstack", "manifest.json");
	const originalManifest = await readFile(manifestPath, "utf8");
	await writeFile(manifestPath, `${originalManifest}\n`);

	await expect(applyGeneratedFiles(updatePlan, updated)).rejects.toThrow(
		"Manifest changed after planning.",
	);
	expect(await readFile(join(projectDir, "owned.txt"), "utf8")).toBe("v1\n");
});

test("untracked files remain conflicts even with force", async () => {
	const projectDir = await createProject();
	const path = join(projectDir, "user.txt");
	await writeFile(path, "keep me\n");
	const generated: GeneratedFile[] = [
		{ path: "user.txt", content: "replace me\n" },
	];
	const plan = await createPlan(projectDir, generated, {
		generatorVersion,
		force: true,
	});

	expect(
		plan.files.find(({ path: plannedPath }) => plannedPath === "user.txt"),
	).toMatchObject({
		status: "conflict",
		conflict: "untracked",
	});
	await expect(applyGeneratedFiles(plan, generated)).rejects.toThrow(
		"Plan contains file conflicts.",
	);
	expect(await readFile(path, "utf8")).toBe("keep me\n");
});

test("rejects generated paths that escape the project", async () => {
	const projectDir = await createProject();
	await expect(
		createPlan(projectDir, [{ path: "../outside.txt", content: "unsafe\n" }], {
			generatorVersion,
		}),
	).rejects.toThrow("Generated path escapes the project");
});

test("blocks symlink escapes and generated path collisions", async () => {
	const projectDir = await createProject();
	const outsideDir = await createProject();
	await symlink(outsideDir, join(projectDir, "escape"), "dir");
	await writeFile(join(outsideDir, "sentinel.txt"), "keep this file\n");
	await symlink(
		join(outsideDir, "sentinel.txt"),
		join(projectDir, "linked.txt"),
	);

	await expect(
		createPlan(
			projectDir,
			[{ path: "escape/outside.txt", content: "unsafe\n" }],
			{ generatorVersion },
		),
	).rejects.toThrow("symbolic link");
	await expect(
		createPlan(projectDir, [{ path: "linked.txt", content: "overwrite\n" }], {
			generatorVersion,
		}),
	).rejects.toThrow("symbolic link");
	await expect(
		createPlan(
			projectDir,
			[{ path: join(projectDir, "absolute.txt"), content: "absolute\n" }],
			{ generatorVersion },
		),
	).rejects.toThrow("Invalid generated path");
	await expect(
		createPlan(
			projectDir,
			[
				{ path: "nested", content: "file\n" },
				{ path: "nested/child.txt", content: "child\n" },
			],
			{ generatorVersion },
		),
	).rejects.toThrow("Generated path collision");
	await expect(
		createPlan(
			projectDir,
			[{ path: ".trpstack/manifest.json", content: "forged\n" }],
			{ generatorVersion },
		),
	).rejects.toThrow("reserved manifest");
	await expect(
		createPlan(
			projectDir,
			[{ path: "nested/../alias.txt", content: "alias\n" }],
			{ generatorVersion },
		),
	).rejects.toThrow("Invalid generated path");
	await expect(
		readFile(join(outsideDir, "outside.txt"), "utf8"),
	).rejects.toThrow();
	expect(await readFile(join(outsideDir, "sentinel.txt"), "utf8")).toBe(
		"keep this file\n",
	);
});

test("rechecks symlinked parents immediately before applying a plan", async () => {
	const projectDir = await createProject();
	const outsideDir = await createProject();
	const generated: GeneratedFile[] = [
		{ path: "output.txt", content: "safe\n" },
	];
	const plan = await createPlan(projectDir, generated, { generatorVersion });
	await symlink(outsideDir, join(projectDir, ".trpstack"), "dir");

	await expect(applyGeneratedFiles(plan, generated)).rejects.toThrow(
		"symbolic link",
	);
	await expect(
		readFile(join(outsideDir, "manifest.json"), "utf8"),
	).rejects.toThrow();
	await expect(
		readFile(join(projectDir, "output.txt"), "utf8"),
	).rejects.toThrow();
});

async function createProject(): Promise<string> {
	const projectDir = await mkdtemp(join(tmpdir(), "trpstack-t07-"));
	temporaryDirectories.push(projectDir);
	return projectDir;
}

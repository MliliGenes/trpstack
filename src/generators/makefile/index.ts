import type { StackIR } from "../../ir/types";
import type { GeneratedFile } from "../../writer/plan";

const standardTargets = ["help", "up", "down", "build", "logs", "ps", "reset"];
const reservedTargets = new Set(standardTargets);
const targetNamePattern = /^[a-z][a-z0-9-]*$/;

export function generateMakefile(ir: StackIR): GeneratedFile[] {
	const services = [
		...ir.apps.map(({ name }) => name),
		...ir.databases.map(({ name }) => name),
	].sort((left, right) => left.localeCompare(right));
	const serviceTargets = services.flatMap((service) =>
		[
			`up-${service}`,
			`build-${service}`,
			`stop-${service}`,
			`restart-${service}`,
			`logs-${service}`,
			`ps-${service}`,
		].map((name) => ({
			name,
			service,
			action: name.slice(0, name.indexOf("-")),
		})),
	);
	const generatedTargetNames = new Set([
		...reservedTargets,
		...serviceTargets.map(({ name }) => name),
	]);
	const customTargets = Object.entries(ir.make.extraTargets).sort(
		([left], [right]) => left.localeCompare(right),
	);
	for (const [name, command] of customTargets) {
		if (!targetNamePattern.test(name)) {
			throw new Error(`Invalid custom Make target name: ${name}`);
		}
		if (generatedTargetNames.has(name)) {
			throw new Error(
				`Custom Make target collides with generated target: ${name}`,
			);
		}
		if (typeof command !== "string") {
			throw new Error(`Custom Make target command must be a string: ${name}`);
		}
		generatedTargetNames.add(name);
	}

	const targets = [
		...standardTargets,
		...serviceTargets.map(({ name }) => name),
		...customTargets.map(([name]) => name),
	];
	const lines = [
		".DEFAULT_GOAL := help",
		"COMPOSE ?= docker compose",
		"COMPOSE_FILES ?= -f compose.yaml -f compose.dev.yaml",
		"",
		`.PHONY: ${targets.join(" ")}`,
		"",
		"help:",
		`	@printf '%s\\n' 'Targets: ${targets.join(" ")}'`,
		"",
		"up:",
		"\t$(COMPOSE) $(COMPOSE_FILES) up -d",
		"",
		"down:",
		"\t$(COMPOSE) $(COMPOSE_FILES) down --remove-orphans",
		"",
		"build:",
		"\t$(COMPOSE) $(COMPOSE_FILES) build",
		"",
		"logs:",
		"\t$(COMPOSE) $(COMPOSE_FILES) logs --follow",
		"",
		"ps:",
		"\t$(COMPOSE) $(COMPOSE_FILES) ps",
		"",
		"reset:",
		"\t$(COMPOSE) $(COMPOSE_FILES) down --remove-orphans",
		"\t$(COMPOSE) $(COMPOSE_FILES) up -d",
		"",
	];

	for (const { name, service, action } of serviceTargets) {
		const composeAction = action === "up" ? "up -d" : action;
		lines.push(
			`${name}:`,
			`\t$(COMPOSE) $(COMPOSE_FILES) ${composeAction} ${service}`,
			"",
		);
	}
	for (const [name, command] of customTargets) {
		lines.push(`${name}:`);
		for (const line of command.replace(/\r\n?/g, "\n").split("\n")) {
			if (line.length > 0) lines.push(`\t${escapeMakeRecipe(line)}`);
		}
		lines.push("");
	}

	return [{ path: "Makefile", content: `${lines.join("\n")}\n` }];
}

function escapeMakeRecipe(command: string): string {
	return command.replaceAll("$", () => "$$");
}

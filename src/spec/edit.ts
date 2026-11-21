import { type Document, isMap, type YAMLMap } from "yaml";

export type EditOperation =
	| { type: "set_project"; value: string }
	| { type: "set_runtime"; value: string }
	| { type: "set_app_port"; name: string; value: number | null }
	| { type: "set_app_kind"; name: string; value: string }
	| { type: "set_app_runtime"; name: string; value: string | null }
	| {
			type: "set_app_package";
			name: string;
			package: string;
			version: string | null;
	  }
	| { type: "set_app_dependencies"; name: string; value: string[] }
	| { type: "add_app"; name: string; value: Record<string, unknown> }
	| { type: "delete_app"; name: string }
	| { type: "add_database"; name: string; value: Record<string, unknown> }
	| { type: "delete_database"; name: string };

export function applyEdit(document: Document, operation: EditOperation): void {
	const root = document.contents;
	if (!isMap(root)) throw new Error("Spec root must be a mapping.");

	switch (operation.type) {
		case "set_project":
			root.set("project", operation.value);
			return;
		case "set_runtime":
			root.set("runtime", operation.value);
			return;
		case "add_app":
			addEntry(document, root, "apps", operation.name, operation.value);
			return;
		case "delete_app":
			deleteEntry(root, "apps", operation.name);
			return;
		case "add_database":
			addEntry(document, root, "databases", operation.name, operation.value);
			return;
		case "delete_database":
			deleteEntry(root, "databases", operation.name);
			return;
		default:
			editApp(document, root, operation);
	}
}

function addEntry(
	document: Document,
	root: YAMLMap,
	sectionName: "apps" | "databases",
	name: string,
	value: Record<string, unknown>,
) {
	let section: unknown = root.get(sectionName, true);
	if (section === undefined) {
		section = document.createNode({});
		root.set(sectionName, section);
	}
	if (!isMap(section)) throw new Error(`${sectionName} must be a mapping.`);
	if (section.has(name))
		throw new Error(`${sectionName} entry "${name}" already exists.`);
	section.set(name, document.createNode(value));
}

function deleteEntry(
	root: YAMLMap,
	sectionName: "apps" | "databases",
	name: string,
) {
	const section = root.get(sectionName, true);
	if (!isMap(section) || !section.has(name))
		throw new Error(`${sectionName} entry "${name}" does not exist.`);
	section.delete(name);
	if (section.items.length === 0) root.delete(sectionName);
}

function editApp(
	document: Document,
	root: YAMLMap,
	operation: Exclude<
		EditOperation,
		{
			type:
				| "set_project"
				| "set_runtime"
				| "add_app"
				| "delete_app"
				| "add_database"
				| "delete_database";
		}
	>,
) {
	const apps = root.get("apps", true);
	if (!isMap(apps)) throw new Error("apps must be a mapping.");
	const app = apps.get(operation.name, true);
	if (!isMap(app)) throw new Error(`App "${operation.name}" does not exist.`);

	switch (operation.type) {
		case "set_app_port":
			setOrDelete(app, "port", operation.value);
			break;
		case "set_app_kind":
			app.set("kind", operation.value);
			break;
		case "set_app_runtime":
			setOrDelete(app, "runtime", operation.value);
			break;
		case "set_app_package": {
			let packages: unknown = app.get("packages", true);
			if (packages === undefined && operation.version !== null) {
				packages = document.createNode({});
				app.set("packages", packages);
			}
			if (packages !== undefined && !isMap(packages))
				throw new Error(`App "${operation.name}" packages must be a mapping.`);
			if (isMap(packages)) {
				setOrDelete(packages, operation.package, operation.version);
				if (packages.items.length === 0) app.delete("packages");
			}
			break;
		}
		case "set_app_dependencies":
			app.set("depends_on", operation.value);
			break;
	}
}

function setOrDelete(map: YAMLMap, key: string, value: unknown | null) {
	if (value === null) map.delete(key);
	else map.set(key, value);
}

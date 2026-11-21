import { CoreError, type CoreOperation, CoreSession } from "../core/session";

export const MAX_BRIDGE_LINE_BYTES = 1_048_576;

type BridgeRequest = {
	id: number;
	op: CoreOperation;
	args: Record<string, unknown>;
};

type BridgeResponse =
	| { id: number; ok: true; result: unknown }
	| {
			id: number | null;
			ok: false;
			error: {
				code: string;
				message: string;
				details?: Record<string, unknown>;
			};
	  };

export type BridgeOptions = {
	input?: AsyncIterable<Uint8Array>;
	write?: (line: string) => unknown;
	writeError?: (line: string) => unknown;
	session?: CoreSession;
};

const operations = new Set<CoreOperation>([
	"open",
	"edit",
	"validate",
	"preview",
	"save",
	"apply",
	"doctor",
]);

export async function runBridge(options: BridgeOptions = {}): Promise<void> {
	const input = options.input ?? process.stdin;
	const write = options.write ?? ((line) => process.stdout.write(line));
	const writeError =
		options.writeError ?? ((line) => process.stderr.write(line));
	const session = options.session ?? new CoreSession();
	let fragments: Buffer[] = [];
	let lineBytes = 0;
	let oversized = false;

	const finishLine = async () => {
		if (oversized) {
			respond({
				id: null,
				ok: false,
				error: {
					code: "LINE_TOO_LARGE",
					message: `Bridge request line exceeds ${MAX_BRIDGE_LINE_BYTES} bytes.`,
				},
			});
		} else {
			const bytes = Buffer.concat(fragments, lineBytes);
			await handleLine(bytes);
		}
		fragments = [];
		lineBytes = 0;
		oversized = false;
	};

	const respond = (response: BridgeResponse) => {
		write(`${JSON.stringify(response)}\n`);
	};

	const handleLine = async (bytes: Buffer) => {
		if (bytes.at(-1) === 0x0d) bytes = bytes.subarray(0, -1);
		let text: string;
		try {
			text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		} catch {
			respond(
				failure(null, "INVALID_ENCODING", "Request line must be valid UTF-8."),
			);
			return;
		}
		let parsed: unknown;
		try {
			parsed = JSON.parse(text);
		} catch {
			respond(failure(null, "INVALID_JSON", "Request line is not valid JSON."));
			return;
		}
		const id =
			isRecord(parsed) && Number.isSafeInteger(parsed.id)
				? (parsed.id as number)
				: null;
		if (!isRecord(parsed) || id === null || typeof parsed.op !== "string") {
			respond(
				failure(
					id,
					"INVALID_REQUEST",
					"Request requires an integer id and string op.",
				),
			);
			return;
		}
		if (!operations.has(parsed.op as CoreOperation)) {
			respond(
				failure(id, "UNKNOWN_OPERATION", `Unknown operation: ${parsed.op}`),
			);
			return;
		}
		const args = parsed.args === undefined ? {} : parsed.args;
		if (!isRecord(args)) {
			respond(failure(id, "INVALID_REQUEST", "args must be an object."));
			return;
		}
		const request: BridgeRequest = {
			id,
			op: parsed.op as CoreOperation,
			args,
		};
		try {
			respond({
				id: request.id,
				ok: true,
				result: await session.execute(request.op, request.args),
			});
		} catch (error) {
			if (error instanceof CoreError) {
				respond(failure(id, error.code, error.message, error.details));
			} else {
				writeError(
					`bridge operation ${request.op} failed: ${errorMessage(error)}\n`,
				);
				respond(failure(id, "OPERATION_FAILED", "Bridge operation failed."));
			}
		}
	};

	for await (const incoming of input) {
		const chunk = Buffer.from(incoming);
		let cursor = 0;
		while (cursor < chunk.length) {
			const newline = chunk.indexOf(0x0a, cursor);
			const end = newline < 0 ? chunk.length : newline;
			const part = chunk.subarray(cursor, end);
			if (!oversized) {
				lineBytes += part.length;
				if (lineBytes > MAX_BRIDGE_LINE_BYTES) {
					oversized = true;
					fragments = [];
					lineBytes = 0;
				} else if (part.length > 0) {
					fragments.push(part);
				}
			}
			if (newline < 0) break;
			await finishLine();
			cursor = newline + 1;
		}
	}
	if (oversized || lineBytes > 0) await finishLine();
}

function failure(
	id: number | null,
	code: string,
	message: string,
	details?: Record<string, unknown>,
): BridgeResponse {
	return {
		id,
		ok: false,
		error: { code, message, ...(details === undefined ? {} : { details }) },
	};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

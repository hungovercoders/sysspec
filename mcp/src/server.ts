import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import pkg from "../package.json" with { type: "json" };
import { ArgSpec, callTool, INSTRUCTIONS, TOOLS } from "./tools.js";
import { Pin, pinnedNote, SpecSource } from "./source/types.js";
import { Unreadable } from "./unreadable.js";
import { bytes, LIMITS } from "./limits.js";

type ToolResult = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
};

/** The result, and with it the files that could not be read as YAML and
 * were answered without: one malformed file is named, it does not take
 * the other services' answers down with it. */
// Answers are JSON on one line: a model reads it as well, and the
// indentation was a sixth of a large answer.
// Every answer is one object in one block: a list is under a key of it,
// with how many there are, so nothing about an answer is beside it.
function ok(result: object, unreadable: Unreadable[]): ToolResult {
  if (unreadable.length === 0) return sized(JSON.stringify(result));
  const note =
    "These files could not be read or used, so this answer is without them. " +
    "Fix them, or run `sysspec lint manifest`, which reports each.";
  return sized(JSON.stringify({ ...result, unreadable, unreadable_note: note }));
}

/** An answer, or that it is more than one answer may be. The tools page
 * and cut what they return, so this is the last guard and not the usual
 * one: nothing is sent that a caller did not bound. */
export function sized(text: string): ToolResult {
  const size = bytes(text);
  if (size <= LIMITS.answerBytes) return { content: [{ type: "text", text }] };
  return fail(
    new Error(
      `The answer is ${size} bytes, and the most one answer may be is ${LIMITS.answerBytes}. ` +
        "Ask for less: a smaller limit, names_only, one service, or one part of a contract by its pointer.",
    ),
  );
}

function fail(err: unknown): ToolResult {
  const text = err instanceof Error ? err.message : String(err);
  return { content: [{ type: "text", text }], isError: true };
}

async function run(source: SpecSource, fn: () => Promise<unknown>): Promise<ToolResult> {
  source.begin?.();
  // A fetch of one service's release says so on every answer: what it
  // does not hold reads otherwise as "there is none".
  let pin: Pin | null = null;
  try {
    pin = await source.pinned();
  } catch {
    // Said by the call itself.
  }
  try {
    source.unreadable.begin();
    const result = (await fn()) as object;
    // get_system says it in full, under `serving`.
    if (!pin || "serving" in result) return ok(result, source.unreadable.list());
    // The answer leads with it, so that it is read before a long one is.
    return ok({ pinned_view: pinnedNote(pin), ...result }, source.unreadable.list());
  } catch (err) {
    const failed = fail(err);
    if (pin) failed.content.push({ type: "text", text: JSON.stringify({ pinned_view: pinnedNote(pin) }) });
    return failed;
  } finally {
    source.end?.();
  }
}

// Every tool only reads a closed set of spec files: safe to call, safe to
// repeat, and never reaching outside the suite.
const READ_ONLY = { readOnlyHint: true, idempotentHint: true, openWorldHint: false } as const;

/** An argument as the client is told of it. Every argument is optional
 * to the schema: what is required is said in its description and held
 * by the tool table, which also reads the name an argument used to
 * have. */
function described(arg: ArgSpec): z.ZodTypeAny {
  const base =
    arg.type === "integer"
      ? z.union([z.number().int(), z.string()])
      : arg.type === "boolean"
        ? z.union([z.boolean(), z.string()])
        : arg.type === "json"
          ? z.unknown()
          : arg.choices
            ? // Told to the client as the values it may take; one that is
              // not is refused by the tool table, in its own words.
              z.union([z.enum(arg.choices as [string, ...string[]]), z.string()])
            : arg.number
              ? z.union([z.string(), z.number()])
              : z.string();
  const note =
    (arg.required ? "Required. " : "") +
    arg.description +
    (arg.fallback !== undefined ? ` Default ${arg.fallback}.` : "");
  return base.nullable().optional().describe(note);
}

/** Build the sysspec MCP server over a spec source. Tool names, shapes,
 * descriptions and error messages are the served contract — see
 * tools.ts for the tools, and core.ts and contracts.ts for the answers.
 */
export function createServer(source: SpecSource): McpServer {
  const server = new McpServer({ name: "sysspec", version: pkg.version }, { instructions: INSTRUCTIONS });
  for (const spec of TOOLS) {
    const shape: Record<string, z.ZodTypeAny> = {};
    for (const arg of spec.args) {
      shape[arg.name] = described(arg);
      // The name it had before: accepted, and said to be the old one.
      for (const old of arg.was ?? []) {
        shape[old] = described({ ...arg, required: false, fallback: undefined, description: `Deprecated: use ${arg.name}.` });
      }
    }
    server.registerTool(
      spec.name,
      {
        description: spec.description,
        // What the tool does not take reaches it, to be refused by name.
        inputSchema: z.object(shape).passthrough(),
        annotations: READ_ONLY,
      },
      async (args: Record<string, unknown>) => run(source, () => callTool(source, spec.name, args)),
    );
  }
  return server;
}

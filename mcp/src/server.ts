import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import pkg from "../package.json" with { type: "json" };
import { restOf } from "./core.js";
import { ArgSpec, callTool, INSTRUCTIONS, TOOLS } from "./tools.js";
import { Pin, pinnedNote, SpecSource } from "./source/types.js";
import { Unreadable } from "./unreadable.js";

type ToolResult = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
};

/** The result, and with it the files that could not be read as YAML and
 * were answered without: one malformed file is named, it does not take
 * the other services' answers down with it. */
// Answers are JSON on one line: a model reads it as well, and the
// indentation was a sixth of a large answer.
function ok(result: unknown, unreadable: Unreadable[]): ToolResult {
  // A list that was cut short says so in a block of its own, after it.
  const rest = restOf(result);
  const after = rest ? [{ type: "text" as const, text: JSON.stringify(rest) }] : [];
  if (unreadable.length === 0) return { content: [{ type: "text", text: JSON.stringify(result) }, ...after] };
  const note =
    "These files could not be read or used, so this answer is without them. " +
    "Fix them, or run `sysspec lint manifest`, which reports each.";
  if (result !== null && typeof result === "object" && !Array.isArray(result)) {
    return { content: [{ type: "text", text: JSON.stringify({ ...result, unreadable, unreadable_note: note }) }] };
  }
  return {
    content: [
      { type: "text", text: JSON.stringify(result) },
      ...after,
      { type: "text", text: JSON.stringify({ unreadable, unreadable_note: note }) },
    ],
  };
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
    const result = await fn();
    const plain = result !== null && typeof result === "object" && !Array.isArray(result);
    // get_system says it in full, under `serving`.
    if (!pin || (plain && "serving" in (result as object))) return ok(result, source.unreadable.list());
    // An object leads with it, so that it is read before a long answer
    // is; a list keeps its shape and is followed by it.
    if (plain) return ok({ pinned_view: pinnedNote(pin), ...(result as object) }, source.unreadable.list());
    const answer = ok(result, source.unreadable.list());
    answer.content.push({ type: "text", text: JSON.stringify({ pinned_view: pinnedNote(pin) }) });
    return answer;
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

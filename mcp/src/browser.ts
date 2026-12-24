/**
 * The tools with no server: the same functions the MCP server registers,
 * over a bundled spec tree, as one call(name, args). It has no Node
 * dependency, so a page can run it - the catalog's "Ask these specs"
 * explorer does, which is why what a reader sees there is exactly what
 * an agent is served.
 */
import { restOf } from "./core.js";
import { callTool, TOOL_NAMES, TOOLS } from "./tools.js";
import { BundledSpecSource, splitBundle, type BundlePart, type SpecsBundle } from "./source/bundle.js";

export { splitBundle };
export type { BundlePart, SpecsBundle };

type Args = Record<string, any>;

/** What a call came to: the tool's result, or the message it refused with
 * - the two shapes an MCP client is handed. */
export type ToolOutcome =
  | { ok: true; result: unknown; /** What a list cut short left out, and how to get it. */ rest?: Record<string, unknown> }
  | { ok: false; error: string };

export { TOOL_NAMES, TOOLS };
export type { ArgSpec, ToolSpec } from "./tools.js";

export type ToolName = string;

/** The tools over a bundle: whole, or its index with `loadPart` to read
 * a part when a call needs a file in it (see splitBundle). */
export function createTools(
  bundle: SpecsBundle,
  loadPart?: (part: number) => Promise<BundlePart>,
): {
  names: readonly ToolName[];
  call: (name: string, args?: Args) => Promise<ToolOutcome>;
} {
  const source = new BundledSpecSource(bundle, loadPart);
  return {
    names: TOOL_NAMES,
    async call(name, args = {}) {
      try {
        const result = await callTool(source, name, args);
        const rest = restOf(result);
        return rest ? { ok: true, result, rest } : { ok: true, result };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  };
}

// Types for spec-tools.mjs: sysspec-mcp's tools built for a page, copied
// here by that package's build. Do not edit either file by hand.
export interface SpecsBundle {
  services: { dir: string; manifestYaml: string; files: Record<string, string> }[];
  systemYaml?: string | null;
}
export type ToolOutcome = { ok: true; result: any } | { ok: false; error: string };
export const TOOL_NAMES: readonly string[];
export function createTools(bundle: SpecsBundle): {
  names: readonly string[];
  call: (name: string, args?: Record<string, unknown>) => Promise<ToolOutcome>;
};

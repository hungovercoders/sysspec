/** `sysspec mcp`: the MCP server, from the CLI.
 *
 * The server is sysspec-mcp's, shipped in this package (dist/mcp.mjs),
 * so the `.mcp.json` of a suite runs the sysspec its Taskfile pins: one
 * version to move, and the tools an agent is served are the ones
 * `sysspec tool` runs at a terminal. Everything after `mcp` is the
 * server's own; `--specs-dir` is read here, as on every other command. */

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Usage } from "./util.js";

export function runMcp(args: string[], specsDefault: string): Promise<number> {
  const server = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "mcp.mjs");
  const rest = [...args];
  let specsDir = specsDefault;
  const at = rest.findIndex((a) => a === "--specs-dir" || a.startsWith("--specs-dir="));
  if (at !== -1) {
    const inline = rest[at].includes("=");
    const value = inline ? rest[at].slice("--specs-dir=".length) : rest[at + 1];
    if (!value) throw new Usage("sysspec mcp: --specs-dir needs a value");
    specsDir = value;
    rest.splice(at, inline ? 1 : 2);
  }
  const help = rest.includes("--help") || rest.includes("-h");
  const child = spawn(process.execPath, [server, ...rest], {
    stdio: "inherit",
    env: { ...process.env, SPECS_DIR: specsDir, SYSSPEC_MCP_AS: "sysspec mcp" },
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (code) => {
      if (help) {
        console.log(
          "\n  --specs-dir      the suite to serve (default specs; env: SPECS_DIR)\n\n" +
            "The server is the one the sysspec-mcp package publishes, at the version\nthis sysspec was built with.",
        );
      }
      resolve(code ?? 1);
    });
  });
}

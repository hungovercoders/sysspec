/** `sysspec mcp`: the MCP server, from the CLI. What it serves is what
 * `sysspec tool` runs, over the same suite. */

import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, "..", "dist", "cli.mjs");
const suite = path.join(here, "fixtures", "every-key");

/** Start the server, send the requests, and give back the answers by id. */
function ask(args: string[], requests: object[], env: Record<string, string> = {}): Promise<Map<number, any>> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, "mcp", ...args], { cwd: suite, env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    const answers = new Map<number, any>();
    let buffer = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`no answer in time; stderr: ${stderr}`));
    }, 20_000);
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      let at: number;
      while ((at = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (!line) continue;
        const message = JSON.parse(line);
        if (typeof message.id === "number") answers.set(message.id, message);
        if (answers.size === requests.filter((r: any) => r.id !== undefined).length) {
          clearTimeout(timer);
          child.kill();
          resolve(answers);
        }
      }
    });
    child.on("error", reject);
    for (const request of requests) child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...request }) + "\n");
  });
}

const HELLO = [
  { id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "0" } } },
  { method: "notifications/initialized" },
];

test("it serves the tools sysspec tool lists, over the suite in the working directory", async () => {
  const answers = await ask([], [...HELLO, { id: 2, method: "tools/list" }, { id: 3, method: "tools/call", params: { name: "list_services", arguments: {} } }]);
  expect(answers.get(1).result.serverInfo.name).toBe("sysspec");
  const served = answers.get(2).result.tools.map((t: { name: string }) => t.name).sort();
  const listed = spawnSync(process.execPath, [cli, "tool"], { cwd: suite, encoding: "utf-8" }).stdout;
  const atTerminal = [...listed.matchAll(/^([a-z_]+) {2,}/gm)].map((m) => m[1]).sort();
  expect(served.length).toBeGreaterThan(10);
  expect(served).toEqual(atTerminal);
  const services = JSON.parse(answers.get(3).result.content[0].text);
  expect(services.services.map((s: { name: string }) => s.name).sort()).toEqual(["legacy-orders", "orders", "payments"]);
}, 30_000);

test("--specs-dir says which suite, as on every other command", async () => {
  const answers = await ask(
    ["--specs-dir", path.join(suite, "specs")],
    [...HELLO, { id: 2, method: "tools/call", params: { name: "get_system", arguments: {} } }],
    { SPECS_DIR: "nowhere" },
  );
  expect(JSON.parse(answers.get(2).result.content[0].text).title).toBe("Acme Commerce");
}, 30_000);

test("its help is the server's, under the name it was run as", () => {
  const res = spawnSync(process.execPath, [cli, "mcp", "--help"], { encoding: "utf-8" });
  expect(res.status).toBe(0);
  expect(res.stdout).toContain("usage: sysspec mcp [--transport stdio|http]");
  expect(res.stdout).toContain("--specs-dir");
  expect(res.stdout).not.toContain("usage: sysspec-mcp");
});

/** The mock checks run their tests several at once: against a stand-in
 * for Microcks that counts how many it is running. */

import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { contract, together } from "../src/mocks.js";
import { Exit } from "../src/util.js";

const dir = mkdtempSync(path.join(tmpdir(), "sysspec-together-"));
const names = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta"];
let server: Server;
let url: string;
let running = 0;
let most = 0;
/** serviceIds the stand-in fails. */
let failing: string[] = [];
let out: string[] = [];

beforeAll(async () => {
  for (const name of names) {
    mkdirSync(path.join(dir, "specs", name, "contracts"), { recursive: true });
    writeFileSync(
      path.join(dir, "specs", name, "service.yaml"),
      `name: ${name}\ntitle: ${name}\nversion: 1.0.0\nartifacts:\n  - { kind: openapi, path: contracts/openapi.v1.yaml, version: 1.0.0 }\n`,
    );
    writeFileSync(path.join(dir, "specs", name, "contracts", "openapi.v1.yaml"), `openapi: 3.0.3\ninfo: { title: ${name} API, version: 1.0.0 }\npaths: {}\n`);
  }
  const tests = new Map<string, string>();
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.method === "POST") {
        // A test takes a while to start: long enough for others to be asked for.
        running += 1;
        most = Math.max(most, running);
        setTimeout(() => {
          running -= 1;
          const id = String(tests.size + 1);
          tests.set(id, JSON.parse(body).serviceId);
          res.end(JSON.stringify({ id }));
        }, 40);
        return;
      }
      const serviceId = tests.get(req.url!.split("/").pop()!)!;
      const success = !failing.includes(serviceId);
      res.end(
        JSON.stringify({
          inProgress: false,
          success,
          testCaseResults: [{ success, operationName: `GET /${serviceId}`, testStepResults: [{ success, requestName: "one" }] }],
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  running = most = 0;
  failing = [];
  out = [];
  vi.spyOn(console, "log").mockImplementation((...parts) => void out.push(parts.join(" ")));
});
afterEach(() => vi.restoreAllMocks());

test("contract tests run several at once, and each one's lines stay together", async () => {
  expect(await contract(null, path.join(dir, "specs"), url, "http://impl", null)).toBe(0);
  expect(most).toBeGreaterThan(1);
  expect(most).toBeLessThanOrEqual(4);
  // Six blocks, each a whole test: its start, its steps, its verdict.
  // Then the gate's own last line.
  expect(out).toHaveLength(7);
  expect(out.pop()).toBe("sysspec contract test: ok - 6 contract test(s): every exchange conforms to its contract");
  for (const block of out) {
    const [, name] = /^contract test: (\w+): /.exec(block)!;
    // The service is named where each test starts and where it ends.
    expect(block.split("\n")).toEqual([
      `contract test: ${name}: ${name} API:1.0.0 [OPEN_API_SCHEMA] -> http://impl`,
      `  PASS  GET /${name} API:1.0.0`,
      "        ok   one",
      `contract ok: ${name}: ${name} API:1.0.0 - 1 exchanges validated`,
    ]);
  }
  expect(out.map((b) => /^contract test: (\w+)/.exec(b)![1]).sort()).toEqual([...names].sort());
});

test("a contract that fails does not stop the others, and every failure is named", async () => {
  const errs: string[] = [];
  vi.spyOn(console, "error").mockImplementation((...parts) => void errs.push(parts.join(" ")));
  failing = ["beta API:1.0.0", "zeta API:1.0.0"];
  expect(await contract(null, path.join(dir, "specs"), url, "http://impl", null)).toBe(1);
  // Each finding is the contract's file, the service, and what failed.
  expect(errs.join("\n")).toMatch(
    /specs\/beta\/contracts\/openapi\.v1\.yaml: beta: beta API:1\.0\.0 does not conform to its spec[^\n]*\[does-not-conform\]\n[^\n]*specs\/zeta\/contracts\/openapi\.v1\.yaml: zeta: zeta API:1\.0\.0 does not conform to its spec/,
  );
  expect(errs.at(-1)!.trim()).toBe("sysspec contract test: REFUSED - 2 findings");
  expect(out.filter((b) => b.includes("contract ok:"))).toHaveLength(4);

  errs.length = 0;
  failing = ["gamma API:1.0.0"];
  expect(await contract(null, path.join(dir, "specs"), url, "http://impl", null)).toBe(1);
  expect(errs.join("\n")).toMatch(/gamma: gamma API:1\.0\.0 does not conform to its spec/);
  expect(errs.at(-1)!.trim()).toBe("sysspec contract test: REFUSED - 1 finding");
});

test("what is not a finding stops the run, and console.log is given back", async () => {
  const log = console.log;
  await expect(
    together([
      async () => {
        throw new Error("the stack is gone");
      },
      async () => {
        throw new Exit("a finding");
      },
    ]),
  ).rejects.toThrow("the stack is gone");
  expect(console.log).toBe(log);
  await together([]);
});

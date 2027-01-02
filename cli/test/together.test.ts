/** verify over the services of a system running together: two real HTTP
 * services, one that publishes and one that listens, in this process,
 * and a suite in its own. */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { WebSocketServer } from "ws";
import { main } from "../src/cli.js";
import { pin } from "../src/contracts.js";
import { addressesByName } from "../src/together.js";

let tmp: string;
let lock: string;
let dir: string;
let logs: string[];
let errs: string[];
let servers: Server[];
let sockets: WebSocketServer;

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf-8" });

const message = (action: string, required: string) =>
  `asyncapi: 3.0.0\ninfo: { title: x, version: 1.0.0 }\nchannels:\n  moved:\n    address: holds.moved.v1\n    messages:\n      moved_v1: { $ref: '#/components/messages/moved_v1' }\n` +
  `operations:\n  ${action}_moved_v1:\n    action: ${action}\n    channel: { $ref: '#/channels/moved' }\n    messages:\n      - $ref: '#/channels/moved/messages/moved_v1'\n` +
  `components:\n  messages:\n    moved_v1:\n      payload: { type: object, required: [${required}], properties: { dog: { type: string }, until: { type: string } } }\n`;
const openapi = (id: string, method: string, field: string) =>
  `openapi: 3.0.3\ninfo: { title: x, version: 1.0.0 }\npaths:\n  /v1/${id}:\n    ${method}:\n      operationId: ${id}\n      responses:\n        "200":\n          description: ok\n          content: { application/json: { schema: { type: object, required: [${field}], properties: { ${field}: { type: string } } } } }\n`;
const manifest = (name: string, extra: string) =>
  `name: ${name}\nversion: 1.0.0\nartifacts:\n  - { kind: openapi, path: contracts/openapi.v1.yaml, version: 1.0.0 }\n  - { kind: asyncapi, path: contracts/asyncapi.v1.yaml, version: 1.0.0 }\n${extra}`;

/** What Holds publishes when it is asked to, and whether Visits hears it. */
let event: unknown;
let listening: boolean;

beforeEach(async () => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-together-"));
  const repo = path.join(tmp, "specs-repo");
  const put = (rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    writeFileSync(path.join(repo, rel), text);
  };
  put("specs/holds/service.yaml", manifest("holds", "produces: [holds.moved.v1]\n"));
  put("specs/holds/contracts/openapi.v1.yaml", openapi("end_day", "post", "ended"));
  put("specs/holds/contracts/asyncapi.v1.yaml", message("send", "dog, until"));
  put("specs/visits/service.yaml", manifest("visits", "consumes: [holds.moved.v1]\n"));
  put("specs/visits/contracts/openapi.v1.yaml", openapi("get_visit", "get", "visit_by"));
  put("specs/visits/contracts/asyncapi.v1.yaml", message("receive", "until"));
  git(tmp, "init", "-q", "-b", "main", repo);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "both");
  git(repo, "tag", "holds/v1.0.0");
  git(repo, "tag", "visits/v1.0.0");
  mkdirSync(path.join(tmp, "system"));
  lock = path.join(tmp, "system", "contracts.lock");
  dir = path.join(tmp, "system", ".contracts");
  logs = [];
  errs = [];
  vi.spyOn(console, "log").mockImplementation((m) => logs.push(String(m)));
  vi.spyOn(console, "error").mockImplementation((m) => errs.push(String(m)));
  expect(await main(["pin", "--all", "--repo", repo, "--lock", lock, "--no-mcp"])).toBe(0);
  expect(await main(["fetch", "--lock", lock, "--dir", dir])).toBe(0);

  event = { dog: "Biscuit", until: "2027-01-15" };
  listening = true;
  let visitBy = "none";
  const json = (handle: () => unknown) =>
    createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(handle()));
    });
  const holds = json(() => {
    for (const client of sockets.clients) client.send(JSON.stringify(event));
    if (listening) visitBy = (event as { until: string }).until;
    return { ended: "yes" };
  });
  const visits = json(() => ({ visit_by: visitBy }));
  servers = [holds, visits];
  for (const s of servers) await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  sockets = new WebSocketServer({ server: holds });
});

afterEach(async () => {
  for (const c of sockets.clients) c.terminate();
  sockets.close();
  for (const s of servers) await new Promise((ok) => (s.closeAllConnections(), s.close(ok)));
  execFileSync("chmod", ["-R", "u+w", tmp]);
  rmSync(tmp, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const at = (i: number, scheme = "http") => `${scheme}://127.0.0.1:${(servers[i].address() as AddressInfo).port}`;
const END = `await fetch(process.env.SYSSPEC_REST_URL_HOLDS + "/v1/end_day", { method: "POST" });`;
const ASK = `const v = await (await fetch(process.env.SYSSPEC_REST_URL_VISITS + "/v1/get_visit")).json();`;
const verify = (script: string, ...flags: string[]) =>
  main([
    "verify", "--base-url", `holds=${at(0)},visits=${at(1)}`, "--lock", lock, "--dir", dir, "--null-port", "9196",
    "--record", path.join(tmp, "system/.sysspec/run-record.json"), "--results", path.join(tmp, "none.json"), ...flags,
    "--", process.execPath, "--input-type=module", "-e",
    `if (process.env.BASE_URL || process.env.SYSSPEC_REST_URL) process.exit(3); ${script}`,
  ]);
const hearing = () => ["--events-url", `holds=${at(0, "ws")}/events`];

test("the services together pass where the suite does, each was reached and the channel between them carried the event", async () => {
  expect(await verify(`${END}${ASK} process.exit(v.visit_by === "2027-01-15" ? 0 : 1);`, ...hearing())).toBe(0);
  expect(logs).toContain("  holds -> visits on holds.moved.v1: 1 event(s)");
  expect(logs.at(-1)).toBe("sysspec verify: ok - the running services work together as holds/v1.0.0, visits/v1.0.0");
  const record = JSON.parse(readFileSync(path.join(tmp, "system/.sysspec/together/holds.json"), "utf-8"));
  expect(record).toMatchObject({ service: "holds", responses: { end_day: { "200": 1 } }, published: { send_moved_v1: 1 } });
});

test("a consumer that never hears the event fails the suite, and nothing else", async () => {
  listening = false;
  expect(await verify(`${END}${ASK} process.exit(v.visit_by === "2027-01-15" ? 0 : 1);`, ...hearing())).toBe(1);
  expect(logs).toContain("  FAIL    the suite against the running services");
  expect(logs).toContain("  pass    together - every exchange valid, every service reached, every channel between them carrying events");
});

test("a run that shows nothing of the system is refused: a service not reached, a channel that carried nothing, a suite that checks nothing", async () => {
  expect(await verify("process.exit(0)")).toBe(1);
  const out = logs.join("\n");
  expect(out).toContain("holds was never asked anything");
  expect(out).toContain("visits was never asked anything");
  expect(out).toContain("holds.moved.v1 carried nothing from holds to visits (send_moved_v1)");
  expect(errs.join("\n")).toContain("the suite passed against a service that answers 200 {}");
  expect(errs.at(-1)).toMatch(/REFUSED - 2 of 3 checks failed against holds\/v1\.0\.0, visits\/v1\.0\.0, together/);
});

test("an event is held to its producer's contract and to what its consumer reads, reported by the suite too", async () => {
  event = { dog: "Biscuit" };
  const script = `${END}${ASK}
    const r = await fetch(process.env.SYSSPEC_EVIDENCE_URL_HOLDS + "/published", { method: "POST", body: JSON.stringify({ operation: "send_moved_v1", payload: { dog: "Biscuit" } }) });
    process.exit(r.status === 204 ? 0 : 1);`;
  expect(await verify(script)).toBe(1);
  const out = logs.join("\n");
  expect(out).toContain("holds send_moved_v1: payload does not match its message schema: data must have required property 'until'");
  expect(out).toContain("holds send_moved_v1: payload is not one visits can read (receive_moved_v1)");
  expect(out).toContain("  pass    the suite against the running services");
});

test("the services are named, every one the lock pins and no other, and one service's flags are refused", async () => {
  const run = (...flags: string[]) => main(["verify", "--lock", lock, "--dir", dir, ...flags, "--", "true"]);
  await expect(run("--base-url", "holds=http://x")).rejects.toThrow(/names no address for visits/);
  await expect(run("--base-url", "holds=http://x,visits=http://y,walks=http://z")).rejects.toThrow(/names walks, which .* does not pin \(holds, visits\)/);
  await expect(run("--base-url", "holds=http://x,visits=http://y", "--events-url", "ws://x")).rejects.toThrow(/--events-url says whose it is/);
  await expect(run("--base-url", "holds=http://x,visits=http://y", "--proxy-port", "1")).rejects.toThrow(/--proxy-port is not for services verified together/);
  await expect(run("--base-url", "http://x")).rejects.toThrow(/the services running together are named: --base-url <service>=<url>/);
  pin("holds", path.join(tmp, "specs-repo"), path.join(tmp, "one.lock"));
  await expect(main(["verify", "--lock", path.join(tmp, "one.lock"), "--base-url", "holds=http://x", "--", "true"])).rejects.toThrow(/pins one \(holds\/v1\.0\.0\)/);
  expect(addressesByName("base-url", "http://localhost:3000/a?b=c")).toBeNull();
  expect(() => addressesByName("base-url", "holds=http://x,http://y")).toThrow(/is not <service>=<url>/);
});

/** The recording proxy against a small implementation served in-process:
 * what it forwards, what it holds to the contract, and what the evidence
 * gate then asks of the run record. */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, Server } from "node:http";
import { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  checkEvidence,
  Contract,
  documented,
  evidenceProblems,
  matchOperation,
  Proxy,
  readContract,
  readRecord,
  startProxy,
} from "../src/proxy.js";

const OPENAPI = `openapi: 3.0.3
info: { title: Orders API, version: 1.0.0 }
paths:
  /v1/orders:
    post:
      operationId: place_order_v1
      requestBody:
        content:
          application/json:
            schema: { type: object }
      responses:
        "201":
          description: placed
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Order' }
        "400": { description: invalid }
        "500": { description: broken }
  /v1/orders/{order_id}:
    get:
      operationId: get_order_v1
      parameters:
        - { name: order_id, in: path, required: true, schema: { type: string } }
      responses:
        "200":
          description: the order
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Order' }
        "404": { description: unknown }
  /v1/orders/latest:
    get:
      operationId: latest_order_v1
      responses:
        "200": { description: the newest order }
        "400": { description: never, it takes no input }
components:
  schemas:
    Order:
      type: object
      required: [order_id, note]
      properties:
        order_id: { type: string }
        note: { type: string, nullable: true }
`;
const ASYNCAPI = `asyncapi: 3.0.0
info: { title: Orders, version: 1.0.0 }
channels:
  order_placed:
    address: orders.placed.v1
    messages:
      order_placed_v1: { $ref: '#/components/messages/order_placed_v1' }
  payment_settled:
    address: payments.settled.v1
    messages:
      payment_settled_v1: { $ref: '#/components/messages/payment_settled_v1' }
operations:
  publish_order_placed_v1:
    action: send
    channel: { $ref: '#/channels/order_placed' }
    messages: [{ $ref: '#/channels/order_placed/messages/order_placed_v1' }]
  receive_payment_settled_v1:
    action: receive
    channel: { $ref: '#/channels/payment_settled' }
    messages: [{ $ref: '#/channels/payment_settled/messages/payment_settled_v1' }]
components:
  messages:
    order_placed_v1:
      payload:
        type: object
        required: [order_id]
        properties: { order_id: { type: string } }
    payment_settled_v1:
      payload:
        type: object
        required: [payment_id]
        properties: { payment_id: { type: string } }
`;

let tmp: string;
let impl: Server;
let proxy: Proxy;
let contract: Contract;
let recordFile: string;
let logs: string[];
/** What the implementation answers POST /v1/orders with. */
let placed: { status: number; body: unknown };

beforeEach(async () => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-proxy-"));
  const dir = path.join(tmp, "specs", "orders");
  mkdirSync(path.join(dir, "contracts"), { recursive: true });
  writeFileSync(
    path.join(dir, "service.yaml"),
    "name: orders\nartifacts:\n  - { kind: openapi, path: contracts/openapi.v1.yaml }\n  - { kind: asyncapi, path: contracts/asyncapi.v1.yaml }\n",
  );
  writeFileSync(path.join(dir, "contracts/openapi.v1.yaml"), OPENAPI);
  writeFileSync(path.join(dir, "contracts/asyncapi.v1.yaml"), ASYNCAPI);
  contract = readContract(dir);
  recordFile = path.join(tmp, ".sysspec", "run-record.json");
  placed = { status: 201, body: { order_id: "o-1", note: null } };

  impl = createServer((req, res) => {
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    req.resume();
    req.on("end", () => {
      if (req.method === "POST" && req.url === "/v1/orders") return json(placed.status, placed.body);
      if (req.url === "/v1/orders/latest") return json(200, { anything: true });
      if (req.url === "/v1/orders/o-1?full=1") return json(200, { order_id: "o-1", note: "hi" });
      if (req.url?.startsWith("/v1/orders/")) return json(404, { error: "unknown" });
      json(418, {});
    });
  });
  await new Promise<void>((r) => impl.listen(0, "127.0.0.1", () => r()));
  const target = `http://127.0.0.1:${(impl.address() as AddressInfo).port}`;
  proxy = await startProxy({ target, port: 0, contract, recordFile });
  logs = [];
  // A refusal goes to stderr, as every gate's does: one list for what was said.
  vi.spyOn(console, "log").mockImplementation((m) => logs.push(String(m)));
  vi.spyOn(console, "error").mockImplementation((m) => logs.push(String(m)));
});

afterEach(async () => {
  await proxy.close();
  await new Promise<void>((r) => impl.close(() => r()));
  rmSync(tmp, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const call = (method: string, route: string, body?: unknown) =>
  fetch(`${proxy.url}${route}`, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const report = (what: "published" | "delivered", operation: string, payload: unknown) =>
  call("POST", `/__sysspec/${what}`, { operation, payload });

test("the contract is read as operations: a literal path wins over a template, a status falls under its class", () => {
  expect(matchOperation(contract, "get", "/v1/orders/latest")?.id).toBe("latest_order_v1");
  expect(matchOperation(contract, "GET", "/v1/orders/o-9")?.id).toBe("get_order_v1");
  expect(matchOperation(contract, "DELETE", "/v1/orders/o-9")).toBeNull();
  const place = matchOperation(contract, "POST", "/v1/orders")!;
  expect(documented(place, 201)).toBe("201");
  expect(documented(place, 404)).toBeNull();
});

test("the proxy forwards what the implementation answers and records each response per operation", async () => {
  const res = await call("POST", "/v1/orders", { lines: [] });
  expect(res.status).toBe(201);
  expect(await res.json()).toEqual({ order_id: "o-1", note: null });
  expect((await call("GET", "/v1/orders/o-1?full=1")).status).toBe(200);
  expect((await call("GET", "/v1/orders/nope")).status).toBe(404);
  await call("GET", "/v1/orders/nope");
  await call("GET", "/elsewhere");

  const record = readRecord(recordFile);
  expect(record.responses).toEqual({
    place_order_v1: { "201": 1 },
    get_order_v1: { "200": 1, "404": 2 },
  });
  expect(record.violations).toEqual([]);
  expect(record.unmatched).toEqual({ "GET /elsewhere": 1 });
  expect(await (await call("GET", "/__sysspec/record")).json()).toEqual(record);
});

test("a body that breaks its schema and a status the contract does not document are violations, once each", async () => {
  placed = { status: 201, body: { order_id: 7 } };
  await call("POST", "/v1/orders", {});
  await call("POST", "/v1/orders", {});
  placed = { status: 409, body: {} };
  await call("POST", "/v1/orders", {});
  const { violations } = readRecord(recordFile);
  expect(violations).toHaveLength(2);
  expect(violations[0]).toMatchObject({ operation: "place_order_v1", where: "POST /v1/orders -> 201" });
  expect(violations[0].problem).toMatch(/201 body does not match its schema/);
  expect(violations[1].problem).toMatch(/status 409 is not a response openapi\.v1\.yaml documents \(201, 400, 500\)/);
});

test("events and deliveries are reported, held to their schema, and refused for an operation that is not one", async () => {
  expect((await report("published", "publish_order_placed_v1", { order_id: "o-1" })).status).toBe(204);
  expect((await report("delivered", "receive_payment_settled_v1", { wrong: true })).status).toBe(204);
  const refused = await report("published", "receive_payment_settled_v1", {});
  expect(refused.status).toBe(404);
  expect((await refused.json()).error).toMatch(/is not a send operation of orders \(publish_order_placed_v1\)/);
  const record = readRecord(recordFile);
  expect(record.published).toEqual({ publish_order_placed_v1: 1 });
  expect(record.delivered).toEqual({ receive_payment_settled_v1: 1 });
  expect(record.violations.map((v) => v.operation)).toEqual(["receive_payment_settled_v1"]);
});

test("the evidence gate is red until every documented response, event and message was reached", async () => {
  await call("POST", "/v1/orders", {});
  expect(checkEvidence(contract, recordFile)).toBe(1);
  const said = logs.join("\n");
  // Not asked for: the 500, and the 400 of an operation that takes no input.
  expect(said).toContain(
    "no scenario was answered with: place_order_v1 400, latest_order_v1 200, get_order_v1 200, get_order_v1 404 -",
  );
  expect(said).toContain("the run never saw: publish_order_placed_v1");
  expect(said).toContain("no scenario delivered: receive_payment_settled_v1");

  placed = { status: 400, body: {} };
  await call("POST", "/v1/orders", {});
  await call("GET", "/v1/orders/o-1?full=1");
  await call("GET", "/v1/orders/nope");
  await call("GET", "/v1/orders/latest");
  await report("published", "publish_order_placed_v1", { order_id: "o-1" });
  await report("delivered", "receive_payment_settled_v1", { payment_id: "p-1" });
  expect(evidenceProblems(contract, readRecord(recordFile))).toEqual([]);
  expect(checkEvidence(contract, recordFile)).toBe(0);
  expect(logs.at(-1)).toMatch(/^sysspec evidence check: ok - orders: 3 operation\(s\) returned 5 documented response\(s\), 1 event\(s\) seen, 1 message\(s\) delivered/);
});

test("a record of another service, another version or no record at all is not evidence", () => {
  const other = path.join(tmp, "other.json");
  writeFileSync(other, JSON.stringify({ version: 1, service: "payments" }));
  expect(checkEvidence(contract, other)).toBe(1);
  writeFileSync(other, JSON.stringify({ version: 9 }));
  expect(() => readRecord(other)).toThrow(/run record version 9; this sysspec reads version 1/);
  expect(() => readRecord(path.join(tmp, "missing.json"))).toThrow(/is not a run record/);
  expect(JSON.parse(readFileSync(recordFile, "utf-8")).version).toBe(1);
});

test("sysspec proxy serves until interrupted and sysspec evidence check reads what it recorded", async () => {
  const { spawn, spawnSync } = await import("node:child_process");
  // The built CLI, as the golden catalog-data test runs it.
  const cli = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "dist", "cli.mjs");
  const node = [process.execPath];
  const serviceDir = path.join(tmp, "specs", "orders");
  const record = path.join(tmp, "cli-record.json");
  const target = `http://127.0.0.1:${(impl.address() as AddressInfo).port}`;
  const child = spawn(
    node[0],
    [...node.slice(1), cli, "proxy", "--target", target, "--port", "0", "--service-dir", serviceDir, "--record", record],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const url = await new Promise<string>((resolve, reject) => {
    child.stdout.on("data", (d) => {
      const m = /recording proxy on (http:\/\/\S+)/.exec(String(d));
      if (m) resolve(m[1]);
    });
    child.on("exit", () => reject(new Error("the proxy exited before it served")));
  });
  expect((await fetch(`${url}/v1/orders/nope`)).status).toBe(404);
  child.kill("SIGINT");
  await new Promise((r) => child.on("exit", r));
  expect(readRecord(record).responses).toEqual({ get_order_v1: { "404": 1 } });
  const check = spawnSync(
    node[0],
    [...node.slice(1), cli, "evidence", "check", "--service-dir", serviceDir, "--record", record],
    { encoding: "utf-8" },
  );
  expect(check.status).toBe(1);
  // A refusal is said as every gate says one: the findings, then the verdict.
  expect(check.stderr).toContain("no scenario was answered with");
  expect(check.stderr).toContain("[response-not-returned]");
  expect(check.stderr.trimEnd().split("\n").at(-1)).toMatch(/^sysspec evidence check: REFUSED - \d+ findings?$/);

  const json = spawnSync(
    node[0],
    [...node.slice(1), cli, "evidence", "check", "--service-dir", serviceDir, "--record", record, "--format", "json"],
    { encoding: "utf-8" },
  );
  expect(json.status).toBe(1);
  const gate = JSON.parse(json.stdout).gates[0];
  expect(gate).toMatchObject({ gate: "evidence check", verdict: "refused", link: "https://sysspec.dev/gates/evidence-check/" });
  expect(gate.findings.map((f: { rule: string }) => f.rule)).toContain("response-not-returned");
  expect(gate.findings.every((f: { service: string }) => f.service === "orders")).toBe(true);
}, 30_000);

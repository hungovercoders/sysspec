/** `sysspec list`, `impact`, `trace` and `tool`: the MCP tools' answers
 * at a terminal, from the tools' own code. */

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, "..", "dist", "cli.mjs");
const fixtures = path.join(here, "fixtures");

let tmp: string;
let suite: string;

function sysspec(args: string[], cwd = fixtures) {
  const res = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf-8", env: { ...process.env, SPECS_DIR: "" } });
  return { code: res.status, out: res.stdout, err: res.stderr, lines: res.stdout.trimEnd().split("\n") };
}
const tree = (...args: string[]) => sysspec([...args, "--specs-dir", "tree-specs"]);

beforeAll(() => {
  // A suite with a team, a domain and a client, as the commands write it.
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-ask-"));
  suite = path.join(tmp, "repo");
  const init = sysspec(["init", suite, "--org", "com.acme", "--domain", "Commerce", "--service", "orders", "--thing", "order"]);
  expect(init.code, init.err).toBe(0);
  const client = sysspec(
    ["add", "client", "storefront", "--type", "ui", "--summary", "The shop.", "--calls", "orders:create_order_v1", "--consumes", "orders.created.v1"],
    suite,
  );
  expect(client.code, client.err).toBe(0);
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("sysspec list", () => {
  test("services, unless another kind is named: a table, then how many", () => {
    const res = tree("list");
    expect(res.code).toBe(0);
    expect(res.lines).toEqual([
      "SERVICE   DOMAIN    OWNER          VERSION  STATUS     ARTIFACTS",
      "orders    Commerce  team-commerce  3.3.0    published  4",
      "payments  Commerce  team-payments  3.0.1    published  4",
      "",
      "2 services",
    ]);
    expect(tree("list", "services").out).toBe(res.out);
  });

  test("channels and operations, with the tool's own filters", () => {
    expect(tree("list", "channels").lines).toEqual([
      "CHANNEL              PRODUCED BY  CONSUMED BY",
      "orders.cancelled.v2  orders       -",
      "orders.placed.v2     orders       payments",
      "payments.settled.v2  payments     orders",
      "",
      "3 channels",
    ]);
    expect(tree("list", "operations", "--service", "orders", "--kind", "http").lines).toEqual([
      "SERVICE  KIND  OPERATION       WHERE",
      "orders   http  place_order_v3  POST /v3/orders",
      "orders   http  get_order_v3    GET /v3/orders/{order_id}",
      "",
      "2 operations",
    ]);
    expect(tree("list", "services", "--status", "draft").lines).toEqual(["0 services"]);
  });

  test("teams, domains, clients and concepts of a suite that declares them", () => {
    const list = (kind: string) => sysspec(["list", kind], suite).lines;
    expect(list("teams")).toEqual(["TEAM         CONTACT                        SERVICES", "team-orders  email:team-orders@example.com  orders", "", "1 team"]);
    expect(list("domains")).toEqual(["DOMAIN    OWNER        SERVICES", "commerce  team-orders  orders", "", "1 domain"]);
    expect(list("clients")).toEqual(["CLIENT      TYPE  DOMAIN    OWNER        USES", "storefront  ui    commerce  team-orders  orders", "", "1 client"]);
    expect(list("concepts")).toEqual(["0 concepts"]);
    // A suite with no teams file has no teams, and that is not an error.
    expect(tree("list", "teams")).toMatchObject({ code: 0, lines: ["0 teams"] });
  });

  test("json is every one of them in one document, whatever a page holds", () => {
    const doc = JSON.parse(tree("list", "operations", "--format", "json").out);
    expect(doc.total).toBe(doc.operations.length);
    expect(doc.operations.length).toBeGreaterThan(4);
    expect(doc.operations[0]).toMatchObject({ service: "orders", operation_id: expect.any(String) });
  });

  test("a kind there is not, a filter the kind does not take and a name the suite does not have are exit 2", () => {
    expect(tree("list", "widgets")).toMatchObject({ code: 2, err: expect.stringContaining("lists services, clients, domains, teams, channels, operations, concepts; got 'widgets'") });
    expect(tree("list", "teams", "--kind", "http")).toMatchObject({ code: 2, err: expect.stringContaining("unknown flag --kind") });
    expect(tree("list", "channels", "--service", "ordrs")).toMatchObject({ code: 2, err: expect.stringContaining("orders") });
    expect(sysspec(["list", "--specs-dir", "nowhere"])).toMatchObject({ code: 2, err: expect.stringContaining("no service manifests found under nowhere/") });
  });
});

describe("sysspec trace and impact", () => {
  test("trace says who produces a channel, who listens and what it is called", () => {
    const res = tree("trace", "orders.placed.v2");
    expect(res.code).toBe(0);
    expect(res.lines.slice(0, 4)).toEqual([
      "orders.placed.v2",
      "  produced by: orders",
      "  consumed by: payments",
      expect.stringMatching(/^  in orders: message order_placed_v2, operation publish_order_placed_v2 \(send\), type \S+\.orders\.placed\.v2$/),
    ]);
    const doc = JSON.parse(tree("trace", "orders.placed.v2", "--format", "json").out);
    expect(doc).toMatchObject({ address: "orders.placed.v2", produced_by: ["orders"], consumed_by: ["payments"] });
  });

  test("trace names who to talk to where the suite has teams", () => {
    const res = sysspec(["trace", "orders.created.v1"], suite);
    expect(res.out).toContain("  consumed by: storefront");
    expect(res.out).toContain("  talk to:\n    orders: team-orders (email:team-orders@example.com)");
  });

  test("an address the suite does not have is the tool's own error, which names the ones it has", () => {
    const res = tree("trace", "orders.plced.v2");
    expect(res.code).toBe(2);
    expect(res.err).toContain("sysspec trace: No channel 'orders.plced.v2'");
    expect(res.err).toContain("orders.placed.v2");
    expect(tree("trace")).toMatchObject({ code: 2, err: expect.stringContaining("the channel's address is required") });
  });

  test("impact is the tool's answer: as YAML to read, as JSON for a script", () => {
    const text = tree("impact", "--service", "orders", "--message", "order_placed_v2");
    expect(text.code).toBe(0);
    expect(text.out).toContain("service: orders\nmessage: order_placed_v2\n");
    expect(text.out).toContain("consumers:\n  - payments\n");
    const doc = JSON.parse(tree("impact", "--service", "orders", "--operation-id", "place_order_v3", "--format", "json").out);
    expect(doc).toMatchObject({ service: "orders", operation_id: "place_order_v3" });
    expect(tree("impact", "--service", "orders")).toMatchObject({ code: 2, err: expect.stringContaining("Pass exactly one of") });
    expect(tree("impact", "orders")).toMatchObject({ code: 2, err: expect.stringContaining("what is asked about is a flag") });
  });
});

describe("sysspec tool", () => {
  test("with no name, the tools the MCP server has, a line each", () => {
    const res = sysspec(["tool"]);
    expect(res.code).toBe(0);
    const tools = res.lines.slice(0, -2).map((line) => line.split(/\s+/)[0]);
    expect(tools).toContain("get_system");
    expect(tools).toContain("validate_payload");
    expect(tools.length).toBeGreaterThanOrEqual(22);
    for (const line of res.lines.slice(0, -2)) expect(line).toMatch(/^[a-z_]+ +\S.*\.$/);
  });

  test("a tool's help is its arguments, as flags", () => {
    const res = sysspec(["tool", "get_operation", "--help"]);
    expect(res.code).toBe(0);
    expect(res.out).toContain("usage: sysspec tool get_operation");
    expect(res.out).toMatch(/--service +\(required\) /);
    expect(res.out).toContain("--operation-id");
    expect(sysspec(["tool", "--help"]).out).toContain("Any tool of the MCP server");
  });

  test("any tool, by its own arguments, with the answer an agent is handed", () => {
    const doc = JSON.parse(tree("tool", "get_service", "--service", "orders").out);
    expect(doc).toMatchObject({ name: "orders", version: "3.3.0" });

    // A JSON argument: written out, or read from a file.
    const payload = path.join(tmp, "event.json");
    writeFileSync(payload, JSON.stringify({ order_id: "not-an-event" }));
    const fromFile = JSON.parse(tree("tool", "validate_payload", "--service", "orders", "--message", "order_placed_v2", "--payload", `@${payload}`).out);
    expect(fromFile).toMatchObject({ service: "orders", message: "order_placed_v2", valid: false });
    const inline = JSON.parse(tree("tool", "validate_payload", "--service", "orders", "--message", "order_placed_v2", "--payload", '{"order_id":"not-an-event"}').out);
    expect(inline.errors).toEqual(fromFile.errors);
  });

  test("a tool there is not, a flag it does not take and JSON that is not are exit 2", () => {
    expect(tree("tool", "get_everything")).toMatchObject({ code: 2, err: expect.stringContaining("there is no tool 'get_everything'") });
    expect(tree("tool", "get_service", "--name-of", "orders")).toMatchObject({ code: 2, err: expect.stringContaining("unknown flag --name-of") });
    expect(tree("tool", "validate_payload", "--service", "orders", "--message", "order_placed_v2", "--payload", "{nope")).toMatchObject({
      code: 2,
      err: expect.stringContaining("--payload is JSON, or @<file> holding it"),
    });
    expect(tree("tool", "validate_payload", "--service", "orders", "--message", "order_placed_v2", "--payload", "@/no/such.json")).toMatchObject({ code: 2 });
    expect(tree("tool", "get_service", "--service", "ordrs")).toMatchObject({ code: 2, err: expect.stringContaining("orders") });
  });
});

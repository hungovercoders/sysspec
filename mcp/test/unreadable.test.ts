/** One malformed file is named, and does not take the answers about
 * every other service down with it. */

import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createServer } from "../src/server.js";
import { FsSpecSource } from "../src/source/fs.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const demo = path.resolve(here, "..", "..", "specs");
const NOT_YAML = "kind: Service: nope\n  - [\n";

describe("a file that is not YAML", () => {
  let dir: string;
  let client: Client;

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res: any = await client.callTool({ name, arguments: args });
    const texts = res.content.map((c: any) => c.text);
    return { isError: Boolean(res.isError), text: texts.join("\n"), json: res.isError ? null : texts.map((t: string) => JSON.parse(t)) };
  };
  const breakFile = (rel: string) => writeFileSync(path.join(dir, rel), NOT_YAML);

  beforeEach(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "sysspec-unreadable-"));
    cpSync(demo, dir, { recursive: true });
    const [a, b] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "test", version: "0.0.0" });
    await Promise.all([createServer(new FsSpecSource(dir)).connect(a), client.connect(b)]);
  });

  afterEach(async () => {
    await client.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test("a clean suite says nothing about unreadable files", async () => {
    const { json } = await call("get_service", { name: "orders" });
    expect(json).toHaveLength(1);
    expect(json![0]).not.toHaveProperty("unreadable");
  });

  test("a malformed manifest: the other services answer, and the file is named", async () => {
    breakFile("notifications/service.yaml");

    const list = await call("list_services");
    expect(list.isError).toBe(false);
    expect(list.json).toHaveLength(1);
    expect(list.json![0].services.map((s: any) => s.name)).toEqual(["fulfilment", "orders", "payments"]);
    expect(list.json![0].unreadable.map((u: any) => u.path)).toEqual(["notifications/service.yaml"]);

    const orders = await call("get_service", { name: "orders" });
    expect(orders.isError).toBe(false);
    expect(orders.json![0].name).toBe("orders");
    expect(orders.json![0].unreadable[0].path).toBe("notifications/service.yaml");
    expect(orders.json![0].unreadable[0].error).toMatch(/line 1/);
    expect(orders.json![0].unreadable_note).toContain("without them");

    const system = await call("get_system");
    expect(system.isError).toBe(false);

    const broken = await call("get_service", { name: "notifications" });
    expect(broken.isError).toBe(true);
    expect(broken.text).toContain("notifications/service.yaml is not readable YAML");
    expect(broken.text).not.toContain("\n");
  });

  test("a mended manifest is no longer reported", async () => {
    breakFile("notifications/service.yaml");
    expect((await call("list_services")).json![0]).toHaveProperty("unreadable");
    cpSync(path.join(demo, "notifications", "service.yaml"), path.join(dir, "notifications", "service.yaml"));
    const list = await call("list_services");
    expect(list.json![0]).not.toHaveProperty("unreadable");
    expect(list.json![0].services.map((s: any) => s.name)).toContain("notifications");
  });

  test("a malformed teams.yaml: the tools answer without teams, and name it", async () => {
    breakFile("teams.yaml");
    for (const [tool, args] of [
      ["get_service", { name: "orders" }],
      ["trace_channel", { address: "orders.placed.v2" }],
      ["search_specs", { query: "order", limit: 1 }],
    ] as const) {
      const out = await call(tool, args);
      expect(out.isError, tool).toBe(false);
      expect(out.json![0].unreadable.map((u: any) => u.path), tool).toEqual(["teams.yaml"]);
    }
  });

  test("a malformed artifact of one service does not stop a question about another", async () => {
    breakFile("payments/contracts/datacontract.events.v1.yaml");
    const out = await call("impact", { service: "orders", column: "order_placed_events.order_id" });
    expect(out.isError).toBe(false);
    expect(out.json![0].unreadable.map((u: any) => u.path)).toEqual(["payments/contracts/datacontract.events.v1.yaml"]);
    // The next call met no such file, and does not report it.
    const next = await call("get_service", { name: "orders" });
    expect(next.json![0]).not.toHaveProperty("unreadable");
  });

  test("asking for the malformed artifact itself is an error that names it", async () => {
    breakFile("orders/contracts/openapi.v5.yaml");
    const out = await call("get_operation", { service: "orders", operation_id: "place_order_v5" });
    expect(out.isError).toBe(true);
    expect(out.text).toContain("orders/contracts/openapi.v5.yaml is not readable YAML");
  });
});

describe("a specs directory that is not one", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "sysspec-specsdir-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("a directory holding no service says so, and where the services look to be", async () => {
    cpSync(demo, path.join(dir, "specs"), { recursive: true });
    await expect(new FsSpecSource(dir).loadServices()).rejects.toThrow(
      new RegExp(`No service found in .*SPECS_DIR names the directory.*looks like ${path.join(dir, "specs")}`),
    );
    expect((await new FsSpecSource(path.join(dir, "specs")).loadServices()).size).toBe(4);
  });

  test("an empty directory says so", async () => {
    await expect(new FsSpecSource(dir).loadServices()).rejects.toThrow(/No service found in .*each with a service\.yaml\.$/);
  });

  test("two directories with one name: the first keeps it, the second is named", async () => {
    cpSync(demo, dir, { recursive: true });
    cpSync(path.join(dir, "orders"), path.join(dir, "orders-copy"), { recursive: true });
    const source = new FsSpecSource(dir);
    const services = await source.loadServices();
    expect(services.get("orders")!.dir).toBe("orders");
    expect(services.size).toBe(4);
    expect(source.unreadable.list()).toEqual([
      {
        path: "orders-copy/service.yaml",
        error: 'declares the name "orders", which orders/service.yaml already has - a service\'s name is its own',
      },
    ]);
  });
});

/** impact answers "who does this reach" from what is declared: readers
 * that said they read, scenarios that name the thing and not a word that
 * merely contains it, the producer of a message a service only receives -
 * and it is bounded, saying what it cut. */

import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { boundLists, impact } from "../src/contracts.js";
import { FsSpecSource } from "../src/source/fs.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const demo = path.resolve(here, "..", "..", "specs");
const scenarioNames = (features: any[]) => features.flatMap((f) => f.scenarios.map((s: string) => `${f.service}: ${s}`));

describe("impact", () => {
  let dir: string;
  let source: FsSpecSource;

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "sysspec-impact-"));
    cpSync(demo, dir, { recursive: true });
    // The storefront declares that it reads the orders data contract.
    const client = path.join(dir, "storefront", "client.yaml");
    writeFileSync(
      client,
      readFileSync(client, "utf-8") + "\nreads:\n  - service: orders\n    path: contracts/datacontract.v1.yaml\n",
    );
    source = new FsSpecSource(dir);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("a column's readers are the clients that declare they read its contract", async () => {
    const out: any = await impact(source, { service: "orders", column: "order_placed_events.order_id" });
    expect(out.path).toBe("contracts/datacontract.v1.yaml");
    expect(out.read_by_clients).toEqual(["storefront"]);
    expect(out.talk_to.map((t: any) => t.team.name)).toContain("team-commerce");
    expect(out.note).toContain("storefront reads this data contract");
    const none: any = await impact(new FsSpecSource(demo), { service: "orders", column: "order_placed_events.order_id" });
    expect(none.read_by_clients).toEqual([]);
  });

  test("a column's scenarios are the owner's, not every scenario with the same word", async () => {
    const out: any = await impact(source, { service: "orders", column: "order_placed_events.order_id" });
    const named = scenarioNames(out.features);
    // Fulfilment's own order_id is fulfilment's field, not this column.
    expect(named.filter((n) => n.startsWith("fulfilment:"))).toEqual([]);
    expect(named.some((n) => n.startsWith("orders:"))).toBe(true);
  });

  test("a message asked of a service that only receives it says whose it is", async () => {
    const out: any = await impact(source, { service: "notifications", message: "order_placed_v2" });
    expect(out.copy_of).toEqual([{ service: "orders", message: "order_placed_v2" }]);
    expect(out.note).toContain("impact(service='orders', message='order_placed_v2')");
    expect(out.note).not.toContain("breaks");
    expect(out).not.toHaveProperty("consumers");
    expect(out.talk_to.map((t: any) => t.team.name)).toContain("team-commerce");
    // The producer's answer is unchanged.
    const owner: any = await impact(source, { service: "orders", message: "order_placed_v2" });
    expect(owner).not.toHaveProperty("copy_of");
    expect(owner.consumers).toEqual(expect.arrayContaining(["fulfilment", "notifications", "payments"]));
    expect(owner.note).toContain("breaks");
  });

  test("a receive operation names the producer, and not itself as a consumer", async () => {
    const out: any = await impact(source, { service: "orders", operation: "receive_payment_settled_v2" });
    expect(out.action).toBe("receive");
    expect(out.produced_by).toEqual(["payments"]);
    expect(out.consumed_by).not.toContain("orders");
    expect(out.consumed_by).toContain("notifications");
    expect(out.talk_to.map((t: any) => t.team.name)).toEqual(["team-payments"]);
    expect(out.receive_note).toContain("payments's to change");
  });

  test("a send operation says who listens and who to talk to", async () => {
    const out: any = await impact(source, { service: "orders", operation: "publish_order_placed_v2" });
    expect(out.produced_by).toEqual(["orders"]);
    expect(out.consumed_by).toEqual(expect.arrayContaining(["fulfilment", "notifications", "payments"]));
    expect(out.talk_to.length).toBeGreaterThan(0);
    expect(out).not.toHaveProperty("receive_note");
  });

  test("tagged scenarios are under scenarios in every mode", async () => {
    const op: any = await impact(source, { service: "orders", operation: "get_order_v5" });
    const message: any = await impact(source, { service: "orders", message: "order_placed_v2" });
    expect(op.scenarios[0]).toHaveProperty("path");
    expect(op).not.toHaveProperty("features");
    expect(message.scenarios[0]).toHaveProperty("path");
  });

  test("an answer over its budget is cut by list, and says how many of how many", async () => {
    const full: any = await impact(source, { service: "orders", message: "order_placed_v2" });
    expect(full).not.toHaveProperty("truncated");
    const size = new TextEncoder().encode(JSON.stringify(full, null, 2)).length;
    const cut: any = await impact(source, { service: "orders", message: "order_placed_v2", max_bytes: Math.floor(size / 2) });
    expect(Object.keys(cut.truncated).length).toBeGreaterThan(0);
    for (const [key, kept] of Object.entries<any>(cut.truncated)) {
      expect(cut[key]).toHaveLength(kept.returned);
      expect(kept.returned).toBeLessThan(kept.total);
      expect(full[key]).toHaveLength(kept.total);
    }
    expect(cut.truncated_note).toContain("max_bytes");
    // What is not a list is never cut.
    expect(cut.note).toBe(full.note);
    expect(cut.channels).toEqual(full.channels);
  });

  test("boundLists keeps at least one of each list and stops", () => {
    const out: any = boundLists({ features: Array.from({ length: 64 }, (_, i) => ({ n: i, pad: "x".repeat(50) })), note: "n" }, 10);
    expect(out.features).toHaveLength(1);
    expect(out.truncated.features).toEqual({ returned: 1, total: 64 });
  });
});

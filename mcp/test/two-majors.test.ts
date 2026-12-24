/** A service with two live majors declares the same schema name in both
 * files - a file per live major is how a breaking change is made, and a
 * schema's name carries no version. The tools answer from the newest
 * unless told which, and always say which file answered. */

import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { validatePayload } from "../src/contracts.js";
import { getMessageSchema } from "../src/core.js";
import { FsSpecSource } from "../src/source/fs.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const demo = path.resolve(here, "..", "..", "specs");

const V5 = "contracts/openapi.v5.yaml";
const V6 = "contracts/openapi.v6.yaml";
const order = {
  order_id: "0b6f4c1e-8d0a-4f43-9a52-0f7e4f1d2c11",
  customer_id: "5a1d1b0e-3c2f-4e86-8b1a-9c6d7e8f9a10",
  status: "placed",
};

describe("two live majors of one contract", () => {
  let dir: string;
  let source: FsSpecSource;

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "sysspec-majors-"));
    cpSync(demo, dir, { recursive: true });
    // v6 drops total_pence from an order: breaking, so it is a new file
    // beside v5, and both are live.
    const v5 = readFileSync(path.join(dir, "orders", V5), "utf-8");
    const v6 = v5
      .replace("required: [order_id, customer_id, status, total_pence]", "required: [order_id, customer_id, status]")
      .replace("        total_pence: { type: integer, minimum: 0 }\n", "")
      .replace(/^(\s*version:\s*)5\.\d+\.\d+/m, "$16.0.0");
    expect(v6).not.toBe(v5);
    expect(v6).not.toContain("total_pence: { type: integer, minimum: 0 }");
    writeFileSync(path.join(dir, "orders", V6), v6);
    const manifest = path.join(dir, "orders", "service.yaml");
    const text = readFileSync(manifest, "utf-8");
    const entry = /( *)- kind: openapi\n\s*path: contracts\/openapi\.v5\.yaml\n/.exec(text);
    expect(entry).not.toBeNull();
    // Declared before v5 and after it in turn would both be legal; the
    // older file first is the order that used to win.
    writeFileSync(
      manifest,
      text.replace(/(\n *- kind: openapi\n\s*path: contracts\/openapi\.v5\.yaml\n(?:\s+\w+:.*\n)*)/, `$1${entry![1]}- kind: openapi\n${entry![1]}  path: ${V6}\n${entry![1]}  version: 6.0.0\n`),
    );
    expect(readFileSync(manifest, "utf-8")).toContain(V6);
    source = new FsSpecSource(dir);
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("the listing names both files", async () => {
    const out: any = await getMessageSchema(source, "orders");
    expect(out.schemas.filter((s: any) => s.name === "Order").map((s: any) => s.path)).toEqual([V5, V6]);
  });

  test("get_message_schema answers from the newest major, and says so", async () => {
    const out: any = await getMessageSchema(source, "orders", "Order");
    expect(out.path).toBe(V6);
    expect(out.contract_version).toBe("6.0.0");
    expect(out.payload.properties).not.toHaveProperty("total_pence");
    expect(out.also_in.map((o: any) => o.path)).toEqual([V5]);
    expect(out.note).toContain("path=");
  });

  test("get_message_schema answers from the contract it is given", async () => {
    const out: any = await getMessageSchema(source, "orders", "Order", V5);
    expect(out.path).toBe(V5);
    expect(out.payload.properties).toHaveProperty("total_pence");
    expect(out.also_in.map((o: any) => o.path)).toEqual([V6]);
    expect(out).not.toHaveProperty("note");
  });

  test("validate_payload holds a payload to the newest major", async () => {
    const out: any = await validatePayload(source, { service: "orders", message: "Order", payload: order });
    expect(out.valid).toBe(true);
    expect(out.path).toBe(V6);
    expect(out.also_in.map((o: any) => o.path)).toEqual([V5]);
  });

  test("validate_payload holds a payload to the contract it is given", async () => {
    const old: any = await validatePayload(source, { service: "orders", message: "Order", payload: order, path: V5 });
    expect(old.valid).toBe(false);
    expect(old.path).toBe(V5);
    expect(JSON.stringify(old.errors)).toContain("total_pence");
    const withTotal: any = await validatePayload(source, {
      service: "orders",
      message: "Order",
      payload: { ...order, total_pence: 1200 },
      path: V5,
    });
    expect(withTotal.valid).toBe(true);
  });

  test("a contract that does not declare the name is refused, with the ones that do", async () => {
    await expect(getMessageSchema(source, "orders", "Order", "contracts/asyncapi.v4.yaml")).rejects.toThrow(
      /not declared in 'contracts\/asyncapi\.v4\.yaml'.*openapi\.v5\.yaml.*openapi\.v6\.yaml/s,
    );
    await expect(
      validatePayload(source, { service: "orders", message: "Order", payload: order, path: "contracts/nope.yaml" }),
    ).rejects.toThrow(/not declared in 'contracts\/nope\.yaml'/);
  });

  test("a name declared once answers as before, with its file", async () => {
    const out: any = await getMessageSchema(source, "orders", "order_placed_v2");
    expect(out.source).toBe("asyncapi");
    expect(out.path).toBe("contracts/asyncapi.v4.yaml");
    expect(out).not.toHaveProperty("also_in");
  });

  test("validate_payload says a payload is required", async () => {
    await expect(validatePayload(source, { service: "orders", message: "Order", payload: undefined })).rejects.toThrow(
      /payload is required/,
    );
  });
});

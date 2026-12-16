/** What a service's specs decide on their own: operations with their
 * scenarios, and a request per HTTP operation. */

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { httpFile, outline, runOutline, sample } from "../src/outline.js";

const orders = path.resolve(__dirname, "../../specs/orders");
const payments = path.resolve(__dirname, "../../specs/payments");

test("every operation of the contracts is listed with the scenarios tagged for it", () => {
  const made = outline(orders);
  expect(made.service).toBe("orders");
  const place = made.operations.find((o) => o.id === "place_order_v4")!;
  expect(place).toMatchObject({ kind: "http", method: "POST", path: "/v4/orders" });
  expect(place.scenarios.length).toBeGreaterThan(0);
  expect(place.scenarios[0].steps[0]).toMatch(/^(Given|When|Then) /);
  const send = made.operations.find((o) => o.kind === "send")!;
  expect(send.channel).toMatch(/^orders\./);
  expect(send.messages!.length).toBeGreaterThan(0);
  // The demo suite holds itself to the convention: no operation is unanswered.
  for (const op of made.operations) expect(op.scenarios.length, op.id).toBeGreaterThan(0);
});

test("a received message is an operation too", () => {
  const kinds = new Set(outline(payments).operations.map((o) => o.kind));
  expect(kinds.has("receive") || kinds.has("send")).toBe(true);
});

test("a sample meets its schema: examples first, then the simplest value", () => {
  expect(sample({ type: "string", format: "uuid" })).toMatch(/^[0-9a-f-]{36}$/);
  expect(sample({ type: "integer", minimum: 3 })).toBe(3);
  expect(sample({ enum: ["a", "b"] })).toBe("a");
  expect(sample({ type: "string", example: "x" })).toBe("x");
  expect(sample({ type: "string", minLength: 8 }, "id")).toHaveLength(8);
  expect(
    sample({
      allOf: [
        { type: "object", required: ["a"], properties: { a: { type: "boolean" } } },
        { required: ["b"], properties: { b: { type: "array", minItems: 2, items: { type: "number" } } } },
      ],
    }),
  ).toEqual({ a: true, b: [1, 1] });
  // Only what is required is sent.
  expect(sample({ type: "object", required: [], properties: { a: { type: "string" } } })).toEqual({});
});

test("the .http file has a request per HTTP operation, path parameters as variables", () => {
  const { text, requests } = httpFile(orders);
  expect(requests).toBe(outline(orders).operations.filter((o) => o.kind === "http").length);
  expect(text).toContain("@order_id = ");
  expect(text).toContain("# @name place_order_v4\n");
  expect(text).toContain("POST {{base_url}}/v4/orders\n");
  expect(text).toContain("GET {{base_url}}/v4/orders/{{order_id}}");
  const body = text.split("Content-Type: application/json\n\n")[1].split("\n\n###")[0];
  expect(JSON.parse(body)).toHaveProperty("customer_id");
});

test("--check holds a committed file to the specs", () => {
  const out = path.join(mkdtempSync(path.join(tmpdir(), "outline-")), "nested", "contract.http");
  const opts = { out, check: false, format: "json" };
  expect(runOutline("http", orders, { ...opts, check: true })).toBe(1);
  expect(runOutline("http", orders, opts)).toBe(0);
  expect(runOutline("http", orders, { ...opts, check: true })).toBe(0);
  writeFileSync(out, readFileSync(out, "utf-8") + "# edited by hand\n");
  expect(runOutline("http", orders, { ...opts, check: true })).toBe(1);
  expect(() => runOutline("steps", orders, opts)).toThrow(/usage/);
  expect(() => runOutline("operations", orders, { out: null, check: true, format: "json" })).toThrow(/--out/);
});

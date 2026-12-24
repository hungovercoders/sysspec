/** check intent against the real oasdiff: everything a contract gains
 * that a scenario could name is named by the gate, wherever in the
 * operation it was added. The unit tests in gates.test.ts hold the
 * reading of oasdiff's words; this holds that those are its words. */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { openapiAdded } from "../src/intent.js";

const base = `openapi: 3.0.3
info: { title: Shop, version: 1.0.0 }
paths:
  /v1/orders:
    post:
      operationId: place_order_v1
      parameters:
        - { name: channel, in: query, schema: { type: string } }
      requestBody:
        content:
          application/json:
            schema:
              type: object
              properties:
                sku: { type: string }
                address:
                  type: object
                  properties:
                    line1: { type: string }
      responses:
        '201':
          description: The order.
          headers:
            X-Trace: { schema: { type: string } }
          content:
            application/json:
              schema:
                type: object
                required: [order_id]
                properties:
                  order_id: { type: string }
                  lines:
                    type: array
                    items:
                      type: object
                      properties:
                        sku: { type: string }
`;

const swap = (text: string, from: string, to: string) => {
  expect(text.split(from).length).toBe(2);
  return text.replace(from, to);
};

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "sysspec-intent-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const added = (current: string) => {
  writeFileSync(path.join(dir, "base.yaml"), base);
  writeFileSync(path.join(dir, "current.yaml"), current);
  return openapiAdded(path.join(dir, "base.yaml"), path.join(dir, "current.yaml"));
};

test("a property added to a response is named", () => {
  expect(added(swap(base, "                  order_id: { type: string }\n", "                  order_id: { type: string }\n                  mood: { type: string }\n"))).toEqual(
    new Set(["mood"]),
  );
});

test("a required property added to a response is named", () => {
  const current = swap(
    swap(base, "                required: [order_id]\n", "                required: [order_id, placed_at]\n"),
    "                  order_id: { type: string }\n",
    "                  order_id: { type: string }\n                  placed_at: { type: string }\n",
  );
  expect(added(current)).toEqual(new Set(["placed_at"]));
});

test("a property added deep in a response is named with what holds it", () => {
  expect(
    added(swap(base, "                        sku: { type: string }\n", "                        sku: { type: string }\n                        quantity: { type: integer }\n")),
  ).toEqual(new Set(["lines", "quantity"]));
});

test("a property added to a request is named", () => {
  expect(
    added(swap(base, "                    line1: { type: string }\n", "                    line1: { type: string }\n                    postcode: { type: string }\n")),
  ).toEqual(new Set(["address", "postcode"]));
});

test("a parameter added to a request is named, not where it goes", () => {
  expect(
    added(
      swap(
        base,
        "        - { name: channel, in: query, schema: { type: string } }\n",
        "        - { name: channel, in: query, schema: { type: string } }\n        - { name: coupon, in: query, schema: { type: string } }\n",
      ),
    ),
  ).toEqual(new Set(["coupon"]));
});

test("a header added to a response is named", () => {
  expect(
    added(swap(base, "            X-Trace: { schema: { type: string } }\n", "            X-Trace: { schema: { type: string } }\n            X-Rate-Left: { schema: { type: integer } }\n")),
  ).toEqual(new Set(["x-rate-left"]));
});

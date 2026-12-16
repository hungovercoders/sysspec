/** What changed between two versions of an artifact, element by element. */

import { expect, test } from "vitest";
import { channelFields, diffElements, elements, levelOfChange } from "../src/release-diff.js";

const openapi = (extra = "", status = "") => `openapi: 3.0.3
info: { title: Orders, version: 1.0.0 }
paths:
  /v1/orders/{order_id}:
    get:
      operationId: get_order_v1
      parameters:
        - { name: order_id, in: path, required: true, schema: { type: string } }
      responses:
        "200":
          description: ok
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Order' }
${status}
components:
  schemas:
    Order:
      type: object
      properties:
        order_id: { type: string }
        lines:
          type: array
          items:
            type: object
            properties:
              sku: { type: string }
${extra}`;

test("an OpenAPI diff names operations, responses, parameters and fields, nested ones by their path", () => {
  expect([...elements("openapi", openapi())]).toEqual([
    "get_order_v1",
    "get_order_v1 200",
    "get_order_v1 200 order_id",
    "get_order_v1 200 lines",
    "get_order_v1 200 lines[].sku",
    "get_order_v1 path order_id",
  ]);
  const diff = diffElements(
    "openapi",
    openapi(),
    openapi("        note: { type: string }\n", '        "404": { description: unknown }'),
  );
  expect(diff).toEqual({ added: ["get_order_v1 200 note", "get_order_v1 404"], removed: [], changed: [] });
});

test("an AsyncAPI diff names channels, messages and payload fields; ODCS tables, columns and enum values", () => {
  const asyncapi = (field: string) => `asyncapi: 3.0.0
channels:
  placed: { address: orders.placed.v1 }
components:
  messages:
    order_placed_v1:
      payload:
        type: object
        properties:
          data:
            type: object
            properties:
              ${field}: { type: string }
`;
  expect(diffElements("asyncapi", asyncapi("order_id"), asyncapi("orderId"))).toEqual({
    added: ["order_placed_v1 data.orderId"],
    removed: ["order_placed_v1 data.order_id"],
    changed: [],
  });
  const odcs = (values: string) =>
    `schema:\n  - name: orders\n    properties:\n      - name: status\n        enum: [${values}]\n`;
  expect(diffElements("data-contract", odcs("placed"), odcs("placed, paid")).added).toEqual(["orders.status = paid"]);
});

test("a feature diff says which scenarios came, went and changed", () => {
  const feature = (limit: string, extra = "") =>
    `Feature: f\n  Scenario: one\n    Then at most ${limit}\n  Scenario: two\n    Then y\n${extra}`;
  expect(diffElements("feature", feature("10"), feature("20", "  Scenario: three\n    Then z\n"))).toEqual({
    added: ["three"],
    removed: [],
    changed: ["one"],
  });
  expect(diffElements("feature", null, feature("10")).added).toEqual(["one", "two"]);
});

test("a version step is named as the gates name it", () => {
  expect(levelOfChange(null, "1.0.0")).toBe("first");
  expect(levelOfChange("1.4.2", "2.0.0")).toBe("breaking");
  expect(levelOfChange("1.4.2", "1.5.0")).toBe("additive");
  expect(levelOfChange("1.4.2", "1.4.3")).toBe("clarifying");
  expect(levelOfChange("1.4.2", "1.4.2")).toBe("none");
});

test("a channel's fields are told by its address, whatever its message is called", () => {
  const contract = (message: string, field: string) => `asyncapi: 3.0.0
channels:
  placed:
    address: orders.placed.v1
    messages:
      ${message}: { $ref: '#/components/messages/${message}' }
components:
  messages:
    ${message}:
      payload:
        type: object
        properties:
          data:
            type: object
            properties:
              ${field}: { type: string }
`;
  expect(channelFields(contract("OrderPlaced", "order_id"))).toEqual({ "orders.placed.v1": ["data", "data.order_id"] });
  expect(channelFields(contract("order_placed_v1", "order_id"))).toEqual(channelFields(contract("OrderPlaced", "order_id")));
  expect(channelFields("not: [valid")).toEqual({});
});

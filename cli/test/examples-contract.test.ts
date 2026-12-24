/** The HTTP mock examples are held to the OpenAPI contract: what
 * Microcks' contract test said of them, said without Docker. */

import { expect, test } from "vitest";
import { notAsTheContract } from "../src/examples-contract.js";

const contract = (openapi = "3.1.0") => ({
  openapi,
  info: { title: "Orders API", version: "1.0.0" },
  paths: {
    "/v1/orders": {
      post: {
        requestBody: { $ref: "#/components/requestBodies/NewOrder" },
        responses: {
          "201": { description: "made", content: { "application/json": { schema: { $ref: "#/components/schemas/Order" } } } },
          "4XX": { $ref: "#/components/responses/Problem" },
        },
      },
    },
    "/v1/orders/{order_id}": {
      get: {
        responses: {
          "200": { description: "the order", content: { "application/json; charset=utf-8": { schema: { $ref: "#/components/schemas/Order" } } } },
          "204": { description: "nothing to say" },
          default: { $ref: "#/components/responses/Problem" },
        },
      },
    },
  },
  components: {
    requestBodies: {
      NewOrder: {
        content: {
          "application/json": {
            schema: { type: "object", required: ["sku"], additionalProperties: false, properties: { sku: { type: "string" }, note: { $ref: "#/components/schemas/Note" } } },
          },
        },
      },
    },
    responses: {
      Problem: { description: "a problem", content: { "application/problem+json": { schema: { $ref: "#/components/schemas/Problem" } } } },
    },
    schemas: {
      Order: {
        type: "object",
        required: ["order_id", "status"],
        properties: {
          order_id: { type: "string", format: "uuid" },
          status: { enum: ["placed", "shipped"] },
          lines: { type: "array", items: { $ref: "#/components/schemas/Line" } },
        },
      },
      Line: { type: "object", required: ["sku"], properties: { sku: { type: "string" }, part_of: { $ref: "#/components/schemas/Line" } } },
      Note: openapi.startsWith("3.0") ? { type: "string", nullable: true } : { type: ["string", "null"] },
      Problem: { type: "object", required: ["error_code"], properties: { error_code: { type: "string" } } },
    },
  },
});

const good = () => ({
  operations: {
    "POST /v1/orders": {
      placed: {
        request: { headers: { "Content-Type": "application/json" }, body: '{ "sku": "A1", "note": null }' },
        response: { status: "201", mediaType: "application/json", body: '{ "order_id": "not-a-uuid", "status": "placed", "lines": [{ "sku": "A1", "part_of": { "sku": "B" } }] }' },
      },
      refused: {
        // What the service refuses is not held to the request schema.
        request: { body: '{ "skew": true }' },
        response: { status: "422", mediaType: "application/problem+json", body: '{ "error_code": "sku_required" }' },
      },
    },
    "GET /v1/orders/{order_id}": {
      found: { request: { parameters: { order_id: "1" } }, response: { status: "200", mediaType: "application/json", body: '{ "order_id": "1", "status": "shipped" }' } },
      empty: { request: { parameters: { order_id: "2" } }, response: { status: "204" } },
      gone: { request: { parameters: { order_id: "3" } }, response: { status: "500", mediaType: "application/problem+json", body: '{ "error_code": "boom" }' } },
    },
  },
});

test("examples the contract allows are not findings: references, a status class, default, a media type with a parameter, formats", async () => {
  expect(await notAsTheContract(contract(), good())).toEqual([]);
  // The same, where the contract is OpenAPI 3.0 and says nullable.
  expect(await notAsTheContract(contract("3.0.3"), good())).toEqual([]);
});

test("a body the schema refuses is said with what it breaks, through references", async () => {
  const examples = good();
  examples.operations["POST /v1/orders"].placed.response.body = '{ "status": "lost", "lines": [{ "part_of": { } }] }';
  const [problem, ...rest] = await notAsTheContract(contract(), examples);
  expect(rest).toEqual([]);
  expect(problem).toContain("POST /v1/orders [placed]: the response body does not validate against the contract's 201 response:");
  expect(problem).toContain("body must have required property 'order_id'");
  expect(problem).toContain("body/status must be equal to one of the allowed values");
  expect(problem).toContain("body/lines/0 must have required property 'sku'");
  expect(problem).toContain("body/lines/0/part_of must have required property 'sku'");
});

test("a status the operation does not document, and an operation the contract does not have", async () => {
  const c = contract();
  delete (c.paths["/v1/orders/{order_id}"].get.responses as any).default;
  const examples: any = good();
  examples.operations["DELETE /v1/orders/{order_id}"] = { removed: { response: { status: "204" } } };
  expect(await notAsTheContract(c, examples)).toEqual([
    "GET /v1/orders/{order_id} [gone]: the contract documents no 500 response for this operation (it documents 200, 204)",
    "DELETE /v1/orders/{order_id}: the contract has no such operation - an example is for a path and method the contract declares, spelled as it spells them",
  ]);
});

test("a request the service is said to accept is held to the request schema; one it refuses is not", async () => {
  const examples = good();
  examples.operations["POST /v1/orders"].placed.request.body = '{ "skew": "A1" }';
  const problems = await notAsTheContract(contract(), examples);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("POST /v1/orders [placed]: the request body does not validate against the contract's request:");
  expect(problems[0]).toContain("must have required property 'sku'");
});

test("a media type the response is not, and a body that is not JSON", async () => {
  const examples = good();
  examples.operations["GET /v1/orders/{order_id}"].found.response.mediaType = "text/plain";
  examples.operations["GET /v1/orders/{order_id}"].gone.response.body = "{ nope";
  expect(await notAsTheContract(contract(), examples)).toEqual([
    "GET /v1/orders/{order_id} [found]: the contract's 200 response is application/json; charset=utf-8, and the example's is text/plain",
    expect.stringContaining("GET /v1/orders/{order_id} [gone]: the response body is not JSON ("),
  ]);
});

test("where the contract says nothing, nothing is judged; a schema that cannot be read is said", async () => {
  const c: any = contract();
  c.paths["/v1/orders"].post.responses["201"] = { description: "made" };
  delete c.paths["/v1/orders"].post.requestBody;
  const examples = good();
  examples.operations["POST /v1/orders"].placed.response.body = '"anything"';
  examples.operations["POST /v1/orders"].placed.request.body = '"anything"';
  expect(await notAsTheContract(c, examples)).toEqual([]);

  const broken: any = contract();
  broken.components.schemas.Order = { $ref: "#/components/schemas/Nowhere" };
  const said = await notAsTheContract(broken, good());
  expect(said[0]).toContain("POST /v1/orders [placed]: the response body does not validate against the contract's 201 response: its schema in the contract cannot be read");
});

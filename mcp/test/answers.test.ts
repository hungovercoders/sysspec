/** Questions a growing suite asks: where the code is, what channels and
 * operations the system has, what a concept is, one event operation,
 * whether a request or a response meets its contract - and a search that
 * finds what is not a service and is not misled by "it".
 *
 * Asked of the demo suite with one external system and an implementation
 * repo added, from files and from a bundle of them.
 */

import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTools } from "../src/browser.js";
import { getConcept, listConcepts } from "../src/concepts.js";
import { getOperation, MAX_ERRORS, validatePayload } from "../src/contracts.js";
import { getService, searchSpecs } from "../src/core.js";
import { listChannels, listOperations } from "../src/indexes.js";
import { BundledSpecSource, SpecsBundle } from "../src/source/bundle.js";
import { FsSpecSource } from "../src/source/fs.js";
import { SpecSource } from "../src/source/types.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const demo = path.resolve(here, "..", "..", "specs");

let tmp: string;
let specs: string;
let bundle: SpecsBundle;

beforeAll(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-answers-"));
  specs = path.join(tmp, "specs");
  cpSync(demo, specs, { recursive: true });
  mkdirSync(path.join(specs, "card-provider"));
  writeFileSync(
    path.join(specs, "card-provider", "external.yaml"),
    `apiVersion: sysspec/v1
kind: External
name: card-provider
title: Card provider
owner: team-payments
summary: Takes card payments and says how each one went.
channels:
  - address: card-provider.charge_settled.v1
    summary: A card charge settled or failed, sent as a webhook.
`,
  );
  const manifest = path.join(specs, "payments", "service.yaml");
  writeFileSync(
    manifest,
    readFileSync(manifest, "utf-8").replace("\nconsumes:\n", "\nconsumes:\n  - card-provider.charge_settled.v1\n") +
      "\nimplementationRepo: https://github.com/example/payments\n",
  );
  const out = path.join(tmp, "bundle.json");
  execFileSync(process.execPath, [path.join(here, "..", "scripts", "bundle-specs.mjs")], {
    env: { ...process.env, SPECS_DIR: specs, SPECS_BUNDLE_OUT: out },
  });
  bundle = JSON.parse(readFileSync(out, "utf-8")) as SpecsBundle;
});

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const sources: [string, () => SpecSource][] = [
  ["fs", () => new FsSpecSource(specs)],
  ["bundle", () => new BundledSpecSource(bundle)],
];

describe.each(sources)("%s source", (_label, makeSource) => {
  let source: SpecSource;
  beforeAll(() => {
    source = makeSource();
  });

  test("get_service says where the code is, when the manifest does", async () => {
    const payments: any = await getService(source, "payments");
    expect(payments.implementation_repo).toBe("https://github.com/example/payments");
    expect("implementation_repo" in ((await getService(source, "orders")) as object)).toBe(false);
  });

  // -- list_channels --------------------------------------------------------

  test("list_channels is every channel with both ends, clients and an outside sender", async () => {
    const out: any = await listChannels(source);
    expect(out.channels.map((c: any) => c.address)).toEqual([
      "card-provider.charge_settled.v1",
      "fulfilment.shipped.v1",
      "orders.cancelled.v2",
      "orders.placed.v2",
      "payments.settled.v2",
    ]);
    expect(out).toMatchObject({ total: 5, returned: 5, truncated: false });
    const placed = out.channels.find((c: any) => c.address === "orders.placed.v2");
    expect(placed).toEqual({
      address: "orders.placed.v2",
      produced_by: ["orders"],
      consumed_by: ["fulfilment", "notifications", "payments"],
      consumed_by_clients: [],
    });
    // Nobody here produces it: the external system that sends it is named.
    expect(out.channels[0]).toMatchObject({ produced_by: [], consumed_by: ["payments"], sent_by_external: "card-provider" });
  });

  test("list_channels narrows to a service or a domain, and pages", async () => {
    const orders: any = await listChannels(source, { service: "orders" });
    expect(orders.channels.map((c: any) => c.address)).toEqual([
      "orders.cancelled.v2",
      "orders.placed.v2",
      "payments.settled.v2",
    ]);
    const payments: any = await listChannels(source, { domain: "payments" });
    expect(payments.channels.map((c: any) => c.address)).toEqual([
      "card-provider.charge_settled.v1",
      "orders.placed.v2",
      "payments.settled.v2",
    ]);
    const first: any = await listChannels(source, { limit: 2 });
    expect(first).toMatchObject({ total: 5, returned: 2, truncated: true, next_offset: 2 });
    const rest: any = await listChannels(source, { limit: 2, offset: 4 });
    expect(rest).toMatchObject({ returned: 1, truncated: false, offset: 4 });
    await expect(listChannels(source, { service: "nope" })).rejects.toThrow(/No service 'nope'/);
    await expect(listChannels(source, { domain: "nope" })).rejects.toThrow(/No domain 'nope'/);
  });

  // -- list_operations ------------------------------------------------------

  test("list_operations is HTTP and event operations, of the system or one service", async () => {
    const all: any = await listOperations(source);
    expect(all.total).toBe(all.operations.length);
    expect(new Set(all.operations.map((o: any) => o.service))).toEqual(
      new Set(["fulfilment", "notifications", "orders", "payments"]),
    );
    const orders: any = await listOperations(source, { service: "orders" });
    expect(orders.operations).toContainEqual({
      service: "orders",
      kind: "http",
      operation_id: "place_order_v5",
      method: "POST",
      path: "/v5/orders",
      summary: "Place an order",
    });
    expect(orders.operations).toContainEqual({
      service: "orders",
      kind: "event",
      operation_id: "publish_order_placed_v2",
      action: "send",
      channel: "orders.placed.v2",
      summary: "Emitted when an order is accepted and persisted.",
    });
  });

  test("list_operations narrows by kind and domain, pages, and refuses a kind it does not know", async () => {
    const events: any = await listOperations(source, { kind: "event", limit: 3 });
    expect(events.operations.every((o: any) => o.kind === "event")).toBe(true);
    expect(events).toMatchObject({ returned: 3, truncated: true, next_offset: 3 });
    expect(events.note).toContain("offset=3");
    const http: any = await listOperations(source, { kind: "http", domain: "commerce" });
    expect(http.operations.every((o: any) => o.kind === "http")).toBe(true);
    expect(new Set(http.operations.map((o: any) => o.service))).toEqual(new Set(["orders", "fulfilment"]));
    await expect(listOperations(source, { kind: "grpc" })).rejects.toThrow(/http .* or event/);
  });

  // -- get_operation, for an event -----------------------------------------

  test("get_operation resolves an event operation: the channel, its message, who listens", async () => {
    const out: any = await getOperation(source, { service: "orders", operation_id: "publish_order_placed_v2" });
    expect(out).toMatchObject({
      service: "orders",
      kind: "event",
      artifact: "contracts/asyncapi.v4.yaml",
      authority: "contract of record",
      action: "send",
      channel: "orders.placed.v2",
      refs_resolved: true,
      consumed_by: ["fulfilment", "notifications", "payments"],
    });
    expect(out.messages).toHaveLength(1);
    expect(out.messages[0].name).toBe("order_placed_v2");
    expect(out.messages[0].payload.properties.data.properties.total_pence).toEqual({ type: "integer", minimum: 0 });
    expect(JSON.stringify(out)).not.toContain("$ref");
  });

  test("a receive operation says who sends, and the listing has both kinds", async () => {
    const out: any = await getOperation(source, { service: "orders", operation_id: "receive_payment_settled_v2" });
    expect(out).toMatchObject({ action: "receive", channel: "payments.settled.v2", produced_by: ["payments"] });
    expect("consumed_by" in out).toBe(false);
    const index: any = await getOperation(source, { service: "orders" });
    expect(index.operations.map((o: any) => [o.kind, o.operation_id])).toEqual([
      ["http", "place_order_v5"],
      ["http", "get_order_v5"],
      ["event", "publish_order_placed_v2"],
      ["event", "publish_order_cancelled_v2"],
      ["event", "receive_payment_settled_v2"],
    ]);
  });

  test("a service with events only lists them, and a tight budget keeps the refs", async () => {
    const index: any = await getOperation(source, { service: "payments" });
    expect(index.operations.map((o: any) => o.operation_id)).toEqual([
      "publish_payment_settled_v2",
      "receive_order_placed_v2",
    ]);
    const tight: any = await getOperation(source, {
      service: "orders",
      operation_id: "publish_order_placed_v2",
      max_bytes: 300,
    });
    expect(tight).toMatchObject({ refs_resolved: false, truncated: true });
    expect(tight.note).toContain("get_message_schema");
  });

  // -- concepts -------------------------------------------------------------

  test("list_concepts is each concept in a sentence, and narrows to a domain", async () => {
    const out: any = await listConcepts(source);
    expect(out.present).toBe(true);
    expect(out.concepts.map((c: any) => c.concept)).toEqual([
      "commerce/customer",
      "commerce/order",
      "commerce/shipment",
      "payments/payment",
    ]);
    expect(out.concepts[1]).toEqual({
      concept: "commerce/order",
      domain: "commerce",
      name: "order",
      title: "Order",
      definition: "A customer's request for goods at a price, accepted by Orders.",
      owner: "orders",
      identified_by: "order_id",
      rules: 2,
    });
    expect(out.concepts[0].external).toBe(true);
    const one: any = await listConcepts(source, "payments");
    expect(one.concepts.map((c: any) => c.name)).toEqual(["payment"]);
    await expect(listConcepts(source, "nope")).rejects.toThrow(/Domains with concepts: \['commerce', 'payments'\]/);
  });

  test("get_concept answers what a thing is, by its reference, its name or its title", async () => {
    const out: any = await getConcept(source, "commerce/order");
    expect(out).toMatchObject({
      concept: "commerce/order",
      owner: "orders",
      identified_by: "order_id",
      team: { name: "team-commerce" },
      path: "concepts/commerce.yaml",
    });
    expect(out.rules.map((r: any) => r.id)).toEqual(["commerce.order.event-with-order", "commerce.order.at-least-one-line"]);
    expect(out.represented_by).toContainEqual({
      service: "orders",
      path: "contracts/openapi.v5.yaml",
      pointer: "/components/schemas/Order",
    });
    expect(out.next).toContain("impact(concept='commerce/order')");
    expect(((await getConcept(source, "order")) as any).concept).toBe("commerce/order");
    expect(((await getConcept(source, "Customer")) as any).concept).toBe("commerce/customer");
    await expect(getConcept(source, "invoice")).rejects.toThrow(/No concept 'invoice'\. Concepts: \['commerce\/customer'/);
  });

  // -- validate_payload -----------------------------------------------------

  const line = { sku: "MUG-1", quantity: 1, unit_price_pence: 900 };
  const customer = "7d0e3f0c-4f0f-4a43-9a43-6f3b1f1e1d11";

  test("validate_payload checks a request body against its operation", async () => {
    const good: any = await validatePayload(source, {
      service: "orders",
      operation_id: "place_order_v5",
      payload: { customer_id: customer, lines: [line] },
    });
    expect(good).toMatchObject({
      operation_id: "place_order_v5",
      checked: "request body",
      source: "openapi",
      path: "contracts/openapi.v5.yaml",
      valid: true,
      errors: [],
    });
    expect("message" in good).toBe(false);
    const bad: any = await validatePayload(source, {
      service: "orders",
      operation_id: "place_order_v5",
      payload: { customer_id: customer },
    });
    expect(bad.valid).toBe(false);
    expect(bad.errors).toEqual([{ path: "/", message: 'Instance does not have required property "lines".' }]);
  });

  test("validate_payload checks a response by its status, and an event by its operation", async () => {
    const response: any = await validatePayload(source, {
      service: "orders",
      operation_id: "place_order_v5",
      response: 201,
      payload: {},
    });
    expect(response).toMatchObject({ checked: "response 201", valid: false });
    expect(response.errors.map((e: any) => e.message)).toContain('Instance does not have required property "order_id".');
    const event: any = await validatePayload(source, {
      service: "orders",
      operation_id: "publish_order_placed_v2",
      payload: {},
    });
    expect(event).toMatchObject({ checked: "message order_placed_v2", source: "asyncapi", valid: false });
  });

  test("validate_payload says what an operation has when asked for what it has not", async () => {
    const ask = (args: object) => validatePayload(source, { service: "orders", payload: {}, ...args } as any);
    await expect(ask({ operation_id: "get_order_v5" })).rejects.toThrow(
      /takes no JSON request body.*response=<status>: \['200', '400', '404'\]/,
    );
    await expect(ask({ operation_id: "place_order_v5", response: "418" })).rejects.toThrow(
      /declares no response '418'\. Responses: \[/,
    );
    await expect(ask({ operation_id: "publish_order_placed_v2", response: "200" })).rejects.toThrow(/event operation/);
    await expect(ask({ operation_id: "nope" })).rejects.toThrow(/No operation 'nope' on 'orders'\. Operations: .*place_order_v5/);
    await expect(ask({})).rejects.toThrow(/Pass message=.*or operation_id=/);
    await expect(ask({ message: "Order", operation_id: "place_order_v5" })).rejects.toThrow(/not both/);
    await expect(ask({ message: "Order", response: "200" })).rejects.toThrow(/response= goes with operation_id=/);
  });

  test("a payload wrong in thousands of places gets the first errors and a count", async () => {
    const out: any = await validatePayload(source, {
      service: "orders",
      message: "PlaceOrderRequest",
      payload: { customer_id: customer, lines: Array.from({ length: 5000 }, () => ({ bad: 1 })) },
    });
    expect(out.valid).toBe(false);
    expect(out.errors).toHaveLength(MAX_ERRORS);
    expect(out.error_count).toBeGreaterThan(5000);
    expect(out.errors_truncated).toBe(true);
    expect(out.note).toContain(`The first ${MAX_ERRORS} of`);
    expect(JSON.stringify(out).length).toBeLessThan(10_000);
  });

  test("a payload too large to list every error in is still answered", async () => {
    const out: any = await validatePayload(source, {
      service: "orders",
      message: "PlaceOrderRequest",
      payload: { customer_id: customer, lines: Array.from({ length: 200_000 }, () => ({ bad: 1 })) },
    });
    expect(out.valid).toBe(false);
    expect(out.errors.length).toBeGreaterThan(0);
    expect(out.errors_truncated).toBe(true);
    expect(out.note).toContain("too large");
  });

  // -- search_specs ---------------------------------------------------------

  test("search finds a client: the thing itself, and the lines of its journeys", async () => {
    const out: any = await searchSpecs(source, { query: "storefront" });
    expect(out.entities).toEqual([
      {
        kind: "client",
        name: "storefront",
        title: "Storefront",
        summary: expect.stringContaining("web shop"),
        see: "get_client",
      },
    ]);
    const journey = out.hits.find((h: any) => h.kind === "journey");
    expect(journey).toMatchObject({ client: "storefront", path: "features/buy-and-follow-an-order.feature", see: "get_client" });
    expect("service" in journey).toBe(false);
  });

  test("search finds teams, domains and external systems, each with the tool that describes it", async () => {
    const team: any = await searchSpecs(source, { query: "what is the commerce team" });
    expect(team.ignored_words).toEqual(["what", "is", "the"]);
    expect(team.terms).toEqual(["commerce", "team"]);
    // The one both words name, not every team and not the domain.
    expect(team.entities.map((e: any) => [e.kind, e.name, e.see])).toEqual([["team", "team-commerce", "get_team"]]);
    const payments: any = await searchSpecs(source, { query: "payments" });
    expect(payments.entities.map((e: any) => [e.kind, e.name])).toEqual([
      ["team", "team-payments"],
      ["domain", "payments"],
    ]);
    const outside: any = await searchSpecs(source, { query: "card provider" });
    expect(outside.entities).toEqual([
      {
        kind: "external",
        name: "card-provider",
        title: "Card provider",
        summary: "Takes card payments and says how each one went.",
        see: "get_system",
      },
    ]);
    const only: any = await searchSpecs(source, { query: "payments", kind: "domain" });
    expect(only.entities.map((e: any) => e.kind)).toEqual(["domain"]);
    expect(only.hits).toEqual([]);
  });

  test("a search within one service, or for something nobody is named, has no entities", async () => {
    expect("entities" in ((await searchSpecs(source, { query: "payments", service: "orders" })) as object)).toBe(false);
    expect("entities" in ((await searchSpecs(source, { query: "total_pence" })) as object)).toBe(false);
  });

  test("a word matches where a word starts with it, and 'it' is not in every title", async () => {
    const out: any = await searchSpecs(source, { query: "follows it until" });
    expect(out.terms).toEqual(["follows", "until"]);
    expect(out.ignored_words).toEqual(["it"]);
    expect(out.hits.some((h: any) => /^title:/.test(h.text))).toBe(false);
    for (const h of out.hits) expect(h.text.toLowerCase()).toMatch(/\bfollows|\buntil/);
    // The start of a word, so a plural and a compound are found.
    const order: any = await searchSpecs(source, { query: "order", service: "orders", kind: "asyncapi" });
    expect(order.hits.some((h: any) => h.text.includes("orders.placed.v2"))).toBe(true);
    expect(order.hits.some((h: any) => h.text.includes("order_placed_v2"))).toBe(true);
    // Not the middle of one.
    const mid: any = await searchSpecs(source, { query: "laced" });
    expect(mid.total_matches).toBe(0);
    // A question of such words only is searched for as it is asked.
    const stop: any = await searchSpecs(source, { query: "what is it" });
    expect(stop.terms).toEqual(["what", "is", "it"]);
    expect("ignored_words" in stop).toBe(false);
  });

  test("a hit in a manifest says which tool reads it, and carries no pointer to pass to get_artifact", async () => {
    const out: any = await searchSpecs(source, { query: "team-commerce", kind: "manifest" });
    expect(out.returned).toBeGreaterThan(0);
    for (const h of out.hits) {
      expect(h.see).toBe("get_service");
      expect("pointer" in h).toBe(false);
    }
    const artifact: any = await searchSpecs(source, { query: "total_pence", kind: "asyncapi", service: "orders" });
    expect(artifact.hits.every((h: any) => typeof h.pointer === "string" && !("see" in h))).toBe(true);
  });
});

describe("the page's tools", () => {
  test("the four new tools are called the same way there", async () => {
    const tools = createTools(bundle);
    for (const name of ["list_channels", "list_operations", "list_concepts", "get_concept"]) {
      expect(tools.names).toContain(name);
    }
    const channels: any = await tools.call("list_channels", { service: "orders", domain: "" });
    expect(channels.ok && channels.result.total).toBe(3);
    const concept: any = await tools.call("get_concept", { concept: "commerce/shipment" });
    expect(concept.ok && concept.result.owner).toBe("fulfilment");
    const check: any = await tools.call("validate_payload", {
      service: "orders",
      operation_id: "place_order_v5",
      message: "",
      payload: "{}",
    });
    expect(check.ok && check.result.checked).toBe("request body");
  });
});

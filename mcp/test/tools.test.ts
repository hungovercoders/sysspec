/** The context-efficiency contract of the seven spec tools.
 *
 * Every test runs twice: against the filesystem source (stdio / node HTTP)
 * and against a bundle built from the same tree (the data path bundled
 * deployments use).
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, test } from "vitest";
import { getDataContract, getOperation, impact, validatePayload } from "../src/contracts.js";
import {
  getAcceptanceCriteria,
  getArtifact,
  getMessageSchema,
  getService,
  getSystem,
  getTeam,
  listServices,
  listClients,
  getClient,
  listDomains,
  getDomain,
  listTeams,
  searchSpecs,
  traceChannel,
} from "../src/core.js";
import { BundledSpecSource, SpecsBundle, splitBundle } from "../src/source/bundle.js";
import { FsSpecSource } from "../src/source/fs.js";
import { SpecSource } from "../src/source/types.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const specsDir = path.join(repoRoot, "specs");

const sources: [string, () => SpecSource][] = [
  ["fs", () => new FsSpecSource(specsDir)],
  [
    "bundle",
    () => {
      const bundlePath = path.join(here, "..", "src", "generated", "specs-bundle.json");
      execFileSync(process.execPath, [path.join(here, "..", "scripts", "bundle-specs.mjs")], {
        env: { ...process.env, SPECS_DIR: specsDir },
      });
      return new BundledSpecSource(JSON.parse(readFileSync(bundlePath, "utf-8")) as SpecsBundle);
    },
  ],
  [
    // The same bundle as the catalog's page reads it: an index, and a
    // part for each service read when a call needs a file in it.
    "bundle in parts",
    () => {
      const bundlePath = path.join(here, "..", "src", "generated", "specs-bundle.json");
      const { index, parts } = splitBundle(JSON.parse(readFileSync(bundlePath, "utf-8")) as SpecsBundle, 1);
      return new BundledSpecSource(index, async (part) => parts[part]);
    },
  ],
];

describe.each(sources)("%s source", (_label, makeSource) => {
  let source: SpecSource;
  beforeAll(() => {
    source = makeSource();
  });

  // -- get_artifact ---------------------------------------------------------

  test("get_artifact_full_content_by_default", async () => {
    const out: any = await getArtifact(source, {
      service: "orders",
      path: "contracts/openapi.v5.yaml",
    });
    expect(out.authority).toBe("contract of record");
    expect(out.truncated).toBe(false);
    expect(out.section).toBeNull();
    expect(out.content).toContain("openapi");
    expect(out.total_bytes).toBe(new TextEncoder().encode(out.content).length);
  });

  test("get_artifact_section_returns_subtree_only", async () => {
    const out: any = await getArtifact(source, {
      service: "orders",
      path: "contracts/openapi.v5.yaml",
      section: "/components/schemas/Order",
    });
    expect(out.section).toBe("/components/schemas/Order");
    expect(out.content).toContain("order_id");
    expect(out.content).not.toContain("openapi:"); // not the whole document
  });

  test("get_artifact_bad_section_lists_available_keys", async () => {
    await expect(
      getArtifact(source, {
        service: "orders",
        path: "contracts/openapi.v5.yaml",
        section: "/components/schemas/Nope",
      }),
    ).rejects.toThrow(/Available there/);
  });

  test("get_artifact_truncates_honestly", async () => {
    const out: any = await getArtifact(source, {
      service: "orders",
      path: "contracts/openapi.v5.yaml",
      max_bytes: 200,
    });
    expect(out.truncated).toBe(true);
    expect(new TextEncoder().encode(out.content).length).toBeLessThanOrEqual(200);
    expect(out.total_bytes).toBeGreaterThan(200);
    expect(out.note).toContain("section=");
  });

  test("get_artifact_section_rejected_for_features", async () => {
    await expect(
      getArtifact(source, {
        service: "orders",
        path: "features/place-order.feature",
        section: "/anything",
      }),
    ).rejects.toThrow(/get_acceptance_criteria/);
  });

  // -- get_message_schema ---------------------------------------------------

  test("get_message_schema_lists_names_without_bodies", async () => {
    const out: any = await getMessageSchema(source, "orders");
    const names = out.messages.map((m: any) => m.name);
    expect(names).toContain("order_placed_v2");
    expect(out.schemas.length, "expected OpenAPI component schemas to be listed").toBeGreaterThan(0);
    expect(out).not.toHaveProperty("payload");
  });

  test("get_message_schema_asyncapi_hit", async () => {
    const out: any = await getMessageSchema(source, "orders", "order_placed_v2");
    expect(out.source).toBe("asyncapi");
    expect(out.payload).toBeTruthy();
  });

  test("get_message_schema_openapi_fallback", async () => {
    const index: any = await getMessageSchema(source, "orders");
    const schemaName = index.schemas[0].name;
    const out: any = await getMessageSchema(source, "orders", schemaName);
    expect(out.source).toBe("openapi");
    expect(out.payload).toBeTruthy();
  });

  test("get_message_schema_miss_lists_names", async () => {
    await expect(getMessageSchema(source, "orders", "NoSuchThing")).rejects.toThrow(/order_placed_v2/);
  });

  // -- get_acceptance_criteria ----------------------------------------------

  test("acceptance_criteria_names_only_has_no_gherkin", async () => {
    const out: any = await getAcceptanceCriteria(source, { service: "orders", names_only: true });
    expect(out.truncated).toBe(false);
    for (const feature of out.features) {
      expect(feature.scenarios.length).toBeGreaterThan(0);
      expect(feature).not.toHaveProperty("gherkin");
    }
  });

  test("acceptance_criteria_scenario_filter_includes_header", async () => {
    const index: any = await getAcceptanceCriteria(source, { service: "orders", names_only: true });
    const firstScenario = index.features[0].scenarios[0];
    const out: any = await getAcceptanceCriteria(source, {
      service: "orders",
      scenario: firstScenario,
    });
    const feature = out.features[0];
    expect(feature.header.trimStart()).toMatch(/^(@|#|Feature:)/);
    expect(feature.matched.some((m: any) => m.name.includes(firstScenario))).toBe(true);
    expect(feature.total_scenarios).toBeGreaterThanOrEqual(feature.matched.length);
  });

  test("acceptance_criteria_scenario_miss_lists_scenarios", async () => {
    await expect(
      getAcceptanceCriteria(source, { service: "orders", scenario: "zzz-no-such-scenario" }),
    ).rejects.toThrow(/Scenarios:/);
  });

  test("acceptance_criteria_path_filter", async () => {
    const out: any = await getAcceptanceCriteria(source, {
      service: "orders",
      path: "features/place-order.feature",
    });
    expect(out.features.map((f: any) => f.path)).toEqual(["features/place-order.feature"]);
    expect(out.features[0].gherkin).toContain("Feature");
  });

  test("acceptance_criteria_unknown_path_raises", async () => {
    await expect(
      getAcceptanceCriteria(source, { service: "orders", path: "features/nope.feature" }),
    ).rejects.toThrow(/not declared/);
  });

  test("acceptance_criteria_budget_degrades_to_index", async () => {
    const index: any = await getAcceptanceCriteria(source, { service: "orders", names_only: true });
    // Room for the first file's scenario index, not for any Gherkin body.
    const max_bytes = new TextEncoder().encode(JSON.stringify(index.features[0].scenarios)).length;
    const out: any = await getAcceptanceCriteria(source, { service: "orders", max_bytes });
    expect(out.truncated).toBe(true);
    expect(out.features[0].gherkin_omitted).toBe(true);
    expect(out.features[0].scenarios.length).toBeGreaterThan(0);
    expect(out.note).toContain("path=");
  });

  test("acceptance_criteria_scenario_filter_respects_budget", async () => {
    const index: any = await getAcceptanceCriteria(source, { service: "orders", names_only: true });
    const out: any = await getAcceptanceCriteria(source, {
      service: "orders",
      scenario: index.features[0].scenarios[0],
      max_bytes: 10,
    });
    expect(out.truncated).toBe(true);
    // Not even the name fits in 10 bytes: the match is counted, not sent.
    expect(out.features[0].matched).toEqual([]);
    expect(out.features[0].unlisted_matches).toBeGreaterThan(0);
    // The header spends the budget too: one that does not fit is not sent.
    expect(out.features[0].header_omitted).toBe(true);
    expect(out.features[0]).not.toHaveProperty("header");
  });

  test("acceptance_criteria_scenario_mode_never_sends_past_max_bytes", async () => {
    const index: any = await getAcceptanceCriteria(source, { service: "orders", names_only: true });
    const full: any = await getAcceptanceCriteria(source, {
      service: "orders",
      scenario: index.features[0].scenarios[0],
    });
    const headerBytes = new TextEncoder().encode(full.features[0].header).length;
    // Less than the header alone: the old code sent it anyway.
    const max_bytes = headerBytes - 1;
    const out: any = await getAcceptanceCriteria(source, {
      service: "orders",
      scenario: index.features[0].scenarios[0],
      max_bytes,
    });
    const bytes = (t: string) => new TextEncoder().encode(t).length;
    let sent = 0;
    for (const f of out.features) {
      sent += bytes(f.header ?? "");
      for (const r of f.rules ?? []) sent += bytes(r);
      for (const m of f.matched) sent += bytes(m.name) + bytes(m.gherkin ?? "");
    }
    expect(sent).toBeLessThanOrEqual(max_bytes);
    expect(out.truncated).toBe(true);
  });

  test("acceptance_criteria_names_only_respects_budget", async () => {
    const out: any = await getAcceptanceCriteria(source, {
      service: "orders",
      names_only: true,
      max_bytes: 5,
    });
    expect(out.truncated).toBe(true);
    expect(out.features[0].names_omitted).toBe(true);
    expect(out.features[0].scenario_count).toBeGreaterThan(0);
  });

  test("get_artifact_section_ignores_inherited_properties", async () => {
    await expect(
      getArtifact(source, {
        service: "orders",
        path: "contracts/asyncapi.v4.yaml",
        section: "/constructor",
      }),
    ).rejects.toThrow(/'constructor' not found/);
  });

  // -- system and versions ----------------------------------------------------

  test("get_system_describes_the_suite", async () => {
    const out: any = await getSystem(source);
    expect(out.present).toBe(true);
    expect(out.name).toBe("sysspec-demo");
    expect(out.org).toBe("com.hungovercoders");
    expect(out.service_count).toBe(4);
  });

  test("service_listings_carry_the_pinned_version", async () => {
    const list: any[] = ((await listServices(source)) as any).services;
    for (const svc of list) expect(svc.version).toMatch(/^\d+\.\d+\.\d+$/);
    const orders: any = await getService(source, "orders");
    expect(orders.version).toBe(list.find((s) => s.name === "orders").version);
  });

  test("get_service_lists_slos_and_an_operation_answers_for_those_naming_it", async () => {
    const orders: any = await getService(source, "orders");
    expect(orders.slos.map((s: any) => [s.name, s.about, s.operations])).toEqual([
      ["availability", "service", []],
      ["place-order-v5-latency", "operation", ["place_order_v5"]],
    ]);
    expect(orders.slos[0].objectives[0].target).toBe(0.999);
    expect(orders.slos[1].objectives[0]).toMatchObject({ op: "lte", value: 500, target: 0.99 });
    expect(orders.artifacts.filter((a: any) => a.kind === "slo").every((a: any) => a.gated)).toBe(true);
    expect((await getService(source, "payments") as any).slos).toEqual([]);

    const place: any = await impact(source, { service: "orders", operation: "place_order_v5" });
    expect(place.slos.map((s: any) => s.name)).toEqual(["availability", "place-order-v5-latency"]);
    const get: any = await impact(source, { service: "orders", operation: "get_order_v5" });
    expect(get.slos.map((s: any) => s.name)).toEqual(["availability"]);
  });

  // -- get_operation --------------------------------------------------------

  test("get_operation_indexes_then_resolves_refs", async () => {
    const index: any = await getOperation(source, { service: "orders" });
    const ids = index.operations.map((o: any) => o.operation_id);
    expect(ids).toEqual(expect.arrayContaining(["place_order_v5", "get_order_v5"]));

    const out: any = await getOperation(source, { service: "orders", operation_id: "place_order_v5" });
    expect(out.method).toBe("POST");
    expect(out.route).toBe("/v5/orders");
    // path is an artifact's path, here as everywhere.
    expect(out.path).toBe("contracts/openapi.v5.yaml");
    expect(out.refs_resolved).toBe(true);
    expect(JSON.stringify(out.operation)).not.toContain('"$ref"');

    const byRoute: any = await getOperation(source, { service: "orders", method: "get", path: "/v5/orders/{order_id}" });
    expect(byRoute.operation_id).toBe("get_order_v5");
  });

  test("get_operation_miss_lists_operations_and_budget_keeps_refs", async () => {
    await expect(getOperation(source, { service: "orders", operation_id: "nope" })).rejects.toThrow(
      /Operations: .*place_order_v5/,
    );
    await expect(getOperation(source, { service: "orders", operation_id: "nope" })).rejects.toThrow(
      /send orders\.placed\.v2 \(publish_order_placed_v2\)/,
    );
    await expect(getOperation(source, { service: "orders", method: "GET" })).rejects.toThrow(/go together/);
    const tight: any = await getOperation(source, { service: "orders", operation_id: "place_order_v5", max_bytes: 50 });
    expect(tight.refs_resolved).toBe(false);
    expect(tight.truncated).toBe(true);
  });

  // -- get_data_contract ----------------------------------------------------

  test("get_data_contract_index_contract_and_table", async () => {
    const index: any = await getDataContract(source, { service: "orders" });
    expect(index.contracts[0].tables.map((t: any) => t.name)).toContain("order_placed_events");

    const contract: any = await getDataContract(source, {
      service: "orders",
      path: index.contracts[0].path,
    });
    expect(contract.context.verifiedStatements.length).toBeGreaterThan(0);

    const table: any = await getDataContract(source, { service: "orders", table: "order_cancelled_events" });
    expect(table.columns.map((c: any) => c.name)).toContain("order_id");
    expect(table.relationships[0].to).toBe("order_placed_events.order_id");
    const reason = table.columns.find((c: any) => c.name === "reason");
    expect(reason?.enum?.length).toBeGreaterThan(0);
  });

  test("get_data_contract_miss_lists_tables", async () => {
    await expect(getDataContract(source, { service: "orders", table: "nope" })).rejects.toThrow(
      /Tables: .*order_placed_events/,
    );
  });

  // -- impact ---------------------------------------------------------------

  test("impact_of_a_message_reaches_consumers_features_and_records", async () => {
    const out: any = await impact(source, { service: "orders", message: "order_placed_v2" });
    expect(out.channels).toEqual([
      {
        address: "orders.placed.v2",
        produced_by: ["orders"],
        consumed_by: ["fulfilment", "notifications", "payments"],
        consumed_by_clients: [],
      },
    ]);
    expect(out.consumers).toEqual(["fulfilment", "notifications", "payments"]);
    expect(out.features.map((f: any) => f.service)).toEqual(expect.arrayContaining(["orders"]));
    expect(out.data_contracts.some((d: any) => d.service === "orders")).toBe(true);
    expect(out.note).toContain("payments");
  });

  test("impact_of_an_operation_lists_exactly_its_tagged_scenarios", async () => {
    const http: any = await impact(source, { service: "orders", operation: "get_order_v5" });
    expect(http).toMatchObject({
      operation_id: "get_order_v5",
      kind: "http",
      method: "GET",
      route: "/v5/orders/{order_id}",
      path: "contracts/openapi.v5.yaml",
    });
    expect(http.scenarios).toEqual([
      {
        path: "features/place-order.feature",
        scenarios: [
          "An order can be fetched by its id",
          "An unknown order is not found",
          "Fetching with an order_id that is not a UUID is refused",
        ],
      },
    ]);
    const event: any = await impact(source, { service: "orders", operation: "publish_order_placed_v2" });
    expect(event).toMatchObject({
      kind: "event",
      action: "send",
      address: "orders.placed.v2",
      messages: ["order_placed_v2"],
      consumed_by: ["fulfilment", "notifications", "payments"],
    });
    expect(event.scenarios[0].scenarios).toContain("Order events are CloudEvents envelopes");
    expect(event.scenarios[0].scenarios).not.toContain("An unknown order is not found");
    await expect(impact(source, { service: "orders", operation: "nope_v1" })).rejects.toThrow(
      /No operation 'nope_v1'.*get_order_v5/,
    );
    await expect(impact(source, { service: "orders", operation: "get_order_v5", message: "x" })).rejects.toThrow(
      /exactly one/,
    );
  });

  test("impact_of_a_message_names_its_operations_and_their_scenarios", async () => {
    const out: any = await impact(source, { service: "orders", message: "order_cancelled_v2" });
    expect(out.operations).toEqual(["publish_order_cancelled_v2"]);
    expect(out.scenarios[0].scenarios).toEqual([
      "Cancellation is a CloudEvents envelope too",
      "An order is only cancelled for a declared reason",
    ]);
  });

  test("get_acceptance_criteria_by_operation_is_exact", async () => {
    const out: any = await getAcceptanceCriteria(source, { service: "orders", operation: "get_order_v5" });
    expect(out.features).toHaveLength(1);
    expect(out.features[0].matched.map((m: any) => m.name)).toEqual([
      "An order can be fetched by its id",
      "An unknown order is not found",
      "Fetching with an order_id that is not a UUID is refused",
    ]);
    expect(out.features[0].matched[0].operations).toEqual(["get_order_v5"]);
    const names: any = await getAcceptanceCriteria(source, {
      service: "orders",
      operation: "get_order_v5",
      names_only: true,
    });
    expect(names.features[0].scenarios).toHaveLength(3);
    const narrowed: any = await getAcceptanceCriteria(source, {
      service: "orders",
      operation: "get_order_v5",
      scenario: "unknown",
    });
    expect(narrowed.features[0].matched.map((m: any) => m.name)).toEqual(["An unknown order is not found"]);
    await expect(
      getAcceptanceCriteria(source, { service: "orders", operation: "nope_v1" }),
    ).rejects.toThrow(/No scenario tagged @operation:nope_v1.*place_order_v5/);
  });

  test("impact_of_a_column_follows_odcs_relationships_across_services", async () => {
    const out: any = await impact(source, { service: "orders", column: "order_placed_events.order_id" });
    const found = out.relationships.map((r: any) => `${r.service}:${r.id}`);
    expect(found).toEqual(
      expect.arrayContaining(["orders:cancellation_of_order", "payments:settles_order"]),
    );
    await expect(impact(source, { service: "orders", column: "order_placed_events.nope" })).rejects.toThrow(
      /No column/,
    );
    await expect(impact(source, { service: "orders" })).rejects.toThrow(/exactly one/);
  });

  // -- validate_payload -----------------------------------------------------

  test("validate_payload_accepts_a_valid_event_and_names_each_fault", async () => {
    const good = {
      specversion: "1.0",
      id: "3f1b8a1e-2c3d-4e5f-8a9b-0c1d2e3f4a5b",
      source: "/orders",
      type: "com.hungovercoders.orders.placed.v2",
      subject: "3f1b8a1e-2c3d-4e5f-8a9b-0c1d2e3f4a5c",
      time: "2026-01-01T00:00:00Z",
      datacontenttype: "application/json",
      data: {
        order_id: "3f1b8a1e-2c3d-4e5f-8a9b-0c1d2e3f4a5c",
        customer_id: "3f1b8a1e-2c3d-4e5f-8a9b-0c1d2e3f4a5d",
        placed_at: "2026-01-01T00:00:00Z",
        total_pence: 1200,
      },
    };
    const ok: any = await validatePayload(source, { service: "orders", message: "order_placed_v2", payload: good });
    expect(ok).toMatchObject({ valid: true, errors: [], source: "asyncapi" });

    const bad = { ...good, data: { ...good.data, total_pence: -1, surprise: true } };
    const out: any = await validatePayload(source, {
      service: "orders",
      message: "order_placed_v2",
      payload: JSON.stringify(bad),
    });
    expect(out.valid).toBe(false);
    expect(out.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/data/total_pence" }),
        expect.objectContaining({ path: "/data/surprise", message: expect.stringContaining("unexpected property") }),
      ]),
    );
    // A declared property that failed is not also reported as "additional".
    expect(out.errors.filter((e: any) => e.path === "/data/total_pence")).toHaveLength(1);
  });

  test("validate_payload_miss_and_bad_json", async () => {
    await expect(
      validatePayload(source, { service: "orders", message: "Nope", payload: {} }),
    ).rejects.toThrow(/Known: .*order_placed_v2/);
    await expect(
      validatePayload(source, { service: "orders", message: "order_placed_v2", payload: "{not json" }),
    ).rejects.toThrow(/not valid JSON/);
  });

  // -- clients --------------------------------------------------------------

  test("list_clients_names_what_uses_the_system", async () => {
    const out: any = await listClients(source);
    expect(out.present).toBe(true);
    expect(out.clients).toEqual([
      {
        name: "storefront",
        title: "Storefront",
        version: "1.0.0",
        type: "ui",
        owner: "team-commerce",
        domain: "commerce",
        summary: "The web shop where customers place an order and follow it afterwards, until it is paid for and on its way.",
        uses: ["fulfilment", "orders"],
      },
    ]);
  });

  test("get_client_lists_everything_it_uses_and_who_is_behind_it", async () => {
    const out: any = await getClient(source, "storefront");
    expect(out.calls).toEqual([
      { service: "orders", operation: "place_order_v5" },
      { service: "orders", operation: "get_order_v5" },
      { service: "fulfilment", operation: "get_shipment_v1" },
    ]);
    expect(out.depends_on).toEqual(["fulfilment", "orders"]);
    // Its own release, which its repository pins.
    expect(out.version).toBe("1.0.0");
    expect(out.note).toContain("released as storefront/v1.0.0");
    expect(out.team.name).toBe("team-commerce");
    expect(out.talk_to.map((t: any) => [t.service, t.team.name])).toEqual([
      ["fulfilment", "team-commerce"],
      ["orders", "team-commerce"],
    ]);
    await expect(getClient(source, "nope")).rejects.toThrow(/No client 'nope'. Clients: \['storefront'\]/);
  });

  test("get_client_lists_its_journeys_by_scenario_and_gives_one_in_full", async () => {
    const out: any = await getClient(source, "storefront");
    expect(out.journeys).toEqual([
      {
        path: "features/buy-and-follow-an-order.feature",
        version: "1.2.0",
        summary: "A customer places an order and follows it until it is paid and shipped.",
        scenarios: [
          { name: "A customer places an order and sees it was taken", operations: ["place_order_v5", "get_order_v5"] },
          { name: "The customer sees the order paid once the payment settles", operations: ["place_order_v5", "get_order_v5"] },
          { name: "The customer sees the order shipped, with how to track it", operations: ["get_order_v5", "get_shipment_v1"] },
          { name: "An order that has not shipped yet says so", operations: ["get_order_v5", "get_shipment_v1"] },
          { name: "An order that does not exist is not shown", operations: ["get_order_v5"] },
        ],
      },
    ]);
    const one: any = await getClient(source, "storefront", "features/buy-and-follow-an-order.feature");
    expect(one).toMatchObject({ client: "storefront", version: "1.2.0", gated: true });
    expect(one.gherkin).toContain("Feature: Buying something and following the order");
    expect(one.scenarios).toHaveLength(5);
    await expect(getClient(source, "storefront", "features/nope.feature")).rejects.toThrow(
      /No journey 'features\/nope.feature' on 'storefront'. Journeys: \['features\/buy-and-follow-an-order.feature'\]/,
    );
  });

  test("a_change_to_an_operation_reaches_the_journeys_that_take_it", async () => {
    const out: any = await impact(source, { service: "orders", operation: "place_order_v5" });
    expect(out.journeys).toEqual([
      {
        client: "storefront",
        path: "features/buy-and-follow-an-order.feature",
        scenarios: [
          "A customer places an order and sees it was taken",
          "The customer sees the order paid once the payment settles",
        ],
      },
    ]);
    const none: any = await impact(source, { service: "fulfilment", operation: "ship_order_v1" });
    expect(none.journeys).toEqual([]);
    const shipment: any = await impact(source, { service: "fulfilment", operation: "get_shipment_v1" });
    expect(shipment.called_by_clients).toEqual(["storefront"]);
    expect(shipment.journeys[0].scenarios).toEqual([
      "The customer sees the order shipped, with how to track it",
      "An order that has not shipped yet says so",
    ]);
  });

  test("a_change_to_an_operation_reaches_the_clients_that_call_it", async () => {
    const out: any = await impact(source, { service: "orders", operation: "place_order_v5" });
    expect(out.called_by).toEqual([]);
    expect(out.called_by_clients).toEqual(["storefront"]);
    expect(out.talk_to).toEqual([
      {
        client: "storefront",
        team: {
          name: "team-commerce",
          title: "Commerce",
          contacts: [{ kind: "email", address: "team-commerce@hungovercoders.com" }],
        },
      },
    ]);
    const op: any = await getOperation(source, { service: "orders", operation_id: "get_order_v5" });
    expect(op.called_by_clients).toEqual(["storefront"]);
  });

  test("a_service_team_and_domain_each_name_their_clients", async () => {
    expect(((await getService(source, "orders")) as any).clients).toEqual(["storefront"]);
    expect(((await getService(source, "payments")) as any).clients).toEqual([]);
    expect(((await getTeam(source, "team-commerce")) as any).clients).toEqual(["storefront"]);
    expect(((await getDomain(source, "commerce")) as any).clients).toEqual(["storefront"]);
  });

  // -- domains --------------------------------------------------------------

  test("list_domains_names_each_domain_its_owner_and_its_services", async () => {
    const out: any = await listDomains(source);
    expect(out.present).toBe(true);
    expect(out.domains.map((d: any) => [d.name, d.title, d.owner, d.services])).toEqual([
      ["commerce", "Commerce", "team-commerce", ["fulfilment", "notifications", "orders"]],
      ["payments", "Payments", "team-payments", ["payments"]],
    ]);
    expect(out.domains[0].summary).toMatch(/order/);
  });

  test("get_domain_says_who_owns_it_and_which_domains_are_on_the_far_end", async () => {
    const out: any = await getDomain(source, "commerce");
    expect(out.team.name).toBe("team-commerce");
    expect(out.team.contacts).toEqual([{ kind: "email", address: "team-commerce@hungovercoders.com" }]);
    expect(out.services.map((s: any) => [s.name, s.owner])).toEqual([
      ["fulfilment", "team-commerce"],
      ["notifications", "team-engagement"],
      ["orders", "team-commerce"],
    ]);
    expect(out.consumes).toEqual(["fulfilment.shipped.v1", "orders.placed.v2", "payments.settled.v2"]);
    expect(out.consumed_by_domains).toEqual(["payments"]);
    expect(out.depends_on_domains).toEqual(["payments"]);
  });

  test("get_domain_unknown_lists_the_domains_there_are", async () => {
    await expect(getDomain(source, "comerce")).rejects.toThrow(/No domain 'comerce'. Domains: \['commerce', 'payments'\]/);
  });

  test("a_service_says_which_declared_domain_it_is_in", async () => {
    const payments: any = await getService(source, "payments");
    expect(payments.domain).toBe("payments");
    expect(payments.in_domain).toEqual({ name: "payments", title: "Payments", owner: "team-payments" });
  });

  // -- teams ----------------------------------------------------------------

  test("list_teams_names_each_team_its_contacts_and_what_it_owns", async () => {
    const out: any = await listTeams(source);
    expect(out.present).toBe(true);
    expect(out.teams.map((t: any) => [t.name, t.services])).toEqual([
      ["team-commerce", ["fulfilment", "orders"]],
      ["team-payments", ["payments"]],
      ["team-engagement", ["notifications"]],
    ]);
    expect(out.teams[0].contacts).toEqual([{ kind: "email", address: "team-commerce@hungovercoders.com" }]);
  });

  test("get_team_says_who_is_on_the_far_end_of_its_channels", async () => {
    const out: any = await getTeam(source, "team-commerce");
    expect(out.title).toBe("Commerce");
    expect(out.services.map((s: any) => s.name)).toEqual(["fulfilment", "orders"]);
    expect(out.produces).toContain("orders.placed.v2");
    expect(out.consumes).toEqual(["orders.placed.v2", "payments.settled.v2"]);
    expect(out.consumed_by_teams).toEqual(["team-engagement", "team-payments"]);
    expect(out.depends_on_teams).toEqual(["team-payments"]);
    expect(out.links).toEqual([{ title: "GitHub", url: "https://github.com/hungovercoders" }]);
  });

  test("get_team_unknown_lists_the_teams_there_are", async () => {
    await expect(getTeam(source, "team-nope")).rejects.toThrow(/No team 'team-nope'. Teams: \['team-commerce', 'team-engagement', 'team-payments'\]/);
  });

  test("a_service_and_a_change_both_say_who_to_talk_to", async () => {
    const orders: any = await getService(source, "orders");
    expect(orders.team).toEqual({
      name: "team-commerce",
      title: "Commerce",
      contacts: [{ kind: "email", address: "team-commerce@hungovercoders.com" }],
    });
    const reach: any = await impact(source, { service: "orders", message: "order_placed_v2" });
    expect(reach.consumers).toEqual(["fulfilment", "notifications", "payments"]);
    expect(reach.talk_to.map((t: any) => [t.service, t.team.name])).toEqual([
      ["fulfilment", "team-commerce"],
      ["notifications", "team-engagement"],
      ["payments", "team-payments"],
    ]);
    // A team is the same object wherever an answer names one.
    expect(reach.talk_to[2]).toEqual({
      service: "payments",
      team: {
        name: "team-payments",
        title: "Payments",
        contacts: [{ kind: "email", address: "team-payments@hungovercoders.com" }],
      },
    });
    expect(reach.talk_to[2].team).toEqual(((await getService(source, "payments")) as any).team);
    const trace: any = await traceChannel(source, "orders.placed.v2");
    expect(trace.talk_to.map((t: any) => [t.service, t.team.name])).toEqual([
      ["fulfilment", "team-commerce"],
      ["notifications", "team-engagement"],
      ["orders", "team-commerce"],
      ["payments", "team-payments"],
    ]);
  });

  // -- trace_channel --------------------------------------------------------

  test("trace_channel_known_address", async () => {
    const produces = (await getService(source, "orders") as any).produces;
    const out: any = await traceChannel(source, produces[0]);
    expect(out.produced_by).toEqual(["orders"]);
  });

  test("trace_channel_unknown_address_names_the_channels_there_are", async () => {
    await expect(traceChannel(source, "no.such.channel.v9")).rejects.toThrow(
      /No channel 'no.such.channel.v9'. Channels: \['fulfilment.shipped.v1', 'orders.cancelled.v2', 'orders.placed.v2', 'payments.settled.v2'\]/,
    );
  });

  // -- search_specs ---------------------------------------------------------

  test("search_specs_splits_terms_and_ranks_exact_first", async () => {
    const out: any = await searchSpecs(source, { query: "order placed" });
    expect(out.terms).toEqual(["order", "placed"]);
    const texts = out.hits.map((h: any) => h.text).join("\n");
    expect(texts).toMatch(/order_placed_v2|orders\.placed\.v2/);
    const scores = out.hits.map((h: any) => h.score);
    expect([...scores].sort((a: number, b: number) => b - a)).toEqual(scores);
  });

  test("search_specs_gives_yaml_hits_a_usable_pointer", async () => {
    const out: any = await searchSpecs(source, { query: "total_pence", kind: "asyncapi", service: "orders" });
    const hit = out.hits.find((h: any) => h.pointer?.includes("/properties/total_pence"));
    expect(hit).toBeDefined();
    const section: any = await getArtifact(source, {
      service: "orders",
      path: hit.path,
      section: hit.pointer,
    });
    expect(section.content).toContain("integer");
  });

  test("search_specs_reads_manifests_and_rejects_empty_queries", async () => {
    const out: any = await searchSpecs(source, { query: "team-commerce", kind: "manifest" });
    expect(out.hits.every((h: any) => h.path === "service.yaml")).toBe(true);
    expect(out.returned).toBeGreaterThan(0);
    await expect(searchSpecs(source, { query: "   " })).rejects.toThrow(/must not be empty/);
  });

  test("search_specs_limit_and_truncation_metadata", async () => {
    const out: any = await searchSpecs(source, { query: "the", limit: 1 });
    expect(out.returned).toBe(1);
    expect(out.total_matches).toBeGreaterThan(1);
    expect(out.truncated).toBe(true);
  });

  test("search_specs_service_filter", async () => {
    const out: any = await searchSpecs(source, { query: "order", service: "orders" });
    expect(out.hits.length).toBeGreaterThan(0);
    expect(new Set(out.hits.map((h: any) => h.service))).toEqual(new Set(["orders"]));
    expect(out.truncated).toBe(out.total_matches > out.returned);
  });

  test("search_specs_bad_kind_raises", async () => {
    await expect(searchSpecs(source, { query: "order", kind: "yaml" })).rejects.toThrow(
      /Valid kinds/,
    );
  });

  test("search_specs_unknown_service_raises", async () => {
    await expect(searchSpecs(source, { query: "order", service: "nope" })).rejects.toThrow(
      /No service 'nope'. Services: \['fulfilment', 'notifications', 'orders', 'payments'\]/,
    );
  });

  // -- concepts -------------------------------------------------------------

  test("search_specs_answers_what_a_concept_is_ahead_of_the_hits", async () => {
    const out: any = await searchSpecs(source, { query: "what is a Customer" });
    expect(Object.keys(out).indexOf("concepts")).toBeLessThan(Object.keys(out).indexOf("hits"));
    expect(out.concepts).toEqual([
      {
        concept: "commerce/customer",
        domain: "commerce",
        name: "customer",
        title: "Customer",
        definition:
          "A person or organisation with an account at the shop, who places orders and is told what becomes of them.",
        external: true,
        identified_by: "customer_id",
        path: "concepts/commerce.yaml",
        team: null,
        relationships: [],
        terms: [],
        rules: [],
      },
    ]);
    // Asked as a question, with its question mark, it is the same answer.
    const asked: any = await searchSpecs(source, { query: "What is a Customer?" });
    expect(asked.concepts).toEqual(out.concepts);
    // The line hits are what they were.
    expect(out.hits.length).toBeGreaterThan(0);
  });

  test("search_specs_gives_a_concepts_owner_team_rules_and_terms", async () => {
    const out: any = await searchSpecs(source, { query: "payment", kind: "concept" });
    expect(out.hits).toEqual([]);
    expect(out.concepts).toHaveLength(1);
    const payment = out.concepts[0];
    expect(payment).toMatchObject({ concept: "payments/payment", owner: "payments", identified_by: "payment_id" });
    expect(payment.team.name).toBe("team-payments");
    expect(payment.relationships).toEqual([{ to: "commerce/order", as: "settles" }]);
    expect(payment.rules.map((r: any) => r.id)).toEqual([
      "payments.payment.settles-once",
      "payments.payment.settlement-is-terminal",
    ]);
    // A term of a concept finds it; so does its identifier.
    const paid: any = await searchSpecs(source, { query: "paid", kind: "concept" });
    expect(paid.concepts.map((c: any) => c.concept)).toEqual(["commerce/order"]);
    expect(paid.concepts[0].terms.map((t: any) => t.name)).toEqual(["placed", "paid", "cancelled"]);
    const byId: any = await searchSpecs(source, { query: "shipment_id", kind: "concept" });
    expect(byId.concepts.map((c: any) => c.concept)).toEqual(["commerce/shipment"]);
  });

  test("search_specs_says_nothing_of_concepts_when_the_query_names_none", async () => {
    const out: any = await searchSpecs(source, { query: "idempotency" });
    expect(out).not.toHaveProperty("concepts");
    const none: any = await searchSpecs(source, { query: "idempotency", kind: "concept" });
    expect(none.concepts).toEqual([]);
    expect(none.total_matches).toBe(0);
  });

  test("get_domain_lists_the_domains_concepts", async () => {
    const commerce: any = await getDomain(source, "commerce");
    expect(commerce.concepts).toEqual([
      { name: "customer", title: "Customer" },
      { name: "order", title: "Order" },
      { name: "shipment", title: "Shipment" },
    ]);
    const payments: any = await getDomain(source, "payments");
    expect(payments.concepts).toEqual([{ name: "payment", title: "Payment" }]);
  });

  test("impact_of_a_concept_lists_every_property_that_means_it_and_how", async () => {
    const out: any = await impact(source, { concept: "commerce/order" });
    expect(out).toMatchObject({ concept: "commerce/order", owner: "orders", identified_by: "order_id" });
    expect(out.services).toEqual(["fulfilment", "notifications", "orders", "payments"]);
    const how = (service: string, path: string) =>
      out.carried_by.filter((g: any) => g.service === service && g.path === path).map((g: any) => [g.via, g.copy_of ?? null]);
    // Its own domain's contracts; a consumer's copy of the producer's message;
    // and another domain's own contract, which refers to it.
    expect(how("orders", "contracts/openapi.v5.yaml")).toEqual([["domain", null]]);
    expect(how("orders", "contracts/asyncapi.v4.yaml")).toEqual([["domain", null], ["copy", "payments"]]);
    expect(how("payments", "contracts/asyncapi.v3.yaml")).toEqual([["reference", null], ["copy", "orders"]]);
    expect(how("payments", "contracts/datacontract.events.v1.yaml")).toEqual([["reference", null]]);
    const events = out.carried_by.find((g: any) => g.path === "contracts/datacontract.events.v1.yaml");
    expect(events.columns).toEqual(["payment_settled_events.order_id"]);
    expect(out.related_from).toEqual([
      { concept: "commerce/shipment", as: "ships" },
      { concept: "payments/payment", as: "settles" },
    ]);
    expect(out.rules.map((r: any) => [r.id, r.scenarios.map((x: any) => x.scenario)])).toEqual([
      ["commerce.order.event-with-order", ["The order and its event succeed or fail together"]],
      ["commerce.order.at-least-one-line", ["Orders must have at least one valid line"]],
    ]);
    expect(out.talk_to.map((t: any) => t.service)).toEqual(["fulfilment", "notifications", "orders", "payments"]);
  });

  test("impact_of_an_external_concept_and_one_named_without_its_domain", async () => {
    const out: any = await impact(source, { concept: "customer" });
    expect(out).toMatchObject({ concept: "commerce/customer", external: true, represented_by: [], rules: [] });
    expect(out).not.toHaveProperty("owner");
    // payments carries it only in its copy of Orders' message.
    expect(out.carried_by.filter((g: any) => g.service === "payments").map((g: any) => g.via)).toEqual(["copy"]);
    await expect(impact(source, { concept: "commerce/basket" })).rejects.toThrow(
      /No concept 'commerce\/basket'. Concepts: \['commerce\/customer', 'commerce\/order', 'commerce\/shipment', 'payments\/payment'\]/,
    );
  });

  test("impact_of_a_rule_gives_its_scenarios_their_operations_and_who_is_reached", async () => {
    const out: any = await impact(source, { rule: "payments.payment.settles-once" });
    expect(out).toMatchObject({ concept: "payments/payment", owner: "payments", consumers: ["notifications", "orders"] });
    expect(out.scenarios.map((s: any) => s.scenario)).toEqual([
      "Settlement emits exactly one event",
      "Duplicate settlement callbacks are idempotent",
    ]);
    expect(out.operations).toHaveLength(1);
    expect(out.operations[0]).toMatchObject({
      service: "payments",
      operation_id: "publish_payment_settled_v2",
      address: "payments.settled.v2",
    });
    expect(out.talk_to.map((t: any) => t.service)).toEqual(["notifications", "orders", "payments"]);
    // An HTTP operation reaches the clients whose journeys take it.
    const line: any = await impact(source, { rule: "commerce.order.at-least-one-line" });
    expect(line.clients).toEqual(["storefront"]);
    expect(line.operations[0].journeys[0].client).toBe("storefront");
    await expect(impact(source, { rule: "payments.payment.never" })).rejects.toThrow(
      /No rule 'payments.payment.never'. A rule is <domain>.<concept>.<rule>. Rules: \[/,
    );
  });

  test("impact_takes_one_selector_and_a_service_only_where_it_always_did", async () => {
    await expect(impact(source, { concept: "commerce/order", rule: "x" })).rejects.toThrow(/Pass exactly one of/);
    await expect(impact(source, { message: "order_placed_v2" })).rejects.toThrow(
      /service= is required with message=, column= or operation_id=/,
    );
    // A service given with a concept is not needed, and not an error.
    const out: any = await impact(source, { service: "orders", concept: "commerce/order" });
    expect(out.concept).toBe("commerce/order");
  });

  test("a_messages_fields_say_which_concept_they_mean_and_how", async () => {
    // Payments' own event: its payment, and commerce's order by reference.
    const own: any = await getMessageSchema(source, "payments", "payment_settled_v2");
    expect(own.concepts).toEqual([
      { property: "payment_id", pointer: "/properties/data/properties/payment_id", concept: "payments/payment", via: "domain" },
      { property: "order_id", pointer: "/properties/data/properties/order_id", concept: "commerce/order", via: "reference" },
    ]);
    // Its copy of Orders' event speaks commerce's language.
    const copy: any = await getMessageSchema(source, "payments", "order_placed_v2");
    expect(copy.concepts.map((c: any) => [c.property, c.concept, c.via, c.copy_of])).toEqual([
      ["order_id", "commerce/order", "copy", "orders"],
      ["customer_id", "commerce/customer", "copy", "orders"],
    ]);
    // An OpenAPI schema, and the payload itself is the contract's, untouched.
    const order: any = await getMessageSchema(source, "orders", "Order");
    expect(order.concepts.map((c: any) => c.concept)).toEqual(["commerce/order", "commerce/customer"]);
    expect(JSON.stringify(order.payload)).not.toContain("concept");
    // The index of names carries none.
    expect(await getMessageSchema(source, "orders")).not.toHaveProperty("concepts");
  });

  test("an_operations_parameters_and_fields_say_which_concept_they_mean", async () => {
    const out: any = await getOperation(source, { service: "fulfilment", operation_id: "get_shipment_v1" });
    const byProperty = new Map(out.concepts.map((c: any) => [c.property, c]));
    expect((byProperty.get("order_id") as any).concept).toBe("commerce/order");
    expect((byProperty.get("shipment_id") as any).concept).toBe("commerce/shipment");
    expect(out.concepts.some((c: any) => c.pointer === "/parameters/0")).toBe(true);
    expect(JSON.stringify(out.operation)).not.toContain('"concept"');
  });

  test("a_data_contract_column_says_which_concept_it_means", async () => {
    const out: any = await getDataContract(source, { service: "payments", table: "payment_settled_events" });
    const concept = (name: string) => out.columns.find((c: any) => c.name === name).concept;
    expect(concept("payment_id")).toBe("payments/payment");
    expect(concept("order_id")).toBe("commerce/order");
    expect(out.columns.filter((c: any) => "concept" in c)).toHaveLength(2);
  });

  // -- discovery sanity ------------------------------------------------------

  test("lifecycle_status_shows_in_listings_and_in_impact", async () => {
    const list: any[] = ((await listServices(source)) as any).services;
    expect(list.every((s) => s.status === "published" && s.deprecation === undefined)).toBe(true);
    expect((await impact(source, { service: "orders", operation: "get_order_v5" }) as any).service_status).toBeUndefined();

    const withStatus = (extra: Record<string, unknown>): SpecSource => {
      const wrapped = Object.create(source) as SpecSource;
      wrapped.loadServices = async () => {
        const all = new Map(await source.loadServices());
        const orders = all.get("orders")!;
        all.set("orders", { ...orders, manifest: { ...orders.manifest, ...extra } });
        return all;
      };
      return wrapped;
    };
    const old = withStatus({ status: "deprecated", deprecation: "Use checkout instead.\n" });
    expect(((await listServices(old)) as any).services.find((s: any) => s.name === "orders")).toMatchObject({
      status: "deprecated",
      deprecation: "Use checkout instead.",
    });
    expect(await getService(old, "orders")).toMatchObject({ status: "deprecated" });
    const out: any = await impact(old, { service: "orders", message: "order_placed_v2" });
    expect(out).toMatchObject({ service_status: "deprecated", deprecation: "Use checkout instead." });
    expect(out.lifecycle_note).toMatch(/deprecated/);
    const draft: any = await impact(withStatus({ status: "draft" }), { service: "orders", operation: "get_order_v5" });
    expect(draft.service_status).toBe("draft");
  });

  test("list_services_returns_orders_and_payments", async () => {
    const out: any = await listServices(source);
    const names = out.services.map((s: any) => s.name);
    expect(names).toContain("orders");
    expect(names).toContain("payments");
    // A list is under a key, with how many there are: the same envelope as every list.
    expect(out).toMatchObject({ total: 4, returned: 4, truncated: false });
    expect(out).not.toHaveProperty("next_offset");
  });
});

// A suite built in memory: a service that calls another, and clients on
// every kind of edge - what the demo does not show.
describe("calls and clients across every edge", () => {
  const manifest = (name: string, extra: string) =>
    `apiVersion: sysspec/v1\nkind: Service\nname: ${name}\ntitle: ${name}\nversion: 1.0.0\nowner: team-${name}\n${extra}`;
  const openapi =
    "openapi: 3.1.0\ninfo: {title: a, version: 1.0.0}\npaths:\n  /v1/things:\n    get:\n      operationId: list_things_v1\n      responses: {'200': {description: ok}}\n";
  const source = new BundledSpecSource({
    services: [
      {
        dir: "a",
        manifestYaml: manifest(
          "a",
          "artifacts:\n  - {kind: openapi, path: contracts/openapi.v1.yaml, version: 1.0.0}\nproduces: [a.changed.v1]\n",
        ),
        files: { "contracts/openapi.v1.yaml": openapi },
      },
      { dir: "b", manifestYaml: manifest("b", "calls:\n  - {service: a, operation: list_things_v1}\n"), files: {} },
    ],
    teamsYaml:
      "kind: Teams\nteams:\n  - {name: team-a, title: A, contacts: [{kind: email, address: a@example.com}]}\n" +
      "  - {name: team-b, title: B, contacts: [{kind: email, address: b@example.com}]}\n" +
      "  - {name: team-partners, title: Partners, contacts: [{kind: slack, address: '#partners'}]}\n",
    clients: [
      {
        dir: "acme",
        manifestYaml:
          "kind: Client\ntitle: Acme\ntype: partner\nexternal: true\nowner: team-partners\n" +
          "calls:\n  - {service: a, operation: list_things_v1}\nconsumes: [a.changed.v1]\n",
      },
    ],
  } as SpecsBundle);

  test("an operation names the services and clients that call it, and who to talk to", async () => {
    const out: any = await impact(source, { service: "a", operation: "list_things_v1" });
    expect(out.called_by).toEqual(["b"]);
    expect(out.called_by_clients).toEqual(["acme"]);
    expect(out.talk_to.map((t: any) => [t.service ?? t.client, t.team.name, t.external])).toEqual([
      ["b", "team-b", undefined],
      ["acme", "team-partners", true],
    ]);
  });

  test("a service says what it calls and who calls it; a channel names its clients", async () => {
    expect(((await getService(source, "b")) as any).calls).toEqual([{ service: "a", operation: "list_things_v1" }]);
    const a: any = await getService(source, "a");
    expect(a.called_by).toEqual(["b"]);
    expect(a.clients).toEqual(["acme"]);
    const trace: any = await traceChannel(source, "a.changed.v1");
    expect(trace.consumed_by_clients).toEqual(["acme"]);
    expect(trace.talk_to.map((t: any) => t.client ?? t.service)).toEqual(["a", "acme"]);
    const client: any = await getClient(source, "acme");
    expect(client.external).toBe(true);
    expect(client.consumes).toEqual([{ address: "a.changed.v1", produced_by: ["a"] }]);
  });

  test("a suite with no clients says so", async () => {
    const out: any = await listClients(new BundledSpecSource({ services: [] } as SpecsBundle));
    expect(out.present).toBe(false);
    expect(out.note).toMatch(/declares no clients/);
  });
});

describe("a suite with no concepts answers as it did", () => {
  let bundle: SpecsBundle;
  beforeAll(() => {
    execFileSync(process.execPath, [path.join(here, "..", "scripts", "bundle-specs.mjs")], {
      env: { ...process.env, SPECS_DIR: specsDir },
    });
    bundle = JSON.parse(
      readFileSync(path.join(here, "..", "src", "generated", "specs-bundle.json"), "utf-8"),
    ) as SpecsBundle;
  });

  test("search_specs and get_domain carry no concepts key, and the hits are the same", async () => {
    const withConcepts = new BundledSpecSource(bundle);
    const { conceptsYaml: _dropped, ...rest } = bundle;
    const without = new BundledSpecSource(rest);
    const before: any = await searchSpecs(without, { query: "customer" });
    const after: any = await searchSpecs(withConcepts, { query: "customer" });
    expect(before).not.toHaveProperty("concepts");
    expect(after.concepts).toHaveLength(1);
    const { concepts: _c, ...afterRest } = after;
    expect(afterRest).toEqual(before);
    // A key an answer can carry is always there: none is an empty list.
    expect(await getDomain(without, "commerce")).toMatchObject({ concepts: [] });
    const none: any = await searchSpecs(without, { query: "customer", kind: "concept" });
    expect(none).toMatchObject({ concepts: [], hits: [] });
  });

  test("impact for a message, an operation and a column is the same with and without concepts", async () => {
    const { conceptsYaml: _dropped, ...rest } = bundle;
    const without = new BundledSpecSource(rest);
    const withConcepts = new BundledSpecSource(bundle);
    for (const args of [
      { service: "orders", message: "order_placed_v2" },
      { service: "orders", operation: "place_order_v5" },
      { service: "payments", column: "payment_settled_events.payment_id" },
    ]) {
      expect(await impact(withConcepts, args)).toEqual(await impact(without, args));
    }
    // The read tools carry no concepts either, and are otherwise the same.
    const strip = (o: any) => {
      const { concepts: _c, ...rest } = o;
      if (Array.isArray(rest.columns)) rest.columns = rest.columns.map(({ concept: _x, ...c }: any) => c);
      return rest;
    };
    const reads: [(s: SpecSource) => Promise<object>, boolean][] = [
      [(s) => getMessageSchema(s, "payments", "payment_settled_v2"), true],
      [(s) => getOperation(s, { service: "orders", operation_id: "get_order_v5" }), true],
      [(s) => getDataContract(s, { service: "orders", table: "order_placed_events" }), true],
      [(s) => getDataContract(s, { service: "orders" }), false],
    ];
    for (const [call, labelled] of reads) {
      const before: any = await call(without);
      const after: any = await call(withConcepts);
      expect(JSON.stringify(before)).not.toContain('"concept');
      expect(strip(after)).toEqual(before);
      expect(JSON.stringify(after).includes('"concept')).toBe(labelled);
    }
    await expect(impact(without, { concept: "commerce/order" })).rejects.toThrow(/declares no business concepts/);
    await expect(impact(without, { rule: "commerce.order.at-least-one-line" })).rejects.toThrow(/declares no business concepts/);
  });
});

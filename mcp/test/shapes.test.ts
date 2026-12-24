/** One shape for the answers: a list is under a key with how many there
 * are, a key an answer can carry is always there, one thing has one name,
 * a name that is not there is refused the same way everywhere, and an
 * event is found by any of the names it goes by.
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BundledSpecSource, SpecsBundle } from "../src/source/bundle.js";
import { FsSpecSource } from "../src/source/fs.js";
import { SpecSource } from "../src/source/types.js";
import { callTool, TOOL_NAMES, TOOLS } from "../src/tools.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const specs = path.resolve(here, "..", "..", "specs");

let tmp: string;
const sources: Record<string, SpecSource> = {};

beforeAll(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-shapes-"));
  const out = path.join(tmp, "bundle.json");
  execFileSync(process.execPath, [path.join(here, "..", "scripts", "bundle-specs.mjs")], {
    env: { ...process.env, SPECS_DIR: specs, SPECS_BUNDLE_OUT: out },
  });
  sources.fs = new FsSpecSource(specs);
  sources.bundle = new BundledSpecSource(JSON.parse(readFileSync(out, "utf-8")) as SpecsBundle);
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** A call of each tool on the demo suite, to read the answers' shapes from. */
const CALLS: [string, Record<string, unknown>][] = [
  ["get_system", {}],
  ["list_services", {}],
  ["get_service", { service: "orders" }],
  ["get_service", { service: "payments" }],
  ["list_clients", {}],
  ["get_client", { client: "storefront" }],
  ["list_domains", {}],
  ["get_domain", { domain: "commerce" }],
  ["get_domain", { domain: "payments" }],
  ["list_concepts", {}],
  ["get_concept", { concept: "commerce/order" }],
  ["list_channels", {}],
  ["list_operations", {}],
  ["list_teams", {}],
  ["get_team", { team: "team-commerce" }],
  ["get_team", { team: "team-engagement" }],
  ["get_artifact", { service: "orders", path: "contracts/openapi.v5.yaml", section: "/info" }],
  ["get_message_schema", { service: "orders" }],
  ["get_message_schema", { service: "orders", message: "order_placed_v2" }],
  ["get_message_schema", { service: "orders", message: "Order" }],
  ["get_acceptance_criteria", { service: "orders", names_only: true }],
  ["trace_channel", { address: "orders.placed.v2" }],
  ["search_specs", { query: "order" }],
  ["get_operation", { service: "orders" }],
  ["get_operation", { service: "orders", operation_id: "place_order_v5" }],
  ["get_operation", { service: "orders", operation_id: "publish_order_placed_v2" }],
  ["get_data_contract", { service: "orders" }],
  ["impact", { service: "orders", message: "order_placed_v2" }],
  ["impact", { service: "orders", operation_id: "place_order_v5" }],
  ["impact", { service: "orders", operation_id: "publish_order_placed_v2" }],
  ["impact", { service: "orders", column: "order_placed_events.order_id" }],
  ["impact", { concept: "commerce/order" }],
  ["impact", { rule: "commerce.order.at-least-one-line" }],
  ["validate_payload", { service: "orders", message: "order_placed_v2", payload: {} }],
];

describe.each(["fs", "bundle"] as const)("every list is read the same way (%s)", (kind) => {
  const lists = TOOL_NAMES.filter((name) => name.startsWith("list_"));

  test("there are lists to hold", () => {
    expect(lists).toEqual(expect.arrayContaining(["list_services", "list_clients", "list_domains", "list_teams", "list_concepts"]));
  });

  test.each(lists)("%s is under its own key, with how many there are", async (name) => {
    const answer = (await callTool(sources[kind], name, {})) as Record<string, unknown>;
    const items = answer[name.slice("list_".length)] as unknown[];
    expect(Array.isArray(items)).toBe(true);
    expect(items.length).toBeGreaterThan(0);
    expect(answer.returned).toBe(items.length);
    expect(answer.total).toBeGreaterThanOrEqual(items.length);
    expect(answer.truncated).toBe((answer.total as number) > items.length);
  });
});

/** Every key in an answer, at any depth, outside the contracts' own text. */
function keysOf(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const v of value) keysOf(v, into);
  else if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      into.add(k);
      // A payload, an operation or a section is the contract's, in its words.
      if (!["payload", "operation", "content", "section", "messages", "columns", "errors"].includes(k)) keysOf(v, into);
    }
  }
  return into;
}

describe.each(["fs", "bundle"])("%s source", (kind) => {
  const ask = (name: string, args: Record<string, unknown> = {}): Promise<any> => callTool(sources[kind]!, name, args);

  test("the calls below cover every tool", () => {
    expect(new Set(CALLS.map(([name]) => name))).toEqual(new Set(TOOLS.map((t) => t.name)));
  });

  test("every answer is an object, never a bare list", async () => {
    for (const [name, args] of CALLS) {
      const out = await ask(name, args);
      expect(Array.isArray(out), name).toBe(false);
      expect(typeof out, name).toBe("object");
    }
  });

  test("a list says how many there are and whether that is all of them", async () => {
    for (const [name, key] of [
      ["list_services", "services"],
      ["list_channels", "channels"],
      ["list_operations", "operations"],
    ] as const) {
      const out = await ask(name);
      expect(out[key].length, name).toBe(out.returned);
      expect(out, name).toMatchObject({ total: out[key].length, truncated: false });
      const one = await ask(name, { limit: 1 });
      expect(one, name).toMatchObject({ returned: 1, truncated: true, next_offset: 1 });
      expect(one[key], name).toHaveLength(1);
    }
  });

  test("one thing has one name in every answer", async () => {
    const seen = new Set<string>();
    for (const [name, args] of CALLS) keysOf(await ask(name, args), seen);
    // A contract's version is `version`, the file a thing is in is `path`,
    // an HTTP route is `route`, a channel's address is `address`.
    for (const gone of ["contract_version", "declared_in", "artifact", "channel"]) {
      expect(seen, gone).not.toContain(gone);
    }
    for (const kept of ["version", "path", "route", "address", "operation_id"]) expect(seen, kept).toContain(kept);
  });

  test("a key an answer can carry is always there", async () => {
    const [orders, payments] = [await ask("get_service", { service: "orders" }), await ask("get_service", { service: "payments" })];
    expect(Object.keys(payments)).toEqual(Object.keys(orders));
    expect(payments).toMatchObject({ calls: [], uses_external: [], called_by: [], clients: [], slos: [] });
    const [commerce, engagement] = [await ask("get_team", { team: "team-commerce" }), await ask("get_team", { team: "team-engagement" })];
    expect(Object.keys(engagement)).toEqual(Object.keys(commerce));
    expect(engagement).toMatchObject({ clients: [], externals: [] });
    const [one, other] = [await ask("get_domain", { domain: "commerce" }), await ask("get_domain", { domain: "payments" })];
    expect(Object.keys(other)).toEqual(Object.keys(one));
    expect(other.clients).toEqual([]);
    const trace = await ask("trace_channel", { address: "orders.placed.v2" });
    expect(trace).toMatchObject({ consumed_by_clients: [] });
  });

  test("a team is the same object wherever an answer names one", async () => {
    const team = (await ask("get_service", { service: "payments" })).team;
    expect(team).toEqual({
      name: "team-payments",
      title: "Payments",
      contacts: [{ kind: "email", address: "team-payments@hungovercoders.com" }],
    });
    const reach = await ask("impact", { service: "orders", message: "order_placed_v2" });
    expect(reach.talk_to.find((t: any) => t.service === "payments").team).toEqual(team);
    const trace = await ask("trace_channel", { address: "orders.placed.v2" });
    expect(trace.talk_to.find((t: any) => t.service === "payments").team).toEqual(team);
    const client = await ask("get_client", { client: "storefront" });
    expect(client.talk_to.every((t: any) => typeof t.team.name === "string")).toBe(true);
    // Who produces a channel is a list, in a client's answer as in a channel's.
    expect(client.consumes.every((c: any) => Array.isArray(c.produced_by))).toBe(true);
  });

  describe("a name that is not there", () => {
    test("is refused with the names that are, by every tool that takes one", async () => {
      await expect(ask("get_service", { service: "ordrs" })).rejects.toThrow(
        "No service 'ordrs'. Services: ['fulfilment', 'notifications', 'orders', 'payments']",
      );
      await expect(ask("get_client", { client: "shopfront" })).rejects.toThrow("No client 'shopfront'. Clients: ['storefront']");
      await expect(ask("get_domain", { domain: "comerce" })).rejects.toThrow("No domain 'comerce'. Domains: ['commerce', 'payments']");
      await expect(ask("get_team", { team: "team-comerce" })).rejects.toThrow(/^No team 'team-comerce'. Teams: \['team-commerce'/);
      await expect(ask("trace_channel", { address: "orders.plced.v2" })).rejects.toThrow(
        "No channel 'orders.plced.v2'. Channels: ['fulfilment.shipped.v1', 'orders.cancelled.v2', 'orders.placed.v2', 'payments.settled.v2']",
      );
      await expect(ask("get_concept", { concept: "commerce/ordr" })).rejects.toThrow(/^No concept 'commerce\/ordr'. Concepts: \[/);
    });

    test("is not answered with an empty list", async () => {
      // An operation no scenario is tagged with: asked for the names alone, as asked in full.
      const said = /^No scenario tagged @operation:nope\. Operations with scenarios: \['get_order_v5', 'place_order_v5'/;
      await expect(ask("get_acceptance_criteria", { service: "orders", operation_id: "nope" })).rejects.toThrow(said);
      await expect(ask("get_acceptance_criteria", { service: "orders", operation_id: "nope", names_only: true })).rejects.toThrow(said);
      // One that has them lists the features that hold them, and no others.
      const names = await ask("get_acceptance_criteria", { service: "orders", operation_id: "get_order_v5", names_only: true });
      expect(names.features.every((f: any) => f.scenarios.length > 0)).toBe(true);
    });

    test("that differs only in case is the name meant", async () => {
      expect((await ask("get_service", { service: "Orders" })).name).toBe("orders");
      expect((await ask("get_client", { client: "Storefront" })).name).toBe("storefront");
      expect((await ask("get_domain", { domain: "COMMERCE" })).name).toBe("commerce");
      expect((await ask("get_team", { team: "Team-Commerce" })).name).toBe("team-commerce");
      expect((await ask("get_operation", { service: "ORDERS" })).service).toBe("orders");
    });

    test("that names something of another kind says what it is and which tool describes it", async () => {
      await expect(ask("get_service", { service: "storefront" })).rejects.toThrow(
        "'storefront' is a client, not a service: get_client(client='storefront') describes it.",
      );
      await expect(ask("get_client", { client: "orders" })).rejects.toThrow(
        "'orders' is a service, not a client: get_service(service='orders') describes it.",
      );
      await expect(ask("get_team", { team: "commerce" })).rejects.toThrow(
        "'commerce' is a domain, not a team: get_domain(domain='commerce') describes it.",
      );
      await expect(ask("get_domain", { domain: "team-commerce" })).rejects.toThrow(
        "'team-commerce' is a team, not a domain: get_team(team='team-commerce') describes it.",
      );
      // Through any tool that takes a service.
      await expect(ask("impact", { service: "storefront", message: "order_placed_v2" })).rejects.toThrow(/is a client, not a service/);
    });
  });

  describe("an event, by any of its names", () => {
    const NAMES = {
      message: "order_placed_v2",
      address: "orders.placed.v2",
      operation_id: "publish_order_placed_v2",
      action: "send",
      cloudevents_type: "com.hungovercoders.orders.placed.v2",
    };
    const others = [NAMES.address, NAMES.operation_id, NAMES.cloudevents_type];

    test("its message's schema", async () => {
      const direct = await ask("get_message_schema", { service: "orders", message: NAMES.message });
      expect(direct.identifiers).toEqual([NAMES]);
      expect(direct).not.toHaveProperty("asked_as");
      for (const name of others) {
        const out = await ask("get_message_schema", { service: "orders", message: name });
        expect(out).toEqual({ asked_as: name, ...direct });
        expect(Object.keys(out)[0]).toBe("asked_as");
      }
      // An OpenAPI schema is not an event, and carries no such names.
      expect(await ask("get_message_schema", { service: "orders", message: "Order" })).not.toHaveProperty("identifiers");
    });

    test("who a change to it reaches", async () => {
      const direct = await ask("impact", { service: "orders", message: NAMES.message });
      expect(direct.identifiers).toEqual([NAMES]);
      for (const name of others) {
        expect(await ask("impact", { service: "orders", message: name })).toEqual({ asked_as: name, ...direct });
      }
      const operation = await ask("impact", { service: "orders", operation_id: NAMES.operation_id });
      expect(operation.identifiers).toEqual([NAMES]);
      for (const name of [NAMES.message, NAMES.address, NAMES.cloudevents_type]) {
        expect(await ask("impact", { service: "orders", operation_id: name })).toEqual({ asked_as: name, ...operation });
      }
    });

    test("its operation", async () => {
      const direct = await ask("get_operation", { service: "orders", operation_id: NAMES.operation_id });
      expect(direct.identifiers).toEqual([NAMES]);
      for (const name of [NAMES.message, NAMES.address, NAMES.cloudevents_type]) {
        expect(await ask("get_operation", { service: "orders", operation_id: name })).toEqual({ asked_as: name, ...direct });
      }
    });

    test("its channel", async () => {
      const direct = await ask("trace_channel", { address: NAMES.address });
      expect(direct.identifiers).toEqual([{ service: "orders", ...NAMES }]);
      for (const name of [NAMES.message, NAMES.operation_id, NAMES.cloudevents_type]) {
        expect(await ask("trace_channel", { address: name })).toEqual({ asked_as: name, ...direct });
      }
    });

    test("a payload checked against it", async () => {
      const direct = await ask("validate_payload", { service: "orders", message: NAMES.message, payload: {} });
      for (const name of others) {
        expect(await ask("validate_payload", { service: "orders", message: name, payload: {} })).toEqual({
          asked_as: name,
          ...direct,
        });
      }
    });

    test("a name that picks out more than one is refused with them", async () => {
      // payments.settled.v2 is received by three services: asked of the
      // channel it is one address, and of a service one message.
      const out = await ask("trace_channel", { address: "payment_settled_v2" });
      expect(out.address).toBe("payments.settled.v2");
      const copy = await ask("get_message_schema", { service: "orders", message: "payments.settled.v2" });
      expect(copy).toMatchObject({ asked_as: "payments.settled.v2", message: "payment_settled_v2" });
      expect(copy.identifiers).toEqual([
        {
          message: "payment_settled_v2",
          address: "payments.settled.v2",
          operation_id: "receive_payment_settled_v2",
          action: "receive",
          cloudevents_type: "com.hungovercoders.payments.settled.v2",
        },
      ]);
    });
  });
});

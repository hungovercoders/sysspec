/** `sysspec add` and `init --service`: one more of a thing, written so
 * that the manifest lint accepts it, and nothing made up that is the
 * owner's to say. The contracts it writes are run through every lint by
 * `task check:add`. */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { parse } from "yaml";
import { type AddOptions, runAdd } from "../src/add.js";
import { runLint } from "../src/manifest-lint.js";
import { runParity } from "../src/mocks-serve.js";
import { runInit } from "../src/scaffold.js";

let tmp: string;
let cwd: string;
let out: string[];

const NONE: Omit<AddOptions, "specsDir" | "mocksDir"> = {
  title: null, summary: null, owner: null, domain: null, contact: null, github: null,
  http: false, events: false, data: false, thing: null, published: false, org: null,
  type: null, external: false, calls: null, consumes: null, reads: null, concept: null, definition: null,
};
const add = (kind: string, name: string | undefined, opts: Partial<AddOptions> = {}) =>
  runAdd(kind, name, { ...NONE, specsDir: "specs", mocksDir: "mocks", ...opts });
const read = (file: string) => readFileSync(file, "utf-8");
const yaml = (file: string) => parse(read(file));

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-add-"));
  cwd = process.cwd();
  out = [];
  vi.spyOn(console, "log").mockImplementation((line?: unknown) => void out.push(String(line ?? "")));
  vi.spyOn(console, "error").mockImplementation(() => {});
  runInit(path.join(tmp, "repo"), "com.acme", "hungovercoders/sysspec", "Acme", "Commerce", { service: "orders", thing: "order" });
  process.chdir(path.join(tmp, "repo"));
  out = [];
});
afterEach(() => {
  process.chdir(cwd);
  rmSync(tmp, { recursive: true, force: true });
  vi.restoreAllMocks();
});

test("init --service starts with that service, its team and no greeter", async () => {
  expect(existsSync("specs/greeter")).toBe(false);
  expect(existsSync("mocks/greeter.rest.examples.yaml")).toBe(false);
  const manifest = yaml("specs/orders/service.yaml");
  expect(manifest).toMatchObject({ name: "orders", title: "Orders", domain: "commerce", owner: "team-orders", produces: ["orders.created.v1"] });
  // Published: the first merge is the first release, as with greeter.
  expect(manifest.status).toBeUndefined();
  expect(manifest.artifacts.map((a: { kind: string }) => a.kind)).toEqual(["asyncapi", "openapi", "feature", "data-contract"]);
  expect(yaml("specs/teams.yaml").teams[0]).toMatchObject({ name: "team-orders", title: "Orders" });
  expect(yaml("specs/domains.yaml").domains[0]).toMatchObject({ name: "commerce", owner: "team-orders" });
  for (const file of ["README.md", "specs/system.yaml", "specs/teams.yaml", "specs/domains.yaml"]) {
    expect(read(file), file).not.toMatch(/greet|__[A-Z_]+__/);
  }
  expect(read("README.md")).toContain("{ service: orders, path: contracts/openapi.v1.yaml, pointer: /components/schemas/Order }");
  expect(read("specs/orders/contracts/openapi.v1.yaml")).toContain("operationId: create_order_v1");
  expect(read("specs/orders/contracts/asyncapi.v1.yaml")).toContain("const: com.acme.orders.created.v1");
  expect(runLint(null, "specs")).toBe(0);
  expect(await runParity(null, "specs", "mocks", 0)).toBe(0);
});

test("init refuses a --service that is not a name, and a --thing with no service", () => {
  expect(() => runInit(path.join(tmp, "a"), "com.acme", "o/r", null, null, { service: "Orders", thing: null })).toThrow(/lower-kebab-case/);
  expect(() => runInit(path.join(tmp, "b"), "com.acme", "o/r", null, null, { service: null, thing: "order" })).toThrow(/--service <name> with it/);
});

test("a team is added to the end of teams.yaml, with every line that was there", () => {
  const before = read("specs/teams.yaml");
  expect(add("team", "team-payments", { contact: "slack:#payments", github: "acme/payments" })).toBe(0);
  const after = read("specs/teams.yaml");
  expect(after.startsWith(before.trimEnd())).toBe(true);
  expect(yaml("specs/teams.yaml").teams[1]).toEqual({
    name: "team-payments",
    title: "Payments",
    contacts: [{ kind: "slack", address: "#payments" }],
    github: "acme/payments",
  });
  expect(out).toContain("  specs/teams.yaml");
  expect(runLint(null, "specs")).toBe(0);
});

test("a team is not made up: no contact, no team; and a team is added once", () => {
  expect(() => add("team", "team-payments")).toThrow(/--contact <kind>:<address> is required/);
  expect(() => add("team", "team-orders", { contact: "email:o@acme.com" })).toThrow(/already has a team 'team-orders'/);
  expect(() => add("team", "Team Payments", { contact: "email:p@acme.com" })).toThrow(/lower-kebab-case/);
  expect(() => add("team", "team-payments", { contact: "email:p@acme.com", github: "payments" })).toThrow(/<org>\/<team-slug>/);
});

test("with no teams.yaml or domains.yaml, the first team and domain make the file", () => {
  rmSync("specs/teams.yaml");
  rmSync("specs/domains.yaml");
  add("team", "team-payments", { contact: "email:pay@acme.com" });
  add("domain", "payments", { owner: "team-payments", summary: "Taking money: and giving it back." });
  expect(yaml("specs/teams.yaml")).toMatchObject({ kind: "Teams", teams: [{ name: "team-payments" }] });
  expect(yaml("specs/domains.yaml")).toMatchObject({
    kind: "Domains",
    domains: [{ name: "payments", owner: "team-payments", summary: "Taking money: and giving it back." }],
  });
});

test("a domain names its owner, a team there is, and says what problem it is", () => {
  expect(() => add("domain", "payments", { owner: "team-orders" })).toThrow(/--summary/);
  expect(() => add("domain", "payments", { owner: "team-pay", summary: "Money." })).toThrow(
    /'team-pay' is not a team in specs\/teams.yaml.*sysspec add team team-pay --contact/s,
  );
  expect(() => add("domain", "commerce", { summary: "Selling." })).toThrow(/already has a domain 'commerce'/);
  // The only team there is, is the owner where none is named.
  expect(add("domain", "payments", { summary: "Money." })).toBe(0);
  expect(yaml("specs/domains.yaml").domains[1]).toEqual({ name: "payments", title: "Payments", summary: "Money.", owner: "team-orders" });
  expect(runLint(null, "specs")).toBe(0);
});

test("a service with no flags is a draft with its place and nothing else", () => {
  expect(add("service", "returns")).toBe(0);
  expect(yaml("specs/returns/service.yaml")).toEqual({
    apiVersion: "sysspec/v1",
    kind: "Service",
    name: "returns",
    title: "Returns",
    version: "1.0.0",
    status: "draft",
    domain: "commerce",
    owner: "team-orders",
    summary: "What the service does, in a sentence or two. Replace this.\n",
  });
  expect(existsSync("specs/returns/contracts")).toBe(false);
  expect(out.at(-1)).toContain("added the service returns, as a draft");
  expect(runLint(null, "specs")).toBe(0);
});

test("each starter contract comes with its scenarios and its mock examples, and the lint and the mocks accept them", async () => {
  add("service", "payments", { http: true, thing: "payment", summary: "Takes payments." });
  add("service", "gift-cards", { events: true, thing: "gift_card" });
  add("service", "ledger", { data: true });
  add("service", "refunds", { http: true, events: true, data: true, thing: "refund", published: true });

  const kinds = (service: string) => yaml(`specs/${service}/service.yaml`).artifacts.map((a: { kind: string }) => a.kind);
  expect(kinds("payments")).toEqual(["openapi", "feature"]);
  expect(kinds("gift-cards")).toEqual(["asyncapi", "feature"]);
  expect(kinds("ledger")).toEqual(["feature", "data-contract"]);
  expect(kinds("refunds")).toEqual(["asyncapi", "openapi", "feature", "data-contract"]);
  expect(yaml("specs/payments/service.yaml")).toMatchObject({ status: "draft", summary: "Takes payments." });
  expect(yaml("specs/refunds/service.yaml").status).toBeUndefined();

  // HTTP alone publishes nothing, and says nothing of an event.
  const http = read("specs/payments/features/starter.feature");
  expect(http).toContain("@operation:create_payment_v1\n  Scenario: Recording a name is accepted\n");
  expect(http).not.toMatch(/is published|_created_v1/);
  expect(existsSync("mocks/payments.rest.examples.yaml")).toBe(true);
  expect(existsSync("mocks/payments.events.examples.yaml")).toBe(false);

  // A name in kebab-case and a thing in two words.
  const events = read("specs/gift-cards/contracts/asyncapi.v1.yaml");
  expect(events).toContain("address: gift-cards.created.v1");
  expect(events).toContain("gift_card_created_v1:");
  expect(events).toContain("title: GiftCard created");
  expect(yaml("specs/gift-cards/service.yaml").produces).toEqual(["gift-cards.created.v1"]);

  expect(read("specs/ledger/contracts/datacontract.v1.yaml")).toContain("id: ledger-records-v1");
  expect(read("specs/ledger/features/starter.feature")).toContain("the ledger table holds a row with its record_id, name and created_at");
  expect(read("specs/refunds/features/starter.feature")).toContain(
    "@operation:create_refund_v1 @operation:publish_refund_created_v1\n  Scenario: Recording a name is accepted and its event is published",
  );
  for (const file of ["specs/refunds/contracts/openapi.v1.yaml", "specs/refunds/features/starter.feature", "mocks/refunds.rest.examples.yaml"]) {
    expect(read(file), file).not.toMatch(/__[A-Z_]+__/);
  }
  expect(runLint(null, "specs")).toBe(0);
  expect(await runParity(null, "specs", "mocks", 0)).toBe(0);
});

test("a service is not written over, and its owner and domain are ones there are", () => {
  expect(() => add("service", "orders", { http: true })).toThrow(/specs\/orders is already there/);
  expect(() => add("service", "payments", { owner: "team-pay" })).toThrow(/'team-pay' is not a team/);
  expect(() => add("service", "payments", { domain: "payment" })).toThrow(/'payment' is not a domain in specs\/domains.yaml/);
  expect(() => add("service", "payments", { thing: "Payment" })).toThrow(/lower_snake_case/);
  expect(() => add("service", undefined)).toThrow(/the service's name is required/);
  expect(() => add("gateway", "x")).toThrow(/say what to add - service, client, team, domain, concepts; got 'gateway'/);
  expect(existsSync("specs/payments")).toBe(false);

  // With two teams, the owner has to be said.
  add("team", "team-payments", { contact: "email:pay@acme.com" });
  expect(() => add("service", "payments")).toThrow(/--owner <team> is required - one of team-orders, team-payments/);
});

test("events need the namespace: from system.yaml, or --org", () => {
  writeFileSync("specs/system.yaml", read("specs/system.yaml").replace(/^org: .*\n/m, ""));
  expect(() => add("service", "payments", { events: true })).toThrow(/--org <reverse-dns> is required for --events/);
  expect(add("service", "payments", { events: true, org: "io.example" })).toBe(0);
  expect(read("specs/payments/contracts/asyncapi.v1.yaml")).toContain("const: io.example.payments.created.v1");
});

test("a client says what it is and what it uses", () => {
  const base = { type: "ui", summary: "The shop customers buy from." };
  expect(() => add("client", "storefront", { summary: base.summary })).toThrow(/--type is required.*ui, partner, report, job/);
  expect(() => add("client", "storefront", { type: "ui" })).toThrow(/--summary/);
  expect(() => add("client", "storefront", base)).toThrow(/say what it uses/);
  expect(() => add("client", "storefront", { ...base, calls: "billing:pay_v1" })).toThrow(/'billing', which is not a service/);
  expect(() => add("client", "storefront", { ...base, calls: "orders" })).toThrow(/--calls is <service>:<operation>/);
  expect(existsSync("specs/storefront")).toBe(false);

  expect(
    add("client", "storefront", {
      ...base,
      external: true,
      calls: "orders:create_order_v1, orders:get_order_v1",
      consumes: "orders.created.v1",
      reads: "orders:contracts/datacontract.v1.yaml",
    }),
  ).toBe(0);
  expect(yaml("specs/storefront/client.yaml")).toEqual({
    apiVersion: "sysspec/v1",
    kind: "Client",
    name: "storefront",
    title: "Storefront",
    // Its first release: what its own repository pins.
    version: "1.0.0",
    type: "ui",
    external: true,
    domain: "commerce",
    owner: "team-orders",
    summary: "The shop customers buy from.",
    calls: [
      { service: "orders", operation: "create_order_v1" },
      { service: "orders", operation: "get_order_v1" },
    ],
    consumes: ["orders.created.v1"],
    reads: [{ service: "orders", path: "contracts/datacontract.v1.yaml" }],
  });
  expect(runLint(null, "specs")).toBe(0);
});

test("a concepts file starts with a concept in its owner's words", () => {
  expect(() => add("concepts", "commerce")).toThrow(/starts with one concept, in its owner's words/);
  const first = { concept: "order", definition: "What a customer has asked to buy." };
  expect(() => add("concepts", "commerce", first)).toThrow(/has an owner or is external/);
  expect(() => add("concepts", "commerce", { ...first, owner: "orders", external: true })).toThrow(/has an owner or is external/);
  expect(() => add("concepts", "commerce", { ...first, owner: "baskets" })).toThrow(/'baskets' is not a service/);
  expect(() => add("concepts", "sales", { ...first, owner: "orders" })).toThrow(/'sales' is not a domain/);

  expect(add("concepts", "commerce", { ...first, owner: "orders" })).toBe(0);
  expect(yaml("specs/concepts/commerce.yaml")).toEqual({
    apiVersion: "sysspec/v1",
    kind: "Concepts",
    concepts: [{ name: "order", title: "Order", owner: "orders", definition: "What a customer has asked to buy." }],
  });
  expect(() => add("concepts", "commerce", { ...first, owner: "orders" })).toThrow(/already there/);
  expect(runLint(null, "specs")).toBe(0);
});

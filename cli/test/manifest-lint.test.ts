/** The manifest lint over the frozen fixture tree: consistent as shipped,
 * and each drift class is detected when introduced.
 */

import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { runLint } from "../src/manifest-lint.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, "fixtures", "tree-specs");

let tmp: string;
let specs: string;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-mlint-"));
  specs = path.join(tmp, "specs");
  cpSync(fixtures, specs, { recursive: true });
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function captureErr(): string[] {
  const lines: string[] = [];
  vi.spyOn(console, "error").mockImplementation((msg) => lines.push(String(msg)));
  vi.spyOn(console, "log").mockImplementation(() => {});
  return lines;
}

test("the shipped tree lints clean", () => {
  captureErr();
  expect(runLint(null, specs)).toBe(0);
});

test("a declared artifact missing on disk is drift", () => {
  const errs = captureErr();
  unlinkSync(path.join(specs, "orders", "contracts", "openapi.v3.yaml"));
  expect(runLint("orders", specs)).toBe(1);
  expect(errs.join("\n")).toContain("declared artifact missing on disk");
});

test("a gated file on disk but not in the manifest is drift", () => {
  const errs = captureErr();
  writeFileSync(path.join(specs, "orders", "features", "phantom.feature"), "Feature: x\n");
  expect(runLint("orders", specs)).toBe(1);
  expect(errs.join("\n")).toContain("file on disk but not in manifest: features/phantom.feature");
});

test("a feature referencing an unknown message is drift", () => {
  const errs = captureErr();
  const f = path.join(specs, "orders", "features", "place-order.feature");
  writeFileSync(f, readFileSync(f, "utf-8") + '\n# see "phantom_thing_v1"\n');
  expect(runLint("orders", specs)).toBe(1);
  expect(errs.join("\n")).toContain('references message "phantom_thing_v1"');
});

test("consuming an unproduced channel is drift", () => {
  const errs = captureErr();
  const f = path.join(specs, "orders", "service.yaml");
  writeFileSync(
    f,
    readFileSync(f, "utf-8").replace(/^consumes:\n/m, "consumes:\n  - phantom.topic.v1\n"),
  );
  expect(runLint("orders", specs)).toBe(1);
  expect(errs.join("\n")).toContain("consumes 'phantom.topic.v1' but no service produces it");
});

test("unknown service name fails", () => {
  captureErr();
  // Nothing was linted: could not run, not a refusal.
  expect(runLint("nope", specs)).toBe(2);
});

test("a relationship pointing at a column that does not exist is drift", () => {
  const errs = captureErr();
  const f = path.join(specs, "payments", "contracts", "datacontract.events.v1.yaml");
  writeFileSync(f, readFileSync(f, "utf-8").replace("properties/order_id", "properties/nope"));
  expect(runLint(null, specs)).toBe(1);
  expect(errs.join("\n")).toContain("does not exist");
});

test("a relationship pointing at a contract that is not there is drift", () => {
  const errs = captureErr();
  const f = path.join(specs, "payments", "contracts", "datacontract.events.v1.yaml");
  writeFileSync(f, readFileSync(f, "utf-8").replace("orders/contracts/datacontract.v1.yaml", "orders/contracts/gone.yaml"));
  expect(runLint(null, specs)).toBe(1);
  expect(errs.join("\n")).toContain("no contract at");
});

test("a data contract whose own version drifts from the manifest is drift", () => {
  const errs = captureErr();
  const f = path.join(specs, "orders", "contracts", "datacontract.v1.yaml");
  writeFileSync(f, readFileSync(f, "utf-8").replace(/^version: .*$/m, "version: 9.9.9"));
  expect(runLint("orders", specs)).toBe(1);
  expect(errs.join("\n")).toContain("!= manifest version");
});

// `domain` in system.yaml was the line of business the system sits in,
// beside the domains the system is divided into: one word, two things.
// It is no longer read. A suite that still has it is told, and passes.
test("a system manifest's domain is no longer read: said, and not a failure", () => {
  const logs: string[] = [];
  vi.spyOn(console, "log").mockImplementation((m) => logs.push(String(m)));
  const f = path.join(specs, "system.yaml");
  expect(readFileSync(f, "utf-8")).toMatch(/^domain: /m);
  expect(runLint(null, specs)).toBe(0);
  expect(logs.join("\n")).toContain("system.yaml: 'domain' is no longer read");
  // A scoped run is about its services, not the suite's own files.
  logs.length = 0;
  expect(runLint("orders", specs)).toBe(0);
  expect(logs.join("\n")).not.toContain("no longer read");
  // Without the line there is nothing to say, and nothing missing.
  logs.length = 0;
  writeFileSync(f, readFileSync(f, "utf-8").replace(/^domain:.*\n/m, ""));
  expect(runLint(null, specs)).toBe(0);
  expect(logs.join("\n")).not.toContain("no longer read");
});

test("a system manifest's org is a name: any form its event types use, but not prose", () => {
  const errs = captureErr();
  const f = path.join(specs, "system.yaml");
  writeFileSync(f, readFileSync(f, "utf-8").replace(/^org:.*$/m, "org: Acme"));
  expect(runLint(null, specs)).toBe(0);
  writeFileSync(f, readFileSync(f, "utf-8").replace(/^org:.*$/m, "org: the acme company"));
  expect(runLint(null, specs)).toBe(1);
  expect(errs.join("\n")).toContain("org must be a name without spaces");
});

test("a system manifest with a non-URL mcp endpoint is drift", () => {
  const errs = captureErr();
  const f = path.join(specs, "system.yaml");
  writeFileSync(f, readFileSync(f, "utf-8").replace(/^mcp:.*$/m, "mcp: specs.example.com/mcp"));
  expect(runLint(null, specs)).toBe(1);
  expect(errs.join("\n")).toContain("mcp must be the http(s) URL");
});

test("no mcp endpoint is fine - it is the one optional field", () => {
  captureErr();
  const f = path.join(specs, "system.yaml");
  writeFileSync(f, readFileSync(f, "utf-8").replace(/^mcp:.*$/m, ""));
  expect(runLint(null, specs)).toBe(0);
});

test("no system manifest at all is fine - the catalog just reads generically", () => {
  captureErr();
  unlinkSync(path.join(specs, "system.yaml"));
  expect(runLint(null, specs)).toBe(0);
});

test("a manifest name that differs from its directory is drift", () => {
  const errs = captureErr();
  const f = path.join(specs, "orders", "service.yaml");
  writeFileSync(f, readFileSync(f, "utf-8").replace(/^name: orders$/m, "name: ordering"));
  expect(runLint("orders", specs)).toBe(1);
  expect(errs.join("\n")).toContain("manifest name 'ordering' must equal its directory name 'orders'");
});

test("a manifest without a summary is drift", () => {
  const errs = captureErr();
  const f = path.join(specs, "orders", "service.yaml");
  const text = readFileSync(f, "utf-8");
  // summary may be a folded block; drop it and any indented continuation.
  writeFileSync(f, text.replace(/^summary:.*\n(?:[ \t]+.*\n)*/m, ""));
  expect(runLint("orders", specs)).toBe(1);
  expect(errs.join("\n")).toContain("orders: summary is required");
});

test("two services producing the same channel is drift", () => {
  const errs = captureErr();
  const orders = readFileSync(path.join(specs, "orders", "service.yaml"), "utf-8");
  const address = /produces:\s*\n\s*-\s*([\w.-]+)/.exec(orders)![1];
  const f = path.join(specs, "payments", "service.yaml");
  writeFileSync(f, readFileSync(f, "utf-8").replace(/^produces:\s*\n/m, `produces:\n  - ${address}\n`));
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain(`channel '${address}' is produced by orders, payments`);
  // One conflict, one message - not one per producer.
  expect(out.split(`channel '${address}'`).length - 1).toBe(1);
});

test("a copied manifest repeating another service's name still counts as a second producer", () => {
  const errs = captureErr();
  cpSync(path.join(specs, "orders"), path.join(specs, "orders-copy"), { recursive: true });
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  // Keyed by directory, so the shared `name: orders` cannot hide it.
  expect(out).toMatch(/channel '[\w.-]+' is produced by orders, orders-copy/);
});

test("a scoped run reports a double-produced channel its service consumes, and no other", () => {
  const errs = captureErr();
  // orders-copy produces everything orders does; payments consumes only
  // orders.placed.v2 of those.
  cpSync(path.join(specs, "orders"), path.join(specs, "orders-copy"), { recursive: true });
  expect(runLint("payments", specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain("channel 'orders.placed.v2' is produced by orders, orders-copy");
  expect(out).not.toContain("orders.cancelled.v2");
});

test("a channel listed twice in one service's produces is its own problem, not a second producer", () => {
  const errs = captureErr();
  const f = path.join(specs, "orders", "service.yaml");
  const text = readFileSync(f, "utf-8");
  const address = /produces:\s*\n\s*-\s*([\w.-]+)/.exec(text)![1];
  writeFileSync(f, text.replace(/^produces:\s*\n/m, `produces:\n  - ${address}\n`));
  expect(runLint("orders", specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain(`orders: lists '${address}' in produces more than once`);
  expect(out).not.toContain("is produced by");
});

test("produces that is not a list is a lint problem, not a crash", () => {
  const errs = captureErr();
  const f = path.join(specs, "orders", "service.yaml");
  const text = readFileSync(f, "utf-8");
  // Replace the produces list with a mapping.
  writeFileSync(f, text.replace(/^produces:\s*\n(?:\s+-.*\n)+/m, "produces:\n  orders.placed.v2: true\n"));
  expect(() => runLint("orders", specs)).not.toThrow();
  expect(errs.join("\n")).toContain("orders: produces must be a list of channel addresses");
});

// --- the dialect: a file per live major, names that carry their version ---

const edit = (rel: string, from: string | RegExp, to: string) => {
  const f = path.join(specs, rel);
  const before = readFileSync(f, "utf-8");
  const after = before.replace(from, to);
  expect(after).not.toBe(before);
  writeFileSync(f, after);
};
const drift = (only: string | null = "orders") => {
  const errs = captureErr();
  expect(runLint(only, specs)).toBe(1);
  return errs.join("\n");
};

test("a contract whose version is another major than its file name is drift", () => {
  edit("orders/contracts/openapi.v3.yaml", /^  version: 3\.\d+\.\d+$/m, "  version: 4.0.0");
  edit("orders/service.yaml", /(path: contracts\/openapi\.v3\.yaml\n    version: )3\.\d+\.\d+/, "$14.0.0");
  expect(drift()).toContain("a file holds one major, so it is contracts/openapi.v4.yaml, or its version is 3.x.x");
});

test("a path outside its major's prefix and an operationId without its suffix are drift", () => {
  edit("orders/contracts/openapi.v3.yaml", "  /v3/orders:", "  /orders:");
  edit("orders/contracts/openapi.v3.yaml", "operationId: get_order_v3", "operationId: get_order");
  const out = drift();
  expect(out).toContain("path /orders does not start /v3/");
  expect(out).toContain("operationId get_order does not end _v3 (get_order_v3)");
});

test("a message and its operation carry the version of the event's type", () => {
  edit("orders/contracts/asyncapi.v3.yaml", /order_placed_v2/g, "order_placed_v1");
  const out = drift();
  expect(out).toContain("message order_placed_v1 has a type ending .v2, so its name ends _v2 (order_placed_v2)");
  expect(out).toContain("operation publish_order_placed_v1 carries v2 messages, so its name ends _v2");
});

test("an operation no scenario is tagged with, and a tag that names no operation, are drift", () => {
  edit("orders/features/place-order.feature", /@operation:get_order_v3/g, "@operation:fetch_order_v3");
  const out = drift();
  expect(out).toContain("operation get_order_v3 has no scenario tagged @operation:get_order_v3");
  expect(out).toContain("is tagged @operation:fetch_order_v3, which no contract of orders declares");
  // The tag is on more than one scenario, and is one finding.
  expect(out.match(/@operation:fetch_order_v3, which no contract/g)).toHaveLength(1);
});

test("a contract kept under another name, or in the directories of before, is drift", () => {
  mkdirSync(path.join(specs, "orders", "openapi"));
  writeFileSync(path.join(specs, "orders", "openapi", "orders.openapi.yaml"), "openapi: 3.0.3\n");
  edit("orders/service.yaml", "path: contracts/datacontract.v1.yaml", "path: contracts/orders-events.odcs.yaml");
  renameSync(
    path.join(specs, "orders", "contracts", "datacontract.v1.yaml"),
    path.join(specs, "orders", "contracts", "orders-events.odcs.yaml"),
  );
  const out = drift();
  expect(out).toContain("openapi/ is not read: contracts are kept in contracts/");
  expect(out).toContain("contracts/orders-events.odcs.yaml is not a contract's path");
});

test("a data contract's id carries its major, and a second contract of a kind takes a name", () => {
  edit("payments/contracts/datacontract.daily.v1.yaml", /^id: (.*)-v1$/m, "id: $1");
  expect(drift("payments")).toContain("does not end -v1");
});

const SLO = `apiVersion: openslo/v1
kind: SLO
metadata:
  name: get-order-v3-latency
  displayName: Fetching an order is quick
  labels:
    operation: get_order_v3
spec:
  service: orders
  indicator:
    metadata:
      name: get-order-v3-latency
    spec:
      thresholdMetric:
        metricSource:
          type: Prometheus
          spec:
            query: latency
  timeWindow:
    - duration: 28d
      isRolling: true
  budgetingMethod: Occurrences
  objectives:
    - op: lte
      value: 300
      target: 0.99
`;
const addSlo = (text: string, file = "get-order-v3-latency") => {
  mkdirSync(path.join(specs, "orders", "slos"), { recursive: true });
  writeFileSync(path.join(specs, "orders", "slos", `${file}.yaml`), text);
  const manifest = path.join(specs, "orders", "service.yaml");
  writeFileSync(
    manifest,
    readFileSync(manifest, "utf-8").replace(
      /^artifacts:\n/m,
      `artifacts:\n  - kind: slo\n    path: slos/${file}.yaml\n    version: 1.0.0\n`,
    ),
  );
};

test("an SLO about one of the service's operations lints clean", () => {
  addSlo(SLO);
  captureErr();
  expect(runLint("orders", specs)).toBe(0);
});

test("an SLO naming another service, an unknown operation or another file is drift", () => {
  addSlo(SLO.replace("service: orders", "service: payments").replace("operation: get_order_v3", "operation: nope_v1"), "latency");
  const out = drift();
  expect(out).toContain('spec.service must be "orders", the service it is declared in, got "payments"');
  expect(out).toContain('names operation "nope_v1", which no contract of orders declares');
  expect(out).toContain("is named after its metadata.name: expected slos/get-order-v3-latency.yaml");
});

test("an SLO that is not OpenSLO is drift: no objective, a target out of range, a threshold without its value", () => {
  addSlo(
    SLO.replace("apiVersion: openslo/v1", "apiVersion: v2")
      .replace("      value: 300\n", "")
      .replace("target: 0.99", "target: 99")
      .replace("duration: 28d", "duration: a month")
      .replace("budgetingMethod: Occurrences", "budgetingMethod: Guesses"),
  );
  const out = drift();
  expect(out).toContain('apiVersion must be openslo/v1, got "v2"');
  expect(out).toContain("spec.objectives[0] target must be a number from 0 up to, not including, 1, got 99");
  expect(out).toContain("spec.objectives[0] of a thresholdMetric needs a numeric value");
  expect(out).toContain("spec.timeWindow duration must be a number and a unit");
  expect(out).toContain("spec.budgetingMethod must be one of Occurrences, Timeslices, RatioTimeslices");
});

test("an SLO file on disk the manifest does not declare is drift", () => {
  mkdirSync(path.join(specs, "orders", "slos"), { recursive: true });
  writeFileSync(path.join(specs, "orders", "slos", "stray.yaml"), SLO);
  expect(drift()).toContain("file on disk but not in manifest: slos/stray.yaml");
});

test("status is draft, published or deprecated, and a deprecated service says what to do", () => {
  edit("orders/service.yaml", /^summary:/m, "status: retired\nsummary:");
  expect(drift()).toContain("status must be one of draft, published, deprecated, got 'retired'");
  edit("orders/service.yaml", "status: retired", "status: deprecated");
  expect(drift()).toContain("a deprecated service says what its consumers should do, in deprecation");
  edit("orders/service.yaml", "status: deprecated", "status: deprecated\ndeprecation: Use checkout instead.");
  captureErr();
  expect(runLint("orders", specs)).toBe(0);
  edit("orders/service.yaml", "status: deprecated\n", "");
  expect(drift()).toContain("deprecation is set, but status is not deprecated");
});

// --- teams -------------------------------------------------------------------

const TEAMS = `apiVersion: sysspec/v1
kind: Teams
teams:
  - name: team-commerce
    title: Commerce
    contacts:
      - kind: slack
        address: '#commerce'
  - name: team-payments
    title: Payments
    contacts:
      - kind: email
        address: payments@example.com
    links:
      - title: Members
        url: https://example.com/teams/payments
`;

test("with a teams file, every owner being a declared team is consistent", () => {
  writeFileSync(path.join(specs, "teams.yaml"), TEAMS);
  vi.spyOn(console, "log").mockImplementation(() => {});
  expect(runLint(null, specs)).toBe(0);
});

test("an owner that is not a declared team is drift, on a scoped run too", () => {
  const errs = captureErr();
  writeFileSync(path.join(specs, "teams.yaml"), TEAMS.replace("name: team-payments", "name: team-money"));
  expect(runLint(null, specs)).toBe(1);
  expect(errs.join("\n")).toContain(
    "payments: owner 'team-payments' is not a team declared in teams.yaml (team-commerce, team-money)",
  );
  expect(runLint("payments", specs)).toBe(1);
  expect(runLint("orders", specs)).toBe(0);
});

test("a service with no owner is drift once the suite declares its teams", () => {
  const errs = captureErr();
  writeFileSync(path.join(specs, "teams.yaml"), TEAMS);
  const f = path.join(specs, "orders", "service.yaml");
  writeFileSync(f, readFileSync(f, "utf-8").replace(/^owner: .*\n/m, ""));
  expect(runLint(null, specs)).toBe(1);
  expect(errs.join("\n")).toContain("orders: owner is required - the suite declares its teams in teams.yaml");
});

test("a team says how it is reached, once, under a usable name", () => {
  const errs = captureErr();
  writeFileSync(
    path.join(specs, "teams.yaml"),
    TEAMS.replace("    contacts:\n      - kind: slack\n        address: '#commerce'\n", "") +
      "  - name: team-payments\n    title: Again\n    contacts:\n      - kind: Slack Channel\n        address: ''\n" +
      "  - name: Team Three\n",
  );
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain("team 'team-commerce' needs at least one contact (kind and address) - how it is reached");
  expect(out).toContain("team 'team-payments' is declared more than once");
  expect(out).toContain("team 'team-payments' contacts[0] needs a kind, one lower-case word");
  expect(out).toContain("team 'team-payments' contacts[0] needs an address");
  expect(out).toContain("teams[3] needs a lower-kebab-case name, got 'Team Three'");
});

test("no teams file at all is fine - owners are then not held to anything", () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const f = path.join(specs, "orders", "service.yaml");
  writeFileSync(f, readFileSync(f, "utf-8").replace(/^owner: .*$/m, "owner: nobody-in-particular"));
  expect(runLint(null, specs)).toBe(0);
});

// --- domains -----------------------------------------------------------------

const DOMAINS = `apiVersion: sysspec/v1
kind: Domains
domains:
  - name: commerce
    title: Commerce
    summary: Taking an order and seeing it through.
    owner: team-commerce
`;
const inDomain = (service: string, domain: string) => {
  const f = path.join(specs, service, "service.yaml");
  writeFileSync(f, readFileSync(f, "utf-8").replace(/^domain: .*$/m, `domain: ${domain}`));
};

test("with a domains file, every service in a declared domain is consistent", () => {
  writeFileSync(path.join(specs, "teams.yaml"), TEAMS);
  writeFileSync(path.join(specs, "domains.yaml"), DOMAINS);
  inDomain("orders", "commerce");
  inDomain("payments", "commerce");
  vi.spyOn(console, "log").mockImplementation(() => {});
  expect(runLint(null, specs)).toBe(0);
});

test("a service's domain is a declared domain, by name, on a scoped run too", () => {
  const errs = captureErr();
  writeFileSync(path.join(specs, "domains.yaml"), DOMAINS);
  inDomain("orders", "commerce");
  inDomain("payments", "Commerce");
  expect(runLint(null, specs)).toBe(1);
  expect(errs.join("\n")).toContain(
    "payments: domain 'Commerce' is not a domain declared in domains.yaml (commerce) - a service names its domain by name, not title",
  );
  expect(runLint("payments", specs)).toBe(1);
  expect(runLint("orders", specs)).toBe(0);
});

test("strict_ownership is off unless asked for, and then holds a service to its domain's owner", () => {
  writeFileSync(path.join(specs, "teams.yaml"), TEAMS);
  inDomain("orders", "commerce");
  inDomain("payments", "commerce");
  vi.spyOn(console, "log").mockImplementation(() => {});
  // payments is owned by team-payments, in a domain team-commerce owns.
  writeFileSync(path.join(specs, "domains.yaml"), DOMAINS);
  expect(runLint(null, specs)).toBe(0);
  const errs = captureErr();
  writeFileSync(path.join(specs, "domains.yaml"), DOMAINS.replace("kind: Domains", "kind: Domains\nstrict_ownership: true"));
  expect(runLint(null, specs)).toBe(1);
  expect(runLint("payments", specs)).toBe(1);
  expect(runLint("orders", specs)).toBe(0);
  expect(errs.join("\n")).toContain(
    "payments: owner 'team-payments' is not the owner of its domain 'commerce' ('team-commerce') - " +
      "domains.yaml sets strict_ownership; change the owner, or list 'payments' under the domain's exceptions",
  );
  expect(errs.join("\n")).not.toContain("orders: owner");
});

test("under strict_ownership a domain's exception lets one service through, and must be needed", () => {
  writeFileSync(path.join(specs, "teams.yaml"), TEAMS);
  inDomain("orders", "commerce");
  inDomain("payments", "commerce");
  vi.spyOn(console, "log").mockImplementation(() => {});
  const strict = (exceptions: string) =>
    writeFileSync(
      path.join(specs, "domains.yaml"),
      DOMAINS.replace("kind: Domains", "kind: Domains\nstrict_ownership: true") + `    exceptions: ${exceptions}\n`,
    );
  strict("[payments]");
  expect(runLint(null, specs)).toBe(0);
  const errs = captureErr();
  strict("[payments, orders, shipping]");
  expect(runLint(null, specs)).toBe(1);
  strict("payments");
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain("domain 'commerce' exception 'orders' is not needed - the domain's owner owns it");
  expect(out).toContain("domain 'commerce' exception 'shipping' is not a service in that domain");
  expect(out).toContain("domain 'commerce' exceptions must be a list of service names");
  writeFileSync(path.join(specs, "domains.yaml"), DOMAINS.replace("kind: Domains", "kind: Domains\nstrict_ownership: yes please"));
  expect(runLint(null, specs)).toBe(1);
  expect(errs.join("\n")).toContain("strict_ownership must be true or false, got 'yes please'");
});

test("a domain says what problem it is and which declared team owns it", () => {
  const errs = captureErr();
  writeFileSync(path.join(specs, "teams.yaml"), TEAMS);
  writeFileSync(
    path.join(specs, "domains.yaml"),
    DOMAINS.replace("owner: team-commerce", "owner: team-nobody") +
      "  - name: commerce\n    title: Again\n    summary: Twice.\n    owner: team-payments\n" +
      "  - name: billing\n" +
      "  - name: Not A Name\n",
  );
  inDomain("orders", "commerce");
  inDomain("payments", "commerce");
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain("domain 'commerce' owner 'team-nobody' is not a team declared in teams.yaml (team-commerce, team-payments)");
  expect(out).toContain("domain 'commerce' is declared more than once");
  expect(out).toContain("domain 'billing' needs a title");
  expect(out).toContain("domain 'billing' needs a summary - the business problem it is");
  expect(out).toContain("domain 'billing' needs an owner - the team that owns it");
  expect(out).toContain("domains[3] needs a lower-kebab-case name, got 'Not A Name'");
});

test("without a teams file a domain still names its owner, unchecked", () => {
  writeFileSync(path.join(specs, "domains.yaml"), DOMAINS.replace("team-commerce", "whoever"));
  inDomain("orders", "commerce");
  inDomain("payments", "commerce");
  vi.spyOn(console, "log").mockImplementation(() => {});
  expect(runLint(null, specs)).toBe(0);
});

// --- clients -----------------------------------------------------------------

const CLIENT = `apiVersion: sysspec/v1
kind: Client
name: storefront
title: Storefront
type: ui
owner: team-commerce
summary: Where customers place and track orders.
calls:
  - service: orders
    operation: place_order_v3
consumes:
  - payments.settled.v2
reads:
  - service: payments
    path: contracts/datacontract.daily.v1.yaml
`;
const client = (body: string, name = "storefront") => {
  mkdirSync(path.join(specs, name), { recursive: true });
  writeFileSync(path.join(specs, name, "client.yaml"), body);
};

test("a client that uses what the services declare is consistent, and is counted", () => {
  client(CLIENT);
  const out: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...a) => void out.push(a.join(" ")));
  expect(runLint(null, specs)).toBe(0);
  expect(out.join("\n")).toContain("2 manifest(s) and 1 client(s) consistent");
});

test("a client is held to the operations, channels and data contracts that exist", () => {
  const errs = captureErr();
  client(
    CLIENT.replace("place_order_v3", "place_order_v9")
      .replace("payments.settled.v2", "payments.refunded.v1")
      .replace("datacontract.daily.v1.yaml", "datacontract.weekly.v1.yaml") +
      "  - service: billing\n    path: contracts/datacontract.v1.yaml\n",
  );
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain(
    "storefront: calls orders operation 'place_order_v9', which its OpenAPI contracts do not define (get_order_v3, place_order_v3)",
  );
  expect(out).toContain("storefront: consumes channel 'payments.refunded.v1', which no service produces");
  expect(out).toContain("storefront: reads payments 'contracts/datacontract.weekly.v1.yaml', which is not a data contract it declares");
  expect(out).toContain("storefront: reads from service 'billing', which is not a service in");
});

test("a client says what it is, who answers for it and what it uses - and publishes nothing", () => {
  const errs = captureErr();
  client(
    "apiVersion: sysspec/v1\nkind: Client\nname: other\ntype: website\nexternal: maybe\nversion: v1.0\nproduces: [x.y.v1]\nartifacts: []\n",
  );
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain("name 'other' must match its directory 'storefront'");
  expect(out).toContain("other: client needs a title");
  expect(out).toContain("other: client type must be one of ui, partner, report, job, got 'website'");
  expect(out).toContain("other: external must be true or false");
  expect(out).toContain("other: client needs an owner");
  // A version it may have: its release tag, so plain x.y.z.
  expect(out).toContain("other: version must be x.y.z (1.0.0), got 'v1.0' - it is released as other/v<version>");
  expect(out).not.toContain("a client has no 'version'");
  expect(out).toContain("other: a client has no 'artifacts' - it publishes nothing; something that does is a service");
  expect(out).toContain("other: a client has no 'produces'");
  expect(out).toContain("other: a client declares what it uses - at least one of calls, consumes or reads");
});

test("a client's owner and domain are held to the declared teams and domains", () => {
  const errs = captureErr();
  writeFileSync(path.join(specs, "teams.yaml"), TEAMS);
  writeFileSync(path.join(specs, "domains.yaml"), DOMAINS);
  inDomain("orders", "commerce");
  inDomain("payments", "commerce");
  client(CLIENT.replace("team-commerce", "team-web") + "domain: retail\n");
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain("storefront: owner 'team-web' is not a team declared in teams.yaml (team-commerce, team-payments)");
  expect(out).toContain("storefront: domain 'retail' is not a domain declared in domains.yaml (commerce)");
});

test("a scoped run reports the clients of its service, and a directory is a service or a client", () => {
  const errs = captureErr();
  client(CLIENT.replace("place_order_v3", "nope_v3").replace(/consumes:[\s\S]*$/, ""));
  expect(runLint("payments", specs)).toBe(0);
  expect(runLint("orders", specs)).toBe(1);
  expect(errs.join("\n")).toContain("calls orders operation 'nope_v3'");
  writeFileSync(path.join(specs, "orders", "client.yaml"), CLIENT.replace("name: storefront", "name: orders"));
  expect(runLint(null, specs)).toBe(1);
  expect(errs.join("\n")).toContain("orders: holds both service.yaml and client.yaml");
});

// --- a service's HTTP calls ----------------------------------------------------

const calling = (lines: string) => {
  const f = path.join(specs, "payments", "service.yaml");
  writeFileSync(f, readFileSync(f, "utf-8") + `\ncalls:\n${lines}`);
};

test("a service may say which operations of another service it calls", () => {
  calling("  - service: orders\n    operation: get_order_v3\n");
  vi.spyOn(console, "log").mockImplementation(() => {});
  expect(runLint(null, specs)).toBe(0);
});

test("a call is held to the callee's contract, and is not a call to itself", () => {
  const errs = captureErr();
  calling(
    "  - service: orders\n    operation: cancel_order_v3\n" +
      "  - service: ledger\n    operation: post_v1\n" +
      "  - service: payments\n    operation: settle_v1\n" +
      "  - service: orders\n    operation: cancel_order_v3\n",
  );
  expect(runLint("payments", specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain(
    "payments: calls orders operation 'cancel_order_v3', which its OpenAPI contracts do not define (get_order_v3, place_order_v3)",
  );
  expect(out).toContain("payments: calls service 'ledger', which is not a service in");
  expect(out).toContain("payments: calls its own operation 'settle_v1'");
  expect(out).toContain("payments: call orders cancel_order_v3 is listed more than once");
});

test("calls that is not a list of service and operation is refused", () => {
  const errs = captureErr();
  calling("  - orders.get_order_v3\n");
  expect(runLint("payments", specs)).toBe(1);
  expect(errs.join("\n")).toContain("payments: calls must be a list of service and operation");
});

test("a contact's url, when given, is an http(s) URL", () => {
  const errs = captureErr();
  writeFileSync(path.join(specs, "teams.yaml"), TEAMS.replace("address: '#commerce'", "address: '#commerce'\n        url: slack://commerce"));
  expect(runLint(null, specs)).toBe(1);
  expect(errs.join("\n")).toContain("team 'team-commerce' contacts[0] url must be an http(s) URL, got 'slack://commerce'");
  writeFileSync(
    path.join(specs, "teams.yaml"),
    TEAMS.replace("address: '#commerce'", "address: '#commerce'\n        url: https://acme.slack.com/archives/C1"),
  );
  expect(runLint(null, specs)).toBe(0);
});

// --- client journeys ---------------------------------------------------------

const JOURNEYS = `journeys:
  - path: features/buy.feature
    version: 1.0.0
    summary: A customer places an order.
`;
const journey = (text: string, name = "buy.feature") => {
  mkdirSync(path.join(specs, "storefront", "features"), { recursive: true });
  writeFileSync(path.join(specs, "storefront", "features", name), text);
};
const BUY = `Feature: Buying
  @operation:place_order_v3
  Scenario: A customer places an order
    When they place an order
    Then it is accepted
`;

test("a client's journey is listed, versioned and tagged with operations it calls", () => {
  client(CLIENT + JOURNEYS);
  journey(BUY);
  vi.spyOn(console, "log").mockImplementation(() => {});
  expect(runLint(null, specs)).toBe(0);
});

test("a journey takes only operations the client calls, and every scenario names one", () => {
  const errs = captureErr();
  client(CLIENT + JOURNEYS);
  journey(BUY.replace("place_order_v3", "get_order_v3") + "\n  Scenario: Untagged\n    Then nothing\n");
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain(
    "storefront: features/buy.feature is tagged @operation:get_order_v3, which storefront does not list under calls (place_order_v3)",
  );
  expect(out).toContain(
    "storefront: features/buy.feature scenario 'Untagged' has no @operation tag - a journey names the operations it takes",
  );
});

test("a journey file and the journeys list are held to each other", () => {
  const errs = captureErr();
  client(
    CLIENT +
      JOURNEYS.replace("version: 1.0.0", "version: one") +
      "  - path: features/gone.feature\n    version: 1.0.0\n    summary: Gone.\n" +
      "  - path: journeys/elsewhere.feature\n    version: 1.0.0\n    summary: Elsewhere.\n" +
      "  - path: features/buy.feature\n    version: 1.0.0\n",
  );
  journey(BUY);
  journey(BUY, "unlisted.feature");
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain("storefront: journey features/buy.feature needs a version (x.y.z), got 'one' - a journey is gated");
  expect(out).toContain("storefront: journey features/gone.feature is listed but there is no such file");
  expect(out).toContain("storefront: journey path 'journeys/elsewhere.feature' must be a feature file under features/");
  expect(out).toContain("storefront: journey features/buy.feature is listed more than once");
  expect(out).toContain("storefront: journey features/buy.feature needs a summary");
  expect(out).toContain("storefront: features/unlisted.feature is not listed under journeys in client.yaml");
  client(CLIENT + "journeys: features/buy.feature\n");
  expect(runLint(null, specs)).toBe(1);
  expect(errs.join("\n")).toContain("storefront: journeys must be a list of path, version and summary");
});

// --- concepts ------------------------------------------------------------------

const CONCEPTS = `apiVersion: sysspec/v1
kind: Concepts
concepts:
  - name: customer
    title: Customer
    external: true
    definition: Whoever places an order.
    identified_by: customer_id
  - name: order
    title: Order
    owner: orders
    definition: A request for goods at a price.
    identified_by: order_id
    represented_by:
      - { service: orders, path: contracts/openapi.v3.yaml, pointer: /components/schemas/PlaceOrderRequest }
      - { service: orders, path: contracts/datacontract.v1.yaml, table: order_placed_events }
      - { service: orders, path: contracts/datacontract.v1.yaml, table: order_placed_events.order_id }
    relationships:
      - { to: customer, as: placed by }
    terms:
      - name: placed
        definition: Accepted by Orders.
        represented_by: { service: orders, path: contracts/openapi.v3.yaml, pointer: /components/schemas/PlaceOrderRequest }
`;
const TWO_DOMAINS =
  DOMAINS + "  - name: payments\n    title: Payments\n    summary: Taking the money.\n    owner: team-payments\n";
const PAYMENT = `apiVersion: sysspec/v1
kind: Concepts
concepts:
  - name: payment
    title: Payment
    owner: payments
    definition: The money taken for one order.
    identified_by: payment_id
    relationships:
      - { to: commerce/order, as: settles }
`;
const concepts = (domain: string, body: string) => {
  mkdirSync(path.join(specs, "concepts"), { recursive: true });
  writeFileSync(path.join(specs, "concepts", `${domain}.yaml`), body);
};
const twoDomains = () => {
  writeFileSync(path.join(specs, "domains.yaml"), TWO_DOMAINS);
  inDomain("orders", "commerce");
  inDomain("payments", "payments");
};

test("a suite with no concepts is not held to any, with or without domains", () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  expect(runLint(null, specs)).toBe(0);
  twoDomains();
  expect(runLint(null, specs)).toBe(0);
  // An empty concepts directory is no concepts either.
  mkdirSync(path.join(specs, "concepts"));
  expect(runLint(null, specs)).toBe(0);
});

test("concept files that point at what the contracts hold are consistent, across domains", () => {
  twoDomains();
  concepts("commerce", CONCEPTS);
  concepts("payments", PAYMENT);
  vi.spyOn(console, "log").mockImplementation(() => {});
  expect(runLint(null, specs)).toBe(0);
  // One domain may have a file and another none.
  unlinkSync(path.join(specs, "concepts", "payments.yaml"));
  expect(runLint(null, specs)).toBe(0);
});

test("a concepts file is named after a declared domain", () => {
  const errs = captureErr();
  concepts("commerce", CONCEPTS);
  expect(runLint(null, specs)).toBe(1);
  expect(errs.join("\n")).toContain("a concepts file is named after a domain, and the suite declares none - add domains.yaml");
  twoDomains();
  concepts("shipping", CONCEPTS);
  expect(runLint(null, specs)).toBe(1);
  expect(errs.join("\n")).toContain(
    "concepts/shipping.yaml: 'shipping' is not a domain declared in domains.yaml (commerce, payments)",
  );
  // Suite-wide: a scoped run does not report it.
  expect(runLint("orders", specs)).toBe(0);
});

test("a concept says what it is and who owns it, or that nothing here does", () => {
  const errs = captureErr();
  twoDomains();
  concepts(
    "commerce",
    CONCEPTS.replace("kind: Concepts", "kind: Glossary")
      .replace("    definition: Whoever places an order.\n", "")
      .replace("    title: Order\n", "")
      .replace("    external: true\n", "")
      .replace("owner: orders", "owner: payments") +
      "  - name: Basket\n  - name: order\n    title: Again\n    definition: x\n    owner: orders\n    external: true\n" +
      "  - name: refund\n    title: Refund\n    definition: x\n    owner: nobody\n",
  );
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain("concepts/commerce.yaml: kind must be 'Concepts', got 'Glossary'");
  expect(out).toContain("concept 'customer' needs a definition - what it is");
  expect(out).toContain("concept 'order' needs a title");
  expect(out).toContain("concept 'customer' needs an owner - the service that is its source of truth - or 'external: true'");
  expect(out).toContain("concept 'order' owner 'payments' is not a service in the domain 'commerce'");
  expect(out).toContain("concepts[2] needs a lower-kebab-case name, got 'Basket'");
  expect(out).toContain("concept 'order' is declared more than once");
  expect(out).toContain("concept 'order' has an owner and is external - it is one or the other");
  expect(out).toContain("concept 'refund' owner 'nobody' is not a service in the suite");
});

test("an identifier names one concept and is carried by the domain's contracts", () => {
  const errs = captureErr();
  twoDomains();
  concepts(
    "commerce",
    CONCEPTS.replace("identified_by: customer_id", "identified_by: order_id") +
      "  - name: basket\n    title: Basket\n    definition: x\n    external: true\n    identified_by: basket_id\n",
  );
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain("'order_id' identifies both 'customer' and 'order' - one concept per identifier");
  expect(out).toContain("concept 'basket' identified_by 'basket_id' is a property of no contract in the domain 'commerce'");
});

test("a pointer to a missing field fails, as does one into what the manifest does not declare", () => {
  const errs = captureErr();
  twoDomains();
  concepts(
    "commerce",
    CONCEPTS.replace("/components/schemas/PlaceOrderRequest }\n      - {", "/components/schemas/Nope }\n      - {")
      .replace("table: order_placed_events }", "table: order_events }")
      .replace("table: order_placed_events.order_id", "table: order_placed_events.nope")
      .replace(
        "    relationships:",
        "      - { service: orders, path: contracts/openapi.v9.yaml, pointer: /info }\n" +
          "      - { service: shipping, path: contracts/openapi.v1.yaml, pointer: /info }\n" +
          "      - { service: orders, path: contracts/openapi.v3.yaml }\n" +
          "      - { service: orders, path: contracts/openapi.v3.yaml, pointer: info }\n" +
          "    relationships:",
      )
      .replace("pointer: /components/schemas/PlaceOrderRequest }\n", "pointer: /components/schemas/Gone }\n"),
  );
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain(
    "concept 'order' represented_by 'orders/contracts/openapi.v3.yaml' pointer '/components/schemas/Nope' does not resolve",
  );
  expect(out).toContain("represented_by 'orders/contracts/datacontract.v1.yaml' table 'order_events' does not exist");
  expect(out).toContain("column 'order_placed_events.nope' does not exist");
  expect(out).toContain("'orders/contracts/openapi.v9.yaml' is not an artifact orders's manifest declares");
  expect(out).toContain("represented_by service 'shipping' is not a service in the suite");
  expect(out).toContain("needs a pointer or a table, one of the two");
  expect(out).toContain("pointer must be a JSON pointer starting with '/'");
  expect(out).toContain("concept 'order' term 'placed' represented_by 'orders/contracts/openapi.v3.yaml' pointer '/components/schemas/Gone' does not resolve");
});

test("a relationship reaches a concept in the file, or another domain's by <domain>/<name>", () => {
  const errs = captureErr();
  twoDomains();
  concepts("commerce", CONCEPTS.replace("to: customer, as: placed by", "to: buyer, as: placed by"));
  concepts(
    "payments",
    PAYMENT.replace("to: commerce/order", "to: commerce/basket") +
      "      - { to: payments/payment, as: follows }\n      - { to: order }\n",
  );
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain(
    "concept 'order' relationship to 'buyer' is not a concept in this file - another domain's concept is named <domain>/<name>",
  );
  expect(out).toContain("concept 'payment' relationship to 'commerce/basket' is not a concept concepts/commerce.yaml declares");
  expect(out).toContain("relationship to 'payments/payment' is in this domain - name it 'payment'");
  expect(out).toContain("a relationship needs 'to' (a concept) and 'as' (what it is to it)");
});

test("a term has a name once and a definition", () => {
  const errs = captureErr();
  twoDomains();
  concepts(
    "commerce",
    CONCEPTS.replace("        definition: Accepted by Orders.\n", "") + "      - name: placed\n        definition: Again.\n",
  );
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain("concept 'order' term 'placed' needs a definition");
  expect(out).toContain("concept 'order' term 'placed' is declared more than once");
});

// --- rules ---------------------------------------------------------------------

const RULES = `    rules:
      - id: at-least-one-line
        statement: An order has at least one line.
`;
const tagFeature = (service: string, tag: string) => {
  const dir = path.join(specs, service, "features");
  const f = path.join(dir, readdirSync(dir).filter((n) => n.endsWith(".feature")).sort()[0]);
  writeFileSync(f, readFileSync(f, "utf-8").replace(/^(\s*)(@operation:\S+)/m, `$1$2 ${tag}`));
};

test("a rule is held by a scenario tagged with its full id, in any service's features", () => {
  twoDomains();
  concepts("commerce", CONCEPTS + RULES);
  tagFeature("payments", "@rule:commerce.order.at-least-one-line");
  vi.spyOn(console, "log").mockImplementation(() => {});
  expect(runLint(null, specs)).toBe(0);
});

test("a rule no scenario holds fails, and so does a tag that names no rule", () => {
  const errs = captureErr();
  twoDomains();
  concepts("commerce", CONCEPTS + RULES);
  tagFeature("orders", "@rule:commerce.order.never-declared");
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain(
    "concepts/commerce.yaml: rule 'commerce.order.at-least-one-line' has no scenario tagged @rule:commerce.order.at-least-one-line",
  );
  expect(out).toMatch(
    /orders\/features\/\S+\.feature is tagged @rule:commerce\.order\.never-declared, which no concepts file declares/,
  );
});

test("a rule has a lower-kebab-case id, once, and a statement", () => {
  const errs = captureErr();
  twoDomains();
  concepts(
    "commerce",
    CONCEPTS + RULES + "      - id: at-least-one-line\n      - id: Not_Kebab\n        statement: x\n      - statement: no id\n",
  );
  tagFeature("orders", "@rule:commerce.order.at-least-one-line");
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain("rule 'commerce.order.at-least-one-line' is declared more than once");
  expect(out).toContain("rule 'commerce.order.at-least-one-line' needs a statement - what must always be true");
  expect(out).toContain("concept 'order' rules[2] needs a lower-kebab-case id, got 'Not_Kebab'");
  expect(out).toContain("concept 'order' rules[3] needs a lower-kebab-case id, got None");
});

test("a suite with no concepts keeps any @rule tags of its own", () => {
  tagFeature("orders", "@rule:whatever.the.suite-means");
  vi.spyOn(console, "log").mockImplementation(() => {});
  expect(runLint(null, specs)).toBe(0);
});

// --- external systems ----------------------------------------------------------

const EXTERNAL = `apiVersion: sysspec/v1
kind: External
name: card-provider
title: Card provider
owner: team-payments
summary: Takes card payments for us and tells us how each one went.
contact: https://card-provider.example/support
channels:
  - address: card-provider.charge_settled.v1
    summary: A card charge settled or failed, sent as a webhook.
operations:
  - id: create_charge
    summary: Charge a card.
`;
const external = (body: string, name = "card-provider") => {
  mkdirSync(path.join(specs, name), { recursive: true });
  writeFileSync(path.join(specs, name, "external.yaml"), body);
};
const using = (lines: string) => {
  const f = path.join(specs, "payments", "service.yaml");
  writeFileSync(f, readFileSync(f, "utf-8").replace(/\nconsumes:\n/, `\nconsumes:\n  - card-provider.charge_settled.v1\n`) + `\ncalls:\n${lines}`);
};

test("a service that depends on nothing declared is told where a dependency outside the suite is declared", () => {
  const errs = captureErr();
  using("  - external: card-provider\n    operation: create_charge\n");
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain(
    "payments: consumes 'card-provider.charge_settled.v1' but no service produces it - if it comes from outside the suite, declare the system that sends it in specs/<name>/external.yaml",
  );
  expect(out).toContain("payments: calls external system 'card-provider', which no external.yaml declares (the suite declares none)");
});

test("a service may consume a channel an external system sends and call an operation it offers", () => {
  external(EXTERNAL);
  using("  - external: card-provider\n    operation: create_charge\n  - service: orders\n    operation: get_order_v3\n");
  const out: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...a) => void out.push(a.join(" ")));
  expect(runLint(null, specs)).toBe(0);
  expect(out.join("\n")).toContain("2 manifest(s) and 1 external system(s) consistent");
});

test("what a service uses of an external system is what that system declares", () => {
  const errs = captureErr();
  external(EXTERNAL);
  using(
    "  - external: card-provider\n    operation: refund_charge\n" +
      "  - external: card-provider\n    operation: create_charge\n" +
      "  - external: card-provider\n    operation: create_charge\n" +
      "  - external: bank\n    operation: transfer\n",
  );
  expect(runLint("payments", specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain("payments: calls card-provider operation 'refund_charge', which its external.yaml does not declare (create_charge)");
  expect(out).toContain("payments: call card-provider create_charge is listed more than once");
  expect(out).toContain("payments: calls external system 'bank', which no external.yaml declares (card-provider)");
});

test("a call names a service or an external system, not both and not neither", () => {
  const errs = captureErr();
  external(EXTERNAL);
  using("  - external: card-provider\n    service: orders\n    operation: create_charge\n");
  expect(runLint("payments", specs)).toBe(1);
  expect(errs.join("\n")).toContain("payments: calls must be a list of service and operation, or of external and operation");
});

test("an external system says who it is, who answers for it here and what the system uses of it", () => {
  const errs = captureErr();
  external(
    `apiVersion: sysspec/v1
kind: Service
name: Bank
version: 1.0.0
produces:
  - bank.transfer_made.v1
channels:
  - address: orders.placed.v2
  - address: bank.transfer_made.v1
    summary: A transfer was made.
  - address: bank.transfer_made.v1
    summary: Again.
operations:
  - id: transfer
contcat: nobody
`,
    "bank",
  );
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain("kind must be 'External', got 'Service'");
  expect(out).toContain("name must be lower-kebab-case, got 'Bank'");
  expect(out).toContain("bank: external system needs a title");
  expect(out).toContain("bank: external system needs a summary");
  expect(out).toContain("bank: external system needs an owner - the team here that manages the relationship");
  expect(out).toContain("bank: an external system has no 'version' - it is declared, not specified");
  expect(out).toContain("bank: an external system has no 'produces' - it is declared, not specified; the channels it sends go under 'channels'");
  expect(out).toContain("bank: channel 'orders.placed.v2' needs a summary");
  expect(out).toContain("bank: channel 'orders.placed.v2' is produced by orders - a channel has exactly one producer");
  expect(out).toContain("bank: channel 'bank.transfer_made.v1' is listed more than once");
  expect(out).toContain("bank: operation 'transfer' needs a summary");
  // A key the manifest does not have is named, with the nearest it does.
  expect(out).toMatch(/external\.yaml: unknown key 'contcat'.*contact/);
});

test("an external system declares something, its owner is a team, and no two declare one channel", () => {
  const errs = captureErr();
  writeFileSync(
    path.join(specs, "teams.yaml"),
    "teams:\n  - name: team-commerce\n    title: Commerce\n    contact: { slack: '#commerce' }\n  - name: team-payments\n    title: Payments\n    contact: { slack: '#payments' }\n",
  );
  external(EXTERNAL.replace("team-payments", "team-finance"));
  external(EXTERNAL.replace("name: card-provider", "name: other-provider").replace(/operations:[\s\S]*$/, ""), "other-provider");
  external("apiVersion: sysspec/v1\nkind: External\nname: empty\ntitle: Empty\nowner: team-payments\nsummary: Nothing yet.\n", "empty");
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain("card-provider: owner 'team-finance' is not a team declared in teams.yaml (team-commerce, team-payments)");
  expect(out).toContain("other-provider: channel 'card-provider.charge_settled.v1' is also declared by card-provider - a channel has exactly one producer");
  expect(out).toContain("empty: an external system declares what the system uses of it - at least one of channels or operations");
});

test("a copy of the third party's OpenAPI holds the operations declared, and is read as it is", () => {
  const errs = captureErr();
  external(
    EXTERNAL +
      "  - id: void_charge\n    summary: Cancel a charge before it settles.\n" +
      "contracts:\n  - path: contracts/card-provider.openapi.yaml\n    source: https://card-provider.example/openapi.yaml\n" +
      "  - path: contracts/missing.yaml\n    source: https://card-provider.example/missing.yaml\n" +
      "  - path: ../orders/service.yaml\n    source: nowhere\n" +
      "  - path: contracts/notes.yaml\n",
  );
  mkdirSync(path.join(specs, "card-provider", "contracts"), { recursive: true });
  // Not the house dialect: camelCase, no versions in the path. It is theirs.
  writeFileSync(
    path.join(specs, "card-provider", "contracts", "card-provider.openapi.yaml"),
    "openapi: 3.0.3\ninfo: { title: Card Provider, version: '2024-06' }\npaths:\n  /Charges:\n    post:\n      operationId: create_charge\n      responses: { '200': { description: ok } }\nwebhooks:\n  chargeSettled:\n    post:\n      operationId: chargeSettled\n      responses: { '200': { description: ok } }\n",
  );
  writeFileSync(path.join(specs, "card-provider", "contracts", "notes.yaml"), "anything: at all\n");
  expect(runLint(null, specs)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain("card-provider: operation 'void_charge' is not an operationId in the OpenAPI it keeps a copy of (chargeSettled, create_charge)");
  expect(out).not.toContain("operation 'create_charge' is not");
  expect(out).toContain("card-provider: contract 'contracts/missing.yaml' is declared but there is no such file");
  expect(out).toContain("card-provider: contract '../orders/service.yaml' is outside its directory");
  expect(out).toContain("card-provider: contract 'contracts/notes.yaml' needs a source - where the copy came from");
});

test("a directory is a service, a client or an external system, and a scoped run holds the one it names", () => {
  const errs = captureErr();
  external(EXTERNAL.replace("title: Card provider\n", ""));
  expect(runLint("orders", specs)).toBe(0);
  expect(runLint("card-provider", specs)).toBe(1);
  expect(errs.join("\n")).toContain("card-provider: external system needs a title");
  writeFileSync(path.join(specs, "orders", "external.yaml"), EXTERNAL.replace("name: card-provider", "name: orders"));
  expect(runLint(null, specs)).toBe(1);
  expect(errs.join("\n")).toContain("orders: holds both service.yaml and external.yaml - a directory is a service, a client or an external system");
});

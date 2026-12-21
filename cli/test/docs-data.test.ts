/** Golden test for the docs data emitter: a frozen copy of the living
 * spec tree, rendered in a fresh git repo (no release tags, so the
 * changelog branch is deterministic), must produce byte-identical
 * specs.json to the frozen snapshot (test/fixtures/expected-specs.json).
 */

import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, "fixtures");
const cliEntry = path.join(here, "..", "dist", "cli.mjs");

let tmp: string;

beforeAll(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-golden-"));
  cpSync(path.join(fixtures, "tree-specs"), path.join(tmp, "specs"), { recursive: true });
  cpSync(path.join(fixtures, "tree-mocks"), path.join(tmp, "mocks"), { recursive: true });
  execFileSync("git", ["init", "-q", "."], { cwd: tmp });
  execFileSync("git", ["add", "-A"], { cwd: tmp });
  execFileSync(
    "git",
    ["-c", "user.email=t@e.c", "-c", "user.name=t", "commit", "-qm", "fixture"],
    { cwd: tmp },
  );
});

afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

test("docs data emits byte-identical specs.json to the golden snapshot", () => {
  execFileSync(process.execPath, [cliEntry, "docs", "data", "--site-dir", "site"], {
    cwd: tmp,
  });
  const emitted = readFileSync(path.join(tmp, "site", "src", "data", "specs.json"), "utf-8");
  const expected = readFileSync(path.join(fixtures, "expected-specs.json"), "utf-8");
  expect(emitted).toBe(expected);
});

test("docs data copies raw artifacts under public/specs", () => {
  const copied = path.join(tmp, "site", "public", "specs", "orders", "contracts", "openapi.v3.yaml");
  const original = path.join(tmp, "specs", "orders", "contracts", "openapi.v3.yaml");
  expect(readFileSync(copied, "utf-8")).toBe(readFileSync(original, "utf-8"));
});

test("docs data bundles the declared artifacts as text for the page's tools", () => {
  const bundle = JSON.parse(readFileSync(path.join(tmp, "site", "src", "data", "specs-bundle.json"), "utf-8"));
  const orders = bundle.services.find((s: { dir: string }) => s.dir === "orders");
  expect(orders.manifestYaml).toBe(readFileSync(path.join(tmp, "specs", "orders", "service.yaml"), "utf-8"));
  expect(orders.files["contracts/openapi.v3.yaml"]).toBe(
    readFileSync(path.join(tmp, "specs", "orders", "contracts", "openapi.v3.yaml"), "utf-8"),
  );
  // Only what a manifest declares is reachable, as with the server.
  expect(Object.keys(orders.files)).not.toContain("service.yaml");
  expect(typeof bundle.systemYaml).toBe("string");
});

test("a teams file reaches the catalog data and the bundle the tools read", () => {
  writeFileSync(
    path.join(tmp, "specs", "teams.yaml"),
    [
      "apiVersion: sysspec/v1",
      "kind: Teams",
      "teams:",
      "  - name: team-commerce",
      "    title: Commerce",
      "    summary: >",
      "      Owns the order,",
      "      end to end.",
      "    contacts:",
      "      - kind: slack",
      "        address: '#commerce'",
      "        url: https://acme.slack.com/archives/C0123",
      "    links:",
      "      - title: Members",
      "        url: https://example.com/teams/commerce",
      "  - name: team-idle",
      "    title: Idle",
      "    contacts: []",
      "",
    ].join("\n"),
  );
  execFileSync(process.execPath, [cliEntry, "docs", "data", "--site-dir", "site"], { cwd: tmp });
  const data = JSON.parse(readFileSync(path.join(tmp, "site", "src", "data", "specs.json"), "utf-8"));
  expect(data.teams).toEqual([
    {
      name: "team-commerce",
      title: "Commerce",
      summary: "Owns the order, end to end.",
      contacts: [{ kind: "slack", address: "#commerce", url: "https://acme.slack.com/archives/C0123" }],
      links: [{ title: "Members", url: "https://example.com/teams/commerce" }],
      services: ["orders"],
    },
    { name: "team-idle", title: "Idle", summary: "", contacts: [], links: [], services: [] },
  ]);
  const bundle = JSON.parse(readFileSync(path.join(tmp, "site", "src", "data", "specs-bundle.json"), "utf-8"));
  expect(bundle.teamsYaml).toContain("name: team-commerce");
});

test("a domains file reaches the catalog data: services show the title and link by name", () => {
  writeFileSync(
    path.join(tmp, "specs", "domains.yaml"),
    [
      "apiVersion: sysspec/v1",
      "kind: Domains",
      "domains:",
      "  - name: ordering",
      "    title: Ordering",
      "    summary: >",
      "      Taking an order,",
      "      end to end.",
      "    owner: team-commerce",
      "  - name: empty",
      "    title: Empty",
      "    summary: Nothing yet.",
      "    owner: team-idle",
      "",
    ].join("\n"),
  );
  const manifest = path.join(tmp, "specs", "orders", "service.yaml");
  writeFileSync(manifest, readFileSync(manifest, "utf-8").replace(/^domain: .*$/m, "domain: ordering"));
  execFileSync(process.execPath, [cliEntry, "docs", "data", "--site-dir", "site"], { cwd: tmp });
  const data = JSON.parse(readFileSync(path.join(tmp, "site", "src", "data", "specs.json"), "utf-8"));
  expect(data.domains).toEqual([
    { name: "ordering", title: "Ordering", summary: "Taking an order, end to end.", owner: "team-commerce", services: ["orders"] },
    { name: "empty", title: "Empty", summary: "Nothing yet.", owner: "team-idle", services: [] },
  ]);
  const orders = data.services.find((s: { name: string }) => s.name === "orders");
  expect(orders.domain).toBe("Ordering");
  expect(orders.domain_name).toBe("ordering");
  expect(data.system.domains).toContain("Ordering");
  const bundle = JSON.parse(readFileSync(path.join(tmp, "site", "src", "data", "specs-bundle.json"), "utf-8"));
  expect(bundle.domainsYaml).toContain("name: ordering");
});

test("a client and a service's calls reach the catalog data and the bundle", () => {
  mkdirSync(path.join(tmp, "specs", "storefront"), { recursive: true });
  writeFileSync(
    path.join(tmp, "specs", "storefront", "client.yaml"),
    [
      "apiVersion: sysspec/v1",
      "kind: Client",
      "name: storefront",
      "title: Storefront",
      "type: ui",
      "owner: team-commerce",
      "summary: Where customers order.",
      "calls:",
      "  - service: orders",
      "    operation: place_order_v3",
      "",
    ].join("\n"),
  );
  const manifest = path.join(tmp, "specs", "payments", "service.yaml");
  writeFileSync(manifest, readFileSync(manifest, "utf-8") + "\ncalls:\n  - service: orders\n    operation: get_order_v3\n");
  execFileSync(process.execPath, [cliEntry, "docs", "data", "--site-dir", "site"], { cwd: tmp });
  const data = JSON.parse(readFileSync(path.join(tmp, "site", "src", "data", "specs.json"), "utf-8"));
  expect(data.clients).toHaveLength(1);
  expect(data.clients[0]).toMatchObject({
    name: "storefront",
    title: "Storefront",
    type: "ui",
    external: false,
    owner: "team-commerce",
    calls: [{ service: "orders", operation: "place_order_v3" }],
    consumes: [],
    reads: [],
  });
  expect(data.services.find((s: { name: string }) => s.name === "payments").calls).toEqual([
    { service: "orders", operation: "get_order_v3" },
  ]);
  const bundle = JSON.parse(readFileSync(path.join(tmp, "site", "src", "data", "specs-bundle.json"), "utf-8"));
  expect(bundle.clients).toEqual([{ dir: "storefront", manifestYaml: expect.stringContaining("kind: Client"), files: {} }]);
});

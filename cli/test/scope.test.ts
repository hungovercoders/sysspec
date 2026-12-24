/** One scope for every lint and gate: --service a,b, --domain, --team
 * and --changed, on a generated suite of 14 services in 5 domains. */

import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { Args } from "../src/args.js";
import { buildChange } from "../src/change.js";
import { main } from "../src/cli.js";
import * as linters from "../src/lint.js";
import { changedScope, scopeFrom } from "../src/scope.js";
// @ts-expect-error - a plain module, no types
import { writeScaleSuite } from "./fixtures/scale-suite.mjs";

const repo = mkdtempSync(path.join(tmpdir(), "sysspec-scope-"));
const cwd = process.cwd();
const g = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf-8" });
let out: string[] = [];

beforeAll(() => {
  writeScaleSuite(repo, 14, 1);
  process.chdir(repo);
});
afterAll(() => {
  process.chdir(cwd);
  rmSync(repo, { recursive: true, force: true });
});
beforeEach(() => {
  out = [];
  vi.spyOn(console, "log").mockImplementation((...parts) => void out.push(parts.join(" ")));
  vi.spyOn(console, "error").mockImplementation((...parts) => void out.push(parts.join(" ")));
});
afterEach(() => {
  vi.restoreAllMocks();
  g("checkout", "-q", "main");
  g("reset", "-q", "--hard", "v-base");
  g("clean", "-fdq");
});

const scope = (...flags: string[]) =>
  scopeFrom(new Args(flags, "test"), "specs", { changed: true, base: "main" });
const run = async (...argv: string[]): Promise<[number, string]> => {
  out = [];
  let rc: number;
  try {
    rc = await main(argv);
  } catch (err) {
    return [1, (err as Error).message];
  }
  return [rc, out.join("\n")];
};

beforeAll(() => g("tag", "v-base"));

test("--service takes a list; --domain and --team name the services and clients that are theirs", () => {
  expect(scope()).toBeNull();
  expect(scope("--service", "orders,basket")).toEqual(["orders", "basket"]);
  expect(scope("--domain", "commerce")).toEqual(["basket", "orders", "payments", "commerce-app"]);
  // By the title a domain shows, too.
  expect(scope("--domain", "Commerce")).toEqual(scope("--domain", "commerce"));
  expect(scope("--team", "team-refunds")).toEqual(["refunds", "tax", "platform-app"]);
  // Each narrows the last.
  expect(scope("--team", "team-orders", "--domain", "fulfilment")).toEqual(["catalogue", "fulfilment-app"]);
  expect(scope("--service", "orders,stock", "--domain", "commerce")).toEqual(["orders"]);
  expect(scope("--service", "stock", "--domain", "commerce")).toEqual([]);
});

test("a name that is nothing is refused, with the nearest names", () => {
  expect(() => scope("--service", "orders,ordres")).toThrow(/no such service: 'ordres' under specs\/ - did you mean orders/);
  expect(() => scope("--domain", "comerce")).toThrow(/no such domain: 'comerce' under specs\/ - did you mean commerce/);
  expect(() => scope("--team", "team-order")).toThrow(/no such team: 'team-order' under specs\/ - did you mean team-orders/);
  expect(() => scope("--service", ",")).toThrow(/--service takes a service's name/);
});

test("--changed is the services and clients with a file that differs from the base", () => {
  expect(changedScope("specs", "main")).toEqual({ scope: [], why: "nothing under specs/ differs from main" });

  appendFileSync("specs/orders/features/greet.feature", "\n# a note\n");
  writeFileSync("specs/stock/notes.md", "Untracked.\n");
  appendFileSync("specs/commerce-app/client.yaml", "# a note\n");
  appendFileSync("mocks/tax.rest.examples.yaml", "# a note\n");
  writeFileSync("README.md", "Not the specs.\n");
  expect(changedScope("specs", "main")).toEqual({
    scope: ["commerce-app", "orders", "stock", "tax"],
    why: "changed against main: commerce-app, orders, stock, tax",
  });
  // Committed on a branch, it is still the change against the base.
  g("checkout", "-q", "-B", "work");
  g("add", "-A");
  g("-c", "user.email=t@e.c", "-c", "user.name=t", "commit", "-qm", "work");
  expect(changedScope("specs", "main").scope).toEqual(["commerce-app", "orders", "stock", "tax"]);
  expect(scope("--changed", "--domain", "commerce")).toEqual(["orders", "commerce-app"]);
  expect(out.join("\n")).toContain("changed against main: commerce-app, orders, stock, tax");
});

test("a changed external system is itself and the services that use it", async () => {
  mkdirSync("specs/card-provider");
  writeFileSync(
    "specs/card-provider/external.yaml",
    "apiVersion: sysspec/v1\nkind: External\nname: card-provider\ntitle: Card provider\nowner: team-orders\n" +
      "summary: Takes card payments.\nchannels:\n  - address: card-provider.charge_settled.v1\n    summary: A charge settled.\n" +
      "operations:\n  - id: create_charge\n    summary: Charge a card.\n",
  );
  // Nothing uses it yet: it is the whole of the change, and a lint of contracts has nothing of it to read.
  expect(changedScope("specs", "main").scope).toEqual(["card-provider"]);
  expect(await run("lint", "manifest", "--changed", "--base", "main")).toEqual([
    0,
    "changed against main: card-provider\nsysspec lint manifest: ok - 0 manifest(s) and 1 external system(s) consistent with contracts and specs graph",
  ]);
  expect((await run("lint", "specs", "--changed", "--base", "main"))[0]).toBe(0);
  appendFileSync("specs/payments/service.yaml", "\ncalls:\n  - external: card-provider\n    operation: create_charge\n");
  writeFileSync(
    "specs/tax/service.yaml",
    readFileSync("specs/tax/service.yaml", "utf-8").replace(/\nconsumes:\n/, "\nconsumes:\n  - card-provider.charge_settled.v1\n"),
  );
  g("add", "-A");
  g("-c", "user.email=t@e.c", "-c", "user.name=t", "commit", "-qm", "uses it");
  g("tag", "-f", "v-used");
  // The external alone changes: the service that calls it and the one that takes what it sends are held again.
  appendFileSync("specs/card-provider/external.yaml", "x-note: changed\n");
  expect(changedScope("specs", "v-used").scope).toEqual(["card-provider", "payments", "tax"]);
  // By team, it is one of what the team answers for.
  expect(scope("--team", "team-orders")).toContain("card-provider");
});

test("a change that is not one service's is everything: the suite's files, a ruleset, a service removed, no base", () => {
  appendFileSync("specs/orders/service.yaml", "# a note\n");
  appendFileSync("specs/teams.yaml", "# a note\n");
  expect(changedScope("specs", "main")).toEqual({ scope: null, why: "specs/teams.yaml changed: everything" });
  g("checkout", "-q", ".");

  appendFileSync("specs/concepts/commerce.yaml", "# a note\n");
  expect(changedScope("specs", "main").scope).toBeNull();
  g("checkout", "-q", ".");

  appendFileSync(".spectral.yaml", "# a note\n");
  expect(changedScope("specs", "main")).toEqual({ scope: null, why: ".spectral.yaml changed: everything" });
  g("checkout", "-q", ".");

  rmSync("specs/tax", { recursive: true });
  expect(changedScope("specs", "main").scope).toBeNull();
  g("checkout", "-q", ".");

  expect(changedScope("specs", "origin/main")).toEqual({ scope: null, why: "no history in common with origin/main: everything" });
});

test("lint manifest holds the scope it is given, and nothing is a pass that says so", async () => {
  expect(await run("lint", "manifest", "--service", "orders,basket")).toEqual([0, "sysspec lint manifest: ok - 2 manifest(s) and 1 client(s) consistent with contracts and specs graph"]);
  expect((await run("lint", "manifest", "--domain", "platform"))[1]).toBe("sysspec lint manifest: ok - 2 manifest(s) and 1 client(s) consistent with contracts and specs graph");
  expect(await run("lint", "manifest", "--changed", "--base", "main")).toEqual([
    0,
    "nothing under specs/ differs from main\nnothing in scope: no service or client to lint",
  ]);

  // A problem in one service is seen by a run that covers it, and by no other.
  appendFileSync("specs/stock/service.yaml", "sumary: A typo.\n");
  expect((await run("lint", "manifest", "--changed", "--base", "main"))[0]).toBe(1);
  expect(out.join("\n")).toMatch(/changed against main: stock[\s\S]*unknown key 'sumary'/);
  expect((await run("lint", "manifest", "--team", "team-pricing"))[0]).toBe(1);
  expect((await run("lint", "manifest", "--team", "team-orders"))[0]).toBe(0);
  // A client alone in scope is held, with no service beside it.
  g("checkout", "-q", ".");
  appendFileSync("specs/customer-app/client.yaml", "sumary: A typo.\n");
  expect(await run("lint", "manifest", "--changed", "--base", "main")).toEqual([1, expect.stringContaining("customer-app/client.yaml:20: unknown key 'sumary'")]);

  expect(await run("lint", "manifest", "--base", "main")).toEqual([1, "sysspec lint manifest: --base goes with --changed"]);
});

test("the diff gates and the change report take the same scope", async () => {
  g("checkout", "-q", "-B", "work");
  // Two services each change a gated feature without a bump.
  for (const s of ["orders", "stock"]) appendFileSync(`specs/${s}/features/greet.feature`, "\n  Scenario: Another\n    When a thing happens\n    Then it is so\n");
  expect((await run("check", "version", "--base", "main"))[0]).toBe(1);
  expect(out.join("\n")).toMatch(/orders[\s\S]*stock/);
  expect((await run("check", "version", "--base", "main", "--service", "orders"))[0]).toBe(1);
  expect(out.join("\n")).not.toContain("stock");
  expect((await run("check", "version", "--base", "main", "--service", "basket,tax"))[0]).toBe(0);
  expect((await run("check", "version", "--base", "main", "--domain", "platform"))[0]).toBe(0);
  expect(await run("check", "compat", "--base", "main", "--service", "stock", "--team", "team-orders")).toEqual([
    0,
    "nothing in scope: no service or client to check",
  ]);

  expect(buildChange("main", "specs").services!.map((s) => s.name)).toEqual(["orders", "stock"]);
  const scoped = buildChange("main", "specs", { scope: ["stock"] });
  expect(scoped.services!.map((s) => s.name)).toEqual(["stock"]);
  expect(scoped.gates!.find((x) => x.gate === "check:version")!.lines.join(" ")).not.toContain("orders");
  expect(buildChange("main", "specs", { scope: ["basket"] })).toMatchObject({ present: false, reason: "nothing of basket differs from main" });
});

test("a service with no API contract is not a lint specs failure", async () => {
  mkdirSync("bare/notes", { recursive: true });
  writeFileSync("bare/notes/service.yaml", "name: notes\ntitle: Notes\nversion: 1.0.0\nartifacts: []\n");
  expect(await linters.specs(null, "bare")).toBe(0);
  expect(out).toEqual(["sysspec lint specs: ok - no API contracts for '*'"]);
});

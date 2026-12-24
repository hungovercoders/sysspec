/** The text the scaffold writes to be replaced: known where it is still
 * there, listed by doctor, said once at the end of a run, and left out
 * of the catalog rather than published as the suite's own words. */

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { parse } from "yaml";
import { examine } from "../src/doctor.js";
import { runInit } from "../src/scaffold.js";
import { isPlaceholderContact, isStarterText, SYSTEM_SUMMARY, unfilled, unfilledLine } from "../src/starter-text.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, "..", "dist", "cli.mjs");

let tmp: string;
let repo: string;
const specs = () => path.join(repo, "specs");

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-starter-"));
  repo = path.join(tmp, "repo");
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function rewrite(file: string, from: string | RegExp, to: string) {
  const text = readFileSync(file, "utf-8");
  const next = text.replace(from, to);
  expect(next, `${file} has ${from}`).not.toBe(text);
  writeFileSync(file, next);
}

test("the summary the template gives a system is the one the check knows", () => {
  const template = parse(readFileSync(path.join(here, "..", "templates", "init", "specs", "system.yaml"), "utf-8"));
  expect(template.summary.replace(/\s+/g, " ").trim()).toBe(SYSTEM_SUMMARY);
  expect(isStarterText(template.summary)).toBe(true);
});

test("a fresh scaffold has four things to fill in, with either starter", () => {
  expect(runInit(repo, "com.example", "hungovercoders/sysspec")).toBe(0);
  expect(unfilled(specs()).map((u) => [path.basename(u.file), u.what])).toEqual([
    ["system.yaml", "the summary of the system"],
    ["teams.yaml", "the summary of team team-greeter"],
    ["teams.yaml", "the contact of team team-greeter, team-greeter@example.com"],
    ["domains.yaml", "the summary of domain examples"],
  ]);
  const named = path.join(tmp, "named");
  expect(runInit(named, "com.example", "hungovercoders/sysspec", "Acme Commerce", "Sales", { service: "orders", thing: "order" })).toBe(0);
  expect(unfilled(path.join(named, "specs")).map((u) => u.what)).toEqual([
    "the summary of the system",
    "the summary of team team-orders",
    "the contact of team team-orders, team-orders@example.com",
    "the summary of domain sales",
  ]);
});

test("what the owner has said is not starter text, and the line goes when the last of it does", () => {
  expect(runInit(repo, "com.example", "hungovercoders/sysspec")).toBe(0);
  expect(unfilledLine(unfilled(specs()))).toBe(
    `note: 4 things in ${specs()}/system.yaml, ${specs()}/teams.yaml and ${specs()}/domains.yaml are still the scaffold's starter text - sysspec doctor lists them`,
  );
  rewrite(path.join(specs(), "system.yaml"), /summary: >\n(  .*\n)+/, "summary: Greets people, and remembers that it did.\n");
  rewrite(path.join(specs(), "teams.yaml"), "Owns the starter service. Replace it with your first real team.", "Runs the greeter.");
  rewrite(path.join(specs(), "domains.yaml"), "Holds the starter service. Replace it with your first real business domain.", "Welcoming people.");
  expect(unfilledLine(unfilled(specs()))).toBe(
    `note: one thing in ${specs()}/teams.yaml is still the scaffold's starter text - sysspec doctor lists it`,
  );
  rewrite(path.join(specs(), "teams.yaml"), "team-greeter@example.com", "greeter@acme.test.example.co");
  expect(unfilled(specs())).toEqual([]);
  expect(unfilledLine([])).toBeNull();
  expect(examine(repo).starter_text).toEqual([]);
});

test("an address at a domain reserved for examples is a placeholder; a real one is not", () => {
  for (const address of ["team-a@example.com", "a@EXAMPLE.org", "a@sub.example.net", "a@team.example", "a@x.invalid"]) {
    expect(isPlaceholderContact(address), address).toBe(true);
  }
  for (const address of ["team-a@acme.com", "#payments", "a@examples.com", "a@example.co.uk", "https://acme.com/example"]) {
    expect(isPlaceholderContact(address), address).toBe(false);
  }
});

test("the demo suite, which says its own words, has none", () => {
  expect(unfilled(path.join(here, "..", "..", "specs"))).toEqual([]);
});

test("doctor lists it, and the catalog's data leaves it out and says what is missing", () => {
  expect(runInit(repo, "com.example", "hungovercoders/sysspec")).toBe(0);
  const report = examine(repo);
  expect(report.starter_text).toHaveLength(4);
  // Notes: the verdict is about the tools.
  expect(report.verdict).toBe(report.missing.length ? "missing" : "ok");

  const site = path.join(tmp, "site-src");
  const res = spawnSync(process.execPath, [cli, "catalog", "data", "--catalog-dir", site, "--no-change"], { cwd: repo, encoding: "utf-8" });
  expect(res.status, res.stderr).toBe(0);
  const data = JSON.parse(readFileSync(path.join(site, "src", "data", "specs.json"), "utf-8"));
  expect(data.system.summary).toBe("");
  expect(data.teams[0].summary).toBe("");
  expect(data.domains[0].summary).toBe("");
  expect(data.unfilled.map((u: { what: string }) => u.what)).toContain("the summary of the system");
  expect(JSON.stringify(data)).not.toContain("in a sentence or two");
  // A service's own summary is the starter service's, and is its own.
  expect(data.services[0].summary).not.toBe("");
});

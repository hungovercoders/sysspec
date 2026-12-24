/** The suite the scale budgets are measured against: any size, the same
 * every time, and one the lint accepts. */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { afterAll, expect, test, vi } from "vitest";
// @ts-expect-error - a plain module, no types
import { scaleSuite, writeScaleSuite } from "./fixtures/scale-suite.mjs";
import { runLint } from "../src/manifest-lint.js";

const dir = mkdtempSync(path.join(tmpdir(), "sysspec-scale-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("the same count gives the same suite, at any size", () => {
  expect(JSON.stringify(scaleSuite(300))).toBe(JSON.stringify(scaleSuite(300)));
  const { services, teams, domains } = scaleSuite(300);
  expect(services).toHaveLength(300);
  expect(new Set(services.map((s: any) => s.name)).size).toBe(300);
  expect(teams).toHaveLength(75);
  expect(domains).toHaveLength(25);
  // Every domain has services, and an owner that is one of the teams.
  for (const d of domains) {
    expect(d.services.length).toBeGreaterThan(0);
    expect(teams.map((t: any) => t.name)).toContain(d.owner);
  }
  // Connected: every service but the first consumes an earlier one's event.
  expect(services.slice(1).every((s: any) => s.consumes.length > 0)).toBe(true);
  expect(() => scaleSuite(0)).toThrow(/1 or more/);
});

test("a written suite passes lint manifest and carries a release tag per service per version", () => {
  const out = path.join(dir, "suite");
  writeScaleSuite(out, 14, 3);
  const cwd = process.cwd();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const errors: string[] = [];
  vi.spyOn(console, "error").mockImplementation((m) => errors.push(String(m)));
  process.chdir(out);
  try {
    expect([runLint(null, "specs"), errors]).toEqual([0, []]);
    expect(log.mock.calls.flat().join("\n")).toContain("14 manifest(s) and 5 client(s) consistent");
  } finally {
    process.chdir(cwd);
    vi.restoreAllMocks();
  }
  const tags = execFileSync("git", ["tag"], { cwd: out, encoding: "utf-8" }).trim().split("\n");
  expect(tags).toHaveLength(14 * 3);
  expect(tags).toContain("orders/v1.0.2");
});

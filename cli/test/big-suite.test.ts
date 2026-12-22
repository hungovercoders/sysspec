/** The many-service fixture is a real suite: the dialect's own linter
 * accepts it, and the catalog's data is emitted for every service. */

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
// @ts-expect-error a plain script, also run by hand and by task docs:big
import { bigSuite, writeBigSuite } from "./fixtures/big-suite.mjs";

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "cli.mjs");
let tmp: string;

beforeAll(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-big-"));
  writeBigSuite(tmp, 24);
  execFileSync("git", ["init", "-q", "."], { cwd: tmp });
  execFileSync("git", ["add", "-A"], { cwd: tmp });
  execFileSync("git", ["-c", "user.email=t@e.c", "-c", "user.name=t", "commit", "-qm", "fixture"], { cwd: tmp });
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

test("the suite is connected, acyclic and the same every time", () => {
  const services = bigSuite(24);
  expect(JSON.stringify(bigSuite(24))).toBe(JSON.stringify(services));
  expect(new Set(services.map((s: { domain: string }) => s.domain)).size).toBe(5);
  // Every service but the first consumes something published before it.
  expect(services.slice(1).every((s: { consumes: unknown[] }) => s.consumes.length > 0)).toBe(true);
  expect(() => bigSuite(99)).toThrow(/at most/);
});

test("the manifest linter accepts all 24 services", () => {
  const out = execFileSync(process.execPath, [cli, "lint", "manifest"], { cwd: tmp, encoding: "utf-8" });
  expect(out).toContain("24 manifest(s) consistent");
});

test("docs data is emitted for every service, each with its channel", () => {
  execFileSync(process.execPath, [cli, "docs", "data", "--site-dir", "site"], { cwd: tmp });
  const data = JSON.parse(readFileSync(path.join(tmp, "site", "src", "data", "specs.json"), "utf-8"));
  expect(data.services).toHaveLength(24);
  expect(new Set(data.services.flatMap((s: { produces: string[] }) => s.produces)).size).toBe(24);
});

test("the linter holds a concepts file per domain across all 24 services", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sysspec-big-concepts-"));
  try {
    writeBigSuite(dir, 24, "com.example", { concepts: true });
    const out = execFileSync(process.execPath, [cli, "lint", "manifest"], { cwd: dir, encoding: "utf-8" });
    expect(out).toContain("24 manifest(s) consistent");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

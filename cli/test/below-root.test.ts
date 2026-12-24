/** The diff gates give the same verdict wherever the suite sits in the
 * repository: at its top, or a directory down beside the code it
 * describes. Git reports changed paths from the top; a gate that compared
 * them with paths from the working directory found nothing changed and
 * passed. */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { runBump } from "../src/bump.js";
import { buildChange } from "../src/change.js";
import { runGate as compatGate } from "../src/compat.js";
import { runGate as intentGate } from "../src/intent.js";
import { runGate as surfaceGate } from "../src/surface.js";
import { blob, changedSince, renamedSince } from "../src/util.js";
import { runGate as versionGate } from "../src/versioning.js";

const openapi = (extra = "", total = true) =>
  `openapi: 3.0.3
info:
  title: Shop
  version: 1.0.0
paths:
  /v1/orders:
    post:
      operationId: place_order_v1
      requestBody:
        content:
          application/json:
            schema:
              type: object
              properties:
                sku: { type: string }
${extra}      responses:
        '201':
          description: The order.
          content:
            application/json:
              schema:
                type: object
                required: [order_id${total ? ", total_pence" : ""}]
                properties:
                  order_id: { type: string }
${total ? "                  total_pence: { type: integer }\n" : ""}`;

const manifest = `name: shop
title: Shop
summary: Takes orders.
owner: team-shop
version: 1.0.0
artifacts:
  - { kind: openapi, path: contracts/openapi.v1.yaml, version: 1.0.0 }
  - { kind: feature, path: features/orders.feature, version: 1.0.0 }
`;

const feature = (then = "Then the order_id and total_pence are returned") =>
  `Feature: Orders

  @operation:place_order_v1
  Scenario: An order is placed
    When an order for a sku is placed
    ${then}
`;

describe.each([
  ["at the top of the repository", ""],
  ["a directory below the top", "platform"],
  ["two directories below the top", "apps/shop"],
])("the diff gates, with the suite %s", (_where, below) => {
  let repo: string;
  let logs: string[];
  let errors: string[];
  const cwd = process.cwd();
  const g = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf-8" });
  const here = (rel: string) => path.join(repo, below, rel);
  const put = (rel: string, text: string) => {
    mkdirSync(path.dirname(here(rel)), { recursive: true });
    writeFileSync(here(rel), text);
  };
  const read = (rel: string) => readFileSync(here(rel), "utf-8");

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), "sysspec-below-"));
    logs = [];
    errors = [];
    vi.spyOn(console, "log").mockImplementation((m) => logs.push(String(m)));
    vi.spyOn(console, "error").mockImplementation((m) => errors.push(String(m)));
    g("init", "-q", "-b", "main", ".");
    put("specs/shop/service.yaml", manifest);
    put("specs/shop/contracts/openapi.v1.yaml", openapi());
    put("specs/shop/features/orders.feature", feature());
    put("mocks/shop.rest.examples.yaml", "metadata:\n  name: Shop\n  version: 1.0.0\n");
    put("tool/package.json", '{ "version": "1.0.0" }\n');
    put("tool/src/index.ts", "export {};\n");
    // Something beside the suite, which no gate may mistake for it.
    writeFileSync(path.join(repo, "README.md"), "A repository.\n");
    g("add", "-A");
    g("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "base");
    g("branch", "base");
    process.chdir(path.join(repo, below));
  });

  afterEach(() => {
    process.chdir(cwd);
    rmSync(repo, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  test("git's paths are read from the working directory", () => {
    put("specs/shop/features/orders.feature", feature("Then the order is accepted"));
    writeFileSync(path.join(repo, "README.md"), "Changed.\n");
    expect(changedSince("base")).toContain("specs/shop/features/orders.feature");
    expect(blob("base", "specs/shop/features/orders.feature")).toBe(feature());
    expect(blob("base", "specs/shop/features/absent.feature")).toBeNull();
    g("mv", path.join(below, "specs/shop/features/orders.feature"), path.join(below, "specs/shop/features/placing.feature"));
    expect(renamedSince("base").get("specs/shop/features/placing.feature")).toBe("specs/shop/features/orders.feature");
  });

  test("check version refuses a changed artifact that kept its version", () => {
    put("specs/shop/features/orders.feature", feature("Then the order is accepted"));
    expect(versionGate("base", "specs")).toBe(1);
    expect(errors.join("\n")).toMatch(/orders\.feature:\d+: \(feature\) changed but version stayed at 1\.0\.0 {2}\[changed-without-bump\]/);
  });

  test("bump writes the versions the change owes, and check version then passes", () => {
    put("specs/shop/features/orders.feature", feature("Then the order is accepted"));
    expect(runBump("base", null, "specs", "mocks", "patch")).toBe(0);
    expect(read("specs/shop/service.yaml")).toMatch(/^version: 1\.1\.0$/m);
    expect(read("specs/shop/service.yaml")).toMatch(/orders\.feature, version: 1\.1\.0/);
    expect(versionGate("base", "specs")).toBe(0);
    expect(logs.join("\n")).toMatch(/1 gated artifact\(s\) changed, all versioned correctly/);
  });

  test("check compat refuses a breaking change that took no major", () => {
    put("specs/shop/contracts/openapi.v1.yaml", openapi("", false));
    expect(compatGate("base", null, "specs")).toBe(1);
  });

  test("check intent reads the changed contract", () => {
    put("specs/shop/contracts/openapi.v1.yaml", openapi("                gift_note: { type: string }\n"));
    expect(intentGate("base", null, "specs")).toBe(1);
    expect(errors.join("\n")).toMatch(/new schema element 'gift_note'/);
  });

  test("sysspec change reports the change, and that the gates refuse it", () => {
    put("specs/shop/contracts/openapi.v1.yaml", openapi("", false));
    const report = buildChange("base", "specs");
    expect(report.present).toBe(true);
    expect(report.allowed).toBe(false);
    expect(report.services?.map((s) => s.name)).toEqual(["shop"]);
  });

  test("check surface sees a change under its paths", () => {
    put("tool/src/index.ts", "export const changed = true;\n");
    expect(surfaceGate("base", "tool/package.json", "version", ["tool/"])).toBe(1);
  });

  test("a change beside the suite is no change to it", () => {
    writeFileSync(path.join(repo, "README.md"), "Changed.\n");
    expect(versionGate("base", "specs")).toBe(0);
    expect(buildChange("base", "specs").present).toBe(false);
  });
});

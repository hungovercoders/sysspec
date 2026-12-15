/** sysspec bump: the arithmetic, the in-place edit, and a scratch spec
 * repo where a compatible and a breaking change get the bumps the
 * version gate then accepts.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { increment, levelOf, runBump, setScalar } from "../src/bump.js";
import { runGate as versionGate } from "../src/versioning.js";

test("increment and levelOf", () => {
  expect(increment("1.2.3", "patch")).toBe("1.2.4");
  expect(increment("1.2.3", "minor")).toBe("1.3.0");
  expect(increment("1.2.3", "major")).toBe("2.0.0");
  expect(() => increment("dev", "minor")).toThrow(/by hand/);
  expect(() => increment("1.0.0-rc.1", "minor")).toThrow(/by hand/);
  expect(levelOf("1.2.3", "2.0.0")).toBe("major");
  expect(levelOf("1.2.3", "1.3.0")).toBe("minor");
  expect(levelOf("1.2.3", "1.2.4")).toBe("patch");
});

test("setScalar changes one value and nothing else, keeping its quotes", () => {
  const text = "# top\nversion: '1.0.0'   # pinned\nsummary: >\n  folded\n  text\nartifacts:\n  - path: a.yaml\n    version: 2.0.0\n";
  expect(setScalar(text, ["version"], "1.1.0")).toBe(text.replace("'1.0.0'", "'1.1.0'"));
  expect(setScalar(text, ["artifacts", 0, "version"], "3.0.0")).toBe(text.replace("2.0.0", "3.0.0"));
  expect(setScalar(text, ["missing"], "x")).toBeNull();
});

let tmp: string;
let cwd: string;
let logs: string[];

const openapi = (extra = "", required = "[id, total]") => `openapi: 3.0.3
info:
  title: Orders API
  version: 1.0.0
paths:
  /orders/{id}:
    get:
      operationId: getOrder
      parameters:
        - { name: id, in: path, required: true, schema: { type: string } }
      responses:
        "200":
          description: ok
          content:
            application/json:
              schema:
                type: object
                required: ${required}
                properties:
                  id: { type: string }
                  total: { type: integer }
${extra}`;

const git = (...args: string[]) =>
  execFileSync("git", args, {
    cwd: tmp,
    encoding: "utf-8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com",
      GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com",
    },
  });
const file = (rel: string) => path.join(tmp, rel);
const read = (rel: string) => readFileSync(file(rel), "utf-8");

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-bump-"));
  cwd = process.cwd();
  mkdirSync(file("specs/orders/openapi"), { recursive: true });
  mkdirSync(file("specs/orders/features"));
  mkdirSync(file("mocks"));
  writeFileSync(
    file("specs/orders/service.yaml"),
    `name: orders
version: 2.1.0   # the surface consumers pin
summary: >
  Orders,
  folded.
artifacts:
  - kind: openapi
    path: openapi/orders.openapi.yaml
    version: 1.0.0
  - kind: feature
    path: features/place.feature
    version: "1.4.2"
`,
  );
  writeFileSync(file("specs/orders/openapi/orders.openapi.yaml"), openapi());
  writeFileSync(file("specs/orders/features/place.feature"), "Feature: place\n");
  writeFileSync(file("mocks/orders.rest.examples.yaml"), "metadata:\n  name: Orders API\n  version: 1.0.0\n");
  writeFileSync(file("mocks/orders.events.examples.yaml"), "metadata:\n  name: Orders\n  version: 1.0.0\n");
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  git("branch", "base");
  process.chdir(tmp);
  logs = [];
  vi.spyOn(console, "log").mockImplementation((m) => logs.push(String(m)));
});

afterEach(() => {
  process.chdir(cwd);
  rmSync(tmp, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const bump = (level = "minor") => runBump("base", null, "specs", "mocks", level);

test("nothing changed, nothing bumped", () => {
  expect(bump()).toBe(0);
  expect(git("status", "--porcelain")).toBe("");
});

test("a feature change takes --level, the service follows, and only the numbers move", () => {
  writeFileSync(file("specs/orders/features/place.feature"), "Feature: place an order\n");
  const before = read("specs/orders/service.yaml");
  expect(bump("patch")).toBe(0);
  expect(read("specs/orders/service.yaml")).toBe(
    before.replace('"1.4.2"', '"1.4.3"').replace("version: 2.1.0 ", "version: 2.1.1 "),
  );
  expect(versionGate("base", "specs")).toBe(0);
  bump("patch");
  expect(logs.at(-1)).toMatch(/nothing to bump/);
});

test("a compatible contract change is a minor in the manifest, the contract and its examples", () => {
  writeFileSync(file("specs/orders/openapi/orders.openapi.yaml"), openapi("                  note: { type: string }\n"));
  expect(bump()).toBe(0);
  expect(read("specs/orders/service.yaml")).toMatch(/version: 2\.2\.0[\s\S]*version: 1\.1\.0[\s\S]*"1\.4\.2"/);
  expect(read("specs/orders/openapi/orders.openapi.yaml")).toContain("  version: 1.1.0\n");
  expect(read("mocks/orders.rest.examples.yaml")).toContain("version: 1.1.0");
  expect(read("mocks/orders.events.examples.yaml")).toContain("version: 1.0.0");
  expect(versionGate("base", "specs")).toBe(0);
});

test("a breaking change is a major whatever --level says, and lifts an earlier smaller bump", () => {
  writeFileSync(file("specs/orders/openapi/orders.openapi.yaml"), openapi("                  note: { type: string }\n"));
  bump("patch");
  expect(read("specs/orders/service.yaml")).toMatch(/version: 2\.1\.1[\s\S]*version: 1\.0\.1/);
  writeFileSync(
    file("specs/orders/openapi/orders.openapi.yaml"),
    read("specs/orders/openapi/orders.openapi.yaml").replace("[id, total]", "[id]"),
  );
  expect(bump("patch")).toBe(0);
  expect(read("specs/orders/service.yaml")).toMatch(/version: 3\.0\.0[\s\S]*version: 2\.0\.0/);
  expect(read("specs/orders/openapi/orders.openapi.yaml")).toContain("  version: 2.0.0\n");
  expect(read("mocks/orders.rest.examples.yaml")).toContain("version: 2.0.0");
  expect(logs.join("\n")).toMatch(/takes a major, whatever --level says/);
});

test("--level must be a level", () => {
  expect(() => bump("huge")).toThrow(/patch, minor or major/);
});

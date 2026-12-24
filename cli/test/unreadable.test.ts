/** A file that is not YAML is named, on one line, and one such file does
 * not stop the others being held. */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { runLint } from "../src/manifest-lint.js";
import { Exit, loadYaml, yamlOf } from "../src/util.js";
import { runGate as versionGate } from "../src/versioning.js";

const NOT_YAML = "kind: Service: nope\n";
const manifest = (name: string) =>
  `name: ${name}\ntitle: ${name}\nsummary: A service.\nowner: team-${name}\nversion: 1.0.0\nartifacts: []\n`;

let repo: string;
let errors: string[];
const cwd = process.cwd();
const put = (rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  writeFileSync(path.join(repo, rel), text);
};

beforeEach(() => {
  repo = mkdtempSync(path.join(tmpdir(), "sysspec-unreadable-"));
  errors = [];
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation((m) => errors.push(String(m)));
  for (const name of ["alpha", "beta", "gamma"]) put(`specs/${name}/service.yaml`, manifest(name));
  process.chdir(repo);
});

afterEach(() => {
  process.chdir(cwd);
  rmSync(repo, { recursive: true, force: true });
  vi.restoreAllMocks();
});

test("a YAML error names the file, on one line", () => {
  put("specs/alpha/service.yaml", NOT_YAML);
  expect(() => loadYaml("specs/alpha/service.yaml")).toThrow(Exit);
  expect(() => loadYaml("specs/alpha/service.yaml")).toThrow(
    /^specs\/alpha\/service\.yaml is not readable YAML: .* at line 1, column 7$/,
  );
  expect(() => yamlOf(NOT_YAML, "the base of specs/alpha/service.yaml")).toThrow(
    /^the base of specs\/alpha\/service\.yaml is not readable YAML: /,
  );
});

test("a file that is absent is named too", () => {
  expect(() => loadYaml("specs/alpha/contracts/openapi.v1.yaml")).toThrow(
    "specs/alpha/contracts/openapi.v1.yaml does not exist",
  );
});

test("lint manifest names every manifest that is not YAML in one run, and still holds the rest", () => {
  put("specs/alpha/service.yaml", NOT_YAML);
  put("specs/gamma/service.yaml", NOT_YAML);
  // beta is readable, and has a fault of its own to be found.
  put("specs/beta/service.yaml", manifest("beta").replace("artifacts: []", "artifacts:\n  - { kind: openapi, path: contracts/openapi.v1.yaml, version: 1.0.0 }"));
  expect(runLint(null, "specs")).toBe(1);
  const out = errors.join("\n");
  expect(out).toContain("specs/alpha/service.yaml is not readable YAML");
  expect(out).toContain("specs/gamma/service.yaml is not readable YAML");
  expect(out).toContain("beta: declared artifact missing on disk: contracts/openapi.v1.yaml");
});

test("lint manifest scoped to the unreadable service names its file, not 'no such service'", () => {
  put("specs/alpha/service.yaml", NOT_YAML);
  expect(runLint("alpha", "specs")).toBe(1);
  expect(errors.join("\n")).toContain("specs/alpha/service.yaml is not readable YAML");
  expect(errors.join("\n")).not.toContain("no such service");
});

test("lint manifest names an artifact that is not YAML, and still holds the next service", () => {
  put("specs/alpha/service.yaml", manifest("alpha").replace("artifacts: []", "artifacts:\n  - { kind: openapi, path: contracts/openapi.v1.yaml, version: 1.0.0 }"));
  put("specs/alpha/contracts/openapi.v1.yaml", "openapi: 3: x\n");
  put("specs/beta/service.yaml", manifest("beta").replace("artifacts: []", "artifacts:\n  - { kind: openapi, path: contracts/openapi.v1.yaml, version: 1.0.0 }"));
  expect(runLint(null, "specs")).toBe(1);
  const out = errors.join("\n");
  expect(out).toContain("specs/alpha/contracts/openapi.v1.yaml is not readable YAML");
  expect(out).toContain("beta: declared artifact missing on disk");
});

test("a diff gate refuses a manifest that is not YAML by name", () => {
  const g = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf-8" });
  g("init", "-q", "-b", "main", ".");
  g("add", "-A");
  g("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "base");
  put("specs/beta/service.yaml", NOT_YAML);
  expect(() => versionGate("main", "specs")).toThrow(/^specs\/beta\/service\.yaml is not readable YAML: /);
});

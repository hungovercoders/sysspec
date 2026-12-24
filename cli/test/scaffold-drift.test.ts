/** What `sysspec doctor` says of a suite whose own files have not kept
 * up with what this version scaffolds: notes, and never a failure. */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { examine } from "../src/doctor.js";
import { behind } from "../src/scaffold-drift.js";
import { runInit } from "../src/scaffold.js";

let tmp: string;
let repo: string;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-behind-"));
  repo = path.join(tmp, "repo");
  vi.spyOn(console, "log").mockImplementation(() => {});
  expect(runInit(repo, "com.example", "hungovercoders/sysspec")).toBe(0);
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const taskfile = () => path.join(repo, "Taskfile.yml");
function rewrite(file: string, from: string | RegExp, to: string) {
  const text = readFileSync(file, "utf-8");
  const next = text.replace(from, to);
  expect(next, `${file} has ${from}`).not.toBe(text);
  writeFileSync(file, next);
}

test("a suite scaffolded today is behind on nothing", () => {
  expect(behind(repo)).toEqual([]);
  expect(examine(repo).behind).toEqual([]);
});

test("a directory that is not a scaffolded suite is not judged", () => {
  expect(behind(tmp)).toBeNull();
  writeFileSync(path.join(tmp, "Taskfile.yml"), "version: '3'\ntasks:\n  ci:\n    cmds:\n      - task: lint\n");
  expect(behind(tmp)).toBeNull();
  writeFileSync(path.join(tmp, "Taskfile.yml"), "not: [yaml");
  expect(behind(tmp)).toBeNull();
});

test("a tier that lists its checks is named, with the command that replaces it", () => {
  rewrite(
    taskfile(),
    /  ci:gates:\n(.*\n)*?    cmds:\n.*\n/,
    "  ci:gates:\n    cmds:\n      - task: lint\n      - task: check:gates\n",
  );
  const found = behind(repo)!;
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({ where: "Taskfile.yml" });
  expect(found[0].what).toBe("task ci:gates lists its checks, so a check a later sysspec gains is not run here");
  expect(found[0].fix).toContain("sysspec ci gates");
  expect(found[0].fix).toContain("https://sysspec.dev/upgrading/#a-suite-whose-taskfile-lists-its-checks");
});

test("a task today's scaffold has and the suite does not is named; an alias counts as having it", () => {
  rewrite(taskfile(), /  trace:\n(.*\n)*?\n/, "");
  expect(behind(repo)!.map((b) => b.what)).toEqual(["has no task trace"]);
  // An older suite's docs:* names are the catalog:* tasks.
  rewrite(taskfile(), "  catalog:diagrams:\n    aliases: [docs:diagrams]", "  docs:diagrams:\n    aliases: [catalog:diagrams]");
  expect(behind(repo)!.map((b) => b.what)).toEqual(["has no task trace"]);
});

test("a copy of the catalog's source, a workflow that is not there and a pin Renovate does not see", () => {
  mkdirSync(path.join(repo, "docs-site"));
  writeFileSync(path.join(repo, "docs-site", "package.json"), "{}");
  rmSync(path.join(repo, ".github", "workflows", "change.yml"));
  rewrite(path.join(repo, "renovate.json"), /,\s*"\/\^\\\\\.github\/workflows\/\[\^\/\]\+\\\\\.ya\?ml\$\/"/, "");
  const found = behind(repo)!;
  expect(found.map((b) => b.where)).toEqual(["docs-site/", ".github/workflows/", "renovate.json"]);
  expect(found[0].fix).toContain("#a-suite-with-a-docs-site");
  expect(found[1].what).toBe("has no change.yml");
  expect(found[2].what).toContain("does not look for the sysspec pin in .github/workflows/teams.yml");
  // Notes: the verdict is about the tools, and these do not change it.
  const report = examine(repo);
  expect(report.behind).toHaveLength(3);
  expect(report.verdict).toBe(report.missing.length ? "missing" : "ok");
});

test("a .mcp.json that runs the server as a package of its own is named", () => {
  rewrite(path.join(repo, ".mcp.json"), /"sysspec@[0-9.]+", "mcp"/, '"sysspec-mcp@1.0.3"');
  const found = behind(repo)!;
  expect(found.map((b) => b.where)).toEqual([".mcp.json"]);
  expect(found[0].what).toContain("pinned apart from the CLI");
  expect(found[0].fix).toContain('"sysspec@<pin>", "mcp"');
});

test("the anchors the notes link are headings of the Upgrading page", () => {
  const page = readFileSync(path.join(__dirname, "..", "..", "website", "src", "content", "docs", "upgrading.md"), "utf-8");
  const slug = (h: string) => h.toLowerCase().replace(/[`"']/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const anchors = [...page.matchAll(/^## (.+)$/gm)].map((m) => slug(m[1]));
  for (const want of ["what-the-suite-keeps", "a-suite-with-a-docs-site", "a-suite-whose-taskfile-lists-its-checks", "a-pin-renovate-does-not-move", "the-mcp-server"]) {
    expect(anchors).toContain(want);
  }
});

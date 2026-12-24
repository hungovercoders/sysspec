/** `sysspec ci`: what a suite's tiers and groups run is this version's
 * to say, so a scaffolded Taskfile only names them. */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import { parse } from "yaml";

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, "..", "dist", "cli.mjs");

let tmp: string;
let repo: string;

function sysspec(args: string[], env: Record<string, string> = {}) {
  const res = spawnSync(process.execPath, [cli, ...args], {
    cwd: repo,
    encoding: "utf-8",
    env: { ...process.env, GITHUB_REPOSITORY: "", DOCS_SITE_BASE: "", GITHUB_ACTIONS: "", GITHUB_STEP_SUMMARY: "", ...env },
  });
  return { code: res.status, out: res.stdout, err: res.stderr, lines: res.stdout.trimEnd().split("\n") };
}
const planned = (...args: string[]) => sysspec(["ci", ...args, "--dry-run"]).lines;

beforeAll(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-ci-"));
  repo = path.join(tmp, "repo");
  const init = spawnSync(process.execPath, [cli, "init", repo, "--org", "com.acme"], { encoding: "utf-8" });
  expect(init.status, init.stderr).toBe(0);
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const GATES = ["sysspec lint", "sysspec check", "sysspec codeowners --check"];
const CATALOG = ["sysspec catalog build", "sysspec catalog diagrams", "sysspec site check --dir site --base-path / --sample"];
const MOCKS = ["sysspec mocks test --serve"];
const MICROCKS = ["sysspec mocks load", "sysspec contract test", "sysspec mocks test", "sysspec mocks down"];

test("the groups, the tiers and the lot are the commands a person would run", () => {
  expect(planned("gates")).toEqual(GATES);
  expect(planned("catalog")).toEqual(CATALOG);
  expect(planned("mocks")).toEqual(MOCKS);
  // Every check is in exactly one group, so the jobs together are all of it.
  expect(planned()).toEqual([...GATES, ...CATALOG, ...MOCKS]);
  expect(planned("--before", "commit")).toEqual(["sysspec lint --changed", "sysspec check"]);
  expect(planned("--before", "push")).toEqual(planned());
  // Green needs no Docker: nothing in it starts the Microcks stack. The
  // group that does is asked for by name.
  expect(planned().filter((c) => /mocks (load|up|down)|contract test|mocks test$/.test(c))).toEqual([]);
  expect(planned("microcks")).toEqual(MICROCKS);
});

test("a scope, the specs root and every page reach the commands that take them", () => {
  expect(planned("gates", "--service", "orders,stock", "--specs-dir", "suite/specs")).toEqual([
    "sysspec lint --service orders,stock --specs-dir suite/specs",
    "sysspec check --service orders,stock --specs-dir suite/specs",
    "sysspec codeowners --check --specs-dir suite/specs",
  ]);
  expect(planned("catalog", "--all-pages").at(-1)).toBe("sysspec site check --dir site --base-path /");
  expect(planned("mocks", "--service", "orders")).toEqual(["sysspec mocks test --serve --service orders"]);
  expect(planned("microcks", "--service", "orders").at(-1)).toBe("sysspec mocks down");
  // In GitHub Actions the site is under /<repository>, where Pages puts it.
  expect(sysspec(["ci", "catalog", "--dry-run"], { GITHUB_REPOSITORY: "acme/specs" }).lines.at(-1)).toContain("--base-path /specs ");
  expect(sysspec(["ci", "catalog", "--dry-run"], { GITHUB_REPOSITORY: "acme/specs", DOCS_SITE_BASE: "/" }).lines.at(-1)).toContain("--base-path / ");
});

test("after a check fails the rest are not run, and the last lines say which", () => {
  const res = sysspec(["ci", "gates", "--specs-dir", "nowhere"]);
  expect(res.code).toBe(2);
  expect(res.err).toContain("> sysspec lint --specs-dir nowhere");
  expect(res.err).not.toContain("> sysspec check");
  expect(res.err).toContain("  COULD NOT RUN  sysspec lint");
  expect(res.err).toContain("  not run  sysspec check");
  expect(res.err).toContain("  not run  sysspec codeowners --check");
  expect(res.lines.at(-1)).toBe("sysspec ci (gates): COULD NOT RUN - 0 of 3 check(s) passed");
});

test("the Microcks stack is stopped when a mock check fails", () => {
  // A docker that cannot start anything: the load fails, and the stack
  // it may have half started is still taken down.
  const bin = path.join(tmp, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, "docker"), "#!/bin/sh\necho \"docker $*\" >> \"$DOCKER_LOG\"\nexit 1\n", { mode: 0o755 });
  const log = path.join(tmp, "docker.log");
  const res = sysspec(["ci", "microcks"], { PATH: `${bin}${path.delimiter}${process.env.PATH}`, DOCKER_LOG: log });
  expect(res.code).toBe(2);
  expect(res.err).toContain("> sysspec mocks load");
  expect(res.err).not.toContain("> sysspec contract test");
  expect(res.err).toContain("> sysspec mocks down");
  expect(readFileSync(log, "utf-8").trimEnd().split("\n").at(-1)).toMatch(/^docker compose .* down/);
  // Stopping it is not a check: three are counted.
  expect(res.lines.at(-1)).toBe("sysspec ci (microcks): COULD NOT RUN - 0 of 3 check(s) passed");
});

test("the scaffold is green with no Docker on the machine", () => {
  // A docker that says so if anything calls it.
  const bin = path.join(tmp, "nodocker");
  mkdirSync(bin, { recursive: true });
  const log = path.join(tmp, "nodocker.log");
  writeFileSync(path.join(bin, "docker"), "#!/bin/sh\necho \"docker $*\" >> \"$DOCKER_LOG\"\nexit 1\n", { mode: 0o755 });
  const res = sysspec(["ci", "mocks"], { PATH: `${bin}${path.delimiter}${process.env.PATH}`, DOCKER_LOG: log });
  expect(res.code, res.err + res.out).toBe(0);
  expect(res.lines.at(-1)).toBe("sysspec ci (mocks): ok - 1 of 1 check(s) passed");
  expect(existsSync(log)).toBe(false);
});

test("a group there is not, a tier there is not and both at once are exit 2", () => {
  expect(sysspec(["ci", "lints"])).toMatchObject({ code: 2, err: expect.stringContaining("the groups are gates, catalog, mocks, microcks; got 'lints'") });
  expect(sysspec(["ci", "--before", "merge"])).toMatchObject({ code: 2, err: expect.stringContaining("--before is commit or push") });
  expect(sysspec(["ci", "gates", "--before", "push"])).toMatchObject({ code: 2, err: expect.stringContaining("a group or --before, not both") });
});

test("the scaffold's tiers and groups name no check themselves", () => {
  const tasks = parse(readFileSync(path.join(repo, "Taskfile.yml"), "utf-8")).tasks;
  const one = (task: string) => {
    expect(tasks[task].cmds, task).toHaveLength(1);
    return tasks[task].cmds[0].replace(/\s+/g, " ").trim();
  };
  expect(one("ci")).toBe("npx -y {{.SYSSPEC}} ci {{if .SERVICE}}--service {{.SERVICE}}{{end}} {{.CLI_ARGS}}");
  expect(one("ci:gates")).toContain("npx -y {{.SYSSPEC}} ci gates ");
  expect(one("ci:catalog")).toContain("npx -y {{.SYSSPEC}} ci catalog ");
  expect(one("ci:mocks")).toContain("npx -y {{.SYSSPEC}} ci mocks ");
  expect(one("ci:microcks")).toContain("npx -y {{.SYSSPEC}} ci microcks ");
  expect(one("check:fast")).toContain("npx -y {{.SYSSPEC}} ci --before commit ");
  expect(one("check")).toContain("npx -y {{.SYSSPEC}} ci --before push ");
  // And the hooks and the workflow still call them by those names.
  expect(readFileSync(path.join(repo, ".githooks", "pre-commit"), "utf-8")).toContain("task check:fast");
  expect(readFileSync(path.join(repo, ".githooks", "pre-push"), "utf-8")).toContain("task check");
  expect(readFileSync(path.join(repo, ".github", "workflows", "ci.yml"), "utf-8")).toContain("task-command: ci:${{ matrix.group }}");
});

test("Renovate sees every sysspec pin the scaffold writes", () => {
  const renovate = JSON.parse(readFileSync(path.join(repo, "renovate.json"), "utf-8"));
  const patterns = (dep: string): RegExp[] =>
    renovate.customManagers
      .filter((m: any) => m.depNameTemplate === dep)
      .flatMap((m: any) => m.managerFilePatterns.map((p: string) => new RegExp(p.slice(1, -1))));
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(path.join(repo, dir))) {
      if (name === ".git" || name === "node_modules") continue;
      const rel = dir ? `${dir}/${name}` : name;
      if (statSync(path.join(repo, rel)).isDirectory()) walk(rel);
      else files.push(rel);
    }
  };
  walk("");
  const pinned = (dep: string) => files.filter((f) => new RegExp(`(^|[^a-z-])${dep}@\\d`).test(readFileSync(path.join(repo, f), "utf-8")));
  expect(pinned("sysspec").sort()).toEqual([".github/workflows/teams.yml", ".mcp.json", "Taskfile.yml"]);
  // The MCP server ships with the CLI: there is one package to move.
  expect(pinned("sysspec-mcp")).toEqual([]);
  for (const dep of ["sysspec"]) {
    for (const file of pinned(dep)) {
      expect(patterns(dep).some((p) => p.test(file)), `${file} pins ${dep}@, and no Renovate manager for ${dep} matches it`).toBe(true);
    }
  }
});

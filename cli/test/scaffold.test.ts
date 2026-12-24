/** The init scaffold: renames land, substitutions apply, refusals hold. */

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { parse as parseYaml } from "yaml";
import { CI_GROUPS } from "../src/ci.js";
import { SYSSPEC_MCP } from "../src/pins.js";
import { runLint } from "../src/manifest-lint.js";
import { runInit } from "../src/scaffold.js";
import { compareVersions } from "../src/util.js";

let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-init-"));
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  vi.restoreAllMocks();
});

test("scaffold writes renamed dotfiles and substituted pins", () => {
  const target = path.join(tmp, "repo");
  expect(runInit(target, "com.example", "hungovercoders/sysspec")).toBe(0);

  for (const dotfile of [".gitignore", ".gherkin-lintrc", ".spectral.yaml", ".mcp.json", ".github", ".githooks"]) {
    expect(existsSync(path.join(target, dotfile)), dotfile).toBe(true);
  }
  // The README promises the hooks; git ignores one without its execute bit.
  for (const name of ["pre-commit", "pre-push"]) {
    const hook = path.join(target, ".githooks", name);
    expect(statSync(hook).mode & 0o111, `${name} is executable`).not.toBe(0);
  }
  // The commit tier stays fast: no docs build before every commit.
  expect(readFileSync(path.join(target, ".githooks", "pre-commit"), "utf-8")).toContain("task check:fast");
  expect(readFileSync(path.join(target, "Taskfile.yml"), "utf-8")).toContain("core.hooksPath .githooks");
  // The catalog's source is not copied: it is built from the package.
  expect(existsSync(path.join(target, "docs-site"))).toBe(false);
  expect(readFileSync(path.join(target, ".gitignore"), "utf-8")).toMatch(/^\.sysspec\/$/m);
  expect(readFileSync(path.join(target, "Taskfile.yml"), "utf-8")).not.toContain("docs-site");

  const ownVersion = JSON.parse(
    readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), "..", "package.json"), "utf-8"),
  ).version as string;
  const taskfile = readFileSync(path.join(target, "Taskfile.yml"), "utf-8");
  expect(taskfile).toContain(`sysspec@${ownVersion}`);
  expect(taskfile).not.toContain("__KIT_VERSION__");

  const mcp = readFileSync(path.join(target, ".mcp.json"), "utf-8");
  expect(mcp).toContain("sysspec-mcp@");
  expect(mcp).not.toContain("__MCP_VERSION__");
  expect(JSON.parse(mcp).mcpServers.sysspec.env.SPECS_DIR).toBe("specs");

  const workflows = readFileSync(path.join(target, ".github", "workflows", "ci.yml"), "utf-8");
  expect(workflows).toContain(`@v${ownVersion.split(".")[0]}`);

  // CI runs `task ci` as its groups, in parallel: the groups the workflow
  // names are the ones `sysspec ci` has, each with a task that runs it
  // (what each runs is the CLI's to say: test/ci.test.ts).
  const tasks = (parseYaml(taskfile) as { tasks: Record<string, { cmds: unknown[] }> }).tasks;
  const matrix = (parseYaml(workflows) as any).jobs.ci.strategy.matrix.group as string[];
  expect(matrix).toEqual(CI_GROUPS);
  for (const group of matrix) expect(tasks[`ci:${group}`].cmds).toEqual([expect.stringContaining(`{{.SYSSPEC}} ci ${group} `)]);
  expect((parseYaml(workflows) as any).jobs["ci-green"]).toMatchObject({ name: "ci green", needs: "ci", if: "always()" });
  // The scheduled members check runs the same pinned CLI, with its token from a secret.
  const teams = readFileSync(path.join(target, ".github", "workflows", "teams.yml"), "utf-8");
  expect(teams).toContain(`npx -y sysspec@${ownVersion} check teams`);
  expect(teams).toContain("secrets.ORG_MEMBERS_READ_TOKEN");

  // A pull request is told what its change does, by the reusable workflow at the same major.
  const change = readFileSync(path.join(target, ".github", "workflows", "change.yml"), "utf-8");
  expect(change).toContain(`/.github/workflows/sysspec-change.yml@v${ownVersion.split(".")[0]}`);
  expect(change).toContain("pull-requests: write");
  expect(readFileSync(path.join(target, "Taskfile.yml"), "utf-8")).toContain("npx -y {{.SYSSPEC}} change {{.CLI_ARGS}}");
  // The site check a push waits for loads one page of each kind, and
  // every page when asked.
  expect(readFileSync(path.join(target, "Taskfile.yml"), "utf-8")).toContain(
    'site check --dir site --base-path "${base:-/}" {{if not .ALL}}--sample{{end}}',
  );

  const asyncapi = readFileSync(
    path.join(target, "specs", "greeter", "contracts", "asyncapi.v1.yaml"),
    "utf-8",
  );
  expect(asyncapi).toContain("com.example");
  expect(asyncapi).not.toContain("__ORG__");

  // The starter shows every kind of contract, and a mock for each API.
  const manifest = readFileSync(path.join(target, "specs", "greeter", "service.yaml"), "utf-8");
  expect(manifest).toContain("contracts/openapi.v1.yaml");
  expect(manifest).toContain("contracts/datacontract.v1.yaml");
  expect(
    readFileSync(path.join(target, "specs", "greeter", "contracts", "datacontract.v1.yaml"), "utf-8"),
  ).not.toContain("__SYSTEM_DOMAIN__");
  for (const file of [
    path.join("specs", "greeter", "contracts", "openapi.v1.yaml"),
    path.join("specs", "greeter", "contracts", "datacontract.v1.yaml"),
    path.join("mocks", "greeter.rest.examples.yaml"),
    path.join("mocks", "greeter.events.examples.yaml"),
    // The starter's owner is a declared team, so the reference is held from day one.
    path.join("specs", "teams.yaml"),
  ]) {
    expect(existsSync(path.join(target, file)), file).toBe(true);
  }
});

test("the system manifest carries the suite's own name and org, and --domain names its first domain", () => {
  const target = path.join(tmp, "named");
  runInit(target, "com.acme", "o/r", "Acme Commerce", "Commerce");
  const system = readFileSync(path.join(target, "specs", "system.yaml"), "utf-8");
  expect(system).toContain("name: acme-commerce");
  expect(system).toContain("title: Acme Commerce");
  // One word, one thing: the system's domains are in domains.yaml alone.
  expect(system).not.toMatch(/^domain:/m);
  expect(system).toContain("org: com.acme");
  expect(system).not.toContain("__SYSTEM");
  // The starter service sits in that domain, by name, and domains.yaml declares it.
  expect(readFileSync(path.join(target, "specs", "domains.yaml"), "utf-8")).toContain(
    "- name: commerce\n    title: Commerce\n",
  );
  expect(readFileSync(path.join(target, "specs", "greeter", "service.yaml"), "utf-8")).toContain("domain: commerce\n");
  // The README heads with the same name, so the repo introduces itself.
  expect(readFileSync(path.join(target, "README.md"), "utf-8")).toContain("# Acme Commerce");
  // An agent opening the repo is told whose it is and how to work in it.
  const agents = readFileSync(path.join(target, "AGENTS.md"), "utf-8");
  expect(agents).toContain("the spec of record for Acme Commerce");
  expect(agents).toContain("/plugin marketplace add o/r");
  expect(agents).toContain("`author-service`");
  expect(agents).not.toMatch(/__[A-Z_]+__/);
  expect(readFileSync(path.join(target, "CLAUDE.md"), "utf-8")).toBe("@AGENTS.md\n");
});

test("without --system the title falls back to the org's last label", () => {
  const target = path.join(tmp, "derived");
  runInit(target, "com.example", "o/r");
  const system = readFileSync(path.join(target, "specs", "system.yaml"), "utf-8");
  expect(system).toContain("title: Example");
  expect(system).toContain("name: example");
  expect(system).not.toMatch(/^domain:/m);
  expect(readFileSync(path.join(target, "specs", "domains.yaml"), "utf-8")).toContain("- name: examples\n    title: Examples\n");
});

test("a non-reverse-DNS org is refused", () => {
  expect(() => runInit(path.join(tmp, "x"), "acme", "o/r")).toThrow("--org must be reverse-DNS");
});

test("a directory that holds only git's own is as good as empty", () => {
  const target = path.join(tmp, "cloned");
  mkdirSync(path.join(target, ".git"), { recursive: true });
  expect(runInit(target, "com.example", "o/r")).toBe(0);
  expect(existsSync(path.join(target, "specs", "system.yaml"))).toBe(true);
});

test("in a repository with files of the scaffold's names, nothing is written until they are kept", () => {
  const target = path.join(tmp, "busy");
  mkdirSync(path.join(target, "src"), { recursive: true });
  writeFileSync(path.join(target, "README.md"), "# My service\n");
  writeFileSync(path.join(target, ".gitignore"), "node_modules/\nsite\n");
  writeFileSync(path.join(target, "src", "index.js"), "// code\n");
  expect(() => runInit(target, "com.example", "o/r")).toThrow(
    /already has 2 files a suite is scaffolded with \(\.gitignore, README\.md\) - nothing was written\. Pass --keep-existing/,
  );
  expect(readdirSync(target).sort()).toEqual([".gitignore", "README.md", "src"]);

  expect(runInit(target, "com.example", "o/r", null, null, { service: null, thing: null }, true)).toBe(0);
  // Theirs are as they were, the suite is beside them...
  expect(readFileSync(path.join(target, "README.md"), "utf-8")).toBe("# My service\n");
  expect(readFileSync(path.join(target, "src", "index.js"), "utf-8")).toBe("// code\n");
  expect(existsSync(path.join(target, "specs", "greeter", "service.yaml"))).toBe(true);
  expect(existsSync(path.join(target, "Taskfile.yml"))).toBe(true);
  // ...and what a build writes is ignored, each line once.
  const ignored = readFileSync(path.join(target, ".gitignore"), "utf-8").split("\n");
  expect(ignored.slice(0, 2)).toEqual(["node_modules/", "site"]);
  expect(ignored).toContain(".sysspec/");
  expect(ignored.filter((l) => l === "site" || l === "site/")).toEqual(["site"]);
  // A second run has the whole scaffold in its way.
  expect(() => runInit(target, "com.example", "o/r")).toThrow("nothing was written");
});

test("the scaffolded sysspec-mcp pin never runs ahead of the server package", () => {
  // Scaffolds pin a *published* release; a pin above mcp/package.json names
  // a version that cannot exist yet, and every adopter's .mcp.json breaks.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const mcpPkg = JSON.parse(readFileSync(path.join(here, "..", "..", "mcp", "package.json"), "utf-8"));
  const pinned = SYSSPEC_MCP.split("@")[1];
  expect(compareVersions(pinned, mcpPkg.version), `${SYSSPEC_MCP} vs ${mcpPkg.version}`).toBeLessThanOrEqual(0);
});

test("a new suite has no concepts, and the README's starter file is one the lint accepts", () => {
  const target = path.join(tmp, "concepts");
  runInit(target, "com.acme", "o/r", "Acme Commerce", "Commerce");
  const specs = path.join(target, "specs");
  expect(existsSync(path.join(specs, "concepts"))).toBe(false);
  expect(runLint(null, specs)).toBe(0);
  // The README names the file after the suite's own domain and gives its content.
  const readme = readFileSync(path.join(target, "README.md"), "utf-8");
  expect(readme).toContain("`specs/concepts/commerce.yaml`");
  const starter = /```yaml\n(apiVersion: sysspec\/v1\nkind: Concepts\n[\s\S]*?)```/.exec(readme);
  expect(starter).not.toBeNull();
  // The README is where a newcomer starts: what to do first, the layout,
  // and where each kind of file goes, with nothing left unsubstituted.
  for (const heading of ["## First five things", "## Layout", "## Where each kind of file goes"]) expect(readme).toContain(heading);
  expect(readme).not.toMatch(/__[A-Z_]+__/);
  expect(readme).toContain("`task trace -- greeter.greeted.v1`");
  mkdirSync(path.join(specs, "concepts"));
  const file = path.join(specs, "concepts", "commerce.yaml");
  writeFileSync(file, starter![1]);
  expect(runLint(null, specs)).toBe(0);
  // And it is held once it exists.
  const errs: string[] = [];
  vi.spyOn(console, "error").mockImplementation((m) => errs.push(String(m)));
  writeFileSync(file, readFileSync(file, "utf-8").replace("schemas/Greeting", "schemas/Greetng"));
  expect(runLint(null, specs)).toBe(1);
  expect(errs.join("\n")).toContain("pointer '/components/schemas/Greetng' does not resolve");
});

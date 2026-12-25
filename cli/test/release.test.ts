/** `sysspec release`: the tags a commit owes, and the workflow that makes
 * them. The workflow's own steps are run here, as written, against a
 * repository with a remote. */

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { parse } from "yaml";

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, "..", "dist", "cli.mjs");
const workflow = parse(readFileSync(path.join(here, "..", "..", ".github", "workflows", "sysspec-release-tags.yml"), "utf-8"));

let tmp: string;
let repo: string;
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (message: string) => {
  git("add", "-A");
  git("-c", "user.email=t@e.c", "-c", "user.name=t", "commit", "-qm", message);
  return git("rev-parse", "HEAD");
};
const manifest = (service: string, lines: string) => {
  mkdirSync(path.join(repo, "specs", service), { recursive: true });
  writeFileSync(path.join(repo, "specs", service, "service.yaml"), `name: ${service}\n${lines}\n`);
};
const remoteTags = () =>
  Object.fromEntries(
    git("ls-remote", "--tags", "origin")
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split(/\s+/).reverse() as [string, string])
      .map(([ref, sha]) => [ref.replace("refs/tags/", ""), sha]),
  );

function sysspec(...args: string[]) {
  const res = spawnSync(process.execPath, [cli, "release", ...args], { cwd: repo, encoding: "utf-8" });
  return { code: res.status, out: res.stdout, err: res.stderr };
}

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-release-"));
  repo = path.join(tmp, "repo");
  mkdirSync(repo);
  execFileSync("git", ["init", "-q", "--bare", path.join(tmp, "remote.git")]);
  git("init", "-q", "-b", "main");
  git("remote", "add", "origin", path.join(tmp, "remote.git"));
  manifest("orders", "version: 1.2.0");
  manifest("payments", 'version: "2.0.0"   # quoted, as the lint allows');
  manifest("returns", "version: 1.0.0\nstatus: draft");
  commit("feat: three services");
  git("push", "-q", "origin", "main");
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe("sysspec release", () => {
  test("a dry run says what is owed and creates nothing", () => {
    const res = sysspec("--dry-run");
    expect(res.code).toBe(0);
    const sha = git("rev-parse", "--short=7", "HEAD");
    expect(res.out.trimEnd().split("\n")).toEqual([
      `would release: orders/v1.2.0 at ${sha}`,
      `would release: payments/v2.0.0 at ${sha}`,
      "draft, not released: returns",
      "sysspec release: 2 to release, 0 already released, 1 draft",
    ]);
    expect(git("tag", "-l")).toBe("");
  });

  test("it tags the commit, and with --push the remote has the tags: a quoted version is the version", () => {
    const sha = git("rev-parse", "HEAD");
    expect(sysspec().code).toBe(0);
    expect(git("tag", "-l").split("\n")).toEqual(["orders/v1.2.0", "payments/v2.0.0"]);
    expect(remoteTags()).toEqual({});
    // The tags this clone has and the remote has not are pushed as they are.
    const pushed = sysspec("--push");
    expect(pushed.out).toContain("released: orders/v1.2.0");
    expect(pushed.out).toContain("pushed to origin");
    expect(remoteTags()).toEqual({ "orders/v1.2.0": sha, "payments/v2.0.0": sha });
    // Lightweight: the tag is the commit.
    expect(git("cat-file", "-t", "orders/v1.2.0")).toBe("commit");
    const again = sysspec("--push");
    expect(again.code).toBe(0);
    expect(again.out.trimEnd().split("\n").at(-1)).toBe("sysspec release: 0 released, 2 already released, 1 draft");
  });

  test("only a version no tag names is owed, and the manifests are read at the commit", () => {
    sysspec("--push");
    manifest("orders", "version: 1.3.0");
    // Not committed: the commit still holds 1.2.0.
    expect(sysspec("--dry-run").out).toContain("already released: orders/v1.2.0");
    const sha = commit("feat: orders 1.3.0");
    manifest("orders", "version: 9.9.9");
    const doc = JSON.parse(sysspec("--dry-run", "--remote", "origin", "--format", "json").out);
    expect(doc).toMatchObject({ ref: "HEAD", sha, remote: "origin", dry_run: true, pushed: false, drafts: ["returns"], problems: [] });
    expect(doc.tags).toEqual([
      { service: "orders", version: "1.3.0", tag: "orders/v1.3.0", state: "owed" },
      { service: "payments", version: "2.0.0", tag: "payments/v2.0.0", state: "exists" },
    ]);
    // An earlier commit, by --ref.
    expect(JSON.parse(sysspec("--dry-run", "--ref", "HEAD~1", "--format", "json").out).tags[0].state).toBe("exists");
  });

  test("a service with no semantic version is said, the others are released, and the exit is 1", () => {
    manifest("ledger", "version: 1.2");
    manifest("stock", "title: Stock");
    commit("feat: two more");
    const res = sysspec();
    expect(res.code).toBe(1);
    expect(res.err).toContain("not released: ledger: specs/ledger/service.yaml: version 1.2 is not a semantic version (1.2.3)");
    expect(res.err).toContain("not released: stock: specs/stock/service.yaml has no version");
    expect(res.out.trimEnd().split("\n").at(-1)).toBe("sysspec release: 2 released, 0 already released, 1 draft, 2 could not be");
    expect(git("tag", "-l").split("\n")).toEqual(["orders/v1.2.0", "payments/v2.0.0"]);
  });

  test("a client that has a version is released as a service is; one without is nobody's release", () => {
    const client = (name: string, lines: string) => {
      mkdirSync(path.join(repo, "specs", name), { recursive: true });
      writeFileSync(path.join(repo, "specs", name, "client.yaml"), `kind: Client\nname: ${name}\n${lines}\n`);
    };
    client("storefront", "version: 1.4.0");
    client("kiosk", "title: Kiosk");
    client("portal", "version: one");
    const sha = commit("feat: three clients");
    const dry = sysspec("--dry-run", "--format", "json");
    expect(dry.code).toBe(1);
    const doc = JSON.parse(dry.out);
    // The client's tag says it is one; a service's is as it was.
    expect(doc.tags).toEqual([
      { service: "orders", version: "1.2.0", tag: "orders/v1.2.0", state: "owed" },
      { service: "payments", version: "2.0.0", tag: "payments/v2.0.0", state: "owed" },
      { service: "storefront", kind: "client", version: "1.4.0", tag: "storefront/v1.4.0", state: "owed" },
    ]);
    expect(doc.problems).toEqual([
      { service: "portal", message: 'specs/portal/client.yaml: version "one" is not a semantic version (1.2.3)' },
    ]);
    const res = sysspec("--push");
    expect(res.out).toContain(`released: storefront/v1.4.0 at ${sha.slice(0, 7)}, pushed to origin`);
    expect(res.out).not.toContain("kiosk");
    expect(remoteTags()["storefront/v1.4.0"]).toBe(sha);
  });

  test("clients alone are not a suite: there must be a service", () => {
    rmSync(path.join(repo, "specs"), { recursive: true });
    mkdirSync(path.join(repo, "specs", "storefront"), { recursive: true });
    writeFileSync(path.join(repo, "specs", "storefront", "client.yaml"), "kind: Client\nname: storefront\nversion: 1.0.0\n");
    commit("feat: only a client");
    const res = sysspec("--dry-run");
    expect(res.code).toBe(2);
    expect(res.err).toContain("no service manifests found under specs/*/service.yaml at HEAD");
  });

  test("a tag is never moved: one here that names another commit is refused", () => {
    const first = git("rev-parse", "HEAD");
    manifest("orders", "version: 1.3.0");
    commit("feat: orders 1.3.0");
    git("tag", "orders/v1.3.0", first);
    const res = sysspec("--push");
    expect(res.code).toBe(1);
    expect(res.err).toMatch(/a tag orders\/v1\.3\.0 in this clone names [0-9a-f]{7}, not [0-9a-f]{7}, and 'origin' has none/);
    expect(remoteTags()).not.toHaveProperty("orders/v1.3.0");
    expect(git("rev-parse", "orders/v1.3.0")).toBe(first);
  });

  test("what it cannot run on is exit 2", () => {
    expect(sysspec("--ref", "nope")).toMatchObject({ code: 2 });
    expect(sysspec("--specs-dir", "nowhere").err).toContain("no service manifests found under nowhere/*/service.yaml at HEAD");
    expect(sysspec("--remote", "upstream").err).toContain("cannot list the tags of 'upstream'");
    expect(sysspec("--frob").code).toBe(2);
  });
});

describe("the release-tags workflow", () => {
  const step = (job: string, name: string): string => workflow.jobs[job].steps.find((s: any) => s.name === name).run;
  const bash = (script: string, env: Record<string, string>) => {
    const res = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], {
      cwd: repo,
      encoding: "utf-8",
      env: { ...process.env, ...env },
    });
    return { code: res.status, out: res.stdout + res.stderr };
  };
  const plan = (sysspecCommand: string) => {
    const output = path.join(tmp, "output");
    writeFileSync(output, "");
    const res = bash(step("plan", "The tags this commit owes"), { SPECS_PATH: "specs", SYSSPEC: sysspecCommand, GITHUB_OUTPUT: output });
    const line = readFileSync(output, "utf-8").trim();
    return { ...res, tags: line.startsWith("tags=") ? line.slice(5) : line };
  };
  const tag = (tags: string) => bash(step("tag", "Tag each service at its manifest version"), { TAGS: tags });

  test("the plan holds no write token, and the job that tags runs nothing of the suite's", () => {
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(workflow.jobs.plan.permissions).toBeUndefined();
    expect(workflow.jobs.plan.steps[0].with["persist-credentials"]).toBe(false);
    expect(workflow.jobs.tag.permissions).toEqual({ contents: "write" });
    expect(workflow.jobs.tag.steps.map((s: any) => s.run ?? s.uses).join("\n")).not.toMatch(/sysspec|npx|npm|task /);
  });

  test("with a sysspec that has the command, the plan is its dry run and the tags are made from it", () => {
    const sha = git("rev-parse", "HEAD");
    const planned = plan(`${process.execPath} ${cli}`);
    expect(planned.code, planned.out).toBe(0);
    expect(planned.tags).toBe('["orders/v1.2.0","payments/v2.0.0"]');
    expect(planned.out).toContain("draft, not tagged: returns");
    expect(git("tag", "-l")).toBe("");

    const tagged = tag(planned.tags);
    expect(tagged.code, tagged.out).toBe(0);
    expect(remoteTags()).toEqual({ "orders/v1.2.0": sha, "payments/v2.0.0": sha });
    // Run again, as after every green main: nothing is owed.
    expect(plan(`${process.execPath} ${cli}`).tags).toBe("[]");
  });

  test("a service that cannot be released is a warning, and the others are still planned", () => {
    manifest("ledger", "version: 1.2");
    commit("feat: ledger");
    const planned = plan(`${process.execPath} ${cli}`);
    expect(planned.code, planned.out).toBe(0);
    expect(planned.out).toContain("::warning::ledger is not tagged: specs/ledger/service.yaml: version 1.2 is not a semantic version (1.2.3)");
    expect(planned.tags).toBe('["orders/v1.2.0","payments/v2.0.0"]');
  });

  test("with a sysspec from before the command, the manifests are read as they were, and a quoted version is the version", () => {
    // What an older sysspec does with a command it does not know: its usage.
    const old = path.join(tmp, "old-sysspec");
    writeFileSync(old, "#!/bin/sh\necho 'usage: sysspec <command> <subcommand> [flags]'\n", { mode: 0o755 });
    git("tag", "orders/v1.2.0");
    const planned = plan(old);
    expect(planned.code, planned.out).toBe(0);
    expect(planned.out).toContain("exists, skipping: orders/v1.2.0");
    expect(planned.out).toContain("draft, not tagged: returns");
    expect(planned.tags).toBe('["payments/v2.0.0"]');
    // And with no Taskfile to read a pin from, the same.
    expect(plan("").tags).toBe('["payments/v2.0.0"]');
  });

  test("the pin is read from the suite's Taskfile", () => {
    writeFileSync(path.join(repo, "Taskfile.yml"), "version: '3'\n\nvars:\n  # The sysspec this suite runs.\n  SYSSPEC: sysspec@0.0.0-none\n");
    const bin = path.join(tmp, "bin");
    mkdirSync(bin);
    // npx, standing in: it says what it was asked to run, and runs this CLI.
    writeFileSync(path.join(bin, "npx"), `#!/bin/sh\necho "$1 $2" >> "${tmp}/npx.log"\nshift 2\nexec "${process.execPath}" "${cli}" "$@"\n`, { mode: 0o755 });
    const output = path.join(tmp, "output");
    writeFileSync(output, "");
    const res = bash(step("plan", "The tags this commit owes"), {
      SPECS_PATH: "specs",
      SYSSPEC: "",
      GITHUB_OUTPUT: output,
      PATH: `${bin}:${process.env.PATH}`,
    });
    expect(res.code, res.out).toBe(0);
    expect(readFileSync(path.join(tmp, "npx.log"), "utf-8").split("\n")[0]).toBe("-y sysspec@0.0.0-none");
    expect(readFileSync(output, "utf-8").trim()).toBe('tags=["orders/v1.2.0","payments/v2.0.0"]');
  });

  test("only a release tag's name is taken from the plan", () => {
    const res = tag('["orders/v1.2.0; echo owned", "payments/v2.0.0"]');
    expect(res.code).not.toBe(0);
    expect(res.out).toContain("::error::not a release tag, not created: orders/v1.2.0; echo owned");
    expect(remoteTags()).toEqual({});
  });
});

/** The CLI's grammar: what an exit code means, the gates and the lints
 * as one command each, and every old spelling still read, with a warning. */

import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { ownVersion } from "../src/scaffold.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, "..", "dist", "cli.mjs");
const fixtures = path.join(here, "fixtures");

let tmp: string;

/** The built CLI, as a shell runs it: what it printed where, and its exit code. */
function sysspec(args: string[], env: Record<string, string> = {}) {
  const res = spawnSync(process.execPath, [cli, ...args], {
    cwd: tmp,
    encoding: "utf-8",
    env: { ...process.env, CI: "", GITHUB_BASE_REF: "", SYSSPEC_BASE: "", SPECS_DIR: "", ...env },
  });
  return { code: res.status, out: res.stdout, err: res.stderr };
}

const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.email=t@e.c", "-c", "user.name=t", ...args], { cwd: tmp, stdio: "pipe" });

const manifest = (version: string, feature = "1.0.0") =>
  `name: svc\ntitle: Svc\nsummary: A service.\nversion: ${version}\nartifacts:\n  - { path: features/a.feature, kind: feature, gated: true, version: ${feature} }\n`;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-grammar-"));
  mkdirSync(path.join(tmp, "specs", "svc", "features"), { recursive: true });
  writeFileSync(path.join(tmp, "specs", "svc", "service.yaml"), manifest("1.0.0"));
  writeFileSync(path.join(tmp, "specs", "svc", "features", "a.feature"), "Feature: a\n");
  git("init", "-q", "-b", "main", ".");
  git("add", "-A");
  git("commit", "-qm", "base");
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe("exit codes", () => {
  test("asking for the version or for help is not misuse, however it is spelled", () => {
    for (const args of [["--version"], ["version"], ["-v"], ["check", "--version"]]) {
      expect(sysspec(args), args.join(" ")).toEqual({ code: 0, out: `${ownVersion()}\n`, err: "" });
    }
    for (const args of [["help"], ["--help"], ["-h"], []]) {
      const res = sysspec(args);
      expect(res.code, args.join(" ")).toBe(0);
      expect(res.out).toContain("usage: sysspec <command>");
      expect(res.out).toContain("exit codes: 0 the command did what it was asked; 1 a check ran and refused");
      expect(res.err).toBe("");
    }
    for (const args of [["help", "check"], ["check", "--help"], ["check", "version", "-h"]]) {
      const res = sysspec(args);
      expect(res.code, args.join(" ")).toBe(0);
      expect(res.out).toContain("usage: sysspec check [version|compat|intent]");
    }
    // The catalog's commands answer to their old name, in help too.
    expect(sysspec(["help", "docs"]).out).toContain("usage: sysspec catalog build|serve|data|diagrams|eject");
  });

  test("a check that refuses what it found is 1", () => {
    writeFileSync(path.join(tmp, "specs", "svc", "features", "a.feature"), "Feature: changed\n");
    const res = sysspec(["check", "version", "--base", "main"]);
    expect(res.code).toBe(1);
    expect(res.err).toContain("changed");
  });

  test.each([
    ["an unknown flag", ["check", "version", "--bogus"], "unknown flag --bogus"],
    ["an unknown command", ["nonsense"], "usage: sysspec <command>"],
    ["an unknown subcommand", ["lint", "nonsense"], "usage: sysspec lint"],
    ["a stray argument", ["check", "version", "svc"], "unexpected argument 'svc' - did you mean --service?"],
    ["a flag with no value", ["check", "version", "--base"], "--base"],
    ["a service that is not there", ["check", "version", "--service", "nope"], "no such service: 'nope'"],
    ["a flag with a value it does not take", ["bump", "--level", "huge"], "--level"],
    ["a site that was never built", ["site", "check", "--dir", "nowhere"], "nowhere"],
    ["a base that was named and is not there", ["check", "version", "--base", "origin/mian"], "it was named"],
    ["a report against a base that is not there", ["change", "--base", "origin/mian"], "it was named"],
  ])("%s is 2: the command could not run", (_what, args, said) => {
    const res = sysspec(args);
    expect(res.err + res.out).toContain(said);
    expect(res.code).toBe(2);
  });

  test("the default base, missing, still skips on a machine that has no remote", () => {
    const res = sysspec(["check", "version"]);
    expect(res.out).toContain("sysspec check version: SKIPPED - base ref 'origin/main' not found - nothing to diff against");
    expect(res.code).toBe(0);
    // ... and a named one skips only where that was asked for.
    expect(sysspec(["check", "version", "--base", "origin/mian", "--allow-missing-base"]).code).toBe(0);
    expect(sysspec(["change", "--base", "origin/mian", "--allow-missing-base"]).code).toBe(0);
  });
});

describe("the gates and the lints as one command each", () => {
  test("sysspec check runs version, compat and intent, and says which refused", () => {
    const ok = sysspec(["check", "--base", "main"]);
    expect(ok.out).toContain("check version");
    expect(ok.out).toContain("check compat");
    expect(ok.out).toContain("check intent");
    expect(ok.out).toContain("sysspec check: version ok, compat ok, intent ok");
    expect(ok.code).toBe(0);

    // The version gate refuses; the two after it still run and are heard.
    writeFileSync(path.join(tmp, "specs", "svc", "features", "a.feature"), "Feature: changed\n");
    const red = sysspec(["check", "--base", "main"]);
    expect(red.out).toContain("sysspec check: version REFUSED, compat ok, intent ok");
    expect(red.out).toContain("changed spec(s) checked for stated intent");
    expect(red.code).toBe(1);

    // Scoped like any one of them.
    expect(sysspec(["check", "--base", "main", "--service", "svc"]).code).toBe(1);
    expect(sysspec(["check", "--base", "main", "--service", "nope"]).code).toBe(2);
  });

  test("sysspec check that could not run is 2, not a refusal", () => {
    const res = sysspec(["check", "--base", "origin/mian"]);
    expect(res.out).toContain("sysspec check: version COULD NOT RUN, compat COULD NOT RUN, intent COULD NOT RUN");
    expect(res.code).toBe(2);
  });

  test("sysspec check keeps each gate's verdict, as the gates do one at a time", () => {
    expect(sysspec(["check", "--base", "main"]).code).toBe(0);
    const kept = path.join(tmp, ".git", "sysspec");
    expect(existsSync(kept)).toBe(true);
  });

  test("sysspec lint runs all four, whatever the first finds", () => {
    // No ruleset tool is needed to hear every lint named: a suite with
    // nothing to lint is told so four times, not once.
    rmSync(path.join(tmp, "specs"), { recursive: true });
    const res = sysspec(["lint"]);
    for (const name of ["specs", "features", "datacontracts", "manifest"]) {
      expect(res.out).toContain(`lint ${name}`);
    }
    expect(res.out).toMatch(/sysspec lint: specs \S.*, features \S.*, datacontracts \S.*, manifest \S/);
    expect(res.code).not.toBe(0);
  });
});

describe("old spellings are read, and say what they are now", () => {
  const now = (old: string, name: string) => `${old} is now ${name}. The old spelling still works for now, and will be removed.`;

  test("sysspec docs data|diagrams and --site-dir", () => {
    rmSync(path.join(tmp, "specs"), { recursive: true });
    cpSync(path.join(fixtures, "tree-specs"), path.join(tmp, "specs"), { recursive: true });
    cpSync(path.join(fixtures, "tree-mocks"), path.join(tmp, "mocks"), { recursive: true });
    const old = sysspec(["docs", "data", "--site-dir", "old", "--no-change"]);
    expect(old.err).toContain(now("'sysspec docs data'", "'sysspec catalog data'"));
    expect(old.err).toContain(now("--site-dir", "--catalog-dir"));
    expect(old.code).toBe(0);
    const renamed = sysspec(["catalog", "data", "--catalog-dir", "new", "--no-change"]);
    expect(renamed).toMatchObject({ code: 0, err: "" });
    // The same data either way, and the warning is not in it.
    expect(readFileSync(path.join(tmp, "old", "src", "data", "specs.json"), "utf-8")).toBe(
      readFileSync(path.join(tmp, "new", "src", "data", "specs.json"), "utf-8"),
    );
    expect(sysspec(["catalog", "data", "--site-dir", "a", "--catalog-dir", "b"])).toMatchObject({ code: 2 });
  });

  test("site check --base", () => {
    const res = sysspec(["site", "check", "--dir", "nowhere", "--base", "/suite"]);
    expect(res.err).toContain(now("--base", "--base-path"));
    expect(sysspec(["site", "check", "--dir", "nowhere", "--base-path", "/suite"]).err).not.toContain("is now");
  });

  test("proxy --target", () => {
    // Both are refused for the same reason further on: no service to stand in front of.
    const old = sysspec(["proxy", "--target", "http://127.0.0.1:1"]);
    expect(old.err).toContain(now("--target", "--base-url"));
    expect(old.err).toContain("contracts.lock not found");
    const renamed = sysspec(["proxy", "--base-url", "http://127.0.0.1:1"]);
    expect(renamed.err).not.toContain("is now");
    expect(renamed.err).toContain("contracts.lock not found");
  });

  test("template check --record", () => {
    const old = sysspec(["template", "check", "--record"]);
    expect(old.err).toContain(now("--record", "--require-record"));
    const renamed = sysspec(["template", "check", "--require-record"]);
    expect(renamed.err).not.toContain("is now");
    expect(renamed.code).toBe(old.code);
  });
});

describe("one name for one thing", () => {
  test("SPECS_DIR says where the specs are when no --specs-dir does", () => {
    git("mv", "specs", "contracts");
    git("commit", "-qm", "moved");
    expect(sysspec(["lint", "manifest"]).code).not.toBe(0);
    expect(sysspec(["lint", "manifest"], { SPECS_DIR: "contracts" })).toMatchObject({ code: 0 });
    // The flag wins.
    expect(sysspec(["lint", "manifest", "--specs-dir", "contracts"], { SPECS_DIR: "nowhere" })).toMatchObject({ code: 0 });
  });

  test("verify --service-dir verifies against a service's own directory, with no lock", { timeout: 60_000 }, () => {
    cpSync(path.join(fixtures, "tree-specs"), path.join(tmp, "specs"), { recursive: true });
    cpSync(path.join(fixtures, "tree-mocks"), path.join(tmp, "mocks"), { recursive: true });
    // A suite that passes against anything is caught by the null service.
    const res = sysspec(["verify", "--service-dir", "specs/orders", "--against-mocks", "--null-port", "0", "--", process.execPath, "-e", "0"]);
    expect(res.out + res.err).not.toContain("contracts.lock");
    expect(res.out).toContain("the suite against the service's mocks");
    expect(res.out).toMatch(/mocks: served from .*mocks at http:\/\/127\.0\.0\.1:\d+/);
    expect(res.out).toMatch(/verify: orders\/v\d/);
    expect(res.code).toBe(1);
    expect(sysspec(["verify", "--mocks-dir", "mocks", "--against-mocks", "--", "true"])).toMatchObject({ code: 2 });
    expect(sysspec(["verify", "--service-dir", "specs/nope", "--against-mocks", "--", "true"])).toMatchObject({ code: 2 });
  });
});

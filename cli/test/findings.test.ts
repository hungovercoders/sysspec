/** One way of saying what a gate found: the line a person reads, the
 * document a script reads, and the marks GitHub puts on a pull request. */

import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { PAGES, finding, pageOf } from "../src/findings.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, "..", "dist", "cli.mjs");
const fixture = path.join(here, "fixtures", "tree-specs");

let tmp: string;
const git = (...args: string[]) => execFileSync("git", args, { cwd: tmp, encoding: "utf-8" });

function sysspec(args: string[], env: Record<string, string> = {}) {
  const res = spawnSync(process.execPath, [cli, ...args], {
    cwd: tmp,
    encoding: "utf-8",
    env: { ...process.env, CI: "", GITHUB_ACTIONS: "", GITHUB_STEP_SUMMARY: "", SYSSPEC_BASE: "", ...env },
  });
  return { code: res.status, out: res.stdout, err: res.stderr };
}

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-findings-"));
  cpSync(fixture, path.join(tmp, "specs"), { recursive: true });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("-c", "user.email=t@e.c", "-c", "user.name=t", "commit", "-qm", "base");
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

/** A change that owes a bump: a line added to a contract, nothing else. */
function unbumped(): string {
  const file = "specs/orders/contracts/openapi.v3.yaml";
  const text = readFileSync(path.join(tmp, file), "utf-8");
  const lines = text.split("\n");
  const at = lines.findIndex((l) => /^info:/.test(l));
  lines.splice(at + 1, 0, "  x-note: changed");
  writeFileSync(path.join(tmp, file), lines.join("\n"));
  return `${file}:${at + 2}`;
}

test("every page a gate's closing link names is a page of the site", () => {
  const pages = path.join(here, "..", "..", "website", "src", "content", "docs", "gates");
  for (const gate of PAGES) {
    const slug = pageOf(gate)!.replace(/\/$/, "").split("/").at(-1)!;
    expect(existsSync(path.join(pages, `${slug}.md`)), `${gate} links to /gates/${slug}/`).toBe(true);
  }
  expect(pageOf("pin --check")).toBe("https://sysspec.dev/gates/pin-check/");
  expect(pageOf("no such gate")).toBeNull();
});

describe("what a person reads", () => {
  test("a refusal is each finding as file:line: message [rule], the advice, the page, then one verdict line", () => {
    const where = unbumped();
    const res = sysspec(["check", "version", "--base", "HEAD"]);
    expect(res.code).toBe(1);
    expect(res.err).toContain(`  ${where}: (openapi) changed but version stayed at 3.1.0  [changed-without-bump]`);
    expect(res.err).toContain("Bump the version in service.yaml");
    expect(res.err).toContain("What this gate checks and how to fix it: https://sysspec.dev/gates/check-version/");
    expect(res.err.trimEnd().split("\n").at(-1)).toBe("sysspec check version: REFUSED - 1 finding");
  });

  test("a pass is one verdict line of the same shape, on stdout", () => {
    const res = sysspec(["check", "version", "--base", "HEAD"]);
    expect(res.code).toBe(0);
    expect(res.out.trimEnd().split("\n").at(-1)).toBe("sysspec check version: ok - 0 gated artifact(s) changed, all versioned correctly");
    expect(sysspec(["lint", "manifest"]).out).toMatch(/^sysspec lint manifest: ok - \d+ manifest\(s\)/m);
  });

  test("skipped and could not run are said the same way, with their codes", () => {
    const skipped = sysspec(["check", "version"]);
    expect(skipped.code).toBe(0);
    expect(skipped.out).toContain("sysspec check version: SKIPPED - base ref 'origin/main' not found - nothing to diff against");
    const could = sysspec(["check", "version", "--base", "origin/nope"]);
    expect(could.code).toBe(2);
    expect(could.err).toMatch(/^sysspec check version: COULD NOT RUN - base ref 'origin\/nope' not found/m);
  });

  test("a manifest finding names the file it is in, with the gate's own words whole", () => {
    appendFileSync(path.join(tmp, "specs/orders/service.yaml"), "sumary: A typo.\n");
    const res = sysspec(["lint", "manifest"]);
    expect(res.code).toBe(1);
    expect(res.err).toMatch(/^ {2}specs\/orders\/service\.yaml:\d+: unknown key 'sumary' - did you mean 'summary'\?.* {2}\[lint-manifest\]$/m);
    expect(res.err.trimEnd().split("\n").at(-1)).toMatch(/^sysspec lint manifest: REFUSED - \d+ findings?$/);
  });
});

describe("--format json", () => {
  test("stdout is one document: the verdict, and each gate with its findings", () => {
    const where = unbumped();
    const res = sysspec(["check", "--base", "HEAD", "--format", "json"]);
    expect(res.code).toBe(1);
    const doc = JSON.parse(res.out);
    expect(doc.verdict).toBe("refused");
    expect(doc.sysspec).toMatch(/^\d+\.\d+\.\d+/);
    expect(doc.gates.map((g: { gate: string; verdict: string }) => [g.gate, g.verdict])).toEqual([
      ["check version", "refused"],
      ["check compat", "ok"],
      ["check intent", "ok"],
    ]);
    const [file, line] = where.split(":");
    expect(doc.gates[0].findings).toEqual([
      {
        file,
        line: Number(line),
        service: "orders",
        rule: "changed-without-bump",
        message: `${file} (openapi) changed but version stayed at 3.1.0`,
        detail: null,
        link: "https://sysspec.dev/gates/check-version/",
      },
    ]);
    expect(doc.gates[0].summary).toBe("1 finding");
    expect(doc.gates[1].summary).toBe("1 classifiable artifact(s) checked for compatibility");
    // What a person would have read is still said, on stderr.
    expect(res.err).toContain("sysspec check version: REFUSED - 1 finding");
  });

  test("one gate is the same document with one entry, and a pass says what was checked", () => {
    const doc = JSON.parse(sysspec(["lint", "manifest", "--format", "json"]).out);
    expect(doc.verdict).toBe("ok");
    expect(doc.gates).toHaveLength(1);
    expect(doc.gates[0]).toMatchObject({ gate: "lint manifest", verdict: "ok", findings: [], link: "https://sysspec.dev/gates/lint-manifest/" });
    expect(doc.gates[0].summary).toMatch(/consistent with contracts and specs graph$/);
  });

  test("skipped, could not run and misuse are in the document too", () => {
    const skipped = sysspec(["check", "version", "--format", "json"]);
    expect(skipped.code).toBe(0);
    expect(JSON.parse(skipped.out)).toMatchObject({ verdict: "skipped", gates: [{ gate: "check version", verdict: "skipped" }] });

    const could = sysspec(["check", "version", "--base", "origin/nope", "--format", "json"]);
    expect(could.code).toBe(2);
    expect(JSON.parse(could.out)).toMatchObject({ verdict: "could_not_run", gates: [{ gate: "check version", verdict: "could_not_run" }] });

    const misuse = sysspec(["lint", "manifest", "--service", "nope", "--format", "json"]);
    expect(misuse.code).toBe(2);
    const doc = JSON.parse(misuse.out);
    expect(doc.verdict).toBe("could_not_run");
    expect(doc.gates[0].summary).toContain("nope");

    expect(sysspec(["check", "version", "--format", "yaml"]).code).toBe(2);
  });
});

describe("in GitHub Actions", () => {
  test("each finding is an annotation on its line, from the top of the repository, and the verdict is in the job summary", () => {
    const where = unbumped();
    const [file, line] = where.split(":");
    const summary = path.join(tmp, "summary.md");
    writeFileSync(summary, "");
    const res = sysspec(["check", "version", "--base", "HEAD"], { GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: summary });
    expect(res.code).toBe(1);
    expect(res.out).toContain(
      `::error file=${file},line=${line},title=sysspec check version%3A changed-without-bump::` +
        `${file} (openapi) changed but version stayed at 3.1.0%0Ahttps://sysspec.dev/gates/check-version/`,
    );
    const said = readFileSync(summary, "utf-8");
    expect(said).toContain("**sysspec check version**: REFUSED - 1 finding");
    expect(said).toContain(`| \`${where}\` | orders | \`changed-without-bump\` |`);
    expect(said).toContain("[What this gate checks and how to fix it](https://sysspec.dev/gates/check-version/)");
  });

  test("a pass is a line of the summary and no annotation; outside Actions there is neither", () => {
    const summary = path.join(tmp, "summary.md");
    writeFileSync(summary, "");
    const res = sysspec(["lint", "manifest"], { GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: summary });
    expect(res.out).not.toContain("::error");
    expect(readFileSync(summary, "utf-8")).toMatch(/^\*\*sysspec lint manifest\*\*: ok - /);

    unbumped();
    writeFileSync(summary, "");
    const local = sysspec(["check", "version", "--base", "HEAD"], { GITHUB_STEP_SUMMARY: summary });
    expect(local.out + local.err).not.toContain("::error");
    expect(readFileSync(summary, "utf-8")).toBe("");
  });

  test("a suite below the top of the repository is marked by its path from the top", () => {
    execFileSync("git", ["mv", "specs", "inner"], { cwd: tmp });
    git("-c", "user.email=t@e.c", "-c", "user.name=t", "commit", "-qm", "moved");
    appendFileSync(path.join(tmp, "inner/orders/service.yaml"), "sumary: A typo.\n");
    const res = spawnSync(process.execPath, [cli, "lint", "manifest", "--specs-dir", "orders/.."], {
      cwd: path.join(tmp, "inner"),
      encoding: "utf-8",
      env: { ...process.env, GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: "" },
    });
    expect(res.stdout).toMatch(/^::error file=inner\/orders\/service\.yaml,line=\d+,/m);
  });

  test("in json the document is all stdout holds: the annotations go to stderr", () => {
    unbumped();
    const res = sysspec(["check", "version", "--base", "HEAD", "--format", "json"], { GITHUB_ACTIONS: "true" });
    expect(() => JSON.parse(res.out)).not.toThrow();
    expect(res.err).toContain("::error file=specs/orders/contracts/openapi.v3.yaml");
  });
});

describe("a finding read from a gate's own words", () => {
  test("a file named in the message is the file, and a line after it the line", () => {
    process.chdir(tmp);
    expect(finding("lint manifest", "specs/orders/service.yaml:3: something is wrong", "specs")).toMatchObject({
      file: "specs/orders/service.yaml",
      line: 3,
      service: "orders",
      rule: "lint-manifest",
      message: "specs/orders/service.yaml:3: something is wrong",
    });
  });

  test("'<service>: ...' is that service's manifest, or the file inside it that the message names", () => {
    process.chdir(tmp);
    expect(finding("lint manifest", "orders: summary is required", "specs")).toMatchObject({
      file: "specs/orders/service.yaml",
      service: "orders",
    });
    expect(finding("lint manifest", "orders: contracts/openapi.v3.yaml: no operationId", "specs")).toMatchObject({
      file: "specs/orders/contracts/openapi.v3.yaml",
      service: "orders",
    });
    // Nothing to read a place from: said as it is, about no file.
    expect(finding("lint manifest", "two services produce one channel", "specs")).toMatchObject({ file: null, line: null, service: null });
  });

  test("a quoted name that is on one line of the file is that line, and a guess between two is not made", () => {
    process.chdir(tmp);
    writeFileSync("specs/orders/notes.yaml", "a: one\nb: two\nc: one\n");
    expect(finding("lint manifest", "specs/orders/notes.yaml: 'two' is wrong", "specs").line).toBe(2);
    expect(finding("lint manifest", "specs/orders/notes.yaml: 'one' is wrong", "specs").line).toBeNull();
  });
});

describe("the gates that are about no line of a contract", () => {
  /** A built site of two pages, one linking to a page that is not there. */
  function site(broken: boolean): void {
    for (const [page, body] of [
      ["index.html", `<a href="/about/">about</a>${broken ? '<a href="/gone/">gone</a>' : ""}`],
      ["about/index.html", '<a href="/">home</a>'],
    ]) {
      const file = path.join(tmp, "site", page);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, `<!doctype html><html lang="en"><head><title>t</title></head><body>${body}</body></html>`);
    }
  }

  test("site check says a problem as a finding about a page, and ends as every gate does", () => {
    site(true);
    const res = sysspec(["site", "check", "--dir", "site", "--links-only"]);
    expect(res.code).toBe(1);
    expect(res.err).toContain("  /: link to /gone/ - no such page  [broken-link]");
    expect(res.err).toContain("https://sysspec.dev/gates/site-check/");
    expect(res.err.trimEnd().split("\n").at(-1)).toBe("sysspec site check: REFUSED - 1 finding");

    const json = sysspec(["site", "check", "--dir", "site", "--links-only", "--format", "json"]);
    expect(json.code).toBe(1);
    const gate = JSON.parse(json.out).gates[0];
    expect(gate).toMatchObject({ gate: "site check", verdict: "refused" });
    // A page of the built site is not a file of the repository.
    expect(gate.findings[0]).toMatchObject({ file: null, line: null, rule: "broken-link" });

    site(false);
    const ok = sysspec(["site", "check", "--dir", "site", "--links-only"]);
    expect(ok.code).toBe(0);
    expect(ok.out.trimEnd().split("\n").at(-1)).toBe(
      "sysspec site check: ok - 2 page(s) in site - every internal link resolves",
    );
  });

  test("the mock checks are a document too, and a site check without a built site could not run", () => {
    const res = sysspec(["mocks", "test", "--serve", "--format", "json"]);
    const doc = JSON.parse(res.out);
    expect(doc.gates).toHaveLength(1);
    expect(doc.gates[0].gate).toBe("mocks parity");
    expect(doc.gates[0].link).toBe("https://sysspec.dev/gates/mocks-test/");
    expect(res.code).toBe(doc.verdict === "ok" ? 0 : 1);

    const none = sysspec(["site", "check", "--dir", "nowhere", "--format", "json"]);
    expect(none.code).toBe(2);
    expect(JSON.parse(none.out)).toMatchObject({ verdict: "could_not_run", gates: [{ gate: "site check" }] });
  });
});

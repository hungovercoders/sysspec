/** `sysspec codeowners`: CODEOWNERS from who owns what, on a generated
 * suite of 14 services, their clients and five domains. */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { main } from "../src/cli.js";
import { blockIn, END, START } from "../src/codeowners.js";
// @ts-expect-error - a plain module, no types
import { scaleSuite, writeScaleSuite } from "./fixtures/scale-suite.mjs";

const repo = mkdtempSync(path.join(tmpdir(), "sysspec-codeowners-"));
const cwd = process.cwd();
const g = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf-8" });
const suite = scaleSuite(14);
const file = path.join(repo, ".github", "CODEOWNERS");
const teamsFile = path.join(repo, "specs", "teams.yaml");
let out: string[] = [];
let teamsWas = "";

/** teams.yaml with a GitHub team for every team but those named. */
function nameGithubTeams(except: string[] = []): void {
  writeFileSync(
    teamsFile,
    teamsWas.replace(/^  - name: (\S+)$/gm, (line, team) => (except.includes(team) ? line : `${line}\n    github: acme/${team}`)),
  );
}
const edit = (rel: string, from: string | RegExp, to: string) => {
  const p = path.join(repo, rel);
  const was = readFileSync(p, "utf-8");
  expect(was).toMatch(from);
  writeFileSync(p, was.replace(from, to));
};
const run = (...args: string[]) => main(["codeowners", ...args]);
const rules = () =>
  readFileSync(file, "utf-8")
    .split("\n")
    .filter((l) => l.startsWith("/"))
    .map((l) => l.split(/\s+/));

beforeAll(() => {
  writeScaleSuite(repo, 14, 1);
  teamsWas = readFileSync(teamsFile, "utf-8");
  g("tag", "v-base");
  process.chdir(repo);
});
afterAll(() => {
  process.chdir(cwd);
  rmSync(repo, { recursive: true, force: true });
});
beforeEach(() => {
  out = [];
  vi.spyOn(console, "log").mockImplementation((...parts) => void out.push(parts.join(" ")));
  vi.spyOn(console, "error").mockImplementation((...parts) => void out.push(parts.join(" ")));
  nameGithubTeams();
});
afterEach(() => {
  vi.restoreAllMocks();
  g("checkout", "-q", "main");
  g("reset", "-q", "--hard", "v-base");
  g("clean", "-fdq");
});

describe("what it writes", () => {
  test("every service's folder and mock examples go to its owner's GitHub team", async () => {
    expect(await run()).toBe(0);
    const byPattern = new Map(rules().map(([pattern, owner]) => [pattern, owner]));
    for (const s of suite.services) {
      expect(byPattern.get(`/specs/${s.name}/`), s.name).toBe(`@acme/${s.owner}`);
      expect(byPattern.get(`/mocks/${s.name}.*`), s.name).toBe(`@acme/${s.owner}`);
    }
    expect(out.join("\n")).toContain(".github/CODEOWNERS:");
    expect(out.join("\n")).toContain("written from the manifests");
  });

  test("a client's folder goes to the client's owner, a domain's concepts to the domain's", async () => {
    await run();
    const byPattern = new Map(rules().map(([pattern, owner]) => [pattern, owner]));
    for (const d of suite.domains) {
      expect(byPattern.get(`/specs/${d.name}-app/`), d.name).toBe(`@acme/${d.owner}`);
      expect(byPattern.get(`/specs/concepts/${d.name}.yaml`), d.name).toBe(`@acme/${d.owner}`);
    }
  });

  test("what is declared of an external system goes to the team that manages the relationship", async () => {
    mkdirSync(path.join(repo, "specs", "card-provider"));
    writeFileSync(
      path.join(repo, "specs", "card-provider", "external.yaml"),
      `apiVersion: sysspec/v1\nkind: External\nname: card-provider\ntitle: Card provider\nowner: ${suite.teams[2].name}\n` +
        "summary: Takes card payments.\noperations:\n  - id: create_charge\n    summary: Charge a card.\n",
    );
    expect(await run()).toBe(0);
    const text = readFileSync(file, "utf-8");
    expect(text).toContain("# What is declared of an external system, to the team that manages the relationship");
    expect(rules().at(-1)).toEqual(["/specs/card-provider/", `@acme/${suite.teams[2].name}`]);
    expect(await main(["lint", "manifest"])).toBe(0);
  });

  test("the suite's own files have no line until system.yaml names an owner, and then the first", async () => {
    await run();
    expect(rules().some(([pattern]) => pattern === "/specs/")).toBe(false);
    edit("specs/system.yaml", /^name: /m, `owner: ${suite.teams[1].name}\nname: `);
    await run();
    // First, so that every more specific line after it wins.
    expect(rules()[0]).toEqual(["/specs/", `@acme/${suite.teams[1].name}`]);
    expect(await main(["lint", "manifest"])).toBe(0);
  });

  test("the more specific line comes later: the last match is the one GitHub takes", async () => {
    edit("specs/system.yaml", /^name: /m, `owner: ${suite.teams[0].name}\nname: `);
    await run();
    const patterns = rules().map(([p]) => p);
    const at = (p: string) => patterns.indexOf(p);
    expect(at("/specs/")).toBe(0);
    for (const s of suite.services) expect(at(`/specs/${s.name}/`)).toBeGreaterThan(at("/specs/"));
    expect(new Set(patterns).size).toBe(patterns.length);
  });

  test("the block is marked, says where it came from, and is all the file holds when new", async () => {
    await run();
    const text = readFileSync(file, "utf-8");
    expect(text.startsWith(START)).toBe(true);
    expect(text.trimEnd().endsWith(END)).toBe(true);
    expect(text).toContain("sysspec codeowners");
    expect(blockIn(text)).toBe(text.trimEnd());
  });
});

describe("a file that is already there", () => {
  test("lines outside the block are kept, and the block goes after them", async () => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "# ours\n*  @acme/everyone\n/src/  @acme/platform");
    await run();
    const text = readFileSync(file, "utf-8");
    expect(text.startsWith("# ours\n*  @acme/everyone\n/src/  @acme/platform\n\n" + START)).toBe(true);
  });

  test("a second run replaces the block and nothing else, and says when there is nothing to do", async () => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "*  @acme/everyone\n");
    await run();
    const first = readFileSync(file, "utf-8");
    writeFileSync(file, first + "\n# after the block\n/docs/  @acme/writers\n");
    const owner = suite.services[0].owner;
    const other = suite.teams.find((t: any) => t.name !== owner).name;
    edit(`specs/${suite.services[0].name}/service.yaml`, `owner: ${owner}`, `owner: ${other}`);
    out = [];
    await run();
    const second = readFileSync(file, "utf-8");
    expect(second.startsWith("*  @acme/everyone\n")).toBe(true);
    expect(second.endsWith("\n# after the block\n/docs/  @acme/writers\n")).toBe(true);
    expect(second).toContain(`/specs/${suite.services[0].name}/`);
    expect(new Map(rules().map(([p, o]) => [p, o])).get(`/specs/${suite.services[0].name}/`)).toBe(`@acme/${other}`);
    expect(second.split(START).length).toBe(2);
    out = [];
    await run();
    expect(readFileSync(file, "utf-8")).toBe(second);
    expect(out.join("\n")).toContain("already as the manifests say");
  });

  test("the CODEOWNERS the repository has is the one written: the root's, when that is where it is", async () => {
    writeFileSync(path.join(repo, "CODEOWNERS"), "*  @acme/everyone\n");
    await run();
    expect(existsSync(file)).toBe(false);
    expect(readFileSync(path.join(repo, "CODEOWNERS"), "utf-8")).toContain(START);
    await run("--out", "docs/CODEOWNERS");
    expect(readFileSync(path.join(repo, "docs", "CODEOWNERS"), "utf-8")).toContain(START);
  });
});

describe("--check", () => {
  test("passes on what was just written, and writes nothing", async () => {
    await run();
    const was = readFileSync(file, "utf-8");
    out = [];
    expect(await run("--check")).toBe(0);
    expect(out.join("\n")).toContain("as the manifests say");
    expect(readFileSync(file, "utf-8")).toBe(was);
  });

  test("fails when a service has changed hands, a service is new, or one is gone", async () => {
    await run();
    const s = suite.services[3];
    const other = suite.teams.find((t: any) => t.name !== s.owner).name;
    edit(`specs/${s.name}/service.yaml`, `owner: ${s.owner}`, `owner: ${other}`);
    out = [];
    expect(await run("--check")).toBe(1);
    expect(out.join("\n")).toContain("is not what the manifests say");
    expect(out.join("\n")).toContain("sysspec codeowners");
    g("checkout", "-q", "--", "specs");
    nameGithubTeams();
    expect(await run("--check")).toBe(0);
    rmSync(path.join(repo, "specs", suite.services[5].name), { recursive: true });
    expect(await run("--check")).toBe(1);
  });

  test("fails on a line edited by hand inside the block", async () => {
    await run();
    edit(".github/CODEOWNERS", `@acme/${suite.services[0].owner}`, "@acme/someone-else");
    expect(await run("--check")).toBe(1);
  });

  test("a repository with no block of sysspec's is not failed for lacking one", async () => {
    expect(await run("--check")).toBe(0);
    expect(out.join("\n")).toContain("nothing to hold");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "*  @acme/everyone\n");
    expect(await run("--check")).toBe(0);
    expect(readFileSync(file, "utf-8")).toBe("*  @acme/everyone\n");
  });
});

describe("an owner with no GitHub team", () => {
  test("is left out with a warning that names it, and the rest is written", async () => {
    const quiet = suite.services[0].owner;
    nameGithubTeams([quiet]);
    expect(await run()).toBe(0);
    const text = out.join("\n");
    expect(text).toContain(`warning: service '${suite.services[0].name}' is owned by '${quiet}', which names no GitHub team`);
    const patterns = rules().map(([p]) => p);
    expect(patterns).not.toContain(`/specs/${suite.services[0].name}/`);
    const kept = suite.services.find((s: any) => s.owner !== quiet);
    expect(patterns).toContain(`/specs/${kept.name}/`);
  });

  test("is refused where the suite holds ownership strictly, and nothing is written", async () => {
    nameGithubTeams([suite.services[0].owner]);
    edit("specs/domains.yaml", /^kind: Domains$/m, "kind: Domains\nstrict_ownership: true");
    expect(await run()).toBe(1);
    expect(out.join("\n")).toContain("strict_ownership");
    expect(out.join("\n")).toContain(`service '${suite.services[0].name}' is owned by`);
    expect(existsSync(file)).toBe(false);
  });

  test("with no team naming one, there is nothing to write and it says what to add", async () => {
    writeFileSync(teamsFile, teamsWas);
    await expect(run()).rejects.toThrow("no owner names a GitHub team - add github: <org>/<team-slug> to a team in specs/teams.yaml");
    expect(existsSync(file)).toBe(false);
  });

  test("a suite with no teams.yaml is told that is where owners are", async () => {
    rmSync(teamsFile);
    await expect(run()).rejects.toThrow("sysspec codeowners: specs/teams.yaml declares no teams");
  });
});

describe("the suite's owner", () => {
  test("is a team: lint manifest refuses one teams.yaml does not have", async () => {
    edit("specs/system.yaml", /^name: /m, "owner: team-nobody\nname: ");
    expect(await main(["lint", "manifest"])).toBe(1);
    expect(out.join("\n")).toContain("owner 'team-nobody' is not a team declared in teams.yaml");
  });
});

test("another specs root and mocks directory are written as they are in the repository", async () => {
  execFileSync("git", ["mv", "specs", "contracts"], { cwd: repo });
  execFileSync("git", ["mv", "mocks", "examples"], { cwd: repo });
  writeFileSync(
    path.join(repo, "contracts", "teams.yaml"),
    teamsWas.replace(/^  - name: (\S+)$/gm, (line, team) => `${line}\n    github: acme/${team}`),
  );
  expect(await run("--specs-dir", "contracts", "--mocks-dir", "examples")).toBe(0);
  const patterns = rules().map(([p]) => p);
  expect(patterns).toContain(`/contracts/${suite.services[0].name}/`);
  expect(patterns).toContain(`/examples/${suite.services[0].name}.*`);
  expect(patterns.some((p) => p.startsWith("/specs/") || p.startsWith("/mocks/"))).toBe(false);
});

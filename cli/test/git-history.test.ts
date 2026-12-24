/** The release history read in a few git calls says what git says when
 * asked release by release - on a history with merges, a tag that is
 * not behind the next one, annotated tags and commits in the same
 * second. */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { GitHistory, parseBatch } from "../src/git-history.js";
import { runData } from "../src/docs-data.js";

const repo = mkdtempSync(path.join(tmpdir(), "sysspec-history-"));
const cwd = process.cwd();
let clock = 1_700_000_000;

function git(...args: string[]): string {
  return execFileSync("git", args, {
    cwd: repo,
    encoding: "utf-8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.com",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.com",
      GIT_AUTHOR_DATE: `${clock} +0000`,
      GIT_COMMITTER_DATE: `${clock} +0000`,
    },
  }).trim();
}

/** A commit that adds one file, named for its subject, to each service named; `tick` 0 puts it in the same second as the last. */
function commit(subject: string, services: string[], tick = 60, root = "specs"): void {
  clock += tick;
  for (const s of services) {
    mkdirSync(path.join(repo, root, s), { recursive: true });
    writeFileSync(path.join(repo, root, s, `${subject.replace(/\W+/g, "-")}.md`), `${subject}\n`);
  }
  if (!services.length) writeFileSync(path.join(repo, "README.md"), `${subject}\n`);
  git("add", "-A");
  git("commit", "-q", "-m", subject);
}

function manifest(service: string, version: string, root = "specs"): void {
  mkdirSync(path.join(repo, root, service), { recursive: true });
  writeFileSync(
    path.join(repo, root, service, "service.yaml"),
    `name: ${service}\ntitle: ${service}\nversion: ${version}\nowner: team\ndomain: Demo\nsummary: A service.\nartifacts: []\n`,
  );
}

beforeAll(() => {
  git("init", "-q", "-b", "main", ".");
  manifest("alpha", "1.0.0");
  manifest("beta", "1.0.0");
  commit("feat: alpha and beta begin", ["alpha", "beta"]);
  git("tag", "-a", "alpha/v1.0.0", "-m", "alpha 1.0.0");
  git("tag", "beta/v1.0.0");

  // A branch merged with a merge commit, its commits in the same second as main's.
  git("checkout", "-q", "-b", "feature");
  commit("feat: beta on the branch", ["beta"]);
  commit("feat: alpha on the branch", ["alpha"], 0);
  git("checkout", "-q", "main");
  commit("fix: alpha on main", ["alpha"], 0);
  commit("docs: the readme", []);
  clock += 60;
  git("merge", "-q", "--no-ff", "-m", "Merge feature", "feature");
  git("tag", "alpha/v1.1.0");

  // A hotfix tagged from the first release: 1.0.1 is not behind 1.1.0.
  git("checkout", "-q", "-b", "hotfix", "alpha/v1.0.0");
  commit("fix: alpha hotfix", ["alpha"]);
  git("tag", "alpha/v1.0.1");
  git("checkout", "-q", "main");
  commit("feat: alpha moves on", ["alpha"]);
  git("tag", "-a", "alpha/v1.2.0", "-m", "alpha 1.2.0");
  clock += 60;
  git("merge", "-q", "--no-ff", "-m", "Merge hotfix", "hotfix");
  commit("feat: alpha after the hotfix", ["alpha"]);
  git("tag", "alpha/v2.0.0");
  git("tag", "beta/v1.1.0");
  git("tag", "alpha/vnext");
  commit("feat: alpha unreleased", ["alpha"]);

  // A second suite in the same repository, under another directory.
  manifest("gamma", "1.0.0", "contracts");
  commit("feat: gamma begins", ["gamma"], 60, "contracts");
  git("tag", "gamma/v1.0.0");
  commit("feat: gamma grows", ["gamma"], 60, "contracts");
  process.chdir(repo);
});

afterAll(() => {
  process.chdir(cwd);
  rmSync(repo, { recursive: true, force: true });
});

const log = (range: string, dir: string): string[] =>
  git("log", "--no-merges", "--format=%s", range, "--", dir).split("\n").filter(Boolean);

test("a service's releases carry what git log says of each range", () => {
  const history = new GitHistory("specs");
  for (const name of ["alpha", "beta"]) {
    const { releases, unreleased } = history.service(name);
    expect(releases.length).toBeGreaterThan(1);
    releases.forEach((r, i) => {
      const range = i === 0 ? r.tag : `${releases[i - 1].tag}..${r.tag}`;
      expect([r.tag, r.commits]).toEqual([r.tag, log(range, `specs/${name}`)]);
      expect(r.sha).toBe(git("rev-parse", `${r.tag}^{commit}`));
      expect(r.date).toBe(git("log", "-1", "--format=%cs", r.tag));
    });
    expect(unreleased).toEqual(log(`${releases[releases.length - 1].tag}..HEAD`, `specs/${name}`));
  }
  // In version order, and a tag that is not a version is not a release.
  expect(history.releaseTags("alpha").map(([version]) => version)).toEqual(["1.0.0", "1.0.1", "1.1.0", "1.2.0", "2.0.0"]);
  // The hotfix is in 1.0.1 and, merged later, in 2.0.0 - not in between.
  const alpha = Object.fromEntries(history.service("alpha").releases.map((r) => [r.version, r.commits]));
  expect(alpha["1.0.1"]).toEqual(["fix: alpha hotfix"]);
  expect(alpha["1.1.0"]).not.toContain("fix: alpha hotfix");
  expect(alpha["2.0.0"]).toContain("fix: alpha hotfix");
  expect(history.service("nothing")).toEqual({ releases: [], unreleased: [] });
});

test("a file is read as a tag held it, many in one process", () => {
  const begin = "feat-alpha-and-beta-begin.md";
  const after = "feat-alpha-after-the-hotfix.md";
  const history = new GitHistory("specs");
  const names = [
    history.name("alpha/v1.0.0", `specs/alpha/${begin}`),
    history.name("alpha/v2.0.0", `specs/alpha/${after}`),
    history.name("alpha/v1.0.0", `specs/alpha/${after}`),
    history.name("alpha/v1.0.0", "specs/alpha"),
    history.name("no-such-tag", `specs/alpha/${begin}`),
  ];
  history.prefetch(names);
  expect(history.text("alpha/v1.0.0", `specs/alpha/${begin}`)).toBe("feat: alpha and beta begin\n");
  expect(history.text("alpha/v2.0.0", `specs/alpha/${after}`)).toBe("feat: alpha after the hotfix\n");
  // Not there yet at the older tag; a directory; a tag that does not exist.
  expect(history.text("alpha/v1.0.0", `specs/alpha/${after}`)).toBeNull();
  expect(history.text("alpha/v1.0.0", "specs/alpha")).toBeNull();
  expect(history.text("no-such-tag", `specs/alpha/${begin}`)).toBeNull();
  // One not asked for ahead is read when it is wanted.
  expect(history.text("beta/v1.0.0", `specs/beta/${begin}`)).toBe("feat: alpha and beta begin\n");
});

test("cat-file's answer is read by size, whatever the text holds", () => {
  const blob = "a line\n\nabc missing\n";
  const out = Buffer.from(
    `${"a".repeat(40)} blob ${Buffer.byteLength(blob)}\n${blob}\nv1:gone missing\n${"b".repeat(40)} tree 3\nxyz\n${"c".repeat(40)} blob 2\né\n`,
  );
  expect(parseBatch(out, 5)).toEqual([blob, null, null, "é", null]);
});

test("the history follows --specs-dir, and the working directory", () => {
  expect(new GitHistory("contracts").service("gamma")).toMatchObject({
    releases: [{ version: "1.0.0", commits: ["feat: gamma begins"] }],
    unreleased: ["feat: gamma grows"],
  });
  process.chdir(path.join(repo, "contracts"));
  try {
    const history = new GitHistory(".");
    expect(history.service("gamma").unreleased).toEqual(["feat: gamma grows"]);
    expect(history.text("gamma/v1.0.0", "gamma/feat-gamma-begins.md")).toBe("feat: gamma begins\n");
  } finally {
    process.chdir(repo);
  }

  // The catalog's data for a suite that is not under specs/.
  manifest("gamma", "1.1.0", "contracts");
  const site = path.join(repo, "out");
  vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    expect(runData("contracts", site, "mocks")).toBe(0);
  } finally {
    vi.restoreAllMocks();
  }
  const [gamma] = JSON.parse(readFileSync(path.join(site, "src", "data", "specs.json"), "utf-8")).services;
  expect(gamma.changelog.map((r: any) => [r.version, r.unreleased, r.commits])).toEqual([
    ["1.1.0", true, ["feat: gamma grows"]],
    ["1.0.0", false, ["feat: gamma begins"]],
  ]);
});

test("outside a repository there is no history, and no failure", () => {
  const bare = mkdtempSync(path.join(tmpdir(), "sysspec-nogit-"));
  process.chdir(bare);
  try {
    const history = new GitHistory("specs");
    expect(history.service("alpha")).toEqual({ releases: [], unreleased: [] });
    expect(history.text("alpha/v1.0.0", "specs/alpha/service.yaml")).toBeNull();
  } finally {
    process.chdir(repo);
    rmSync(bare, { recursive: true, force: true });
  }
});

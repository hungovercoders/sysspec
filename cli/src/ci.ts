/** `sysspec ci`: the checks of a suite, as groups this version defines.
 *
 * A scaffolded Taskfile named each group's checks itself, so a check a
 * later sysspec gained was never run by a suite scaffolded before it.
 * The groups are here: a suite's `task ci:gates` is `sysspec ci gates`,
 * and what that runs moves with the version pin.
 *
 * Each check is run as the command a person would type, in a process of
 * its own, and says what it says when run alone.
 */

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unfilled, unfilledLine } from "./starter-text.js";
import { Usage } from "./util.js";

export interface CiOptions {
  /** `--service a,b`: the lints, the diff gates and the mocks of these. */
  service: string | null;
  /** `--all-pages`: the site check loads every page, not one of each kind. */
  allPages: boolean;
  specsDir: string | null;
  /** `--dry-run`: say what would run, and run nothing. */
  dryRun: boolean;
}

/** scoped: takes --service. specs: takes --specs-dir. always: runs
 * whatever came before it, and is not itself a check. */
type Step = { args: string[]; scoped?: boolean; specs?: boolean; always?: boolean };

/** The path the built catalog is served under: /<repository> in GitHub
 * Actions, where Pages puts it, else the root. */
function sitePath(): string {
  if (process.env.DOCS_SITE_BASE) return process.env.DOCS_SITE_BASE;
  const repo = process.env.GITHUB_REPOSITORY;
  return repo && repo.includes("/") ? `/${repo.split("/")[1]}` : "/";
}

function groups(opts: CiOptions): Record<string, Step[]> {
  return {
    gates: [
      { args: ["lint"], scoped: true, specs: true },
      { args: ["check"], scoped: true, specs: true },
      { args: ["codeowners", "--check"], specs: true },
    ],
    catalog: [
      { args: ["catalog", "build"], specs: true },
      { args: ["catalog", "diagrams"], specs: true },
      { args: ["site", "check", "--dir", "site", "--base-path", sitePath(), ...(opts.allPages ? [] : ["--sample"])] },
    ],
    // The example files answer as the contracts say, served by sysspec
    // itself: no Docker, so the whole of `sysspec ci` runs anywhere.
    mocks: [{ args: ["mocks", "test", "--serve"], scoped: true, specs: true }],
    // The same examples on the Microcks stack, and Microcks' own contract
    // test of them. Docker; a group a suite opts into, not part of green.
    microcks: [
      { args: ["mocks", "load"], scoped: true, specs: true },
      { args: ["contract", "test"], scoped: true, specs: true },
      { args: ["mocks", "test"], scoped: true, specs: true },
      // The stack is stopped however the checks ended.
      { args: ["mocks", "down"], always: true },
    ],
  };
}

/** The groups that together are `sysspec ci`: none needs Docker. */
export const CI_GROUPS = ["gates", "catalog", "mocks"];
/** Groups a suite can run as well, that green does not wait for. */
export const CI_EXTRA = ["microcks"];
export const CI_BEFORE = ["commit", "push"];

/** What runs: a group, the tier a git hook runs, or all three groups. */
function plan(group: string | undefined, before: string | null, opts: CiOptions): Step[] {
  const all = groups(opts);
  if (group !== undefined && before !== null) throw new Usage("sysspec ci: a group or --before, not both");
  if (before !== null) {
    // Before a commit: seconds - the lints over what changed, and the diff gates.
    if (before === "commit") {
      return [
        { args: ["lint", "--changed"], scoped: true, specs: true },
        { args: ["check"], scoped: true, specs: true },
      ];
    }
    // Before a push: minutes - all of it. (The mocks were left out when
    // they needed Docker; served by sysspec they take a second.)
    if (before === "push") return CI_GROUPS.flatMap((g) => all[g]);
    throw new Usage(`sysspec ci: --before is ${CI_BEFORE.join(" or ")}, got '${before}'`);
  }
  if (group === undefined) return CI_GROUPS.flatMap((g) => all[g]);
  if (!all[group]) throw new Usage(`sysspec ci: the groups are ${[...CI_GROUPS, ...CI_EXTRA].join(", ")}; got '${group}'`);
  return all[group];
}

export function runCi(group: string | undefined, before: string | null, opts: CiOptions): number {
  const steps = plan(group, before, opts);
  const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "cli.mjs");
  const results: { name: string; code: number | null }[] = [];
  let failed = false;
  const argsOf = (step: Step) => [
    ...step.args,
    ...(step.scoped && opts.service ? ["--service", opts.service] : []),
    ...(step.specs && opts.specsDir ? ["--specs-dir", opts.specsDir] : []),
  ];
  if (opts.dryRun) {
    for (const step of steps) console.log(["sysspec", ...argsOf(step)].join(" "));
    return 0;
  }
  for (const step of steps) {
    const name = `sysspec ${step.args.join(" ")}`;
    // After a failure only what tidies up still runs: the first thing to
    // fix is on screen, and a build is not checked when it did not build.
    if (failed && !step.always) {
      results.push({ name, code: null });
      continue;
    }
    const args = argsOf(step);
    console.error(`\n> ${["sysspec", ...args].join(" ")}`);
    const res = spawnSync(process.execPath, [cli, ...args], { stdio: "inherit" });
    const code = res.status ?? 1;
    if (!step.always) results.push({ name, code });
    if (code !== 0 && !step.always) failed = true;
  }
  const what = before !== null ? `--before ${before}` : (group ?? "all");
  const worst = Math.max(0, ...results.map((r) => r.code ?? 0));
  console.error("");
  for (const r of results) {
    console.error(`  ${r.code === null ? "not run" : r.code === 0 ? "ok     " : r.code === 2 ? "COULD NOT RUN" : "REFUSED"}  ${r.name}`);
  }
  // Not a check, and said once a run: what the scaffold wrote for the
  // suite's owner to replace is still there.
  const starter = unfilledLine(unfilled(opts.specsDir ?? process.env.SPECS_DIR ?? "specs"));
  if (starter && worst === 0) console.error(`\n${starter}`);
  console.log(`sysspec ci (${what}): ${worst === 0 ? "ok" : worst === 2 ? "COULD NOT RUN" : "REFUSED"} - ${results.filter((r) => r.code === 0).length} of ${results.length} check(s) passed`);
  return worst;
}

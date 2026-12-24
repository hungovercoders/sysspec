/** Shared helpers for the gates. Conventions: gate verdict lines are
 * user-facing contract (the tests match on them), subprocess glue is
 * blocking, and JSON written to disk uses two-space indent with non-ASCII
 * escaped so generated artifacts are stable across environments.
 */

import { spawn, spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { availableParallelism, constants } from "node:os";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { couldNotRun, skip } from "./findings.js";
import { missing } from "./tools.js";

/** An error whose message is printed plainly, without a stack trace.
 * Its code is the process's: 1 says a check ran and refused what it
 * found. */
export class Exit extends Error {
  constructor(
    message: string,
    public readonly code: number = 1,
  ) {
    super(message);
  }
}

const warned = new Set<string>();

/** A spelling that has been replaced and is still read: say so once, on
 * standard error, where it does not disturb what the command prints. */
export function deprecated(old: string, now: string, where = "sysspec"): void {
  const key = `${where} ${old}`;
  if (warned.has(key)) return;
  warned.add(key);
  console.error(`${where}: ${old} is now ${now}. The old spelling still works for now, and will be removed.`);
}

/** The command could not run: it was called wrongly (an unknown flag, a
 * name that is not there) or the machine lacks what it needs (a tool not
 * installed, a stack not started). Exit 2, so a caller can tell "the
 * specs were refused" from "nothing was checked". */
export class Usage extends Exit {
  constructor(message: string) {
    super(message, 2);
  }
}

export function run(
  cmd: string[],
  /** inherit "stderr": what the program prints is shown, all of it on
   * stderr - for a run whose stdout is kept for a document. */
  opts: { inherit?: boolean | "stderr"; env?: NodeJS.ProcessEnv } = {},
): {
  status: number;
  stdout: string;
  stderr: string;
} {
  const [file, ...args] = cmd;
  const res = spawnSync(file, args, {
    encoding: "utf-8",
    stdio: opts.inherit === "stderr" ? ["inherit", 2, "inherit"] : opts.inherit ? "inherit" : "pipe",
    env: opts.env,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.error) {
    // A missing tool is a setup problem with a known fix, not a crash.
    if ((res.error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Usage(missing(file));
    }
    throw res.error;
  }
  // A tool killed by a signal has no exit status. Report it the shell way
  // (128 + signal) rather than as 1, which callers may read as a verdict
  // - oasdiff's "breaking changes found", for one.
  if (res.status === null) {
    const signal = res.signal ?? "an unknown signal";
    const code = res.signal ? (constants.signals as Record<string, number>)[res.signal] ?? 0 : 0;
    return {
      status: 128 + code,
      stdout: res.stdout ?? "",
      stderr: `${res.stderr ?? ""}\n${file} was killed by ${signal}`.trimStart(),
    };
  }
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

/** What a YAML error says, on one line, without the excerpt. */
function yamlReason(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return text.split("\n")[0].replace(/:$/, "");
}

/** YAML text, parsed; when it is not YAML the error names where the text
 * came from, on one line. "line 1, column 7" of one file among fifteen
 * hundred is no help without the file. */
export function yamlOf(text: string, where: string): any {
  try {
    return parseYaml(text);
  } catch (err) {
    throw new Exit(`${where} is not readable YAML: ${yamlReason(err)}`);
  }
}

/** A YAML file, read and parsed; a file that is absent or is not YAML is
 * an error that names it. */
export function loadYaml(file: string): any {
  let text: string;
  try {
    text = readFileSync(file, "utf-8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    throw new Exit(code === "ENOENT" ? `${file} does not exist` : `${file} cannot be read: ${(err as Error).message}`);
  }
  return yamlOf(text, file);
}

/** subprocess.run(..., check=True, capture_output=True).stdout */
export function git(...args: string[]): string {
  const res = run(["git", ...args]);
  if (res.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${res.stderr.trim()}`);
  }
  return res.stdout;
}

/** Content of path at ref, or null when it does not exist there. The
 * path is read from the working directory, as every other path in the
 * CLI is, not from the top of the repository: a suite kept below the
 * repository root is still the suite. */
export function blob(ref: string, path: string): string | null {
  const res = run(["git", "show", `${ref}:${fromHere(path)}`]);
  return res.status === 0 ? res.stdout : null;
}

/** How many tools a lint runs at once: the machine's cores, at most
 * eight, or $SYSSPEC_JOBS. */
export function jobs(): number {
  const asked = Number(process.env.SYSSPEC_JOBS);
  if (Number.isInteger(asked) && asked > 0) return asked;
  return Math.max(1, Math.min(availableParallelism(), 8));
}

/** A command run without waiting on it, its output kept: stdout and
 * stderr together, as a terminal would have shown them. */
export function runKept(cmd: string[], opts: { env?: NodeJS.ProcessEnv } = {}): Promise<{ status: number; output: string }> {
  const [file, ...args] = cmd;
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { env: opts.env, stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (c: Buffer) => chunks.push(c));
    child.stderr.on("data", (c: Buffer) => chunks.push(c));
    child.on("error", (err) => {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        reject(new Usage(missing(file)));
      } else reject(err);
    });
    child.on("close", (code, signal) => {
      const killed = signal ? 128 + ((constants.signals as Record<string, number>)[signal] ?? 0) : 1;
      resolve({ status: code ?? killed, output: Buffer.concat(chunks).toString("utf-8") });
    });
  });
}

/** `work` over every item, at most `limit` at a time, the results in the items' order. */
export async function inParallel<T, R>(items: T[], limit: number, work: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}

/** blob() for the files of a specs tree at the merge base, without a
 * git process for a file that has not changed: a tracked file that
 * does not differ from `ref` is the same text in the working tree. A
 * gate reads the base manifest of every service, so at a few hundred
 * services that is a few hundred processes saved, a gate. */
export function baseReader(ref: string, specsDir: string): (file: string) => string | null {
  let same: Set<string> | null = null;
  return (file) => {
    if (same === null) {
      const changed = new Set(changedSince(ref));
      same = new Set(splitLines(git("ls-files", "--", specsDir)).filter((f) => !changed.has(f)));
    }
    if (same.has(file)) {
      try {
        return readFileSync(file, "utf-8");
      } catch {
        // Not readable here after all: git has it.
      }
    }
    return blob(ref, file);
  };
}

/** `<ref>:<path>` reads a path from the top of the repository unless it
 * starts ./ or ../ - so a path the CLI holds from the working directory
 * is given that start. */
export function fromHere(p: string): string {
  if (path.isAbsolute(p)) p = path.relative(process.cwd(), p).split(path.sep).join("/");
  return p.startsWith("./") || p.startsWith("../") ? p : `./${p}`;
}

/** The working directory's path below the top of the repository, "" at
 * the top. Git reports changed paths from the top; the CLI reads and
 * lists them from the working directory. */
function repoPrefix(): string {
  const res = run(["git", "rev-parse", "--show-prefix"]);
  return res.status === 0 ? res.stdout.trim() : "";
}

/** A path git gave from the top of the repository, as it is from the
 * working directory. */
function hereOf(prefix: string, p: string): string {
  return prefix === "" ? p : path.posix.relative(prefix, p);
}

/** Every file that differs between `ref` and the working tree, as paths
 * from the working directory - what `git ls-files` and the manifests'
 * own paths are compared with. */
export function changedSince(ref: string): string[] {
  const prefix = repoPrefix();
  return splitLines(git("diff", "--name-only", ref)).map((p) => hereOf(prefix, p));
}

/** The first line of `file` that differs from `ref`, as it is numbered
 * now: where a finding about a change points. Null where the file is
 * new, gone or the same. */
export function firstChangedLine(ref: string, file: string): number | null {
  const res = run(["git", "diff", "-U0", ref, "--", file]);
  if (res.status !== 0) return null;
  const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/m.exec(res.stdout);
  return hunk ? Math.max(1, Number(hunk[1])) : null;
}

/** The line of a manifest that holds `needle` (a path, a key), from 1. */
export function lineHolding(text: string | null, needle: string): number | null {
  if (text === null) return null;
  const at = text.split("\n").findIndex((line) => line.includes(needle));
  return at < 0 ? null : at + 1;
}

/** Merge-base of base and HEAD, or null when the base ref doesn't exist
 * (a fresh repo with no origin) - diff gates then have nothing to compare. */
export function mergeBase(base: string): string | null {
  const res = run(["git", "merge-base", base, "HEAD"]);
  return res.status === 0 ? res.stdout.trim() : null;
}

/** True when env var `name` is set to anything but empty, "false" or
 * "0" (some tools export CI=false locally). */
export function envFlag(name: string): boolean {
  const v = (process.env[name] ?? "").trim().toLowerCase();
  return v !== "" && v !== "false" && v !== "0";
}

/** True when running under CI. */
export function isCI(): boolean {
  return envFlag("CI");
}

/** The diff gates' default base ref: SYSSPEC_BASE when set, else the
 * pull request's base branch on GitHub Actions (GITHUB_BASE_REF), else
 * origin/main - so a repo whose trunk is not main needs no flag. */
export function defaultBase(): string {
  const explicit = (process.env.SYSSPEC_BASE ?? "").trim();
  if (explicit) return explicit;
  return conventionalBase();
}

/** The base nobody had to name: the pull request's, else origin/main. */
function conventionalBase(): string {
  const prBase = (process.env.GITHUB_BASE_REF ?? "").trim();
  return `origin/${prBase || "main"}`;
}

function refExists(ref: string): boolean {
  return run(["git", "rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).status === 0;
}

/** A base somebody named that is not there: a report against it would
 * say "nothing changed" about a ref that does not exist. */
export function requireNamedBase(base: string, allow: boolean, usage: string): void {
  if (allow || base === conventionalBase() || !inWorkTree() || !headIsBorn() || refExists(base)) return;
  throw new Usage(
    `${usage}: base ref '${base}' not found - it was named (--base or SYSSPEC_BASE), so there is nothing ` +
      "to fall back to. Name a ref that exists, or pass --allow-missing-base.",
  );
}

function inWorkTree(): boolean {
  return run(["git", "rev-parse", "--is-inside-work-tree"]).stdout.trim() === "true";
}

function headIsBorn(): boolean {
  return run(["git", "rev-parse", "--verify", "--quiet", "HEAD^{commit}"]).status === 0;
}

function isShallow(): boolean {
  return run(["git", "rev-parse", "--is-shallow-repository"]).stdout.trim() === "true";
}

/** Verdict for a diff gate that found no merge-base with its base ref.
 * Diagnosed rather than assumed:
 *
 * - The ref exists but shares no history with HEAD: the checkout is cut
 *   short (shallow) or the histories are unrelated. Nothing to diff
 *   against is a checkout problem, so the gate fails wherever it runs.
 * - The ref does not exist: locally that is a fresh repo with no remote
 *   and there is honestly nothing to compare, so the gate skips. In CI or
 *   a shallow clone it almost always means the base was never fetched,
 *   and skipping would pass a gate that checked nothing - so it fails.
 *   A base somebody named (--base or SYSSPEC_BASE, other than the
 *   default) is a mistake when it is not there, and fails everywhere.
 *
 * Failing here is exit 2: nothing was refused, because nothing was checked.
 *
 * Outside a git work tree (no checkout, an extracted tarball) nothing can
 * be diffed at all, so that fails too. `allow` (--allow-missing-base)
 * skips in every one of these cases, saying why. */
export function missingBase(base: string, allow: boolean, gate: string | null = null): number {
  const skipped = (reason: string): number => {
    if (gate) return skip(gate, reason);
    console.log(`${reason}, skipping.`);
    return 0;
  };
  if (!inWorkTree()) {
    return skipOrFail(
      "not inside a git work tree - the diff gates need the repository's history. " +
        "Run them from a git checkout (actions/checkout with fetch-depth: 0).",
      allow,
      gate,
    );
  }
  // Before the first commit HEAD does not exist yet, so there is no
  // merge-base with anything: the working tree is all new, and there is
  // no history to diff against (the scaffold's first commit hits this).
  if (!headIsBorn()) {
    return skipped("HEAD has no commits yet - nothing to diff against");
  }
  const shallow = isShallow();
  let problem: string;
  if (refExists(base)) {
    problem =
      `base ref '${base}' shares no history with HEAD` +
      (shallow ? " (this is a shallow clone)" : "") +
      " - the diff gates cannot tell what changed. Fetch full history " +
      "(git fetch --unshallow, or actions/checkout with fetch-depth: 0).";
  } else if (isCI() || shallow) {
    problem =
      `base ref '${base}' not found - in ${shallow ? "a shallow clone" : "CI"} a diff ` +
      "gate with nothing to diff against has checked nothing. Fetch the base " +
      "(actions/checkout with fetch-depth: 0) or pass --allow-missing-base " +
      "where skipping is intended.";
  } else if (base !== conventionalBase()) {
    problem =
      `base ref '${base}' not found - it was named (--base or SYSSPEC_BASE), so there is nothing ` +
      "to fall back to. Name a ref that exists, or pass --allow-missing-base where skipping is intended.";
  } else {
    return skipped(`base ref '${base}' not found - nothing to diff against`);
  }
  return skipOrFail(problem, allow, gate);
}

function skipOrFail(problem: string, allow: boolean, gate: string | null): number {
  if (allow) {
    if (gate) {
      console.log(problem);
      return skip(gate, "--allow-missing-base: nothing to diff against");
    }
    console.log(`${problem}\n--allow-missing-base: skipping.`);
    return 0;
  }
  if (gate) return couldNotRun(gate, problem);
  console.error(problem);
  return 2;
}

interface Semver {
  core: [number, number, number];
  pre: string[];
}

/** Parse "1.2.3", "v1.2.3", "1.2.3-rc.1" or "1.2.3+build.5"; null for
 * anything that is not semver. Build metadata is dropped: it carries no
 * precedence. */
export function parseSemver(version: string): Semver | null {
  const m = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(
    version.trim(),
  );
  if (!m) return null;
  return { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split(".") : [] };
}

/** Semver 2.0.0 precedence (section 11): negative when a < b, 0 when
 * equal, positive when a > b; null when either is not semver. A release
 * outranks its own pre-releases; numeric identifiers compare numerically
 * and rank below alphanumeric ones; build metadata is ignored. */
export function compareVersions(a: string, b: string): number | null {
  const x = parseSemver(a);
  const y = parseSemver(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) {
    if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
  }
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.min(x.pre.length, y.pre.length); i++) {
    const [p, q] = [x.pre[i], y.pre[i]];
    if (p === q) continue;
    const [pn, qn] = [/^\d+$/.test(p), /^\d+$/.test(q)];
    if (pn && qn) return Number(p) - Number(q);
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return x.pre.length - y.pre.length;
}

// PEP 440-style release with optional pre (a/b/rc), post and dev parts,
// in any of the spellings pip normalizes: 1.2rc1, 1.2.0-rc.1, 1.0.post2,
// 2.0.dev3. A bare dotted number (1.2, v1.2.0) is the degenerate case.
const LOOSE_RE =
  /^v?(\d+(?:\.\d+)*)(?:[-._]?(a|alpha|b|beta|c|rc|pre|preview)[-._]?(\d*))?(?:[-._]?(post|rev|r)[-._]?(\d*))?(?:[-._]?(dev)[-._]?(\d*))?$/i;

/** Sort key for a loose version, or null when it is not one. Each part
 * compares as a tuple: release numbers (zero-padded), then phase - dev <
 * pre-release < release < post-release - then the part's number. */
function looseKey(v: string): { release: number[]; phase: number[] } | null {
  const m = LOOSE_RE.exec(v.trim());
  if (!m) return null;
  const n = (x: string | undefined) => (x ? Number(x) : 0);
  const preRank: Record<string, number> = { a: 0, alpha: 0, b: 1, beta: 1, c: 2, rc: 2, pre: 2, preview: 2 };
  // phase: [stage, pre rank, pre number, post number, dev flag, dev number]
  // stage: -1 = dev-only release, 0 = pre-release, 1 = release. Rank and
  // number are separate fields: packed into one, b1000 would tie rc0.
  const pre = m[2] ? [0, preRank[m[2].toLowerCase()], n(m[3])] : [1, 0, 0];
  const post = m[4] ? n(m[5]) + 1 : 0;
  const dev = m[6] ? [0, n(m[7])] : [1, 0];
  const devOnly = m[6] && !m[2] && !m[4];
  return {
    release: m[1].split(".").map(Number),
    phase: devOnly ? [-1, 0, 0, 0, ...dev] : [...pre, post, ...dev],
  };
}

/** What either scheme can say about a version: its release numbers, its
 * coarse phase (0 = pre-release, 1 = release, 2 = post-release) and, for
 * a PEP 440-style version, the full phase tuple. The loose reading wins
 * where both apply (it ranks rc1 against rc2); semver-only spellings -
 * build metadata, multi-part or named pre-releases - fall back to the
 * semver reading. null when neither scheme reads it. */
function versionKey(v: string): { release: number[]; coarse: number; phase?: number[] } | null {
  const loose = looseKey(v);
  if (loose) {
    const [stage, , , post] = loose.phase;
    return { release: loose.release, coarse: stage < 1 ? 0 : post > 0 ? 2 : 1, phase: loose.phase };
  }
  const semver = parseSemver(v);
  if (semver) return { release: [...semver.core], coarse: semver.pre.length ? 0 : 1 };
  return null;
}

/** True when some ordering rule here can rank the version. */
export function isRankable(v: string): boolean {
  return versionKey(v) !== null;
}

/** Order two versions for the "versions only go up" gates: negative when
 * a < b, 0 when they are the same version however spelled (1.2 and
 * 1.2.0, v1.0.0 and 1.0.0, build metadata aside), positive when a > b.
 * Semver precedence when both are semver; otherwise release numbers
 * first, then phase (1.2 < 1.3, 1.2.3rc1 < 1.2.3 < 1.2.3.post1). null
 * when either side is unrankable, and when a semver-only pre-release
 * meets a PEP 440 one on the same release - the schemes rank
 * pre-release labels differently, and guessing could pass a downgrade. */
export function orderVersions(a: string, b: string): number | null {
  const semver = compareVersions(a, b);
  if (semver !== null) return semver;
  const [x, y] = [versionKey(a), versionKey(b)];
  if (!x || !y) return null;
  for (let i = 0; i < Math.max(x.release.length, y.release.length); i++) {
    const d = (x.release[i] ?? 0) - (y.release[i] ?? 0);
    if (d !== 0) return d;
  }
  if (x.coarse !== y.coarse) return x.coarse - y.coarse;
  if (x.phase && y.phase) {
    for (let i = 0; i < x.phase.length; i++) {
      const d = x.phase[i] - y.phase[i];
      if (d !== 0) return d;
    }
    return 0;
  }
  // One side is semver-only: two releases are the same version (1.2 and
  // 1.2.0+build.5); two pre-releases cannot be ranked across schemes.
  return x.coarse === 1 ? 0 : null;
}

/** Major version of a semver string; -1 when there is none to read. */
export function majorOf(version: string | null | undefined): number {
  if (!version) return -1;
  const v = parseSemver(version);
  if (v) return v.core[0];
  const n = parseInt(version.replace(/^v/, ""), 10);
  return Number.isNaN(n) ? -1 : n;
}

/** Non-empty stdout lines of a git command, [] on any failure -
 * generation must degrade in a checkout without tags (a fresh scaffold,
 * a shallow CI clone) rather than fail or emit broken pages. */
export function gitLines(...args: string[]): string[] {
  const res = run(["git", ...args]);
  if (res.status !== 0) return [];
  return res.stdout.split("\n").filter((l) => l.trim());
}

/** Split into lines with no trailing empty element. */
export function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Stable JSON: two-space indent, non-ASCII escaped as \\uXXXX. */
export function pyJson(data: unknown): string {
  return JSON.stringify(data, null, 2).replace(
    /[\u007f-\uffff]/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );
}

/** " ".join(text.split()) */
export function clean(text: string): string {
  return text.split(/\s+/).filter(Boolean).join(" ");
}

export function isDigits(s: string): boolean {
  return /^\d+$/.test(s);
}

/** repr()-style quoting for the messages that embed quoted values. */
export function pyRepr(v: unknown): string {
  if (v === null || v === undefined) return "None";
  if (typeof v !== "string") return String(v);
  const quote = v.includes("'") && !v.includes('"') ? '"' : "'";
  let out = quote;
  for (const ch of v) {
    if (ch === "\\" || ch === quote) out += "\\" + ch;
    else if (ch === "\n") out += "\\n";
    else if (ch === "\t") out += "\\t";
    else out += ch;
  }
  return out + quote;
}

export function pySorted(items: Iterable<string>): string[] {
  return [...items].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Reverse-DNS org namespace, e.g. com.acme - the CloudEvents type prefix. */
export const ORG_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

export function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

export function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** The .yaml/.yml files directly in dir, sorted; [] when dir is absent. */
export function globYaml(dir: string): string[] {
  if (!isDir(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .sort()
    .map((f) => path.join(dir, f));
}

/** Every <specsDir>/<service> directory holding a service.yaml, sorted;
 * [] when specsDir is absent. */
export function serviceDirs(specsDir: string): string[] {
  if (!isDir(specsDir)) return [];
  return readdirSync(specsDir)
    .sort()
    .map((d) => path.join(specsDir, d))
    .filter((d) => isFile(path.join(d, "service.yaml")));
}

/** Edit distance, for "did you mean". */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/** The names nearest a mistyped one: close enough to be a slip, nearest
 * first, three at most. */
export function nearest(name: string, known: string[]): string[] {
  const limit = Math.max(2, Math.floor(name.length / 3));
  return known
    .map((k) => [k, distance(name.toLowerCase(), k.toLowerCase())] as [string, number])
    .filter(([, d]) => d <= limit)
    .sort(([a, x], [b, y]) => x - y || (a < b ? -1 : 1))
    .slice(0, 3)
    .map(([k]) => k);
}

/** The service a command was scoped to with --service, once it is known
 * to be one. A name that is no service is refused by every command the
 * same way: a gate scoped to nothing checks nothing, and says green. */
export function scopedService(specsDir: string, only: string | null | undefined): string | null {
  if (only === null || only === undefined) return null;
  const names = serviceDirs(specsDir).map((d) => path.basename(d));
  if (names.includes(only)) return only;
  const near = nearest(only, names);
  const hint = near.length
    ? ` - did you mean ${near.join(" or ")}?`
    : names.length
      ? ` (${names.length} service${names.length === 1 ? "" : "s"} there)`
      : " (no service.yaml found there - wrong --specs-dir?)";
  throw new Usage(`no such service: '${only}' under ${specsDir}/${hint}`);
}

/** The dialect: a service keeps a file per live major of each contract,
 * `contracts/<prefix>[.<name>].v<N>.yaml`, where N is the major of the
 * version the file declares. The optional name tells apart two contracts
 * of one kind (two data products, say). */
export const CONTRACT_PREFIX: Record<string, string> = {
  openapi: "openapi",
  asyncapi: "asyncapi",
  "data-contract": "datacontract",
};
export const CONTRACTS_SUBDIR = "contracts";
export const FEATURES_SUBDIR = "features";

/** The name and major a contract artifact's path carries, or null when
 * the path is not the dialect's. */
export function contractName(
  kind: string,
  rel: string,
): { name: string | null; major: number } | null {
  const prefix = CONTRACT_PREFIX[kind];
  if (!prefix) return null;
  const m = new RegExp(
    `^${CONTRACTS_SUBDIR}/${prefix}(?:\\.([a-z][a-z0-9]*(?:-[a-z0-9]+)*))?\\.v(0|[1-9][0-9]*)\\.yaml$`,
  ).exec(rel.split(path.sep).join("/"));
  return m ? { name: m[1] ?? null, major: Number(m[2]) } : null;
}

/** The files of one kind a service's manifest declares, in manifest
 * order, that exist. The manifest, not a directory listing, says what a
 * service's artifacts are. */
export function artifactFiles(serviceDir: string, kind: string): string[] {
  let manifest: Record<string, any>;
  try {
    manifest = (loadYaml(path.join(serviceDir, "service.yaml")) ?? {}) as Record<string, any>;
  } catch {
    return [];
  }
  const artifacts: any[] = Array.isArray(manifest.artifacts) ? manifest.artifacts : [];
  return artifacts
    .filter((a) => a?.kind === kind && typeof a.path === "string")
    .map((a) => path.join(serviceDir, a.path))
    .filter(isFile);
}

/** The operation ids a feature file's scenarios are tagged with
 * (`@operation:<id>`), read from tag lines only, never from a comment. */
export function operationTags(feature: string): string[] {
  return feature
    .split("\n")
    .filter((line) => line.trim().startsWith("@"))
    .flatMap((line) => [...line.matchAll(/@operation:([\w.-]+)/g)].map((m) => m[1]));
}

/** The rule ids a feature file's scenarios are tagged with
 * (`@rule:<domain>.<concept>.<rule>`), read from tag lines only. */
export function ruleTags(feature: string): string[] {
  return feature
    .split("\n")
    .filter((line) => line.trim().startsWith("@"))
    .flatMap((line) => [...line.matchAll(/@rule:([\w.-]+)/g)].map((m) => m[1]));
}

/** Files renamed since `ref`, new path -> the path it was published at.
 * A contract that moved is the same contract: the diff gates hold it to
 * what was published of it, wherever that was kept. */
export function renamedSince(ref: string): Map<string, string> {
  const moved = new Map<string, string>();
  const prefix = repoPrefix();
  for (const line of gitLines("diff", "-M", "--name-status", "--diff-filter=R", ref)) {
    const [, from, to] = line.split("\t");
    if (from && to) moved.set(hereOf(prefix, to), hereOf(prefix, from));
  }
  return moved;
}

/** Where a service is in its life. A draft is not yet anyone's
 * dependency: it has no release tags, cannot be pinned, and changes
 * without the version gates. Published is the default. A deprecated
 * service still holds every gate, and says so to whoever reads it. */
export type ServiceStatus = "draft" | "published" | "deprecated";
export const SERVICE_STATUSES: ServiceStatus[] = ["draft", "published", "deprecated"];
export function serviceStatus(manifestText: string | null): ServiceStatus | null {
  if (manifestText === null) return null;
  let doc: any;
  try {
    doc = parseYaml(manifestText);
  } catch {
    return "published";
  }
  const status = doc?.status;
  return status === "draft" || status === "deprecated" ? status : "published";
}


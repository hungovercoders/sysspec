/** What a gate found, said one way.
 *
 * Every gate and lint ends by saying one of four things - ok, refused,
 * skipped, could not run - through this module, which prints it the
 * same way whichever gate it is, keeps it for `--format json`, and in
 * GitHub Actions marks each finding on the line it is about and adds
 * the verdict to the job summary. */

import { appendFileSync, existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

export type Verdict = "ok" | "refused" | "skipped" | "could_not_run";

export interface Finding {
  /** The file it is about, from the working directory; null where it is
   * about no one file. */
  file: string | null;
  /** The line in that file, from 1; null where the finding is about the
   * file as a whole. */
  line: number | null;
  /** The service, client or external system it belongs to. */
  service: string | null;
  /** The rule that refused it: the linter's own name for it where it has
   * one, else the gate's. */
  rule: string;
  message: string;
  /** More than a line: a diff, a tool's own output. */
  detail: string | null;
  /** The page that says what the gate checks and how to fix it. */
  link: string | null;
}

export interface GateResult {
  /** The command, as typed: "check version", "lint specs". */
  gate: string;
  verdict: Verdict;
  /** One line: what was checked, or why it was not. */
  summary: string;
  findings: Finding[];
  link: string | null;
}

/** A finding as a gate hands it over: a line of prose, from which the
 * file and service are read, or the parts already known. */
export type Found = string | (Partial<Finding> & { message: string });

const SITE = "https://sysspec.dev";

/** Gates with a page. The rest have none, and say nothing of one. */
export const PAGES = new Set([
  "check version",
  "check compat",
  "check intent",
  "check surface",
  "check teams",
  "lint manifest",
  "lint specs",
  "lint features",
  "lint datacontracts",
  "codeowners",
  "site check",
  "catalog diagrams",
  "mocks test",
  "mocks parity",
  "contract test",
  "verify",
  "evidence check",
  "null run",
  "pin --check",
  "template check",
]);

export function pageOf(gate: string): string | null {
  // The mock checks share a page: three commands about one thing.
  const page = gate === "mocks parity" || gate === "contract test" ? "mocks test" : gate;
  // "pin --check" is at /gates/pin-check/: a flag is not part of a path.
  return PAGES.has(gate) ? `${SITE}/gates/${page.replace(/ --/g, " ").replace(/ /g, "-")}/` : null;
}

const results: GateResult[] = [];
let json = false;

/** `--format json`: the verdicts are kept for one document at the end,
 * and everything a gate says on the way goes to stderr, so stdout holds
 * the document and nothing else. */
export function asJson(on = true): void {
  if (on === json) return;
  json = on;
  if (on) {
    said = console.log;
    const error = console.error.bind(console);
    console.log = (...args: unknown[]) => error(...args);
  } else if (said) {
    console.log = said;
    said = null;
  }
}

let said: typeof console.log | null = null;

export function isJson(): boolean {
  return json;
}

let handed = false;

/** The verdict was given by another process this one started (a second
 * run that has the tools): it printed, and this one adds nothing. */
export function handedOver(): void {
  handed = true;
}

export function wasHandedOver(): boolean {
  return handed;
}

/** Every verdict given so far in this process. */
export function given(): readonly GateResult[] {
  return results;
}

/** Forget them: a test's, between cases. */
export function reset(): void {
  results.length = 0;
}

const EXIT: Record<Verdict, number> = { ok: 0, skipped: 0, refused: 1, could_not_run: 2 };
const SAID: Record<Verdict, string> = { ok: "ok", skipped: "SKIPPED", refused: "REFUSED", could_not_run: "COULD NOT RUN" };

/** Where a file is from the top of the repository: what GitHub wants. */
let prefix: string | null = null;
function fromTop(file: string): string {
  if (prefix === null) {
    const res = spawnSync("git", ["rev-parse", "--show-prefix"], { encoding: "utf-8" });
    prefix = res.status === 0 ? res.stdout.trim() : "";
  }
  return path.posix.join(prefix, file.split(path.sep).join("/"));
}

function isFileAt(candidate: string): boolean {
  try {
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}

/** The first thing in a line of prose that is a file here, and a line
 * number where one follows it (`file:12`). */
function fileIn(message: string): { file: string; line: number | null } | null {
  for (const match of message.matchAll(/[\w@.~-]+(?:\/[\w@.~-]+)+/g)) {
    const candidate = match[0].replace(/[.,;:]+$/, "");
    try {
      if (!statSync(candidate).isFile()) continue;
    } catch {
      continue;
    }
    const after = message.slice(match.index + candidate.length);
    const line = /^:(\d+)\b/.exec(after);
    return { file: candidate, line: line ? Number(line[1]) : null };
  }
  return null;
}

/** The one line of a file that holds the first name the message quotes,
 * when exactly one does: enough to point at, and never a guess between
 * two. Only the first: what a message quotes later is as often advice
 * ("or 'external: true'") as the thing it is about. */
function lineOf(file: string, message: string): number | null {
  let lines: string[];
  try {
    lines = readFileSync(file, "utf-8").split("\n");
  } catch {
    return null;
  }
  const quoted = /'([^'\n]{2,80})'|"([^"\n]{2,80})"|`([^`\n]{2,80})`/.exec(message);
  if (!quoted) return null;
  const name = quoted[1] ?? quoted[2] ?? quoted[3];
  const at = lines.flatMap((text, i) => (text.includes(name) ? [i + 1] : []));
  return at.length === 1 ? at[0] : null;
}

/** The service a file under the suite belongs to: the directory beside
 * system.yaml that holds it. */
function serviceOf(file: string, specsDir: string | null): string | null {
  const parts = file.split(/[\\/]/);
  if (specsDir) {
    const root = specsDir.split(/[\\/]/).filter((p) => p && p !== ".");
    if (root.every((p, i) => parts[i] === p) && parts.length > root.length + 1) return parts[root.length];
    return null;
  }
  for (let i = parts.length - 2; i > 0; i--) {
    const dir = parts.slice(0, i + 1).join("/");
    if (["service.yaml", "client.yaml", "external.yaml"].some((f) => existsSync(path.join(dir, f)))) return parts[i];
  }
  return null;
}

/** A finding in full, from whatever the gate knew of it, and the line
 * that says it. The message is the gate's own, whole: where it is said
 * is put in front of it, once. */
function read(gate: string, found: Found, specsDir: string | null): { finding: Finding; text: string } {
  const given = typeof found === "string" ? { message: found } : found;
  const message = given.message;
  let file = given.file ?? null;
  let line = given.line ?? null;
  let service = given.service ?? null;
  // What of the message is already the file, and so is not said twice.
  let said = message;
  if (file === null) {
    const inProse = fileIn(message);
    if (inProse) {
      file = inProse.file;
      line = line ?? inProse.line;
    }
  }
  if (file === null && specsDir) {
    // "concepts/welcome.yaml: ..." - a file of the suite, from its top.
    const head = /^([\w@.~-]+(?:\/[\w@.~-]+)*\.[a-z]+): /.exec(message);
    if (head && isFileAt(path.join(specsDir, head[1]))) {
      file = path.join(specsDir, head[1]);
      said = message.slice(head[0].length);
    }
  }
  if (file === null && specsDir) {
    // "orders: contracts/openapi.v1.yaml: ..." - a line about a service
    // of the suite, and often a file inside it. Failing that, the
    // service's own manifest is where the finding is.
    const named = /^([a-z0-9][a-z0-9-]*): /.exec(message);
    const dir = named ? path.join(specsDir, named[1]) : null;
    if (named && dir && existsSync(dir)) {
      service = service ?? named[1];
      const rest = message.slice(named[0].length);
      for (const match of rest.matchAll(/[\w@.~-]+(?:\/[\w@.~-]+)*\.[a-z]+/g)) {
        const candidate = path.join(dir, match[0]);
        if (!isFileAt(candidate)) continue;
        file = candidate;
        if (rest.startsWith(`${match[0]}: `)) said = rest.slice(match[0].length + 2);
        break;
      }
      file = file ?? ["service.yaml", "client.yaml", "external.yaml"].map((f) => path.join(dir, f)).find(isFileAt) ?? null;
    }
  }
  if (file !== null && line === null) line = lineOf(file, message);
  service = service ?? (file ? serviceOf(file, specsDir) : null);
  const finding: Finding = {
    file,
    line,
    service,
    rule: given.rule ?? gate.replace(/ /g, "-"),
    message,
    detail: given.detail ?? null,
    link: given.link ?? pageOf(gate),
  };
  const at = file ? `${file}${line ? `:${line}` : ""}` : "";
  let head: string;
  if (!file) head = said;
  else if (said.startsWith(`${file}:${line}: `) || (said.startsWith(file) && !line)) head = said;
  else if (said.startsWith(`${file}: `)) head = `${at}: ${said.slice(file.length + 2)}`;
  else if (said.startsWith(`${file} `)) head = `${at}: ${said.slice(file.length + 1)}`;
  else head = `${at}: ${said}`;
  const detail = finding.detail ? "\n" + finding.detail.split("\n").map((l) => `      ${l}`).join("\n") : "";
  return { finding, text: `  ${head}  [${finding.rule}]${detail}` };
}

export function finding(gate: string, found: Found, specsDir: string | null = null): Finding {
  return read(gate, found, specsDir).finding;
}

const esc = (s: string) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escProp = (s: string) => esc(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

/** GitHub marks at most ten errors a step, and says nothing of the rest. */
const ANNOTATIONS = 10;

function inActions(): boolean {
  return process.env.GITHUB_ACTIONS === "true";
}

function annotate(result: GateResult): void {
  const lines: string[] = [];
  for (const f of result.findings.slice(0, ANNOTATIONS)) {
    const props = [
      ...(f.file ? [`file=${escProp(fromTop(f.file))}`, `line=${f.line ?? 1}`] : []),
      `title=${escProp(`sysspec ${result.gate}: ${f.rule}`)}`,
    ];
    lines.push(`::error ${props.join(",")}::${esc(f.message + (f.link ? `\n${f.link}` : ""))}`);
  }
  if (result.verdict === "could_not_run") {
    lines.push(`::error title=${escProp(`sysspec ${result.gate} could not run`)}::${esc(result.summary)}`);
  }
  // In json the document is all stdout holds; the runner reads both.
  for (const line of lines) (json ? process.stderr : process.stdout).write(line + "\n");
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, "<br>");

function summarise(result: GateResult): void {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  const out = [`**sysspec ${result.gate}**: ${SAID[result.verdict]} - ${result.summary}`, ""];
  if (result.findings.length) {
    out.push("| Where | Service | Rule | Finding |", "| --- | --- | --- | --- |");
    for (const f of result.findings) {
      const where = f.file ? `\`${fromTop(f.file)}${f.line ? `:${f.line}` : ""}\`` : "";
      out.push(`| ${where} | ${f.service ?? ""} | \`${f.rule}\` | ${cell(f.message)} |`);
    }
    if (result.link) out.push("", `[What this gate checks and how to fix it](${result.link})`);
    out.push("");
  }
  try {
    appendFileSync(file, out.join("\n") + "\n");
  } catch {
    // A summary that cannot be written is not the gate's failure.
  }
}

function conclude(result: GateResult): number {
  results.push(result);
  if (inActions()) {
    annotate(result);
    summarise(result);
  }
  return EXIT[result.verdict];
}

/** The gate held: one line, what was checked. */
export function pass(gate: string, summary: string): number {
  console.log(`sysspec ${gate}: ok - ${summary}`);
  return conclude({ gate, verdict: "ok", summary, findings: [], link: pageOf(gate) });
}

/** There was nothing to check against, and that was allowed. */
export function skip(gate: string, reason: string): number {
  console.log(`sysspec ${gate}: SKIPPED - ${reason}`);
  return conclude({ gate, verdict: "skipped", summary: reason, findings: [], link: pageOf(gate) });
}

/** The gate could not give a verdict: exit 2. */
export function couldNotRun(gate: string, reason: string): number {
  console.error(`sysspec ${gate}: COULD NOT RUN - ${reason}`);
  return conclude({ gate, verdict: "could_not_run", summary: reason, findings: [], link: pageOf(gate) });
}

export interface RefuseOptions {
  /** The suite's directory, to name each finding's service from its file. */
  specsDir?: string | null;
  /** What to do about it, in the gate's own words: printed under the findings. */
  advice?: string;
  /** The exit code where it is not 1: a linter's own. */
  code?: number;
  /** The gate has already printed its findings in a layout of its own
   * (verify's table of checks): they are kept, and not printed twice. */
  listed?: boolean;
  /** The verdict's one line, where "N findings" is not the way to say it. */
  summary?: string;
}

/** The gate refused: every finding, the same way, then what to do. */
export function refuse(gate: string, found: Found[], opts: RefuseOptions = {}): number {
  const all = found.map((f) => read(gate, f, opts.specsDir ?? null));
  const findings = all.map((f) => f.finding);
  const link = pageOf(gate);
  const summary = opts.summary ?? `${findings.length} finding${findings.length === 1 ? "" : "s"}`;
  if (!opts.listed) console.error(all.map((f) => f.text).join("\n"));
  if (opts.advice) console.error(`\n${opts.advice}`);
  if (link) console.error(`\nWhat this gate checks and how to fix it: ${link}`);
  console.error(`\nsysspec ${gate}: REFUSED - ${summary}`);
  conclude({ gate, verdict: "refused", summary, findings, link });
  return opts.code ?? 1;
}

/** A gate that gave a code and no verdict of its own: one is made from
 * the code, so a document has an entry for every gate that ran. */
export function ensure(gate: string, code: number, before: number, reason = ""): void {
  if (results.length > before && results.slice(before).some((r) => r.gate === gate)) return;
  const verdict: Verdict = code === 0 ? "ok" : code === 1 ? "refused" : "could_not_run";
  conclude({ gate, verdict, summary: reason, findings: [], link: pageOf(gate) });
}

/** The document `--format json` prints: the same for one gate and for
 * several. */
export function document(version: string, from = 0): string {
  const gates = results.slice(from);
  const worst = gates.reduce((code, r) => Math.max(code, EXIT[r.verdict]), 0);
  const verdict: Verdict =
    worst === 2 ? "could_not_run" : worst === 1 ? "refused" : gates.length && gates.every((r) => r.verdict === "skipped") ? "skipped" : "ok";
  return JSON.stringify({ sysspec: version, verdict, gates }, null, 2);
}

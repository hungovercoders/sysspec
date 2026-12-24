/** specs/baseline.yaml: what contracts owed on the day they were brought
 * under the gates.
 *
 * A contract that already has consumers cannot meet the dialect on its
 * first day: its paths cannot move under /v<major>, its operation ids
 * cannot be renamed, and nobody has written a scenario for each of its
 * operations. Without somewhere to record that, adopting sysspec is all
 * or nothing. The baseline is that record, and it is kept narrow:
 *
 * - It holds only what a contract is: that a major's paths and operation
 *   ids stay as they were published, and which of its operations have no
 *   id or no scenario yet. Nothing the diff gates say is ever baselined;
 *   they judge a change, and apply from the first day.
 * - It only shrinks. `lint manifest` fails an entry that is no longer
 *   owed, so a debt that is paid leaves the file; `check version` fails
 *   an entry added for a contract that was already in the suite.
 * - It is committed, and the catalog shows it. */

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";

export const BASELINE_FILE = "baseline.yaml";

/** A rule of `lint specs` a contract did not meet when it came in. It is
 * held by rule, not finding by finding: a contract whose property names
 * are camelCase keeps them, a property added later included. */
export const LINT_RULE = "lint-rule";
const LINT_RULES_KEY = "lint-rules";

/** An event a contract sends that has no example in mocks/: the mock
 * check asks for one of every event, and holds this instead. */
export const EVENT_WITHOUT_EXAMPLE = "event-without-example";

/** The kinds of finding a baseline may hold, and what each says. */
export const KINDS: Record<string, [one: string, many: string]> = {
  "path-outside-major": ["path does not start /v<major>/", "paths do not start /v<major>/"],
  "operation-id-without-major": ["operation id does not end _v<major>", "operation ids do not end _v<major>"],
  "operation-without-id": ["operation has no operationId", "operations have no operationId"],
  "operation-without-scenario": ["operation has no scenario tagged with it", "operations have no scenario tagged with them"],
  [EVENT_WITHOUT_EXAMPLE]: ["event it sends has no example", "events it sends have no example"],
  [LINT_RULE]: ["lint rule is not met", "lint rules are not met"],
};

/** "3 operations have no scenario tagged with them". */
export const counted = (kind: string, n: number) => `${n} ${KINDS[kind][n === 1 ? 0 : 1]}`;

/** Kinds a published contract can never pay without breaking whoever
 * calls it. They are not listed name by name: the contract is declared
 * `as-published`, which covers every path or operation id of that major,
 * one added later included, and is asked of the next major. */
export const FOR_THE_LIFE_OF_THE_MAJOR = new Set(["path-outside-major", "operation-id-without-major"]);
export const AS_PUBLISHED = "as-published";
const PUBLISHED: Record<string, string> = { paths: "path-outside-major", "operation-ids": "operation-id-without-major" };
/** The subject of a declaration: every path, or every operation id. */
export const ALL = "*";

export interface Owed {
  service: string;
  /** The contract, from the service's directory: contracts/openapi.v2.yaml. */
  file: string;
  kind: string;
  /** The operation id, or METHOD path for an operation with no id; `*`
   * for a declaration that covers the whole contract. */
  subject: string;
}

export const keyOf = (o: Owed) => `${o.service}\u0000${o.file}\u0000${o.kind}\u0000${o.subject}`;
const said = (o: Owed) =>
  o.kind === LINT_RULE
    ? `${o.service}: ${o.file}: lint rule ${o.subject}`
    : o.subject === ALL
    ? `${o.service}: ${o.file}: ${AS_PUBLISHED} ${Object.keys(PUBLISHED).find((k) => PUBLISHED[k] === o.kind)}`
    : `${o.service}: ${o.file}: ${o.kind} ${o.subject}`;

export interface Baseline {
  owed: Owed[];
  /** What is wrong with the file itself. */
  problems: string[];
}

/** The baseline a file's text holds. `where` is how the file is named in
 * what is said of it. */
export function readBaseline(text: string | null, where: string): Baseline {
  if (text === null) return { owed: [], problems: [] };
  let doc: any;
  try {
    doc = parse(text);
  } catch (err) {
    return { owed: [], problems: [`${where}: not YAML (${(err as Error).message.split("\n")[0]})`] };
  }
  const problems: string[] = [];
  const owed: Owed[] = [];
  if (doc === null || typeof doc !== "object" || doc.kind !== "Baseline") {
    return { owed, problems: [`${where}: kind must be 'Baseline'`] };
  }
  const tree = doc.owed ?? {};
  if (typeof tree !== "object" || Array.isArray(tree)) return { owed, problems: [`${where}: owed is a map of service, contract and kind`] };
  for (const [service, files] of Object.entries<any>(tree)) {
    if (files === null || typeof files !== "object" || Array.isArray(files)) {
      problems.push(`${where}: ${service} is a map of contract file to what it owes`);
      continue;
    }
    for (const [file, kinds] of Object.entries<any>(files)) {
      if (kinds === null || typeof kinds !== "object" || Array.isArray(kinds)) {
        problems.push(`${where}: ${service}: ${file} is a map of kind to the paths or operations that owe it`);
        continue;
      }
      for (const [kind, subjects] of Object.entries<any>(kinds)) {
        if (kind === AS_PUBLISHED) {
          if (!Array.isArray(subjects) || subjects.some((s) => !(s in PUBLISHED))) {
            problems.push(`${where}: ${service}: ${file}: ${AS_PUBLISHED} is a list of ${Object.keys(PUBLISHED).join(" and ")}`);
            continue;
          }
          for (const what of subjects) owed.push({ service, file, kind: PUBLISHED[what], subject: ALL });
          continue;
        }
        if (kind === LINT_RULES_KEY) {
          if (!Array.isArray(subjects) || subjects.some((s) => typeof s !== "string")) {
            problems.push(`${where}: ${service}: ${file}: ${LINT_RULES_KEY} is a list of rule names`);
            continue;
          }
          for (const rule of subjects) owed.push({ service, file, kind: LINT_RULE, subject: rule });
          continue;
        }
        if (!(kind in KINDS) || FOR_THE_LIFE_OF_THE_MAJOR.has(kind) || kind === LINT_RULE) {
          const holds = [AS_PUBLISHED, ...Object.keys(KINDS).filter((k) => !FOR_THE_LIFE_OF_THE_MAJOR.has(k) && k !== LINT_RULE), LINT_RULES_KEY];
          problems.push(`${where}: ${service}: ${file}: '${kind}' is not something a baseline can hold - it holds ${holds.join(", ")}`);
          continue;
        }
        if (!Array.isArray(subjects) || subjects.some((s) => typeof s !== "string")) {
          problems.push(`${where}: ${service}: ${file}: ${kind} is a list of strings`);
          continue;
        }
        for (const subject of subjects) owed.push({ service, file, kind, subject });
      }
    }
  }
  return { owed, problems };
}

export function baselinePath(specsDir: string): string {
  return path.join(specsDir, BASELINE_FILE);
}

export function loadBaseline(specsDir: string): Baseline {
  const file = baselinePath(specsDir);
  return readBaseline(existsSync(file) ? readFileSync(file, "utf-8") : null, file);
}

const HEADER = `# What these contracts owed on the day they were brought under the gates.
#
# 'sysspec import' writes it, and it only shrinks: 'lint manifest' fails an
# entry that is no longer owed ('sysspec baseline prune' takes those out),
# and 'check version' fails one added for a contract already in the suite.
# 'as-published' says a major's paths and operation ids stay as they were
# before it came in, since renaming either breaks whoever calls it: the
# next major is the one that meets the dialect. 'sysspec baseline' lists
# what is here.
`;

const quoted = (text: string) => (/^[A-Za-z0-9_][A-Za-z0-9_./-]*$/.test(text) ? text : JSON.stringify(text));

/** Write the baseline, sorted, so that a change to it is a small diff;
 * with nothing owed there is no file. */
export function writeBaseline(specsDir: string, owed: Owed[]): void {
  const file = baselinePath(specsDir);
  if (owed.length === 0) {
    rmSync(file, { force: true });
    return;
  }
  const tree = new Map<string, Map<string, Map<string, Set<string>>>>();
  for (const o of owed) {
    const files = tree.get(o.service) ?? new Map();
    tree.set(o.service, files);
    const kinds = files.get(o.file) ?? new Map();
    files.set(o.file, kinds);
    kinds.set(o.kind, (kinds.get(o.kind) ?? new Set<string>()).add(o.subject));
  }
  const lines = [HEADER.trimEnd(), "apiVersion: sysspec/v1", "kind: Baseline", "owed:"];
  for (const service of [...tree.keys()].sort()) {
    lines.push(`  ${quoted(service)}:`);
    const files = tree.get(service)!;
    for (const contract of [...files.keys()].sort()) {
      lines.push(`    ${quoted(contract)}:`);
      const kinds = files.get(contract)!;
      const published = Object.keys(PUBLISHED).filter((what) => kinds.get(PUBLISHED[what])?.has(ALL));
      if (published.length) lines.push(`      ${AS_PUBLISHED}: [${published.join(", ")}]`);
      // In the order the kinds are declared, which is the order to read them in.
      for (const kind of Object.keys(KINDS).filter((k) => kinds.has(k) && !FOR_THE_LIFE_OF_THE_MAJOR.has(k))) {
        lines.push(`      ${kind === LINT_RULE ? LINT_RULES_KEY : kind}:`);
        for (const subject of [...kinds.get(kind)!].sort()) lines.push(`        - ${quoted(subject)}`);
      }
    }
  }
  writeFileSync(file, lines.join("\n") + "\n");
}

/** The contract of `service` that declares `operation`, from the
 * service's directory; null when none does. */
function contractOf(specsDir: string, service: string, operation: string): string | null {
  let manifest: any;
  try {
    manifest = parse(readFileSync(path.join(specsDir, service, "service.yaml"), "utf-8"));
  } catch {
    return null;
  }
  for (const artifact of Array.isArray(manifest?.artifacts) ? manifest.artifacts : []) {
    if (artifact?.kind !== "openapi" && artifact?.kind !== "asyncapi") continue;
    let doc: any;
    try {
      doc = parse(readFileSync(path.join(specsDir, service, String(artifact.path)), "utf-8"));
    } catch {
      continue;
    }
    if (artifact.kind === "asyncapi" && doc?.operations && operation in doc.operations) return String(artifact.path);
    for (const item of Object.values<any>(artifact.kind === "openapi" ? (doc?.paths ?? {}) : {})) {
      for (const op of Object.values<any>(item ?? {})) {
        if (op !== null && typeof op === "object" && op.operationId === operation) return String(artifact.path);
      }
    }
  }
  return null;
}

/** What a line of `lint manifest` is, if it is of a kind a baseline may
 * hold; null for everything else, which is never baselined. */
export function classify(problem: string, specsDir: string): Owed | null {
  let m = /^([^:\s]+): (contracts\/[^:\s]+): path (\S+) does not start \/v\d+\/ /.exec(problem);
  if (m) return { service: m[1], file: m[2], kind: "path-outside-major", subject: m[3] };
  m = /^([^:\s]+): (contracts\/[^:\s]+): operationId (\S+) does not end _v\d+ /.exec(problem);
  if (m) return { service: m[1], file: m[2], kind: "operation-id-without-major", subject: m[3] };
  m = /^([^:\s]+): (contracts\/[^:\s]+): operation (\S+) carries v\d+ messages, so its name ends _v\d+ /.exec(problem);
  if (m) return { service: m[1], file: m[2], kind: "operation-id-without-major", subject: m[3] };
  m = /^([^:\s]+): (contracts\/[^:\s]+): ([A-Z]+ \S+) has no operationId$/.exec(problem);
  if (m) return { service: m[1], file: m[2], kind: "operation-without-id", subject: m[3] };
  m = /^([^:\s]+): operation (\S+) has no scenario tagged @operation:/.exec(problem);
  if (m) {
    const file = contractOf(specsDir, m[1], m[2]);
    return file ? { service: m[1], file, kind: "operation-without-scenario", subject: m[2] } : null;
  }
  return null;
}

export interface Applied {
  /** The findings that stand: everything the baseline does not hold,
   * and an entry that is no longer owed. */
  problems: string[];
  /** Findings the baseline holds: owed, and not failures. */
  accepted: Owed[];
  /** Entries nothing owes any more. */
  stale: Owed[];
}

/** Hold the lint's findings against the baseline. `covers` says whether
 * a service was linted on this run: an entry for one that was not is
 * neither owed nor stale here. */
export function applyBaseline(
  baseline: Baseline,
  problems: string[],
  specsDir: string,
  covers: (service: string) => boolean = () => true,
): Applied {
  // The lint rules are lint specs' to hold, and the examples the mock
  // check's: not the manifest lint's.
  const mine = baseline.owed.filter((o) => o.kind !== LINT_RULE && o.kind !== EVENT_WITHOUT_EXAMPLE);
  if (mine.length === 0) return { problems: [...problems, ...baseline.problems], accepted: [], stale: [] };
  const held = new Map(mine.map((o) => [keyOf(o), o]));
  const met = new Set<string>();
  const standing: string[] = [];
  const accepted: Owed[] = [];
  for (const problem of problems) {
    const what = classify(problem, specsDir);
    // A declaration covers every path, or operation id, of its contract.
    const key = what ? [keyOf(what), keyOf({ ...what, subject: ALL })].find((k) => held.has(k)) ?? null : null;
    if (key !== null) {
      accepted.push(what!);
      met.add(key);
    } else {
      standing.push(problem);
    }
  }
  const stale = mine.filter((o) => covers(o.service) && !met.has(keyOf(o)));
  const where = baselinePath(specsDir);
  return {
    problems: [
      ...standing,
      ...baseline.problems,
      ...stale.map((o) => `${where}: ${said(o)} is no longer owed - take the entry out (sysspec baseline prune does)`),
    ],
    accepted,
    stale,
  };
}

/** One finding of `lint specs`: the contract it is about and its rule. */
export interface RuleFinding {
  /** The contract's file, as the finding names it. */
  file: string | null;
  rule: string;
}

/** Hold `lint specs`' findings against the lint rules the baseline
 * lists. `linted` is the files this run covered: a rule listed for a
 * contract that was not linted is neither owed nor paid here. */
export function applyRules<T extends RuleFinding>(
  baseline: Baseline,
  found: T[],
  specsDir: string,
  linted: string[],
): { standing: T[]; accepted: T[]; stale: Owed[] } {
  const rules = baseline.owed.filter((o) => o.kind === LINT_RULE);
  if (rules.length === 0) return { standing: found, accepted: [], stale: [] };
  const contract = (file: string | null): [string, string] | null => {
    if (file === null) return null;
    const rel = path.relative(specsDir, file).split(path.sep);
    return rel.length > 1 && rel[0] !== ".." ? [rel[0], rel.slice(1).join("/")] : null;
  };
  const held = new Set(rules.map(keyOf));
  const met = new Set<string>();
  const standing: T[] = [];
  const accepted: T[] = [];
  for (const f of found) {
    const at = contract(f.file);
    const key = at ? keyOf({ service: at[0], file: at[1], kind: LINT_RULE, subject: f.rule }) : null;
    if (key !== null && held.has(key)) {
      accepted.push(f);
      met.add(key);
    } else {
      standing.push(f);
    }
  }
  const covered = new Set(linted.map((file) => contract(file)?.join("/")));
  const stale = rules.filter((o) => covered.has(`${o.service}/${o.file}`) && !met.has(keyOf(o)));
  return { standing, accepted, stale };
}

/** Entries the branch's baseline has that the base's did not, and that
 * may not be added: a baseline is written when a contract comes in, and
 * only shrinks from there.
 *
 * `wasThere(service, file)` says whether the contract was in the suite
 * at the base; `majorsBefore(service, file)` the majors the service had
 * there of that contract's kind. An entry is refused for a contract that
 * was already in, and for a major above one the service already had:
 * what a legacy major is let off is asked of the next. */
export function grown(
  now: Owed[],
  before: Owed[],
  wasThere: (service: string, file: string) => boolean,
  majorsBefore: (service: string, file: string) => number[],
): { owed: Owed; why: string }[] {
  const had = new Set(before.map(keyOf));
  const out: { owed: Owed; why: string }[] = [];
  for (const o of now) {
    if (had.has(keyOf(o))) continue;
    if (wasThere(o.service, o.file)) {
      out.push({ owed: o, why: `${o.file} was already under the gates, and a baseline only shrinks` });
      continue;
    }
    const major = Number(/\.v(\d+)\.yaml$/.exec(o.file)?.[1] ?? NaN);
    const earlier = majorsBefore(o.service, o.file).filter((m) => m < major);
    if (earlier.length) {
      out.push({
        owed: o,
        why: `${o.service} already had v${Math.max(...earlier)} of it under the gates: what an existing major is let off is asked of the next`,
      });
    }
  }
  return out;
}

/** The baseline as a reader is told it: for each contract, what it
 * still owes, in sentences. */
export function owedByContract(owed: Owed[]): { service: string; contract: string; says: string[] }[] {
  const out: { service: string; contract: string; says: string[] }[] = [];
  for (const key of [...new Set(owed.map((o) => `${o.service}\u0000${o.file}`))].sort()) {
    const [service, contract] = key.split("\u0000");
    const of = owed.filter((o) => o.service === service && o.file === contract);
    const says: string[] = [];
    const published = Object.keys(PUBLISHED).filter((what) => of.some((o) => o.kind === PUBLISHED[what] && o.subject === ALL));
    if (published.length) {
      says.push(
        `its ${published.map((p) => p.replace("-", " ")).join(" and ")} are as they were published, for the life of this major`,
      );
    }
    for (const kind of Object.keys(KINDS).filter((k) => !FOR_THE_LIFE_OF_THE_MAJOR.has(k))) {
      const n = of.filter((o) => o.kind === kind).length;
      if (n) says.push(kind === LINT_RULE ? `${n} lint rule${n === 1 ? " is" : "s are"} not held on it yet` : counted(kind, n).replace("it sends", "this sends"));
    }
    out.push({ service, contract, says });
  }
  return out;
}

export const describe = said;

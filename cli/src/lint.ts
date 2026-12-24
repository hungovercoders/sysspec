/** Static linters over the specs's specs, features and data contracts. */

import { applyRules, baselinePath, loadBaseline, type RuleFinding } from "./baseline.js";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv from "ajv/dist/2019.js";
import { parse } from "yaml";
import { clientDirs } from "./clients.js";
import { couldNotRun, Found, pass, refuse } from "./findings.js";
import { serviceDirs } from "./mocks.js";
import { DATACONTRACT_CLI, GHERKIN_LINT, SPECTRAL_CLI } from "./pins.js";
import { asScope, scopeLabel } from "./scope.js";
import { artifactFiles, Exit, inParallel, isFile, jobs, loadYaml, run, runKept } from "./util.js";

// The data-contract gate is three checks over the same files, because no
// one tool does the job:
//
// 1. the ODCS JSON Schema, applied strictly (below) - datacontract-cli's
//    own lint is deliberately permissive and passes documents the standard
//    rejects, so this is what actually holds a contract to the version it
//    declares;
// 2. datacontract-cli, which catches what the schema cannot express and is
//    the toolchain's one Python tool, fetched by uvx;
// 3. Spectral for house naming rules, which neither of the others hooks. A
//    repo overrides the bundled ruleset by dropping its own file at the
//    root.
const DC_RULESET_NAME = ".spectral-datacontracts.yaml";
const TEMPLATES = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "templates");
const DC_RULESET_DEFAULT = path.join(TEMPLATES, "spectral", "datacontracts.yaml");
// Vendored, not fetched: the gate has to mean the same thing offline, in CI
// and in a year. Bumping ODCS is a deliberate act - swap this file, and the
// contracts that fail against it are the migration work.
const ODCS_SCHEMA = path.join(TEMPLATES, "odcs", "odcs-json-schema-v3.2.0.json");


const RULESET_NAME = ".spectral.yaml";
// The rulesets that ship with the CLI, by the name a suite extends them
// under. House preferences, not what the tool needs: a suite keeps them,
// changes single rules, or leaves them out.
export const HOUSE_RULESETS: Record<string, string> = {
  "sysspec:house": path.join(TEMPLATES, "spectral", "house.yaml"),
  // The house rules and what a contract-validating router adds: opt-in.
  "sysspec:house-strict": path.join(TEMPLATES, "spectral", "strict.yaml"),
  "sysspec:house-datacontracts": DC_RULESET_DEFAULT,
};
const RESOLVED_NAME = ".spectral.sysspec-resolved.yaml";

/** A suite's ruleset with each `sysspec:<name>` it extends replaced by
 * the file this CLI ships, or null when it names none. Spectral resolves
 * `extends` itself and knows nothing of the name. */
export function resolveRuleset(text: string): string | null {
  let found = false;
  const resolved = text.replace(/(["']?)(sysspec:[a-z-]+)\1/g, (whole, _q, name: string) => {
    const file = HOUSE_RULESETS[name];
    if (file === undefined) {
      throw new Exit(`${name} is not a ruleset sysspec ships - known: ${Object.keys(HOUSE_RULESETS).join(", ")}`);
    }
    found = true;
    return JSON.stringify(file);
  });
  return found ? resolved : null;
}

/** Lint with the suite's ruleset where it has one, else the default.
 *
 * The files go to several Spectral processes at once, a share each.
 * Spectral is asked for its results as data, so that what it found is
 * said the way every other gate's findings are: `broken` is what it
 * printed when it could not lint at all (a ruleset it cannot read). */
async function spectral(
  files: string[],
  suiteRuleset: string,
  fallback: string,
): Promise<{ found: Found[]; broken: string | null; against: string }> {
  const against = isFile(suiteRuleset) ? suiteRuleset : "the default ruleset";
  let ruleset = fallback;
  let written: string | null = null;
  if (isFile(suiteRuleset)) {
    ruleset = suiteRuleset;
    const resolved = resolveRuleset(
      // A comment may name the ruleset without extending it.
      readFileSync(suiteRuleset, "utf-8").replace(/^\s*#.*$/gm, ""),
    );
    if (resolved !== null) {
      // Beside the original, so its relative paths still resolve.
      written = path.join(path.dirname(suiteRuleset), RESOLVED_NAME);
      writeFileSync(written, resolved);
      ruleset = written;
    }
  }
  try {
    // A process costs a few seconds to start, so a share is at least 25 files.
    const shares = Math.max(1, Math.min(jobs(), Math.ceil(files.length / 25)));
    const size = Math.ceil(files.length / shares);
    const chunks = Array.from({ length: shares }, (_, i) => files.slice(i * size, (i + 1) * size)).filter((c) => c.length);
    const out = mkdtempSync(path.join(tmpdir(), "sysspec-spectral-"));
    try {
      const results = await inParallel(chunks, shares, async (chunk, i) => {
        const file = path.join(out, `${i}.json`);
        const res = await runKept([
          "npx", "-y", SPECTRAL_CLI, "lint", ...chunk,
          "--fail-severity=warn", "--display-only-failures", "--ruleset", ruleset,
          "--format", "json", "--output", file,
        ]);
        let read: SpectralResult[] | null = null;
        try {
          read = JSON.parse(readFileSync(file, "utf-8"));
        } catch {
          // No results written: Spectral did not get as far as linting.
        }
        return { ...res, read };
      });
      const broken = results.find((r) => r.read === null);
      if (broken) return { found: [], broken: broken.output.trim() || `spectral exited ${broken.status}`, against };
      // Errors and warnings refuse; what Spectral only remarks on is not a finding.
      const found = results.flatMap((r) => r.read!).filter((r) => (r.severity ?? 0) <= 1).map(
        (r): Found => ({
          file: path.relative(process.cwd(), r.source ?? "") || null,
          line: (r.range?.start?.line ?? 0) + 1,
          rule: String(r.code),
          message: r.message + (r.path?.length ? ` (${r.path.join(".")})` : ""),
        }),
      );
      return { found, broken: null, against };
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  } finally {
    if (written !== null) rmSync(written, { force: true });
  }
}

interface SpectralResult {
  code: string | number;
  message: string;
  path?: (string | number)[];
  source?: string;
  /** 0 error, 1 warning, 2 information, 3 hint. */
  severity?: number;
  range?: { start?: { line?: number } };
}

const SPECS = "lint specs";
const FEATURES = "lint features";
const DATACONTRACTS = "lint datacontracts";

export async function specs(only: string | readonly string[] | null, specsDir: string): Promise<number> {
  const files: string[] = [];
  for (const d of serviceDirs(specsDir, only)) {
    for (const kind of ["asyncapi", "openapi"]) {
      files.push(...artifactFiles(d, kind));
    }
  }
  // A service may have no API contract at all: a data contract and its
  // features. Nothing to lint is a pass here as it is for the other lints.
  if (files.length === 0) return pass(SPECS, `no API contracts for '${scopeLabel(asScope(only))}'`);
  const res = await spectral(files, RULESET_NAME, HOUSE_RULESETS["sysspec:house"]);
  if (res.broken !== null) return couldNotRun(SPECS, res.broken);
  // A rule a contract did not meet when it was brought in is recorded,
  // and not a failure; a recorded rule it now meets is.
  const held = applyRules(loadBaseline(specsDir), res.found as (Found & RuleFinding)[], specsDir, files);
  const where = baselinePath(specsDir);
  const found: Found[] = [
    ...held.standing,
    ...held.stale.map((o) => ({
      file: where,
      line: null,
      rule: "baseline-paid",
      message: `${o.service}: ${o.file} now meets ${o.subject} - take the entry out (sysspec baseline prune does)`,
    })),
  ];
  if (held.accepted.length) {
    const rules = new Set(held.accepted.map((f) => `${f.file} ${f.rule}`));
    console.log(
      `owed: ${held.accepted.length} finding(s) of ${rules.size} rule(s) recorded in ${where} when ` +
        `${[...new Set(held.accepted.map((f) => f.file))].join(", ")} came in are not failures - sysspec baseline lists them`,
    );
  }
  if (found.length) return refuse(SPECS, found, { specsDir });
  return pass(SPECS, `${files.length} API contract(s): nothing at 'warn' or above against ${res.against}`);
}

/** What `lint specs` says of some contracts, as data: the baseline is
 * written from it, and read against it. Null when Spectral could not run. */
export async function specFindings(files: string[]): Promise<Found[] | null> {
  if (files.length === 0) return [];
  const res = await spectral(files, RULESET_NAME, HOUSE_RULESETS["sysspec:house"]);
  return res.broken !== null ? null : res.found;
}

/** Every API contract of the suite. */
export function apiContracts(specsDir: string): string[] {
  return serviceDirs(specsDir, null).flatMap((d) => ["asyncapi", "openapi"].flatMap((kind) => artifactFiles(d, kind)));
}

export function features(only: string | readonly string[] | null, specsDir: string): number {
  // A client's journeys are feature files too: every client's on a full
  // run, and on a scoped one those of the clients the scope names.
  const scope = asScope(only);
  const dirs = [...serviceDirs(specsDir, only), ...clientDirs(specsDir).filter((d) => scope === null || scope.includes(path.basename(d)))]
    .map((d) => path.join(d, "features"))
    .filter((d) => {
      try {
        return statSync(d).isDirectory();
      } catch {
        return false;
      }
    });
  if (dirs.length === 0) return pass(FEATURES, `no feature directories for '${scopeLabel(scope)}'`);
  // gherkin-lint holds a feature's name unique across everything it is
  // given: across the whole suite on a full run, within one service on a
  // scoped one. A name belongs to the team that owns the service, so the
  // rule is held here, per service and per client, and the two runs agree.
  const rc = perServiceNames();
  try {
    // gherkin-lint says what it found as data on stderr, and nothing
    // when it found nothing.
    const res = run(["npx", "-y", GHERKIN_LINT, "-f", "json", ...(rc.config ? ["-c", rc.config] : []), ...dirs]);
    let read: { filePath: string; errors: { message: string; rule: string; line: number }[] }[];
    try {
      read = JSON.parse(res.stderr.trim() || res.stdout.trim() || "[]");
      if (!Array.isArray(read)) throw new Error("not a list");
    } catch {
      return couldNotRun(FEATURES, `${res.stderr}${res.stdout}`.replace(/\x1b\[[0-9;]*m/g, "").trim() || `gherkin-lint exited ${res.status}`);
    }
    const found: Found[] = read.flatMap((file) =>
      file.errors.map((e) => ({
        file: path.relative(process.cwd(), file.filePath),
        line: e.line || null,
        rule: e.rule,
        message: e.message,
      })),
    );
    if (rc.held) found.push(...dupeFeatureNames(dirs).map((message) => ({ message, rule: NAMES_RULE })));
    if (found.length) return refuse(FEATURES, found, { specsDir });
    if (res.status !== 0) return couldNotRun(FEATURES, `gherkin-lint exited ${res.status} and named nothing`);
    // A lint that passes says so, like the others: silence reads as "did not run".
    const files = dirs.flatMap((d) => readdirSync(d, { recursive: true }).filter((f) => String(f).endsWith(".feature")));
    return pass(FEATURES, `${files.length} feature file(s): nothing against ${isFile(GHERKIN_RC) ? GHERKIN_RC : "gherkin-lint's defaults"}`);
  } finally {
    if (rc.config) rmSync(path.dirname(rc.config), { recursive: true, force: true });
  }
}

const NAMES_RULE = "no-dupe-feature-names";
const GHERKIN_RC = ".gherkin-lintrc";

/** The repository's gherkin-lint config with the suite-wide name rule
 * taken out, when it has the rule on - `held` says this lint then holds
 * it per service. A config that is absent, unreadable or without the
 * rule is left for gherkin-lint to read as it is. */
function perServiceNames(): { config: string | null; held: boolean } {
  if (!isFile(GHERKIN_RC)) return { config: null, held: false };
  let rules: Record<string, unknown>;
  try {
    rules = JSON.parse(readFileSync(GHERKIN_RC, "utf-8"));
  } catch {
    return { config: null, held: false };
  }
  const rule = rules?.[NAMES_RULE];
  const on = rule === "on" || (Array.isArray(rule) && rule[0] === "on");
  if (!on) return { config: null, held: false };
  const { [NAMES_RULE]: _dropped, ...rest } = rules;
  const dir = mkdtempSync(path.join(tmpdir(), "sysspec-gherkin-"));
  const config = path.join(dir, GHERKIN_RC);
  writeFileSync(config, JSON.stringify(rest, null, 2));
  return { config, held: true };
}

/** Feature names used twice within one service's (or client's) features
 * directory, as lines to print. */
export function dupeFeatureNames(featureDirs: string[]): string[] {
  const problems: string[] = [];
  for (const dir of featureDirs) {
    const seen = new Map<string, string>();
    for (const file of featureFiles(dir)) {
      const name = /^\s*Feature:\s*(.+?)\s*$/m.exec(readFileSync(file, "utf-8"))?.[1];
      if (!name) continue;
      const first = seen.get(name);
      if (first) {
        problems.push(
          `${file}: feature name '${name}' is already used in ${first} - a feature's name is unique within its service (${NAMES_RULE})`,
        );
      } else {
        seen.set(name, file);
      }
    }
  }
  return problems;
}

function featureFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf-8" })
    .filter((f) => f.endsWith(".feature"))
    .sort()
    .map((f) => path.join(dir, f));
}

/** Validate one parsed ODCS document against the vendored JSON Schema.
 *
 * Returns the problems, deduplicated and shortened: ajv reports every
 * branch of a `oneOf`, which for this schema means a dozen lines saying
 * the same thing about the same pointer.
 */
export function odcsSchemaProblems(doc: unknown, validate: (d: unknown) => boolean): string[] {
  if (validate(doc)) return [];
  const errors = (validate as unknown as { errors?: Record<string, any>[] }).errors ?? [];
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const e of errors) {
    const where = e.instancePath || "/";
    const line = `${where}: ${e.message}`;
    if (seen.has(line)) continue;
    seen.add(line);
    problems.push(line);
  }
  return problems;
}

export function validateOdcs(files: string[]): Found[] {
  const schema = JSON.parse(readFileSync(ODCS_SCHEMA, "utf-8"));
  // strict:false - the published schema uses keywords and formats ajv does
  // not know; unknown formats are not what this gate is for.
  const ajv = new (Ajv as unknown as { default: any }).default({
    strict: false,
    allErrors: true,
    logger: false,
  });
  const validate = ajv.compile(schema);
  const found: Found[] = [];
  for (const dc of files) {
    let doc: unknown;
    try {
      doc = loadYaml(dc);
    } catch (err) {
      // Not YAML: named, and the next contract is still held.
      if (!(err instanceof Exit)) throw err;
      found.push({ message: err.message, file: dc, rule: "not-yaml" });
      continue;
    }
    for (const problem of odcsSchemaProblems(doc, validate)) {
      found.push({ message: `does not satisfy ${path.basename(ODCS_SCHEMA)} at ${problem}`, file: dc, rule: "odcs-schema" });
    }
  }
  return found;
}

/** `datacontract lint` takes one contract, and starting it costs more
 * than the lint: a process for each of a few hundred contracts is
 * minutes. This runs the command itself - the console script the
 * package installs, found by its name - over a share of the files in
 * one Python process, marking where each file's output ends. */
const DATACONTRACT_MANY = `
import sys, importlib.metadata as md
main = next(e for e in md.entry_points(group="console_scripts") if e.name == "datacontract").load()
for f in sys.argv[1:]:
    sys.argv = ["datacontract", "lint", f]
    rc = 0
    try:
        main()
    except SystemExit as e:
        rc = e.code if isinstance(e.code, int) else (0 if e.code is None else 1)
    except Exception as e:
        print(f"{type(e).__name__}: {e}")
        rc = 1
    sys.stdout.flush(); sys.stderr.flush()
    print(f"\\x01{rc}\\x01{f}", flush=True)
`;

/** What `datacontract lint` says of each file, in the files' order. */
export function splitLintOutput(output: string, files: string[]): Map<string, { status: number; output: string }> {
  const found = new Map<string, { status: number; output: string }>();
  let lines: string[] = [];
  for (const line of output.split("\n")) {
    const mark = /^\x01(\d+)\x01(.*)$/.exec(line);
    if (!mark) {
      lines.push(line);
      continue;
    }
    if (files.includes(mark[2])) found.set(mark[2], { status: Number(mark[1]), output: lines.join("\n") });
    lines = [];
  }
  return found;
}

async function datacontractLint(files: string[]): Promise<{ status: number; output: string }[]> {
  // Shares of ten files or more, one to a core, and never so many a
  // command line that a shell would refuse it.
  const shares = Math.max(Math.min(jobs(), Math.ceil(files.length / 10)), Math.ceil(files.length / 100));
  const size = Math.ceil(files.length / shares);
  const chunks = Array.from({ length: shares }, (_, i) => files.slice(i * size, (i + 1) * size)).filter((c) => c.length);
  const results = new Map<string, { status: number; output: string }>();
  await inParallel(chunks, jobs(), async (chunk) => {
    const many = await runKept(["uvx", "--from", DATACONTRACT_CLI, "python", "-c", DATACONTRACT_MANY, ...chunk]);
    for (const [file, result] of splitLintOutput(many.output, chunk)) results.set(file, result);
  });
  // A file the shared process did not answer for is asked about on its own.
  const missed = files.filter((f) => !results.has(f));
  const alone = await inParallel(missed, jobs(), (dc) => runKept(["uvx", "--from", DATACONTRACT_CLI, "datacontract", "lint", dc]));
  missed.forEach((f, i) => results.set(f, alone[i]));
  return files.map((f) => results.get(f)!);
}

export async function datacontracts(only: string | readonly string[] | null, specsDir: string): Promise<number> {
  const files: string[] = [];
  for (const d of serviceDirs(specsDir, only)) {
    files.push(...artifactFiles(d, "data-contract"));
  }
  if (files.length === 0) return pass(DATACONTRACTS, `no data contracts for '${scopeLabel(asScope(only))}'`);

  // Three checks, each over every file: one run shows every contract
  // that fails each, not the first.
  const found = validateOdcs(files);
  if (!found.length) console.log(`${files.length} data contract(s) satisfy ${path.basename(ODCS_SCHEMA)}`);

  const linted = await datacontractLint(files);
  const before = found.length;
  linted.forEach((r, i) => {
    if (r.status === 0) return;
    // datacontract-cli draws a table for a terminal: kept whole, under
    // the finding, with the terminal's colours taken out.
    found.push({
      message: "datacontract lint failed",
      detail: r.output.replace(/\x1b\[[0-9;]*m/g, "").trimEnd(),
      file: files[i],
      rule: "datacontract-lint",
    });
  });
  if (found.length === before) console.log(`${files.length} data contract(s) pass datacontract lint`);

  const naming = await spectral(files, DC_RULESET_NAME, DC_RULESET_DEFAULT);
  if (naming.broken !== null) return couldNotRun(DATACONTRACTS, naming.broken);
  found.push(...naming.found);
  if (found.length) return refuse(DATACONTRACTS, found, { specsDir });
  return pass(
    DATACONTRACTS,
    `${files.length} data contract(s) satisfy ${path.basename(ODCS_SCHEMA)}, pass datacontract lint and have nothing at 'warn' or above against ${naming.against}`,
  );
}

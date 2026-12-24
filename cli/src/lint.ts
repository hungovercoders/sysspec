/** Static linters over the specs's specs, features and data contracts. */

import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv from "ajv/dist/2019.js";
import { parse } from "yaml";
import { clientDirs } from "./clients.js";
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
 * The files go to several Spectral processes at once, a share each, and
 * only what fails is shown: a run that passes says so in a line, and one
 * that fails shows every file's results, not the first's. */
async function spectral(files: string[], suiteRuleset: string, fallback: string, what: string): Promise<number> {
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
    const results = await inParallel(chunks, shares, (chunk) =>
      runKept(["npx", "-y", SPECTRAL_CLI, "lint", ...chunk, "--fail-severity=warn", "--display-only-failures", "--ruleset", ruleset]),
    );
    const failed = results.filter((r) => r.status !== 0);
    for (const r of failed) console.error(r.output.trimEnd());
    if (failed.length) return Math.max(...failed.map((r) => r.status));
    console.log(`${files.length} ${what}: nothing at 'warn' or above against ${isFile(suiteRuleset) ? suiteRuleset : "the default ruleset"}`);
    return 0;
  } finally {
    if (written !== null) rmSync(written, { force: true });
  }
}

export async function specs(only: string | readonly string[] | null, specsDir: string): Promise<number> {
  const files: string[] = [];
  for (const d of serviceDirs(specsDir, only)) {
    for (const kind of ["asyncapi", "openapi"]) {
      files.push(...artifactFiles(d, kind));
    }
  }
  // A service may have no API contract at all: a data contract and its
  // features. Nothing to lint is a pass here as it is for the other lints.
  if (files.length === 0) {
    console.log(`no API contracts for '${scopeLabel(asScope(only))}'`);
    return 0;
  }
  return spectral(files, RULESET_NAME, HOUSE_RULESETS["sysspec:house"], "API contract(s)");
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
  if (dirs.length === 0) {
    console.log(`no feature directories for '${scopeLabel(scope)}'`);
    return 0;
  }
  // gherkin-lint holds a feature's name unique across everything it is
  // given: across the whole suite on a full run, within one service on a
  // scoped one. A name belongs to the team that owns the service, so the
  // rule is held here, per service and per client, and the two runs agree.
  const rc = perServiceNames();
  try {
    const status = run(["npx", "-y", GHERKIN_LINT, ...(rc.config ? ["-c", rc.config] : []), ...dirs], { inherit: true }).status;
    const dupes = rc.held ? dupeFeatureNames(dirs) : [];
    for (const line of dupes) console.error(line);
    if (status !== 0 || dupes.length) return status !== 0 ? status : 1;
    // A lint that passes says so, like the others: silence reads as "did not run".
    const files = dirs.flatMap((d) => readdirSync(d, { recursive: true }).filter((f) => String(f).endsWith(".feature")));
    console.log(`${files.length} feature file(s): nothing against ${isFile(GHERKIN_RC) ? GHERKIN_RC : "gherkin-lint's defaults"}`);
    return 0;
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

export function validateOdcs(files: string[]): number {
  const schema = JSON.parse(readFileSync(ODCS_SCHEMA, "utf-8"));
  // strict:false - the published schema uses keywords and formats ajv does
  // not know; unknown formats are not what this gate is for.
  const ajv = new (Ajv as unknown as { default: any }).default({
    strict: false,
    allErrors: true,
    logger: false,
  });
  const validate = ajv.compile(schema);
  let failed = 0;
  for (const dc of files) {
    let doc: unknown;
    try {
      doc = loadYaml(dc);
    } catch (err) {
      // Not YAML: named, and the next contract is still held.
      if (!(err instanceof Exit)) throw err;
      failed = 1;
      console.error(err.message);
      continue;
    }
    const problems = odcsSchemaProblems(doc, validate);
    if (problems.length === 0) continue;
    failed = 1;
    console.error(`${dc}: does not satisfy ${path.basename(ODCS_SCHEMA)}`);
    for (const p of problems) console.error(`  ${p}`);
  }
  return failed;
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
  if (files.length === 0) {
    console.log(`no data contracts for '${scopeLabel(asScope(only))}'`);
    return 0;
  }

  // Three checks, each over every file: one run shows every contract
  // that fails each, not the first.
  const schemaRc = validateOdcs(files);
  if (!schemaRc) console.log(`${files.length} data contract(s) satisfy ${path.basename(ODCS_SCHEMA)}`);

  const linted = await datacontractLint(files);
  let cliRc = 0;
  linted.forEach((r, i) => {
    if (r.status === 0) return;
    cliRc = cliRc || r.status;
    console.error(`${files[i]}: datacontract lint failed`);
    console.error(r.output.trimEnd());
  });
  if (!cliRc) console.log(`${files.length} data contract(s) pass datacontract lint`);

  const namingRc = await spectral(files, DC_RULESET_NAME, DC_RULESET_DEFAULT, "data contract(s)");
  return schemaRc || cliRc || namingRc;
}

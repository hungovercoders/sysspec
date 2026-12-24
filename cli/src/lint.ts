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
import { artifactFiles, Exit, isFile, loadYaml, run } from "./util.js";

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

/** Lint with the suite's ruleset where it has one, else the default. */
function spectral(files: string[], suiteRuleset: string, fallback: string): number {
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
    return run(
      ["npx", "-y", SPECTRAL_CLI, "lint", ...files, "--fail-severity=warn", "--ruleset", ruleset],
      { inherit: true },
    ).status;
  } finally {
    if (written !== null) rmSync(written, { force: true });
  }
}

export function specs(only: string | readonly string[] | null, specsDir: string): number {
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
  return spectral(files, RULESET_NAME, HOUSE_RULESETS["sysspec:house"]);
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
    return status !== 0 ? status : dupes.length ? 1 : 0;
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
    const problems = odcsSchemaProblems(loadYaml(dc), validate);
    if (problems.length === 0) continue;
    failed = 1;
    console.error(`${dc}: does not satisfy ${path.basename(ODCS_SCHEMA)}`);
    for (const p of problems) console.error(`  ${p}`);
  }
  return failed;
}

export function datacontracts(only: string | readonly string[] | null, specsDir: string): number {
  const files: string[] = [];
  for (const d of serviceDirs(specsDir, only)) {
    files.push(...artifactFiles(d, "data-contract"));
  }
  if (files.length === 0) {
    console.log(`no data contracts for '${scopeLabel(asScope(only))}'`);
    return 0;
  }

  console.log(`validating against ${path.basename(ODCS_SCHEMA)}`);
  const schemaRc = validateOdcs(files);
  if (schemaRc) return schemaRc;

  for (const dc of files) {
    console.log(`linting ${dc}`);
    const rc = run(["uvx", "--from", DATACONTRACT_CLI, "datacontract", "lint", dc], {
      inherit: true,
    }).status;
    if (rc) return rc;
  }

  console.log(
    `checking data contract naming against ${isFile(DC_RULESET_NAME) ? DC_RULESET_NAME : "the default ruleset"}`,
  );
  return spectral(files, DC_RULESET_NAME, DC_RULESET_DEFAULT);
}

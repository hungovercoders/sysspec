/** Static linters over the specs's specs, features and data contracts. */

import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv from "ajv/dist/2019.js";
import { parse } from "yaml";
import { clientDirs } from "./clients.js";
import { serviceDirs } from "./mocks.js";
import { DATACONTRACT_CLI, GHERKIN_LINT, SPECTRAL_CLI } from "./pins.js";
import { artifactFiles, Exit, isFile, run } from "./util.js";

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

export function specs(only: string | null, specsDir: string): number {
  const files: string[] = [];
  for (const d of serviceDirs(specsDir, only)) {
    for (const kind of ["asyncapi", "openapi"]) {
      files.push(...artifactFiles(d, kind));
    }
  }
  if (files.length === 0) {
    console.error(`no specs found for '${only || "*"}'`);
    return 1;
  }
  return spectral(files, RULESET_NAME, HOUSE_RULESETS["sysspec:house"]);
}

export function features(only: string | null, specsDir: string): number {
  // A client's journeys are feature files too; a scoped run is one service's.
  const dirs = [...serviceDirs(specsDir, only), ...(only ? [] : clientDirs(specsDir))]
    .map((d) => path.join(d, "features"))
    .filter((d) => {
      try {
        return statSync(d).isDirectory();
      } catch {
        return false;
      }
    });
  if (dirs.length === 0) {
    console.log(`no feature directories for '${only || "*"}'`);
    return 0;
  }
  return run(["npx", "-y", GHERKIN_LINT, ...dirs], { inherit: true }).status;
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
    const problems = odcsSchemaProblems(parse(readFileSync(dc, "utf-8")), validate);
    if (problems.length === 0) continue;
    failed = 1;
    console.error(`${dc}: does not satisfy ${path.basename(ODCS_SCHEMA)}`);
    for (const p of problems) console.error(`  ${p}`);
  }
  return failed;
}

export function datacontracts(only: string | null, specsDir: string): number {
  const files: string[] = [];
  for (const d of serviceDirs(specsDir, only)) {
    files.push(...artifactFiles(d, "data-contract"));
  }
  if (files.length === 0) {
    console.log(`no data contracts for '${only || "*"}'`);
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

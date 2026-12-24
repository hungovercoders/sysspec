/** `sysspec import`: bring a contract that already exists under the gates.
 *
 * Everything else in sysspec starts a contract from nothing. A contract
 * with consumers has paths that cannot move and operation ids that
 * cannot be renamed, a version that is not 1.0.0, and no scenarios. This
 * places the file as it is, writes the manifest at the version the
 * contract states, writes a feature file with a stub for each operation
 * for a person to fill, and records what the contract owes in
 * specs/baseline.yaml, so that the gates hold every change to it from
 * the first day without failing on what it already was.
 *
 * Nothing is made up: the contract is not rewritten, and no scenario is
 * written for it. */

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isMap, isSeq, parseDocument, stringify } from "yaml";
import { type AddOptions, runAdd } from "./add.js";
import { ALL, classify, counted, EVENT_WITHOUT_EXAMPLE, LINT_RULE, FOR_THE_LIFE_OF_THE_MAJOR, keyOf, KINDS, loadBaseline, type Owed, writeBaseline, baselinePath } from "./baseline.js";
import { specFindings } from "./lint.js";
import { dialectProblems } from "./manifest-lint.js";
import {
  CONTRACT_PREFIX,
  CONTRACTS_SUBDIR,
  Exit,
  FEATURES_SUBDIR,
  isFile,
  loadYaml,
  operationTags,
  parseSemver,
  Usage,
} from "./util.js";

type Dict = Record<string, any>;

export const IMPORT_KINDS = ["openapi", "asyncapi"] as const;

export interface ImportOptions {
  specsDir: string;
  mocksDir: string;
  service: string | null;
  /** For a service the suite does not have yet. */
  owner: string | null;
  domain: string | null;
  summary: string | null;
  title: string | null;
}

const USAGE = "sysspec import";

/** "2", "2.4", "v2" and "2.4.1" as a semantic version; null for
 * anything else ("2024-01-01", "latest"). */
function versionOf(stated: unknown): string | null {
  const text = String(stated ?? "").trim().replace(/^v/i, "");
  if (parseSemver(text)) return text;
  const m = /^(0|[1-9]\d*)(?:\.(0|[1-9]\d*))?$/.exec(text);
  return m ? `${m[1]}.${m[2] ?? "0"}.0` : null;
}

const firstSentence = (text: unknown) =>
  typeof text === "string" && text.trim() ? text.trim().split(/(?<=[.!?])\s|\n/)[0].trim() : null;

/** The event examples a suite has for this contract: the keys of the
 * file in mocks/ whose metadata names its title and version. */
function eventExamplesOf(mocksDir: string, service: string, doc: Dict): Dict {
  let files: string[] = [];
  try {
    files = readdirSync(mocksDir).filter((f) => f.startsWith(`${service}.`) && f.endsWith(".examples.yaml"));
  } catch {
    return {};
  }
  for (const f of files) {
    try {
      const examples = (loadYaml(path.join(mocksDir, f)) ?? {}) as Dict;
      if (String(examples.metadata?.name) === String(doc.info?.title) && String(examples.metadata?.version) === String(doc.info?.version)) {
        return examples.operations ?? {};
      }
    } catch {
      // Not YAML: the lint of the mocks says so.
    }
  }
  return {};
}

/** Every operation of a contract, as a person would look it up. */
function operationsOf(kind: string, doc: Dict): { id: string | null; where: string; summary: string | null }[] {
  const out: { id: string | null; where: string; summary: string | null }[] = [];
  if (kind === "openapi") {
    for (const [route, item] of Object.entries<Dict>(doc.paths ?? {})) {
      for (const method of ["get", "put", "post", "delete", "patch", "head", "options"]) {
        const op = item?.[method];
        if (!op) continue;
        out.push({
          id: typeof op.operationId === "string" && op.operationId ? op.operationId : null,
          where: `${method.toUpperCase()} ${route}`,
          summary: firstSentence(op.summary) ?? firstSentence(op.description),
        });
      }
    }
  } else {
    for (const [id, op] of Object.entries<Dict>(doc.operations ?? {})) {
      const channel = String(op?.channel?.$ref ?? "").split("/").pop() ?? "";
      const address = (doc.channels ?? {})[channel]?.address ?? channel;
      out.push({ id, where: `${op?.action ?? "?"} ${address}`, summary: firstSentence(op?.summary) ?? firstSentence(op?.description) });
    }
  }
  return out;
}

function featureText(title: string, contract: string, ops: ReturnType<typeof operationsOf>): string {
  const lines = [
    `Feature: ${title}`,
    `  What ${contract} does, said as behaviour. It was brought in as it`,
    "  stood, and nobody has yet written what its operations do.",
    "",
    "  # A scenario is owed for each operation below, and specs/baseline.yaml",
    "  # records that. To pay one: uncomment its stub, say what the operation",
    "  # does in the service's own words, then run 'sysspec baseline prune'",
    "  # and 'sysspec bump'. The tag is what ties the scenario to the operation.",
  ];
  for (const op of ops) {
    lines.push("  #");
    if (op.id === null) {
      lines.push(`  # ${op.where} has no operationId, so nothing can be tagged with it yet:`);
      lines.push("  # give it one in the contract first.");
      continue;
    }
    lines.push(`  # @operation:${op.id}`);
    lines.push(`  # Scenario: ${op.where}${op.summary ? ` - ${op.summary.replace(/\.$/, "")}` : ""}`);
    lines.push("  #   Given ...");
    lines.push("  #   When ...");
    lines.push("  #   Then ...");
  }
  return lines.join("\n") + "\n";
}

export async function runImport(kind: string | undefined, file: string | undefined, opts: ImportOptions): Promise<number> {
  if (!kind || !(IMPORT_KINDS as readonly string[]).includes(kind)) {
    throw new Usage(`${USAGE}: what to import is ${IMPORT_KINDS.join(" or ")}${kind ? `, got '${kind}'` : ""} - ${USAGE} openapi <file> --service <name>`);
  }
  if (!file) throw new Usage(`${USAGE} ${kind}: the contract's file is required - ${USAGE} ${kind} <file> --service <name>`);
  if (!isFile(file)) throw new Usage(`${USAGE} ${kind}: ${file} is not a file`);
  const service = opts.service;
  if (!service) throw new Usage(`${USAGE} ${kind}: --service <name> is required - the service this is a contract of`);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(service)) throw new Usage(`${USAGE} ${kind}: --service is lower-kebab-case (orders, gift-cards), got '${service}'`);
  if (!isFile(path.join(opts.specsDir, "system.yaml"))) {
    throw new Usage(`${USAGE} ${kind}: ${opts.specsDir} is not a suite - sysspec init <dir> --org <reverse-dns> makes one (in a repository that has files already, with --keep-existing)`);
  }

  let doc: Dict;
  try {
    doc = (loadYaml(file) ?? {}) as Dict;
  } catch (err) {
    throw new Usage(`${USAGE} ${kind}: ${(err as Error).message}`);
  }
  const format = String(doc[kind] ?? "");
  if (kind === "openapi" && !format.startsWith("3.")) {
    throw new Usage(
      `${USAGE} openapi: ${file} is ${doc.swagger ? `Swagger ${doc.swagger}` : "not an OpenAPI 3 document"} - ` +
        "the gates read OpenAPI 3.0 and 3.1. Convert it first; nothing was written",
    );
  }
  if (kind === "asyncapi" && !format.startsWith("3.")) {
    throw new Usage(
      `${USAGE} asyncapi: ${file} is ${format ? `AsyncAPI ${format}` : "not an AsyncAPI document"} - ` +
        "the gates read AsyncAPI 3. Convert it first (asyncapi convert); nothing was written",
    );
  }
  const stated = doc.info?.version;
  const version = versionOf(stated);
  if (version === null) {
    throw new Usage(
      `${USAGE} ${kind}: ${file} states its version as '${stated ?? ""}', which is not a semantic version. ` +
        "The manifest and the contract state the same one: set info.version in the file (2.4.1), then import it; nothing was written",
    );
  }
  if (String(stated).trim() !== version) {
    throw new Usage(
      `${USAGE} ${kind}: ${file} states its version as '${stated}'. Write it out in the file as ${version} ` +
        "(the manifest and the contract state the same one), then import it; nothing was written",
    );
  }
  const major = parseSemver(version)!.core[0];
  const rel = `${CONTRACTS_SUBDIR}/${CONTRACT_PREFIX[kind]}.v${major}.yaml`;
  const serviceDir = path.join(opts.specsDir, service);
  const target = path.join(serviceDir, rel);
  if (existsSync(target)) {
    throw new Usage(`${USAGE} ${kind}: ${target} is already there - ${service} has a v${major} ${kind} contract. Nothing was written`);
  }

  const manifestPath = path.join(serviceDir, "service.yaml");
  const isNew = !existsSync(manifestPath);
  const summary = opts.summary ?? firstSentence(doc.info?.description);
  if (isNew && !summary) {
    throw new Usage(
      `${USAGE} ${kind}: --summary "<what ${service} is for>" is required - ${service} is new to the suite, and the contract has no info.description to take it from`,
    );
  }

  // What the suite's lint rules say of it, before anything is written:
  // the rules it does not meet are recorded with it, or not at all.
  const linted = await specFindings([file]);
  if (linted === null) {
    throw new Usage(
      `${USAGE} ${kind}: the suite's lint rules could not be run on ${file} (sysspec lint specs says why), ` +
        "so what it owes them cannot be recorded; nothing was written",
    );
  }
  const rules = [...new Set(linted.map((f) => (typeof f === "string" ? "" : f.rule)).filter((r): r is string => Boolean(r)))].sort();

  const title = String(doc.info?.title ?? "").trim() || service;
  const written: string[] = [];
  if (isNew) {
    const add: AddOptions = {
      specsDir: opts.specsDir,
      mocksDir: opts.mocksDir,
      title: opts.title ?? title.replace(/\s+API$/i, ""),
      summary,
      owner: opts.owner,
      domain: opts.domain,
      contact: null,
      github: null,
      http: false,
      events: false,
      data: false,
      thing: null,
      published: true,
      org: null,
      type: null,
      external: false,
      calls: null,
      consumes: null,
      reads: null,
      concept: null,
      definition: null,
    };
    const log = console.log;
    console.log = () => {};
    try {
      runAdd("service", service, add);
    } finally {
      console.log = log;
    }
  }

  // The contract, as it is: YAML is copied byte for byte.
  mkdirSync(path.dirname(target), { recursive: true });
  if (/\.json$/i.test(file)) writeFileSync(target, stringify(doc, { lineWidth: 0 }));
  else copyFileSync(file, target);
  written.push(target);

  // A feature file with a stub for each operation, unless one of the
  // service's own already tags it.
  const featuresDir = path.join(serviceDir, FEATURES_SUBDIR);
  const tagged = new Set<string>();
  if (existsSync(featuresDir)) {
    for (const f of readdirSync(featuresDir).filter((f) => f.endsWith(".feature"))) {
      for (const id of operationTags(readFileSync(path.join(featuresDir, f), "utf-8"))) tagged.add(id);
    }
  }
  const ops = operationsOf(kind, doc);
  const untold = ops.filter((op) => op.id === null || !tagged.has(op.id));
  let featureRel: string | null = null;
  if (untold.length) {
    featureRel = `${FEATURES_SUBDIR}/${service}.feature`;
    if (existsSync(path.join(serviceDir, featureRel))) featureRel = `${FEATURES_SUBDIR}/${service}.${CONTRACT_PREFIX[kind]}.v${major}.feature`;
    mkdirSync(featuresDir, { recursive: true });
    writeFileSync(path.join(serviceDir, featureRel), featureText(`${title} (${CONTRACT_PREFIX[kind]} v${major})`, rel, untold));
    written.push(path.join(serviceDir, featureRel));
  }

  // The manifest: the service at the contract's version when it is new,
  // and the artifacts added.
  const manifest = parseDocument(readFileSync(manifestPath, "utf-8"));
  if (isNew) manifest.set("version", version);
  let artifacts = manifest.get("artifacts");
  if (!isSeq(artifacts)) {
    manifest.set("artifacts", manifest.createNode([]));
    artifacts = manifest.get("artifacts");
  }
  const entry = (k: string, p: string, v: string, summary: string) => manifest.createNode({ kind: k, path: p, version: v, gated: true, summary });
  (artifacts as any).add(entry(kind, rel, version, firstSentence(doc.info?.description) ?? title));
  if (featureRel) (artifacts as any).add(entry("feature", featureRel, "1.0.0", `What ${rel} does, as behaviour.`));
  if (kind === "asyncapi") {
    // The channels it sends on are what the service produces.
    const sends = [
      ...new Set(
        ops
          .filter((op) => op.where.startsWith("send "))
          .map((op) => op.where.slice(5))
          .filter(Boolean),
      ),
    ];
    const produces = manifest.get("produces");
    const have = new Set(isSeq(produces) ? produces.items.map((i: any) => String(i?.value ?? i)) : []);
    const missing = sends.filter((address) => !have.has(address));
    if (missing.length) {
      if (isSeq(produces)) for (const address of missing) produces.add(manifest.createNode(address));
      else manifest.set("produces", manifest.createNode(missing));
    }
  }
  if (!isMap(manifest.contents)) throw new Exit(`${manifestPath} is not a manifest`);
  writeFileSync(manifestPath, manifest.toString({ lineWidth: 0 }));
  written.push(manifestPath);

  // What it owes, from what the lint says of it as it stands.
  const found = dialectProblems(kind, rel, version, doc);
  const owed: Owed[] = [];
  const named: Owed[] = [];
  for (const problem of found.problems) {
    const what = classify(`${service}: ${problem}`, opts.specsDir);
    if (!what) continue;
    named.push(what);
    // Paths and operation ids are declared for the contract, not listed.
    const entry = FOR_THE_LIFE_OF_THE_MAJOR.has(what.kind) ? { ...what, subject: ALL } : what;
    if (!owed.some((o) => keyOf(o) === keyOf(entry))) owed.push(entry);
  }
  for (const id of found.operations) {
    if (!tagged.has(id)) owed.push({ service, file: rel, kind: "operation-without-scenario", subject: id });
  }
  // The mock check asks for an example of every event sent.
  if (kind === "asyncapi") {
    const examples = eventExamplesOf(opts.mocksDir, service, doc);
    for (const op of ops.filter((o) => o.where.startsWith("send ") && o.id !== null)) {
      if (!(`SEND ${op.id}` in examples)) owed.push({ service, file: rel, kind: EVENT_WITHOUT_EXAMPLE, subject: op.id! });
    }
  }
  for (const rule of rules) owed.push({ service, file: rel, kind: LINT_RULE, subject: rule });
  const baseline = loadBaseline(opts.specsDir);
  const all = new Map([...baseline.owed, ...owed].map((o) => [keyOf(o), o]));
  writeBaseline(opts.specsDir, [...all.values()]);
  if (owed.length) written.push(baselinePath(opts.specsDir));
  // What the lint says that a baseline does not hold is the importer's
  // to see now, not on the first run of the gates.
  const unrecorded = found.problems.filter((problem) => classify(`${service}: ${problem}`, opts.specsDir) === null);

  console.log(`imported ${file} as ${target}: ${title} ${version}${isNew ? `, the first contract of a new service, ${service}` : ""}`);
  for (const p of written) console.log(`  ${p}`);
  const by = (k: string) => (FOR_THE_LIFE_OF_THE_MAJOR.has(k) ? named : owed).filter((o) => o.kind === k);
  const paying = Object.keys(KINDS).filter((k) => !FOR_THE_LIFE_OF_THE_MAJOR.has(k) && k !== LINT_RULE && by(k).length);
  const standing = Object.keys(KINDS).filter((k) => FOR_THE_LIFE_OF_THE_MAJOR.has(k) && by(k).length);
  if (paying.length) {
    console.log(`\nOwed, and recorded in ${baselinePath(opts.specsDir)} (not failures; the list only shrinks):`);
    for (const k of paying) console.log(`  ${counted(k, by(k).length)}: ${by(k).map((o) => o.subject).join(", ")}`);
  }
  if (standing.length) {
    console.log(`\nLeft as published for as long as v${major} is live, and asked of v${major + 1} (renaming either would break whoever calls it):`);
    for (const k of standing) console.log(`  ${counted(k, by(k).length)}: ${by(k).map((o) => o.subject).join(", ")}`);
  }
  if (rules.length) {
    const count = (rule: string) => linted.filter((f) => typeof f !== "string" && f.rule === rule).length;
    console.log(`\nLint rules it does not meet, recorded with it and not held on it until they are taken out (${linted.length} finding(s)):`);
    for (const rule of rules) console.log(`  ${rule} (${count(rule)})`);
    console.log("  A rule about names (snake_case) stays for the life of the major, like its paths; the rest can be paid.");
  }
  if (!owed.length) console.log("\nIt owes nothing: every path and operation id is as the dialect asks, every operation has a scenario, and the lint rules are met.");
  console.log("\nNot recorded, and held from now on:");
  for (const problem of unrecorded) console.log(`  ${problem}`);
  console.log("  every change to it: sysspec check holds its version, its compatibility and that what is added is said in a scenario");
  console.log("  every lint rule it meets today");
  if (kind === "openapi") console.log(`  an example of each response, in ${path.join(opts.mocksDir, `${service}.rest.examples.yaml`)}, is what a consumer builds against; none is written, and none is made up`);
  else console.log(`  the examples of its events, in ${path.join(opts.mocksDir, `${service}.events.examples.yaml`)}, once they are written: none is made up`);
  console.log(`\nNext: sysspec lint manifest --service ${service}, then sysspec baseline for what is owed.`);
  return 0;
}

/** Cross-check every service manifest against its contracts and the specs graph.
 *
 * Per service:
 *   0. `name` must equal the service directory name (docs and mocks join
 *      paths from either), and `summary` must be a non-empty string.
 *   1. `produces` must exactly match the channel addresses its AsyncAPI files
 *      publish with a `send` operation; documented `receive` channels must be
 *      listed in `consumes`.
 *   2. Every `consumes` entry must be produced by some service in the specs,
 *      and no channel may be produced by more than one service.
 *   3. Every declared artifact path must exist on disk, and every file of a
 *      gated kind on disk must be declared in the manifest.
 *   4. For asyncapi/openapi artifacts, the spec's `info.version` must equal the
 *      manifest version (mock URLs and rendered docs surface `info.version`).
 *   5. Feature files may only reference messages the service owns or consumes
 *      (quoted PascalCase tokens) and channels it produces or consumes (quoted
 *      dotted addresses) - scenarios about phantom events are rot.
 *   6. For data contracts, the ODCS `version` must equal the manifest version,
 *      and every declared relationship (ODCS 3.2 foreign keys) must resolve -
 *      inside the document, or in the contract file it names.
 *   7. The message a `receive` operation carries is a copy of the producer's:
 *      every message the producer may send must be one the copy accepts, and
 *      every field the copy reads must be one the producer declares
 *      (consumer-drift.ts).
 *
 * External systems: a `<specs>/<name>/external.yaml` declares something
 * the suite depends on and does not specify; a service may consume a
 * channel it sends and call an operation it offers (externals.ts).
 *
 * Clients: a `<specs>/<name>/client.yaml` declares something that only
 * uses the system; every operation, channel and data contract it names is
 * one a service declares (clients.ts).
 *
 * Suite-wide: the optional `<specs>/domains.yaml` - when it exists, every
 * service's `domain` is a domain declared there, owned by a team
 * (domains.ts); a domain's optional `<specs>/concepts/<domain>.yaml` points
 * at contracts that hold what it says (concepts.ts). The optional `<specs>/teams.yaml` - when it exists, every
 * team in it says how it is reached and every service's `owner` is one of
 * them (teams.ts). And the optional `<specs>/system.yaml` - the annotation every
 * generated catalog page carries - must be complete when it exists.
 */

import { type Applied, applyBaseline, baselinePath, loadBaseline } from "./baseline.js";
import { asScope, inScope, scopeLabel } from "./scope.js";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { driftProblems } from "./consumer-drift.js";
import { couldNotRun, pass, refuse } from "./findings.js";

const GATE = "lint manifest";
import { SLOS_SUBDIR, sloProblems } from "./slo.js";
import { CLIENT_FILE, callList, callProblems, clientDirs, clientServices, lintClient } from "./clients.js";
import { conceptFiles, readConcepts } from "./concepts.js";
import {
  EXTERNAL_FILE,
  ExternalEntry,
  externalCallList,
  externalCallProblems,
  externalChannels,
  externalDirs,
  lintExternal,
  loadExternals,
} from "./externals.js";
import { DOMAINS_FILE, Domains, domainProblems, exceptionProblems, ownershipProblems, readDomains } from "./domains.js";
import { unknownKeysIn } from "./manifest-schema.js";
import { TEAMS_FILE, ownerProblems, readTeams } from "./teams.js";
export { serviceDirs } from "./util.js";
import {
  artifactFiles,
  CONTRACT_PREFIX,
  contractName,
  CONTRACTS_SUBDIR,
  Exit,
  FEATURES_SUBDIR,
  isDir,
  isFile,
  loadYaml,
  majorOf,
  operationTags,
  parseSemver,
  pyRepr,
  pySorted,
  SERVICE_STATUSES,
  serviceDirs,
} from "./util.js";

const SPEC_SUFFIXES = new Set([".yaml", ".yml", ".feature"]);

// A quoted message name, lower_snake_case ending _v<major>:
// "order_placed_v2". Quoted dotted address ending .v<major>.
const MESSAGE_RE = /"([a-z][a-z0-9]*(?:_[a-z0-9]+)*_v\d+)"/g;
const CHANNEL_RE = /"([a-z0-9]+(?:\.[a-z0-9-]+)*\.v\d+)"/g;
const HTTP_METHODS = ["get", "put", "post", "delete", "patch", "head", "options"];

function readYaml(file: string): Record<string, any> {
  return (loadYaml(file) ?? {}) as Record<string, any>;
}

/** A manifest's produces/consumes as a list of strings: anything that is
 * not a list reads as empty here and is reported by lintService. */
function channelList(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

function findAll(re: RegExp, text: string): Set<string> {
  return new Set([...text.matchAll(re)].map((m) => m[1]));
}

/** [channel address -> message names on it, service name -> own message names] */
function messageIndex(
  dirs: string[],
): [Map<string, Set<string>>, Map<string, Set<string>>] {
  const byAddress = new Map<string, Set<string>>();
  const own = new Map<string, Set<string>>();
  for (const d of dirs) {
    const names = new Set<string>();
    for (const spec of artifactFiles(d, "asyncapi")) {
      let doc: Record<string, any>;
      try {
        doc = readYaml(spec);
      } catch {
        continue; // not YAML: its own service's lint names it
      }
      for (const name of Object.keys(doc.components?.messages ?? {})) names.add(name);
      for (const channel of Object.values(doc.channels ?? {}) as any[]) {
        const address = channel?.address;
        if (address) {
          const set = byAddress.get(address) ?? new Set<string>();
          for (const msg of Object.keys(channel?.messages ?? {})) set.add(msg);
          byAddress.set(address, set);
        }
      }
    }
    own.set(path.basename(d), names);
  }
  return [byAddress, own];
}

/** [sent, received] channel addresses of an AsyncAPI 3 document. */
export function channelOps(doc: Record<string, any>): [Set<string>, Set<string>] {
  const channels = doc.channels ?? {};
  const sent = new Set<string>();
  const received = new Set<string>();
  for (const op of Object.values(doc.operations ?? {}) as any[]) {
    const ref: string = op?.channel?.$ref ?? "";
    const key = ref.split("/").pop() ?? "";
    const address = channels[key]?.address;
    if (!address) continue;
    if (op?.action === "send") sent.add(address);
    else if (op?.action === "receive") received.add(address);
  }
  return [sent, received];
}

const MCP_URL_RE = /^https?:\/\/[^\s]+$/;

/** Resolve one ODCS relationship reference inside a contract document.
 *
 * Shorthand (`object.column`) resolves by `name`; the fully qualified
 * form (`schema/<id>/properties/<id>`) resolves by `id`, which is what
 * makes it survive a rename. Returns null when it resolves, or the
 * reason it does not.
 */
export function resolveOdcsTarget(doc: Record<string, any>, ref: string): string | null {
  const parts = ref.split("/").filter(Boolean);
  const qualified = parts.length > 1;
  const objects: any[] = doc.schema ?? [];
  const objectKey = qualified ? parts[1] : ref.split(".")[0];
  const obj = objects.find((o) => String(qualified ? o?.id ?? "" : o?.name ?? "") === objectKey);
  if (!obj) {
    return qualified && objects.some((o) => String(o?.name ?? "") === objectKey)
      ? `object '${objectKey}' is referenced by id but declares only a name - add 'id: ${objectKey}'`
      : `object '${objectKey}' does not exist`;
  }
  const at = qualified ? parts.indexOf("properties") : -1;
  const propertyKey = qualified
    ? at === -1
      ? null
      : parts[at + 1]
    : (ref.split(".")[1] ?? null);
  if (!propertyKey) return null;
  const properties: any[] = obj.properties ?? [];
  const found = properties.some(
    (p) => String(qualified ? p?.id ?? "" : p?.name ?? "") === propertyKey,
  );
  if (found) return null;
  return qualified && properties.some((p) => String(p?.name ?? "") === propertyKey)
    ? `property '${objectKey}.${propertyKey}' is referenced by id but declares only a name - add 'id: ${propertyKey}'`
    : `property '${objectKey}.${propertyKey}' does not exist`;
}

/** Every unresolvable relationship in one data contract.
 *
 * A declared foreign key is a promise about two columns; if either end
 * does not exist, the promise is decoration. Remote (http) targets are
 * skipped - a gate that needs the network to agree with itself is not a
 * gate - everything else must resolve on disk.
 */
export function relationshipProblems(doc: Record<string, any>, file: string): string[] {
  const problems: string[] = [];
  const cache = new Map<string, Record<string, any> | null>();
  const load = (target: string): Record<string, any> | null => {
    if (!cache.has(target)) {
      cache.set(target, isFile(target) ? readYaml(target) : null);
    }
    return cache.get(target) ?? null;
  };

  const check = (rel: Record<string, any>, ends: [string, unknown][]) => {
    for (const [side, value] of ends) {
      for (const ref of ([] as unknown[]).concat(value ?? [])) {
        const text = String(ref ?? "").trim();
        if (!text) continue;
        if (/^https?:\/\//.test(text)) continue;
        const [maybeFile, pointer] = text.includes("#") ? text.split("#") : [null, text];
        let doc2 = doc;
        if (maybeFile) {
          const resolved = path.resolve(path.dirname(file), maybeFile);
          const loaded = load(resolved);
          if (!loaded) {
            problems.push(`relationship ${side} '${text}': no contract at ${maybeFile}`);
            continue;
          }
          doc2 = loaded;
        }
        const problem = resolveOdcsTarget(doc2, pointer);
        if (problem) problems.push(`relationship ${side} '${text}': ${problem}`);
      }
    }
    const from = rel.from;
    const to = rel.to;
    if (Array.isArray(from) !== Array.isArray(to) && from !== undefined) {
      problems.push(`relationship '${rel.id ?? to}': from and to must both be single or both be lists`);
    } else if (Array.isArray(from) && Array.isArray(to) && from.length !== to.length) {
      problems.push(`relationship '${rel.id ?? "composite"}': from and to list different numbers of columns`);
    }
  };

  for (const obj of doc.schema ?? []) {
    for (const rel of obj.relationships ?? []) {
      if (rel?.from === undefined) {
        problems.push(`relationship '${rel?.id ?? rel?.to}': a schema-level relationship needs 'from'`);
      }
      check(rel ?? {}, [
        ["from", rel?.from],
        ["to", rel?.to],
      ]);
    }
    for (const p of obj.properties ?? []) {
      for (const rel of p.relationships ?? []) {
        if (rel?.from !== undefined) {
          problems.push(
            `relationship '${rel?.id ?? rel?.to}': 'from' is implicit on a property-level relationship`,
          );
        }
        check(rel ?? {}, [["to", rel?.to]]);
      }
    }
  }
  return problems;
}

/** The optional suite-level system manifest.
 *
 * Absent is fine (the catalog falls back to generic wording), but a
 * half-filled one is not: a suite that claims a system must say which
 * one, so its catalog is unmistakably its own.
 * `mcp` is the one genuinely optional field: the hosted endpoint these
 * specs answer questions on, checked for shape when it is there.
 */
export function lintSystem(specsDir: string): string[] {
  const file = path.join(specsDir, "system.yaml");
  if (!isFile(file)) return [];
  const manifest = readYaml(file);
  const problems: string[] = [];
  const where = path.join(specsDir, "system.yaml");
  if (manifest.kind !== "System") {
    problems.push(`${where}: kind must be 'System', got ${pyRepr(manifest.kind ?? null)}`);
  }
  if (manifest.apiVersion !== "sysspec/v1") {
    problems.push(
      `${where}: apiVersion must be 'sysspec/v1', got ${pyRepr(manifest.apiVersion ?? null)}`,
    );
  }
  for (const field of ["name", "title"]) {
    const value = manifest[field];
    if (typeof value !== "string" || !value.trim()) {
      problems.push(`${where}: ${field} is required and must be a non-empty string`);
    }
  }
  if (typeof manifest.name === "string" && !/^[a-z0-9][a-z0-9-]*$/.test(manifest.name)) {
    problems.push(`${where}: name must be lower-kebab-case, got ${pyRepr(manifest.name)}`);
  }
  const org = manifest.org;
  // Who owns the system, in whatever form its event types use (the house
  // default is reverse-DNS, com.acme): a name, so no format is held here.
  if (org !== undefined && org !== null && !/^\S+$/.test(String(org))) {
    problems.push(`${where}: org must be a name without spaces (e.g. com.acme), got ${pyRepr(String(org))}`);
  }
  // Optional: where these specs answer questions over MCP. Absent means
  // the catalog shows the local stdio route only; present, it hands
  // readers a URL they can paste into a client.
  const mcp = manifest.mcp;
  if (mcp !== undefined && mcp !== null && !MCP_URL_RE.test(String(mcp).trim())) {
    problems.push(
      `${where}: mcp must be the http(s) URL of the MCP endpoint, got ${pyRepr(String(mcp))}`,
    );
  }
  return problems;
}

/** What the system manifest still says that nothing reads any more: said,
 * and not a failure, so a suite written before keeps passing.
 *
 * `domain` was one word for two things: the line of business the whole
 * system sits in, here, and the areas the system is divided into, in
 * domains.yaml. A fresh suite had `domain: Commerce` here and
 * `domain: commerce` on a service. The second is the one the model uses. */
export function systemNotes(specsDir: string): string[] {
  const file = path.join(specsDir, "system.yaml");
  if (!isFile(file)) return [];
  let manifest: Record<string, unknown>;
  try {
    manifest = readYaml(file);
  } catch {
    return [];
  }
  if (manifest.domain === undefined) return [];
  return [
    `note: ${file}: 'domain' is no longer read - the system's domains are the ones ${path.join(specsDir, DOMAINS_FILE)} ` +
      "declares, and the catalog lists those. Remove the line; nothing else changes.",
  ];
}

/** The CloudEvents type a message's payload fixes (`type: { const }`),
 * looked for in the payload, its allOf members and local $refs. */
function eventType(doc: Record<string, any>, schema: any, depth = 0): string | undefined {
  if (!schema || typeof schema !== "object" || depth > 6) return undefined;
  if (typeof schema.$ref === "string" && schema.$ref.startsWith("#/")) {
    const target = schema.$ref
      .slice(2)
      .split("/")
      .reduce((node: any, key: string) => node?.[key], doc);
    return eventType(doc, target, depth + 1);
  }
  const direct = schema.properties?.type?.const;
  if (typeof direct === "string") return direct;
  for (const member of Array.isArray(schema.allOf) ? schema.allOf : []) {
    const found = eventType(doc, member, depth + 1);
    if (found) return found;
  }
  return undefined;
}

/** What the dialect asks of one contract file beyond its own format: the
 * names that let two majors of it live side by side. Returns the problems
 * and the operation ids the file declares. */
export function dialectProblems(
  kind: string,
  rel: string,
  version: unknown,
  doc: Record<string, any>,
): { problems: string[]; operations: string[] } {
  const problems: string[] = [];
  const operations: string[] = [];
  const prefix = CONTRACT_PREFIX[kind];
  const named = contractName(kind, rel);
  if (!named) {
    problems.push(
      `${rel} is not a contract's path: a contract is ${CONTRACTS_SUBDIR}/${prefix}.v<major>.yaml ` +
        `(or ${prefix}.<name>.v<major>.yaml), the major of the version it declares`,
    );
  }
  const semver = parseSemver(String(version ?? ""));
  if (named && semver && semver.core[0] !== named.major) {
    problems.push(
      `${rel} declares version ${version}; a file holds one major, so it is ` +
        `${rel.replace(/\.v\d+\.yaml$/, `.v${semver.core[0]}.yaml`)}, or its version is ${named.major}.x.x`,
    );
  }
  const major = named?.major ?? (semver ? semver.core[0] : null);

  if (kind === "openapi") {
    const base = `/v${major}`;
    for (const [route, item] of Object.entries<Record<string, any>>(doc.paths ?? {})) {
      if (major !== null && route !== base && !route.startsWith(`${base}/`)) {
        problems.push(`${rel}: path ${route} does not start ${base}/ - each major is served under its own prefix`);
      }
      for (const method of HTTP_METHODS.filter((m) => item?.[m])) {
        const id = item[method].operationId;
        if (typeof id !== "string" || !id) {
          problems.push(`${rel}: ${method.toUpperCase()} ${route} has no operationId`);
          continue;
        }
        operations.push(id);
        if (major !== null && !id.endsWith(`_v${major}`)) {
          problems.push(
            `${rel}: operationId ${id} does not end _v${major} ` +
              `(${id.replace(/_v\d+$/, "")}_v${major}) - it names a handler and a tag beside other majors'`,
          );
        }
      }
    }
  }

  if (kind === "asyncapi") {
    const messages: Record<string, any> = doc.components?.messages ?? {};
    const majorOfMessage = (name: string): string | undefined => {
      const type = eventType(doc, messages[name]?.payload);
      return type === undefined ? undefined : /\.v(\d+)$/.exec(type)?.[1];
    };
    for (const name of Object.keys(messages)) {
      const m = majorOfMessage(name);
      if (m !== undefined && !name.endsWith(`_v${m}`)) {
        problems.push(
          `${rel}: message ${name} has a type ending .v${m}, so its name ends _v${m} ` +
            `(${name.replace(/_v\d+$/, "")}_v${m})`,
        );
      }
    }
    for (const [id, op] of Object.entries<Record<string, any>>(doc.operations ?? {})) {
      operations.push(id);
      const majors = new Set<string>();
      for (const ref of Array.isArray(op?.messages) ? op.messages : []) {
        const name = String(ref?.$ref ?? "").split("/").pop() ?? "";
        const m = majorOfMessage(name);
        if (m !== undefined) majors.add(m);
      }
      if (majors.size > 1) {
        problems.push(
          `${rel}: operation ${id} carries messages of more than one version ` +
            `(${[...majors].map((m) => `v${m}`).join(", ")}); give each version an operation of its own`,
        );
      }
      const [m] = majors;
      if (majors.size === 1 && !id.endsWith(`_v${m}`)) {
        problems.push(
          `${rel}: operation ${id} carries v${m} messages, so its name ends _v${m} ` +
            `(${id.replace(/_v\d+$/, "")}_v${m})`,
        );
      }
    }
  }

  if (kind === "data-contract" && major !== null && !String(doc.id ?? "").endsWith(`-v${major}`)) {
    problems.push(`${rel}: id ${pyRepr(String(doc.id ?? ""))} does not end -v${major}`);
  }
  return { problems, operations };
}

function lintService(
  serviceDir: string,
  producedBy: Map<string, Set<string>>,
  messagesByAddress: Map<string, Set<string>>,
  ownMessages: Map<string, Set<string>>,
  teams: Set<string> | null = null,
  domains: Domains | null = null,
  /** The external systems the suite declares. */
  externals: ExternalEntry[] = [],
): string[] {
  const problems: string[] = [];
  const manifest = readYaml(path.join(serviceDir, "service.yaml"));
  const sentFromOutside = externalChannels(externals);
  const name = manifest.name;
  const label = String(name ?? path.basename(serviceDir));
  problems.push(...ownerProblems(label, manifest.owner, teams));
  problems.push(...domainProblems(label, manifest.domain, domains?.names ?? null));
  if (domains) problems.push(...ownershipProblems(label, manifest.domain, manifest.owner, domains));
  const artifacts: any[] = manifest.artifacts ?? [];

  const dirName = path.basename(serviceDir);
  // The HTTP operations it uses of other services: a synchronous
  // dependency is one a contract change has to be able to find.
  const calls = callList(manifest.calls);
  const callsOut = externalCallList(manifest.calls);
  if (calls === null || callsOut === null) {
    problems.push(`${dirName}: calls must be a list of service and operation, or of external and operation`);
  } else {
    if (calls.length) {
      const specsDir = path.dirname(serviceDir);
      const siblings = new Set(serviceDirs(specsDir).map((d) => path.basename(d)));
      problems.push(...callProblems(dirName, calls, specsDir, siblings));
    }
    // And of systems outside the suite: what it uses is what was declared.
    problems.push(...externalCallProblems(dirName, callsOut, externals));
  }
  if (name !== dirName) {
    problems.push(
      `${dirName}: manifest name ${pyRepr(name ?? null)} must equal its directory name ` +
        `${pyRepr(dirName)}`,
    );
  }
  if (typeof manifest.summary !== "string" || !manifest.summary.trim()) {
    problems.push(`${name}: summary is required and must be a non-empty string`);
  }

  const version = manifest.version;
  if (!/^\d+\.\d+\.\d+$/.test(version ? String(version) : "")) {
    problems.push(`${name}: manifest needs a top-level semver version, got ${pyRepr(version ?? null)}`);
  }

  const status = manifest.status;
  if (status !== undefined && !SERVICE_STATUSES.includes(status)) {
    problems.push(`${name}: status must be one of ${SERVICE_STATUSES.join(", ")}, got ${pyRepr(String(status))}`);
  }
  const deprecation = manifest.deprecation;
  if (status === "deprecated" && (typeof deprecation !== "string" || !deprecation.trim())) {
    problems.push(`${name}: a deprecated service says what its consumers should do, in deprecation`);
  }
  if (status !== "deprecated" && deprecation !== undefined) {
    problems.push(`${name}: deprecation is set, but status is not deprecated`);
  }

  const declared = new Set(artifacts.map((a) => a.path));
  let sent = new Set<string>();
  let received = new Set<string>();

  // Operation ids across every contract of the service: each names one
  // handler and one tag, so each is declared once.
  const operationIds = new Map<string, { kind: string; path: string }>();

  // SLOs are held once every contract has been read: one may name an operation.
  const slos: { path: string; doc: unknown }[] = [];

  for (const a of artifacts) {
    const file = path.join(serviceDir, a.path);
    if (!isFile(file)) {
      problems.push(`${name}: declared artifact missing on disk: ${a.path}`);
      continue;
    }
    if (a.kind === "slo") {
      slos.push({ path: String(a.path), doc: readYaml(file) });
      continue;
    }
    if (a.kind === "feature" && !String(a.path).startsWith(`${FEATURES_SUBDIR}/`)) {
      problems.push(`${name}: ${a.path} is a feature, so it is kept under ${FEATURES_SUBDIR}/`);
    }
    if (a.kind in CONTRACT_PREFIX) {
      const found = dialectProblems(a.kind, a.path, a.version, readYaml(file));
      for (const problem of found.problems) problems.push(`${name}: ${problem}`);
      for (const id of found.operations) {
        const first = operationIds.get(id);
        if (first === undefined) {
          operationIds.set(id, a);
          // An event two AsyncAPI majors both carry is one operation, held in
          // both; any other repeat is two things under one name.
        } else if (!(a.kind === "asyncapi" && first.kind === "asyncapi" && first.path !== a.path)) {
          problems.push(`${name}: operation ${id} is declared more than once (${first.path}, ${a.path})`);
        }
      }
    }
    if (a.kind === "asyncapi" || a.kind === "openapi") {
      const doc = readYaml(file);
      const specVersion = doc.info?.version;
      if (String(specVersion) !== String(a.version)) {
        problems.push(
          `${name}: ${a.path} info.version ${specVersion} != manifest version ${a.version}`,
        );
      }
      if (a.kind === "asyncapi") {
        const [s, r] = channelOps(doc);
        sent = new Set([...sent, ...s]);
        received = new Set([...received, ...r]);
      }
    }
    if (a.kind === "data-contract") {
      const doc = readYaml(file);
      if (String(doc.version) !== String(a.version)) {
        problems.push(
          `${name}: ${a.path} version ${doc.version} != manifest version ${a.version}`,
        );
      }
      for (const problem of relationshipProblems(doc, file)) {
        problems.push(`${name}: ${a.path} ${problem}`);
      }
    }
  }

  for (const slo of slos) {
    for (const problem of sloProblems(slo.path, slo.doc, String(name), new Set(operationIds.keys()))) {
      problems.push(`${name}: ${problem}`);
    }
  }

  for (const subdir of [CONTRACTS_SUBDIR, FEATURES_SUBDIR, SLOS_SUBDIR]) {
    const dir = path.join(serviceDir, subdir);
    if (!isDir(dir)) continue;
    for (const f of readdirSync(dir).sort()) {
      const rel = path.join(subdir, f);
      if (SPEC_SUFFIXES.has(path.extname(f)) && !declared.has(rel)) {
        problems.push(`${name}: file on disk but not in manifest: ${rel}`);
      }
    }
  }
  // Where contracts were kept before contracts/: read from nowhere now, so said loudly.
  for (const old of ["asyncapi", "openapi", "data-contracts"]) {
    const dir = path.join(serviceDir, old);
    if (isDir(dir) && readdirSync(dir).some((f) => SPEC_SUFFIXES.has(path.extname(f)))) {
      problems.push(
        `${name}: ${old}/ is not read: contracts are kept in ${CONTRACTS_SUBDIR}/, a file per major ` +
          "(openapi.v<N>.yaml, asyncapi.v<N>.yaml, datacontract.v<N>.yaml)",
      );
    }
  }

  const repo = manifest.implementationRepo;
  if (repo !== undefined && repo !== null && !/^[\w.-]+\/[\w.-]+$/.test(String(repo))) {
    problems.push(`${name}: implementationRepo must be <owner>/<repo>, got ${pyRepr(String(repo))}`);
  }

  for (const field of ["produces", "consumes"]) {
    if (manifest[field] != null && !Array.isArray(manifest[field])) {
      problems.push(`${name}: ${field} must be a list of channel addresses`);
    }
  }
  const producesList: string[] = channelList(manifest.produces);
  for (const address of pySorted(new Set(producesList.filter((a, i) => producesList.indexOf(a) !== i)))) {
    problems.push(`${name}: lists '${address}' in produces more than once`);
  }
  const produces = new Set<string>(producesList);
  const consumes = new Set<string>(channelList(manifest.consumes));

  for (const address of pySorted([...produces].filter((a) => !sent.has(a)))) {
    problems.push(`${name}: produces '${address}' but no AsyncAPI send operation publishes it`);
  }
  for (const address of pySorted([...sent].filter((a) => !produces.has(a)))) {
    problems.push(
      `${name}: AsyncAPI sends '${address}' but the manifest does not list it in produces`,
    );
  }
  for (const address of pySorted([...received].filter((a) => !consumes.has(a)))) {
    problems.push(
      `${name}: AsyncAPI receives '${address}' but the manifest does not list it in consumes`,
    );
  }
  for (const address of pySorted(consumes)) {
    if (!producedBy.has(address) && !sentFromOutside.has(address)) {
      problems.push(
        `${name}: consumes '${address}' but no service produces it` +
          ` - if it comes from outside the suite, declare the system that sends it in specs/<name>/${EXTERNAL_FILE}`,
      );
    }
  }

  const allowedMessages = new Set(ownMessages.get(path.basename(serviceDir)) ?? []);
  for (const address of consumes) {
    for (const msg of messagesByAddress.get(address) ?? []) allowedMessages.add(msg);
  }
  const allowedChannels = new Set([...produces, ...consumes]);

  const featuresDir = path.join(serviceDir, FEATURES_SUBDIR);
  const featureFiles = isDir(featuresDir)
    ? readdirSync(featuresDir)
        .filter((f) => f.endsWith(".feature"))
        .sort()
    : [];
  // Every operation is covered by a scenario tagged with it, and every
  // tag names an operation this service declares.
  const tagged = new Set<string>();
  for (const f of featureFiles) {
    const rel = path.join(FEATURES_SUBDIR, f);
    // Once per file: a tag on five scenarios is one mistake, not five.
    for (const id of new Set(operationTags(readFileSync(path.join(featuresDir, f), "utf-8")))) {
      tagged.add(id);
      if (!operationIds.has(id)) {
        problems.push(`${name}: ${rel} is tagged @operation:${id}, which no contract of ${name} declares`);
      }
    }
  }
  for (const id of operationIds.keys()) {
    if (!tagged.has(id)) problems.push(`${name}: operation ${id} has no scenario tagged @operation:${id}`);
  }
  for (const f of featureFiles) {
    const rel = path.join(FEATURES_SUBDIR, f);
    const text = readFileSync(path.join(featuresDir, f), "utf-8");
    for (const token of pySorted([...findAll(MESSAGE_RE, text)].filter((t) => !allowedMessages.has(t)))) {
      problems.push(
        `${name}: ${rel} references message "${token}" which no owned ` +
          "or consumed AsyncAPI channel defines",
      );
    }
    for (const token of pySorted([...findAll(CHANNEL_RE, text)].filter((t) => !allowedChannels.has(t)))) {
      problems.push(
        `${name}: ${rel} references channel "${token}" which the service ` +
          "neither produces nor consumes",
      );
    }
  }

  return problems;
}

interface Gathered {
  /** Every problem, before the baseline is applied. */
  problems: string[];
  checked: number;
  clients: number;
  outside: number;
  full: boolean;
  /** The services a scoped run covered. */
  scoped: Set<string>;
}

/** What the lint finds of the whole suite before the baseline is
 * applied, and what the baseline makes of it; a string when the lint
 * could not run. `sysspec baseline` reads it. */
export function owedNow(specsDir: string): { raw: string[]; applied: Applied } | string {
  const got = gather(null, specsDir);
  if ("cannot" in got) return got.cannot;
  return { raw: got.problems, applied: applyBaseline(loadBaseline(specsDir), got.problems, specsDir) };
}

export function runLint(only: string | readonly string[] | null, specsDir: string): number {
  const got = gather(only, specsDir);
  if ("cannot" in got) return couldNotRun(GATE, got.cannot);
  const { problems, checked, clients, outside, full, scoped } = got;
  if (full) for (const note of systemNotes(specsDir)) console.log(note);
  // What contracts owed when they were brought in is recorded, and not a
  // failure; a recorded debt that has been paid is.
  const applied = applyBaseline(loadBaseline(specsDir), problems, specsDir, (service) => full || scoped.has(service));
  if (applied.accepted.length) {
    const contracts = [...new Set(applied.accepted.map((o) => `${o.service}/${o.file}`))];
    console.log(
      `owed: ${applied.accepted.length} finding(s) recorded in ${baselinePath(specsDir)} when ${contracts.join(", ")} ` +
        "came in are not failures - sysspec baseline lists them",
    );
  }
  if (applied.problems.length) return refuse(GATE, applied.problems, { specsDir });
  const counted = [`${checked} manifest(s)`, ...(clients ? [`${clients} client(s)`] : []), ...(outside ? [`${outside} external system(s)`] : [])];
  return pass(
    GATE,
    `${counted.length > 2 ? `${counted.slice(0, -1).join(", ")} and ${counted.at(-1)}` : counted.join(" and ")} consistent with contracts and specs graph`,
  );
}

function gather(only: string | readonly string[] | null, specsDir: string): Gathered | { cannot: string } {
  const scope = asScope(only);
  const full = scope === null;
  const within = (dir: string): boolean => inScope(scope, path.basename(dir));
  const found = serviceDirs(specsDir);
  if (found.length === 0) {
    return { cannot: `no service manifests found under ${specsDir}/*/service.yaml` };
  }
  // A manifest that is not YAML is reported and left out: one run names
  // every such file, and still holds the services that can be read.
  const unreadable: string[] = [];
  const dirs = found.filter((d) => {
    try {
      loadYaml(path.join(d, "service.yaml"));
      return true;
    } catch (err) {
      if (within(d)) unreadable.push((err as Error).message);
      return false;
    }
  });

  // Owners per channel, keyed by service directory (the one identity two
  // services cannot share - a copied manifest can repeat a `name`). A set:
  // one service listing a channel twice is its own problem, reported per
  // service, not a second producer.
  const producedBy = new Map<string, Set<string>>();
  // The channels a scoped run's service produces or consumes.
  const party = new Set<string>();
  for (const d of dirs) {
    const manifest = readYaml(path.join(d, "service.yaml"));
    for (const address of channelList(manifest.produces)) {
      producedBy.set(address, (producedBy.get(address) ?? new Set<string>()).add(path.basename(d)));
    }
    if (!full && within(d)) {
      for (const address of [...channelList(manifest.produces), ...channelList(manifest.consumes)]) {
        party.add(address);
      }
    }
  }
  const [messagesByAddress, ownMessages] = messageIndex(dirs);
  // What the suite depends on and does not specify.
  const externals = loadExternals(specsDir);

  // Suite-wide, so only on a full run: `--service` scopes to one service.
  const problems: string[] = [...unreadable, ...(full ? lintSystem(specsDir) : [])];
  // A key no manifest has is a key nothing reads: what it was meant to
  // say is not said. Held for every manifest a run covers.
  for (const d of dirs) {
    if (within(d)) problems.push(...unknownKeysIn(path.join(d, "service.yaml"), "service"));
  }
  if (full) {
    problems.push(
      ...unknownKeysIn(path.join(specsDir, "system.yaml"), "system"),
      ...unknownKeysIn(path.join(specsDir, TEAMS_FILE), "teams"),
      ...unknownKeysIn(path.join(specsDir, DOMAINS_FILE), "domains"),
      ...[...conceptFiles(specsDir).values()].flatMap((file) => unknownKeysIn(file, "concepts")),
    );
  }
  // The teams file is suite-wide too; a service's own owner is held on
  // every run.
  const teams = readTeams(specsDir);
  if (full) problems.push(...teams.problems);
  // The suite's own owner, where it names one, is one of them.
  if (full) {
    const system = path.join(specsDir, "system.yaml");
    const owner = isFile(system) ? readYaml(system).owner : undefined;
    if (owner !== undefined) problems.push(...ownerProblems(system, owner, teams.names ?? new Set()));
  }
  // Likewise the domains file: a domain's owner is one of those teams.
  const domains = readDomains(specsDir, teams.names);
  if (full) {
    problems.push(...domains.problems);
    problems.push(
      ...exceptionProblems(
        dirs.map((d) => {
          const m = readYaml(path.join(d, "service.yaml"));
          return { name: String(m.name ?? path.basename(d)), domain: m.domain, owner: m.owner };
        }),
        domains,
      ),
    );
  }
  // The concept files point into the contracts; suite-wide.
  if (full) {
    problems.push(
      ...readConcepts(
        specsDir,
        domains.names,
        dirs.map((d) => {
          const m = readYaml(path.join(d, "service.yaml"));
          return {
            name: path.basename(d),
            dir: d,
            domain: m.domain,
            artifacts: (Array.isArray(m.artifacts) ? m.artifacts : [])
              .map((a: any) => a?.path)
              .filter((p: unknown) => typeof p === "string"),
          };
        }),
        [...dirs, ...clientDirs(specsDir)].flatMap((d) => {
          const features = path.join(d, FEATURES_SUBDIR);
          return isDir(features)
            ? readdirSync(features)
                .filter((f) => f.endsWith(".feature"))
                .sort()
                .map((f) => path.join(features, f))
            : [];
        }),
      ),
    );
  }
  // One channel, one owner: two producers make the channel's schema a
  // negotiation and trace_channel's answer a coin toss. Reported once per
  // channel, not once per producer; a scoped run reports the channels its
  // service produces or consumes.
  for (const address of pySorted(producedBy.keys())) {
    const owners = pySorted(producedBy.get(address)!);
    if (owners.length > 1 && (full || party.has(address))) {
      problems.push(
        `channel '${address}' is produced by ${owners.join(", ")} - a channel has exactly one producer`,
      );
    }
  }
  let checked = 0;
  for (const d of dirs) {
    if (!within(d)) continue;
    checked += 1;
    try {
      problems.push(...lintService(d, producedBy, messagesByAddress, ownMessages, teams.names, domains, externals));
    } catch (err) {
      // An artifact that is not YAML: named, and the next service is still held.
      if (!(err instanceof Exit)) throw err;
      problems.push((err as Exit).message);
    }
  }

  // Clients - what uses the system and publishes nothing - are held to
  // the services they name. A scoped run reports the clients of its service.
  const serviceNames = new Set(dirs.map((d) => path.basename(d)));
  let clients = 0;
  for (const d of clientDirs(specsDir)) {
    if (!full && !within(d)) {
      let uses: Set<string>;
      try {
        uses = clientServices(readYaml(path.join(d, CLIENT_FILE)), producedBy);
      } catch {
        continue; // not YAML: a full run reports it
      }
      if (!scope!.some((name) => uses.has(name))) continue;
    }
    clients += 1;
    problems.push(...unknownKeysIn(path.join(d, CLIENT_FILE), "client"));
    problems.push(...lintClient(d, specsDir, serviceNames, producedBy, teams.names, domains.names));
  }
  // External systems - declared, not specified - are suite-wide: a full
  // run holds each file, and a scoped run the one it names.
  const sentBy = new Map<string, string>();
  let outside = 0;
  for (const d of externalDirs(specsDir)) {
    if (!full && !within(d)) continue;
    outside += 1;
    problems.push(...unknownKeysIn(path.join(d, EXTERNAL_FILE), "external"));
    problems.push(...lintExternal(d, producedBy, teams.names, sentBy));
  }
  // A consumer's copy of a message is held to the producer's; a scoped
  // run reports its service's copies and the copies others hold of it.
  problems.push(...driftProblems(dirs, scope));
  if (!checked && !clients && !outside && unreadable.length === 0) {
    return { cannot: `no such service: ${scopeLabel(scope)}` };
  }
  return { problems, checked, clients, outside, full, scoped: new Set(dirs.filter(within).map((d) => path.basename(d))) };
}

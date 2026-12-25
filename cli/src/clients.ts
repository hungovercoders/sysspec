/** `<specs>/<name>/client.yaml`: something that uses the system's
 * contracts and publishes none of its own - a UI, a mobile app, a
 * partner's integration, a report over a data contract, a scheduled job.
 *
 * A service serves; a client only uses. Nothing depends on a client, so
 * it has no contracts and no compatibility to hold. What it does have is
 * a list of what it depends on, and that is what makes a contract change
 * able to say it reaches one. `lint manifest` holds the list: every
 * operation it calls, channel it consumes and data contract it reads is
 * one a service declares.
 *
 * A client may also state journeys: feature files under its `features/`
 * that cross the services it calls (place an order, pay, see it paid).
 * Each is listed under `journeys` with a version and is gated like a
 * service's feature file - `check version` fails a changed journey whose
 * version did not move - and every scenario is tagged with the
 * operations it takes, each one the client lists under `calls`.
 *
 * A client may carry a `version` of its own. It is the version of what
 * the client says it does and what it uses: a changed journey moves it,
 * and so does a change to `calls`, `consumes` or `reads`. It is released
 * as the tag `<client>/v<version>`, as a service is, so the client's own
 * repository has something to pin. Nobody builds against a client, so no
 * gate ever asks it for a major.
 *
 * Something that publishes a contract of its own - a backend-for-
 * frontend, a distribution API - is a service, not a client.
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { DOMAINS_FILE } from "./domains.js";
import { TEAMS_FILE } from "./teams.js";
import { scenarios } from "./features.js";
import { artifactFiles, isDir, isFile, loadYaml, parseSemver, pyRepr, pySorted } from "./util.js";

type Dict = Record<string, any>;

export const CLIENT_FILE = "client.yaml";
/** What a client is, for the catalog to tell them apart. */
export const CLIENT_TYPES = ["ui", "partner", "report", "job"];

const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
const HTTP_METHODS = ["get", "put", "post", "delete", "patch", "head", "options", "trace"];
const text = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

/** Every <specsDir>/<client> directory holding a client.yaml, sorted. */
export function clientDirs(specsDir: string): string[] {
  if (!isDir(specsDir)) return [];
  return readdirSync(specsDir)
    .sort()
    .map((d) => path.join(specsDir, d))
    .filter((d) => isFile(path.join(d, CLIENT_FILE)));
}

function readYaml(file: string): Dict {
  try {
    return (loadYaml(file) ?? {}) as Dict;
  } catch {
    return {};
  }
}

/** The operationIds a service's declared OpenAPI contracts define. */
export function operationIds(serviceDir: string): Set<string> {
  const ids = new Set<string>();
  for (const file of artifactFiles(serviceDir, "openapi")) {
    const paths = readYaml(file).paths;
    for (const item of Object.values((paths ?? {}) as Dict)) {
      for (const method of HTTP_METHODS) {
        const id = (item as Dict)?.[method]?.operationId;
        if (typeof id === "string") ids.add(id);
      }
    }
  }
  return ids;
}

export interface ClientUse {
  /** `service` + `operation`: the HTTP operations it calls. */
  calls: { service: string; operation: string }[];
  /** Channel addresses it reads. */
  consumes: string[];
  /** `service` + `path`: the data contracts it reads. */
  reads: { service: string; path: string }[];
}

/** What a client manifest says it uses, tolerant of a half-written one. */
export function clientUse(manifest: Dict): ClientUse {
  const list = (v: unknown): Dict[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);
  return {
    calls: list(manifest.calls)
      .filter((c) => text(c.service) && text(c.operation))
      .map((c) => ({ service: c.service, operation: c.operation })),
    consumes: Array.isArray(manifest.consumes) ? manifest.consumes.filter(text) : [],
    reads: list(manifest.reads)
      .filter((r) => text(r.service) && text(r.path))
      .map((r) => ({ service: r.service, path: r.path })),
  };
}

/** A client's own version, as its manifest text states it; null when it
 * has none (or the text is not YAML). */
export function clientVersion(manifestText: string | null): string | null {
  if (manifestText === null) return null;
  try {
    const doc = (parse(manifestText) ?? {}) as Dict;
    return doc.version != null ? String(doc.version) : null;
  } catch {
    return null;
  }
}

/** What a client manifest says it uses, in one comparable string: two
 * manifests that list the same things in another order use the same. */
export function clientUseKey(manifestText: string | null): string {
  let doc: Dict = {};
  try {
    doc = manifestText === null ? {} : ((parse(manifestText) ?? {}) as Dict);
  } catch {
    doc = {};
  }
  const use = clientUse(doc);
  return JSON.stringify({
    calls: use.calls.map((c) => `${c.service} ${c.operation}`).sort(),
    consumes: [...use.consumes].sort(),
    reads: use.reads.map((r) => `${r.service} ${r.path}`).sort(),
  });
}

/** The line of a manifest that states its top-level version. */
export function versionLine(manifestText: string): number | null {
  const at = manifestText.split("\n").findIndex((line) => /^version:/.test(line));
  return at < 0 ? null : at + 1;
}

export interface ClientEntry extends ClientUse {
  /** Its own version, when it has one: released as `<name>/v<version>`. */
  version: string | null;
  /** Its journeys, by scenario, as the catalog lists them. */
  journeys: { path: string; version: string | null; summary: string; scenarios: { name: string; operations: string[] }[] }[];
  name: string;
  title: string;
  type: string;
  external: boolean;
  owner: string;
  domain: string;
  summary: string;
}

/** The declared clients as the catalog shows them. Lenient where the
 * lint is strict: a half-filled manifest renders with what it has. */
export function loadClients(specsDir: string): ClientEntry[] {
  const line = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
  return clientDirs(specsDir).map((dir) => {
    const m = readYaml(path.join(dir, CLIENT_FILE));
    const name = path.basename(dir);
    return {
      name,
      title: line(m.title) || name,
      type: line(m.type),
      external: m.external === true,
      owner: line(m.owner),
      domain: line(m.domain),
      summary: line(m.summary),
      version: m.version != null ? String(m.version) : null,
      ...clientUse(m),
      journeys: (journeyList(m.journeys) ?? []).map((j) => {
        const file = path.join(dir, j.path);
        return {
          ...j,
          scenarios: isFile(file)
            ? [...scenarios(readFileSync(file, "utf-8"))]
                .filter(([scenario]) => scenario !== "Background")
                .map(([scenario, body]) => ({ name: scenario, operations: body.operations }))
            : [],
        };
      }),
    };
  });
}

export interface Journey {
  path: string;
  version: string | null;
  summary: string;
}

/** A client manifest's `journeys`, when it is a well-formed list; null
 * when it is not. */
export function journeyList(value: unknown): Journey[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  if (value.some((x) => !x || typeof x !== "object" || !text(x.path))) return null;
  return value.map((x) => ({
    path: x.path,
    version: x.version != null ? String(x.version) : null,
    summary: typeof x.summary === "string" ? x.summary.replace(/\s+/g, " ").trim() : "",
  }));
}

/** journey path -> version, as the version gates read a client manifest. */
export function journeyVersions(manifestText: string | null): Map<string, string | null> {
  const out = new Map<string, string | null>();
  if (manifestText === null) return out;
  let doc: Dict;
  try {
    doc = (parse(manifestText) ?? {}) as Dict;
  } catch {
    return out;
  }
  for (const j of journeyList(doc.journeys) ?? []) out.set(j.path, j.version);
  return out;
}

const JOURNEY_PATH_RE = /^features\/[^/]+\.feature$/;

function journeyProblems(name: string, dir: string, m: Dict, calls: { service: string; operation: string }[]): string[] {
  const p: string[] = [];
  const journeys = journeyList(m.journeys);
  if (journeys === null) return [`${name}: journeys must be a list of path, version and summary`];
  const called = new Set(calls.map((c) => c.operation));
  const listed = new Set<string>();
  for (const j of journeys) {
    if (listed.has(j.path)) p.push(`${name}: journey ${j.path} is listed more than once`);
    listed.add(j.path);
    if (!JOURNEY_PATH_RE.test(j.path)) {
      p.push(`${name}: journey path '${j.path}' must be a feature file under features/`);
      continue;
    }
    if (j.version === null || !parseSemver(j.version)) {
      p.push(`${name}: journey ${j.path} needs a version (x.y.z), got ${pyRepr(j.version)} - a journey is gated`);
    }
    if (!j.summary) p.push(`${name}: journey ${j.path} needs a summary`);
    const file = path.join(dir, j.path);
    if (!isFile(file)) {
      p.push(`${name}: journey ${j.path} is listed but there is no such file`);
      continue;
    }
    // A journey says which operations each step of the way takes, and
    // takes none the client has not said it calls.
    for (const [scenario, body] of scenarios(readFileSync(file, "utf-8"))) {
      if (scenario === "Background") continue;
      if (body.operations.length === 0) {
        p.push(`${name}: ${j.path} scenario '${scenario}' has no @operation tag - a journey names the operations it takes`);
      }
      for (const id of body.operations) {
        if (!called.has(id)) {
          p.push(
            `${name}: ${j.path} is tagged @operation:${id}, which ${name} does not list under calls` +
              (called.size ? ` (${pySorted(called).join(", ")})` : ""),
          );
        }
      }
    }
  }
  const featuresDir = path.join(dir, "features");
  if (isDir(featuresDir)) {
    for (const f of readdirSync(featuresDir).filter((f) => f.endsWith(".feature")).sort()) {
      if (!listed.has(`features/${f}`)) {
        p.push(`${name}: features/${f} is not listed under journeys in ${CLIENT_FILE}`);
      }
    }
  }
  return p;
}

/** The services a client depends on, by directory name. */
export function clientServices(manifest: Dict, producedBy: Map<string, Set<string>>): Set<string> {
  const use = clientUse(manifest);
  return new Set([
    ...use.calls.map((c) => c.service),
    ...use.reads.map((r) => r.service),
    ...use.consumes.flatMap((a) => [...(producedBy.get(a) ?? [])]),
  ]);
}

/** The HTTP operations something says it calls, held to the contracts
 * of the services it names. Shared by clients and services. */
export function callProblems(
  name: string,
  calls: { service: string; operation: string }[],
  specsDir: string,
  services: Set<string>,
): string[] {
  const p: string[] = [];
  const known = pySorted(services).join(", ");
  const ops = new Map<string, Set<string>>();
  const seen = new Set<string>();
  for (const c of calls) {
    const key = `${c.service}/${c.operation}`;
    if (seen.has(key)) p.push(`${name}: call ${c.service} ${c.operation} is listed more than once`);
    seen.add(key);
    if (c.service === name) {
      p.push(`${name}: calls its own operation '${c.operation}' - calls lists what it uses of other services`);
      continue;
    }
    if (!services.has(c.service)) {
      p.push(`${name}: calls service '${c.service}', which is not a service in ${specsDir} (${known})`);
      continue;
    }
    if (!ops.has(c.service)) ops.set(c.service, operationIds(path.join(specsDir, c.service)));
    const ids = ops.get(c.service)!;
    if (!ids.has(c.operation)) {
      p.push(
        `${name}: calls ${c.service} operation '${c.operation}', which its OpenAPI contracts do not define` +
          (ids.size ? ` (${pySorted(ids).join(", ")})` : " (it has no HTTP operations)"),
      );
    }
  }
  return p;
}

/** A manifest's `calls` of other services, when the list is well
 * formed; null when it is not. An entry that names an `external` system
 * in place of a `service` is a service's call out of the suite
 * (externals.ts), and is not one of these. */
export function callList(value: unknown): { service: string; operation: string }[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const out: { service: string; operation: string }[] = [];
  for (const x of value) {
    if (!x || typeof x !== "object") return null;
    if (x.service === undefined && x.external !== undefined) continue;
    if (!text(x.service) || !text(x.operation)) return null;
    out.push({ service: x.service, operation: x.operation });
  }
  return out;
}

export function lintClient(
  dir: string,
  specsDir: string,
  services: Set<string>,
  producedBy: Map<string, Set<string>>,
  teams: Set<string> | null,
  domains: Set<string> | null,
): string[] {
  const where = path.join(dir, CLIENT_FILE);
  const base = path.basename(dir);
  let m: Dict;
  try {
    m = (loadYaml(where) ?? {}) as Dict;
  } catch (err) {
    return [(err as Error).message];
  }
  const p: string[] = [];
  if (isFile(path.join(dir, "service.yaml"))) {
    p.push(`${base}: holds both service.yaml and ${CLIENT_FILE} - it publishes contracts (a service) or it does not (a client)`);
  }
  if (m.kind !== "Client") p.push(`${where}: kind must be 'Client', got ${pyRepr(m.kind ?? null)}`);
  if (m.apiVersion !== "sysspec/v1") p.push(`${where}: apiVersion must be 'sysspec/v1', got ${pyRepr(m.apiVersion ?? null)}`);
  if (typeof m.name !== "string" || !NAME_RE.test(m.name)) {
    p.push(`${where}: name must be lower-kebab-case, got ${pyRepr(m.name ?? null)}`);
  } else if (m.name !== base) {
    p.push(`${where}: name '${m.name}' must match its directory '${base}'`);
  }
  const name = typeof m.name === "string" ? m.name : base;
  if (!text(m.title)) p.push(`${name}: client needs a title`);
  if (!text(m.summary)) p.push(`${name}: client needs a summary - what it is for`);
  if (!CLIENT_TYPES.includes(m.type)) {
    p.push(`${name}: client type must be one of ${CLIENT_TYPES.join(", ")}, got ${pyRepr(m.type ?? null)}`);
  }
  if (m.external !== undefined && typeof m.external !== "boolean") {
    p.push(`${name}: external must be true or false, got ${pyRepr(m.external)}`);
  }
  // Someone answers for it, even when it is not ours to change.
  if (!text(m.owner)) {
    p.push(`${name}: client needs an owner - the team that builds it, or for an external one, that manages the relationship`);
  } else if (teams !== null && !teams.has(m.owner)) {
    p.push(`${name}: owner '${m.owner}' is not a team declared in ${TEAMS_FILE} (${[...teams].sort().join(", ")})`);
  }
  if (domains !== null) {
    if (!text(m.domain)) p.push(`${name}: domain is required - the suite declares its domains in ${DOMAINS_FILE}`);
    else if (!domains.has(m.domain)) {
      p.push(`${name}: domain '${m.domain}' is not a domain declared in ${DOMAINS_FILE} (${[...domains].sort().join(", ")})`);
    }
  }
  // A client is not a service: it has nothing others build against.
  for (const key of ["artifacts", "produces"]) {
    if (m[key] !== undefined) {
      p.push(`${name}: a client has no '${key}' - it publishes nothing; something that does is a service`);
    }
  }
  // Its version is its release tag, <name>/v<version>: plain x.y.z.
  if (m.version !== undefined && (typeof m.version !== "string" || !/^\d+\.\d+\.\d+$/.test(m.version))) {
    p.push(`${name}: version must be x.y.z (1.0.0), got ${pyRepr(m.version)} - it is released as ${name}/v<version>`);
  }

  const shape = (key: string, fields: [string, string]) => {
    const v = m[key];
    if (v === undefined) return;
    if (!Array.isArray(v) || v.some((x) => !x || typeof x !== "object" || !text(x[fields[0]]) || !text(x[fields[1]]))) {
      p.push(`${name}: ${key} must be a list of ${fields[0]} and ${fields[1]}`);
    }
  };
  shape("calls", ["service", "operation"]);
  shape("reads", ["service", "path"]);
  if (m.consumes !== undefined && (!Array.isArray(m.consumes) || m.consumes.some((a: unknown) => !text(a)))) {
    p.push(`${name}: consumes must be a list of channel addresses`);
  }

  const use = clientUse(m);
  if (!use.calls.length && !use.consumes.length && !use.reads.length) {
    p.push(`${name}: a client declares what it uses - at least one of calls, consumes or reads`);
  }
  const known = pySorted(services).join(", ");
  const seen = new Set<string>();
  const once = (what: string, key: string) => {
    if (seen.has(key)) p.push(`${name}: ${what} is listed more than once`);
    seen.add(key);
  };
  p.push(...callProblems(name, use.calls, specsDir, services));
  p.push(...journeyProblems(name, dir, m, use.calls));
  for (const address of use.consumes) {
    once(`channel '${address}'`, `e:${address}`);
    if (!producedBy.has(address)) p.push(`${name}: consumes channel '${address}', which no service produces`);
  }
  for (const r of use.reads) {
    once(`read ${r.service} ${r.path}`, `r:${r.service}/${r.path}`);
    if (!services.has(r.service)) {
      p.push(`${name}: reads from service '${r.service}', which is not a service in ${specsDir} (${known})`);
      continue;
    }
    const declared = artifactFiles(path.join(specsDir, r.service), "data-contract").map((f) =>
      path.relative(path.join(specsDir, r.service), f).split(path.sep).join("/"),
    );
    if (!declared.includes(r.path)) {
      p.push(
        `${name}: reads ${r.service} '${r.path}', which is not a data contract it declares` +
          (declared.length ? ` (${declared.join(", ")})` : " (it has none)"),
      );
    }
  }
  return p;
}

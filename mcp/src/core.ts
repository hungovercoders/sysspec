/** The core read-only spec tools, as plain functions over a SpecSource.
 * The contract-shaped queries (operations, data contracts, impact,
 * payload validation) live in contracts.ts on top of these helpers.
 *
 * Design notes:
 *
 * - The specs is a graph of services, not a flat list of files. Services own
 *   artifacts and declare the channels they produce and consume, so questions
 *   like "who breaks if I change this?" are answerable without grepping.
 * - Every read is confined to SPECS_DIR and to paths a service manifest
 *   actually declares. An undeclared file is not reachable, so dropping
 *   something into the tree does not silently expose it.
 * - There is no write tool. Gated artifacts (contracts, features) are the
 *   record; ungated ones (docs) are context.
 * - Responses are bounded and self-describing: anything that can be cut
 *   carries a truncated flag and a count, never a silent cap. Every
 *   content-bearing tool has a mode that returns exactly one thing.
 *
 * Error messages are part of the served contract (the tests match on
 * them), down to their repr()-style quoting — see pyformat.ts.
 */

import { isMap, isScalar, isSeq, parse, parseDocument, stringify } from "yaml";
import { bounded } from "./bounded.js";
import { Budget, LIMITS } from "./limits.js";
import { conceptLabels } from "./concepts.js";
import { eventsNamed, eventsOf, identifiers, oneOf } from "./events.js";
import { splitGherkin } from "./gherkin.js";
import { resolvePointer } from "./pointer.js";
import { pyList, pyRepr, pySorted } from "./pyformat.js";
import { ArtifactMeta, ArtifactMissingError, ServiceEntry, SpecSource } from "./source/types.js";
import { parseNamed, UnreadableError } from "./unreadable.js";

export const GATED_KINDS = new Set(["asyncapi", "openapi", "data-contract", "feature", "slo"]);
export const SEARCH_KINDS = new Set([
  "asyncapi",
  "openapi",
  "data-contract",
  "feature",
  "slo",
  "doc",
  "manifest",
  "concept",
  "client",
  "team",
  "domain",
  "external",
]);

/** Words a question is asked with and a spec is full of: left out of a
 * search when the query has any other word. */
const STOP_WORDS = new Set(
  ("a an and are as at be by do does for from how in is it its of on or that the this to what when where " +
    "which who why with").split(" "),
);
export const DEFAULT_MAX_BYTES = 50_000;

export function artifacts(svc: ServiceEntry): ArtifactMeta[] {
  return svc.manifest.artifacts ?? [];
}

export function artifactMeta(svc: ServiceEntry, path: string): ArtifactMeta {
  for (const a of artifacts(svc)) {
    if (a.path === path) return a;
  }
  const declared = artifacts(svc).map((a) => a.path);
  throw new Error(
    `${pyRepr(path)} is not declared by service ${pyRepr(svc.name)}. ` +
      `Declared artifacts: ${pyList(declared)}`,
  );
}

/** How many names a miss lists in full. Past it, the nearest few. */
const FEW = 30;

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/** The names nearest to one that was not found: those that contain it
 * or that it contains first, then by edits apart. */
export function nearest(wanted: string, names: string[], count = 5): string[] {
  const w = wanted.toLowerCase();
  return names
    .map((name) => {
      const n = name.toLowerCase();
      const within = w.length > 1 && (n.includes(w) || w.includes(n)) ? 0 : 1;
      return { name, within, apart: distance(w, n) };
    })
    .sort((a, b) => a.within - b.within || a.apart - b.apart || (a.name < b.name ? -1 : 1))
    .slice(0, count)
    .map((x) => x.name);
}

/** The error for a name that is not there. A few names are all listed;
 * of many, the nearest, with the tool that lists the rest - a typo in a
 * suite of hundreds does not cost a page. */
export function noSuch(what: string, wanted: string, names: Iterable<string>, label: string, lister: string): string {
  const all = pySorted(names);
  if (all.length <= FEW) return `No ${what} ${pyRepr(wanted)}. ${label}: ${pyList(all)}`;
  return (
    `No ${what} ${pyRepr(wanted)}. Nearest of ${all.length}: ${pyList(nearest(wanted, all))}. ` +
    `${lister} names them all.`
  );
}

/** The name as the suite spells it: the name itself, or the one name
 * that differs from it only in case. */
export function spelled(wanted: string, names: Iterable<string>): string | undefined {
  const all = [...names];
  if (all.includes(wanted)) return wanted;
  const same = all.filter((n) => n.toLowerCase() === wanted.toLowerCase());
  return same.length === 1 ? same[0] : undefined;
}

type Named = "service" | "client" | "domain" | "team";

const GETTER: Record<Named, string> = {
  service: "get_service(service=",
  client: "get_client(client=",
  domain: "get_domain(domain=",
  team: "get_team(team=",
};

/** A name that is not a `kind`, where it is the name of something else:
 * the error that says what it is and which tool describes it. A client
 * asked for as a service is the commonest miss, and "no such service"
 * with a list of services sends a reader the wrong way. */
export async function otherKind(source: SpecSource, name: string, kind: Named): Promise<string | undefined> {
  const article = (k: string) => (k === "external system" ? "an" : "a");
  const found: [string, string, string][] = [];
  const hit = (k: Named, names: Iterable<string>) => {
    const as = k === kind ? undefined : spelled(name, names);
    if (as) found.push([k, as, `${GETTER[k]}${pyRepr(as)}) describes it.`]);
  };
  hit("service", (await source.loadServices()).keys());
  hit("client", (await clientIndex(source)).keys());
  hit("domain", (await domainIndex(source))?.keys() ?? []);
  hit("team", (await teamIndex(source))?.keys() ?? []);
  if (found.length === 0) return undefined;
  const [k, as, see] = found[0]!;
  return `${pyRepr(as)} is ${article(k)} ${k}, not ${article(kind)} ${kind}: ${see}`;
}

export async function service(source: SpecSource, wanted: string): Promise<ServiceEntry> {
  const services = await source.loadServices();
  const name = spelled(wanted, services.keys()) ?? wanted;
  const svc = services.get(name);
  if (!svc) {
    const broken = source.unreadable.list().find((u) => u.path === `${name}/service.yaml`);
    if (broken) throw new UnreadableError(broken.path, broken.error);
    // A system outside the suite is declared, not specified: there is
    // nothing of it here to read, change or weigh the impact of.
    const outside = (await externalList(source)).find((e) => e.name === name);
    if (outside) {
      throw new Error(
        `'${name}' is an external system, not a service: the suite declares that it depends on ${outside.title} ` +
          "and holds no contract of record for it, so there is nothing here to read or change. " +
          "get_system lists what the services use of it, and who here to talk to.",
      );
    }
    const other = await otherKind(source, name, "service");
    if (other) throw new Error(other);
    throw new Error(noSuch("service", name, services.keys(), "Services", "list_services"));
  }
  return svc;
}

/** A declared YAML artifact, parsed. A file that is not YAML is an error
 * that names it. */
export async function readYaml(source: SpecSource, svc: ServiceEntry, path: string): Promise<unknown> {
  return parseNamed(await read(source, svc, path), `${svc.dir}/${path}`);
}

/** In a pass over many services: true when the error is one file's to
 * skip - absent, or not YAML, which is noted for the result to name -
 * and the pass goes on without it. */
export function skippable(source: SpecSource, err: unknown): boolean {
  if (err instanceof ArtifactMissingError) return true;
  if (err instanceof UnreadableError) {
    source.unreadable.note(err.path, err.reason);
    return true;
  }
  return false;
}

/** Read a declared artifact, confined to the service directory. */
export async function read(source: SpecSource, svc: ServiceEntry, path: string): Promise<string> {
  artifactMeta(svc, path); // throws unless declared in the manifest
  return source.readFile(svc, path);
}

export function isGated(a: ArtifactMeta): boolean {
  return "gated" in a && a.gated !== undefined ? a.gated : GATED_KINDS.has(a.kind);
}

export function summaryOf(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

export function utf8Len(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Split into lines with no trailing empty element. */
function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

// --------------------------------------------------------------------------
// Discovery
// --------------------------------------------------------------------------

/** Where a service is in its life: `status` always, and what a
 * deprecated service asks of its consumers. */
export function lifecycle(m: Record<string, any>): { status: string; deprecation?: string } {
  const status = m.status === "draft" || m.status === "deprecated" ? m.status : "published";
  return status === "deprecated" ? { status, deprecation: summaryOf(m.deprecation) } : { status };
}

export interface ListServicesArgs {
  domain?: string | null;
  team?: string | null;
  status?: string | null;
  limit?: number;
  offset?: number;
}

/** How many services list_services returns in one call. */
export const SERVICES_PAGE = 100;
const SERVICES_PAGE_MAX = 500;

export async function listServices(source: SpecSource, args: ListServicesArgs = {}): Promise<object> {
  const { domain = null, team = null, status = null } = args;
  const all = [...(await source.loadServices()).values()];
  if (status !== null && !["draft", "published", "deprecated"].includes(status)) {
    throw new Error(`Unknown status ${pyRepr(status)}. A service is draft, published or deprecated.`);
  }
  // A filter that matches nothing is nearly always a mistyped name.
  const named = (key: "domain" | "owner", value: string, what: string, lister: string) => {
    const inUse = new Set(all.map((s) => String(s.manifest[key] ?? "")).filter(Boolean));
    if (!inUse.has(value)) throw new Error(noSuch(`service with ${what}`, value, inUse, `In use`, lister));
  };
  if (domain !== null) named("domain", domain, "the domain", "list_domains");
  if (team !== null) named("owner", team, "the owner", "list_teams");
  const limit = Math.max(1, Math.min(args.limit ?? SERVICES_PAGE, SERVICES_PAGE_MAX));
  const offset = Math.max(0, args.offset ?? 0);
  const matching = all.filter(
    (s) =>
      (domain === null || s.manifest.domain === domain) &&
      (team === null || s.manifest.owner === team) &&
      (status === null || lifecycle(s.manifest).status === status),
  );
  const out: object[] = [];
  for (const svc of matching.slice(offset, offset + limit)) {
    const m = svc.manifest;
    out.push({
      name: svc.name,
      title: m.title ?? svc.name,
      domain: m.domain ?? "",
      owner: m.owner ?? "",
      version: m.version != null ? String(m.version) : null,
      ...lifecycle(m),
      summary: summaryOf(m.summary),
      artifact_count: artifacts(svc).length,
    });
  }
  // The same envelope as every list: what is here, of how many, and
  // where the next page starts.
  const next = offset + out.length;
  const more = next < matching.length;
  return {
    services: out,
    total: matching.length,
    returned: out.length,
    truncated: more,
    ...(offset > 0 ? { offset } : {}),
    ...(more
      ? {
          next_offset: next,
          note:
            `These are ${out.length} of ${matching.length} services. Pass offset=${next} for the next, ` +
            "or narrow with domain=, team= or status=. get_system and list_domains describe the whole in less.",
        }
      : {}),
  };
}

export interface SloSummary {
  name: string;
  path: string;
  title: string;
  about: string;
  operations: string[];
  window: string;
  objectives: { title: string; target: number | null; op: string | null; value: number | null }[];
}

/** The service level objectives a service declares (OpenSLO), as what
 * each demands: of the service, or of the operations it names. */
export async function serviceSlos(source: SpecSource, svc: ServiceEntry): Promise<SloSummary[]> {
  const out: SloSummary[] = [];
  for (const a of artifacts(svc).filter((x) => x.kind === "slo")) {
    let doc: any;
    try {
      doc = await readYaml(source, svc, a.path);
    } catch (err) {
      skippable(source, err);
      continue;
    }
    const spec = doc?.spec ?? {};
    const label = doc?.metadata?.labels?.operation;
    const operations = label == null ? [] : (Array.isArray(label) ? label : [label]).map(String);
    const w = Array.isArray(spec.timeWindow) ? spec.timeWindow[0] ?? {} : {};
    out.push({
      name: String(doc?.metadata?.name ?? ""),
      path: a.path,
      title: String(doc?.metadata?.displayName ?? doc?.metadata?.name ?? ""),
      about: operations.length ? "operation" : "service",
      operations,
      window: w.duration ? `${w.duration} ${w.isRolling ? "rolling" : "calendar"}` : "",
      objectives: (Array.isArray(spec.objectives) ? spec.objectives : []).map((o: any) => ({
        title: String(o?.displayName ?? ""),
        target:
          typeof o?.target === "number"
            ? o.target
            : typeof o?.targetPercent === "number"
              ? Number((o.targetPercent / 100).toPrecision(12))
              : null,
        op: typeof o?.op === "string" ? o.op : null,
        value: typeof o?.value === "number" ? o.value : null,
      })),
    });
  }
  return out;
}

export async function getService(source: SpecSource, name: string): Promise<object> {
  const svc = await service(source, name);
  const m = svc.manifest;
  const slos = await serviceSlos(source, svc);
  const team = reach(await teamIndex(source), m.owner);
  const declared = typeof m.domain === "string" ? (await domainIndex(source))?.get(m.domain) : undefined;
  const used = await usedBy(source, svc);
  const outside = (await externalList(source))
    .map((e) => ({
      external: e.name,
      title: e.title,
      consumes: e.channels.map((c) => c.address).filter((a) => ((m.consumes ?? []) as string[]).includes(a)),
      calls: externalCallsOf(m).filter((c) => c.external === e.name).map((c) => c.operation),
    }))
    .filter((e) => e.consumes.length || e.calls.length);
  return {
    name: svc.name,
    title: m.title ?? svc.name,
    domain: m.domain ?? "",
    owner: m.owner ?? "",
    version: m.version != null ? String(m.version) : null,
    ...lifecycle(m),
    summary: summaryOf(m.summary),
    // Where the code is, when the manifest says.
    ...(typeof m.implementationRepo === "string" && m.implementationRepo ? { implementation_repo: m.implementationRepo } : {}),
    team: team ?? null,
    in_domain: declared ? { name: declared.name, title: declared.title, owner: declared.owner } : null,
    produces: m.produces ?? [],
    consumes: m.consumes ?? [],
    // The HTTP operations it uses of other services, and who uses it.
    calls: callsOf(m),
    // What it takes from, and calls on, systems outside the suite.
    uses_external: outside,
    called_by: used.called_by,
    clients: used.clients,
    artifacts: artifacts(svc).map((a) => ({
      kind: a.kind,
      path: a.path,
      version: a.version ?? null,
      gated: isGated(a),
      summary: summaryOf(a.summary),
    })),
    slos,
  };
}

// --------------------------------------------------------------------------
// Teams
// --------------------------------------------------------------------------

export interface Team {
  name: string;
  title: string;
  summary: string;
  contacts: { kind: string; address: string; url?: string }[];
  links: { title: string; url: string }[];
}

/** The teams the suite declares, by name; null when it has no teams.yaml. */
export async function teamIndex(source: SpecSource): Promise<Map<string, Team> | null> {
  const doc = await source.loadTeams();
  if (doc === null) return null;
  const out = new Map<string, Team>();
  for (const raw of Array.isArray(doc.teams) ? (doc.teams as Record<string, any>[]) : []) {
    if (typeof raw?.name !== "string") continue;
    out.set(raw.name, {
      name: raw.name,
      title: typeof raw.title === "string" ? raw.title : raw.name,
      summary: summaryOf(raw.summary),
      contacts: (Array.isArray(raw.contacts) ? raw.contacts : [])
        .filter((c: any) => c && typeof c.kind === "string" && c.address != null)
        .map((c: any) => ({
          kind: c.kind,
          address: String(c.address),
          ...(typeof c.url === "string" && /^https?:\/\//.test(c.url) ? { url: c.url } : {}),
        })),
      links: (Array.isArray(raw.links) ? raw.links : [])
        .filter((l: any) => l && typeof l.title === "string" && typeof l.url === "string")
        .map((l: any) => ({ title: l.title, url: l.url })),
    });
  }
  return out;
}

/** Who to talk to about a service: its owning team and how it is reached.
 * Undefined when the suite declares no teams or the owner is not one. */
export function reach(
  teams: Map<string, Team> | null,
  owner: unknown,
): { name: string; title: string; contacts: Team["contacts"] } | undefined {
  const team = typeof owner === "string" ? teams?.get(owner) : undefined;
  return team ? { name: team.name, title: team.title, contacts: team.contacts } : undefined;
}

/** For each named service, the team to talk to about it. Empty when the
 * suite declares no teams. */
export async function talkTo(
  source: SpecSource,
  names: string[],
  clientNames: string[] = [],
): Promise<Record<string, unknown>[]> {
  const teams = await teamIndex(source);
  if (teams === null) return [];
  const services = await source.loadServices();
  const out: Record<string, unknown>[] = [];
  for (const name of names) {
    const team = reach(teams, services.get(name)?.manifest.owner);
    if (team) out.push({ service: name, team });
  }
  if (clientNames.length) {
    const clients = await clientIndex(source);
    for (const name of clientNames) {
      const client = clients.get(name);
      const team = reach(teams, client?.owner);
      if (client && team) {
        out.push({
          client: name,
          ...(client.external ? { external: true } : {}),
          team,
        });
      }
    }
  }
  return out;
}

// --------------------------------------------------------------------------
// Clients, and who calls what
// --------------------------------------------------------------------------

export interface Call {
  service: string;
  operation: string;
}

/** Something that uses the system and publishes nothing: a UI, a
 * partner's integration, a report, a job. */
export interface Client {
  name: string;
  title: string;
  /** Its own version, when it has one: released as `<name>/v<version>`. */
  version: string | null;
  type: string;
  external: boolean;
  owner: string;
  domain: string;
  summary: string;
  calls: Call[];
  consumes: string[];
  reads: { service: string; path: string }[];
  journeys: Journey[];
}

/** A client's journey: a feature file of its own, crossing the services
 * it calls. */
export interface Journey {
  path: string;
  version: string | null;
  summary: string;
  /** The feature file; null when the manifest lists one that is not there. */
  text: string | null;
  scenarios: { name: string; operations: string[] }[];
}

function journeysOf(raw: Record<string, any>): Journey[] {
  const files = (raw.journey_files ?? {}) as Record<string, string>;
  return (Array.isArray(raw.journeys) ? raw.journeys : [])
    .filter((j: any) => j && str(j.path))
    .map((j: any) => {
      const text = typeof files[j.path] === "string" ? files[j.path] : null;
      return {
        path: j.path,
        version: j.version != null ? String(j.version) : null,
        summary: summaryOf(j.summary),
        text,
        scenarios: text === null ? [] : splitGherkin(text).scenarios.map((s) => ({ name: s.name, operations: s.operations })),
      };
    });
}

const str = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

/** A manifest's `calls`, tolerant of a half-written list. */
export function callsOf(manifest: Record<string, unknown>): Call[] {
  return (Array.isArray(manifest.calls) ? manifest.calls : [])
    .filter((c: any) => c && str(c.service) && str(c.operation))
    .map((c: any) => ({ service: c.service, operation: c.operation }));
}

/** A system outside the suite, as its external.yaml declares it. */
export interface External {
  name: string;
  title: string;
  owner: string;
  summary: string;
  contact: string;
  channels: { address: string; summary: string }[];
  operations: { id: string; summary: string }[];
}

/** The external systems the suite declares, tolerant of a half-written one. */
export async function externalList(source: SpecSource): Promise<External[]> {
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []) as Record<string, unknown>[];
  return ((await source.loadExternals()) as Record<string, any>[]).map((raw) => ({
    name: String(raw.name),
    title: str(raw.title) ? raw.title : String(raw.name),
    owner: str(raw.owner) ? raw.owner : "",
    summary: summaryOf(raw.summary),
    contact: str(raw.contact) ? raw.contact : "",
    channels: list(raw.channels)
      .filter((c) => str(c.address))
      .map((c) => ({ address: String(c.address), summary: summaryOf(c.summary) })),
    operations: list(raw.operations)
      .filter((o) => str(o.id))
      .map((o) => ({ id: String(o.id), summary: summaryOf(o.summary) })),
  }));
}

/** A manifest's calls on external systems. */
export function externalCallsOf(manifest: Record<string, unknown>): { external: string; operation: string }[] {
  return (Array.isArray(manifest.calls) ? manifest.calls : [])
    .filter((c: any) => c && str(c.external) && !str(c.service) && str(c.operation))
    .map((c: any) => ({ external: c.external, operation: c.operation }));
}

/** The clients the suite declares, by name. */
export async function clientIndex(source: SpecSource): Promise<Map<string, Client>> {
  const out = new Map<string, Client>();
  for (const raw of (await source.loadClients()) as Record<string, any>[]) {
    if (!str(raw.name)) continue;
    out.set(raw.name, {
      name: raw.name,
      title: str(raw.title) ? raw.title : raw.name,
      version: raw.version != null ? String(raw.version) : null,
      type: str(raw.type) ? raw.type : "",
      external: raw.external === true,
      owner: str(raw.owner) ? raw.owner : "",
      domain: str(raw.domain) ? raw.domain : "",
      summary: summaryOf(raw.summary),
      calls: callsOf(raw),
      consumes: (Array.isArray(raw.consumes) ? raw.consumes : []).filter(str),
      reads: (Array.isArray(raw.reads) ? raw.reads : [])
        .filter((r: any) => r && str(r.service) && str(r.path))
        .map((r: any) => ({ service: r.service, path: r.path })),
      journeys: journeysOf(raw),
    });
  }
  return out;
}

/** The journeys that take an operation: scenarios tagged with it, in
 * clients that say they call it on that service. */
export async function journeysTaking(
  source: SpecSource,
  service: string,
  operation: string,
): Promise<{ client: string; path: string; scenarios: string[] }[]> {
  const out: { client: string; path: string; scenarios: string[] }[] = [];
  for (const client of (await clientIndex(source)).values()) {
    if (!client.calls.some((c) => c.service === service && c.operation === operation)) continue;
    for (const j of client.journeys) {
      const scenarios = j.scenarios.filter((s) => s.operations.includes(operation)).map((s) => s.name);
      if (scenarios.length) out.push({ client: client.name, path: j.path, scenarios });
    }
  }
  return out;
}

/** Who calls one HTTP operation: the services and the clients that say so. */
export async function callersOf(
  source: SpecSource,
  service: string,
  operation: string,
): Promise<{ services: string[]; clients: string[] }> {
  const hit = (calls: Call[]) => calls.some((c) => c.service === service && c.operation === operation);
  return {
    services: pySorted(
      [...(await source.loadServices()).values()].filter((s) => hit(callsOf(s.manifest))).map((s) => s.name),
    ),
    clients: pySorted([...(await clientIndex(source)).values()].filter((c) => hit(c.calls)).map((c) => c.name)),
  };
}

/** The clients that read a channel. */
export async function clientsConsuming(source: SpecSource, address: string): Promise<string[]> {
  return pySorted([...(await clientIndex(source)).values()].filter((c) => c.consumes.includes(address)).map((c) => c.name));
}

/** What a service is used by, beyond its channels: who calls its
 * operations and which clients read its channels and data. */
export async function usedBy(
  source: SpecSource,
  svc: ServiceEntry,
): Promise<{ called_by: string[]; clients: string[] }> {
  const produces = (svc.manifest.produces ?? []) as string[];
  const called_by = pySorted(
    [...(await source.loadServices()).values()]
      .filter((s) => callsOf(s.manifest).some((c) => c.service === svc.name))
      .map((s) => s.name),
  );
  const clients = pySorted(
    [...(await clientIndex(source)).values()]
      .filter(
        (c) =>
          c.calls.some((x) => x.service === svc.name) ||
          c.reads.some((x) => x.service === svc.name) ||
          c.consumes.some((a) => produces.includes(a)),
      )
      .map((c) => c.name),
  );
  return { called_by, clients };
}

export async function listClients(source: SpecSource): Promise<object> {
  const clients = [...(await clientIndex(source)).values()];
  return {
    present: clients.length > 0,
    clients: clients.map((c) => ({
      name: c.name,
      title: c.title,
      version: c.version,
      type: c.type,
      ...(c.external ? { external: true } : {}),
      owner: c.owner,
      domain: c.domain,
      summary: c.summary,
      uses: pySorted(new Set([...c.calls.map((x) => x.service), ...c.reads.map((x) => x.service)])),
    })),
    ...(clients.length
      ? {}
      : {
          note:
            "This suite declares no clients (specs/<name>/client.yaml), so only services " +
            "are known to use its contracts. A UI or partner may still depend on them.",
        }),
  };
}

export async function getClient(source: SpecSource, wanted: string, journey: string | null = null): Promise<object> {
  const clients = await clientIndex(source);
  const name = spelled(wanted, clients.keys()) ?? wanted;
  const client = clients.get(name);
  if (!client) {
    const other = await otherKind(source, name, "client");
    if (other) throw new Error(other);
    throw new Error(noSuch("client", name, clients.keys(), "Clients", "list_clients"));
  }
  if (journey !== null) {
    const found = client.journeys.find((j) => j.path === journey);
    if (!found || found.text === null) {
      throw new Error(
        `No journey ${pyRepr(journey)} on ${pyRepr(name)}. Journeys: ${pyList(client.journeys.map((j) => j.path))}`,
      );
    }
    return {
      client: client.name,
      path: found.path,
      version: found.version,
      gated: true,
      authority: "requirement of record",
      summary: found.summary,
      scenarios: found.scenarios,
      gherkin: found.text,
      note:
        "A journey is what this client's users do, across the services it calls. It is gated: " +
        "changing it is a versioned change in the spec repo. What each operation promises is in " +
        "its service's feature files (get_acceptance_criteria).",
    };
  }
  const team = reach(await teamIndex(source), client.owner);
  const services = [...(await source.loadServices()).values()];
  const from = (address: string) =>
    pySorted(services.filter((s) => ((s.manifest.produces ?? []) as string[]).includes(address)).map((s) => s.name));
  const dependsOn = pySorted(
    new Set(
      [
        ...client.calls.map((c) => c.service),
        ...client.reads.map((r) => r.service),
        ...client.consumes.flatMap(from),
      ],
    ),
  );
  const talk = await talkTo(source, dependsOn);
  return {
    name: client.name,
    title: client.title,
    // Its release is <name>/v<version>; null when it is not released.
    version: client.version,
    type: client.type,
    external: client.external,
    owner: client.owner,
    domain: client.domain,
    summary: client.summary,
    team: team ?? null,
    calls: client.calls,
    consumes: client.consumes.map((address) => ({ address, produced_by: from(address) })),
    reads: client.reads,
    // Its journeys, by scenario; get_client(client, journey=path) gives one in full.
    journeys: client.journeys.map((j) => ({
      path: j.path,
      version: j.version,
      summary: j.summary,
      scenarios: j.scenarios,
    })),
    depends_on: dependsOn,
    // The teams behind what it uses: who it hears from when a contract changes.
    talk_to: talk,
    note:
      "A client publishes no contract. Everything it uses is listed here; a change to any of " +
      "it reaches this client." +
      (client.version
        ? ` It is released as ${client.name}/v${client.version}: its own repository pins its journeys by that tag.`
        : ""),
  };
}

const NO_TEAMS =
  "This suite has no teams.yaml, so a service's owner is a bare name. " +
  "list_services gives each service's owner.";

async function owned(source: SpecSource, team: string): Promise<string[]> {
  return pySorted([...(await source.loadServices()).values()].filter((s) => s.manifest.owner === team).map((s) => s.name));
}

export async function listTeams(source: SpecSource): Promise<object> {
  const teams = await teamIndex(source);
  if (teams === null) return { present: false, teams: [], note: NO_TEAMS };
  const out = [];
  for (const team of teams.values()) {
    out.push({
      name: team.name,
      title: team.title,
      summary: team.summary,
      contacts: team.contacts,
      services: await owned(source, team.name),
    });
  }
  return { present: true, teams: out };
}

export async function getTeam(source: SpecSource, wanted: string): Promise<object> {
  const teams = await teamIndex(source);
  if (teams === null) throw new Error(NO_TEAMS);
  const name = spelled(wanted, teams.keys()) ?? wanted;
  const team = teams.get(name);
  if (!team) {
    const other = await otherKind(source, name, "team");
    if (other) throw new Error(other);
    throw new Error(noSuch("team", name, teams.keys(), "Teams", "list_teams"));
  }
  const services = await source.loadServices();
  const mine = [...services.values()].filter((s) => s.manifest.owner === team.name);
  const produces = pySorted(new Set(mine.flatMap((s) => (s.manifest.produces ?? []) as string[])));
  const consumes = pySorted(new Set(mine.flatMap((s) => (s.manifest.consumes ?? []) as string[])));
  // The teams this one shares a channel with, and which way it flows.
  const others = [...services.values()].filter((s) => s.manifest.owner !== team.name);
  const neighbours = (theirs: "produces" | "consumes", ours: string[]) =>
    pySorted(
      new Set(
        others
          .filter((s) => ((s.manifest[theirs] ?? []) as string[]).some((a) => ours.includes(a)))
          .map((s) => String(s.manifest.owner ?? ""))
          .filter(Boolean),
      ),
    );
  const ownedClients = pySorted([...(await clientIndex(source)).values()].filter((c) => c.owner === team.name).map((c) => c.name));
  const managed = pySorted((await externalList(source)).filter((e) => e.owner === team.name).map((e) => e.name));
  return {
    ...team,
    services: mine.map((s) => ({
      name: s.name,
      title: s.manifest.title ?? s.name,
      version: s.manifest.version != null ? String(s.manifest.version) : null,
      ...lifecycle(s.manifest),
    })),
    clients: ownedClients,
    // The systems outside the suite whose relationship this team manages.
    externals: managed,
    produces,
    consumes,
    // Who reads what this team publishes, and whose events it reads.
    consumed_by_teams: neighbours("consumes", produces),
    depends_on_teams: neighbours("produces", consumes),
  };
}

// --------------------------------------------------------------------------
// Domains
// --------------------------------------------------------------------------

export interface Domain {
  name: string;
  title: string;
  summary: string;
  owner: string;
}

/** The domains the suite declares, by name; null when it has no domains.yaml. */
export async function domainIndex(source: SpecSource): Promise<Map<string, Domain> | null> {
  const doc = await source.loadDomains();
  if (doc === null) return null;
  const out = new Map<string, Domain>();
  for (const raw of Array.isArray(doc.domains) ? (doc.domains as Record<string, any>[]) : []) {
    if (typeof raw?.name !== "string") continue;
    out.set(raw.name, {
      name: raw.name,
      title: typeof raw.title === "string" ? raw.title : raw.name,
      summary: summaryOf(raw.summary),
      owner: typeof raw.owner === "string" ? raw.owner : "",
    });
  }
  return out;
}

export interface Concept {
  domain: string;
  name: string;
  title: string;
  definition: string;
  /** The service that is its source of truth; null when external. */
  owner: string | null;
  external: boolean;
  identified_by: string | null;
  /** Full rule ids, `<domain>.<concept>.<rule>`, with their statements. */
  rules: { id: string; statement: string }[];
  terms: { name: string; definition: string }[];
  relationships: { to: string; as: string }[];
  represented_by: Record<string, unknown>[];
}

/** Every concept the suite declares, in file then declared order. Lenient
 * where the lint is strict: what is malformed is left out. */
export async function conceptList(source: SpecSource): Promise<Concept[]> {
  const out: Concept[] = [];
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const list = (v: unknown): Record<string, any>[] =>
    Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : [];
  for (const [domain, doc] of await source.loadConcepts()) {
    for (const raw of list(doc.concepts)) {
      if (typeof raw.name !== "string") continue;
      out.push({
        domain,
        name: raw.name,
        title: str(raw.title) || raw.name,
        definition: summaryOf(raw.definition),
        owner: typeof raw.owner === "string" ? raw.owner : null,
        external: raw.external === true,
        identified_by: typeof raw.identified_by === "string" ? raw.identified_by : null,
        rules: list(raw.rules)
          .filter((r) => typeof r.id === "string")
          .map((r) => ({ id: `${domain}.${raw.name}.${r.id}`, statement: summaryOf(r.statement) })),
        terms: list(raw.terms)
          .filter((t) => typeof t.name === "string")
          .map((t) => ({ name: t.name, definition: summaryOf(t.definition) })),
        relationships: list(raw.relationships)
          .filter((r) => typeof r.to === "string")
          .map((r) => ({ to: r.to.includes("/") ? r.to : `${domain}/${r.to}`, as: str(r.as) })),
        represented_by: list(raw.represented_by),
      });
    }
  }
  return out;
}

/** A concept as the tools give it: what it is, whose it is, how it is
 * identified, its terms and its rules. */
export function conceptEntry(
  c: Concept,
  teams: Map<string, Team> | null,
  services: Map<string, ServiceEntry>,
): Record<string, unknown> {
  const team = c.owner ? reach(teams, services.get(c.owner)?.manifest.owner) : undefined;
  return {
    concept: `${c.domain}/${c.name}`,
    domain: c.domain,
    name: c.name,
    title: c.title,
    definition: c.definition,
    ...(c.external ? { external: true } : { owner: c.owner }),
    team: team ?? null,
    ...(c.identified_by ? { identified_by: c.identified_by } : {}),
    relationships: c.relationships,
    terms: c.terms,
    rules: c.rules,
    path: `concepts/${c.domain}.yaml`,
  };
}

const NO_DOMAINS =
  "This suite has no domains.yaml, so a service's domain is a bare label. " +
  "list_services gives each service's domain.";

export async function listDomains(source: SpecSource): Promise<object> {
  const domains = await domainIndex(source);
  if (domains === null) return { present: false, domains: [], note: NO_DOMAINS };
  const services = [...(await source.loadServices()).values()];
  return {
    present: true,
    domains: [...domains.values()].map((d) => ({
      ...d,
      services: pySorted(services.filter((s) => s.manifest.domain === d.name).map((s) => s.name)),
    })),
  };
}

export async function getDomain(source: SpecSource, wanted: string): Promise<object> {
  const domains = await domainIndex(source);
  if (domains === null) throw new Error(NO_DOMAINS);
  const name = spelled(wanted, domains.keys()) ?? wanted;
  const domain = domains.get(name);
  if (!domain) {
    const other = await otherKind(source, name, "domain");
    if (other) throw new Error(other);
    throw new Error(noSuch("domain", name, domains.keys(), "Domains", "list_domains"));
  }
  const all = [...(await source.loadServices()).values()];
  const inside = all.filter((s) => s.manifest.domain === domain.name);
  const outside = all.filter((s) => s.manifest.domain !== domain.name);
  const produces = pySorted(new Set(inside.flatMap((s) => (s.manifest.produces ?? []) as string[])));
  const consumes = pySorted(new Set(inside.flatMap((s) => (s.manifest.consumes ?? []) as string[])));
  // The domains on the far end of this one's channels, and which way.
  const neighbours = (theirs: "produces" | "consumes", ours: string[]) =>
    pySorted(
      new Set(
        outside
          .filter((s) => ((s.manifest[theirs] ?? []) as string[]).some((a) => ours.includes(a)))
          .map((s) => String(s.manifest.domain ?? ""))
          .filter(Boolean),
      ),
    );
  const team = reach(await teamIndex(source), domain.owner);
  const domainClients = pySorted([...(await clientIndex(source)).values()].filter((c) => c.domain === domain.name).map((c) => c.name));
  const concepts = (await conceptList(source)).filter((c) => c.domain === domain.name);
  return {
    ...domain,
    team: team ?? null,
    services: inside.map((s) => ({
      name: s.name,
      title: s.manifest.title ?? s.name,
      owner: s.manifest.owner ?? "",
      version: s.manifest.version != null ? String(s.manifest.version) : null,
      ...lifecycle(s.manifest),
    })),
    clients: domainClients,
    // The domain's own language, where it has a concepts file:
    // search_specs(kind="concept") gives each in full.
    concepts: concepts.map((c) => ({ name: c.name, title: c.title })),
    produces,
    consumes,
    // Who reads what this domain publishes, and whose events it reads.
    consumed_by_domains: neighbours("consumes", produces),
    depends_on_domains: neighbours("produces", consumes),
  };
}

const EXTERNALS_NOTE =
  "An external system is declared, not specified: it is not this suite's to change, so it has no version " +
  "and no contract of record here. What is listed is what the services use of it, and the team that manages the relationship.";

/** Every external system the suite declares, with who uses each part
 * and the team to talk to. */
async function externalsInUse(source: SpecSource): Promise<object[]> {
  const externals = await externalList(source);
  if (!externals.length) return [];
  const services = [...(await source.loadServices()).values()];
  const teams = await teamIndex(source);
  return externals.map((e) => {
    const team = reach(teams, e.owner);
    return {
      name: e.name,
      title: e.title,
      summary: e.summary,
      owner: e.owner,
      ...(e.contact ? { contact: e.contact } : {}),
      team: team ?? null,
      sends: e.channels.map((c) => ({
        address: c.address,
        summary: c.summary,
        consumed_by: pySorted(services.filter((s) => ((s.manifest.consumes ?? []) as string[]).includes(c.address)).map((s) => s.name)),
      })),
      offers: e.operations.map((o) => ({
        operation_id: o.id,
        summary: o.summary,
        called_by: pySorted(
          services
            .filter((s) => externalCallsOf(s.manifest).some((c) => c.external === e.name && c.operation === o.id))
            .map((s) => s.name),
        ),
      })),
    };
  });
}

export async function getSystem(source: SpecSource): Promise<object> {
  const system = await source.loadSystem();
  const services = await source.loadServices();
  const externals = await externalsInUse(source);
  const serving = await source.serving();
  if (system === null) {
    return {
      present: false,
      // A fetch holds one service and no system.yaml: that is not a suite without one.
      ...(serving.view === "pin"
        ? {
            note:
              "pins" in serving
                ? `This is the fetch of ${serving.pins.map((p) => p.release).join(", ")}, which holds those and not the suite's system.yaml.`
                : `This is the fetch of ${serving.release}, which holds that service and not the suite's system.yaml.`,
          }
        : {}),
      serving,
      service_count: services.size,
      externals,
      ...(externals.length ? { externals_note: EXTERNALS_NOTE } : {}),
      ...(serving.view === "pin" ? {} : { note: "This suite has no system.yaml. Use list_services for what it contains." }),
    };
  }
  return {
    present: true,
    name: system.name ?? null,
    title: system.title ?? null,
    // No longer part of the model (list_domains has the system's domains):
    // what an older system.yaml still says, until the next major drops the key.
    domain: system.domain ?? null,
    org: system.org ?? null,
    mcp: system.mcp ?? null,
    summary: summaryOf(system.summary),
    // Where these specs are read from, and the commit or release they are at.
    serving,
    service_count: services.size,
    externals,
    ...(externals.length ? { externals_note: EXTERNALS_NOTE } : {}),
  };
}

// --------------------------------------------------------------------------
// Artifact access
// --------------------------------------------------------------------------

export interface GetArtifactArgs {
  service: string;
  path: string;
  section?: string | null;
  max_bytes?: number;
}

export async function getArtifact(source: SpecSource, args: GetArtifactArgs): Promise<object> {
  const { service: serviceName, path, section = null, max_bytes = DEFAULT_MAX_BYTES } = args;
  const svc = await service(source, serviceName);
  const meta = artifactMeta(svc, path);
  const gated = isGated(meta);
  let text = await read(source, svc, path);
  if (section !== null && section !== undefined) {
    if (meta.kind === "feature") {
      throw new Error(
        "section selectors only apply to YAML artifacts; use " +
          "get_acceptance_criteria(scenario=...) for feature files",
      );
    }
    let doc: unknown;
    try {
      doc = parse(text);
    } catch (exc) {
      throw new Error(
        `${path} is not YAML; fetch it without section=: ${exc instanceof Error ? exc.message : exc}`,
      );
    }
    const node = resolvePointer(doc, section);
    text = stringify(node).replace(/\n+$/, "");
  }
  const { text: content, truncated, totalBytes } = bounded(text, max_bytes);
  const out: Record<string, unknown> = {
    service: svc.name,
    kind: meta.kind,
    path,
    version: meta.version ?? null,
    gated,
    authority: gated ? "contract of record" : "context, not binding",
    section: section ?? null,
    content,
    truncated,
    total_bytes: totalBytes,
  };
  if (truncated) {
    out.note =
      `Truncated at ${max_bytes} of ${totalBytes} bytes. Narrow with ` +
      "section= (e.g. '/components/messages/order_placed_v2', " +
      "'/paths/~1orders/post') or raise max_bytes.";
  }
  return out;
}

/** The contract major a file holds: the `v<N>` of its name, else the
 * major of its declared version. */
function contractMajor(a: ArtifactMeta): number {
  const named = /\.v(\d+)\.[a-z]+$/i.exec(a.path);
  if (named) return Number(named[1]);
  const major = Number(String(a.version ?? "").split(".")[0]);
  return Number.isFinite(major) ? major : 0;
}

function versionParts(a: ArtifactMeta): number[] {
  return String(a.version ?? "")
    .split(/[.+-]/)
    .slice(0, 3)
    .map((n) => (/^\d+$/.test(n) ? Number(n) : 0));
}

/** Newest first: by the major a file holds, then by its version. */
function newestFirst(a: ArtifactMeta, b: ArtifactMeta): number {
  if (contractMajor(a) !== contractMajor(b)) return contractMajor(b) - contractMajor(a);
  const [x, y] = [versionParts(a), versionParts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
  return 0;
}

export interface Chosen<T> {
  artifact: ArtifactMeta;
  value: T;
  /** The other contracts that declare the same name, newest first. */
  others: ArtifactMeta[];
}

/** One name can be declared by more than one contract of a service: a
 * file per live major is how a breaking change is made, and a schema's
 * name carries no version. Given `path`, that contract answers. Given
 * none, the newest live major does, and the answer says which other
 * files declare the name - never whichever file was read first. */
export function chooseContract<T>(
  candidates: [ArtifactMeta, T][],
  path: string | null | undefined,
  what: string,
): Chosen<T> | null {
  if (candidates.length === 0) return null;
  if (path !== null && path !== undefined) {
    const hit = candidates.find(([a]) => a.path === path);
    if (!hit) {
      throw new Error(
        `${what} is not declared in ${pyRepr(path)}. ` +
          `It is declared in: ${pyList(candidates.map(([a]) => a.path))}.`,
      );
    }
    return { artifact: hit[0], value: hit[1], others: candidates.filter((c) => c !== hit).map(([a]) => a) };
  }
  // An AsyncAPI message answers before an OpenAPI schema of the same name.
  const events = candidates.filter(([a]) => a.kind === "asyncapi");
  const ordered = [...(events.length ? events : candidates)].sort(([a], [b]) => newestFirst(a, b));
  const rest = candidates.filter((c) => !ordered.includes(c)).sort(([a], [b]) => newestFirst(a, b));
  return {
    artifact: ordered[0][0],
    value: ordered[0][1],
    others: [...ordered.slice(1), ...rest].map(([a]) => a),
  };
}

/** What an answer says when the name it gave is declared elsewhere too. */
export function alsoIn(chosen: Chosen<unknown>, explicit: boolean): Record<string, unknown> {
  if (chosen.others.length === 0) return {};
  return {
    also_in: chosen.others.map((a) => ({ path: a.path, version: a.version ?? null })),
    ...(explicit
      ? {}
      : {
          note:
            `This name is declared in ${chosen.others.length + 1} contracts of the service. ` +
            `This answer is from the newest, ${chosen.artifact.path}; pass path= for another.`,
        }),
  };
}

export async function getMessageSchema(
  source: SpecSource,
  serviceName: string,
  message?: string | null,
  path?: string | null,
): Promise<object> {
  const svc = await service(source, serviceName);
  const asyncapiMessages: [ArtifactMeta, string, Record<string, unknown>][] = [];
  const openapiSchemas: [ArtifactMeta, string, unknown][] = [];
  for (const a of artifacts(svc)) {
    if (a.kind === "asyncapi") {
      const doc = ((await readYaml(source, svc, a.path)) ?? {}) as Record<string, any>;
      for (const [name, body] of Object.entries(doc.components?.messages ?? {})) {
        asyncapiMessages.push([a, name, (body ?? {}) as Record<string, unknown>]);
      }
    } else if (a.kind === "openapi") {
      const doc = ((await readYaml(source, svc, a.path)) ?? {}) as Record<string, any>;
      for (const [name, body] of Object.entries(doc.components?.schemas ?? {})) {
        openapiSchemas.push([a, name, body]);
      }
    }
  }
  if (message === null || message === undefined) {
    return {
      service: svc.name,
      messages: asyncapiMessages.map(([a, name]) => ({
        name,
        path: a.path,
        version: a.version ?? null,
      })),
      schemas: openapiSchemas.map(([a, name]) => ({
        name,
        path: a.path,
        version: a.version ?? null,
      })),
    };
  }
  // The fields of the payload that mean a business concept, where the
  // suite declares any: pointers are into `payload`.
  const labelled = async (a: ArtifactMeta, at: string, payload: unknown) => {
    const doc = ((await readYaml(source, svc, a.path)) ?? {}) as Record<string, any>;
    const concepts = await conceptLabels(source, svc, doc, at, payload);
    return concepts.length ? { concepts } : {};
  };
  const explicit = path !== null && path !== undefined;
  const chosen = chooseContract<unknown>(
    [
      ...asyncapiMessages.filter(([, name]) => name === message).map(([a, , body]) => [a, body.payload ?? {}] as [ArtifactMeta, unknown]),
      ...openapiSchemas.filter(([, name]) => name === message).map(([a, , body]) => [a, body] as [ArtifactMeta, unknown]),
    ],
    path,
    `${pyRepr(message)} on service ${pyRepr(serviceName)}`,
  );
  if (chosen) {
    const a = chosen.artifact;
    const pool = a.kind === "asyncapi" ? "messages" : "schemas";
    return {
      service: svc.name,
      message,
      source: a.kind,
      path: a.path,
      version: a.version ?? null,
      // The other names an event goes by: its channel, its operation, its CloudEvents type.
      ...(a.kind === "asyncapi"
        ? { identifiers: identifiers((await eventsOf(source, svc)).filter((e) => e.message === message)) }
        : {}),
      payload: chosen.value,
      ...(await labelled(a, `/components/${pool}/${message}`, chosen.value)),
      ...alsoIn(chosen, explicit),
    };
  }
  const name = oneOf(await eventsOf(source, svc), message, "message", pyRepr(svc.name));
  if (name && name !== message) {
    return { asked_as: message, ...(await getMessageSchema(source, serviceName, name, path)) };
  }
  throw new Error(
    `No message or schema ${pyRepr(message)} on service ${pyRepr(serviceName)}. ` +
      `Messages: ${pyList(pySorted(asyncapiMessages.map(([, n]) => n)))}. ` +
      `Schemas: ${pyList(pySorted(openapiSchemas.map(([, n]) => n)))}.`,
  );
}

export interface AcceptanceCriteriaArgs {
  service: string;
  path?: string | null;
  scenario?: string | null;
  operation?: string | null;
  names_only?: boolean;
  max_bytes?: number;
}

export async function getAcceptanceCriteria(
  source: SpecSource,
  args: AcceptanceCriteriaArgs,
): Promise<object> {
  const {
    service: serviceName,
    path = null,
    operation = null,
    names_only = false,
    max_bytes = DEFAULT_MAX_BYTES,
  } = args;
  const byOperation = operation !== null && operation !== undefined;
  // With operation_id= and no scenario=, every scenario tagged with it matches.
  const scenario = args.scenario ?? (byOperation ? "" : null);
  const svc = await service(source, serviceName);
  let features = artifacts(svc).filter((a) => a.kind === "feature");
  if (features.length === 0) {
    throw new Error(`Service ${pyRepr(serviceName)} declares no feature files`);
  }
  if (path !== null && path !== undefined) {
    artifactMeta(svc, path); // throws listing declared artifacts if unknown
    features = features.filter((a) => a.path === path);
    if (features.length === 0) {
      const declared = artifacts(svc)
        .filter((a) => a.kind === "feature")
        .map((a) => a.path);
      throw new Error(`${pyRepr(path)} is not a feature file. Features: ${pyList(declared)}`);
    }
  }
  const out: {
    service: string;
    authority: string;
    truncated: boolean;
    features: Record<string, unknown>[];
    note?: string;
  } = {
    service: svc.name,
    authority: "binding — implement toward these, do not amend them",
    truncated: false,
    features: [],
  };
  let budget = max_bytes;
  for (const a of features) {
    const text = await read(source, svc, a.path);
    const summary = summaryOf(a.summary);
    const split = splitGherkin(text);
    const header = split.header;
    // operation_id= is exact: the scenarios tagged with it, no others.
    const scenarios = byOperation
      ? split.scenarios.filter((x) => x.operations.includes(operation!))
      : split.scenarios;
    // The scenario index, charged to the budget like everything else:
    // the names when they fit, else only their count. `extra` marks what
    // else the entry leaves out.
    const namesIndex = (extra: Record<string, unknown>): void => {
      const names = scenarios.map((s) => s.name);
      const size = names.reduce((sum, name) => sum + utf8Len(name), 0);
      if (size > budget) {
        out.truncated = true;
        out.features.push({ path: a.path, summary, scenario_count: names.length, names_omitted: true, ...extra });
      } else {
        budget -= size;
        out.features.push({ path: a.path, summary, scenarios: names, ...extra });
      }
    };
    if (names_only) {
      // Asked for one operation's, a feature with none of them is not listed.
      if (!byOperation || scenarios.length) namesIndex({});
      continue;
    }
    if (scenario !== null && scenario !== undefined) {
      const needle = scenario.toLowerCase();
      const hits = scenarios.filter((s) => s.name.toLowerCase().includes(needle));
      if (hits.length) {
        // Everything sent spends the budget: header, each Rule block (sent
        // once per file, however many matches share it), names and
        // bodies. What does not fit is flagged, never sent past max_bytes.
        const entry: Record<string, unknown> = { path: a.path, summary };
        const headerSize = utf8Len(header);
        if (headerSize > budget) {
          out.truncated = true;
          entry.header_omitted = true;
        } else {
          budget -= headerSize;
          entry.header = header;
        }
        const rules: string[] = [];
        const matched: Record<string, unknown>[] = [];
        let unlisted = 0;
        for (const s of hits) {
          const nameSize = utf8Len(s.name);
          const newRule = s.rule !== undefined && !rules.includes(s.rule);
          const bodySize = utf8Len(s.gherkin) + (newRule ? utf8Len(s.rule!) : 0);
          if (nameSize + bodySize <= budget) {
            budget -= nameSize + bodySize;
            const item: Record<string, unknown> = { name: s.name, gherkin: s.gherkin };
            if (s.operations.length) item.operations = s.operations;
            if (s.rule !== undefined) {
              if (newRule) rules.push(s.rule);
              item.rule_index = rules.indexOf(s.rule);
            }
            matched.push(item);
          } else if (nameSize <= budget) {
            budget -= nameSize;
            out.truncated = true;
            matched.push({ name: s.name, gherkin_omitted: true });
          } else {
            out.truncated = true;
            unlisted += 1;
          }
        }
        if (rules.length) entry.rules = rules;
        entry.matched = matched;
        if (unlisted) entry.unlisted_matches = unlisted;
        entry.total_scenarios = scenarios.length;
        out.features.push(entry);
      }
      continue;
    }
    if (byOperation) continue; // no scenario of this file is tagged with it
    if (utf8Len(text) > budget) {
      // The body does not fit: fall back to the scenario index, which
      // spends the budget too - the same rule names_only follows.
      out.truncated = true;
      namesIndex({ gherkin_omitted: true });
      continue;
    }
    budget -= utf8Len(text);
    out.features.push({ path: a.path, summary, gherkin: text });
  }
  if (byOperation && out.features.length === 0) {
    const tagged = new Set<string>();
    for (const a of features) {
      for (const x of splitGherkin(await read(source, svc, a.path)).scenarios) {
        for (const id of x.operations) tagged.add(id);
      }
    }
    throw new Error(
      `No scenario tagged @operation:${operation}` +
        (args.scenario ? ` matching ${pyRepr(args.scenario)}` : "") +
        `. Operations with scenarios: ${pyList(pySorted(tagged))}`,
    );
  }
  if (scenario !== null && scenario !== undefined && out.features.length === 0) {
    const names: string[] = [];
    for (const a of features) {
      const { scenarios } = splitGherkin(await read(source, svc, a.path));
      names.push(...scenarios.map((s) => s.name));
    }
    throw new Error(`No scenario matching ${pyRepr(scenario)}. Scenarios: ${pyList(names)}`);
  }
  if (out.truncated) {
    out.note =
      `Some Gherkin text or names omitted to stay under ${max_bytes} bytes ` +
      "(the budget counts the returned text - bodies, headers, rules, names - " +
      "not JSON framing). " +
      "Fetch narrowly with path= or scenario=, or raise max_bytes.";
  }
  return out;
}

// --------------------------------------------------------------------------
// Graph queries
// --------------------------------------------------------------------------

/** Every address the suite names: what its services produce and consume,
 * what its clients listen to, and what systems outside it send. */
async function addresses(source: SpecSource): Promise<Set<string>> {
  const out = new Set<string>();
  for (const svc of (await source.loadServices()).values()) {
    for (const a of [...((svc.manifest.produces ?? []) as string[]), ...((svc.manifest.consumes ?? []) as string[])]) out.add(a);
  }
  for (const client of (await clientIndex(source)).values()) for (const a of client.consumes) out.add(a);
  for (const e of await externalList(source)) for (const c of e.channels) out.add(c.address);
  return out;
}

export async function traceChannel(source: SpecSource, address: string): Promise<object> {
  const all = await source.loadServices();
  const known = await addresses(source);
  if (!known.has(address)) {
    // Asked by another of an event's names: a message, an operation's
    // id or a CloudEvents type. Only a miss reads the contracts for it.
    const found = new Set<string>();
    for (const svc of all.values()) {
      let events;
      try {
        events = await eventsOf(source, svc);
      } catch (err) {
        if (!skippable(source, err)) throw err;
        continue;
      }
      for (const e of eventsNamed(events, address)) if (e.address !== null) found.add(e.address);
    }
    if (found.size === 1) return { asked_as: address, ...(await traceChannel(source, [...found][0]!)) };
    if (found.size > 1) {
      throw new Error(`${pyRepr(address)} names ${found.size} channels: ${pyList(pySorted(found))}. Pass one of them.`);
    }
    throw new Error(noSuch("channel", address, known, "Channels", "list_channels"));
  }
  const producers: string[] = [];
  const consumers: string[] = [];
  for (const svc of all.values()) {
    if ((svc.manifest.produces ?? []).includes(address)) producers.push(svc.name);
    if ((svc.manifest.consumes ?? []).includes(address)) consumers.push(svc.name);
  }
  let note = "Changing this payload breaks the consumers listed above.";
  // What the event is called where it is declared: by whoever produces it.
  const named: Record<string, unknown>[] = [];
  for (const name of pySorted(producers)) {
    try {
      const events = (await eventsOf(source, all.get(name)!)).filter((e) => e.address === address);
      named.push(...events.map((e) => ({ service: e.service, ...identifiers([e])[0] })));
    } catch (err) {
      if (!skippable(source, err)) throw err;
    }
  }
  const clients = await clientsConsuming(source, address);
  if (clients.length && producers.length) note = "Changing this payload breaks the consumers and clients listed above.";
  // A channel no service produces may come from outside the suite.
  const sender = producers.length ? undefined : (await externalList(source)).find((e) => e.channels.some((c) => c.address === address));
  const senderTeam = sender ? reach(await teamIndex(source), sender.owner) : undefined;
  if (sender) {
    note =
      `${sender.title} sends this, and it is an external system: the payload is not this suite's to change, ` +
      "and no contract of record for it is held here. " +
      (senderTeam ? `${senderTeam.title} manages the relationship.` : "Its owner manages the relationship.");
  }
  // A fetch of one service cannot say who else uses a channel.
  const pin = await source.pinned();
  if (pin) {
    const visible = pin.several ? pin.several.map((p) => p.name).join(", ") : pin.service;
    note =
      `Only ${visible} ${pin.several ? "are" : "is"} visible here, so this is not who produces and consumes the channel: ` +
      "ask the suite itself (its hosted endpoint, or its repository) before changing the payload.";
  }
  const talk = await talkTo(source, pySorted(new Set([...producers, ...consumers])), clients);
  return {
    address,
    produced_by: pySorted(producers),
    ...(sender
      ? {
          sent_by_external: {
            name: sender.name,
            title: sender.title,
            owner: sender.owner,
            summary: sender.channels.find((c) => c.address === address)?.summary ?? "",
            team: senderTeam ?? null,
          },
        }
      : {}),
    consumed_by: pySorted(consumers),
    consumed_by_clients: clients,
    // The message, operation and CloudEvents type it is declared under.
    identifiers: named,
    // Who owns each end, and how they are reached.
    talk_to: talk,
    note,
  };
}

export interface SearchSpecsArgs {
  query: string;
  kind?: string | null;
  service?: string | null;
  limit?: number;
  offset?: number;
}

/** Lowercase, with camelCase humps and _ - . / separators turned into
 * spaces, so "order placed" meets `OrderPlaced`, `order_placed` and
 * `orders.placed.v2` alike. */
export function normalizeForSearch(text: string): string {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    // A question is asked with a question mark: "what is a badge?" names
    // the badge, not something called "badge?".
    .replace(/[_\-./?!]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** RFC 6901 pointer to the deepest YAML node that starts at or before
 * offset on its line - what get_artifact(section=...) takes. Null when
 * the text is not a YAML mapping document. */
export function pointerAt(text: string, offset: number): string | null {
  return pointerIn(yamlDocument(text), offset);
}

type YamlDocument = ReturnType<typeof parseDocument>;

/** The text as a YAML document with its positions, or null when it is
 * not one. Parsing is the cost of a pointer: do it once for a file. */
function yamlDocument(text: string): YamlDocument | null {
  try {
    const doc = parseDocument(text);
    return doc.errors.length ? null : doc;
  } catch {
    return null;
  }
}

function pointerIn(doc: YamlDocument | null, offset: number): string | null {
  if (doc === null) return null;
  const tokens: string[] = [];
  let node: unknown = doc.contents;
  for (;;) {
    let next: unknown = null;
    if (isMap(node)) {
      for (const pair of node.items) {
        const key = pair.key as { range?: [number, number, number] } | null;
        const value = pair.value as { range?: [number, number, number] } | null;
        const start = key?.range?.[0];
        const end = value?.range?.[2] ?? key?.range?.[2];
        if (start === undefined || end === undefined) continue;
        if (start <= offset && offset < Math.max(end, start + 1)) {
          tokens.push(String(isScalar(pair.key) ? pair.key.value : pair.key));
          next = pair.value;
          break;
        }
      }
    } else if (isSeq(node)) {
      node.items.forEach((item, i) => {
        const range = (item as { range?: [number, number, number] } | null)?.range;
        if (next === null && range && range[0] <= offset && offset < range[2]) {
          tokens.push(String(i));
          next = item;
        }
      });
    }
    if (next === null) break;
    node = next;
  }
  if (tokens.length === 0) return null;
  return "/" + tokens.map((t) => t.replaceAll("~", "~0").replaceAll("/", "~1")).join("/");
}

interface SearchHit {
  /** The service whose file it is; absent on a client's journey. */
  service?: string;
  client?: string;
  kind: string;
  path: string;
  line: number;
  text: string;
  score: number;
  pointer?: string | null;
  /** The tool that reads the file, where it is not a declared artifact. */
  see?: string;
}

/** A hit before it is ranked: where its pointer is to be found, should
 * it make the page. */
interface FoundHit extends SearchHit {
  at?: { text: string; offset: number };
}

export async function searchSpecs(source: SpecSource, args: SearchSpecsArgs, budget?: Budget): Promise<object> {
  const { query, kind = null, service: serviceName = null } = args;
  const asked = args.limit ?? 20;
  const limit = Math.max(1, Math.min(asked, 100));
  const offset = Math.max(0, args.offset ?? 0);
  if (!query || !query.trim()) {
    throw new Error("query must not be empty. Search for a message, field, channel or phrase.");
  }
  if (kind !== null && kind !== undefined && !SEARCH_KINDS.has(kind)) {
    throw new Error(`Unknown kind ${pyRepr(kind)}. Valid kinds: ${pyList(pySorted(SEARCH_KINDS))}`);
  }
  if (serviceName !== null && serviceName !== undefined) {
    await service(source, serviceName); // throws listing available services if unknown
  }
  const needle = query.trim().toLowerCase();
  const phrase = normalizeForSearch(query);
  const words = [...new Set(phrase.split(" ").filter(Boolean))];
  // Every word is looked for on every line: a query is a phrase, not a page.
  if (words.length > LIMITS.queryTerms) {
    throw new Error(
      `query has ${words.length} different words, and the most a search takes is ${LIMITS.queryTerms}. ` +
        "Search for a message, field, channel or phrase.",
    );
  }
  // "what is it" has only such words, and is searched for as it is.
  const meaning = words.filter((w) => !STOP_WORDS.has(w));
  const terms = meaning.length ? meaning : words;
  const ignored = meaning.length ? words.filter((w) => STOP_WORDS.has(w)) : [];
  // A term matches where a word starts with it ("order" finds orders and
  // order_placed), and a term of one or two letters only a whole word:
  // matched anywhere, "it" is in every title.
  const matchers = terms.map((t) => ({
    term: t,
    at: new RegExp(`(?:^| )${t.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}${t.length < 3 ? "(?: |$)" : ""}`),
  }));

  // Score: one point per distinct term on the line, plus a bonus for the
  // whole phrase and a bigger one for the query verbatim - so exact
  // matches lead and a line with every term beats one with some.
  const score = (line: string): number => {
    const norm = normalizeForSearch(line);
    let points = 0;
    for (const m of matchers) if (norm.includes(m.term) && m.at.test(norm)) points += 1;
    if (points === 0) return 0;
    if (terms.length > 1 && norm.includes(phrase)) points += terms.length;
    if (line.toLowerCase().includes(needle)) points += terms.length + 1;
    return points;
  };

  // A business concept the query names - by its name, title, identifier
  // or one of its terms - is the answer to "what is a ...?", and leads.
  const concepts: Record<string, unknown>[] = [];
  if (!kind || kind === "concept") {
    const teams = await teamIndex(source);
    const services = await source.loadServices();
    const scored = (await conceptList(source))
      .map((c) => {
        const words = new Set(
          [c.name, c.title, ...c.terms.map((t) => t.name)].flatMap((w) => normalizeForSearch(w).split(" ")),
        );
        // An identifier matches whole: "id" alone names every concept.
        const id = c.identified_by ? normalizeForSearch(c.identified_by) : "";
        const byId = id && ` ${phrase} `.includes(` ${id} `) ? id.split(" ").length : 0;
        return { c, points: Math.max(terms.filter((t) => words.has(t)).length, byId) };
      })
      .filter((x) => x.points > 0)
      .filter((x) => !serviceName || x.c.owner === serviceName)
      .sort((a, b) => b.points - a.points);
    for (const { c } of scored) concepts.push(conceptEntry(c, teams, services));
  }

  // What the query names that is not a service: a client, a team, a
  // domain, a system outside the suite. Each says which tool describes it.
  const entities: Record<string, unknown>[] = [];
  const hits: FoundHit[] = [];
  if (!serviceName) {
    // Named by the query: its words are in the name or title. Those the
    // most of them name are kept, so "commerce team" is one team and not
    // every team.
    const named = (what: string, see: string, e: { name: string; title: string; summary: string }) => {
      if (kind && kind !== what) return;
      const label = normalizeForSearch(`${e.name} ${e.title}`);
      const words = matchers.filter((m) => label.includes(m.term) && m.at.test(label)).length;
      if (words > 0) entities.push({ kind: what, name: e.name, title: e.title, summary: e.summary, see, words });
    };
    for (const c of (await clientIndex(source)).values()) {
      named("client", "get_client", c);
      // Its journeys are gated feature files of its own.
      if (kind && kind !== "client") continue;
      for (const j of c.journeys) {
        splitLines(j.text ?? "").forEach((line, i) => {
          const points = score(line);
          if (points === 0) return;
          hits.push({
            client: c.name,
            kind: "journey",
            path: j.path,
            line: i + 1,
            text: line.trim().slice(0, 200),
            score: points,
            see: "get_client",
          });
        });
      }
    }
    for (const t of ((await teamIndex(source)) ?? new Map<string, Team>()).values()) named("team", "get_team", t);
    for (const d of ((await domainIndex(source)) ?? new Map<string, Domain>()).values()) named("domain", "get_domain", d);
    for (const e of await externalList(source)) named("external", "get_system", e);
    const most = Math.max(0, ...entities.map((e) => e.words as number));
    entities.splice(0, entities.length, ...entities.filter((e) => e.words === most).map(({ words: _, ...e }) => e));
  }
  const ENTITY_KINDS = new Set(["concept", "client", "team", "domain", "external"]);
  for (const svc of (await source.loadServices()).values()) {
    if (kind && ENTITY_KINDS.has(kind)) break;
    if (serviceName && svc.name !== serviceName) continue;
    // Between services: a search over a large suite stops, not runs on.
    budget?.check();
    const files: { kind: string; path: string }[] = artifacts(svc).map((a) => ({
      kind: a.kind,
      path: a.path,
    }));
    files.push({ kind: "manifest", path: "service.yaml" });
    for (const f of files) {
      if (kind && f.kind !== kind) continue;
      let text: string;
      try {
        text =
          f.kind === "manifest"
            ? await source.readFile(svc, f.path)
            : await read(source, svc, f.path);
      } catch (err) {
        if (err instanceof ArtifactMissingError) continue;
        throw err;
      }
      const isYaml = /\.ya?ml$/.test(f.path);
      const lines = splitLines(text);
      let offset = 0;
      const offsets: number[] = [];
      for (const line of lines) {
        offsets.push(offset);
        offset += line.length + 1;
      }
      for (let i = 0; i < lines.length; i++) {
        const points = score(lines[i]);
        if (points === 0) continue;
        const hit: FoundHit = {
          service: svc.name,
          kind: f.kind,
          path: f.path,
          line: i + 1,
          text: lines[i].trim().slice(0, 200),
          score: points,
        };
        // A manifest is not a declared artifact: get_service describes it.
        if (f.kind === "manifest") hit.see = "get_service";
        else if (isYaml) {
          const indent = lines[i].length - lines[i].trimStart().length;
          hit.at = { text, offset: offsets[i] + indent };
        }
        hits.push(hit);
      }
    }
  }

  // Best score first; within a score, take services in turn so one
  // alphabetically early service cannot fill the whole page.
  const byScore = new Map<number, Map<string, FoundHit[]>>();
  for (const h of hits) {
    let queues = byScore.get(h.score);
    if (!queues) byScore.set(h.score, (queues = new Map()));
    const owner = h.service ?? `client ${h.client}`;
    const queue = queues.get(owner);
    if (queue) queue.push(h);
    else queues.set(owner, [h]);
  }
  const ranked: FoundHit[] = [];
  for (const points of [...byScore.keys()].sort((a, b) => b - a)) {
    const queues = [...byScore.get(points)!.values()];
    const longest = Math.max(...queues.map((q) => q.length));
    for (let turn = 0; turn < longest; turn++) {
      for (const q of queues) if (turn < q.length) ranked.push(q[turn]);
    }
  }
  // A pointer costs a parse of its file, so only the hits returned get
  // one, and a file is parsed once however many of them are in it.
  const documents = new Map<string, YamlDocument | null>();
  const page: SearchHit[] = ranked.slice(offset, offset + limit).map(({ at, ...hit }) => {
    if (!at) return hit;
    if (!documents.has(at.text)) documents.set(at.text, yamlDocument(at.text));
    return { ...hit, pointer: pointerIn(documents.get(at.text)!, at.offset) };
  });
  const next = offset + page.length;
  const truncated = next < hits.length;
  return {
    query,
    kind: kind ?? null,
    service: serviceName ?? null,
    terms,
    ...(ignored.length ? { ignored_words: ignored } : {}),
    // Only when the query names one, or concepts were asked for.
    ...(concepts.length || kind === "concept" ? { concepts } : {}),
    ...(entities.length || (kind && ENTITY_KINDS.has(kind) && kind !== "concept") ? { entities } : {}),
    hits: page,
    total_matches: hits.length,
    returned: page.length,
    truncated,
    ...(offset > 0 ? { offset } : {}),
    ...(truncated ? { next_offset: next } : {}),
    ...(asked !== limit ? { limit_note: `limit is 1 to 100: ${asked} was read as ${limit}.` } : {}),
  };
}

import data from '../data/specs.json';
import { compact, domainAnchor, sidebarFor } from './sidebar.mjs';

export interface SchemaRow {
  field: string;
  type: string;
  required: boolean;
  constraints: string;
  description?: string;
}

export interface Operation {
  op_id: string;
  kind: 'command' | 'query';
  method: string;
  path: string;
  summary: string;
  description: string;
  artifact_path: string;
  artifact_version: string | null;
  deprecated?: boolean;
  security?: string[];
  parameters: { name: string; in: string; type: string; required: boolean; description?: string }[];
  request_rows: SchemaRow[];
  responses: {
    status: string;
    description: string;
    content_type?: string | null;
    rows?: SchemaRow[];
    headers?: { name: string; type: string; required: boolean; description: string }[];
  }[];
  response_body: { status: string; rows: SchemaRow[] } | null;
  examples: { case: string; request: string | null; status: string | null; response: string | null }[];
}

export interface ChannelMessage {
  name: string;
  title: string;
  description?: string;
  content_type?: string | null;
  event_type: string | null;
  data_rows: SchemaRow[];
  envelope_rows: SchemaRow[];
}

export interface Channel {
  address: string;
  producer: string;
  producer_title: string;
  artifact_path: string;
  artifact_version: string | null;
  description: string;
  operation_id?: string;
  bindings?: string[];
  consumers: string[];
  sequence_mermaid: string;
  messages: ChannelMessage[];
  examples: { case: string; payload: string }[];
}

export type ChangeLevel = 'first' | 'breaking' | 'additive' | 'clarifying' | 'none';

/** What a release did to one artifact: its version step, and the
 * operations, fields, columns or scenarios that came, went or changed. */
export interface ArtifactChange {
  kind: Artifact['kind'];
  path: string;
  from: string | null;
  /** null: the artifact was retired in this release. */
  to: string | null;
  level: ChangeLevel;
  added: string[];
  removed: string[];
  changed: string[];
}

export interface Release {
  version: string;
  date: string | null;
  unreleased: boolean;
  tag?: string;
  sha?: string;
  level?: ChangeLevel;
  changes?: ArtifactChange[];
  commits: string[];
}

export interface ArtifactRelease {
  version: string;
  date: string | null;
  service_version: string;
  /** What the version held: its named elements, and for a feature a
   * digest of each scenario's steps. Absent for versions read before
   * the file existed at its path. */
  elements?: string[];
  digests?: Record<string, string>;
  /** An event contract's channels, each with the fields it carries. */
  channels?: Record<string, string[]>;
}

/** What a contract says about itself: title, servers, how to sign in. */
export interface ContractAbout {
  title: string;
  description: string;
  spec: string;
  content_type: string | null;
  contact: string[];
  servers: { name: string | null; url: string; protocol: string | null; description: string }[];
  security_schemes: { name: string; type: string; in: string | null; description: string }[];
}

export interface Artifact {
  kind: 'openapi' | 'asyncapi' | 'data-contract' | 'feature' | 'slo' | 'doc';
  path: string;
  stem: string;
  version: string | null;
  gated: boolean;
  summary: string;
  history: ArtifactRelease[];
  /** The working copy's elements, when it is ahead of the last release. */
  unreleased?: { elements: string[]; digests?: Record<string, string> };
  odcs?: Record<string, any>;
  er_mermaid?: string;
  about?: ContractAbout;
  text?: string;
  feature?: Feature;
  slo?: Slo;
  label?: string;
}

/** A service level objective (OpenSLO), as `sysspec catalog data` reads it. */
export interface Slo {
  name: string;
  title: string;
  description: string;
  operations: string[];
  indicator: 'ratio' | 'threshold' | 'reference';
  window: string;
  budgeting_method: string;
  objectives: { title: string; target: number | null; op: string | null; value: number | null }[];
}

export interface GherkinStep {
  keyword?: string;
  phase?: 'given' | 'when' | 'then';
  text?: string;
  table?: string[][];
  heading?: string;
  comment?: string;
  prose?: string;
}

export interface Feature {
  title: string;
  description: string[];
  background: GherkinStep[];
  scenarios: { title: string; operations: string[]; steps: GherkinStep[] }[];
}

export interface Service {
  name: string;
  title: string;
  version: string | null;
  /** draft: not released yet, cannot be pinned. deprecated: on its way out. */
  status: 'draft' | 'published' | 'deprecated';
  deprecation: string;
  /** The domain's title - what is shown. */
  domain: string;
  /** Its name in specs/domains.yaml, when the suite declares it there. */
  domain_name?: string;
  owner: string;
  summary: string;
  /** The HTTP operations it uses of other services. */
  calls?: { service: string; operation: string }[];
  /** And of systems outside the suite. */
  external_calls?: { external: string; operation: string }[];
  implementation_repo: string | null;
  artifacts: Artifact[];
  produces: string[];
  consumes: string[];
  operations: Operation[];
  data_products: { stem: string; title: string }[];
  channels: Channel[];
  changelog: Release[];
  latest_release: Release | null;
  ahead: boolean;
}

/** The suite's own annotation, from specs/system.yaml. Every field has
 * a neutral fallback, so a repo without that manifest still renders. */
export interface System {
  name: string | null;
  title: string;
  org: string | null;
  summary: string;
  /** Hosted MCP endpoint these specs answer questions on, if any. */
  mcp: string | null;
  /** Distinct service domains, derived - what the catalog groups by. */
  domains: string[];
}

export const system = (data as { system?: System }).system ?? {
  name: null,
  title: 'System specs',
  org: null,
  summary: '',
  mcp: null,
  domains: [],
};

export const services = data.services as Service[];

/** Something that uses the system and publishes nothing: a UI, a
 * partner's integration, a report, a job (specs/<name>/client.yaml). */
export interface Client {
  name: string;
  title: string;
  /** Its own version, when it has one: released as `<name>/v<version>`. */
  version?: string | null;
  type: string;
  external: boolean;
  owner: string;
  domain: string;
  domain_name?: string;
  summary: string;
  calls: { service: string; operation: string }[];
  consumes: string[];
  reads: { service: string; path: string }[];
  /** What its users do across the services it calls: gated feature files. */
  journeys?: {
    path: string;
    version: string | null;
    summary: string;
    scenarios: { name: string; operations: string[] }[];
  }[];
}

export const clients = ((data as { clients?: Client[] }).clients ?? []) as Client[];
export const clientHref = (name: string) => withBase(`/clients/${name}/`);
export const CLIENT_TYPES: Record<string, string> = {
  ui: 'User interface',
  partner: 'Partner integration',
  report: 'Report',
  job: 'Job',
};

/** A domain the suite declares in specs/domains.yaml: a business problem
 * area, the team that owns it and the services in it. */
export interface Domain {
  name: string;
  title: string;
  summary: string;
  /** The owning team's name. */
  owner: string;
  /** Names of the services in this domain. */
  services: string[];
}

/** Empty when the suite has no domains.yaml: a domain is then a label. */
export const domains = ((data as { domains?: Domain[] }).domains ?? []) as Domain[];
export const domainByName: Record<string, Domain> = Object.fromEntries(domains.map((d) => [d.name, d]));

/** A team the suite declares in specs/teams.yaml: who owns services, and
 * how it is reached. Teams, not people. */
export interface Team {
  name: string;
  title: string;
  summary: string;
  contacts: { kind: string; address: string }[];
  links: { title: string; url: string }[];
  /** Names of the services whose owner is this team. */
  services: string[];
}

/** Empty when the suite has no teams.yaml: an owner is then a bare name. */
export const teams = ((data as { teams?: Team[] }).teams ?? []) as Team[];
export const teamByName: Record<string, Team> = Object.fromEntries(teams.map((t) => [t.name, t]));
/** A system the suite depends on and does not specify: declared in
 * specs/<name>/external.yaml, with the services that use each part. */
export interface External {
  name: string;
  title: string;
  owner: string;
  summary: string;
  contact: string;
  channels: { address: string; summary: string; consumers: string[] }[];
  operations: { id: string; summary: string; callers: string[] }[];
  contracts: { path: string; source: string }[];
}
export const externals = ((data as { externals?: External[] }).externals ?? []) as External[];
export const externalByName: Record<string, External> = Object.fromEntries(externals.map((e) => [e.name, e]));
/** An external system's place on the page that lists them. */
export const externalHref = (name: string) => withBase(`/externals/#${name}`);
/** Channel address → the external system that sends it. */
export const externalSenders: Record<string, External> = Object.fromEntries(
  externals.flatMap((e) => e.channels.map((c) => [c.address, e])),
);

export const edges = data.edges as { from: string; channel: string; to: string }[];
export const unconsumed = data.unconsumed as { channel: string; producer: string }[];

/** What the suite still has of the text it was scaffolded with: the
 * home page says so, and none of it is shown as the suite's own words. */
/** What contracts that were brought in as they stood still owe the
 * suite's rules, by service. */
export const owed = ((data as { owed?: { service: string; contract: string; says: string[] }[] }).owed ?? []);

export const unfilled = ((data as { unfilled?: { file: string; what: string; wants: string }[] }).unfilled ?? []);

/** Deterministic heading id for a channel address or stem (dots → dashes). */
export const anchor = (address: string) => address.replaceAll('.', '-');

/** Deterministic heading id from arbitrary text (titles, versions). */
export const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** address → producing service, across the whole suite. */
export const channelProducers: Record<string, Service> = Object.fromEntries(
  services.flatMap((s) => s.channels.map((c) => [c.address, s])),
);

export const serviceByName: Record<string, Service> = Object.fromEntries(
  services.map((s) => [s.name, s]),
);

/** Reading order for a service's artifacts: contract → events → data → criteria → service levels → context. */
export const KIND_ORDER: Artifact['kind'][] = [
  'openapi',
  'asyncapi',
  'data-contract',
  'feature',
  'slo',
  'doc',
];

export const KIND_LABELS: Record<Artifact['kind'], string> = {
  openapi: 'API Contract',
  asyncapi: 'Events',
  'data-contract': 'Data',
  feature: 'Acceptance criteria',
  slo: 'Service levels',
  doc: 'Context',
};

export const sortedArtifacts = (s: Service) =>
  [...s.artifacts].sort(
    (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind),
  );

/** Prefix a root-relative path with the configured base (GitHub Pages subpath). */
export const withBase = (path: string) =>
  `${import.meta.env.BASE_URL.replace(/\/$/, '')}${path}`;

export const domainHref = (name: string) => withBase(`/domains/${name}/`);

/** Past this many services the catalog lists domains before services:
 * in the sidebar, on the overview and in the graph. */
export const manyServices = compact(data);

/** The sidebar of a service's pages. A small suite's sidebar lists every
 * service on every page, so its pages use the site's; a large one lists
 * the service's pages only here. */
export const serviceSidebar = (name: string) => (manyServices ? sidebarFor(data, name) : undefined);

/** The services by the domain each names, in the order the sidebar has
 * them, with the id of the domain's heading on the services index. */
export const servicesByDomain: { label: string; name: string | null; id: string; services: Service[] }[] = (() => {
  const groups = new Map<string, { label: string; name: string | null; id: string; services: Service[] }>();
  for (const s of services) {
    const label = s.domain || 'No domain';
    if (!groups.has(label)) groups.set(label, { label, name: s.domain_name ?? null, id: domainAnchor(label), services: [] });
    groups.get(label)!.services.push(s);
  }
  return [...groups.values()].sort((a, b) => (a.label < b.label ? -1 : 1));
})();
export const teamHref = (name: string) => withBase(`/teams/${name}/`);

/** A contact as a link where its kind has one: mail for an email
 * address, the address itself when it is a URL, and the contact's own
 * `url` when it gives one. Slack and the like are otherwise shown as
 * text - a channel name is not a link without a workspace. */
export const contactHref = (c: { kind: string; address: string; url?: string }): string | null =>
  c.url
    ? c.url
    : /^https?:\/\//.test(c.address)
      ? c.address
      : c.kind === 'email' && c.address.includes('@')
        ? `mailto:${c.address}`
        : null;

/** The teams on the far end of a team's channels: who reads what it
 * publishes, and whose events it reads. */
export const teamNeighbours = (team: Team) => {
  const mine = services.filter((s) => s.owner === team.name);
  const others = services.filter((s) => s.owner !== team.name);
  const produces = [...new Set(mine.flatMap((s) => s.produces))].sort();
  const consumes = [...new Set(mine.flatMap((s) => s.consumes))].sort();
  const owners = (list: Service[]) => [...new Set(list.map((s) => s.owner).filter(Boolean))].sort();
  return {
    produces,
    consumes,
    readers: owners(others.filter((s) => s.consumes.some((a) => produces.includes(a)))),
    sources: owners(others.filter((s) => s.produces.some((a) => consumes.includes(a)))),
  };
};

/** URL of the raw artifact copied under public/ by `sysspec catalog data`. */
export const artifactUrl = (service: string, artifact: Artifact | { path: string }) =>
  withBase(`/specs/${service}/${artifact.path}`);

/** Rendered page for an artifact (features share one page per service). */
export const artifactPage = (service: string, artifact: Artifact) =>
  artifact.kind === 'feature'
    ? withBase(`/services/${service}/features/`)
    : artifact.kind === 'slo'
      ? withBase(`/services/${service}/slos/#${artifact.slo?.name ?? artifact.stem}`)
      : withBase(`/services/${service}/${artifact.stem}/`);

/** A channel's section on its producer's rendered AsyncAPI page. */
export const channelInContract = (address: string) => {
  const producer = channelProducers[address];
  if (!producer) return null;
  const channel = producer.channels.find((c) => c.address === address);
  const stem = channel?.artifact_path.split('/').pop()?.replace(/\.[^.]+$/, '');
  if (!stem) return withBase(`/services/${producer.name}/`);
  return withBase(`/services/${producer.name}/${stem}/#${anchor(address)}`);
};

/** Link target for a channel: its own page. */
export const channelHref = (address: string) =>
  channelProducers[address] ? withBase(`/channels/${slug(address)}/`) : null;

/** Every channel in the system, with the service that produces it. */
export const allChannels: Channel[] = services.flatMap((s) => s.channels);

/** What each release did to one channel: when it first appeared, and
 * every field that came or went since.
 * Told by the channel's address, so a message that was renamed is not a
 * change. Read from what each version of the producer's event contract
 * held: empty in a build without release tags. Newest first. */
export function channelHistory(c: Channel) {
  const out: { version: string; date: string | null; service_version: string; first: boolean; fields: number; added: string[]; removed: string[] }[] = [];
  const producer = serviceByName[c.producer];
  for (const artifact of producer?.artifacts.filter((a) => a.kind === 'asyncapi') ?? []) {
    let before: string[] | null = null;
    for (const r of [...artifact.history].reverse()) {
      const now = r.channels?.[c.address];
      if (!now) {
        // Not there in this version: gone, if it was there in the last.
        if (before) out.push({ version: r.version, date: r.date, service_version: r.service_version, first: false, fields: 0, added: [], removed: before });
        before = null;
        continue;
      }
      const was = before ?? [];
      const added = now.filter((e) => !was.includes(e));
      const removed = was.filter((e) => !now.includes(e));
      if (!before || added.length || removed.length) {
        out.push({ version: r.version, date: r.date, service_version: r.service_version, first: !before, fields: now.length, added: before ? added : [], removed });
      }
      before = now;
    }
  }
  return out.reverse();
}

/** Where an operation is rendered: its section of the OpenAPI page. */
export const operationHref = (service: Service, opId: string) => {
  const op = service.operations.find((o) => o.op_id === opId);
  if (!op) return null;
  const stem = op.artifact_path.split('/').pop()?.replace(/\.[^.]+$/, '');
  return withBase(`/services/${service.name}/${stem}/#${anchor(opId)}`);
};

/** A scenario's place on its service's acceptance criteria page. */
export const scenarioHref = (service: string, title: string) =>
  withBase(`/services/${service}/features/#${slug(title)}`);

/** Name -> where it is rendered, for every contract element a sentence
 * might name: operations, channels, the operations that publish on them,
 * and messages. What a scenario says becomes a way to the thing it says. */
export const elementLinks: Record<string, string> = (() => {
  const links: Record<string, string> = {};
  for (const s of services) {
    for (const o of s.operations) links[o.op_id] ??= operationHref(s, o.op_id)!;
    for (const c of s.channels) {
      const page = channelHref(c.address)!;
      links[c.address] ??= page;
      if (c.operation_id) links[c.operation_id] ??= page;
      for (const m of c.messages) links[m.name] ??= `${page}#${anchor(m.name)}`;
    }
  }
  return links;
})();

export interface ScenarioRef {
  service: string;
  service_title: string;
  title: string;
  href: string;
}

const scenarioRefs = (keep: (sc: Feature['scenarios'][number], s: Service) => boolean): ScenarioRef[] =>
  services.flatMap((s) =>
    s.artifacts
      .filter((a) => a.kind === 'feature' && a.feature)
      .flatMap((a) => a.feature!.scenarios.filter((sc) => keep(sc, s)))
      .map((sc) => ({ service: s.name, service_title: s.title, title: sc.title, href: scenarioHref(s.name, sc.title) })),
  );

/** The scenarios tagged `@operation:<id>` for one of a service's operations. */
export const scenariosProving = (service: string, opId: string): ScenarioRef[] =>
  scenarioRefs((sc, s) => s.name === service && sc.operations.includes(opId));

/** The scenarios, in any service, whose steps name one of these. */
export const scenariosNaming = (names: string[]): ScenarioRef[] =>
  scenarioRefs((sc) =>
    sc.steps.some((st) => {
      const text = st.text ?? '';
      return names.some((n) => new RegExp(`(^|[^\\w.-])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w-])`).test(text));
    }),
  );

export interface FieldUse {
  service: string;
  service_title: string;
  /** What carries it: an operation's request or response, a message, a table. */
  where: string;
  kind: 'request' | 'response' | 'event' | 'data';
  href: string;
  type: string;
  required: boolean;
}

/** Every attribute in the system by its name, and each place that
 * carries it. A nested field is indexed by its leaf: `lines[].sku` is
 * `sku`. Envelope attributes are left out - they are the transport's. */
export const fieldIndex: { name: string; uses: FieldUse[] }[] = (() => {
  const index = new Map<string, FieldUse[]>();
  const add = (field: string, use: FieldUse) => {
    const leaf = field.split('.').pop()!.replace(/\[\]$/, '');
    if (!leaf) return;
    index.set(leaf, [...(index.get(leaf) ?? []), use]);
  };
  for (const s of services) {
    const base = { service: s.name, service_title: s.title };
    for (const o of s.operations) {
      const href = operationHref(s, o.op_id)!;
      for (const r of o.request_rows) {
        add(r.field, { ...base, where: `${o.op_id} request`, kind: 'request', href, type: r.type, required: r.required });
      }
      for (const res of o.responses) {
        for (const r of res.rows ?? []) {
          add(r.field, { ...base, where: `${o.op_id} ${res.status}`, kind: 'response', href, type: r.type, required: r.required });
        }
      }
    }
    for (const c of s.channels) {
      for (const m of c.messages) {
        const href = `${channelHref(c.address)}#${anchor(m.name)}`;
        for (const r of m.data_rows) {
          add(r.field, { ...base, where: m.name, kind: 'event', href, type: r.type, required: r.required });
        }
      }
    }
    for (const a of s.artifacts.filter((x) => x.kind === 'data-contract')) {
      for (const table of a.odcs?.schema ?? []) {
        for (const p of table.properties ?? []) {
          if (!p?.name) continue;
          add(String(p.name), {
            ...base,
            where: `${table.name} (${a.odcs?.name ?? a.stem})`,
            kind: 'data',
            href: withBase(`/services/${s.name}/${a.stem}/`),
            type: String(p.logicalType ?? p.physicalType ?? ''),
            required: p.required === true,
          });
        }
      }
    }
  }
  return [...index.entries()]
    .map(([name, uses]) => ({ name, uses }))
    .sort((a, b) => a.name.localeCompare(b.name));
})();

/** The index in pages. A field's row lists every contract that carries
 * it, so a system of hundreds of services has an index of megabytes: a
 * page holds fields until their carriers pass this many. A small suite's
 * index is one page. */
const FIELD_PAGE_USES = 400;
export const fieldPages: { name: string; uses: FieldUse[] }[][] = (() => {
  const pages: { name: string; uses: FieldUse[] }[][] = [[]];
  let uses = 0;
  for (const f of fieldIndex) {
    if (uses > 0 && uses + f.uses.length > FIELD_PAGE_USES) {
      pages.push([]);
      uses = 0;
    }
    pages.at(-1)!.push(f);
    uses += f.uses.length;
  }
  return pages;
})();

/** The address of a page of the index: the first is /fields/. */
export const fieldsHref = (page: number) => withBase(page === 1 ? '/fields/' : `/fields/${page}/`);

const fieldPage = new Map(fieldPages.flatMap((fields, i) => fields.map((f) => [f.name, i + 1] as const)));

/** A field's row in the index, or null where it has none (an envelope
 * attribute, say). */
export const fieldHref = (field: string) => {
  const leaf = field.split('.').pop()!.replace(/\[\]$/, '');
  const page = fieldPage.get(leaf);
  return page ? `${fieldsHref(page)}#${slug(leaf)}` : null;
};

/** "On this page" for a data contract: the sections OdcsContract renders,
 * under the same conditions, so the list never names a missing one. */
export const odcsHeadings = (odcs: Record<string, any>) => {
  const description = odcs.description ?? {};
  const context = typeof odcs.context === 'string' ? { instructions: odcs.context } : odcs.context ?? {};
  const members = Array.isArray(odcs.team) ? odcs.team : odcs.team?.members ?? [];
  const sections: [unknown, string][] = [
    [description.purpose, 'Purpose'],
    [description.usage, 'Usage'],
    [description.limitations, 'Limitations'],
    [
      context.instructions || (context.verifiedStatements ?? []).length || (context.constraints ?? []).length,
      'Working with this data',
    ],
    [true, 'Schema'],
    [(odcs.slaProperties ?? []).length, 'SLA'],
    [members.length || (odcs.support ?? []).length, 'Ownership & support'],
  ];
  return sections.filter(([shown]) => shown).map(([, text]) => ({ depth: 2, slug: slug(text), text }));
};

// -- the change this build carries against its base ------------------------
// Present only when the specs differ from the base: `sysspec change`.

export interface ChangeDiff {
  added: string[];
  removed: string[];
  changed: string[];
}
export interface ChangeReach {
  team: string;
  title: string;
  contacts: { kind: string; address: string; url?: string }[];
}
export interface ChangeTouch extends ChangeDiff {
  kind: 'channel' | 'operation' | 'data';
  name: string;
}
export interface ChangeUser {
  kind: 'service' | 'client';
  name: string;
  title: string;
  talk_to?: ChangeReach;
  touched: ChangeTouch[];
  affected: boolean;
  additions_only: boolean;
  journeys?: { path: string; scenarios: string[] }[];
}
export interface ChangeReport {
  base: string;
  allowed?: boolean | null;
  gates?: { gate: string; ok: boolean | null; lines: string[] }[];
  services?: {
    name: string;
    title: string;
    status: string;
    talk_to?: ChangeReach;
    version_before: string | null;
    version_now: string | null;
    declared: string;
    artifacts: {
      path: string;
      kind: Artifact['kind'];
      state: 'new' | 'changed' | 'removed';
      version_before: string | null;
      version_now: string | null;
      compat?: string;
      diff: ChangeDiff;
    }[];
    reaches: ChangeUser[];
  }[];
  journeys?: {
    client: string;
    title: string;
    path: string;
    version_before: string | null;
    version_now: string | null;
    diff: ChangeDiff;
  }[];
  /** Clients whose own release moves, or whose list of what they use changed. */
  clients?: {
    client: string;
    title: string;
    version_before: string | null;
    version_now: string | null;
    uses: { added: string[]; removed: string[] };
  }[];
  rules?: { id: string; statement: string | null; scenarios: { path: string; scenario: string; what: string }[] }[];
  also_changed?: string[];
}
export const change = ((data as { change?: ChangeReport }).change ?? null) as ChangeReport | null;

export const LEVEL_LABELS: Record<ChangeLevel, string> = {
  first: 'first release',
  breaking: 'breaking',
  additive: 'additive',
  clarifying: 'clarifying',
  none: 'no change',
};

/** Every release of every service, newest first: the system's history. */
export const allReleases: { service: Service; release: Release }[] = services
  .flatMap((s) => s.changelog.filter((r) => !r.unreleased).map((release) => ({ service: s, release })))
  .sort(
    (a, b) =>
      (b.release.date ?? '').localeCompare(a.release.date ?? '') ||
      a.service.name.localeCompare(b.service.name),
  );

/** A release's entry on its service's changelog page. */
export const releaseHref = (service: string, version: string) =>
  withBase(`/services/${service}/changelog/#${slug(`v${version}`)}`);

/** Who a breaking release of a service reaches: the consumers of what it
 * publishes. */
export const consumersOf = (service: Service): Service[] => {
  const names = new Set(service.channels.flatMap((c) => c.consumers));
  return services.filter((s) => names.has(s.name));
};

/** What the system graph draws, and what its panel and its table say:
 * one shape for both pages that show it. */
export const graphServices = services.map((s) => ({
  name: s.name,
  title: s.title,
  domain: s.domain,
  version: s.version,
  owner: s.owner ?? null,
  summary: s.summary ?? '',
  operations: s.operations.map((o) => ({ op_id: o.op_id, method: o.method, path: o.path })),
  data_products: s.data_products,
}));

export const graphChannels = allChannels.map((c) => ({
  address: c.address,
  messages: c.messages.map((m) => m.name),
}));

/** The declared clients, as the graph draws them: one node each, an
 * arrow to every service it uses. */
export const graphClients = clients.map((c) => ({
  name: c.name,
  title: c.title,
  type: CLIENT_TYPES[c.type] ?? c.type,
  external: c.external,
  owner: c.owner,
  summary: c.summary,
  uses: [...new Set([...c.calls.map((x) => x.service), ...c.reads.map((x) => x.service)])].map((service) => ({
    service,
    operations: c.calls.filter((x) => x.service === service).map((x) => x.operation),
    reads: c.reads.filter((x) => x.service === service).map((x) => x.path),
  })),
  consumes: c.consumes,
}));

/** One service calling another's HTTP operations: caller, callee, which. */
export const graphCalls = services.flatMap((s) =>
  [...new Set((s.calls ?? []).map((c) => c.service))].map((to) => ({
    from: s.name,
    to,
    operations: (s.calls ?? []).filter((c) => c.service === to).map((c) => c.operation),
  })),
);

/** The external systems, as the graph draws them: one node each, an
 * arrow to every service that takes what it sends and from every
 * service that calls it. */
export const graphExternals = externals.map((e) => ({
  name: e.name,
  title: e.title,
  owner: e.owner,
  summary: e.summary,
  sends: e.channels.filter((c) => c.consumers.length).map((c) => ({ channel: c.address, to: c.consumers })),
  called: e.operations.filter((o) => o.callers.length).map((o) => ({ operation: o.id, by: o.callers })),
}));

/** The whole graph's data, as the overview's graph takes it. */
export const graphData = () => ({
  services: graphServices,
  ...(graphExternals.length ? { externals: graphExternals } : {}),
  clients: graphClients,
  calls: graphCalls,
  channels: graphChannels,
  edges,
  unconsumed,
});

/** Every domain a service names, sorted: the order the graph colours
 * them in, the same on every page. */
export const graphDomains = [...new Set(services.map((s) => s.domain).filter(Boolean))].sort();

/** What the graph of one service draws, and no more: the service, the
 * services it shares a channel or a call with, the clients that use it,
 * and what their panels say. The whole system's graph in every service's
 * page made the site grow with the square of the suite. */
export function graphAround(name: string) {
  const touches = (e: { from: string; to: string }) => e.from === name || e.to === name;
  const calls = graphCalls.filter(touches);
  const near = new Set([name, ...[...edges.filter(touches), ...calls].flatMap((e) => [e.from, e.to])]);
  // A neighbour's panel lists every channel it publishes and listens to.
  const around = edges.filter((e) => near.has(e.from) || near.has(e.to));
  const lonely = unconsumed.filter((u) => near.has(u.producer));
  const using = graphClients.filter((c) => c.uses.some((u) => u.service === name));
  // The external systems it takes from or calls, with only its own arrows.
  const outside = graphExternals
    .map((e) => ({
      ...e,
      sends: e.sends.filter((s) => s.to.includes(name)).map((s) => ({ ...s, to: [name] })),
      called: e.called.filter((c) => c.by.includes(name)).map((c) => ({ ...c, by: [name] })),
    }))
    .filter((e) => e.sends.length || e.called.length);
  const drawn = new Set([...edges.filter(touches).map((e) => e.channel), ...lonely.filter((u) => u.producer === name).map((u) => u.channel)]);
  return {
    services: graphServices.filter((s) => near.has(s.name)),
    ...(outside.length ? { externals: outside } : {}),
    clients: using,
    calls,
    channels: graphChannels.filter((c) => drawn.has(c.address)),
    edges: around,
    unconsumed: lonely,
    domains: graphDomains,
    titles: Object.fromEntries(
      using
        .flatMap((c) => c.uses.map((u) => u.service))
        .filter((s) => !near.has(s))
        .map((s) => [s, serviceByName[s]?.title ?? s]),
    ),
    declaresClients: graphClients.length > 0,
  };
}

/** The graph as rows: every arrow it draws, for a reader who cannot use
 * the drawing. */
export const graphRows: { from: string; carries: string; to: string; kind: string }[] = [
  // With declared clients the rows name them; without, "Clients" stands
  // for whoever calls.
  ...(clients.length
    ? clients.flatMap((c) => [
        ...c.calls.map((x) => ({ from: c.title, carries: x.operation, to: serviceByName[x.service]?.title ?? x.service, kind: 'HTTP' })),
        ...c.reads.map((x) => ({ from: serviceByName[x.service]?.title ?? x.service, carries: x.path, to: c.title, kind: 'Data product' })),
        ...c.consumes.map((a) => ({ from: channelProducers[a]?.title ?? 'nobody', carries: a, to: c.title, kind: 'Event' })),
      ])
    : services.flatMap((s) =>
        s.operations.map((o) => ({ from: 'Clients', carries: `${o.method} ${o.path} (${o.op_id})`, to: s.title, kind: 'HTTP' })),
      )),
  ...graphCalls.flatMap((c) =>
    c.operations.map((op) => ({ from: serviceByName[c.from]?.title ?? c.from, carries: op, to: serviceByName[c.to]?.title ?? c.to, kind: 'HTTP' })),
  ),
  // What comes from, and goes to, systems outside the suite.
  ...externals.flatMap((e) => [
    ...e.channels.flatMap((c) =>
      c.consumers.map((to) => ({ from: `${e.title} (external)`, carries: c.address, to: serviceByName[to]?.title ?? to, kind: 'Event' })),
    ),
    ...e.operations.flatMap((o) =>
      o.callers.map((from) => ({ from: serviceByName[from]?.title ?? from, carries: o.id, to: `${e.title} (external)`, kind: 'HTTP' })),
    ),
  ]),
  ...edges.map((e) => ({
    from: services.find((s) => s.name === e.from)?.title ?? e.from,
    carries: e.channel,
    to: services.find((s) => s.name === e.to)?.title ?? e.to,
    kind: 'Event',
  })),
  ...unconsumed.map((u) => ({
    from: services.find((s) => s.name === u.producer)?.title ?? u.producer,
    carries: u.channel,
    to: 'no consumer yet',
    kind: 'Event',
  })),
  ...services.flatMap((s) =>
    s.data_products.map((d) => ({ from: s.title, carries: 'records', to: d.title, kind: 'Data product' })),
  ),
];

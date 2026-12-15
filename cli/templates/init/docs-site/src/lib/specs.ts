import data from '../data/specs.json';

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

export interface Release {
  version: string;
  date: string | null;
  unreleased: boolean;
  tag?: string;
  sha?: string;
  commits: string[];
}

export interface ArtifactRelease {
  version: string;
  date: string | null;
  service_version: string;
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
  odcs?: Record<string, any>;
  er_mermaid?: string;
  about?: ContractAbout;
  text?: string;
  feature?: Feature;
  slo?: Slo;
  label?: string;
}

/** A service level objective (OpenSLO), as `sysspec docs data` reads it. */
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
  scenarios: { title: string; steps: GherkinStep[] }[];
}

export interface Service {
  name: string;
  title: string;
  version: string | null;
  /** draft: not released yet, cannot be pinned. deprecated: on its way out. */
  status: 'draft' | 'published' | 'deprecated';
  deprecation: string;
  domain: string;
  owner: string;
  summary: string;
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
  domain: string | null;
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
  domain: null,
  org: null,
  summary: '',
  mcp: null,
  domains: [],
};

export const services = data.services as Service[];
export const edges = data.edges as { from: string; channel: string; to: string }[];
export const unconsumed = data.unconsumed as { channel: string; producer: string }[];

/** Deterministic heading id for a channel address or stem (dots → dashes). */
export const anchor = (address: string) => address.replaceAll('.', '-');

/** Deterministic heading id from arbitrary text (titles, versions). */
export const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** address → producing service, across the whole spec suite. */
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

/** URL of the raw artifact copied under public/ by `sysspec docs data`. */
export const artifactUrl = (service: string, artifact: Artifact | { path: string }) =>
  withBase(`/specs/${service}/${artifact.path}`);

/** Rendered page for an artifact (features share one page per service). */
export const artifactPage = (service: string, artifact: Artifact) =>
  artifact.kind === 'feature'
    ? withBase(`/services/${service}/features/`)
    : artifact.kind === 'slo'
      ? withBase(`/services/${service}/slos/#${artifact.slo?.name ?? artifact.stem}`)
      : withBase(`/services/${service}/${artifact.stem}/`);

/** Link target for a channel: its section on the producer's rendered
 * AsyncAPI page. */
export const channelHref = (address: string) => {
  const producer = channelProducers[address];
  if (!producer) return null;
  const channel = producer.channels.find((c) => c.address === address);
  const stem = channel?.artifact_path.split('/').pop()?.replace(/\.[^.]+$/, '');
  if (!stem) return withBase(`/services/${producer.name}/`);
  return withBase(`/services/${producer.name}/${stem}/#${anchor(address)}`);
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

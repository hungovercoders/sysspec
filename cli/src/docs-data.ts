/** Emit the normalized specs data the catalog renders from.
 *
 * Reads every <specs>/*\/service.yaml and writes one specs.json - the
 * manifests, the produces/consumes graph, the whole message surface
 * (commands and queries from OpenAPI, events with their schemas and
 * Microcks examples, data products with ER diagrams), structured
 * acceptance criteria, tag-driven changelogs, and the mermaid charts the
 * site renders (delivery sequences and ER diagrams, gated by
 * `sysspec docs diagrams`; the system graphs are react islands). Raw
 * artifacts are copied under the site's public/ dir so spec renderers
 * and contract-of-record links reach them by URL. The manifests are the
 * only input; a new service appears on the site with no config edits.
 *
 * specs.json is written with a stable format (two-space indent,
 * non-ASCII escaped) pinned by a golden test, so the catalog
 * data never churns.
 */

import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  channelIndex,
  channelSequence,
  clean,
  deref,
  Dict,
  docLabel,
  jsonBodySchema,
  loadExamples,
  loadManifests,
  loadRestExamples,
  loadSystem,
  odcsEr,
  parseFeature,
  PHASES,
  readYaml,
  STEP_RE,
  surfaceIndex,
} from "./docs-gen.js";
import { scenarios as scenarioTags } from "./features.js";
import { channelFields, diffElements, elements, levelOfChange } from "./release-diff.js";
import { sloSummary } from "./slo.js";
import { CLIENT_FILE, callList, clientDirs, journeyList, loadClients } from "./clients.js";
import { EXTERNAL_FILE, externalCallList, externalDirs, loadExternals } from "./externals.js";
import { buildChange, type ChangeReport } from "./change.js";
import { conceptFiles } from "./concepts.js";
import { loadDomains } from "./domains.js";
import { isStarterText, unfilled } from "./starter-text.js";
import { loadBaseline, owedByContract } from "./baseline.js";
import { loadTeams } from "./teams.js";
import { GitHistory } from "./git-history.js";
import { GATED_KINDS } from "./versioning.js";
import { Exit, pyJson, pyRepr, pySorted, run, splitLines } from "./util.js";

/** A fenced ```mermaid block from docs-gen as a bare chart string. */
function unfence(lines: string[]): string {
  return lines.slice(1, -1).join("\n");
}

const stem = (p: string) => path.basename(p).replace(/\.[^.]*$/, "");

/** JSON-schema properties as row dicts, nested two levels deep - the
 * data twin of the site's schema tables. With `doc`, `$ref` properties
 * resolve to their target schema instead of a bare "—" type. */
export function flattenSchema(
  properties: Dict,
  required: string[],
  prefix = "",
  doc: Dict | null = null,
  depth = 0,
): Dict[] {
  const rows: Dict[] = [];
  for (const [prop, rawSchema] of Object.entries<Dict>(properties ?? {})) {
    const schema: Dict = doc ? deref(doc, rawSchema ?? {}) : (rawSchema ?? {});
    let type = schema.type ?? "—";
    if (schema.format) type = `${type} (${schema.format})`;
    const constraints: string[] = [];
    if ("const" in schema) constraints.push(`always ${pyRepr(schema.const)}`);
    if ("enum" in schema) constraints.push("one of " + schema.enum.map(String).join(", "));
    if ("minimum" in schema) constraints.push(`≥ ${schema.minimum}`);
    if ("maximum" in schema) constraints.push(`≤ ${schema.maximum}`);
    if ("pattern" in schema) constraints.push(`pattern ${schema.pattern}`);
    if ("minItems" in schema) constraints.push(`min ${schema.minItems} item(s)`);
    rows.push({
      field: `${prefix}${prop}`,
      type,
      required: (required ?? []).includes(prop),
      constraints: constraints.join("; "),
      description: clean(schema.description ?? ""),
    });
    if (schema.type === "object" && depth < 2) {
      rows.push(
        ...flattenSchema(schema.properties ?? {}, schema.required ?? [], `${prefix}${prop}.`, doc, depth + 1),
      );
    } else if (schema.type === "array" && depth < 2) {
      const items: Dict = doc ? deref(doc, schema.items ?? {}) : (schema.items ?? {});
      if (items.type === "object") {
        rows.push(
          ...flattenSchema(items.properties ?? {}, items.required ?? [], `${prefix}${prop}[].`, doc, depth + 1),
        );
      }
    }
  }
  return rows;
}

const securityNames = (requirements: unknown): string[] =>
  Array.isArray(requirements)
    ? [...new Set(requirements.flatMap((r) => Object.keys((r as Dict) ?? {})))]
    : [];

/** What a contract says about itself, above its operations or channels:
 * the data twin of the page's "About this contract". */
export function contractAbout(doc: Dict): Dict {
  const info: Dict = doc.info ?? {};
  const contact: Dict = info.contact ?? {};
  const servers: Dict[] = Array.isArray(doc.servers)
    ? doc.servers.map((s: Dict) => ({
        name: null,
        url: s.url ?? "",
        protocol: null,
        description: clean(s.description ?? ""),
      }))
    : Object.entries<Dict>(doc.servers ?? {}).map(([name, s]) => ({
        name,
        url: [s.host, s.pathname].filter(Boolean).join(""),
        protocol: s.protocol ?? null,
        description: clean(s.description ?? ""),
      }));
  const schemes = Object.entries<Dict>(doc.components?.securitySchemes ?? {}).map(([name, s]) => ({
    name,
    type: [s.type, s.scheme, s.bearerFormat].filter(Boolean).join(" · "),
    in: s.in ? `${s.in} ${s.name ?? ""}`.trim() : null,
    description: clean(s.description ?? ""),
  }));
  return {
    title: info.title ?? "",
    description: clean(info.description ?? ""),
    spec: doc.openapi ? `OpenAPI ${doc.openapi}` : doc.asyncapi ? `AsyncAPI ${doc.asyncapi}` : "",
    content_type: doc.defaultContentType ?? null,
    contact: [contact.name, contact.email, contact.url].filter(Boolean),
    servers,
    security_schemes: schemes,
  };
}

/** Every OpenAPI operation as a structured entry; GET documents as a
 * query, everything else as a command. */
function httpOperations(m: Dict, specs: string, restExamples: Map<string, any[]>): Dict[] {
  const ops: Dict[] = [];
  for (const a of m.artifacts ?? []) {
    if (a.kind !== "openapi") continue;
    const doc = readYaml(path.join(specs, m.name, a.path));
    for (const [path_, methods] of Object.entries<Dict>(doc.paths ?? {})) {
      for (const [method, op] of Object.entries<Dict>(methods ?? {})) {
        if (!["get", "post", "put", "patch", "delete"].includes(method)) continue;
        const opId = op.operationId || `${method} ${path_}`;
        const parameters: Dict[] = [];
        for (const p of op.parameters ?? []) {
          const schema = deref(doc, p.schema ?? {});
          let type = schema.type ?? "—";
          if (schema.format) type = `${type} (${schema.format})`;
          parameters.push({
            name: p.name ?? null,
            in: p.in ?? null,
            type,
            required: Boolean(p.required),
            description: clean(p.description ?? ""),
          });
        }
        const request = jsonBodySchema(doc, op.requestBody ?? {});
        // Every response carries its own body and headers, so the page
        // documents what a refusal looks like, not only a success.
        const responses = Object.entries<Dict>(op.responses ?? {}).map(([status, raw]) => {
          const r: Dict = deref(doc, raw ?? {});
          const body = jsonBodySchema(doc, r);
          const content: Dict = r.content ?? {};
          return {
            status: String(status),
            description: clean(r.description ?? ""),
            content_type: Object.keys(content)[0] ?? null,
            rows: Object.keys(body).length
              ? flattenSchema(body.properties ?? {}, body.required ?? [], "", doc)
              : [],
            headers: Object.entries<Dict>(r.headers ?? {}).map(([name, h]) => {
              const header: Dict = deref(doc, h ?? {});
              const schema: Dict = deref(doc, header.schema ?? {});
              return {
                name,
                type: schema.format ? `${schema.type ?? "—"} (${schema.format})` : (schema.type ?? "—"),
                required: Boolean(header.required),
                description: clean(header.description ?? ""),
              };
            }),
          };
        });
        let responseBody: Dict | null = null;
        for (const [status, r] of Object.entries<Dict>(op.responses ?? {})) {
          if (String(status).startsWith("2")) {
            const body = jsonBodySchema(doc, r ?? {});
            if (Object.keys(body).length) {
              responseBody = {
                status: String(status),
                rows: flattenSchema(body.properties ?? {}, body.required ?? [], "", doc),
              };
              break;
            }
          }
        }
        const examples = (restExamples.get(`${method.toUpperCase()} ${path_}`) ?? []).map(
          ([caseName, req, status, resp]: any[]) => ({
            case: caseName,
            request: req,
            status,
            response: resp,
          }),
        );
        ops.push({
          op_id: opId,
          kind: method === "get" ? "query" : "command",
          method: method.toUpperCase(),
          path: path_,
          summary: clean(op.summary ?? ""),
          description: clean(op.description ?? ""),
          artifact_path: a.path,
          artifact_version: a.version ?? null,
          deprecated: Boolean(op.deprecated),
          security: securityNames(op.security ?? doc.security),
          parameters,
          request_rows: Object.keys(request).length
            ? flattenSchema(request.properties ?? {}, request.required ?? [], "", doc)
            : [],
          responses,
          response_body: responseBody,
          examples,
        });
      }
    }
  }
  return ops;
}

/** One published channel: producer, consumers, delivery sequence
 * diagram, and each message's schema split into data and envelope. */
function channelEntry(
  address: string,
  info: Dict,
  consumers: Map<string, Dict[]>,
  examples: Map<string, [string, any][]>,
): Dict {
  const consuming = consumers.get(address) ?? [];
  const doc: Dict | null = info.doc ?? null;
  const messages: Dict[] = [];
  for (const [msgName, rawMessage] of info.messages as [string, Dict][]) {
    const message: Dict = doc ? deref(doc, rawMessage ?? {}) : (rawMessage ?? {});
    const payload: Dict = doc ? deref(doc, message.payload ?? {}) : (message.payload ?? {});
    const props: Dict = payload.properties ?? {};
    const data: Dict = doc ? deref(doc, props.data ?? {}) : (props.data ?? {});
    const envelope = Object.fromEntries(
      Object.entries(props).filter(([k]) => k !== "data"),
    );
    messages.push({
      name: msgName,
      title: message.title ?? "",
      description: clean(message.description ?? message.summary ?? ""),
      content_type: message.contentType ?? info.content_type ?? null,
      event_type: ((doc ? deref(doc, props.type ?? {}) : props.type) ?? {}).const ?? null,
      data_rows: flattenSchema(data.properties ?? {}, data.required ?? [], "", doc),
      envelope_rows: flattenSchema(envelope, payload.required ?? [], "", doc),
    });
  }
  return {
    address,
    producer: info.service,
    producer_title: info.title,
    artifact_path: info.artifact_path,
    artifact_version: info.artifact_version,
    description: info.description,
    operation_id: info.op_name,
    bindings: info.bindings ?? [],
    consumers: consuming.map((c) => c.name),
    sequence_mermaid: unfence(channelSequence(address, info, consuming, messages)),
    messages,
    examples: (examples.get(info.op_name) ?? []).map(([caseName, payload]) => ({
      case: caseName,
      payload,
    })),
  };
}

/** Gherkin step lines as data: keyword/phase/text steps, tables, and
 * prose - the data twin of the site's step renderer. */
export function structuredSteps(blockLines: string[]): Dict[] {
  const out: Dict[] = [];
  let table: string[][] = [];
  let phase = "given";

  const flushTable = () => {
    if (table.length) {
      out.push({ table: table.map((r) => [...r]) });
      table = [];
    }
  };

  for (const raw of blockLines) {
    const line = raw.trim();
    if (line.startsWith("|")) {
      table.push(
        line
          .replace(/^\|+|\|+$/g, "")
          .split("|")
          .map((c) => c.trim()),
      );
      continue;
    }
    flushTable();
    if (!line) continue;
    const step = line.match(STEP_RE);
    if (step) {
      const [, keyword, rest] = step;
      phase = PHASES[keyword] ?? phase;
      out.push({ keyword, phase, text: rest });
    } else if (line.startsWith("Examples:")) {
      out.push({ heading: "Examples" });
    } else if (line.startsWith("@")) {
      // A tag line belongs to the scenario after it, where its
      // operations are shown; it is not a sentence of this one.
      continue;
    } else if (line.startsWith("#")) {
      out.push({ comment: line.replace(/^[# ]+/, "") });
    } else {
      out.push({ prose: line });
    }
  }
  flushTable();
  return out;
}

export function featureData(a: Dict, source: string): Dict {
  const [title, description, background, scenarios] = parseFeature(source);
  const tagged = scenarioTags(source);
  const prose = description.map((line) => line.trim());
  while (prose.length && !prose[0]) prose.shift();
  while (prose.length && !prose[prose.length - 1]) prose.pop();
  return {
    title: title || stem(a.path),
    description: prose,
    background: structuredSteps(background),
    scenarios: scenarios.map(([t, lines]) => ({
      title: t,
      // The operations a scenario is tagged for: what it proves.
      operations: tagged.get(t)?.operations ?? [],
      steps: structuredSteps(lines),
    })),
  };
}

/** The roots a service's specs have lived under: the suite's own, and
 * for the default the tree's name before it was `specs/`. */
function historyRoots(specs: string): string[] {
  const root = path.posix.normalize(specs.split(path.sep).join("/")).replace(/\/$/, "");
  return root === "specs" ? ["specs", "catalog"] : [root];
}

/** Release history from <name>/v<version> tags, newest first; [] in a
 * checkout without tags (fresh scaffold, shallow clone). */
function changelogData(m: Dict, history: GitHistory, specs: string): Dict[] {
  const name = m.name;
  const { releases: oldestFirst, unreleased } = history.service(name);
  const releases = [...oldestFirst].reverse();
  if (releases.length === 0) return [];

  const root = historyRoots(specs)[0];
  const commits = (subjects: string[]): string[] =>
    subjects.length ? subjects : [`no commits under ${root}/${name}/ in this release`];

  const out: Dict[] = [];
  if (m.version && m.version !== releases[0].version) {
    out.push({
      version: m.version,
      date: null,
      unreleased: true,
      commits: commits(unreleased),
    });
  }
  for (let i = 0; i < releases.length; i++) {
    const { version, tag, date, sha } = releases[i];
    const older = i + 1 < releases.length ? releases[i + 1] : null;
    out.push({
      version,
      date,
      unreleased: false,
      tag,
      sha,
      level: levelOfChange(older ? older.version : null, version),
      changes: releaseChanges(name, older ? older.tag : null, tag, history, specs),
      commits: commits(releases[i].commits),
    });
  }
  return out;
}

/** The manifest of a service as a ref held it, under either root the
 * specs have lived in. */
function manifestAt(ref: string, name: string, history: GitHistory, specs: string): [string, Dict] | null {
  for (const root of historyRoots(specs)) {
    const text = history.text(ref, `${root}/${name}/service.yaml`);
    if (text !== null && text.trim()) return [root, (yamlParse(text) ?? {}) as Dict];
  }
  return null;
}

/** The artifact a release's artifact replaced: the one at its path, or
 * for a file that moved the one artifact of its kind that is no longer
 * where it was. */
function replacedBy(a: Dict, beforeArtifacts: Dict[], nowArtifacts: Dict[]): Dict | undefined {
  const was = beforeArtifacts.find((b) => b.path === a.path);
  if (was) return was;
  const gone = beforeArtifacts.filter(
    (b) => b.kind === a.kind && !nowArtifacts.some((n) => n.path === b.path),
  );
  const arrived = nowArtifacts.filter(
    (n) => n.kind === a.kind && !beforeArtifacts.some((b) => b.path === n.path),
  );
  return gone.length === 1 && arrived.length === 1 ? gone[0] : undefined;
}

/** Read from git, in a few processes, everything the history of these
 * services is built from: each one's manifest at each release tag, then
 * each artifact as it stood wherever a release changed its version. */
function readHistory(history: GitHistory, names: string[], specs: string): void {
  history.forget();
  const roots = historyRoots(specs);
  const tagsOf = new Map(names.map((name) => [name, history.releaseTags(name).map(([, tag]) => tag)]));
  history.prefetch(
    names.flatMap((name) =>
      tagsOf.get(name)!.flatMap((tag) => roots.map((root) => history.name(tag, `${root}/${name}/service.yaml`))),
    ),
  );
  const files: string[] = [];
  for (const name of names) {
    let before: [string, Dict] | null = null;
    let older: string | null = null;
    for (const tag of tagsOf.get(name)!) {
      const now = manifestAt(tag, name, history, specs);
      if (!now) continue;
      const nowArtifacts: Dict[] = now[1].artifacts ?? [];
      const beforeArtifacts: Dict[] = before?.[1].artifacts ?? [];
      for (const a of nowArtifacts) {
        if (a.kind === "doc" || !a.version || typeof a.path !== "string") continue;
        const was = replacedBy(a, beforeArtifacts, nowArtifacts);
        if (was && String(was.version) === String(a.version)) continue;
        files.push(history.name(tag, `${now[0]}/${name}/${a.path}`));
        if (was && before && older) files.push(history.name(older, `${before[0]}/${name}/${was.path}`));
      }
      before = now;
      older = tag;
    }
  }
  history.prefetch(files);
}

/** What a release changed, artifact by artifact: the version step and
 * the elements that came, went or changed. An artifact that moved is
 * compared with the one of its kind it replaced. */
function releaseChanges(name: string, older: string | null, tag: string, history: GitHistory, specs: string): Dict[] {
  const now = manifestAt(tag, name, history, specs);
  if (!now) return [];
  const before = older ? manifestAt(older, name, history, specs) : null;
  const text = (ref: string, root: string, rel: string): string | null => history.text(ref, `${root}/${name}/${rel}`);
  const beforeArtifacts: Dict[] = before?.[1].artifacts ?? [];
  const nowArtifacts: Dict[] = now[1].artifacts ?? [];
  const out: Dict[] = [];
  const replaced = new Set<string>();
  for (const a of nowArtifacts) {
    if (a.kind === "doc" || !a.version) continue;
    const was = replacedBy(a, beforeArtifacts, nowArtifacts);
    if (was) replaced.add(was.path);
    if (was && String(was.version) === String(a.version)) continue;
    const nowText = text(tag, now[0], a.path);
    if (nowText === null) continue;
    const wasText = was && before && older ? text(older, before[0], was.path) : null;
    const diff = diffElements(a.kind, wasText, nowText);
    out.push({
      kind: a.kind,
      path: a.path,
      from: was ? String(was.version) : null,
      to: String(a.version),
      level: levelOfChange(was ? String(was.version) : null, String(a.version)),
      // A first release adds everything; listing it all says nothing.
      added: was ? diff.added : [],
      removed: diff.removed,
      changed: diff.changed,
    });
  }
  for (const b of beforeArtifacts) {
    if (b.kind === "doc" || !b.version) continue;
    const still = nowArtifacts.some((n) => n.path === b.path) || replaced.has(b.path);
    if (!still) out.push({ kind: b.kind, path: b.path, from: String(b.version), to: null, level: "breaking", added: [], removed: [], changed: [] });
  }
  return out;
}

/** The named elements of one version of an artifact, and for a feature a
 * digest of each scenario's steps, so a scenario that kept its name and
 * changed its meaning shows as changed. */
export function snapshot(kind: string, text: string): Dict {
  const out: Dict = { elements: [...elements(kind, text)].sort((x, y) => x.localeCompare(y)) };
  if (kind === "asyncapi") out.channels = channelFields(text);
  if (kind === "feature") {
    out.digests = Object.fromEntries(
      [...scenarioTags(text)]
        .filter(([name]) => name !== "Background")
        .map(([name, sc]) => [name, createHash("sha1").update(sc.body).digest("hex").slice(0, 10)]),
    );
  }
  return out;
}

/** Per-artifact version history from the service's release tags: the
 * manifest as it stood at each tag, recording when each artifact version
 * first shipped. Pre-rename tags carry the old catalog/ tree, hence the
 * path fallback. Empty in a checkout without tags. */
function artifactHistories(m: Dict, history: GitHistory, specs: string): Map<string, Dict[]> {
  const name = m.name;
  const histories = new Map<string, Dict[]>();
  let previous: Dict[] = [];
  for (const { version: serviceVersion, tag, date } of history.service(name).releases) {
    const at = manifestAt(tag, name, history, specs);
    if (!at || Object.keys(at[1]).length === 0) continue;
    const [root, manifest] = at;
    // A file that moved keeps its history: the one artifact of its kind
    // that left in the release where one arrived is the same artifact.
    const nowArtifacts: Dict[] = manifest.artifacts ?? [];
    for (const kind of new Set(nowArtifacts.map((a) => a.kind))) {
      const gone = previous.filter((b) => b.kind === kind && !nowArtifacts.some((n) => n.path === b.path));
      const arrived = nowArtifacts.filter((n) => n.kind === kind && !previous.some((b) => b.path === n.path));
      if (gone.length === 1 && arrived.length === 1 && histories.has(gone[0].path)) {
        histories.set(arrived[0].path, histories.get(gone[0].path)!);
        histories.delete(gone[0].path);
      }
    }
    previous = nowArtifacts;
    for (const a of nowArtifacts) {
      if (!a.version) continue;
      const entries = histories.get(a.path) ?? [];
      if (!entries.length || entries[entries.length - 1].version !== a.version) {
        const text = a.kind === "doc" ? null : history.text(tag, `${root}/${name}/${a.path}`);
        entries.push({
          version: a.version,
          date,
          service_version: serviceVersion,
          // What this version held, so any two can be compared in the page.
          ...(text !== null ? snapshot(a.kind, text) : {}),
        });
      }
      histories.set(a.path, entries);
    }
  }
  return new Map([...histories].map(([p, entries]) => [p, [...entries].reverse()]));
}

import { parse as yamlParse } from "yaml";
/** The suite's own annotation: who this catalog belongs to.
 *
 * `<specs>/system.yaml` is optional, so every field degrades to a
 * neutral default - a repo without one still renders, just generically.
 * `mcp` carries the suite's hosted MCP endpoint when it has one, which
 * is what turns the catalog's "ask these specs" page into a URL a
 * reader can paste rather than a local command they must run.
 * `domains` is derived, never authored: the distinct domains the
 * services declare, which is what the catalog groups and colours by.
 */
export function systemEntry(manifests: Dict[], raw: Dict | null, titles: Map<string, string> = new Map()): Dict {
  const domains = pySorted([
    ...new Set(
      manifests
        .map((m) => m.domain)
        .filter(Boolean)
        .map((d) => titles.get(String(d)) ?? String(d)),
    ),
  ]);
  const text = (value: unknown) => (value == null ? null : clean(String(value)) || null);
  return {
    name: text(raw?.name),
    title: text(raw?.title) ?? "System specs",
    org: text(raw?.org),
    summary: text(raw?.summary) ?? "",
    // Where these specs can be asked questions, if they are served
    // anywhere. Null just means the catalog offers the local route.
    mcp: text(raw?.mcp),
    domains,
  };
}

export function buildData(manifests: Dict[], specs: string, mocks: string): Dict {
  const [index, consumers] = channelIndex(manifests, specs);
  const surfaces = surfaceIndex(manifests, specs);

  // With a domains.yaml a service names its domain by name; the catalog
  // shows the title, and links by the name.
  const domains = loadDomains(specs);
  const domainTitles = new Map(domains.map((d) => [d.name, d.title]));

  // The release history, read a batch of services at a time so that
  // what git holds of them is in memory only while they are built.
  const history = new GitHistory(specs);
  const BATCH = 25;

  const services: Dict[] = [];
  for (const [at, m] of manifests.entries()) {
    const name = m.name;
    if (at % BATCH === 0) readHistory(history, manifests.slice(at, at + BATCH).map((x) => x.name), specs);
    const examples = loadExamples(mocks, name);
    const restExamples = loadRestExamples(mocks, name);
    const histories = artifactHistories(m, history, specs);
    const artifacts: Dict[] = [];
    for (const a of m.artifacts ?? []) {
      const entry: Dict = {
        kind: a.kind,
        path: a.path,
        stem: stem(a.path),
        version: a.version ?? null,
        // As the gates and the MCP tools have it: the gated kinds, and
        // nothing else unless the manifest says so.
        gated: "gated" in a && a.gated !== undefined ? a.gated : GATED_KINDS.has(a.kind),
        summary: a.summary ?? "",
        history: histories.get(a.path) ?? [],
      };
      const source = path.join(specs, name, a.path);
      // The working copy joins the comparison when it is ahead of the
      // last release; with no history there is nothing to compare it with.
      if (a.kind !== "doc" && entry.history.length && !entry.history.some((r: Dict) => r.version === a.version)) {
        try {
          entry.unreleased = snapshot(a.kind, readFileSync(source, "utf-8"));
        } catch {
          // A manifest naming a file that is not there is the linter's to report.
        }
      }
      if (a.kind === "data-contract") {
        const odcs = readYaml(source);
        entry.odcs = odcs;
        const er = odcsEr(odcs);
        if (er.length) entry.er_mermaid = unfence(er);
      } else if (a.kind === "openapi" || a.kind === "asyncapi") {
        // The contract as written rides along, so the page can show and
        // copy it without fetching anything.
        entry.text = readFileSync(source, "utf-8");
        entry.about = contractAbout(readYaml(source));
      } else if (a.kind === "feature") {
        entry.text = readFileSync(source, "utf-8");
        entry.feature = featureData(a, entry.text);
      } else if (a.kind === "slo") {
        entry.text = readFileSync(source, "utf-8");
        entry.slo = sloSummary(readYaml(source));
      } else if (a.kind === "doc") {
        entry.text = readFileSync(source, "utf-8");
        entry.label = docLabel(source, a.summary ?? "");
      }
      artifacts.push(entry);
    }

    const ops = httpOperations(m, specs, restExamples);
    const surface = surfaces.get(name) ?? { ops: [], data: [] };
    const changelog = changelogData(m, history, specs);
    const released = changelog.filter((r) => !r.unreleased);
    services.push({
      name,
      title: m.title,
      version: m.version ?? null,
      status: m.status === "draft" || m.status === "deprecated" ? m.status : "published",
      deprecation: m.status === "deprecated" ? clean(m.deprecation ?? "") : "",
      domain: domainTitles.get(String(m.domain)) ?? m.domain,
      ...(domainTitles.has(String(m.domain)) ? { domain_name: m.domain } : {}),
      owner: m.owner,
      summary: clean(m.summary),
      implementation_repo: m.implementationRepo ?? null,
      artifacts,
      produces: m.produces ?? [],
      consumes: m.consumes ?? [],
      // The HTTP operations it uses of other services.
      calls: callList(m.calls) ?? [],
      // And of systems outside the suite, where it uses any.
      ...((externalCallList(m.calls) ?? []).length ? { external_calls: externalCallList(m.calls) } : {}),
      operations: ops,
      data_products: (surface.data as [string, string][]).map(([s, title]) => ({
        stem: s,
        title,
      })),
      channels: (m.produces ?? [])
        .filter((address: string) => index.has(address))
        .map((address: string) => channelEntry(address, index.get(address)!, consumers, examples)),
      changelog,
      latest_release: released.length ? released[0] : null,
      ahead: changelog.length > 0 && changelog[0].unreleased,
    });
  }

  const produced: Record<string, string> = {};
  for (const m of manifests) {
    for (const address of m.produces ?? []) produced[address] = m.name;
  }
  const edges: Dict[] = [];
  const unconsumed = { ...produced };
  for (const m of manifests) {
    for (const address of m.consumes ?? []) {
      if (address in produced) {
        edges.push({ from: produced[address], channel: address, to: m.name });
        delete unconsumed[address];
      }
    }
  }
  // What the suite depends on and does not specify, each with the
  // services that use it. A suite that declares none has no such key.
  const externals = loadExternals(specs).map((external) => ({
    ...external,
    channels: external.channels.map((c) => ({
      ...c,
      consumers: pySorted(manifests.filter((m) => (m.consumes ?? []).includes(c.address)).map((m) => String(m.name))),
    })),
    operations: external.operations.map((o) => ({
      ...o,
      callers: pySorted(
        manifests
          .filter((m) => (externalCallList(m.calls) ?? []).some((c) => c.external === external.name && c.operation === o.id))
          .map((m) => String(m.name)),
      ),
    })),
  }));
  return {
    system: systemEntry(manifests, loadSystem(specs), domainTitles),
    ...(externals.length ? { externals } : {}),
    // The domains the suite declares, each with the services in it.
    domains: domains.map((domain) => ({
      ...domain,
      services: pySorted(manifests.filter((m) => m.domain === domain.name).map((m) => String(m.name))),
    })),
    // The teams the suite declares, each with the services it owns.
    teams: loadTeams(specs).map((team) => ({
      ...team,
      services: pySorted(manifests.filter((m) => m.owner === team.name).map((m) => String(m.name))),
    })),
    // What uses the system and publishes nothing: UIs, partners, reports, jobs.
    clients: loadClients(specs).map((client) => ({
      ...client,
      domain: domainTitles.get(client.domain) ?? client.domain,
      ...(domainTitles.has(client.domain) ? { domain_name: client.domain } : {}),
    })),
    services,
    edges,
    unconsumed: Object.entries(unconsumed)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([a, s]) => ({ channel: a, producer: s })),
  };
}

/** [label, chart] for every mermaid string in the emitted data - the
 * input `sysspec docs diagrams` validates on an Astro-site repo. The
 * system graphs are react islands, not mermaid, so they are not here. */
export function collectMermaid(data: Dict): [string, string][] {
  const charts: [string, string][] = [];
  for (const s of data.services) {
    for (const c of s.channels) {
      charts.push([`${s.name} ${c.address} sequence`, c.sequence_mermaid]);
    }
    for (const a of s.artifacts) {
      if (a.er_mermaid) charts.push([`${s.name} ${a.stem} ER`, a.er_mermaid]);
    }
  }
  return charts;
}

/** The suite in the shape sysspec-mcp's bundled source reads: each
 * service's manifest and declared artifacts as raw text, system.yaml,
 * teams.yaml and domains.yaml. */
export function specsBundle(manifests: Dict[], specsDir: string): Dict {
  const text = (file: string): string | null => {
    try {
      return readFileSync(file, "utf-8");
    } catch {
      return null;
    }
  };
  const services = [...manifests]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((m) => {
      const root = path.resolve(specsDir, m.name);
      const files: Record<string, string> = {};
      for (const a of m.artifacts ?? []) {
        const file = path.resolve(root, String(a.path));
        // Declared artifacts only, and none that climbs out of the service.
        if (!file.startsWith(root + path.sep)) continue;
        const body = text(file);
        if (body !== null) files[String(a.path)] = body;
      }
      return { dir: m.name, manifestYaml: text(path.join(root, "service.yaml")) ?? "", files };
    });
  const conceptsYaml: Record<string, string> = {};
  for (const [domain, file] of conceptFiles(specsDir)) {
    const body = text(file);
    if (body !== null) conceptsYaml[domain] = body;
  }
  return {
    services,
    systemYaml: text(path.join(specsDir, "system.yaml")),
    teamsYaml: text(path.join(specsDir, "teams.yaml")),
    domainsYaml: text(path.join(specsDir, "domains.yaml")),
    // A domain's concepts file, by domain; a suite with none has no key.
    ...(Object.keys(conceptsYaml).length ? { conceptsYaml } : {}),
    // An external system's manifest, by directory; a suite with none has no key.
    ...(externalDirs(specsDir).length
      ? {
          externals: externalDirs(specsDir).map((d) => ({
            dir: path.basename(d),
            manifestYaml: text(path.join(d, EXTERNAL_FILE)) ?? "",
          })),
        }
      : {}),
    clients: clientDirs(specsDir).map((d) => ({
      dir: path.basename(d),
      manifestYaml: text(path.join(d, CLIENT_FILE)) ?? "",
      files: Object.fromEntries(
        (journeyList(readYaml(path.join(d, CLIENT_FILE)).journeys) ?? [])
          .map((j) => [j.path, text(path.join(d, j.path))] as const)
          .filter((e): e is [string, string] => e[1] != null),
      ),
    })),
  };
}

/** The shape of specs.json, as a number the catalog's source checks
 * (SCHEMA in its astro.config.mjs). The data and the source that reads
 * it normally arrive together, in one sysspec. A suite that keeps its
 * own copy of the source (docs-site/) can fall behind the sysspec that
 * writes the data: raise this, with the source's number, when a change
 * to specs.json is one an older source cannot read - a key renamed or
 * removed, or one whose meaning changed - so that such a suite is told
 * what happened, and not shown a broken page. A key added needs no
 * change. */
export const CATALOG_SCHEMA = 1;

/** How many services' files a part of the bundle holds. */
export const BUNDLE_PART = 20;

/** The bundle as sysspec-mcp reads one written in parts (its
 * `splitBundle`): an index naming each service's part, and the parts. */
export function bundleParts(bundle: Dict, size = BUNDLE_PART): { index: Dict; parts: Dict[] } {
  const parts: Dict[] = [];
  const services = (bundle.services as Dict[]).map((svc, i) => {
    const part = Math.floor(i / size);
    (parts[part] ??= {})[svc.dir] = svc.files ?? {};
    return { dir: svc.dir, manifestYaml: svc.manifestYaml, part };
  });
  return { index: { ...bundle, services }, parts };
}

/** The change this build carries against its base, for the catalog's
 * "This change" page: present on a pull request's preview and on a
 * working tree with edits, absent on the trunk. A report that cannot be
 * built is left out, never a failed build. */
function changeAgainst(base: string | null, specsDir: string): ChangeReport | null {
  if (!base) return null;
  try {
    const report = buildChange(base, specsDir);
    return report.present ? report : null;
  } catch (err) {
    console.error(`change against ${base} left out of the catalog: ${(err as Error).message}`);
    return null;
  }
}

export function runData(specsDir: string, siteDir: string, mocksDir = "mocks", base: string | null = null): number {
  const manifests = loadManifests(specsDir);
  if (manifests.length === 0) {
    throw new Exit(`no service manifests found under ${specsDir}/*/service.yaml`);
  }

  // The schema first: the site that reads the file checks it before
  // anything else.
  const data: Dict = { schema: CATALOG_SCHEMA, ...buildData(manifests, specsDir, mocksDir) };
  // What the scaffold wrote to be replaced is not published as if the
  // suite had said it: the summaries are left out, and the home page
  // lists what is still to be filled in.
  const starter = unfilled(specsDir);
  if (starter.length) {
    if (isStarterText(data.system?.summary)) data.system.summary = "";
    for (const entry of [...(data.teams ?? []), ...(data.domains ?? [])]) {
      if (isStarterText(entry.summary)) entry.summary = "";
    }
    data.unfilled = starter;
  }
  // What contracts that were brought in still owe is shown on their
  // service's page: a reader is told which rules it is not yet held to.
  const owed = owedByContract(loadBaseline(specsDir).owed);
  if (owed.length) data.owed = owed;
  const change = changeAgainst(base, specsDir);
  if (change) data.change = change;
  const dataFile = path.join(siteDir, "src", "data", "specs.json");
  mkdirSync(path.dirname(dataFile), { recursive: true });
  writeFileSync(dataFile, pyJson(data) + "\n");

  const publicDir = path.join(siteDir, "public", "specs");
  rmSync(publicDir, { recursive: true, force: true });
  for (const m of manifests) {
    for (const a of m.artifacts ?? []) {
      const source = path.join(specsDir, m.name, a.path);
      const target = path.join(publicDir, m.name, a.path);
      mkdirSync(path.dirname(target), { recursive: true });
      cpSync(source, target, { preserveTimestamps: true });
    }
  }

  // The same tree as raw text, declared artifacts only: what the page's
  // tool explorer runs the MCP tools over, with no server to ask.
  const bundle: Dict = specsBundle(manifests, specsDir);
  // What the page's tools are answering from: get_system says it.
  const at = (...args: string[]): string | null => {
    const res = run(["git", ...args]);
    return res.status === 0 ? res.stdout.trim() || null : null;
  };
  const commit = at("rev-parse", "HEAD");
  if (commit) {
    const remote = at("remote", "get-url", "origin");
    const ref = at("symbolic-ref", "--short", "-q", "HEAD");
    bundle.builtFrom = {
      // A token in an https remote is not for a published page.
      ...(remote ? { repository: remote.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, "$1") } : {}),
      commit,
      ...(ref ? { ref } : {}),
    };
  }
  writeFileSync(path.join(path.dirname(dataFile), "specs-bundle.json"), JSON.stringify(bundle) + "\n");
  // And in parts, for the page: the index is the bundle without the
  // services' files, and a part holds the files of BUNDLE_PART services.
  // A question about one service then reads one part, not the suite.
  const partsDir = path.join(path.dirname(dataFile), "specs-bundle");
  rmSync(partsDir, { recursive: true, force: true });
  mkdirSync(partsDir, { recursive: true });
  const { index, parts } = bundleParts(bundle);
  writeFileSync(path.join(partsDir, "index.json"), JSON.stringify(index) + "\n");
  parts.forEach((part, n) => writeFileSync(path.join(partsDir, `part-${n}.json`), JSON.stringify(part) + "\n"));

  console.log(`emitted specs data for ${manifests.length} service(s) to ${dataFile}`);
  return 0;
}

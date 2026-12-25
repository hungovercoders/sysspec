/** Contract-shaped queries over a SpecSource: one OpenAPI operation with
 * its references resolved, an ODCS data contract read as tables and
 * columns, the impact of changing a message or column, and validation of
 * a payload against a message schema.
 *
 * Same rules as core.ts: read-only, confined to declared artifacts,
 * bounded, and every miss names what does exist.
 */

import { Validator } from "@cfworker/json-schema";
import { parse } from "yaml";
import {
  alsoIn,
  artifactMeta,
  artifacts,
  callersOf,
  Chosen,
  chooseContract,
  clientIndex,
  journeysTaking,
  clientsConsuming,
  DEFAULT_MAX_BYTES,
  lifecycle,
  read,
  readYaml,
  service,
  skippable,
  serviceSlos,
  summaryOf,
  talkTo,
  utf8Len,
} from "./core.js";
import { conceptImpact, conceptLabels, ruleImpact } from "./concepts.js";
import { eventsNamed, eventsOf, identifiers, oneOf } from "./events.js";
import { splitGherkin } from "./gherkin.js";
import { resolvePointer } from "./pointer.js";
import { pyList, pyRepr, pySorted } from "./pyformat.js";
import { ArtifactMeta, ArtifactMissingError, ServiceEntry, SpecSource } from "./source/types.js";

type Dict = Record<string, any>;

const HTTP_METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];

function isRecord(v: unknown): v is Dict {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

async function yamlDoc(source: SpecSource, svc: ServiceEntry, a: ArtifactMeta): Promise<Dict> {
  return ((await readYaml(source, svc, a.path)) ?? {}) as Dict;
}

/** Inline every local `#/...` $ref under node, against doc. A reference
 * back into one already being expanded is left as `{$ref, circular: true}`;
 * external references are left as they are. */
export function resolveRefs(node: unknown, doc: unknown, stack: string[] = []): unknown {
  if (Array.isArray(node)) return node.map((n) => resolveRefs(n, doc, stack));
  if (!isRecord(node)) return node;
  const ref = node.$ref;
  if (typeof ref === "string" && ref.startsWith("#/")) {
    if (stack.includes(ref)) return { $ref: ref, circular: true };
    return resolveRefs(resolvePointer(doc, ref.slice(1)), doc, [...stack, ref]);
  }
  const out: Dict = {};
  for (const [k, v] of Object.entries(node)) out[k] = resolveRefs(v, doc, stack);
  return out;
}

// --------------------------------------------------------------------------
// get_operation
// --------------------------------------------------------------------------

export interface GetOperationArgs {
  service: string;
  operation_id?: string | null;
  method?: string | null;
  path?: string | null;
  max_bytes?: number;
}

export async function getOperation(source: SpecSource, args: GetOperationArgs): Promise<object> {
  const { operation_id = null, method = null, path: route = null, max_bytes = DEFAULT_MAX_BYTES } =
    args;
  const svc = await service(source, args.service);
  const specs = artifacts(svc).filter((a) => a.kind === "openapi");
  const events = artifacts(svc).filter((a) => a.kind === "asyncapi");
  if (specs.length === 0 && events.length === 0) {
    throw new Error(`Service ${pyRepr(svc.name)} declares no OpenAPI or AsyncAPI contract, so it has no operations`);
  }
  if ((method === null) !== (route === null)) {
    throw new Error("method and route go together: pass both, or operation_id instead");
  }

  const index: Dict[] = [];
  for (const a of specs) {
    const doc = await yamlDoc(source, svc, a);
    for (const [p, item] of Object.entries((doc.paths ?? {}) as Dict)) {
      if (!isRecord(item)) continue;
      for (const m of HTTP_METHODS) {
        const op = item[m];
        if (!isRecord(op)) continue;
        const hit =
          (operation_id !== null && op.operationId === operation_id) ||
          (method !== null && m === method.toLowerCase() && p === route);
        if (!hit) {
          index.push({
            kind: "http",
            operation_id: op.operationId ?? null,
            method: m.toUpperCase(),
            route: p,
            summary: summaryOf(op.summary),
          });
          continue;
        }
        const raw = {
          ...op,
          // Path-level parameters apply to every operation under the path.
          parameters: [...(item.parameters ?? []), ...(op.parameters ?? [])],
        };
        const resolved = resolveRefs(raw, doc) as Dict;
        const out: Dict = {
          service: svc.name,
          kind: "http",
          path: a.path,
          version: a.version ?? null,
          authority: "contract of record",
          method: m.toUpperCase(),
          route: p,
          operation_id: op.operationId ?? null,
          summary: summaryOf(op.summary),
          operation: resolved,
          refs_resolved: true,
          truncated: false,
        };
        if (typeof op.operationId === "string") {
          const callers = await callersOf(source, svc.name, op.operationId);
          if (callers.services.length) out.called_by = callers.services;
          if (callers.clients.length) out.called_by_clients = callers.clients;
        }
        if (utf8Len(JSON.stringify(out)) > max_bytes) {
          out.operation = raw;
          out.refs_resolved = false;
          out.truncated = true;
          out.note =
            `The resolved operation exceeds ${max_bytes} bytes, so its $refs are ` +
            "left as pointers - fetch each with get_artifact(section=...) or raise max_bytes.";
        }
        // The parameters and fields that mean a business concept, where
        // the suite declares any: pointers are into `operation` as returned.
        const concepts = await conceptLabels(source, svc, doc, "/paths", out.operation);
        if (concepts.length) out.concepts = concepts;
        return out;
      }
    }
  }
  // An event operation: what the service sends or receives on a channel,
  // with the messages it carries resolved the same way.
  for (const a of events) {
    const doc = await yamlDoc(source, svc, a);
    for (const [id, op] of Object.entries((doc.operations ?? {}) as Dict)) {
      if (!isRecord(op)) continue;
      const channel = (doc.channels as Dict | undefined)?.[refName(op.channel)];
      const address = isRecord(channel) && typeof channel.address === "string" ? channel.address : null;
      const summary = summaryOf(op.summary ?? op.description);
      if (operation_id !== id) {
        index.push({ kind: "event", operation_id: id, action: op.action ?? null, address, summary });
        continue;
      }
      const refs: unknown[] = Array.isArray(op.messages)
        ? op.messages
        : Object.keys(isRecord(channel) && isRecord(channel.messages) ? channel.messages : {}).map((name) => ({
            $ref: `#/components/messages/${name}`,
          }));
      const carried = (resolve: boolean) =>
        refs.map((ref) => {
          const body = resolveRefs(ref, doc) as Dict;
          const payload = (doc.components as Dict | undefined)?.messages?.[refName(ref)]?.payload ?? body.payload ?? {};
          return {
            name: refName(ref),
            ...(summaryOf(body.summary ?? body.title) ? { summary: summaryOf(body.summary ?? body.title) } : {}),
            ...(typeof body.contentType === "string" ? { content_type: body.contentType } : {}),
            payload: resolve ? resolveRefs(payload, doc) : payload,
          };
        });
      const services = [...(await source.loadServices()).values()];
      const on = (key: "produces" | "consumes") =>
        address === null
          ? []
          : pySorted(
              services
                .filter((s) => s.name !== svc.name && ((s.manifest[key] ?? []) as string[]).includes(address))
                .map((s) => s.name),
            );
      const out: Dict = {
        service: svc.name,
        kind: "event",
        path: a.path,
        version: a.version ?? null,
        authority: "contract of record",
        operation_id: id,
        action: op.action ?? null,
        address,
        // The other names its messages go by.
        identifiers: identifiers((await eventsOf(source, svc)).filter((e) => e.operation_id === id)),
        summary,
        messages: carried(true),
        refs_resolved: true,
        truncated: false,
        // Who is on the other end of the channel.
        ...(op.action === "receive" ? { produced_by: on("produces") } : { consumed_by: on("consumes") }),
      };
      if (utf8Len(JSON.stringify(out)) > max_bytes) {
        out.messages = carried(false);
        out.refs_resolved = false;
        out.truncated = true;
        out.note =
          `The resolved messages exceed ${max_bytes} bytes, so their payload $refs are ` +
          "left as pointers - fetch one with get_message_schema or raise max_bytes.";
      }
      return out;
    }
  }
  if (operation_id === null && method === null) {
    return { service: svc.name, operations: index };
  }
  // Asked by one of an event's other names: its message, its channel's
  // address or its CloudEvents type.
  if (operation_id !== null) {
    const id = oneOf(await eventsOf(source, svc), operation_id, "operation_id", pyRepr(svc.name));
    if (id && id !== operation_id) {
      return { asked_as: operation_id, ...(await getOperation(source, { ...args, operation_id: id })) };
    }
  }
  const wanted = operation_id !== null ? `operation_id ${pyRepr(operation_id)}` : `${method} ${route}`;
  const known = index.map((o) =>
    o.kind === "event"
      ? `${o.action} ${o.address} (${o.operation_id})`
      : `${o.method} ${o.route} (${o.operation_id ?? "no operationId"})`,
  );
  throw new Error(`No operation ${wanted} on ${pyRepr(svc.name)}. Operations: ${pyList(known)}`);
}

/** The last segment of a $ref: the key it names. */
function refName(ref: unknown): string {
  return String((ref as Dict | undefined)?.$ref ?? "").split("/").pop() ?? "";
}

// --------------------------------------------------------------------------
// get_data_contract
// --------------------------------------------------------------------------

export interface GetDataContractArgs {
  service: string;
  path?: string | null;
  table?: string | null;
}

function column(p: Dict): Dict {
  const out: Dict = {
    name: p.name ?? null,
    logical_type: p.logicalType ?? null,
    physical_type: p.physicalType ?? null,
    required: p.required === true,
    unique: p.unique === true,
    primary_key: p.primaryKey === true,
    description: summaryOf(p.description),
  };
  if (Array.isArray(p.enum)) out.enum = p.enum;
  if (Array.isArray(p.synonyms)) out.synonyms = p.synonyms;
  if (Array.isArray(p.quality)) out.quality = p.quality;
  // Property-level relationships: 'from' is this column, implicitly.
  if (Array.isArray(p.relationships)) out.relationships = p.relationships;
  if (p.partitioned === true) out.partitioned = true;
  return out;
}

function tableRelationships(t: Dict): Dict[] {
  const out: Dict[] = [...(t.relationships ?? [])];
  for (const p of t.properties ?? []) {
    for (const r of p?.relationships ?? []) out.push({ ...r, from: `${t.name}.${p.name}` });
  }
  return out;
}

export async function getDataContract(
  source: SpecSource,
  args: GetDataContractArgs,
): Promise<object> {
  const { path = null, table = null } = args;
  const svc = await service(source, args.service);
  let contracts = artifacts(svc).filter((a) => a.kind === "data-contract");
  if (contracts.length === 0) {
    throw new Error(`Service ${pyRepr(svc.name)} declares no data contracts`);
  }
  if (path !== null) {
    artifactMeta(svc, path); // throws listing declared artifacts if unknown
    contracts = contracts.filter((a) => a.path === path);
    if (contracts.length === 0) {
      throw new Error(`${pyRepr(path)} is not a data contract`);
    }
  }

  const docs: [ArtifactMeta, Dict][] = [];
  for (const a of contracts) docs.push([a, await yamlDoc(source, svc, a)]);

  if (table !== null) {
    const names: string[] = [];
    for (const [a, doc] of docs) {
      for (const t of (doc.schema ?? []) as Dict[]) {
        names.push(String(t?.name));
        if (t?.name !== table && t?.physicalName !== table) continue;
        // A column that means a business concept says which.
        const labels = new Map(
          (await conceptLabels(source, svc, doc, "/schema", { properties: t.properties ?? [] })).map((l) => [
            l.property as string,
            l.concept as string,
          ]),
        );
        return {
          service: svc.name,
          path: a.path,
          contract: doc.id ?? null,
          version: a.version ?? null,
          authority: "contract of record",
          table: t.name,
          physical_name: t.physicalName ?? null,
          description: summaryOf(t.description),
          columns: (t.properties ?? []).map((p: Dict) => {
            const concept = labels.get(String(p?.name));
            return concept ? { ...column(p), concept } : column(p);
          }),
          relationships: tableRelationships(t),
          quality: t.quality ?? [],
        };
      }
    }
    throw new Error(`No table ${pyRepr(table)} on ${pyRepr(svc.name)}. Tables: ${pyList(names)}`);
  }

  const overview = ([a, doc]: [ArtifactMeta, Dict]) => ({
    path: a.path,
    id: doc.id ?? null,
    name: doc.name ?? null,
    version: doc.version ?? null,
    status: doc.status ?? null,
    purpose: summaryOf(doc.description?.purpose),
    tables: ((doc.schema ?? []) as Dict[]).map((t) => ({
      name: t?.name ?? null,
      description: summaryOf(t?.description),
      column_count: (t?.properties ?? []).length,
      relationships: tableRelationships(t ?? {}).length,
    })),
  });

  if (path === null) {
    return { service: svc.name, contracts: docs.map(overview) };
  }
  const [a, doc] = docs[0];
  return {
    service: svc.name,
    ...overview([a, doc]),
    authority: "contract of record",
    description: doc.description ?? null,
    // Reader guidance is part of the gated contract, not a comment.
    context: doc.context ?? null,
    quality: doc.quality ?? [],
  };
}

// --------------------------------------------------------------------------
// impact
// --------------------------------------------------------------------------

export interface ImpactArgs {
  /** Required with message, column and operation; not used with concept and rule. */
  service?: string | null;
  message?: string | null;
  column?: string | null;
  operation?: string | null;
  /** A business concept, `<domain>/<name>`. */
  concept?: string | null;
  /** A concept's rule, `<domain>.<concept>.<rule>`. */
  rule?: string | null;
  /** The size the answer is kept to; what is cut is said. */
  max_bytes?: number;
}

/** The lists of an impact answer that grow with the suite. */
const GROWING = ["features", "scenarios", "relationships", "data_contracts", "journeys", "carried_by", "talk_to"];

/** An answer kept to max_bytes by shortening its longest lists, and
 * saying so: `truncated` gives, for each list cut, how many of how many
 * it kept. Nothing is cut silently, and what is not a list is never cut. */
export function boundLists<T extends object>(result: T, maxBytes: number): T {
  const size = (v: unknown) => utf8Len(JSON.stringify(v, null, 2));
  if (size(result) <= maxBytes) return result;
  const out: Dict = { ...result };
  const totals: Record<string, number> = {};
  for (;;) {
    const longest = GROWING.filter((k) => Array.isArray(out[k]) && out[k].length > 1).sort(
      (a, b) => size(out[b]) - size(out[a]),
    )[0];
    if (!longest) break;
    totals[longest] ??= out[longest].length;
    out[longest] = out[longest].slice(0, Math.ceil(out[longest].length / 2));
    if (size(out) <= maxBytes) break;
  }
  const truncated = Object.fromEntries(
    Object.entries(totals).map(([k, total]) => [k, { returned: out[k].length, total }]),
  );
  return {
    ...out,
    truncated,
    truncated_note:
      `Kept to ${maxBytes} bytes: the lists in truncated are cut short, each with how many of how many it kept. ` +
      "Raise max_bytes for the rest.",
  } as T;
}

/** The service's scenarios tagged with any of the operations: exact, by
 * `@operation:<id>`, where featureMentions can only match text. */
async function taggedScenarios(source: SpecSource, svc: ServiceEntry, operations: string[]): Promise<Dict[]> {
  const out: Dict[] = [];
  for (const a of artifacts(svc).filter((x) => x.kind === "feature")) {
    let text: string;
    try {
      text = await read(source, svc, a.path);
    } catch (err) {
      if (err instanceof ArtifactMissingError) continue;
      throw err;
    }
    const scenarios = splitGherkin(text)
      .scenarios.filter((s) => s.operations.some((id) => operations.includes(id)))
      .map((s) => s.name);
    if (scenarios.length) out.push({ path: a.path, scenarios });
  }
  return out;
}


async function operationImpact(source: SpecSource, svc: ServiceEntry, operation: string): Promise<object> {
  const known: string[] = [];
  let found: Dict | null = null;
  for (const a of artifacts(svc)) {
    if (a.kind === "openapi") {
      const doc = await yamlDoc(source, svc, a);
      for (const [route, item] of Object.entries((doc.paths ?? {}) as Dict)) {
        for (const method of HTTP_METHODS.filter((m) => isRecord(item) && isRecord(item[m]))) {
          const op = (item as Dict)[method] as Dict;
          if (typeof op.operationId !== "string") continue;
          known.push(op.operationId);
          if (op.operationId === operation && !found) {
            const callers = await callersOf(source, svc.name, operation);
            const talk = await talkTo(source, callers.services, callers.clients);
            found = {
              kind: "http",
              path: a.path,
              method: method.toUpperCase(),
              route,
              responses: Object.keys((op.responses ?? {}) as Dict),
              ...(op.deprecated === true ? { deprecated: true } : {}),
              // Who says it calls this: services (calls in service.yaml) and clients.
              called_by: callers.services,
              called_by_clients: callers.clients,
              // The client journeys that take it: behaviour beyond this service that a change reaches.
              journeys: await journeysTaking(source, svc.name, operation),
              talk_to: talk,
            };
          }
        }
      }
    }
    if (a.kind === "asyncapi") {
      const doc = await yamlDoc(source, svc, a);
      for (const [id, op] of Object.entries((doc.operations ?? {}) as Dict)) {
        known.push(id);
        if (id !== operation || found || !isRecord(op)) continue;
        const channelKey = String((op.channel as Dict | undefined)?.$ref ?? "").split("/").pop() ?? "";
        const address = (doc.channels as Dict | undefined)?.[channelKey]?.address;
        const messages = (Array.isArray(op.messages) ? op.messages : [])
          .map((m: Dict) => String(m?.$ref ?? "").split("/").pop())
          .filter(Boolean);
        const services = [...(await source.loadServices()).values()];
        const receives = op.action === "receive";
        const producers = address
          ? pySorted(services.filter((s) => (s.manifest.produces ?? []).includes(String(address))).map((s) => s.name))
          : [];
        // Who else listens: for a receive operation that is everyone but
        // this service, which is the one asking.
        const consumers = address
          ? pySorted(
              services
                .filter((s) => (s.manifest.consumes ?? []).includes(String(address)))
                .map((s) => s.name)
                .filter((name) => !(receives && name === svc.name)),
            )
          : [];
        const readers = address ? await clientsConsuming(source, String(address)) : [];
        // A send operation's change reaches whoever listens; a receive
        // operation's message is its producer's to change.
        const talk = receives
          ? await talkTo(source, producers.filter((p) => p !== svc.name))
          : await talkTo(source, consumers, readers);
        found = {
          kind: "event",
          path: a.path,
          action: op.action,
          address: address ?? null,
          messages,
          identifiers: identifiers((await eventsOf(source, svc)).filter((e) => e.operation_id === operation)),
          produced_by: producers,
          consumed_by: consumers,
          consumed_by_clients: readers,
          talk_to: talk,
          ...(receives
            ? {
                receive_note:
                  `${svc.name} receives this: the message is ` +
                  `${producers.filter((p) => p !== svc.name).join(", ") || "its producer"}'s to change, and what ` +
                  `${svc.name} does with it is what the scenarios below state. consumed_by is who else listens.`,
              }
            : {}),
        };
      }
    }
  }
  if (!found) {
    const id = oneOf(await eventsOf(source, svc), operation, "operation_id", pyRepr(svc.name));
    if (id && id !== operation) return { asked_as: operation, ...(await operationImpact(source, svc, id)) };
    throw new Error(
      `No operation ${pyRepr(operation)} on ${pyRepr(svc.name)}. Operations: ${pyList(pySorted(new Set(known)))}`,
    );
  }
  const features = await taggedScenarios(source, svc, [operation]);
  const count = features.reduce((n, f) => n + (f.scenarios as string[]).length, 0);
  // What the operation must meet: the SLOs naming it, and the service's own.
  const slos = (await serviceSlos(source, svc)).filter(
    (s) => s.about === "service" || s.operations.includes(operation),
  );
  return {
    service: svc.name,
    operation_id: operation,
    ...found,
    // The same key as message=: scenarios are the ones tagged with the
    // operation; features, where a mode has it, is text that names a thing.
    scenarios: features,
    slos,
    note:
      `${count} scenario(s) are tagged @operation:${operation}: they are the behaviour a change to it ` +
      "must keep or deliberately restate. Changing or removing one is a behaviour change " +
      "(check:compat lists it and asks for at least a minor).",
  };
}

/** Features in any service whose scenarios name any of the needles. A
 * `names` test, given, decides instead: (scenario text, service) -> does
 * this scenario name the thing. */
async function featureMentions(
  source: SpecSource,
  needles: string[],
  names?: (gherkin: string, service: string) => boolean,
): Promise<Dict[]> {
  const out: Dict[] = [];
  for (const svc of (await source.loadServices()).values()) {
    for (const a of artifacts(svc).filter((x) => x.kind === "feature")) {
      let text: string;
      try {
        text = await read(source, svc, a.path);
      } catch (err) {
        if (err instanceof ArtifactMissingError) continue;
        throw err;
      }
      const scenarios = splitGherkin(text)
        .scenarios.filter((s) => (names ? names(s.gherkin, svc.name) : needles.some((n) => s.gherkin.includes(n))))
        .map((s) => s.name);
      if (scenarios.length) out.push({ service: svc.name, path: a.path, scenarios });
    }
  }
  return out;
}

/** Is `word` in `text` as a whole name - not inside a longer one? */
function namesWord(text: string, word: string): boolean {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`).test(text);
}

async function messageImpact(source: SpecSource, svc: ServiceEntry, message: string): Promise<object> {
  const addresses = new Set<string>();
  const known: string[] = [];
  const operations: string[] = [];
  for (const a of artifacts(svc).filter((x) => x.kind === "asyncapi")) {
    const doc = await yamlDoc(source, svc, a);
    known.push(...Object.keys(doc.components?.messages ?? {}));
    for (const [id, op] of Object.entries((doc.operations ?? {}) as Dict)) {
      const carried = (isRecord(op) && Array.isArray(op.messages) ? op.messages : []).map((m: Dict) =>
        String(m?.$ref ?? "").split("/").pop(),
      );
      if (carried.includes(message) && !operations.includes(id)) operations.push(id);
    }
    for (const channel of Object.values((doc.channels ?? {}) as Dict)) {
      if (!isRecord(channel) || !channel.address) continue;
      for (const [key, m] of Object.entries((channel.messages ?? {}) as Dict)) {
        const ref = isRecord(m) && typeof m.$ref === "string" ? m.$ref.split("/").pop() : null;
        if (key === message || ref === message) addresses.add(String(channel.address));
      }
    }
  }
  const events = await eventsOf(source, svc);
  if (!known.includes(message)) {
    const name = oneOf(events, message, "message", pyRepr(svc.name));
    if (name && name !== message) return { asked_as: message, ...(await messageImpact(source, svc, name)) };
    throw new Error(
      `No message ${pyRepr(message)} on ${pyRepr(svc.name)}. Messages: ${pyList(pySorted(known))}`,
    );
  }
  const named = identifiers(events.filter((e) => e.message === message));
  const services = await source.loadServices();
  const clientReaders = new Map<string, string[]>();
  for (const address of addresses) clientReaders.set(address, await clientsConsuming(source, address));
  const channels = pySorted(addresses).map((address) => ({
    address,
    consumed_by_clients: clientReaders.get(address)!,
    produced_by: pySorted(
      [...services.values()].filter((s) => (s.manifest.produces ?? []).includes(address)).map((s) => s.name),
    ),
    consumed_by: pySorted(
      [...services.values()].filter((s) => (s.manifest.consumes ?? []).includes(address)).map((s) => s.name),
    ),
  }));

  // Data contracts that record the stream: their text names the address.
  const records: Dict[] = [];
  for (const s of services.values()) {
    for (const a of artifacts(s).filter((x) => x.kind === "data-contract")) {
      let text: string;
      try {
        text = await read(source, s, a.path);
      } catch (err) {
        if (err instanceof ArtifactMissingError) continue;
        throw err;
      }
      const hits = [...addresses].filter((addr) => text.includes(addr));
      if (hits.length) records.push({ service: s.name, path: a.path, mentions: pySorted(hits) });
    }
  }

  const consumers = pySorted(new Set(channels.flatMap((c) => c.consumed_by)));
  const clients = pySorted(new Set([...clientReaders.values()].flat()));
  const pin = await source.pinned();
  // A consumer declares the messages it receives too: its copy of what
  // the producer publishes. A change is the producer's to make, so the
  // answer says whose message this is and does not tell a consumer that
  // it would break the others.
  const owners = pySorted(new Set(channels.flatMap((c) => c.produced_by))).filter((p) => p !== svc.name);
  const isCopy = channels.length > 0 && channels.every((c) => !c.produced_by.includes(svc.name)) && owners.length > 0;
  if (isCopy) {
    const talk = await talkTo(source, owners);
    return {
      service: svc.name,
      message,
      identifiers: named,
      copy_of: owners.map((owner) => ({ service: owner, message })),
      channels,
      talk_to: talk,
      operations,
      scenarios: await taggedScenarios(source, svc, operations),
      note:
        `${svc.name} receives ${message}: this is its copy of what ${owners.join(", ")} publishes, and it is ` +
        `${owners.join(", ")}'s to change. For who a change reaches, ask ` +
        `impact(service=${pyRepr(owners[0])}, message=${pyRepr(message)}). What ${svc.name} does with the ` +
        "message is what the scenarios above state.",
    };
  }
  const talk = await talkTo(source, consumers, clients);
  return {
    service: svc.name,
    message,
    identifiers: named,
    channels,
    consumers,
    clients,
    // The teams behind those consumers: who to agree a change with.
    talk_to: talk,
    operations,
    scenarios: await taggedScenarios(source, svc, operations),
    features: await featureMentions(source, [`"${message}"`, ...[...addresses].map((a) => `"${a}"`)]),
    data_contracts: records,
    note: pin
      ? `Only ${pin.several ? "what this repository pins" : "this service"} is visible here, so who ${pin.several ? "else " : ""}consumes this message's channels cannot be said: ask the suite itself ` +
        "(its hosted endpoint, or its repository) who a change reaches. A change still takes the version gates."
      : consumers.length + clients.length === 0
        ? "No service or declared client consumes this message's channels; a change still takes the version gates."
        : `A breaking change to ${message} breaks ${[...consumers, ...clients].join(", ")}: it needs a new major ` +
          "channel (.vN) or their agreement, and a major service bump.",
  };
}

/** Does an ODCS relationship end name the column: shorthand
 * `table.column` by name, or the qualified `schema/<id>/properties/<id>`
 * form by id? A cross-file end must also name a file with the target's
 * basename. */
function refersTo(
  ref: unknown,
  target: { table: string; tableId: string; col: string; colId: string; file: string },
): boolean {
  const raw = String(ref ?? "");
  const [file, pointer] = raw.includes("#") ? raw.split("#") : [null, raw];
  if (file && file.split("/").pop() !== target.file.split("/").pop()) return false;
  if (pointer === `${target.table}.${target.col}`) return true;
  const parts = pointer.split("/").filter(Boolean);
  const at = parts.indexOf("properties");
  return (
    parts[0] === "schema" &&
    parts[1] === target.tableId &&
    at !== -1 &&
    parts[at + 1] === target.colId
  );
}

async function columnImpact(source: SpecSource, svc: ServiceEntry, target: string): Promise<object> {
  const [table, col] = target.split(".");
  if (!table || !col) {
    throw new Error(`column must be <table>.<column>, got ${pyRepr(target)}`);
  }
  // It must exist: an impact report on a typo would read as "safe to change".
  let found: { table: string; tableId: string; col: string; colId: string; file: string } | null =
    null;
  const tables: string[] = [];
  for (const a of artifacts(svc).filter((x) => x.kind === "data-contract")) {
    for (const t of ((await yamlDoc(source, svc, a)).schema ?? []) as Dict[]) {
      tables.push(String(t?.name));
      const p = t?.name === table ? (t.properties ?? []).find((x: Dict) => x?.name === col) : null;
      if (p && !found) {
        found = {
          table,
          tableId: String(t.id ?? t.name),
          col,
          colId: String(p.id ?? p.name),
          file: a.path,
        };
      }
    }
  }
  if (!found) {
    throw new Error(
      `No column ${pyRepr(target)} in ${pyRepr(svc.name)}'s data contracts. Tables: ${pyList(tables)}`,
    );
  }
  const relationships: Dict[] = [];
  for (const s of (await source.loadServices()).values()) {
    for (const a of artifacts(s).filter((x) => x.kind === "data-contract")) {
      let doc: Dict;
      try {
        doc = await yamlDoc(source, s, a);
      } catch (err) {
        if (skippable(source, err)) continue;
        throw err;
      }
      for (const t of (doc.schema ?? []) as Dict[]) {
        for (const r of tableRelationships(t ?? {})) {
          const ends = [...[r.to].flat(), ...[r.from].flat()];
          // A shorthand end is local to its own document.
          const local = (e: unknown) => String(e ?? "").includes("#") || (s.name === svc.name && a.path === found!.file);
          if (ends.some((e) => local(e) && refersTo(e, found!))) {
            relationships.push({ service: s.name, path: a.path, table: t.name, ...r });
          }
        }
      }
    }
  }
  // The clients that declare they read this data contract: a change to
  // any of it reaches them.
  const readers = pySorted(
    [...(await clientIndex(source)).values()]
      .filter((c) => c.reads.some((r) => r.service === svc.name && r.path === found!.file))
      .map((c) => c.name),
  );
  const talk = await talkTo(source, [], readers);
  // A scenario names the column when it is one of this service's and
  // has the column's name as a word, or - in any service - when it names
  // the table too. A bare `order_id` in another service's scenario is
  // that service's own field, not this column.
  const features = await featureMentions(source, [], (gherkin, name) =>
    name === svc.name
      ? namesWord(gherkin, col)
      : namesWord(gherkin, `${table}.${col}`) || (namesWord(gherkin, table) && namesWord(gherkin, col)),
  );
  return {
    service: svc.name,
    column: target,
    path: found.file,
    relationships,
    read_by_clients: readers,
    talk_to: talk,
    features,
    note:
      "Removing or retyping a column is breaking (check:compat asks for a major); every " +
      "relationship listed above stops resolving if it goes" +
      (readers.length ? `, and ${readers.join(", ")} read${readers.length === 1 ? "s" : ""} this data contract.` : "."),
  };
}

export async function impact(source: SpecSource, args: ImpactArgs): Promise<object> {
  const message = args.message ?? null;
  const col = args.column ?? null;
  const operation = args.operation ?? null;
  const concept = args.concept ?? null;
  const rule = args.rule ?? null;
  if ([message, col, operation, concept, rule].filter((x) => x !== null).length !== 1) {
    throw new Error(
      "Pass exactly one of message= (an AsyncAPI message), column= (<table>.<column>), " +
        "operation_id= (an operationId or AsyncAPI operation), concept= (<domain>/<name>) " +
        "or rule= (<domain>.<concept>.<rule>)",
    );
  }
  // A concept and a rule belong to a domain, not to one service.
  const budget = args.max_bytes ?? DEFAULT_MAX_BYTES;
  if (concept !== null) return boundLists(await conceptImpact(source, concept), budget);
  if (rule !== null) {
    return boundLists(
      await ruleImpact(source, rule, (s, op) => operationImpact(source, s, op) as Promise<Dict>),
      budget,
    );
  }
  if (!args.service) throw new Error("service= is required with message=, column= or operation_id=");
  const svc = await service(source, args.service);
  const out = boundLists(
    operation !== null
      ? await operationImpact(source, svc, operation)
      : message !== null
        ? await messageImpact(source, svc, message)
        : await columnImpact(source, svc, col!),
    budget,
  );
  // A change to a service on its way out, or not yet released, reads differently.
  const life = lifecycle(svc.manifest);
  if (life.status === "published") return out;
  return {
    ...out,
    service_status: life.status,
    ...(life.deprecation !== undefined ? { deprecation: life.deprecation } : {}),
    lifecycle_note:
      life.status === "deprecated"
        ? "This service is deprecated: its consumers are being asked to move, so prefer retiring over extending it."
        : "This service is a draft: nothing is released or pinned yet, so it changes without version bumps.",
  };
}

// --------------------------------------------------------------------------
// validate_payload
// --------------------------------------------------------------------------

export interface ValidatePayloadArgs {
  service: string;
  /** A named message or component schema; or operation_id. */
  message?: string | null;
  /** An operation: its request body, the response named by `response`,
   * or the one message an event operation carries. */
  operation_id?: string | null;
  /** With operation_id: the status of the response to check against. */
  response?: string | number | null;
  payload: unknown;
  /** The contract to validate against, where more than one declares the name. */
  path?: string | null;
}

/** OpenAPI 3.0 spells "may be null" as nullable: true beside the type;
 * JSON Schema spells it as a type union. */
function nullableToUnion(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(nullableToUnion);
  if (!isRecord(node)) return node;
  const out: Dict = {};
  for (const [k, v] of Object.entries(node)) out[k] = nullableToUnion(v);
  if (out.nullable === true && typeof out.type === "string") out.type = [out.type, "null"];
  delete out.nullable;
  return out;
}

/** How many errors validate_payload lists: a payload wrong in ten
 * thousand places is wrong in the same way throughout. */
export const MAX_ERRORS = 50;

/** The JSON body a request or a response declares, if any. */
function jsonBody(content: unknown): unknown {
  if (!isRecord(content)) return undefined;
  const type = Object.keys(content).find((t) => /(^|[/+])json\b/.test(t));
  return type ? (content[type] as Dict | undefined)?.schema : undefined;
}

export async function validatePayload(source: SpecSource, args: ValidatePayloadArgs): Promise<object> {
  const svc = await service(source, args.service);
  const operationId = args.operation_id ?? null;
  const response = args.response === null || args.response === undefined ? null : String(args.response);
  if ((args.message === null || args.message === undefined) === (operationId === null)) {
    throw new Error(
      "Pass message= (a named message or schema) or operation_id= (the request body of an HTTP operation, " +
        "a response of it with response=<status>, or the message of an event operation), and not both.",
    );
  }
  if (response !== null && operationId === null) {
    throw new Error("response= goes with operation_id=: it names which response of that operation to check against.");
  }
  let payload = args.payload;
  if (typeof payload === "string") {
    try {
      payload = JSON.parse(payload);
    } catch (err) {
      throw new Error(`payload is not valid JSON: ${err instanceof Error ? err.message : err}`);
    }
  }

  if (payload === undefined) {
    throw new Error("payload is required: the JSON value to validate, as an object or a JSON string.");
  }

  const explicit = args.path !== null && args.path !== undefined;
  const what = `${pyRepr(operationId ?? args.message ?? "")} on ${pyRepr(svc.name)}`;
  const known: string[] = [];
  // The contract named by path=, else an AsyncAPI message before an
  // OpenAPI schema of the same name, and within a kind the newest live
  // major.
  type Found = { kind: string; schema: unknown; part?: string };
  const candidates: [ArtifactMeta, Found][] = [];
  for (const kind of ["asyncapi", "openapi"]) {
    for (const a of artifacts(svc).filter((x) => x.kind === kind)) {
      const doc = await yamlDoc(source, svc, a);
      if (operationId === null) {
        const pool = (kind === "asyncapi" ? doc.components?.messages : doc.components?.schemas) ?? {};
        known.push(...Object.keys(pool));
        if (!isRecord(pool[args.message!])) continue;
        const body = pool[args.message!];
        let schema = resolveRefs(kind === "asyncapi" ? body.payload ?? {} : body, doc);
        if (kind === "openapi") schema = nullableToUnion(schema);
        candidates.push([a, { kind, schema }]);
        continue;
      }
      if (kind === "asyncapi") {
        // An event operation: the message it carries.
        known.push(...Object.keys((doc.operations ?? {}) as Dict));
        const op = (doc.operations as Dict | undefined)?.[operationId];
        if (!isRecord(op)) continue;
        if (response !== null) {
          throw new Error(`${pyRepr(operationId)} is an event operation: it has messages, not responses. Leave response= out.`);
        }
        const channel = (doc.channels as Dict | undefined)?.[refName(op.channel)];
        const names: string[] = Array.isArray(op.messages)
          ? op.messages.map(refName)
          : Object.keys(isRecord(channel) && isRecord(channel.messages) ? channel.messages : {});
        if (names.length !== 1) {
          throw new Error(
            `${pyRepr(operationId)} carries ${names.length} messages (${pyList(names)}), so which one to check ` +
              "against is not said. Pass message= instead.",
          );
        }
        const body = (doc.components as Dict | undefined)?.messages?.[names[0]];
        candidates.push([
          a,
          { kind, schema: resolveRefs(isRecord(body) ? body.payload ?? {} : {}, doc), part: `message ${names[0]}` },
        ]);
        continue;
      }
      for (const item of Object.values((doc.paths ?? {}) as Dict)) {
        for (const m of HTTP_METHODS.filter((x) => isRecord(item) && isRecord(item[x]))) {
          const op = (item as Dict)[m] as Dict;
          if (typeof op.operationId === "string") known.push(op.operationId);
          if (op.operationId !== operationId) continue;
          let declared: unknown;
          let part: string;
          if (response === null) {
            declared = jsonBody((resolveRefs(op.requestBody ?? {}, doc) as Dict).content);
            part = "request body";
            if (declared === undefined) {
              throw new Error(
                `${pyRepr(operationId)} takes no JSON request body. To check one of its responses pass ` +
                  `response=<status>: ${pyList(Object.keys((op.responses ?? {}) as Dict))}`,
              );
            }
          } else {
            const responses = (op.responses ?? {}) as Dict;
            if (!(response in responses)) {
              throw new Error(
                `${pyRepr(operationId)} declares no response ${pyRepr(response)}. Responses: ${pyList(Object.keys(responses))}`,
              );
            }
            declared = jsonBody((resolveRefs(responses[response], doc) as Dict).content);
            part = `response ${response}`;
            if (declared === undefined) {
              throw new Error(`Response ${pyRepr(response)} of ${pyRepr(operationId)} has no JSON body to check against.`);
            }
          }
          candidates.push([a, { kind, schema: nullableToUnion(resolveRefs(declared, doc)), part }]);
        }
      }
    }
  }
  const chosen: Chosen<Found> | null = chooseContract(candidates, args.path, what);
  if (chosen === null) {
    // Asked by one of an event's other names.
    const events = await eventsOf(source, svc);
    const asked = operationId ?? args.message ?? "";
    const name = oneOf(events, asked, operationId === null ? "message" : "operation_id", pyRepr(svc.name));
    if (name && name !== asked) {
      const again = await validatePayload(
        source,
        operationId === null ? { ...args, message: name } : { ...args, operation_id: name },
      );
      return { asked_as: asked, ...again };
    }
    throw new Error(
      operationId === null
        ? `No message or schema ${pyRepr(args.message ?? "")} on ${pyRepr(svc.name)}. ` +
            `Known: ${pyList(pySorted(new Set(known)))}`
        : `No operation ${pyRepr(operationId)} on ${pyRepr(svc.name)}. Operations: ${pyList(pySorted(new Set(known)))}`,
    );
  }
  const schema = chosen.value.schema;
  const origin = chosen.value.kind;
  const version = chosen.artifact.version ?? null;

  let found: { valid: boolean; errors: Parameters<typeof leafErrors>[0] };
  let partial = false;
  try {
    found = new Validator(schema as Dict, "7", false).validate(payload);
  } catch (err) {
    // A payload wrong in hundreds of thousands of places is more than
    // the validator can list: stop at the first of them instead.
    if (!(err instanceof RangeError)) throw err;
    found = new Validator(schema as Dict, "7", true).validate(payload);
    partial = true;
  }
  const errors = found.valid ? [] : leafErrors(found.errors, schema as Dict);
  const cut = errors.length > MAX_ERRORS;
  return {
    service: svc.name,
    ...(operationId === null ? { message: args.message } : { operation_id: operationId, checked: chosen.value.part }),
    source: origin,
    path: chosen.artifact.path,
    version,
    valid: found.valid,
    errors: cut ? errors.slice(0, MAX_ERRORS) : errors,
    ...(cut
      ? {
          error_count: errors.length,
          errors_truncated: true,
          note: `The first ${MAX_ERRORS} of ${errors.length} errors. Fix those and validate again: the rest are usually the same mistake repeated.`,
        }
      : {}),
    ...(partial
      ? {
          errors_truncated: true,
          note: "The payload is too large to list every error in, so these are the first found. Validate a smaller sample of it for the rest.",
        }
      : {}),
    ...alsoIn(chosen, explicit),
  };
}

// Keywords whose errors only say "a child failed" - the child's own
// error carries the detail.
const WRAPPERS = new Set(["properties", "items", "prefixItems", "allOf", "$ref", "false"]);

/** The validator's error list, reduced to what a reader acts on: leaf
 * errors with their instance path. Its additionalProperties errors are
 * rewritten as "unexpected property", and dropped for properties the
 * schema does declare (the validator also reports a declared property
 * that failed its own subschema as un-evaluated). */
function leafErrors(
  errors: { keyword: string; keywordLocation: string; instanceLocation: string; error: string }[],
  schema: Dict,
): { path: string; message: string }[] {
  const out: { path: string; message: string }[] = [];
  const seen = new Set<string>();
  for (const e of errors) {
    if (WRAPPERS.has(e.keyword)) continue;
    let path = e.instanceLocation.replace(/^#/, "") || "/";
    let message = e.error;
    if (e.keyword === "additionalProperties") {
      const name = /Property "([^"]+)"/.exec(e.error)?.[1];
      if (name === undefined) continue;
      const parentPointer = e.keywordLocation.replace(/^#/, "").replace(/\/additionalProperties$/, "");
      let parent: unknown;
      try {
        parent = parentPointer ? resolvePointer(schema, parentPointer) : schema;
      } catch {
        parent = null;
      }
      if (isRecord(parent) && isRecord(parent.properties) && name in parent.properties) continue;
      path = `${path === "/" ? "" : path}/${name}`;
      message = `unexpected property "${name}" - the schema does not allow additional properties`;
    }
    const key = `${path}\u0000${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ path, message });
  }
  return out;
}

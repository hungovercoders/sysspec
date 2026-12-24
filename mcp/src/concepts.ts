/** What a business concept, or one of its rules, reaches.
 *
 * A concepts file says which identifier means a concept in its domain's
 * contracts. Three rules then say what a property means wherever it is:
 * in a domain's own contracts it is that domain's concept; in a
 * consumer's copy of a message it means what the producer's domain says;
 * and a domain that declares a relationship to another domain's concept
 * carries that concept under its identifier. `meaningOf` is those rules;
 * the impact of a concept and of a rule are read off them.
 */

import { parse } from "yaml";
import {
  artifacts,
  clientIndex,
  Concept,
  conceptEntry,
  conceptList,
  noSuch,
  read,
  readYaml,
  reach,
  skippable,
  talkTo,
  teamIndex,
} from "./core.js";
import { splitGherkin } from "./gherkin.js";
import { pyList, pyRepr, pySorted } from "./pyformat.js";
import { ArtifactMissingError, ServiceEntry, SpecSource } from "./source/types.js";

type Dict = Record<string, any>;
const isRecord = (v: unknown): v is Dict => typeof v === "object" && v !== null && !Array.isArray(v);
const CONTRACT_KINDS = new Set(["asyncapi", "openapi", "data-contract"]);

/** The rule ids on the tag lines of a block of Gherkin. */
export function ruleTags(block: string): string[] {
  const ids: string[] = [];
  for (const line of block.split("\n")) {
    const stripped = line.trim();
    if (!stripped.startsWith("@")) {
      if (stripped && !stripped.startsWith("#")) break;
      continue;
    }
    for (const m of stripped.matchAll(/@rule:([\w.-]+)/g)) if (!ids.includes(m[1])) ids.push(m[1]);
  }
  return ids;
}

/** How a place in a contract comes to mean a concept. */
export type Via = "domain" | "copy" | "reference";

export interface Meanings {
  concepts: Concept[];
  /** The concept a property of this name means in a domain, and how. */
  inDomain(domain: string, property: string): { concept: Concept; via: "domain" | "reference" } | null;
  /** The domain that speaks at a place in a service's contract: the
   * producer's for a copy of a received message, else the service's. */
  speaker(svc: ServiceEntry, doc: Dict, pointer: string): { domain: string; copyOf: string | null };
  /** The concept a property means at a place in a service's contract. */
  meaningOf(svc: ServiceEntry, doc: Dict, pointer: string, property: string): { concept: Concept; via: Via; from?: string } | null;
}

export async function meanings(source: SpecSource): Promise<Meanings> {
  const concepts = await conceptList(source);
  const byRef = new Map(concepts.map((c) => [`${c.domain}/${c.name}`, c]));
  const services = [...(await source.loadServices()).values()];
  const producerOf = (address: string) => services.find((s) => (s.manifest.produces ?? []).includes(address));

  const inDomain: Meanings["inDomain"] = (domain, property) => {
    const own = concepts.find((c) => c.domain === domain && c.identified_by === property);
    if (own) return { concept: own, via: "domain" };
    // Another concept, carried under its identifier because this domain
    // says how one of its own concepts relates to it.
    for (const c of concepts.filter((x) => x.domain === domain)) {
      for (const r of c.relationships) {
        const target = byRef.get(r.to);
        if (target && target.domain !== domain && target.identified_by === property) {
          return { concept: target, via: "reference" };
        }
      }
    }
    return null;
  };

  const speaker: Meanings["speaker"] = (svc, doc, pointer) => {
    const own = { domain: String(svc.manifest.domain ?? ""), copyOf: null };
    const m = /^\/components\/messages\/([^/]+)/.exec(pointer);
    if (!m || !isRecord(doc.operations)) return own;
    const message = m[1].replace(/~1/g, "/").replace(/~0/g, "~");
    let received: string | null = null;
    for (const op of Object.values(doc.operations as Dict)) {
      if (!isRecord(op)) continue;
      const carries = (Array.isArray(op.messages) ? op.messages : []).some(
        (x: Dict) => String(x?.$ref ?? "").split("/").pop() === message,
      );
      if (!carries) continue;
      if (op.action !== "receive") return own; // it sends it: the message is its own
      const key = String((op.channel as Dict | undefined)?.$ref ?? "").split("/").pop() ?? "";
      const address = (doc.channels as Dict | undefined)?.[key]?.address;
      const producer = typeof address === "string" ? producerOf(address) : undefined;
      if (producer && producer.name !== svc.name) received = producer.name;
    }
    if (received === null) return own;
    const producer = services.find((s) => s.name === received)!;
    return { domain: String(producer.manifest.domain ?? ""), copyOf: producer.name };
  };

  // A relationship inside the domain is by a concept's own identifier
  // already; `inDomain` covers both.
  const meaningOf: Meanings["meaningOf"] = (svc, doc, pointer, property) => {
    const who = speaker(svc, doc, pointer);
    const found = inDomain(who.domain, property);
    if (!found) return null;
    return who.copyOf ? { concept: found.concept, via: "copy", from: who.copyOf } : found;
  };

  return { concepts, inDomain, speaker, meaningOf };
}

/** Every place a contract declares a property: schema properties, ODCS
 * columns and OpenAPI parameters, each with the pointer to it. */
export function propertyPlaces(doc: unknown): { name: string; pointer: string }[] {
  const out: { name: string; pointer: string }[] = [];
  const esc = (k: string) => k.replaceAll("~", "~0").replaceAll("/", "~1");
  const walk = (node: unknown, at: string) => {
    if (Array.isArray(node)) {
      node.forEach((n, i) => walk(n, `${at}/${i}`));
      return;
    }
    if (!isRecord(node)) return;
    for (const [key, value] of Object.entries(node)) {
      const here = `${at}/${esc(key)}`;
      if (key === "properties" && isRecord(value)) {
        for (const name of Object.keys(value)) out.push({ name, pointer: `${here}/${esc(name)}` });
      } else if ((key === "properties" || key === "parameters") && Array.isArray(value)) {
        value.forEach((p, i) => {
          if (isRecord(p) && typeof p.name === "string") out.push({ name: p.name, pointer: `${here}/${i}` });
        });
      }
      walk(value, here);
    }
  };
  walk(doc, "");
  return out;
}

/** The properties under one part of a contract that mean a concept:
 * `at` is where that part sits in `doc` (it decides whose language is
 * spoken there), and each pointer is relative to `node`. Empty when the
 * suite declares no concepts, or none is meant. */
export async function conceptLabels(
  source: SpecSource,
  svc: ServiceEntry,
  doc: Dict,
  at: string,
  node: unknown,
): Promise<Dict[]> {
  const index = await meanings(source);
  if (index.concepts.length === 0) return [];
  const out: Dict[] = [];
  for (const place of propertyPlaces(node)) {
    const meaning = index.meaningOf(svc, doc, at, place.name);
    if (!meaning) continue;
    out.push({
      property: place.name,
      pointer: place.pointer,
      concept: `${meaning.concept.domain}/${meaning.concept.name}`,
      // domain: this service's own domain says so; copy: the producer's
      // does, of a message this service receives; reference: its domain
      // declares a relationship to another domain's concept.
      via: meaning.via,
      ...(meaning.from ? { copy_of: meaning.from } : {}),
    });
  }
  return out;
}

async function contractDocs(source: SpecSource): Promise<{ svc: ServiceEntry; path: string; doc: Dict }[]> {
  const out: { svc: ServiceEntry; path: string; doc: Dict }[] = [];
  for (const svc of (await source.loadServices()).values()) {
    for (const a of artifacts(svc).filter((x) => CONTRACT_KINDS.has(x.kind))) {
      try {
        const doc = await readYaml(source, svc, a.path);
        if (isRecord(doc)) out.push({ svc, path: a.path, doc });
      } catch (err) {
        if (skippable(source, err)) continue;
        throw err;
      }
    }
  }
  return out;
}

interface Holder {
  /** The service or client whose feature file it is. */
  service?: string;
  client?: string;
  path: string;
  scenario: string;
  operations: string[];
}

/** Every scenario tagged with a rule, in services' features and clients'
 * journeys, by rule id. */
async function ruleHolders(source: SpecSource): Promise<Map<string, Holder[]>> {
  const out = new Map<string, Holder[]>();
  const take = (text: string, where: { service?: string; client?: string; path: string }) => {
    const { header, scenarios } = splitGherkin(text);
    const featureRules = ruleTags(header);
    for (const s of scenarios) {
      for (const id of new Set([...featureRules, ...ruleTags(s.gherkin)])) {
        out.set(id, [...(out.get(id) ?? []), { ...where, scenario: s.name, operations: s.operations }]);
      }
    }
  };
  for (const svc of (await source.loadServices()).values()) {
    for (const a of artifacts(svc).filter((x) => x.kind === "feature")) {
      try {
        take(await read(source, svc, a.path), { service: svc.name, path: a.path });
      } catch (err) {
        if (err instanceof ArtifactMissingError) continue;
        throw err;
      }
    }
  }
  for (const client of (await clientIndex(source)).values()) {
    for (const j of client.journeys) if (j.text !== null) take(j.text, { client: client.name, path: j.path });
  }
  return out;
}

const NO_CONCEPTS =
  "This suite declares no business concepts (specs/concepts/<domain>.yaml), so nothing says what a field means beyond its contract.";

function find(concepts: Concept[], ref: string): Concept {
  if (concepts.length === 0) throw new Error(NO_CONCEPTS);
  const known = pySorted(concepts.map((c) => `${c.domain}/${c.name}`));
  const matches = ref.includes("/")
    ? concepts.filter((c) => `${c.domain}/${c.name}` === ref)
    : concepts.filter((c) => c.name === ref);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new Error(
      `${pyRepr(ref)} is a concept in more than one domain: name it <domain>/<name> ` +
        `(${matches.map((c) => `${c.domain}/${c.name}`).join(", ")})`,
    );
  }
  throw new Error(`No concept ${pyRepr(ref)}. Concepts: ${pyList(known)}`);
}

export async function conceptImpact(source: SpecSource, ref: string): Promise<object> {
  const index = await meanings(source);
  const concept = find(index.concepts, ref);
  const full = `${concept.domain}/${concept.name}`;

  // Every contract property that means it, grouped by file and by how.
  const groups = new Map<string, Dict>();
  if (concept.identified_by) {
    for (const { svc, path, doc } of await contractDocs(source)) {
      for (const place of propertyPlaces(doc)) {
        if (place.name !== concept.identified_by) continue;
        const meaning = index.meaningOf(svc, doc, place.pointer, place.name);
        if (!meaning || meaning.concept !== concept) continue;
        const key = `${svc.name}\n${path}\n${meaning.via}\n${meaning.from ?? ""}`;
        const group = groups.get(key) ?? {
          service: svc.name,
          path,
          // domain: a contract of its own domain; copy: a consumer's copy
          // of a message that domain produces; reference: another domain
          // that declares a relationship to it.
          via: meaning.via,
          ...(meaning.from ? { copy_of: meaning.from } : {}),
          pointers: [] as string[],
        };
        group.pointers.push(place.pointer);
        // A data contract column, by the name impact(column=) takes.
        const col = /^\/schema\/(\d+)\/properties\/\d+$/.exec(place.pointer);
        const table = col ? doc.schema?.[Number(col[1])]?.name : undefined;
        if (typeof table === "string") group.columns = [...(group.columns ?? []), `${table}.${place.name}`];
        groups.set(key, group);
      }
    }
  }
  const carriedBy = [...groups.values()];

  const holders = await ruleHolders(source);
  const rules = concept.rules.map((r) => ({
    ...r,
    scenarios: (holders.get(r.id) ?? []).map(({ operations: _ops, ...h }) => h),
  }));
  // The concepts that say how they relate to this one.
  const relatedFrom = index.concepts
    .filter((c) => c !== concept)
    .flatMap((c) => c.relationships.filter((r) => r.to === full).map((r) => ({ concept: `${c.domain}/${c.name}`, as: r.as })));

  const carriers = pySorted(new Set(carriedBy.map((g) => g.service as string)));
  const services = pySorted(new Set([...(concept.owner ? [concept.owner] : []), ...carriers]));
  const talk = await talkTo(source, services);
  return {
    concept: full,
    title: concept.title,
    definition: concept.definition,
    ...(concept.external ? { external: true } : { owner: concept.owner }),
    ...(concept.identified_by ? { identified_by: concept.identified_by } : {}),
    represented_by: concept.represented_by,
    carried_by: carriedBy,
    ...(concept.relationships.length ? { relationships: concept.relationships } : {}),
    ...(relatedFrom.length ? { related_from: relatedFrom } : {}),
    ...(concept.terms.length ? { terms: concept.terms } : {}),
    rules,
    services,
    ...(talk.length ? { talk_to: talk } : {}),
    note:
      (concept.identified_by
        ? `${carriers.length} service(s) carry ${concept.title} as ${concept.identified_by}: a change to what it is, ` +
          "or to its identifier, reaches each of them."
        : `${concept.title} has no identifier, so only what represents it is listed.`) +
      (rules.length ? " Each rule is held by the scenarios listed with it; impact(rule=<id>) says what a change to one reaches." : ""),
  };
}

export async function ruleImpact(
  source: SpecSource,
  id: string,
  operationImpact: (svc: ServiceEntry, operation: string) => Promise<Dict>,
): Promise<object> {
  const concepts = await conceptList(source);
  if (concepts.length === 0) throw new Error(NO_CONCEPTS);
  const concept = concepts.find((c) => c.rules.some((r) => r.id === id));
  if (!concept) {
    throw new Error(
      `No rule ${pyRepr(id)}. A rule is <domain>.<concept>.<rule>. Rules: ` +
        pyList(pySorted(concepts.flatMap((c) => c.rules.map((r) => r.id)))),
    );
  }
  const rule = concept.rules.find((r) => r.id === id)!;
  const scenarios = (await ruleHolders(source)).get(id) ?? [];
  const services = await source.loadServices();
  const clients = await clientIndex(source);

  // The operations those scenarios are tagged with, each on the service
  // that declares it: a journey's are on the services its client calls.
  const wanted = new Map<string, { service: string; operation: string }>();
  for (const s of scenarios) {
    for (const operation of s.operations) {
      const owners = s.service
        ? [s.service]
        : (clients.get(s.client!)?.calls ?? []).filter((c) => c.operation === operation).map((c) => c.service);
      for (const service of owners) wanted.set(`${service}\n${operation}`, { service, operation });
    }
  }
  const operations: Dict[] = [];
  const reached = new Set<string>();
  const reachedClients = new Set<string>();
  for (const { service, operation } of wanted.values()) {
    const svc = services.get(service);
    if (!svc) continue;
    let found: Dict;
    try {
      found = await operationImpact(svc, operation);
    } catch {
      continue; // tagged with an operation its service does not declare: the lint's to report
    }
    const { scenarios: _f, slos: _s, note: _n, talk_to: _t, receive_note: _r, ...rest } = found;
    operations.push(rest);
    for (const name of [...(found.called_by ?? []), ...(found.consumed_by ?? [])]) reached.add(name);
    for (const name of [...(found.called_by_clients ?? []), ...(found.consumed_by_clients ?? [])]) reachedClients.add(name);
    for (const j of found.journeys ?? []) if (typeof j?.client === "string") reachedClients.add(j.client);
  }
  const holders = pySorted(new Set(scenarios.flatMap((s) => (s.service ? [s.service] : []))));
  for (const s of scenarios) if (s.client) reachedClients.add(s.client);
  const consumers = pySorted([...reached].filter((n) => !holders.includes(n)));
  const talk = await talkTo(source, pySorted(new Set([...holders, ...consumers])), pySorted(reachedClients));
  const team = concept.owner ? reach(await teamIndex(source), services.get(concept.owner)?.manifest.owner) : undefined;
  return {
    rule: id,
    statement: rule.statement,
    concept: `${concept.domain}/${concept.name}`,
    ...(concept.external ? { external: true } : { owner: concept.owner }),
    ...(team ? { team } : {}),
    // The scenarios that hold it: change the rule and these change.
    scenarios,
    // The operations those scenarios are about, and who is on the far end.
    operations,
    consumers,
    ...(reachedClients.size ? { clients: pySorted(reachedClients) } : {}),
    ...(talk.length ? { talk_to: talk } : {}),
    note:
      `${scenarios.length} scenario(s) hold this rule. Changing it changes them - a behaviour change, at least a ` +
      "minor on each feature file - and reaches whoever is listed against their operations.",
  };
}

// --------------------------------------------------------------------------
// list_concepts, get_concept
// --------------------------------------------------------------------------

export async function listConcepts(source: SpecSource, domain: string | null = null): Promise<object> {
  const all = await conceptList(source);
  if (all.length === 0) return { present: false, concepts: [], note: NO_CONCEPTS };
  const domains = pySorted(new Set(all.map((c) => c.domain)));
  if (domain !== null && !domains.includes(domain)) {
    throw new Error(`No concepts are declared for the domain ${pyRepr(domain)}. Domains with concepts: ${pyList(domains)}`);
  }
  return {
    present: true,
    concepts: all
      .filter((c) => domain === null || c.domain === domain)
      .map((c) => ({
        concept: `${c.domain}/${c.name}`,
        domain: c.domain,
        name: c.name,
        title: c.title,
        // The first sentence says what it is; get_concept has the rest.
        definition: /^.*?[.!?](?=\s|$)/s.exec(c.definition)?.[0] ?? c.definition,
        ...(c.external ? { external: true } : { owner: c.owner }),
        ...(c.identified_by ? { identified_by: c.identified_by } : {}),
        rules: c.rules.length,
      })),
  };
}

/** One concept by `<domain>/<name>`, or by its name or title alone where
 * only one domain declares it. */
export async function getConcept(source: SpecSource, ref: string): Promise<object> {
  const all = await conceptList(source);
  if (all.length === 0) throw new Error(NO_CONCEPTS);
  const wanted = ref.trim();
  const fold = (s: string) => s.toLowerCase();
  let found = all.filter((c) => `${c.domain}/${c.name}` === wanted);
  if (found.length === 0) {
    found = all.filter(
      (c) => fold(`${c.domain}/${c.name}`) === fold(wanted) || fold(c.name) === fold(wanted) || fold(c.title) === fold(wanted),
    );
  }
  if (found.length > 1) {
    throw new Error(
      `${pyRepr(ref)} is declared by more than one domain, and each means its own thing by it: ` +
        `${pyList(found.map((c) => `${c.domain}/${c.name}`))}. Ask for one of those.`,
    );
  }
  if (found.length === 0) {
    throw new Error(noSuch("concept", ref, all.map((c) => `${c.domain}/${c.name}`), "Concepts", "list_concepts"));
  }
  const c = found[0];
  return {
    ...conceptEntry(c, await teamIndex(source), await source.loadServices()),
    ...(c.represented_by.length ? { represented_by: c.represented_by } : {}),
    next:
      `impact(concept='${c.domain}/${c.name}') lists every contract property that means it and the scenarios ` +
      "that hold its rules.",
  };
}

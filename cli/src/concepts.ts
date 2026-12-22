/** `<specs>/concepts/<domain>.yaml`: the business concepts of a domain,
 * in that domain's own language.
 *
 * A contract says what an `order_id` looks like; nothing in it says what
 * an Order is, which service is its source of truth, or that the
 * `order_id` in two services is the same one. A concepts file says so
 * once, and points at the contracts that represent each concept - it
 * never repeats a schema. One file per domain, because the same word may
 * mean different things in two of them, and so a domain's team can own
 * its file. Each file is optional: a domain without one is not held to
 * it, and `lint manifest` holds the ones that exist.
 *
 * A concept may state rules: what must always be true of it. A rule has
 * a stable id, `<domain>.<concept>.<rule>`, and is held by the scenarios
 * tagged `@rule:<id>` - so a rule nothing holds fails, and so does a tag
 * that names no rule. A statement that cannot be a scenario belongs in
 * the concept's definition.
 */

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { DOMAINS_FILE } from "./domains.js";
import { isDir, isFile, pyRepr, ruleTags } from "./util.js";

type Dict = Record<string, any>;

export const CONCEPTS_DIR = "concepts";

const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
const text = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const isObject = (v: unknown): v is Dict => typeof v === "object" && v !== null && !Array.isArray(v);

/** A service as the concepts lint needs it. */
export interface ConceptService {
  name: string;
  dir: string;
  domain: unknown;
  /** Paths of the artifacts its manifest declares, relative to `dir`. */
  artifacts: string[];
}

/** The concept files of a suite, by domain; empty when it has none. */
export function conceptFiles(specsDir: string): Map<string, string> {
  const dir = path.join(specsDir, CONCEPTS_DIR);
  const files = new Map<string, string>();
  if (!isDir(dir)) return files;
  for (const entry of readdirSync(dir).sort()) {
    if (/\.ya?ml$/.test(entry)) files.set(entry.replace(/\.ya?ml$/, ""), path.join(dir, entry));
  }
  return files;
}

/** Whether any schema in a contract has a property (or parameter, or
 * data contract column) of this name. */
export function hasProperty(doc: unknown, name: string): boolean {
  const seen = new Set<unknown>();
  const walk = (node: unknown): boolean => {
    if (typeof node !== "object" || node === null || seen.has(node)) return false;
    seen.add(node);
    if (Array.isArray(node)) return node.some(walk);
    const o = node as Dict;
    const props = o.properties;
    if (isObject(props) && Object.prototype.hasOwnProperty.call(props, name)) return true;
    // ODCS columns and OpenAPI parameters carry their name as a value.
    if (Array.isArray(props) && props.some((p) => p?.name === name)) return true;
    if (Array.isArray(o.parameters) && o.parameters.some((p: Dict) => p?.name === name)) return true;
    return Object.values(o).some(walk);
  };
  return walk(doc);
}

/** Resolve an RFC 6901 pointer; undefined when it leads nowhere. */
export function resolvePointer(doc: unknown, pointer: string): unknown {
  if (pointer === "" || pointer === "/") return doc;
  if (!pointer.startsWith("/")) return undefined;
  let node: any = doc;
  for (const raw of pointer.slice(1).split("/")) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(node)) {
      if (!/^\d+$/.test(key)) return undefined;
      node = node[Number(key)];
    } else if (isObject(node) && Object.prototype.hasOwnProperty.call(node, key)) {
      node = node[key];
    } else {
      return undefined;
    }
    if (node === undefined) return undefined;
  }
  return node;
}

/** Why `table` or `table.column` is not in a data contract, or null. */
function tableProblem(doc: Dict, ref: string): string | null {
  const [table, column, ...rest] = ref.split(".");
  if (rest.length) return `'${ref}' is not a table or table.column`;
  const tables: Dict[] = Array.isArray(doc.schema) ? doc.schema : [];
  const found = tables.find((t) => t?.name === table);
  if (!found) return `table '${table}' does not exist`;
  if (column === undefined) return null;
  const columns: Dict[] = Array.isArray(found.properties) ? found.properties : [];
  return columns.some((c) => c?.name === column) ? null : `column '${table}.${column}' does not exist`;
}

export function readConcepts(
  specsDir: string,
  domains: Set<string> | null,
  services: ConceptService[],
  /** Every feature file of the suite: services' and clients' journeys. */
  features: string[] = [],
): string[] {
  const files = conceptFiles(specsDir);
  // rule id -> the feature files tagged with it.
  const tagged = new Map<string, string[]>();
  for (const file of features) {
    let body = "";
    try {
      body = readFileSync(file, "utf-8");
    } catch {
      continue;
    }
    for (const id of new Set(ruleTags(body))) tagged.set(id, [...(tagged.get(id) ?? []), file]);
  }
  // A suite with no concepts is held to nothing here: a `@rule:` tag in
  // it is the suite's own.
  if (files.size === 0) return [];
  const rules = new Set<string>();
  const rel = (file: string) => path.relative(specsDir, file).split(path.sep).join("/");
  if (domains === null) {
    return [
      `${CONCEPTS_DIR}/: a concepts file is named after a domain, and the suite declares none - ` +
        `add ${DOMAINS_FILE}`,
    ];
  }
  const problems: string[] = [];
  const byName = new Map(services.map((s) => [s.name, s]));
  const docs = new Map<string, unknown>();
  const contract = (service: ConceptService, artifact: string): unknown => {
    const file = path.join(service.dir, artifact);
    if (!docs.has(file)) {
      let doc: unknown = null;
      try {
        if (isFile(file)) doc = parse(readFileSync(file, "utf-8"));
      } catch {
        doc = null; // an unreadable contract is the service lint's to report
      }
      docs.set(file, doc);
    }
    return docs.get(file);
  };

  // First pass: every file's concept names, so a reference to another
  // domain's concept can be looked up whatever the order of the files.
  const parsed = new Map<string, { where: string; concepts: Dict[] }>();
  const declared = new Map<string, Set<string>>();
  for (const [domain, file] of files) {
    const where = rel(file);
    if (!domains.has(domain)) {
      const known = [...domains].sort().join(", ");
      problems.push(
        `${where}: '${domain}' is not a domain declared in ${DOMAINS_FILE}${known ? ` (${known})` : ""} ` +
          `- a concepts file is named after its domain`,
      );
    }
    let doc: Dict;
    try {
      doc = (parse(readFileSync(file, "utf-8")) ?? {}) as Dict;
    } catch (err) {
      problems.push(`${where}: not readable as YAML (${(err as Error).message.split("\n")[0]})`);
      continue;
    }
    if (doc.kind !== "Concepts") problems.push(`${where}: kind must be 'Concepts', got ${pyRepr(doc.kind ?? null)}`);
    if (doc.apiVersion !== "sysspec/v1") {
      problems.push(`${where}: apiVersion must be 'sysspec/v1', got ${pyRepr(doc.apiVersion ?? null)}`);
    }
    if (!Array.isArray(doc.concepts) || doc.concepts.length === 0) {
      problems.push(`${where}: concepts must be a non-empty list`);
      continue;
    }
    const names = new Set<string>();
    const concepts: Dict[] = [];
    doc.concepts.forEach((concept: Dict, i: number) => {
      const name = concept?.name;
      if (typeof name !== "string" || !NAME_RE.test(name)) {
        problems.push(`${where}: concepts[${i}] needs a lower-kebab-case name, got ${pyRepr(name ?? null)}`);
        return;
      }
      if (names.has(name)) problems.push(`${where}: concept '${name}' is declared more than once`);
      names.add(name);
      concepts.push(concept);
    });
    parsed.set(domain, { where, concepts });
    declared.set(domain, names);
  }

  for (const [domain, { where, concepts }] of parsed) {
    const inDomain = services.filter((s) => s.domain === domain);
    const identifiers = new Map<string, string>();
    /** One pointer into a contract: the service, an artifact it declares,
     * and a place in it that exists. */
    const pointerProblems = (label: string, ref: unknown): string[] => {
      if (!isObject(ref) || !text(ref.service) || !text(ref.path)) {
        return [`${where}: ${label} represented_by needs a service and a path`];
      }
      const at = `${ref.service}/${ref.path}`;
      const service = byName.get(ref.service);
      if (!service) return [`${where}: ${label} represented_by service '${ref.service}' is not a service in the suite`];
      if (!service.artifacts.includes(ref.path)) {
        return [`${where}: ${label} represented_by '${at}' is not an artifact ${ref.service}'s manifest declares`];
      }
      const hasPointer = ref.pointer !== undefined;
      const hasTable = ref.table !== undefined;
      if (hasPointer === hasTable) {
        return [`${where}: ${label} represented_by '${at}' needs a pointer or a table, one of the two`];
      }
      const doc = contract(service, ref.path);
      if (hasPointer) {
        if (typeof ref.pointer !== "string" || !ref.pointer.startsWith("/")) {
          return [`${where}: ${label} represented_by '${at}' pointer must be a JSON pointer starting with '/'`];
        }
        return resolvePointer(doc, ref.pointer) === undefined
          ? [`${where}: ${label} represented_by '${at}' pointer '${ref.pointer}' does not resolve`]
          : [];
      }
      if (!text(ref.table)) return [`${where}: ${label} represented_by '${at}' table must be a table or table.column`];
      const why = tableProblem(isObject(doc) ? doc : {}, ref.table);
      return why ? [`${where}: ${label} represented_by '${at}' ${why}`] : [];
    };

    for (const concept of concepts) {
      const name: string = concept.name;
      const label = `concept '${name}'`;
      if (!text(concept.title)) problems.push(`${where}: ${label} needs a title`);
      // A concept that does not say what it is is a label.
      if (!text(concept.definition)) problems.push(`${where}: ${label} needs a definition - what it is`);

      const external = concept.external;
      if (external !== undefined && typeof external !== "boolean") {
        problems.push(`${where}: ${label} external must be true or false, got ${pyRepr(external)}`);
      }
      const hasOwner = concept.owner !== undefined;
      if (hasOwner && external === true) {
        problems.push(`${where}: ${label} has an owner and is external - it is one or the other`);
      } else if (!hasOwner && external !== true) {
        problems.push(
          `${where}: ${label} needs an owner - the service that is its source of truth - or 'external: true'`,
        );
      } else if (hasOwner) {
        const owner = text(concept.owner) ? byName.get(concept.owner) : undefined;
        if (!owner) {
          problems.push(`${where}: ${label} owner ${pyRepr(concept.owner)} is not a service in the suite`);
        } else if (owner.domain !== domain) {
          problems.push(
            `${where}: ${label} owner '${owner.name}' is not a service in the domain '${domain}'`,
          );
        }
      }

      if (concept.identified_by !== undefined) {
        const id = concept.identified_by;
        if (!text(id)) {
          problems.push(`${where}: ${label} identified_by must be a property name`);
        } else {
          const other = identifiers.get(id);
          if (other) {
            problems.push(`${where}: '${id}' identifies both '${other}' and '${name}' - one concept per identifier`);
          }
          identifiers.set(id, name);
          const carried = inDomain.some((s) => s.artifacts.some((a) => hasProperty(contract(s, a), id)));
          if (!carried) {
            problems.push(
              `${where}: ${label} identified_by '${id}' is a property of no contract in the domain '${domain}'`,
            );
          }
        }
      }

      if (concept.represented_by !== undefined) {
        if (!Array.isArray(concept.represented_by)) {
          problems.push(`${where}: ${label} represented_by must be a list`);
        } else {
          for (const ref of concept.represented_by) problems.push(...pointerProblems(label, ref));
        }
      }

      if (concept.relationships !== undefined) {
        if (!Array.isArray(concept.relationships)) {
          problems.push(`${where}: ${label} relationships must be a list`);
        } else {
          for (const r of concept.relationships) {
            if (!isObject(r) || !text(r.to) || !text(r.as)) {
              problems.push(`${where}: ${label} a relationship needs 'to' (a concept) and 'as' (what it is to it)`);
              continue;
            }
            const parts = r.to.split("/");
            const [toDomain, toName] = parts.length === 2 ? parts : [domain, r.to];
            if (parts.length > 2 || !declared.get(toDomain)?.has(toName)) {
              problems.push(
                parts.length === 1
                  ? `${where}: ${label} relationship to '${r.to}' is not a concept in this file - ` +
                      `another domain's concept is named <domain>/<name>`
                  : `${where}: ${label} relationship to '${r.to}' is not a concept ` +
                      `${CONCEPTS_DIR}/${toDomain}.yaml declares`,
              );
            } else if (parts.length === 2 && toDomain === domain) {
              problems.push(`${where}: ${label} relationship to '${r.to}' is in this domain - name it '${toName}'`);
            }
          }
        }
      }

      if (concept.rules !== undefined) {
        if (!Array.isArray(concept.rules)) {
          problems.push(`${where}: ${label} rules must be a list`);
        } else {
          const ids = new Set<string>();
          concept.rules.forEach((rule: Dict, i: number) => {
            if (!isObject(rule) || typeof rule.id !== "string" || !NAME_RE.test(rule.id)) {
              problems.push(
                `${where}: ${label} rules[${i}] needs a lower-kebab-case id, got ${pyRepr(rule?.id ?? null)}`,
              );
              return;
            }
            const full = `${domain}.${name}.${rule.id}`;
            if (ids.has(rule.id)) problems.push(`${where}: rule '${full}' is declared more than once`);
            ids.add(rule.id);
            rules.add(full);
            if (!text(rule.statement)) {
              problems.push(`${where}: rule '${full}' needs a statement - what must always be true`);
            }
            // A rule nothing holds is prose.
            if (!tagged.has(full)) {
              problems.push(
                `${where}: rule '${full}' has no scenario tagged @rule:${full} - ` +
                  `a rule is held by a scenario, and what cannot be one belongs in the definition`,
              );
            }
          });
        }
      }

      if (concept.terms !== undefined) {
        if (!Array.isArray(concept.terms)) {
          problems.push(`${where}: ${label} terms must be a list`);
        } else {
          const terms = new Set<string>();
          concept.terms.forEach((term: Dict, i: number) => {
            if (!isObject(term) || !text(term.name)) {
              problems.push(`${where}: ${label} terms[${i}] needs a name`);
              return;
            }
            const termLabel = `${label} term '${term.name}'`;
            if (terms.has(term.name)) problems.push(`${where}: ${termLabel} is declared more than once`);
            terms.add(term.name);
            if (!text(term.definition)) problems.push(`${where}: ${termLabel} needs a definition`);
            if (term.represented_by !== undefined) {
              const refs = Array.isArray(term.represented_by) ? term.represented_by : [term.represented_by];
              for (const ref of refs) problems.push(...pointerProblems(termLabel, ref));
            }
          });
        }
      }
    }
  }
  for (const id of [...tagged.keys()].sort()) {
    if (rules.has(id)) continue;
    for (const file of tagged.get(id)!) {
      problems.push(
        `${rel(file)} is tagged @rule:${id}, which no concepts file declares - ` +
          `a rule is named <domain>.<concept>.<rule>`,
      );
    }
  }
  return problems;
}

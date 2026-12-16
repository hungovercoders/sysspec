/** What changed between two releases of an artifact, at the level a
 * reader asks about: operations, responses, messages, fields, columns
 * and scenarios - not YAML lines. Read from the two texts alone, so it
 * works on any pair of versions the history holds. */

import { parse } from "yaml";
import { behaviourChanges, scenarios } from "./features.js";

type Dict = Record<string, any>;

export interface ElementDiff {
  added: string[];
  removed: string[];
  /** Scenarios whose steps changed (features only). */
  changed: string[];
}

const HTTP_METHODS = ["get", "put", "post", "delete", "patch", "head", "options"];

const deref = (doc: Dict, node: any, depth = 0): any => {
  if (node && typeof node === "object" && typeof node.$ref === "string" && node.$ref.startsWith("#/") && depth < 8) {
    const target = node.$ref.slice(2).split("/").reduce((n: any, k: string) => n?.[k], doc);
    return deref(doc, target, depth + 1);
  }
  return node;
};

/** Property paths of a schema: `lines[].sku`, nested through objects,
 * arrays and allOf. */
function properties(doc: Dict, schema: any, prefix = "", depth = 0): string[] {
  const s = deref(doc, schema);
  if (!s || typeof s !== "object" || depth > 6) return [];
  const out: string[] = [];
  for (const member of Array.isArray(s.allOf) ? s.allOf : []) out.push(...properties(doc, member, prefix, depth + 1));
  if (s.items) out.push(...properties(doc, s.items, `${prefix}[]`, depth + 1));
  for (const [name, child] of Object.entries<any>(s.properties ?? {})) {
    const at = prefix ? `${prefix}.${name}` : name;
    out.push(at, ...properties(doc, child, at, depth + 1));
  }
  return out;
}

/** The named elements of one artifact, as a reader would call them. */
export function elements(kind: string, text: string): Set<string> {
  const out = new Set<string>();
  if (kind === "feature") {
    for (const name of scenarios(text).keys()) if (name !== "Background") out.add(name);
    return out;
  }
  let doc: Dict;
  try {
    doc = (parse(text) ?? {}) as Dict;
  } catch {
    return out;
  }
  if (kind === "openapi") {
    for (const [route, item] of Object.entries<Dict>(doc.paths ?? {})) {
      for (const method of HTTP_METHODS.filter((m) => item?.[m])) {
        const op = item[method];
        const id = typeof op.operationId === "string" ? op.operationId : `${method.toUpperCase()} ${route}`;
        out.add(id);
        for (const status of Object.keys(op.responses ?? {})) {
          out.add(`${id} ${status}`);
          const content = deref(doc, op.responses[status])?.content ?? {};
          for (const media of Object.values<any>(content)) {
            for (const p of properties(doc, media?.schema)) out.add(`${id} ${status} ${p}`);
          }
        }
        const body = deref(doc, op.requestBody)?.content ?? {};
        for (const media of Object.values<any>(body)) {
          for (const p of properties(doc, media?.schema)) out.add(`${id} request ${p}`);
        }
        for (const param of [...(item.parameters ?? []), ...(op.parameters ?? [])]) {
          const p = deref(doc, param);
          if (p?.name) out.add(`${id} ${p.in ?? "parameter"} ${p.name}`);
        }
      }
    }
  } else if (kind === "asyncapi") {
    for (const channel of Object.values<Dict>(doc.channels ?? {})) {
      if (channel?.address) out.add(String(channel.address));
    }
    for (const [name, message] of Object.entries<Dict>(doc.components?.messages ?? {})) {
      out.add(name);
      for (const p of properties(doc, message?.payload)) out.add(`${name} ${p}`);
    }
  } else if (kind === "data-contract") {
    for (const table of doc.schema ?? []) {
      if (!table?.name) continue;
      out.add(String(table.name));
      for (const p of table.properties ?? []) {
        if (!p?.name) continue;
        out.add(`${table.name}.${p.name}`);
        // A new allowed value is a new case a consumer has to handle.
        for (const e of Array.isArray(p.enum) ? p.enum : []) {
          out.add(`${table.name}.${p.name} = ${String(e?.value ?? e)}`);
        }
      }
    }
  } else if (kind === "slo") {
    for (const o of doc.spec?.objectives ?? []) {
      const target = o?.target ?? (typeof o?.targetPercent === "number" ? o.targetPercent / 100 : "?");
      out.add(`target ${target}${o?.op ? ` ${o.op} ${o.value}` : ""}`);
    }
  }
  return out;
}

/** What each channel of an event contract carries: the field paths of
 * its messages, whatever the messages are called. A channel keeps its
 * address through a rename of its message, so its history is told by
 * address. */
export function channelFields(text: string): Record<string, string[]> {
  let doc: Dict;
  try {
    doc = (parse(text) ?? {}) as Dict;
  } catch {
    return {};
  }
  const out: Record<string, string[]> = {};
  for (const channel of Object.values<Dict>(doc.channels ?? {})) {
    if (!channel?.address) continue;
    const fields = new Set<string>();
    for (const message of Object.values<any>(channel.messages ?? {})) {
      for (const p of properties(doc, deref(doc, message)?.payload)) fields.add(p);
    }
    out[String(channel.address)] = [...fields].sort((x, y) => x.localeCompare(y));
  }
  return out;
}

export function diffElements(kind: string, before: string | null, now: string): ElementDiff {
  const a = before === null ? new Set<string>() : elements(kind, before);
  const b = elements(kind, now);
  const sorted = (xs: Iterable<string>) => [...xs].sort((x, y) => x.localeCompare(y));
  return {
    added: sorted([...b].filter((x) => !a.has(x))),
    removed: sorted([...a].filter((x) => !b.has(x))),
    changed:
      kind === "feature" && before !== null
        ? behaviourChanges(before, now).filter((c) => c.what === "changed" && c.name !== "Background").map((c) => c.name)
        : [],
  };
}

/** How big a step a version change is, in the words the gates use. */
export function levelOfChange(before: string | null, now: string): "first" | "breaking" | "additive" | "clarifying" | "none" {
  if (before === null) return "first";
  const p = (v: string) => v.split(".").map((n) => parseInt(n, 10));
  const [a, b] = [p(String(before)), p(String(now))];
  if (b[0] !== a[0]) return "breaking";
  if (b[1] !== a[1]) return "additive";
  if (b[2] !== a[2]) return "clarifying";
  return "none";
}

/** The keys a manifest may carry.
 *
 * Each of the seven manifests has a JSON Schema, shipped with the CLI
 * (templates/schemas) and published for editors. The lint reads the same
 * files for one thing the hand-written checks never did: a key that is
 * not one of the manifest's. `contcats:` for `contacts:` is otherwise a
 * key nothing reads, and what it was meant to say is silently not said.
 *
 * A key of the suite's own starts with `x-`: sysspec reads nothing under
 * it, at any depth.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isFile, loadYaml, nearest } from "./util.js";

export type ManifestKind = "service" | "client" | "external" | "system" | "teams" | "domains" | "concepts";

type Schema = {
  type?: string | string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  oneOf?: Schema[];
};

const cache = new Map<ManifestKind, Schema>();

export function schemaFile(kind: ManifestKind): string {
  return path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "templates",
    "schemas",
    `${kind}.schema.json`,
  );
}

function schemaOf(kind: ManifestKind): Schema {
  let schema = cache.get(kind);
  if (!schema) {
    schema = JSON.parse(readFileSync(schemaFile(kind), "utf-8")) as Schema;
    cache.set(kind, schema);
  }
  return schema;
}

const isMapping = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Every key in `value` that its schema does not have, as [where, key, the keys there are]. */
function walk(value: unknown, schema: Schema | undefined, where: string, out: [string, string, string[]][]): void {
  if (!schema) return;
  if (schema.oneOf) {
    // One shape or a list of it: the value says which.
    const branch = schema.oneOf.find((s) => (Array.isArray(value) ? s.items : s.properties));
    return walk(value, branch, where, out);
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => walk(item, schema.items, `${where}[${i}]`, out));
    return;
  }
  if (!isMapping(value) || !schema.properties) return;
  const known = Object.keys(schema.properties);
  for (const [key, inner] of Object.entries(value)) {
    if (key.startsWith("x-")) continue;
    if (!(key in schema.properties)) {
      out.push([where, key, known]);
      continue;
    }
    walk(inner, schema.properties[key], where ? `${where}.${key}` : key, out);
  }
}

/** The problems, ready to print, for one parsed manifest. */
export function unknownKeys(doc: unknown, kind: ManifestKind, file: string): string[] {
  const found: [string, string, string[]][] = [];
  walk(doc, schemaOf(kind), "", found);
  return found.map(([where, key, known]) => {
    const near = nearest(key, known);
    return (
      `${file}: unknown key '${key}'${where ? ` in ${where}` : ""}` +
      (near.length ? ` - did you mean ${near.map((n) => `'${n}'`).join(" or ")}?` : ` - the keys there are ${known.join(", ")}`) +
      " (a key of your own starts with x-)"
    );
  });
}

/** The same for a file. One that is absent or not YAML has nothing to
 * say here: whoever reads it for its content reports that. */
export function unknownKeysIn(file: string, kind: ManifestKind): string[] {
  if (!isFile(file)) return [];
  let doc: unknown;
  try {
    doc = loadYaml(file);
  } catch {
    return [];
  }
  return unknownKeys(doc, kind, file);
}

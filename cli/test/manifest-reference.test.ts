/** The manifest reference is generated from two things: the schemas,
 * for the keys and what each means, and the manifests of a small suite
 * kept here, for the examples. This holds both: every key says what it
 * is, the suite is one the lint accepts, and it uses every key, so a
 * key added to a schema has an example or this fails. */

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { parse } from "yaml";
import { runLint } from "../src/manifest-lint.js";
import { type ManifestKind, schemaFile } from "../src/manifest-schema.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const suite = path.join(here, "fixtures", "every-key", "specs");

type Schema = {
  description?: string;
  properties?: Record<string, Schema>;
  items?: Schema;
  oneOf?: Schema[];
};

const FILES: Record<ManifestKind, (rel: string) => boolean> = {
  service: (rel) => /^[^/]+\/service\.yaml$/.test(rel),
  client: (rel) => /^[^/]+\/client\.yaml$/.test(rel),
  external: (rel) => /^[^/]+\/external\.yaml$/.test(rel),
  system: (rel) => rel === "system.yaml",
  teams: (rel) => rel === "teams.yaml",
  domains: (rel) => rel === "domains.yaml",
  concepts: (rel) => /^concepts\/[^/]+\.yaml$/.test(rel),
};
const KINDS = Object.keys(FILES) as ManifestKind[];

function walk(dir: string, rel = ""): string[] {
  return readdirSync(path.join(dir, rel)).flatMap((name) => {
    const at = rel ? `${rel}/${name}` : name;
    return statSync(path.join(dir, at)).isDirectory() ? walk(dir, at) : [at];
  });
}

/** Every key a schema has, as a path: artifacts[].kind. */
function keysOf(schema: Schema, prefix = ""): { key: string; schema: Schema }[] {
  const out: { key: string; schema: Schema }[] = [];
  for (const [name, inner] of Object.entries(schema.properties ?? {})) {
    const key = `${prefix}${name}`;
    out.push({ key, schema: inner });
    for (const shape of inner.oneOf ?? [inner]) {
      if (shape.properties) out.push(...keysOf(shape, `${key}.`));
      if (shape.items) out.push(...keysOf(shape.items, `${key}[].`));
    }
  }
  return out;
}

/** Every key a document uses, as the same kind of path. */
function used(value: unknown, prefix = "", out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) used(item, `${prefix.replace(/\.$/, "")}[].`, out);
  } else if (value !== null && typeof value === "object") {
    for (const [name, inner] of Object.entries(value)) {
      out.add(`${prefix}${name}`);
      used(inner, `${prefix}${name}.`, out);
    }
  }
  return out;
}

const schemaOf = (kind: ManifestKind): Schema => JSON.parse(readFileSync(schemaFile(kind), "utf-8"));
/** A key that is still read for old suites and is not to be written. */
const retired = (schema: Schema) => /^No longer read/.test(schema.description ?? "");

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

test.each(KINDS)("every key of the %s manifest says what it is", (kind) => {
  const schema = schemaOf(kind);
  expect(schema.description, `${kind}: the manifest itself`).toBeTruthy();
  const silent = keysOf(schema)
    .filter(({ schema: s }) => !s.description?.trim())
    // A list of plain strings is described by the list.
    .map(({ key }) => key);
  expect(silent).toEqual([]);
});

test("the suite the examples come from is one the lint accepts", () => {
  expect(runLint(null, suite)).toBe(0);
});

test.each(KINDS)("the examples use every key of the %s manifest", (kind) => {
  const files = walk(suite).filter(FILES[kind]);
  expect(files.length, `a ${kind} manifest in the suite`).toBeGreaterThan(0);
  const seen = new Set<string>();
  for (const rel of files) for (const key of used(parse(readFileSync(path.join(suite, rel), "utf-8")))) seen.add(key);
  const wanted = keysOf(schemaOf(kind)).filter(({ schema }) => !retired(schema));
  // `x: one` and `x: [one, two]` are both a use of x's keys.
  const has = (key: string) => seen.has(key) || seen.has(key.replace(/\.(?=[^.[]+$)/, "[]."));
  expect(wanted.map(({ key }) => key).filter((key) => !has(key))).toEqual([]);
  // And nothing in an example is a key the reference would not list.
  const known = new Set(keysOf(schemaOf(kind)).map(({ key }) => key));
  expect([...seen].filter((key) => !known.has(key) && !known.has(key.replace("[].", ".")))).toEqual([]);
});

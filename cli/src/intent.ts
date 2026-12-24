/** Require every added schema element to be named in the service's features.
 *
 * A schema addition carries intent: nobody adds a message, payload property,
 * endpoint or parameter hoping it stays unused. The compat gate rightly passes
 * additions, so without this gate that intent rots silently. Every element
 * added versus the base ref must appear, by name, somewhere in the service's
 * feature files. There is no escape hatch: if it is not worth a scenario, it
 * is not worth adding to the contract yet.
 *
 * ODCS data contracts are gated too, columns and enum values alike - ODCS
 * 3.2 gives every allowed value a first-class entry, so a vocabulary is
 * now something the gate can name. Known limitation: `enum` members in
 * OpenAPI and AsyncAPI schemas stay ungated, where they still carry no
 * unique name of their own.
 */

import { asScope, inScope } from "./scope.js";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse, stringify } from "yaml";
import { asyncapiChanges, removeTmp, writeTmp } from "./compat.js";
import { Found, pass, refuse } from "./findings.js";

const GATE = "check intent";
import {
  blob,
  changedSince,
  Exit,
  firstChangedLine,
  isDigits,
  lineHolding,
  loadYaml,
  mergeBase,
  missingBase,
  renamedSince,
  run,
} from "./util.js";
import { listManifests, manifestVersions } from "./versioning.js";

const BACKTICK = /`([^`]+)`/g;
const PROSE_SUFFIX = /\/(description|summary|title|examples)$/;

// oasdiff names a nested request property by its path -
// `lines/items/unit_price_pence` - where a top-level one comes through bare.
// Gate each property name along that path rather than the path itself, which
// no scenario would ever contain. This is what the AsyncAPI branch already
// does; these are the structural keywords that are not property names.
const SCHEMA_KEYWORDS = new Set([
  "items", "properties", "additionalProperties", "allOf", "anyOf", "oneOf", "not",
]);

export function pathNames(token: string): Set<string> {
  return new Set(
    token.split("/").filter((s) => s && !SCHEMA_KEYWORDS.has(s) && !isDigits(s)),
  );
}

// oasdiff changelog check ids that introduce a named element, and where the
// name lives. oasdiff gives the name only inside its sentence, quoted in
// backticks, and where it stands differs by check:
//   added the new optional `query` request parameter `coupon`      (last)
//   added the new required `filter` request header's property `b`  (last)
//   added the new optional request property `address/postcode`     (last)
//   added the optional property `mood` to the response with the `201` status  (first)
//   the response header `x-rate-left` was added for the status `201`           (first)
const OASDIFF_GATED: Record<string, "operationId" | "first" | "last"> = {
  "endpoint-added": "operationId",
  "new-optional-request-property": "last",
  "new-required-request-property": "last",
  "new-required-request-property-with-default": "last",
  "new-optional-request-parameter": "last",
  "new-required-request-parameter": "last",
  "new-required-request-header-property": "last",
  "response-optional-property-added": "first",
  "response-required-property-added": "first",
  "response-optional-write-only-property-added": "first",
  "response-required-write-only-property-added": "first",
  "response-header-added": "first",
};

/** A synthetic empty spec so a brand-new file gates everything it adds. */
export function emptyBase(kind: string, currentText: string): string {
  const doc = (parse(currentText) ?? {}) as Record<string, any>;
  const skeletons: Record<string, () => Record<string, any>> = {
    openapi: () => ({ openapi: doc.openapi ?? "3.0.3", info: doc.info ?? {}, paths: {} }),
    "data-contract": () => ({
      apiVersion: doc.apiVersion ?? "v3.2.0",
      kind: doc.kind ?? "DataContract",
      id: doc.id ?? "",
      name: doc.name ?? "",
      version: doc.version ?? "0.0.0",
      schema: [],
    }),
    asyncapi: () => ({
      asyncapi: doc.asyncapi ?? "3.0.0",
      info: doc.info ?? {},
      channels: {},
      operations: {},
      components: { messages: {} },
    }),
  };
  return stringify((skeletons[kind] ?? skeletons.asyncapi)());
}

/** Token extraction from oasdiff changelog entries — exported for unit
 * tests over captured changelog JSON. */
export function openapiTokens(entries: Record<string, any>[]): Set<string> {
  const tokens = new Set<string>();
  for (const entry of entries) {
    const source = OASDIFF_GATED[entry.id];
    if (source === undefined) continue;
    if (source === "operationId") {
      tokens.add(entry.operationId || entry.path || "");
    } else {
      const text = String(entry.text ?? "");
      const ticks = [...text.matchAll(BACKTICK)].map((m) => m[1]);
      const named = source === "first" ? ticks[0] : ticks[ticks.length - 1];
      // An addition this gate cannot name is an addition it cannot hold
      // to a scenario: say so, never pass it.
      if (!named) {
        throw new Exit(
          `check intent cannot tell what was added from oasdiff's '${entry.id}' ("${text}") - ` +
            "the oasdiff in use words it differently from the one mise.toml pins",
        );
      }
      const names = pathNames(named);
      // A property whose own name is a number is still a name.
      if (names.size === 0) names.add(named.split("/").pop()!);
      for (const t of names) tokens.add(t);
    }
  }
  tokens.delete("");
  return tokens;
}

export function openapiAdded(baseFile: string, current: string): Set<string> {
  const res = run(["oasdiff", "changelog", baseFile, current, "--format", "json"]);
  if (res.status !== 0) throw new Error(`oasdiff changelog failed: ${res.stderr.trim()}`);
  return openapiTokens(JSON.parse(res.stdout || "[]") ?? []);
}

/** Token extraction from @asyncapi/cli diff changes — exported for unit
 * tests over captured diff JSON. */
export function asyncapiTokens(
  changes: Record<string, any>[],
  channels: Record<string, any>,
): Set<string> {
  const tokens = new Set<string>();
  for (const c of changes) {
    const p: string = c.path ?? "";
    if (c.action !== "add") continue;
    if (
      p.includes("x-parser") ||
      p.startsWith("/info") ||
      p.startsWith("/servers") ||
      p.startsWith("/tags") ||
      p.startsWith("/defaultContentType") ||
      p.startsWith("/operations/") || // wiring; its channel and message are gated
      p.includes("/bindings") ||
      p.includes("/required/") || // accompanies a property add, which is gated
      p.includes("/enum/") ||
      PROSE_SUFFIX.test(p)
    ) {
      continue;
    }
    let m: RegExpMatchArray | null;
    if ((m = p.match(/^\/components\/messages\/([^/]+)$/))) {
      tokens.add(m[1]);
    } else if ((m = p.match(/^\/channels\/([^/]+)$/))) {
      tokens.add(channels[m[1]]?.address || m[1]);
    } else if (p.includes("/payload/")) {
      // Every property name after the payload, nested included. The
      // same add echoes under channels/operations/components - the set
      // dedupes it.
      const segments = p.split("/");
      const payloadAt = segments.indexOf("payload");
      for (let i = payloadAt; i < segments.length - 1; i++) {
        if (segments[i] === "properties") tokens.add(segments[i + 1]);
      }
    }
  }
  tokens.delete("");
  return tokens;
}

export function asyncapiAdded(baseFile: string, current: string): Set<string> {
  const channels =
    ((loadYaml(current) ?? {}) as Record<string, any>).channels ?? {};
  return asyncapiTokens(asyncapiChanges(baseFile, current), channels);
}

/** Every named element of an ODCS document, keyed by where it sits.
 *
 * Keys are structural (`object/property/nested`) so a rename anywhere in
 * the path reads as an addition, which it is; the value is what a
 * scenario would call the thing. Enum members hang off their property's
 * key, because "a new allowed value" is a new case a consumer must
 * handle even though the column already existed.
 */
export function odcsIndex(doc: Record<string, any>): {
  names: Map<string, string>;
  enums: Map<string, Set<string>>;
} {
  const names = new Map<string, string>();
  const enums = new Map<string, Set<string>>();
  const walk = (properties: any[], prefix: string) => {
    for (const p of properties ?? []) {
      if (!p?.name) continue;
      const key = `${prefix}/${p.name}`;
      names.set(key, String(p.name));
      // A vocabulary counts wherever it is declared: `enum` since ODCS
      // 3.2, a `validValues` quality rule before it. Reading both means
      // moving one to the other is correctly seen as adding nothing.
      const legacy = (p.quality ?? []).find((q: any) => Array.isArray(q?.validValues));
      const vocabulary = Array.isArray(p.enum)
        ? p.enum.map((e: any) => String(e?.value ?? e))
        : legacy?.validValues.map((v: unknown) => String(v));
      if (vocabulary) enums.set(key, new Set<string>(vocabulary));
      // Nested objects, and the element type of an array of objects.
      walk(p.properties ?? p.items?.properties ?? [], key);
    }
  };
  for (const obj of doc.schema ?? []) {
    if (!obj?.name) continue;
    names.set(obj.name, String(obj.name));
    walk(obj.properties ?? [], String(obj.name));
  }
  return { names, enums };
}

/** Added schema objects, columns and enum values, by name. */
export function odcsAdded(baseFile: string, current: string): Set<string> {
  const base = odcsIndex((loadYaml(baseFile) ?? {}) as Record<string, any>);
  const head = odcsIndex((loadYaml(current) ?? {}) as Record<string, any>);
  const tokens = new Set<string>();
  for (const [key, name] of head.names) {
    if (!base.names.has(key)) tokens.add(name);
  }
  for (const [key, values] of head.enums) {
    const before = base.enums.get(key);
    for (const value of values) {
      // A value on a brand-new column is already gated by the column;
      // this is for vocabularies growing under a column that existed.
      if (before && !before.has(value)) tokens.add(value);
    }
  }
  return tokens;
}

const ADDED: Record<string, (base: string, current: string) => Set<string>> = {
  openapi: openapiAdded,
  asyncapi: asyncapiAdded,
  "data-contract": odcsAdded,
};

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function mentioned(token: string, corpus: string): boolean {
  // Case-insensitive: oasdiff reports header parameters lowercased
  // (HTTP header names are case-insensitive), so `idempotency-key` must
  // match a scenario's canonical `Idempotency-Key`.
  const left = /^\w/.test(token) ? "\\b" : "";
  const right = /\w$/.test(token) ? "\\b" : "";
  return new RegExp(left + escapeRe(token) + right, "i").test(corpus);
}

export function runGate(
  base: string,
  only: string | readonly string[] | null,
  specsDir: string,
  allowMissingBase = false,
): number {
  const mb = mergeBase(base);
  if (mb === null) return missingBase(base, allowMissingBase, GATE);
  const changed = new Set(changedSince(mb));
  const moved = renamedSince(mb);

  const failures: Found[] = [];
  let checked = 0;

  for (const manifestPath of listManifests(specsDir)) {
    const serviceDir = manifestPath.slice(0, manifestPath.lastIndexOf("/"));
    const service = serviceDir.split("/").pop()!;
    if (!inScope(asScope(only), service)) continue;

    const featuresDir = path.join(serviceDir, "features");
    let featureFiles: string[] = [];
    try {
      featureFiles = readdirSync(featuresDir)
        .filter((f) => f.endsWith(".feature"))
        .sort()
        .map((f) => path.join(featuresDir, f));
    } catch {
      featureFiles = [];
    }
    const corpus = featureFiles.map((p) => readFileSync(p, "utf-8")).join("\n");

    for (const [rel, [kind]] of manifestVersions(readFileSync(manifestPath, "utf-8"))) {
      const full = `${serviceDir}/${rel}`;
      const extract = ADDED[kind];
      if (!changed.has(full) || extract === undefined) continue;
      checked += 1;
      const baseText =
        blob(mb, moved.get(full) ?? full) ?? emptyBase(kind, readFileSync(full, "utf-8"));
      const baseFile = writeTmp(baseText, path.extname(rel));
      let tokens: string[];
      try {
        tokens = [...extract(baseFile, full)].sort();
      } finally {
        removeTmp(baseFile);
      }
      for (const token of tokens) {
        if (mentioned(token, corpus)) {
          console.log(`intent ok: ${full} adds '${token}', named in features`);
        } else {
          failures.push({
            message:
              `${service}: new schema element '${token}' (${rel}) is not ` +
              `mentioned in ${serviceDir}/features/*.feature - state ` +
              "the behaviour in a scenario (and bump the feature " +
              "artifact version)",
            file: full,
            line: lineHolding(readFileSync(full, "utf-8"), token.split(/[./ ]/).pop() ?? token) ?? firstChangedLine(mb, full),
            service,
            rule: "addition-without-scenario",
          });
        }
      }
    }
  }

  if (failures.length) {
    console.error("");
    return refuse(GATE, failures, {
      specsDir,
      advice:
        "Every added element must be named in the service's features. " +
        "There is no escape hatch: if it is not worth a scenario, it is " +
        "not worth adding to the contract.",
    });
  }
  console.log("");
  return pass(GATE, `${checked} changed spec(s) checked for stated intent`);
}

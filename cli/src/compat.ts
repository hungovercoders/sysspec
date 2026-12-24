/** Classify gated contract changes and require a MAJOR bump for breaking ones.
 *
 * Composes with the version gate rather than copying pizza-pattern's
 * "a version bump opts out" rule: here every gated change already requires a
 * bump, so opting out on any bump would make this gate vacuous. Instead the
 * bump's size must match the change's nature - breaking changes need a new
 * major version in the service manifest (the single source of truth).
 *
 * Classification: `oasdiff breaking` for OpenAPI; a structural diff via
 * `@asyncapi/cli diff` for AsyncAPI (removals and edits are breaking,
 * additions are fine; parser noise and prose fields are ignored), read
 * the other way round for a message the service only receives: it may
 * stop refusing unknown fields or stop requiring one, and may not start;
 * `datacontract breaking` for ODCS data contracts, which since ODCS 3.2
 * sees removed columns *and* removed enum values. Feature files have no
 * reliable differ and stay covered by the version gate alone.
 */

import { asScope, inScope } from "./scope.js";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse, stringify } from "yaml";
import { behaviourChanges } from "./features.js";
import { Found, pass, refuse } from "./findings.js";

const GATE = "check compat";
import { ASYNCAPI_CLI, DATACONTRACT_CLI } from "./pins.js";
import {
  baseReader,
  blob,
  changedSince,
  firstChangedLine,
  lineHolding,
  loadYaml,
  majorOf,
  mergeBase,
  missingBase,
  parseSemver,
  renamedSince,
  run,
  serviceStatus,
  splitLines,
} from "./util.js";
import {
  GATED_KINDS,
  listManifests,
  manifestVersions,
  serviceVersion,
} from "./versioning.js";

const PROSE_PATH = /\/(description|summary|title)$/;

export function writeTmp(text: string, suffix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), "sysspec-"));
  const file = path.join(dir, `base${suffix}`);
  writeFileSync(file, text);
  return file;
}

export function removeTmp(file: string): void {
  rmSync(path.dirname(file), { recursive: true, force: true });
}

/** oasdiff exits 1 when --fail-on finds breaking changes; any other
 * non-zero exit (a spec that fails to load, a bad flag) is the tool
 * failing, not a verdict, and must not read as "needs a major bump". */
export function openapiBreaking(baseFile: string, current: string): [boolean, string] {
  const res = run(["oasdiff", "breaking", baseFile, current, "--fail-on", "ERR"]);
  const output = (res.stdout + res.stderr).trim();
  if (res.status !== 0 && res.status !== 1) {
    throw new Error(`oasdiff breaking failed on ${current} (exit ${res.status}): ${output}`);
  }
  return [res.status === 1, output];
}

type Doc = Record<string, any>;

const refName = (node: any): string | null =>
  node && typeof node.$ref === "string" ? (node.$ref.split("/").pop() ?? null) : null;

/** The messages a document only receives: carried by `receive`
 * operations and by no `send`. What a service receives is its input, and
 * an input's compatibility runs the other way from an output's. */
export function receivedMessages(doc: Doc): Set<string> {
  const received = new Set<string>();
  const sent = new Set<string>();
  for (const op of Object.values((doc?.operations ?? {}) as Doc)) {
    const into = op?.action === "receive" ? received : sent;
    for (const m of Array.isArray(op?.messages) ? op.messages : []) {
      const name = refName(m);
      if (name) into.add(name);
    }
  }
  return new Set([...received].filter((m) => !sent.has(m)));
}

/** A local `$ref` followed to what it names; anything else as it is. */
function deref(doc: Doc, node: any, depth = 0): any {
  if (!node || typeof node.$ref !== "string" || !node.$ref.startsWith("#/") || depth > 20) return node;
  let at: any = doc;
  for (const part of node.$ref.slice(2).split("/")) at = at?.[part.replace(/~1/g, "/").replace(/~0/g, "~")];
  return deref(doc, at, depth + 1);
}

const closed = (schema: any) => schema?.additionalProperties === false;
const requiredOf = (schema: any): string[] => (Array.isArray(schema?.required) ? schema.required.map(String) : []);

/** Where a received message's schema was loosened and where tightened,
 * as pointers under its payload. Loosened: it stopped refusing unknown
 * fields, or stopped requiring one. Tightened: it started to. Only
 * schemas present on both sides are compared; a removed or retyped
 * property is left to the structural diff. */
function directionOf(
  baseDoc: Doc,
  headDoc: Doc,
  before: any,
  after: any,
  at: string,
  out: { loosened: Set<string>; tightened: string[] },
  depth = 0,
): void {
  const [a, b] = [deref(baseDoc, before), deref(headDoc, after)];
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || depth > 30) return;
  if (closed(a) && !closed(b)) out.loosened.add(`${at}/additionalProperties`);
  if (!closed(a) && closed(b)) out.tightened.push(`${at}/additionalProperties: now refuses fields it accepted`);
  const [ra, rb] = [requiredOf(a), requiredOf(b)];
  const gained = rb.filter((r) => !ra.includes(r));
  const lost = ra.filter((r) => !rb.includes(r));
  if (gained.length) out.tightened.push(`${at}/required: now requires ${gained.join(", ")}`);
  else if (lost.length) out.loosened.add(`${at}/required`);
  for (const key of Object.keys(a.properties ?? {})) {
    if (b.properties?.[key] !== undefined) {
      directionOf(baseDoc, headDoc, a.properties[key], b.properties[key], `${at}/properties/${key}`, out, depth + 1);
    }
  }
  if (a.items && b.items) directionOf(baseDoc, headDoc, a.items, b.items, `${at}/items`, out, depth + 1);
  for (const word of ["allOf", "anyOf", "oneOf"]) {
    const [xs, ys] = [a[word], b[word]];
    if (!Array.isArray(xs) || !Array.isArray(ys)) continue;
    xs.forEach((x: any, i: number) => {
      if (ys[i] !== undefined) directionOf(baseDoc, headDoc, x, ys[i], `${at}/${word}/${i}`, out, depth + 1);
    });
  }
}

export interface Direction {
  /** Per received message: the payload pointers that only loosened. */
  loosened: Map<string, Set<string>>;
  /** Changes that tighten a received message: breaking, though the
   * structural diff reads them as additions. */
  tightened: string[];
}

/** How the messages a service only receives changed between two
 * documents. A message counts as received when it is in both and a
 * `receive` operation, and no `send`, carries it in both. */
export function receivedDirection(baseDoc: Doc, headDoc: Doc): Direction {
  const was = receivedMessages(baseDoc);
  const names = [...receivedMessages(headDoc)].filter((m) => was.has(m)).sort();
  const direction: Direction = { loosened: new Map(), tightened: [] };
  for (const name of names) {
    const [a, b] = [baseDoc.components?.messages?.[name], headDoc.components?.messages?.[name]];
    if (!a?.payload || !b?.payload) continue;
    const out = { loosened: new Set<string>(), tightened: [] as string[] };
    directionOf(baseDoc, headDoc, a.payload, b.payload, "", out);
    if (out.loosened.size) direction.loosened.set(name, out.loosened);
    direction.tightened.push(...out.tightened.map((t) => `tighten /components/messages/${name}/payload${t}`));
  }
  return direction;
}

/** The message a diff path is inside, and the pointer under its
 * payload; null when the path is not in a message payload. The differ
 * reports one change everywhere the message is reachable from. */
function inMessage(pathText: string, docs: Doc[]): { message: string; pointer: string } | null {
  const at = pathText.indexOf("/payload");
  if (at === -1) return null;
  const head = pathText.slice(0, at).split("/").slice(1);
  const pointer = pathText.slice(at + "/payload".length);
  const find = (pick: (doc: Doc) => any): string | null => {
    for (const doc of docs) {
      const node = pick(doc);
      const name = refName(node);
      if (name) return name;
    }
    return null;
  };
  let message: string | null = null;
  if (head[0] === "components" && head[1] === "messages" && head.length === 3) message = head[2];
  else if (head[0] === "channels" && head[2] === "messages" && head.length === 4) {
    message = find((d) => d.channels?.[head[1]]?.messages?.[head[3]]) ?? head[3];
  } else if (head[0] === "operations" && head[2] === "messages" && head.length === 4) {
    message = find((d) => d.operations?.[head[1]]?.messages?.[Number(head[3])]);
  } else if (head[0] === "operations" && head[2] === "channel" && head[3] === "messages" && head.length === 5) {
    message =
      find((d) => {
        const channel = refName(d.operations?.[head[1]]?.channel);
        return channel ? d.channels?.[channel]?.messages?.[head[4]] : undefined;
      }) ?? head[4];
  }
  return message ? { message, pointer } : null;
}

/** The structural filter over @asyncapi/cli diff output — exported for
 * unit tests over captured diff JSON.
 *
 * Removals and edits are breaking, additions are not: right for what a
 * service sends. For a message it only receives the direction is the
 * other way, so with `direction` a loosening there is let through and a
 * tightening is added, though the diff reads it as an addition. */
export function asyncapiBad(
  changes: { action: string; path: string }[],
  direction?: Direction,
  docs: Doc[] = [],
): string[] {
  const loosening = (p: string): boolean => {
    if (!direction?.loosened.size) return false;
    const where = inMessage(p, docs);
    const pointers = where ? direction.loosened.get(where.message) : undefined;
    return Boolean(pointers && [...pointers].some((ptr) => where!.pointer === ptr || where!.pointer.startsWith(`${ptr}/`)));
  };
  return [
    ...changes
      .filter(
        (c) =>
          (c.action === "remove" || c.action === "edit") &&
          !c.path.includes("x-parser") &&
          !c.path.startsWith("/info/") &&
          !PROSE_PATH.test(c.path) &&
          !loosening(c.path),
      )
      .map((c) => `${c.action} ${c.path}`),
    ...(direction?.tightened ?? []),
  ];
}

/** The JSON document in `@asyncapi/cli diff` stdout, skipping any prose
 * the CLI prints ahead of it — exported for unit tests. */
export function parseAsyncapiDiff(stdout: string): Record<string, any>[] {
  // A prose line can start with a bracket too ("[asyncapi] ..."), so each
  // candidate is tried as the document start and skipped when it is not.
  const lines = stdout.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*[{[]/.test(lines[i])) continue;
    try {
      const doc = JSON.parse(lines.slice(i).join("\n"));
      if (doc && typeof doc === "object") return doc.changes ?? [];
    } catch {
      // not the document yet
    }
  }
  throw new Error(`asyncapi diff produced no JSON: ${stdout.trim()}`);
}

/** Structural changes between two AsyncAPI documents, via `@asyncapi/cli diff`.
 *
 * The CLI records anonymous adoption metrics and, when that fails (a
 * runner whose egress cannot reach its metrics API), logs the failure to
 * stdout ahead of the JSON — as it does its first-run notice. CI=true is
 * the CLI's own off-switch for both; the parse tolerates prose before the
 * document regardless. */
export function asyncapiChanges(baseFile: string, current: string): Record<string, any>[] {
  const res = run(
    ["npx", "-y", ASYNCAPI_CLI, "diff", baseFile, current, "--format", "json", "--no-error"],
    { env: { ...process.env, CI: "true" } },
  );
  if (res.status !== 0) {
    throw new Error(`asyncapi diff failed: ${res.stderr.trim()}`);
  }
  return parseAsyncapiDiff(res.stdout);
}

export function asyncapiBreaking(baseFile: string, current: string): [boolean, string] {
  const docs = [baseFile, current].map((f) => (loadYaml(f) ?? {}) as Doc);
  const bad = asyncapiBad(
    asyncapiChanges(baseFile, current) as { action: string; path: string }[],
    receivedDirection(docs[0], docs[1]),
    docs,
  );
  return [bad.length > 0, bad.join("\n")];
}

/** The ERROR rows of a `datacontract breaking` report, unboxed.
 *
 * The tool prints two rich tables: a summary, which rolls a child's
 * severity up onto its parent path (so a removed enum value also lights
 * up the column above it), and the details, which names each breaking
 * change once. Only the details are read, so the failure message says
 * what actually broke rather than what contains it. Exported for unit
 * tests over captured output.
 */
export function odcsBreakingDetail(output: string): string[] {
  const seen = new Set<string>();
  let inDetails = false;
  for (const line of splitLines(output)) {
    if (/^\s*Details\s*$/.test(line)) {
      inDetails = true;
      continue;
    }
    if (!inDetails || !/│\s*ERROR\s*│/.test(line)) continue;
    // Severity │ Change │ Path │ Old Value │ New Value │ Message. Rich
    // truncates the narrow columns; Path and Old Value are what identify
    // the change, and they are the ones it keeps whole.
    const cells = line.split("│").map((c) => c.trim());
    const severity = cells.indexOf("ERROR");
    const path = cells[severity + 2];
    const oldValue = cells[severity + 3];
    if (!path) continue;
    const detail = oldValue ? `${path} (was ${oldValue})` : path;
    if (!seen.has(detail)) seen.add(detail);
  }
  return [...seen];
}

/** A controlled vocabulary, wherever the document happens to put it.
 *
 * Before ODCS 3.2 the only way to declare one was a `validValues` quality
 * rule; 3.2 made `enum` first class. They say the same thing, so both
 * sides of a diff are normalised to the 3.2 spelling first - otherwise
 * moving a vocabulary from one to the other reads as "a constraint
 * appeared", which the differ rightly calls breaking, for a change that
 * constrains nothing that was not already constrained. Exported for unit
 * tests.
 */
export function normalizeOdcs(text: string): string {
  const doc = (parse(text) ?? {}) as Record<string, any>;
  for (const obj of doc.schema ?? []) {
    for (const p of obj.properties ?? []) {
      const quality: Record<string, any>[] = p.quality ?? [];
      const vocab = quality.find((q) => Array.isArray(q?.validValues));
      if (!vocab) continue;
      if (!p.enum) p.enum = vocab.validValues.map((value: unknown) => ({ value }));
      p.quality = quality.filter((q) => q !== vocab);
      if (p.quality.length === 0) delete p.quality;
    }
  }
  return stringify(doc);
}

/** Breaking-change classification for ODCS data contracts.
 *
 * `datacontract breaking` exits 0 when every change is compatible and 1
 * when any is not; it understands the 3.2 shapes, so a removed column and
 * a removed enum value both land here. Any other exit is the differ
 * itself failing, which must be loud rather than a silent pass.
 *
 * `--no-inline-references` keeps the gate hermetic: without it the tool
 * resolves external `authoritativeDefinitions` over the network, and a
 * gate that needs the internet to agree with itself is not a gate.
 */
export function odcsBreaking(baseFile: string, current: string): [boolean, string] {
  const base = writeTmp(normalizeOdcs(readFileSync(baseFile, "utf-8")), ".yaml");
  const head = writeTmp(normalizeOdcs(readFileSync(current, "utf-8")), ".yaml");
  let res;
  try {
    res = run([
      "uvx",
      "--from",
      DATACONTRACT_CLI,
      "datacontract",
      "breaking",
      "--no-inline-references",
      base,
      head,
    ]);
  } finally {
    removeTmp(base);
    removeTmp(head);
  }
  const output = res.stdout + res.stderr;
  if (res.status !== 0 && res.status !== 1) {
    throw new Error(`datacontract breaking failed (exit ${res.status}): ${output.trim()}`);
  }
  if (res.status === 0) return [false, ""];
  const detail = odcsBreakingDetail(output);
  return [true, (detail.length ? detail.join("\n") : output).trim()];
}

/** Where a breaking change to a contract file goes: the next major's file. */
export function nextMajorFile(file: string): string {
  return file.replace(/\.v(\d+)\.yaml$/, (_, n) => `.v${Number(n) + 1}.yaml`);
}

export const CLASSIFIERS: Record<string, (base: string, current: string) => [boolean, string]> = {
  openapi: openapiBreaking,
  asyncapi: asyncapiBreaking,
  "data-contract": odcsBreaking,
};

/** What the gate made of one changed artifact, for a caller that
 * reports on a change as well as gating it. */
export interface CompatResult {
  path: string;
  kind: string;
  verdict: "new" | "additive" | "breaking" | "behaviour" | "unclassified";
}

export function runGate(
  base: string,
  only: string | readonly string[] | null,
  specsDir: string,
  allowMissingBase = false,
  observe: (result: CompatResult) => void = () => {},
): number {
  const mb = mergeBase(base);
  if (mb === null) return missingBase(base, allowMissingBase, GATE);
  const changed = new Set(changedSince(mb));
  const moved = renamedSince(mb);
  const atBase = baseReader(mb, specsDir);

  const failures: Found[] = [];
  let checked = 0;

  for (const manifestPath of listManifests(specsDir)) {
    const serviceDir = manifestPath.slice(0, manifestPath.lastIndexOf("/"));
    const service = serviceDir.split("/").pop()!;
    if (!inScope(asScope(only), service)) continue;

    const manifestText = readFileSync(manifestPath, "utf-8");
    const baseManifestText = atBase(manifestPath);
    if (serviceStatus(manifestText) === "draft" || serviceStatus(baseManifestText) === "draft") {
      console.log(`draft until this change, nothing published to break: ${serviceDir}`);
      continue;
    }
    const now = manifestVersions(manifestText);
    const before = manifestVersions(baseManifestText);
    let svcBreaking = false;

    for (const [rel, [kind, versionNow]] of now) {
      const full = `${serviceDir}/${rel}`;
      if (!changed.has(full) || !GATED_KINDS.has(kind)) continue;
      const was = moved.get(full) ?? full;
      const baseText = blob(mb, was);
      if (baseText === null) {
        console.log(`new artifact, nothing to compare: ${full}`);
        observe({ path: full, kind, verdict: "new" });
        continue;
      }
      if (kind === "feature") {
        // No schema changed, but a stated rule did: existing behaviour
        // changed. Whether a consumer can observe it - and so whether it
        // is a major - is a person's call, made in the open; less than a
        // minor says nothing happened.
        const changes = behaviourChanges(baseText, readFileSync(full, "utf-8"));
        if (changes.length === 0) {
          console.log(`no existing scenario changed: ${full}`);
          continue;
        }
        checked += 1;
        observe({ path: full, kind, verdict: "behaviour" });
        const versionBefore = before.get(was.slice(serviceDir.length + 1))?.[1] ?? null;
        const list = changes
          .map(
            (c) =>
              `    ${c.what}: ${c.name}` +
              (c.operations.length ? ` (${c.operations.join(", ")})` : " (no operation tagged)"),
          )
          .join("\n");
        const a = parseSemver(versionBefore ?? "");
        const b = parseSemver(versionNow ?? "");
        const atLeastMinor = !a || !b || b.core[0] > a.core[0] || (b.core[0] === a.core[0] && b.core[1] > a.core[1]);
        if (atLeastMinor) {
          console.log(`existing behaviour changed (${versionBefore} -> ${versionNow}): ${full}\n${list}`);
        } else {
          failures.push({
            message:
              `${full}: existing behaviour changed, which needs at least a minor bump ` +
              `(version ${versionBefore} -> ${versionNow}); a major if a consumer can observe it`,
            detail: list.replace(/^    /gm, ""),
            file: full,
            line: firstChangedLine(mb, full),
            service,
            rule: "behaviour-needs-minor",
          });
        }
        continue;
      }
      const classify = CLASSIFIERS[kind];
      if (classify === undefined) {
        console.log(`unclassified (${kind}) - version gate only: ${full}`);
        observe({ path: full, kind, verdict: "unclassified" });
        continue;
      }

      checked += 1;
      const baseFile = writeTmp(baseText, path.extname(rel));
      let breaking: boolean, detail: string;
      try {
        [breaking, detail] = classify(baseFile, full);
      } finally {
        removeTmp(baseFile);
      }
      observe({ path: full, kind, verdict: breaking ? "breaking" : "additive" });
      if (!breaking) {
        console.log(`additive ok: ${full}`);
        continue;
      }

      svcBreaking = true;
      const versionBefore = before.get(was.slice(serviceDir.length + 1))?.[1] ?? null;
      if (majorOf(versionNow) > majorOf(versionBefore)) {
        console.log(`breaking ok (major bump ${versionBefore} -> ${versionNow}): ${full}`);
      } else {
        failures.push({
          message:
            `${full}: breaking change requires a major bump ` +
            `(version ${versionBefore} -> ${versionNow}) - and a file holds one major, ` +
            `so make the change in ${nextMajorFile(full)} and leave this one as published`,
          detail: splitLines(detail).slice(0, 20).join("\n"),
          file: full,
          line: firstChangedLine(mb, full),
          service,
          rule: "breaking-needs-major",
        });
      }
    }

    // A breaking artifact breaks the whole contract surface: the service
    // version consumers pin must also take a major bump.
    if (svcBreaking) {
      const svcNow = serviceVersion(manifestText);
      const svcBefore = serviceVersion(baseManifestText);
      if (svcBefore !== null && majorOf(svcNow) <= majorOf(svcBefore)) {
        failures.push({
          message: `${serviceDir}: breaking change requires a service major bump (version ${svcBefore} -> ${svcNow})`,
          file: manifestPath,
          line: lineHolding(manifestText, "version:"),
          service,
          rule: "breaking-needs-service-major",
        });
      } else if (svcBefore !== null) {
        console.log(
          `breaking ok (service major bump ${svcBefore} -> ${svcNow}): ${serviceDir}`,
        );
      }
    }
  }

  if (failures.length) {
    console.error("");
    return refuse(GATE, failures, { specsDir });
  }
  console.log("");
  return pass(GATE, `${checked} classifiable artifact(s) checked for compatibility`);
}

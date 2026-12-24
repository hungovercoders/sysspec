/** `<specs>/<name>/external.yaml`: a system the suite depends on and
 * does not specify - a payment provider's webhooks, a partner's API, a
 * legacy system, another organisation's events.
 *
 * It is declared, not specified. The file says who it is, which team
 * here manages the relationship, and what of it the system uses: the
 * channels it sends and the operations it offers, each with a line of
 * what it is. A service lists one of those channels under `consumes`, or
 * one of those operations under `calls` (`external:` in place of
 * `service:`), and `lint manifest` holds that what it uses is declared.
 *
 * Nothing of ours versions it: an external system has no version, no
 * compatibility to hold and no gated artifacts, because none of it is
 * ours to change. It may carry copies of the third party's own contracts
 * (`contracts`), each with where it came from. A copy is read, never
 * linted to the house rules: where one is an OpenAPI document, an
 * operation the system declares must be one it defines.
 */

import { readdirSync } from "node:fs";
import path from "node:path";
import { CLIENT_FILE } from "./clients.js";
import { TEAMS_FILE } from "./teams.js";
import { isDir, isFile, loadYaml, pyRepr, pySorted } from "./util.js";

type Dict = Record<string, any>;

export const EXTERNAL_FILE = "external.yaml";

const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
const HTTP_METHODS = ["get", "put", "post", "delete", "patch", "head", "options", "trace"];
const text = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const line = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const list = (v: unknown): Dict[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object" && !Array.isArray(x)) : []);

/** Every <specsDir>/<name> directory holding an external.yaml, sorted. */
export function externalDirs(specsDir: string): string[] {
  if (!isDir(specsDir)) return [];
  return readdirSync(specsDir)
    .sort()
    .map((d) => path.join(specsDir, d))
    .filter((d) => isFile(path.join(d, EXTERNAL_FILE)));
}

function readYaml(file: string): Dict {
  try {
    return (loadYaml(file) ?? {}) as Dict;
  } catch {
    return {};
  }
}

export interface ExternalEntry {
  name: string;
  title: string;
  owner: string;
  summary: string;
  /** Where the other party is reached or documented, when the file says. */
  contact: string;
  /** The channels it sends that the system takes. */
  channels: { address: string; summary: string }[];
  /** The operations it offers that the system calls. */
  operations: { id: string; summary: string }[];
  /** Copies of its own contracts, and where each came from. */
  contracts: { path: string; source: string }[];
}

/** The declared external systems as the catalog and the gates read
 * them. Lenient where the lint is strict: a half-filled manifest gives
 * what it has. */
export function loadExternals(specsDir: string): ExternalEntry[] {
  return externalDirs(specsDir).map((dir) => {
    const m = readYaml(path.join(dir, EXTERNAL_FILE));
    const name = path.basename(dir);
    return {
      name,
      title: line(m.title) || name,
      owner: line(m.owner),
      summary: line(m.summary),
      contact: line(m.contact),
      channels: list(m.channels)
        .filter((c) => text(c.address))
        .map((c) => ({ address: c.address, summary: line(c.summary) })),
      operations: list(m.operations)
        .filter((o) => text(o.id))
        .map((o) => ({ id: o.id, summary: line(o.summary) })),
      contracts: list(m.contracts)
        .filter((c) => text(c.path))
        .map((c) => ({ path: c.path, source: line(c.source) })),
    };
  });
}

/** Channel address → the external system that sends it. */
export function externalChannels(externals: ExternalEntry[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of externals) for (const c of e.channels) if (!out.has(c.address)) out.set(c.address, e.name);
  return out;
}

/** A manifest's calls to external systems, when the list is well formed;
 * null when it is not. An entry names `external` and `operation`. */
export function externalCallList(value: unknown): { external: string; operation: string }[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const out: { external: string; operation: string }[] = [];
  for (const x of value) {
    if (!x || typeof x !== "object") return null;
    if (x.external === undefined) continue;
    if (!text(x.external) || !text(x.operation) || x.service !== undefined) return null;
    out.push({ external: x.external, operation: x.operation });
  }
  return out;
}

/** What is wrong with a service's calls to external systems. */
export function externalCallProblems(
  name: string,
  calls: { external: string; operation: string }[],
  externals: ExternalEntry[],
): string[] {
  const p: string[] = [];
  const byName = new Map(externals.map((e) => [e.name, e]));
  const seen = new Set<string>();
  for (const c of calls) {
    const key = `${c.external}/${c.operation}`;
    if (seen.has(key)) p.push(`${name}: call ${c.external} ${c.operation} is listed more than once`);
    seen.add(key);
    const external = byName.get(c.external);
    if (!external) {
      p.push(
        `${name}: calls external system '${c.external}', which no ${EXTERNAL_FILE} declares` +
          (byName.size ? ` (${pySorted(byName.keys()).join(", ")})` : " (the suite declares none)"),
      );
      continue;
    }
    const ids = external.operations.map((o) => o.id);
    if (!ids.includes(c.operation)) {
      p.push(
        `${name}: calls ${c.external} operation '${c.operation}', which its ${EXTERNAL_FILE} does not declare` +
          (ids.length ? ` (${pySorted(ids).join(", ")})` : " (it declares no operations)"),
      );
    }
  }
  return p;
}

/** The operationIds an OpenAPI document defines, or null when the file
 * is not an OpenAPI document. */
function pinnedOperations(file: string): Set<string> | null {
  const doc = readYaml(file);
  if (typeof doc.openapi !== "string" && typeof doc.swagger !== "string") return null;
  const ids = new Set<string>();
  for (const group of [doc.paths, doc.webhooks]) {
    for (const item of Object.values((group ?? {}) as Dict)) {
      for (const method of HTTP_METHODS) {
        const id = (item as Dict)?.[method]?.operationId;
        if (typeof id === "string") ids.add(id);
      }
    }
  }
  return ids;
}

/** Hold one external.yaml: who it is, who answers for it here, and that
 * what it declares is well formed, declared once, and - where it carries
 * a copy of the third party's OpenAPI - defined there. */
export function lintExternal(
  dir: string,
  /** Channel address → the services that produce it. */
  producedBy: Map<string, Set<string>>,
  teams: Set<string> | null,
  /** Channel address → the external systems declared so far that send it. */
  sentBy: Map<string, string>,
): string[] {
  const where = path.join(dir, EXTERNAL_FILE);
  const base = path.basename(dir);
  let m: Dict;
  try {
    m = (loadYaml(where) ?? {}) as Dict;
  } catch (err) {
    return [(err as Error).message];
  }
  const p: string[] = [];
  for (const other of ["service.yaml", CLIENT_FILE]) {
    if (isFile(path.join(dir, other))) {
      p.push(`${base}: holds both ${other} and ${EXTERNAL_FILE} - a directory is a service, a client or an external system`);
    }
  }
  if (m.kind !== "External") p.push(`${where}: kind must be 'External', got ${pyRepr(m.kind ?? null)}`);
  if (m.apiVersion !== "sysspec/v1") p.push(`${where}: apiVersion must be 'sysspec/v1', got ${pyRepr(m.apiVersion ?? null)}`);
  if (typeof m.name !== "string" || !NAME_RE.test(m.name)) {
    p.push(`${where}: name must be lower-kebab-case, got ${pyRepr(m.name ?? null)}`);
  } else if (m.name !== base) {
    p.push(`${where}: name '${m.name}' must match its directory '${base}'`);
  }
  const name = typeof m.name === "string" && NAME_RE.test(m.name) ? m.name : base;
  if (!text(m.title)) p.push(`${name}: external system needs a title`);
  if (!text(m.summary)) p.push(`${name}: external system needs a summary - what it is, and what the system uses it for`);
  // It is not ours to change, and someone here still answers for it.
  if (!text(m.owner)) {
    p.push(`${name}: external system needs an owner - the team here that manages the relationship`);
  } else if (teams !== null && !teams.has(m.owner)) {
    p.push(`${name}: owner '${m.owner}' is not a team declared in ${TEAMS_FILE} (${[...teams].sort().join(", ")})`);
  }
  if (m.contact !== undefined && !text(m.contact)) p.push(`${name}: contact must be text - where the other party is reached or documented`);
  // Nothing of ours versions it, and nothing of it is ours to gate.
  for (const key of ["version", "artifacts", "produces", "consumes", "calls", "status", "domain"]) {
    if (m[key] !== undefined) {
      p.push(
        `${name}: an external system has no '${key}' - it is declared, not specified` +
          (key === "produces" ? "; the channels it sends go under 'channels'" : ""),
      );
    }
  }

  const shape = (key: string, field: string) => {
    const v = m[key];
    if (v === undefined) return true;
    if (!Array.isArray(v) || v.some((x) => !x || typeof x !== "object" || !text(x[field]))) {
      p.push(`${name}: ${key} must be a list, each with ${field === "id" ? "an" : "a"} ${field}`);
      return false;
    }
    return true;
  };
  const channelsOk = shape("channels", "address");
  const operationsOk = shape("operations", "id");
  const contractsOk = shape("contracts", "path");
  const channels = channelsOk ? list(m.channels) : [];
  const operations = operationsOk ? list(m.operations) : [];
  if (channelsOk && operationsOk && !channels.length && !operations.length) {
    p.push(`${name}: an external system declares what the system uses of it - at least one of channels or operations`);
  }

  const seen = new Set<string>();
  for (const c of channels) {
    if (seen.has(`c:${c.address}`)) p.push(`${name}: channel '${c.address}' is listed more than once`);
    seen.add(`c:${c.address}`);
    if (!text(c.summary)) p.push(`${name}: channel '${c.address}' needs a summary - nothing else here says what it carries`);
    const ours = producedBy.get(c.address);
    if (ours?.size) {
      p.push(`${name}: channel '${c.address}' is produced by ${pySorted(ours).join(", ")} - a channel has exactly one producer`);
    }
    const other = sentBy.get(c.address);
    if (other && other !== name) {
      p.push(`${name}: channel '${c.address}' is also declared by ${other} - a channel has exactly one producer`);
    } else {
      sentBy.set(c.address, name);
    }
  }
  for (const o of operations) {
    if (seen.has(`o:${o.id}`)) p.push(`${name}: operation '${o.id}' is listed more than once`);
    seen.add(`o:${o.id}`);
    if (!text(o.summary)) p.push(`${name}: operation '${o.id}' needs a summary - nothing else here says what it does`);
  }

  // The third party's own contracts, where the suite keeps a copy.
  const pinned = new Set<string>();
  let anyOpenApi = false;
  for (const c of contractsOk ? list(m.contracts) : []) {
    const file = path.resolve(dir, String(c.path));
    if (!file.startsWith(path.resolve(dir) + path.sep)) {
      p.push(`${name}: contract '${c.path}' is outside its directory`);
      continue;
    }
    if (!isFile(file)) {
      p.push(`${name}: contract '${c.path}' is declared but there is no such file`);
      continue;
    }
    if (!text(c.source)) p.push(`${name}: contract '${c.path}' needs a source - where the copy came from`);
    let ids: Set<string> | null;
    try {
      loadYaml(file);
      ids = pinnedOperations(file);
    } catch (err) {
      p.push((err as Error).message);
      continue;
    }
    if (ids) {
      anyOpenApi = true;
      for (const id of ids) pinned.add(id);
    }
  }
  if (anyOpenApi) {
    for (const o of operations) {
      if (!pinned.has(o.id)) {
        p.push(
          `${name}: operation '${o.id}' is not an operationId in the OpenAPI it keeps a copy of` +
            (pinned.size ? ` (${pySorted(pinned).slice(0, 12).join(", ")}${pinned.size > 12 ? ", ..." : ""})` : " (it defines none)"),
        );
      }
    }
  }
  return p;
}

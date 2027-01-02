/** The pull side of a spec repo: what an implementation or a consumer
 * runs in its own repository.
 *
 *   pin     write contracts.lock - the release tag of a service and the
 *           commit that tag names
 *   fetch   check that commit's contract surface out, read-only, into
 *           .contracts/
 *   verify  hold a running implementation (or a consumer's suite) to it
 *
 * verify runs with this CLI against the fetched specs: the pin decides
 * what is verified, the installed CLI decides how.
 *
 * A lock holds one pin, or several: a client uses more than one service
 * and has a release of its own, so its repository pins each. Every pin
 * is a release tag and the commit it names, and each is fetched from its
 * own commit. A lock of the whole system pins every released service, and
 * they are held to each other: what one uses, another has.
 */

import { spawn } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { callList, clientServices, clientUse, operationIds } from "./clients.js";
import { driftProblems } from "./consumer-drift.js";
import { EXTERNAL_FILE } from "./externals.js";
import { Found, isJson, pass, refuse } from "./findings.js";
import * as mocks from "./mocks.js";
import { buildBundle, serve as serveMocks } from "./mocks-serve.js";
import { againstNull, check as checkNull, runNull } from "./nullsvc.js";
import { SCHEMATHESIS } from "./pins.js";
import { checkRows, rowFiles, tables } from "./rows.js";
import { ownVersion } from "./scaffold.js";
import { checkEvidence, DEFAULT_RECORD, type Proxy, readContract, type RunRecord, startProxy } from "./proxy.js";
import { addressesByName, linkUp, togetherProblems } from "./together.js";
import { artifactFiles, compareVersions, Exit, isDir, isFile, loadYaml, parseSemver, run, serviceStatus, Usage } from "./util.js";

export const CONTRACTS_DIR = ".contracts";
const IGNORED = [".contracts/", ".null-results.json", ".sysspec/"];
const SERVICE_RE = /^[a-z0-9][a-z0-9-]*$/;
const SHA_RE = /^[a-f0-9]{40}$/;

/** One release of the spec repo: a service's, or a client's own. */
export interface Pin {
  name: string;
  version: string;
  sha: string;
}

export interface Lock {
  repo: string | null;
  /** The first service pinned: what a lock with one pin is about. */
  service: string;
  version: string;
  sha: string;
  /** A client of the spec repo whose journeys `fetch` brings with the pin. */
  client?: string | null;
  /** The pins are every released service of the suite, held to each other. */
  system?: boolean;
  /** Every pin, in the lock's order. */
  pins: Pin[];
  /** Written as a list of pins; a lock with one pin is a `version` and a `sha`. */
  several: boolean;
}

const tagOf = (pin: Pin) => `${pin.name}/v${pin.version}`;

/** The client's own release, in a lock that pins one. */
export function clientPin(lock: Lock): Pin | null {
  return lock.several && lock.client ? (lock.pins.find((p) => p.name === lock.client) ?? null) : null;
}

/** The services a lock pins: every pin but the client's own. */
export function servicePins(lock: Lock): Pin[] {
  const own = clientPin(lock);
  return lock.pins.filter((p) => p !== own);
}

function makeLock(repo: string | null, pins: Pin[], client: string | null, several: boolean, system = false): Lock {
  const first = pins.find((p) => !(several && p.name === client)) ?? pins[0];
  return { repo, service: first.name, version: first.version, sha: first.sha, ...(client ? { client } : {}), ...(system ? { system } : {}), pins, several };
}

/** `owner/repo` is GitHub shorthand; a URL or a path is used as given. */
export function repoUrl(repo: string): string {
  // A directory is named absolutely: fetch runs git inside .contracts/,
  // where a path relative to the lock would point somewhere else.
  if (isDir(repo)) return path.resolve(repo);
  return /^[\w.-]+\/[\w.-]+$/.test(repo) ? `https://github.com/${repo}` : repo;
}

export function readLock(file: string): Lock {
  if (!isFile(file)) {
    throw new Usage(`${file} not found - write it with 'sysspec pin <service> --repo <owner/repo>'`);
  }
  let doc: Record<string, unknown>;
  try {
    doc = (loadYaml(file) ?? {}) as Record<string, unknown>;
  } catch (err) {
    throw err instanceof Exit ? err : new Exit(`${file} is not readable YAML: ${(err as Error).message}`);
  }
  const one = (version: unknown, sha: unknown): Pin => {
    const m = /^([a-z0-9][a-z0-9-]*)\/v(.+)$/.exec(String(version ?? ""));
    if (!m || !parseSemver(m[2])) {
      throw new Exit(`${file}: version must be a release tag, <service>/v<x.y.z>`);
    }
    if (!SHA_RE.test(String(sha ?? ""))) throw new Exit(`${file}: sha must be a full 40-character commit sha`);
    return { name: m[1], version: m[2], sha: String(sha) };
  };
  const client = doc.client != null ? String(doc.client) : null;
  if (client !== null && !SERVICE_RE.test(client)) throw new Exit(`${file}: client must be a client's name`);
  if (doc.system !== undefined && typeof doc.system !== "boolean") throw new Exit(`${file}: system must be true or false`);
  const system = doc.system === true;
  if (system && client !== null) {
    throw new Exit(`${file}: names both system and client - a lock is the whole system's, or one client's and what it uses`);
  }
  if (system && doc.pins === undefined) throw new Exit(`${file}: says system and has no list of pins - write it with 'sysspec pin --all'`);
  const repo = doc.repo ? String(doc.repo) : null;
  if (doc.pins === undefined) return makeLock(repo, [one(doc.version, doc.sha)], client, false);
  if (doc.version !== undefined || doc.sha !== undefined) {
    throw new Exit(`${file}: has both pins and a version - a lock is a list of pins, or one version and its sha`);
  }
  if (!Array.isArray(doc.pins) || doc.pins.length === 0 || doc.pins.some((p) => !p || typeof p !== "object")) {
    throw new Exit(`${file}: pins must be a list, each a version and its sha`);
  }
  const pins = (doc.pins as Record<string, unknown>[]).map((p) => one(p.version, p.sha));
  const twice = pins.find((p, i) => pins.findIndex((q) => q.name === p.name) !== i);
  if (twice) throw new Exit(`${file}: ${twice.name} is pinned more than once`);
  return makeLock(repo, pins, client, true, system);
}

/** version and sha stay on adjacent lines, in that order: the Renovate
 * manager that moves the pin matches the pair. */
export function lockText(lock: Omit<Lock, "pins" | "several"> & Partial<Pick<Lock, "pins" | "several">>): string {
  if (lock.several && lock.pins) {
    return (
      "# contract pins - each version is a release tag of the spec repo, sha its commit\n" +
      (lock.repo ? `repo: ${lock.repo}\n` : "") +
      (lock.client ? `client: ${lock.client}\n` : "") +
      (lock.system ? "system: true\n" : "") +
      "pins:\n" +
      lock.pins.map((p) => `  - version: ${tagOf(p)}\n    sha: ${p.sha}\n`).join("")
    );
  }
  return (
    "# contract pin - version is the spec repo's release tag, sha its commit\n" +
    (lock.repo ? `repo: ${lock.repo}\n` : "") +
    (lock.client ? `client: ${lock.client}\n` : "") +
    `version: ${lock.service}/v${lock.version}\n` +
    `sha: ${lock.sha}\n`
  );
}

/** Every release tag of a repo, by what it releases: name -> version ->
 * the commit the tag names. */
export function allReleaseTags(repo: string): Map<string, Map<string, string>> {
  const res = run(["git", "ls-remote", "--tags", repoUrl(repo)]);
  if (res.status !== 0) {
    throw new Usage(`cannot list the tags of ${repoUrl(repo)}: ${res.stderr.trim()}`);
  }
  const tags = new Map<string, Map<string, string>>();
  const peeled: [string, string, string][] = [];
  for (const line of res.stdout.split("\n")) {
    const [sha, ref] = line.trim().split(/\s+/);
    const m = /^refs\/tags\/([a-z0-9][a-z0-9-]*)\/v(.+?)(\^\{\})?$/.exec(ref ?? "");
    if (!sha || !m || !parseSemver(m[2])) continue;
    if (m[3]) peeled.push([m[1], m[2], sha]);
    else {
      if (!tags.has(m[1])) tags.set(m[1], new Map());
      tags.get(m[1])!.set(m[2], sha);
    }
  }
  for (const [name, version, sha] of peeled) tags.get(name)?.set(version, sha);
  return tags;
}

/** The newest release among some: a pre-release only when there is
 * nothing else, as `pin` without a version takes it. */
function newest(versions: Iterable<string>): string {
  const all = [...versions];
  const stable = all.filter((v) => parseSemver(v)!.pre.length === 0);
  return (stable.length ? stable : all).sort((a, b) => compareVersions(b, a) ?? 0)[0];
}

/** Every `<service>/v<semver>` tag in the repo with the commit it names.
 * An annotated tag is listed twice; the peeled line (`^{}`) is the commit. */
export function releaseTags(repo: string, service: string): Map<string, string> {
  const res = run(["git", "ls-remote", "--tags", repoUrl(repo), `refs/tags/${service}/v*`]);
  if (res.status !== 0) {
    throw new Usage(`cannot list the tags of ${repoUrl(repo)}: ${res.stderr.trim()}`);
  }
  const tags = new Map<string, string>();
  const peeled = new Map<string, string>();
  for (const line of res.stdout.split("\n")) {
    const [sha, ref] = line.trim().split(/\s+/);
    if (!sha || !ref) continue;
    const isPeeled = ref.endsWith("^{}");
    const version = ref.replace(/\^\{\}$/, "").slice(`refs/tags/${service}/v`.length);
    if (!parseSemver(version)) continue;
    (isPeeled ? peeled : tags).set(version, sha);
  }
  for (const [version, sha] of peeled) tags.set(version, sha);
  return tags;
}

function requireRepo(flag: string | null, lockFile: string, usage: string): string {
  if (flag) return flag;
  if (isFile(lockFile)) {
    const repo = readLock(lockFile).repo;
    if (repo) return repo;
  }
  throw new Usage(`${usage}: --repo <owner/repo> is required - ${lockFile} does not name the spec repo`);
}

function ignore(dir: string): void {
  const file = path.join(dir, ".gitignore");
  const have = existsSync(file) ? readFileSync(file, "utf-8") : "";
  const lines = new Set(have.split("\n").map((l) => l.trim()));
  const missing = IGNORED.filter((l) => !lines.has(l) && !lines.has(l.replace(/\/$/, "")));
  if (missing.length === 0) return;
  appendFileSync(file, (have && !have.endsWith("\n") ? "\n" : "") + missing.join("\n") + "\n");
}

export const MCP_FILE = ".mcp.json";

/** The `sysspec` server a pinned repository asks: the MCP tools over the
 * fetch, so what an agent reads is the release the build is held to and
 * not whatever the spec repo's main branch has become. */
export function pinnedMcpServer(lockFile: string): Record<string, unknown> {
  // Paths are from the lock's directory, where the server is started.
  const beside = path.basename(lockFile) === "contracts.lock";
  return {
    command: "npx",
    // The server ships with the CLI: the one that wrote the pin serves it.
    args: ["-y", `sysspec@${ownVersion()}`, "mcp"],
    env: {
      SPECS_DIR: `${CONTRACTS_DIR}/specs`,
      // The server finds a lock beside .contracts/ by itself.
      ...(beside ? {} : { SYSSPEC_LOCK: path.basename(lockFile) }),
    },
  };
}

/** Write `.mcp.json` beside the lock, or add the server to the one
 * there. A `sysspec` server already there is the repository's own
 * choice and is left alone; a file that is not JSON is not touched. */
export function writeMcpJson(lockFile: string): void {
  const file = path.join(path.dirname(lockFile), MCP_FILE);
  const server = pinnedMcpServer(lockFile);
  if (!existsSync(file)) {
    writeFileSync(file, JSON.stringify({ mcpServers: { sysspec: server } }, null, 2) + "\n");
    console.log(`wrote ${file}: the sysspec MCP tools answer from the pinned release, once it is fetched (${CONTRACTS_DIR}/specs)`);
    return;
  }
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(file, "utf-8"));
  } catch {
    doc = null;
  }
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) {
    console.log(
      `${file} is not a JSON object, so it is left as it is - to ask the pinned release, add this under mcpServers:\n` +
        JSON.stringify({ sysspec: server }, null, 2),
    );
    return;
  }
  const servers = (doc as Record<string, unknown>).mcpServers;
  const known = servers !== null && typeof servers === "object" && !Array.isArray(servers) ? (servers as Record<string, unknown>) : {};
  if (known.sysspec !== undefined) return;
  writeFileSync(file, JSON.stringify({ ...(doc as object), mcpServers: { ...known, sysspec: server } }, null, 2) + "\n");
  console.log(`added the sysspec server to ${file}: the MCP tools answer from the pinned release, once it is fetched`);
}

/** Some files of the spec repo as a commit has them, without a checkout
 * of the rest: `read(rel)` is a file's text, or null where there is
 * none. Null when the commit cannot be read at all. */
function peek<T>(
  repo: string,
  sha: string,
  patterns: string[],
  use: (read: (rel: string) => string | null, list: (dir: string) => string[]) => T,
): T | null {
  const tmp = mkdtempSync(path.join(tmpdir(), "sysspec-pin-"));
  try {
    const git = (...args: string[]) => run(["git", "-C", tmp, ...args]).status === 0;
    const ok =
      run(["git", "init", "-q", tmp]).status === 0 &&
      git("remote", "add", "origin", repoUrl(repo)) &&
      git("sparse-checkout", "set", "--no-cone", ...patterns) &&
      git("fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", sha) &&
      git("-c", "advice.detachedHead=false", "checkout", "-q", "FETCH_HEAD");
    if (!ok) return null;
    return use(
      (rel) => (isFile(path.join(tmp, rel)) ? readFileSync(path.join(tmp, rel), "utf-8") : null),
      (dir) => (isDir(path.join(tmp, dir)) ? readdirSync(path.join(tmp, dir)).sort() : []),
    );
  } catch {
    return null;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** The release of `name` to pin: the one named, or the newest. */
function resolve(repo: string, name: string, wanted: string | undefined, none: string): Pin {
  const tags = releaseTags(repo, name);
  if (tags.size === 0) throw new Exit(`no ${name}/v<x.y.z> release tag in ${repoUrl(repo)} - ${none}`);
  if (!wanted) {
    // A pre-release is pinned only by name.
    const version = newest(tags.keys());
    return { name, version, sha: tags.get(version)! };
  }
  const version = wanted.replace(/^v/, "");
  if (!tags.has(version)) {
    throw new Exit(
      `${name}/v${version} is not a release tag in ${repoUrl(repo)} - released: ` +
        [...tags.keys()].sort((a, b) => compareVersions(a, b) ?? 0).join(", "),
    );
  }
  return { name, version, sha: tags.get(version)! };
}

const NO_SERVICE_RELEASE =
  "a service is tagged when a change to it merges, " +
  "and a draft service (status: draft) is not released, so it cannot be pinned";

function writeLock(lockFile: string, lock: Lock, mcp: boolean): void {
  writeFileSync(lockFile, lockText(lock));
  ignore(path.dirname(lockFile));
  if (mcp) writeMcpJson(lockFile);
}

/** `sysspec pin <service>[@version]`: the newest release, or the one named.
 *
 * `--add` puts the pin beside the ones the lock has, where a plain pin
 * of another service replaces a lock's one pin. In a lock that already
 * holds several, a pin of one of them moves that one and leaves the rest.
 *
 * A client that has a release is pinned by its own name, or with
 * `--client <name>` and no service: the lock is then its release and one
 * of each service it uses. */
export function pin(
  target: string | undefined,
  repoFlag: string | null,
  lockFile: string,
  clientFlag: string | null = null,
  mcp = false,
  add = false,
): number {
  if (clientFlag !== null && !SERVICE_RE.test(clientFlag)) {
    throw new Usage(`sysspec pin: '${clientFlag}' is not a client name`);
  }
  let existing: Lock | null = null;
  if (isFile(lockFile)) {
    try {
      existing = readLock(lockFile);
    } catch {
      existing = null;
    }
  }
  if (!target) {
    if (clientFlag === null) {
      throw new Usage(
        "sysspec pin: a service is required - sysspec pin <service>[@version] " +
          "(or --client <name> alone, for a client's release and every service it uses, or --all for every released service)",
      );
    }
    const repo = requireRepo(repoFlag, lockFile, "sysspec pin");
    return pinClient(clientFlag, undefined, repo, lockFile, null, mcp);
  }
  const [name, wanted] = target.split("@");
  if (!SERVICE_RE.test(name)) throw new Usage(`sysspec pin: '${name}' is not a service name`);
  const repo = requireRepo(repoFlag, lockFile, "sysspec pin");
  const pinned = resolve(repo, name, wanted, NO_SERVICE_RELEASE);
  const at = peek(repo, pinned.sha, [`/specs/${name}/service.yaml`, `/specs/${name}/client.yaml`], (read) => ({
    service: read(`specs/${name}/service.yaml`),
    client: read(`specs/${name}/client.yaml`),
  }));
  if (existing?.system && (clientFlag !== null || (at && at.service === null && at.client !== null))) {
    throw new Usage(
      `sysspec pin: ${lockFile} pins the whole system, its services and no client - ` +
        `a client is pinned in a lock of its own: sysspec pin --client ${clientFlag ?? name} --lock <file>`,
    );
  }
  if (at && at.service === null && at.client !== null) {
    // The name is a client's: its release, with what it uses.
    if (clientFlag !== null && clientFlag !== name) {
      throw new Usage(`sysspec pin: ${name} is a client, and --client names another (${clientFlag})`);
    }
    return pinClient(name, pinned.version, repo, lockFile, existing?.several && existing.client === name ? existing : null, mcp);
  }

  // A pin moved keeps the client it was fetching journeys for.
  const client = clientFlag ?? existing?.client ?? null;
  let lock: Lock;
  if (existing?.several) {
    const pins = existing.pins.some((p) => p.name === name)
      ? existing.pins.map((p) => (p.name === name ? pinned : p))
      : add
        ? [...existing.pins, pinned]
        : null;
    if (pins === null) {
      throw new Usage(
        `sysspec pin: ${lockFile} holds several pins (${existing.pins.map(tagOf).join(", ")}) and ${name} is not one of them - ` +
          `add it beside them with 'sysspec pin ${name} --add'`,
      );
    }
    lock = makeLock(repo, pins, client, true, existing.system);
  } else if (add && existing && existing.service !== name) {
    lock = makeLock(repo, [...existing.pins, pinned], client, true);
  } else {
    lock = makeLock(repo, [pinned], client, false);
  }
  writeLock(lockFile, lock, false);
  console.log(`pinned ${tagOf(pinned)} at ${pinned.sha} in ${lockFile}`);
  if (lock.several) console.log(`${lockFile} holds ${lock.pins.length} pins: ${lock.pins.map(tagOf).join(", ")}`);
  if (mcp) writeMcpJson(lockFile);
  const note = at?.service ? deprecationOf(at.service) : null;
  if (note !== null) warnDeprecated(name, note);
  // A client named beside one service has its journeys from that
  // service's commit. Where it has a release of its own, say so.
  if (clientFlag !== null && !lock.pins.some((p) => p.name === clientFlag) && releaseTags(repo, clientFlag).size > 0) {
    console.log(
      `note: ${clientFlag} has releases of its own - 'sysspec pin --client ${clientFlag}' pins its journeys at one, with every service it uses`,
    );
  }
  return 0;
}

/** A client's release and one release of each service it uses, as one
 * lock. A service the lock already pins stays where it is (`keep`);
 * every other is taken at its newest release. */
function pinClient(
  client: string,
  wanted: string | undefined,
  repo: string,
  lockFile: string,
  keep: Lock | null,
  mcp: boolean,
): number {
  const own = resolve(
    repo,
    client,
    wanted,
    `a client is released when its client.yaml carries a version. Until ${client} has one, pin a service ` +
      `and name the client: sysspec pin <service> --client ${client}`,
  );
  const at = peek(repo, own.sha, ["/specs/*/service.yaml", `/specs/${client}/client.yaml`], (read, list) => ({
    manifest: read(`specs/${client}/client.yaml`),
    services: list("specs")
      .map((name) => [name, read(`specs/${name}/service.yaml`)] as const)
      .filter((entry): entry is readonly [string, string] => entry[1] !== null),
  }));
  if (at === null) throw new Exit(`cannot read ${tagOf(own)} (${own.sha}) from ${repoUrl(repo)}`);
  if (at.manifest === null) {
    throw new Exit(`${tagOf(own)} has no specs/${client}/client.yaml - ${client} is not a client of ${repoUrl(repo)}`);
  }
  const producedBy = new Map<string, Set<string>>();
  for (const [name, text] of at.services) {
    for (const address of ((parse(text) as any)?.produces ?? []) as unknown[]) {
      if (typeof address !== "string") continue;
      if (!producedBy.has(address)) producedBy.set(address, new Set());
      producedBy.get(address)!.add(name);
    }
  }
  const manifest = (parse(at.manifest) ?? {}) as Record<string, unknown>;
  const unproduced = clientUse(manifest).consumes.filter((address) => !producedBy.has(address));
  if (unproduced.length) {
    throw new Exit(`${tagOf(own)} consumes ${unproduced.join(", ")}, which no service of ${repoUrl(repo)} produces at that commit`);
  }
  const uses = [...clientServices(manifest, producedBy)].sort();
  if (uses.length === 0) throw new Exit(`${tagOf(own)} names nothing it uses, so there is no service to pin with it`);
  const released = allReleaseTags(repo);
  const pins: Pin[] = [own];
  for (const service of uses) {
    const kept = keep?.pins.find((p) => p.name === service);
    if (kept) {
      pins.push(kept);
      continue;
    }
    const tags = released.get(service);
    if (!tags?.size) {
      throw new Exit(`${tagOf(own)} uses ${service}, and there is no ${service}/v<x.y.z> release tag in ${repoUrl(repo)} - ${NO_SERVICE_RELEASE}`);
    }
    const version = newest(tags.keys());
    pins.push({ name: service, version, sha: tags.get(version)! });
  }
  writeLock(lockFile, makeLock(repo, pins, client, true), false);
  console.log(`pinned ${tagOf(own)} at ${own.sha} in ${lockFile}`);
  for (const p of pins.slice(1)) {
    console.log(`  with ${tagOf(p)} at ${p.sha}${keep?.pins.includes(p) ? " (as it was pinned)" : ""}`);
  }
  if (mcp) writeMcpJson(lockFile);
  return 0;
}

/** `sysspec pin --all`: every released service of the suite, each at
 * its newest release, as one lock. Which services there are is what the
 * spec repo's default branch says: a draft is not released, and a
 * retired service still has its tags and is no longer part of the
 * system. The releases are laid out and held to each other before
 * anything is written, so the lock is never one that does not fit. */
export function pinSystem(repoFlag: string | null, lockFile: string, mcp = false): number {
  const repo = requireRepo(repoFlag, lockFile, "sysspec pin --all");
  const manifests = peek(repo, "HEAD", ["/specs/*/service.yaml"], (read, list) =>
    list("specs")
      .map((name) => [name, read(`specs/${name}/service.yaml`)] as const)
      .filter((entry): entry is readonly [string, string] => entry[1] !== null),
  );
  if (manifests === null) throw new Exit(`cannot read the services of ${repoUrl(repo)} at its default branch`);
  if (manifests.length === 0) throw new Exit(`${repoUrl(repo)} has no specs/<service>/service.yaml on its default branch`);
  const released = allReleaseTags(repo);
  const pins: Pin[] = [];
  const notes: string[] = [];
  for (const [name, text] of manifests) {
    if (serviceStatus(text) === "draft") {
      notes.push(`${name} is a draft, so it has no release to pin`);
      continue;
    }
    const tags = released.get(name);
    if (!tags?.size) {
      notes.push(`${name} has no release tag yet, so it is not pinned`);
      continue;
    }
    const version = newest(tags.keys());
    pins.push({ name, version, sha: tags.get(version)! });
    const now = (parse(text) as { version?: unknown } | null)?.version;
    if (now != null && !tags.has(String(now))) {
      notes.push(`${name} is at ${now} on the default branch, which has no release tag yet`);
    }
  }
  const say = () => notes.forEach((n) => console.log(`note: ${n}`));
  if (pins.length === 0) {
    say();
    throw new Exit(`no service of ${repoUrl(repo)} is released - ${NO_SERVICE_RELEASE}`);
  }
  const lock = makeLock(repo, pins, null, true, true);
  const tmp = mkdtempSync(path.join(tmpdir(), "sysspec-pin-"));
  let laid: LaidOut;
  const deprecated: [string, string][] = [];
  try {
    laid = layOut(lock, repo, path.join(tmp, "fetch"));
    for (const pin of pins) {
      const note = deprecationOf(readFileSync(path.join(tmp, "fetch", "specs", pin.name, "service.yaml"), "utf-8"));
      if (note !== null) deprecated.push([pin.name, note]);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  if (laid.problems.length) {
    say();
    throw new Exit(
      `the newest releases of ${repoUrl(repo)} do not fit together, so ${lockFile} is not written:\n` +
        laid.problems.map((p) => `  ${p}`).join("\n") +
        "\nThe spec repo is where that is fixed: a release it owes, or a change one of them has to follow.",
    );
  }
  writeLock(lockFile, lock, false);
  console.log(`pinned the system in ${lockFile}: ${pins.length} service${pins.length === 1 ? "" : "s"}, at releases that fit together`);
  for (const p of pins) console.log(`  ${tagOf(p)} at ${p.sha}`);
  say();
  for (const [name, note] of deprecated) warnDeprecated(name, note);
  if (mcp) writeMcpJson(lockFile);
  return 0;
}

const warnDeprecated = (service: string, note: string) =>
  console.log(`warning: ${service} is deprecated${note ? ` - ${note}` : ""}`);

/** What a manifest says of its service's deprecation: the note, or null
 * when it is not deprecated. */
function deprecationOf(manifestText: string): string | null {
  if (serviceStatus(manifestText) !== "deprecated") return null;
  const note = (parse(manifestText) as any)?.deprecation;
  return typeof note === "string" ? note.trim().replace(/\s+/g, " ") : "";
}

/** `sysspec pin --check`: the lock still names the commit its tag names,
 * for every pin it holds. A tag that was cut again, or a sha edited by
 * hand, is red. */
export function checkPin(repoFlag: string | null, lockFile: string): number {
  const lock = readLock(lockFile);
  const repo = requireRepo(repoFlag, lockFile, "sysspec pin --check");
  const gate = "pin --check";
  const released = lock.several ? allReleaseTags(repo) : new Map([[lock.service, releaseTags(repo, lock.service)]]);
  const found: Found[] = [];
  const moved: Pin[] = [];
  for (const pin of lock.pins) {
    const sha = released.get(pin.name)?.get(pin.version);
    if (!sha) {
      found.push({ message: `${tagOf(pin)} is not a release tag in ${repoUrl(repo)}`, file: lockFile, service: pin.name, rule: "no-such-release" });
    } else if (sha !== pin.sha) {
      found.push({ message: `${lockFile} has sha ${pin.sha}, but ${tagOf(pin)} names ${sha}`, file: lockFile, service: pin.name, rule: "sha-is-not-the-tag" });
      moved.push(pin);
    }
  }
  if (found.length) {
    return refuse(
      gate,
      found,
      moved.length
        ? {
            advice:
              `Run ${moved.map((p) => `'sysspec pin ${p.name}@${p.version}'`).join(" and ")} to write the commit the tag names, ` +
              "and never edit the sha by hand. If the tag was cut again, ask the spec repo why: a release is not moved.",
          }
        : {},
    );
  }
  return pass(gate, lock.several ? `${lock.pins.length} pins, each at the commit its tag names: ${lock.pins.map(tagOf).join(", ")}` : `${tagOf(lock.pins[0])} at ${lock.sha}`);
}

function chmodTree(dir: string, writable: boolean): void {
  if (!existsSync(dir)) return;
  const walk = (p: string): void => {
    const st = lstatSync(p);
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) {
      // A directory must be writable before its entries can be changed,
      // and is made read-only only after them.
      if (writable) chmodSync(p, 0o755);
      for (const entry of readdirSync(p)) walk(path.join(p, entry));
      if (!writable) chmodSync(p, 0o555);
    } else {
      chmodSync(p, writable ? 0o644 : 0o444);
    }
  };
  walk(dir);
}

function gitIn(dir: string, ...args: string[]): string {
  const res = run(["git", "-C", dir, ...args]);
  if (res.status !== 0) throw new Exit(`git ${args.join(" ")} failed: ${res.stderr.trim()}`);
  return res.stdout;
}

/** `sysspec fetch`: the pinned commit's `specs/<service>` and `mocks`,
 * checked out by sha - a tag cut again cannot change what is built
 * against - with the specs write-protected. */
export function fetch(repoFlag: string | null, lockFile: string, dir = CONTRACTS_DIR): number {
  const lock = readLock(lockFile);
  const repo = requireRepo(repoFlag, lockFile, "sysspec fetch");
  if (lock.several) return fetchSeveral(lock, repo, lockFile, dir);
  chmodTree(dir, true);
  rmSync(dir, { recursive: true, force: true });
  const init = run(["git", "init", "-q", dir]);
  if (init.status !== 0) throw new Exit(`git init ${dir} failed: ${init.stderr.trim()}`);
  gitIn(dir, "remote", "add", "origin", repoUrl(repo));
  gitIn(
    dir,
    "sparse-checkout",
    "set",
    "--no-cone",
    `/specs/${lock.service}/`,
    "/mocks/",
    ...(lock.client ? [`/specs/${lock.client}/`] : []),
  );
  gitIn(dir, "fetch", "-q", "--depth", "1", "origin", lock.sha);
  gitIn(dir, "-c", "advice.detachedHead=false", "checkout", "-q", "FETCH_HEAD");
  const specs = path.join(dir, "specs", lock.service);
  if (!isFile(path.join(specs, "service.yaml"))) {
    throw new Exit(`${lock.service}/v${lock.version} has no specs/${lock.service}/service.yaml`);
  }
  if (lock.client && !isFile(path.join(dir, "specs", lock.client, "client.yaml"))) {
    throw new Exit(`${lock.service}/v${lock.version} has no specs/${lock.client}/client.yaml - the lock names it as its client`);
  }
  chmodTree(path.join(dir, "specs"), false);
  const note = deprecationOf(readFileSync(path.join(specs, "service.yaml"), "utf-8"));
  if (note !== null) warnDeprecated(lock.service, note);
  console.log(`fetched ${lock.service}/v${lock.version} (${lock.sha.slice(0, 12)}) into ${dir}/, read-only`);
  return 0;
}

/** What a fetch of several pins laid out, written beside it: the
 * directory is then no single checkout, so this is what says which
 * commit each part of it came from. */
export const PINS_RECORD = "pins.json";

/** What a client's release says it uses, held to the releases pinned
 * beside it: the pins are at different commits and can disagree. */
function clientAgainstPins(lock: Lock, specs: string): string[] {
  const client = lock.client!;
  const who = clientPin(lock) ? tagOf(clientPin(lock)!) : client;
  const pinned = new Map(servicePins(lock).map((p) => [p.name, p]));
  const use = clientUse((loadYaml(path.join(specs, client, "client.yaml")) ?? {}) as Record<string, unknown>);
  const out: string[] = [];
  const unpinned = (service: string, what: string) =>
    `${who} ${what}, and ${service} is not pinned - add it: sysspec pin ${service} --add`;
  const disagree = (pin: Pin, what: string) =>
    `${who} ${what}, which ${tagOf(pin)} does not have - the two pins disagree: move one (sysspec pin ${pin.name}[@version])`;
  for (const c of use.calls) {
    const pin = pinned.get(c.service);
    if (!pin) out.push(unpinned(c.service, `calls ${c.service} ${c.operation}`));
    else if (!operationIds(path.join(specs, c.service)).has(c.operation)) out.push(disagree(pin, `calls ${c.service} ${c.operation}`));
  }
  for (const r of use.reads) {
    const pin = pinned.get(r.service);
    if (!pin) {
      out.push(unpinned(r.service, `reads ${r.service} ${r.path}`));
      continue;
    }
    const declared = artifactFiles(path.join(specs, r.service), "data-contract").map((f) =>
      path.relative(path.join(specs, r.service), f).split(path.sep).join("/"),
    );
    if (!declared.includes(r.path)) out.push(disagree(pin, `reads ${r.service} ${r.path}`));
  }
  const produced = new Set<string>();
  for (const name of pinned.keys()) {
    const manifest = (loadYaml(path.join(specs, name, "service.yaml")) ?? {}) as Record<string, unknown>;
    for (const address of (Array.isArray(manifest.produces) ? manifest.produces : []) as unknown[]) produced.add(String(address));
  }
  for (const address of use.consumes) {
    if (!produced.has(address)) {
      out.push(`${who} consumes ${address}, which no pinned release produces - pin the service that does (sysspec pin <service> --add), or move its pin`);
    }
  }
  return out;
}

/** What each pinned service says it uses, held to the other releases
 * pinned: the operations it calls, the channels it listens to, and its
 * copy of each message against the one its producer sends. `declared`
 * says whether a commit declares an external system that sends a
 * channel: those come from outside, and no pin has them. */
function systemAgainstPins(lock: Lock, specs: string, declared: (sha: string, address: string) => boolean): string[] {
  const pinned = new Map(lock.pins.map((p) => [p.name, p]));
  const manifests = new Map(
    lock.pins.map((p) => [p.name, (loadYaml(path.join(specs, p.name, "service.yaml")) ?? {}) as Record<string, unknown>]),
  );
  const channels = (v: unknown) => (Array.isArray(v) ? v.filter((a): a is string => typeof a === "string") : []);
  const produced = new Set([...manifests.values()].flatMap((m) => channels(m.produces)));
  const out: string[] = [];
  for (const [name, manifest] of manifests) {
    const pin = pinned.get(name)!;
    for (const c of callList(manifest.calls) ?? []) {
      const other = pinned.get(c.service);
      const what = `${tagOf(pin)} calls ${c.service} ${c.operation}`;
      if (!other) out.push(`${what}, and no release of ${c.service} is pinned`);
      else if (!operationIds(path.join(specs, c.service)).has(c.operation)) out.push(`${what}, which ${tagOf(other)} does not have`);
    }
    for (const address of channels(manifest.consumes)) {
      if (!produced.has(address) && !declared(pin.sha, address)) {
        out.push(`${tagOf(pin)} consumes ${address}, which no pinned release produces`);
      }
    }
  }
  return [...out, ...driftProblems(lock.pins.map((p) => path.join(specs, p.name)))];
}

interface LaidOut {
  laid: { name: string; version: string; sha: string; paths: string[] }[];
  /** Why the releases do not fit together; empty when they do. */
  problems: string[];
}

/** Lay a lock of several pins out in a directory: each service's
 * `specs/<service>` and its mock examples from that service's commit,
 * and the client's directory from the client's own. */
function layOut(lock: Lock, repo: string, dir: string): LaidOut {
  const services = servicePins(lock);
  const own = clientPin(lock);
  const init = run(["git", "init", "-q", dir]);
  if (init.status !== 0) throw new Exit(`git init ${dir} failed: ${init.stderr.trim()}`);
  gitIn(dir, "remote", "add", "origin", repoUrl(repo));
  gitIn(dir, "fetch", "-q", "--depth", "1", "origin", ...new Set(lock.pins.map((p) => p.sha)));
  const has = (sha: string, rel: string) => run(["git", "-C", dir, "cat-file", "-e", `${sha}:${rel}`]).status === 0;
  const take = (sha: string, ...paths: string[]) => {
    if (paths.length) gitIn(dir, "checkout", "-q", sha, "--", ...paths);
  };
  const mocksOf = (pin: Pin) =>
    has(pin.sha, "mocks")
      ? gitIn(dir, "ls-tree", "--name-only", pin.sha, "mocks/")
          .split("\n")
          .filter((f) => f.slice("mocks/".length).startsWith(`${pin.name}.`))
      : [];

  // What the mocks share (the stack's compose file) comes with the first
  // service; each service's own examples come from its own commit. The
  // examples of a service the lock does not pin are left behind: at this
  // commit they are nobody's pin, and nothing is to be built against them.
  if (has(services[0].sha, "mocks")) {
    take(services[0].sha, "mocks");
    const pinned = new Set(services.map((p) => p.name));
    const mocks = path.join(dir, "mocks");
    for (const f of readdirSync(mocks)) {
      if (f.endsWith(".examples.yaml") && !pinned.has(f.split(".")[0])) rmSync(path.join(mocks, f), { force: true });
    }
  }
  const laid: { name: string; version: string; sha: string; paths: string[] }[] = [];
  for (const pin of services) {
    if (!has(pin.sha, `specs/${pin.name}/service.yaml`)) {
      throw new Exit(`${tagOf(pin)} has no specs/${pin.name}/service.yaml`);
    }
    const examples = mocksOf(pin);
    if (pin !== services[0]) {
      // Not the first service's idea of this one's examples: its own.
      const mocks = path.join(dir, "mocks");
      for (const f of isDir(mocks) ? readdirSync(mocks).filter((f) => f.startsWith(`${pin.name}.`)) : []) {
        rmSync(path.join(mocks, f), { force: true });
      }
    }
    take(pin.sha, `specs/${pin.name}`, ...(pin === services[0] ? [] : examples));
    laid.push({ ...pin, paths: [`specs/${pin.name}/`, ...examples] });
  }
  if (lock.client) {
    // Its own release where it has one; else, as in a lock with one pin,
    // the commit of the first service.
    const from = own ?? services[0];
    if (!has(from.sha, `specs/${lock.client}/client.yaml`)) {
      throw new Exit(`${tagOf(from)} has no specs/${lock.client}/client.yaml - the lock names it as its client`);
    }
    take(from.sha, `specs/${lock.client}`);
    if (own) laid.unshift({ ...own, paths: [`specs/${lock.client}/`] });
    return { laid, problems: clientAgainstPins(lock, path.join(dir, "specs")) };
  }
  if (!lock.system) return { laid, problems: [] };
  const sends = new Map<string, Set<string>>();
  const declared = (sha: string, address: string) => {
    if (!sends.has(sha)) {
      const files = gitIn(dir, "ls-tree", "-r", "--name-only", sha, "specs/").split("\n");
      const channels = files
        .filter((f) => new RegExp(`^specs/[^/]+/${EXTERNAL_FILE}$`).test(f))
        .flatMap((f) => ((parse(gitIn(dir, "show", `${sha}:${f}`)) as any)?.channels ?? []) as { address?: unknown }[])
        .map((c) => String(c?.address));
      sends.set(sha, new Set(channels));
    }
    return sends.get(sha)!.has(address);
  };
  return { laid, problems: systemAgainstPins(lock, path.join(dir, "specs"), declared) };
}

/** `sysspec fetch` for a lock of several pins. */
function fetchSeveral(lock: Lock, repo: string, lockFile: string, dir: string): number {
  const services = servicePins(lock);
  if (services.length === 0) throw new Exit(`${lockFile} pins no service - a client's release is fetched with what it uses`);
  chmodTree(dir, true);
  rmSync(dir, { recursive: true, force: true });
  const { laid, problems } = layOut(lock, repo, dir);
  if (problems.length) {
    chmodTree(path.join(dir, "specs"), false);
    throw new Exit(
      `${lockFile} pins releases that do not fit together:\n` +
        problems.map((p) => `  ${p}`).join("\n") +
        (lock.system ? "\nMove one (sysspec pin <service>[@version]), or pin them all again (sysspec pin --all)." : "") +
        `\n${dir}/ is not to be built against until they do.`,
    );
  }
  writeFileSync(path.join(dir, PINS_RECORD), JSON.stringify({ repo: repoUrl(repo), pins: laid }, null, 2) + "\n");
  chmodTree(path.join(dir, "specs"), false);
  for (const pin of services) {
    const note = deprecationOf(readFileSync(path.join(dir, "specs", pin.name, "service.yaml"), "utf-8"));
    if (note !== null) warnDeprecated(pin.name, note);
  }
  for (const pin of lock.pins) console.log(`fetched ${tagOf(pin)} (${pin.sha.slice(0, 12)}) into ${dir}/, read-only`);
  return 0;
}

/** The pins a fetch of several laid out, or null where there is no
 * record of one. */
function laidOut(dir: string): Pin[] | null {
  try {
    const doc = JSON.parse(readFileSync(path.join(dir, PINS_RECORD), "utf-8")) as { pins?: Pin[] };
    return Array.isArray(doc.pins) ? doc.pins : null;
  } catch {
    return null;
  }
}

/** The fetch is the pin: anything else under .contracts/ is stale. */
function fetched(lock: Lock, dir: string): void {
  if (lock.several) {
    const laid = laidOut(dir);
    const same =
      laid !== null &&
      laid.length === lock.pins.length &&
      lock.pins.every((p) => laid.some((l) => l.name === p.name && l.version === p.version && l.sha === p.sha));
    if (!same) {
      throw new Usage(`${dir}/ is not the pinned ${lock.pins.map(tagOf).join(", ")} - run 'sysspec fetch' first`);
    }
    return;
  }
  const head = isDir(path.join(dir, ".git")) ? run(["git", "-C", dir, "rev-parse", "HEAD"]) : null;
  if (!head || head.status !== 0 || head.stdout.trim() !== lock.sha) {
    throw new Usage(
      `${dir}/ is not the pinned ${lock.service}/v${lock.version} - run 'sysspec fetch' first`,
    );
  }
}

function runSuite(cmd: string[], env: NodeJS.ProcessEnv, timeout: number): Promise<number> {
  return new Promise((resolve) => {
    // In json, stdout holds the document and nothing else.
    const child = spawn(cmd[0], cmd.slice(1), {
      stdio: ["inherit", isJson() ? 2 : "inherit", "inherit"],
      env: { ...process.env, ...env },
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      console.log(`verify: the suite exceeded ${timeout}s`);
      resolve(1);
    }, timeout * 1000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve(code ?? 1);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      console.log(`verify: cannot run '${cmd[0]}': ${err.message}`);
      resolve(1);
    });
  });
}

export interface VerifyOptions {
  lockFile: string;
  dir?: string;
  /** A service's directory in a spec repo (specs/<service>): verify
   * against the specs as they are there, with no lock and no fetch. */
  serviceDir?: string | null;
  /** With serviceDir: the mock examples (default mocks, beside the specs). */
  mocksDir?: string | null;
  againstMocks: boolean;
  /** With againstMocks: the Microcks stack (Docker), not the mocks this
   * command serves itself from the pin. */
  microcks?: boolean;
  baseUrl: string | null;
  restEndpoint: string | null;
  asyncEndpoint: string | null;
  /** ws(s)://... where each published event can be listened for, at /<operation>. */
  eventsUrl?: string | null;
  /** `<table>=<file>,...`: the rows the implementation holds after the suite. */
  rows?: string | null;
  proxyPort?: number;
  record?: string;
  results: string;
  nullPort: number;
  timeout: number;
  microcksUrl: string;
  minionUrl: string;
  composeFile: string | null;
  suite: string[];
}

interface Surface {
  openapi: string[];
  asyncSends: number;
  rest: string | null;
  events: string | null;
}

function surface(specs: string, opts: Pick<VerifyOptions, "microcksUrl" | "minionUrl">): Surface {
  const openapi = artifactFiles(specs, "openapi");
  const docs = (files: string[]) =>
    files.map((f) => (loadYaml(f) ?? {}) as Record<string, any>);
  const asyncDocs = docs(artifactFiles(specs, "asyncapi"));
  const mockPath = (doc: Record<string, any>) => {
    const [title, version] = mocks.info(doc);
    return `${title.replaceAll(" ", "+")}/${version}`;
  };
  const first = docs(openapi)[0];
  return {
    openapi,
    asyncSends: asyncDocs.reduce((n, d) => n + mocks.sendOperations(d).length, 0),
    rest: first ? `${opts.microcksUrl}/rest/${mockPath(first)}` : null,
    events: asyncDocs[0]
      ? `${opts.minionUrl.replace(/^http/, "ws")}/api/ws/${mockPath(asyncDocs[0])}`
      : null,
  };
}

/** A service's name as it stands in a variable's: upper case, - as _. */
const envName = (service: string) => service.toUpperCase().replaceAll("-", "_");

/** The addresses a consumer's suite is handed: a pair per service, by
 * name, and the unqualified pair where there is one service for them to
 * mean. With several they are taken away, so a suite that reads them
 * fails at once and not against the wrong service. */
function suiteAddresses(
  services: string[],
  address: (service: string) => { rest: string; events: string },
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const service of services) {
    const at = address(service);
    env[`SYSSPEC_REST_URL_${envName(service)}`] = at.rest;
    env[`SYSSPEC_EVENTS_URL_${envName(service)}`] = at.events;
  }
  const one = services.length === 1 ? address(services[0]) : null;
  env.BASE_URL = one?.rest;
  env.SYSSPEC_REST_URL = one?.rest;
  env.SYSSPEC_EVENTS_URL = one?.events;
  return env;
}

/** The pinned examples as mocks this process serves. The served engine
 * refuses what it cannot answer exactly as Microcks would (a templated
 * payload, cases a URI cannot tell apart); the stack is still there for
 * a suite that needs those. */
function pinnedBundle(service: string | null, specsDir: string, mocksDir: string) {
  try {
    return buildBundle(service, specsDir, mocksDir);
  } catch (err) {
    if (!(err instanceof Exit)) throw err;
    throw new Exit(`${err.message}\n(the mocks this command serves could not be built from the pin; --microcks runs the suite against the Microcks stack instead, which needs Docker)`);
  }
}

type Verdict = "pass" | "FAIL" | "not run";

/** `sysspec verify --base-url <service>=<url>,...`: the real services of
 * a lock of several pins, running and wired to each other, and one suite
 * over them all. Each was held to its own contract by a verify of its
 * own; this shows the system they make (together.ts). */
async function verifyTogether(opts: VerifyOptions, at: Map<string, string>): Promise<number> {
  const usage = "sysspec verify";
  const dir = opts.dir ?? CONTRACTS_DIR;
  const not = [
    ["--against-mocks", opts.againstMocks], ["--service-dir", opts.serviceDir], ["--microcks", opts.microcks],
    ["--rest-endpoint", opts.restEndpoint], ["--async-endpoint", opts.asyncEndpoint],
    ["--rows", opts.rows], ["--proxy-port", opts.proxyPort !== undefined],
  ].find(([, given]) => given);
  if (not) throw new Usage(`${usage}: ${not[0]} is not for services verified together (--base-url <service>=<url>,...)`);
  const lock = readLock(opts.lockFile);
  if (!lock.several) {
    throw new Usage(`${usage}: --base-url names services, and ${opts.lockFile} pins one (${tagOf(lock.pins[0])}) - pass its URL alone, or pin them all: sysspec pin --all`);
  }
  fetched(lock, dir);
  const pins = servicePins(lock);
  const services = pins.map((p) => p.name);
  const contracts = pins.map((p) => readContract(path.join(dir, "specs", p.name)));
  const heard = opts.eventsUrl ? addressesByName("events-url", opts.eventsUrl) : new Map<string, string>();
  if (heard === null) throw new Usage(`${usage}: --events-url says whose it is, as --base-url does: <service>=<ws-url>,...`);
  for (const [flag, names] of [["base-url", at], ["events-url", heard]] as const) {
    const stranger = [...names.keys()].find((name) => !services.includes(name));
    if (stranger) throw new Usage(`${usage}: --${flag} names ${stranger}, which ${opts.lockFile} does not pin (${services.join(", ")})`);
  }
  const missing = contracts.filter((c) => c.http.length && !at.has(c.service)).map((c) => c.service);
  if (missing.length) throw new Usage(`${usage}: --base-url names no address for ${missing.join(", ")}, which ${opts.lockFile} pins - the services are verified together or not at all`);
  if (opts.suite.length === 0) throw new Usage(`${usage}: the suite command is required after -- (it reads SYSSPEC_REST_URL_<SERVICE>)`);

  const links = linkUp(contracts);
  const own = clientPin(lock);
  const subject = (own ? `${tagOf(own)} with ` : "") + pins.map(tagOf).join(", ");
  const verdicts: [string, boolean][] = [];
  const records = new Map<string, RunRecord>();
  const proxies: Proxy[] = [];
  const env: Record<string, string | undefined> = { SYSSPEC_RESULTS: opts.results };

  console.log(`\nverify: the suite against the running services, each through its own recording proxy`);
  let rc: number;
  try {
    const urls = new Map<string, string>();
    for (const contract of contracts) {
      const service = contract.service;
      // A service with no HTTP API has a proxy too: it takes the events
      // the suite reports, and there is nothing behind it to ask.
      const proxy = await startProxy({
        target: at.get(service) ?? "http://127.0.0.1:1",
        port: 0,
        contract,
        recordFile: path.join(path.dirname(opts.record ?? DEFAULT_RECORD), "together", `${service}.json`),
        eventsUrl: heard.get(service),
      });
      proxies.push(proxy);
      records.set(service, proxy.record);
      urls.set(service, proxy.url);
      env[`SYSSPEC_EVIDENCE_URL_${envName(service)}`] = `${proxy.url}/__sysspec`;
      console.log(`  ${service}: ${at.has(service) ? `${proxy.url} -> ${at.get(service)}` : "no HTTP API"}${heard.has(service) ? `, events at ${heard.get(service)}` : ""}`);
    }
    Object.assign(
      env,
      suiteAddresses(services, (service) => ({ rest: at.has(service) ? urls.get(service)! : "", events: heard.get(service) ?? "" })),
    );
    rc = await runSuite(opts.suite, env, opts.timeout);
  } finally {
    await Promise.all(proxies.map((p) => p.close()));
  }
  verdicts.push(["the suite against the running services", rc === 0]);

  console.log(`\nverify: together - every exchange valid, every service reached, every channel between them carrying events`);
  const problems = togetherProblems(contracts, links, records);
  for (const link of links) {
    const n = records.get(link.producer)!.published[link.operation] ?? 0;
    console.log(`  ${link.producer} -> ${link.consumers.join(", ")} on ${link.address}: ${n} event(s)`);
  }
  for (const p of problems) console.log(`  ${p.message}  [${p.rule}]`);
  for (const pin of pins) {
    const manifest = (loadYaml(path.join(dir, "specs", pin.name, "service.yaml")) ?? {}) as Record<string, unknown>;
    for (const c of callList(manifest.calls) ?? []) {
      console.log(`  note: ${pin.name} calls ${c.service} ${c.operation} itself, and a call between services is not seen here`);
    }
  }
  verdicts.push(["together - every exchange valid, every service reached, every channel between them carrying events", problems.length === 0]);

  console.log(`\nverify: null service - the suite against services that answer 200 {}`);
  const nullUrl = `http://127.0.0.1:${opts.nullPort}`;
  const nullEnv: Record<string, string | undefined> = {
    ...env,
    ...suiteAddresses(services, () => ({ rest: nullUrl, events: nullUrl.replace("http", "ws") })),
  };
  for (const service of services) nullEnv[`SYSSPEC_EVIDENCE_URL_${envName(service)}`] = `${nullUrl}/__sysspec`;
  verdicts.push(["null service - the suite against services that answer 200 {}", (await nullVerdict(opts, nullEnv)) === 0]);

  console.log(`\nverify: ${subject}, together`);
  for (const [name, ok] of verdicts) console.log(`  ${(ok ? "pass" : "FAIL").padEnd(7)} ${name}`);
  const failed = verdicts.filter(([, ok]) => !ok);
  if (failed.length) {
    return refuse("verify", [...failed.map(([name]) => ({ message: `failed: ${name}`, rule: "check-failed" })), ...problems], {
      listed: true,
      summary: `${failed.length} of ${verdicts.length} checks failed against ${subject}, together`,
    });
  }
  return pass("verify", `the running services work together as ${subject}`);
}

/** The suite against the null service, judged by the scenarios it wrote,
 * or by its exit code where it wrote none. */
async function nullVerdict(opts: VerifyOptions, env: NodeJS.ProcessEnv): Promise<number> {
  rmSync(opts.results, { force: true });
  const rc = await againstNull(opts.nullPort, opts.timeout, opts.suite, env);
  if (rc === null) return 1;
  if (existsSync(opts.results)) return checkNull(opts.results);
  // No cucumber JSON to count scenarios in: the suite must at least
  // go red as a whole against a service that does nothing.
  return rc !== 0
    ? pass("null run", `no cucumber JSON at ${opts.results}, but the suite failed against the null service`)
    : refuse("null run", [
        { message: "the suite passed against a service that answers 200 {} - it checks nothing", rule: "suite-passed" },
      ]);
}

/** `sysspec verify`: the definition of done for the repo that holds a
 * contracts.lock. Every check runs; one red check is a red verify. */
export async function verify(opts: VerifyOptions): Promise<number> {
  const dir = opts.dir ?? CONTRACTS_DIR;
  const named = opts.baseUrl ? addressesByName("base-url", opts.baseUrl) : null;
  if (named) return verifyTogether(opts, named);
  // What is verified against: the pinned fetch, or - where the
  // implementation lives beside its specs - the service's own directory.
  let lock: Pick<Lock, "service" | "version">;
  let specsDir: string;
  let mocksDir: string;
  // The services a consumer's suite runs against: the one, or every
  // service a lock of several pins.
  let services: string[];
  // What the verdict is about, as release tags, and whose it is.
  let subject: string;
  let whose: string;
  if (opts.serviceDir) {
    const serviceDir = contractDir(opts.serviceDir, opts.lockFile, dir);
    const manifest = loadYaml(path.join(serviceDir, "service.yaml")) as { name?: unknown; version?: unknown } | null;
    specsDir = path.dirname(path.resolve(serviceDir));
    mocksDir = opts.mocksDir ?? path.join(path.dirname(specsDir), "mocks");
    lock = {
      service: typeof manifest?.name === "string" ? manifest.name : path.basename(path.resolve(serviceDir)),
      version: String(manifest?.version ?? "0.0.0"),
    };
    services = [lock.service];
    subject = `${lock.service}/v${lock.version}`;
    whose = lock.service;
  } else {
    const pinned = readLock(opts.lockFile);
    if (pinned.several && !opts.againstMocks) {
      throw new Usage(
        `sysspec verify: ${opts.lockFile} holds several pins (${pinned.pins.map(tagOf).join(", ")}) - an implementation is held to one service's contract, so say which: --service-dir ${dir}/specs/<service>. A consumer of them all runs --against-mocks, and the services running together are named: --base-url <service>=<url>,...`,
      );
    }
    fetched(pinned, dir);
    lock = pinned;
    specsDir = path.join(dir, "specs");
    mocksDir = path.join(dir, "mocks");
    services = pinned.several ? servicePins(pinned).map((p) => p.name) : [pinned.service];
    const own = clientPin(pinned);
    subject = pinned.several
      ? (own ? `${tagOf(own)} with ` : "") + servicePins(pinned).map(tagOf).join(", ")
      : `${lock.service}/v${lock.version}`;
    whose = own?.name ?? lock.service;
  }
  const several = services.length > 1;
  const sfc = surface(path.join(specsDir, lock.service), opts);
  const nullUrl = `http://127.0.0.1:${opts.nullPort}`;
  const usage = "sysspec verify";

  if (opts.suite.length === 0) {
    throw new Usage(`${usage}: the suite command is required after -- (it reads BASE_URL)`);
  }
  if (opts.againstMocks) {
    if (opts.baseUrl || opts.restEndpoint || opts.asyncEndpoint) {
      throw new Usage(`${usage}: --against-mocks takes no --base-url, --rest-endpoint or --async-endpoint`);
    }
    if (opts.rows) throw new Usage(`${usage}: --rows is for an implementation - a consumer writes none of the service's tables`);
  } else {
    if (!opts.baseUrl) throw new Usage(`${usage}: --base-url is required (or --against-mocks for a consumer)`);
    if (opts.rows) rowFiles(opts.rows, tables(path.join(specsDir, lock.service)), lock.service);
    if (opts.microcks) throw new Usage(`${usage}: --microcks goes with --against-mocks`);
  }

  const verdicts: [string, Verdict, string][] = [];
  const step = async (name: string, fn: () => Promise<number>): Promise<void> => {
    console.log(`\nverify: ${name}`);
    let rc: number;
    try {
      rc = await fn();
    } catch (err) {
      if (!(err instanceof Exit)) throw err;
      console.log(err.message);
      rc = 1;
    }
    verdicts.push([name, rc === 0 ? "pass" : "FAIL", ""]);
  };
  const load = () =>
    mocks.load(
      several ? null : lock.service, specsDir, mocksDir, opts.microcksUrl, opts.minionUrl,
      mocks.composeFile(opts.composeFile),
    );

  if (opts.againstMocks) {
    // Where each service's mocks answer, on the mock server at these two origins.
    const mocksAt = (at: Pick<VerifyOptions, "microcksUrl" | "minionUrl">) =>
      suiteAddresses(services, (service) => {
        const of = surface(path.join(specsDir, service), at);
        return { rest: of.rest ?? "", events: of.events ?? "" };
      });
    const env: Record<string, string | undefined> = { ...mocksAt(opts), SYSSPEC_RESULTS: opts.results };
    // The mocks are served by this command from the pin unless the
    // Microcks stack is asked for: the same examples on the same URL
    // shapes, with nothing to start. The null run below still needs the
    // addresses, so the server outlives the suite.
    await step(`the suite against the ${opts.serviceDir ? "service's" : "pinned"} mocks`, async () => {
      if (opts.microcks) {
        await load();
        return runSuite(opts.suite, env, opts.timeout);
      }
      const { bundle, gaps } = pinnedBundle(several ? null : lock.service, specsDir, mocksDir);
      const served = await serveMocks(bundle, 0, "127.0.0.1");
      const origin = `http://127.0.0.1:${(served.address() as AddressInfo).port}`;
      Object.assign(env, mocksAt({ microcksUrl: origin, minionUrl: origin }));
      const source = opts.serviceDir ? mocksDir : several ? "the pins" : "the pin";
      console.log(`mocks: served from ${source} at ${origin} (no Docker; --microcks for the Microcks stack)`);
      if (several) {
        // One address would mean the wrong service for all but one.
        console.log(`  ${services.length} services, each at its own address - the suite reads them by name:`);
        for (const [name, value] of Object.entries(env)) {
          if (/^SYSSPEC_(REST|EVENTS)_URL_/.test(name) && value) console.log(`    ${name}=${value}`);
        }
      }
      for (const gap of gaps) console.log(`  note: ${gap}`);
      try {
        return await runSuite(opts.suite, env, opts.timeout);
      } finally {
        served.closeAllConnections();
        await new Promise<void>((resolve) => served.close(() => resolve()));
      }
    });
    await step("null service - the suite against a service that answers 200 {}", async () => {
      const nullEnv = {
        ...env,
        ...suiteAddresses(services, () => ({ rest: nullUrl, events: nullUrl.replace("http", "ws") })),
      };
      return nullVerdict(opts, nullEnv);
    });
  } else {
    const contract = readContract(path.join(specsDir, lock.service));
    const recordFile = opts.record ?? DEFAULT_RECORD;
    // Replaying the mock examples needs the implementation to hold their
    // state, so it is run when asked for; the proxy holds every exchange
    // of the suite to the contract either way.
    const replay = "contract tests - the mock examples replayed against the implementation";
    if (opts.restEndpoint || opts.asyncEndpoint) {
      await step(replay, async () => {
        await load();
        return mocks.contract(
          lock.service, specsDir, opts.microcksUrl, opts.restEndpoint, opts.asyncEndpoint,
        );
      });
    } else {
      verdicts.push([replay, "not run", "no --rest-endpoint or --async-endpoint; the proxy holds the suite's exchanges to the contract"]);
    }
    await step("the bound feature suite, through the recording proxy", async () => {
      rmSync(recordFile, { force: true });
      const proxy = await startProxy({
        target: opts.baseUrl!,
        port: opts.proxyPort ?? 9098,
        contract,
        recordFile,
        eventsUrl: opts.eventsUrl,
      });
      console.log(`recording proxy on ${proxy.url} -> ${opts.baseUrl}, run record in ${recordFile}`);
      try {
        return await runSuite(
          opts.suite,
          { BASE_URL: proxy.url, SYSSPEC_EVIDENCE_URL: `${proxy.url}/__sysspec`, SYSSPEC_RESULTS: opts.results },
          opts.timeout,
        );
      } finally {
        await proxy.close();
      }
    });
    await step("evidence - every exchange valid, every documented response, event and message reached", async () =>
      checkEvidence(contract, recordFile),
    );
    // Read before the null run and the fuzz: these are the suite's rows.
    const declared = tables(path.join(specsDir, lock.service));
    const rowsStep = "data contract - the rows the implementation holds are as it says";
    if (opts.rows) {
      const files = rowFiles(opts.rows, declared, lock.service);
      await step(rowsStep, () => checkRows(files, declared, lock.service));
    } else if (declared.length) {
      verdicts.push([rowsStep, "not run", `no --rows; nothing here looks at ${declared.map((t) => t.name).join(", ")}`]);
    }
    await step("null service - the suite against a service that answers 200 {}", () =>
      runNull(opts.nullPort, opts.results, opts.timeout, opts.suite, {
        BASE_URL: nullUrl,
        SYSSPEC_EVIDENCE_URL: `${nullUrl}/__sysspec`,
        SYSSPEC_RESULTS: opts.results,
      }),
    );
    if (sfc.openapi.length) {
      await step("schema fuzz", async () => {
        let rc = 0;
        for (const file of sfc.openapi) {
          const res = run(
            ["uvx", "--from", SCHEMATHESIS, "schemathesis", "run", file, "--url", opts.baseUrl!],
            { inherit: isJson() ? "stderr" : true },
          );
          rc ||= res.status;
        }
        return rc;
      });
    } else {
      verdicts.push(["schema fuzz", "not run", `${lock.service} has no OpenAPI`]);
    }
  }

  console.log(`\nverify: ${subject}`);
  for (const [name, verdict, why] of verdicts) {
    console.log(`  ${verdict.padEnd(7)} ${name}${why ? ` - ${why}` : ""}`);
  }
  const failed = verdicts.filter(([, v]) => v === "FAIL");
  if (failed.length) {
    return refuse(
      "verify",
      failed.map(([name]) => ({ message: `failed: ${name}`, service: whose, rule: "check-failed" })),
      // The table above is the list; what each check found is under its own heading.
      { listed: true, summary: `${failed.length} of ${verdicts.length} checks failed against ${subject}` },
    );
  }
  return pass("verify", `this repository satisfies ${subject}`);
}

/** The directory of the service a command works against: the one named,
 * or the pinned fetch. */
export function contractDir(serviceDir: string | null, lockFile: string, dir = CONTRACTS_DIR): string {
  if (serviceDir) {
    if (!isFile(path.join(serviceDir, "service.yaml"))) {
      throw new Usage(`${serviceDir} holds no service.yaml - --service-dir is a service's directory, e.g. specs/orders`);
    }
    return serviceDir;
  }
  const lock = readLock(lockFile);
  if (lock.several) {
    throw new Usage(
      `${lockFile} holds several pins (${servicePins(lock).map(tagOf).join(", ")}) - say which service: --service-dir ${dir}/specs/<service>`,
    );
  }
  fetched(lock, dir);
  return path.join(dir, "specs", lock.service);
}

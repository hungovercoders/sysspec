/** The pull side of a spec repo: what an implementation or a consumer of
 * one service runs in its own repository.
 *
 *   pin     write contracts.lock - the release tag of a service and the
 *           commit that tag names
 *   fetch   check that commit's contract surface out, read-only, into
 *           .contracts/
 *   verify  hold a running implementation (or a consumer's suite) to it
 *
 * verify runs with this CLI against the fetched specs: the pin decides
 * what is verified, the installed CLI decides how.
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
import { isJson, pass, refuse } from "./findings.js";
import * as mocks from "./mocks.js";
import { buildBundle, serve as serveMocks } from "./mocks-serve.js";
import { againstNull, check as checkNull, runNull } from "./nullsvc.js";
import { SCHEMATHESIS } from "./pins.js";
import { ownVersion } from "./scaffold.js";
import { checkEvidence, DEFAULT_RECORD, readContract, startProxy } from "./proxy.js";
import { artifactFiles, compareVersions, Exit, isDir, isFile, loadYaml, parseSemver, run, serviceStatus, Usage } from "./util.js";

export const CONTRACTS_DIR = ".contracts";
const IGNORED = [".contracts/", ".null-results.json", ".sysspec/"];
const SERVICE_RE = /^[a-z0-9][a-z0-9-]*$/;
const SHA_RE = /^[a-f0-9]{40}$/;

export interface Lock {
  repo: string | null;
  service: string;
  version: string;
  sha: string;
  /** A client of the spec repo whose journeys `fetch` brings with the pin. */
  client?: string | null;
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
  const m = /^([a-z0-9][a-z0-9-]*)\/v(.+)$/.exec(String(doc.version ?? ""));
  if (!m || !parseSemver(m[2])) {
    throw new Exit(`${file}: version must be a release tag, <service>/v<x.y.z>`);
  }
  const sha = String(doc.sha ?? "");
  if (!SHA_RE.test(sha)) throw new Exit(`${file}: sha must be a full 40-character commit sha`);
  const client = doc.client != null ? String(doc.client) : null;
  if (client !== null && !SERVICE_RE.test(client)) throw new Exit(`${file}: client must be a client's name`);
  return { repo: doc.repo ? String(doc.repo) : null, service: m[1], version: m[2], sha, ...(client ? { client } : {}) };
}

/** version and sha stay on adjacent lines, in that order: the Renovate
 * manager that moves the pin matches the pair. */
export function lockText(lock: Lock): string {
  return (
    "# contract pin - version is the spec repo's release tag, sha its commit\n" +
    (lock.repo ? `repo: ${lock.repo}\n` : "") +
    (lock.client ? `client: ${lock.client}\n` : "") +
    `version: ${lock.service}/v${lock.version}\n` +
    `sha: ${lock.sha}\n`
  );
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

/** `sysspec pin <service>[@version]`: the newest release, or the one named. */
export function pin(
  target: string | undefined,
  repoFlag: string | null,
  lockFile: string,
  clientFlag: string | null = null,
  mcp = false,
): number {
  if (clientFlag !== null && !SERVICE_RE.test(clientFlag)) {
    throw new Usage(`sysspec pin: '${clientFlag}' is not a client name`);
  }
  // A pin moved keeps the client it was fetching journeys for.
  let client = clientFlag;
  if (client === null && isFile(lockFile)) {
    try {
      client = readLock(lockFile).client ?? null;
    } catch {
      client = null;
    }
  }
  if (!target) throw new Usage("sysspec pin: a service is required - sysspec pin <service>[@version]");
  const [service, wanted] = target.split("@");
  if (!SERVICE_RE.test(service)) throw new Usage(`sysspec pin: '${service}' is not a service name`);
  const repo = requireRepo(repoFlag, lockFile, "sysspec pin");
  const tags = releaseTags(repo, service);
  if (tags.size === 0) {
    throw new Exit(
      `no ${service}/v<x.y.z> release tag in ${repoUrl(repo)} - a service is tagged when a change to it merges, ` +
        "and a draft service (status: draft) is not released, so it cannot be pinned",
    );
  }
  let version: string;
  if (wanted) {
    version = wanted.replace(/^v/, "");
    if (!tags.has(version)) {
      throw new Exit(
        `${service}/v${version} is not a release tag in ${repoUrl(repo)} - released: ` +
          [...tags.keys()].sort((a, b) => compareVersions(a, b) ?? 0).join(", "),
      );
    }
  } else {
    // A pre-release is pinned only by name.
    const stable = [...tags.keys()].filter((v) => parseSemver(v)!.pre.length === 0);
    const pool = stable.length ? stable : [...tags.keys()];
    version = pool.sort((a, b) => compareVersions(b, a) ?? 0)[0];
  }
  const lock: Lock = { repo, service, version, sha: tags.get(version)!, ...(client ? { client } : {}) };
  writeFileSync(lockFile, lockText(lock));
  ignore(path.dirname(lockFile));
  console.log(`pinned ${service}/v${version} at ${lock.sha} in ${lockFile}`);
  if (mcp) writeMcpJson(lockFile);
  const note = deprecationAt(repo, service, lock.sha);
  if (note !== null) warnDeprecated(service, note);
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

/** The same, read from the repo at a commit: only the manifest is
 * fetched. Best effort - a pin is still a pin where this cannot be read. */
function deprecationAt(repo: string, service: string, sha: string): string | null {
  const tmp = mkdtempSync(path.join(tmpdir(), "sysspec-pin-"));
  try {
    const git = (...args: string[]) => run(["git", "-C", tmp, ...args]).status === 0;
    const ok =
      run(["git", "init", "-q", tmp]).status === 0 &&
      git("remote", "add", "origin", repoUrl(repo)) &&
      git("sparse-checkout", "set", "--no-cone", `/specs/${service}/service.yaml`) &&
      git("fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", sha) &&
      git("-c", "advice.detachedHead=false", "checkout", "-q", "FETCH_HEAD");
    const manifest = path.join(tmp, "specs", service, "service.yaml");
    return ok && isFile(manifest) ? deprecationOf(readFileSync(manifest, "utf-8")) : null;
  } catch {
    return null;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** `sysspec pin --check`: the lock still names the commit its tag names.
 * A tag that was cut again, or a sha edited by hand, is red. */
export function checkPin(repoFlag: string | null, lockFile: string): number {
  const lock = readLock(lockFile);
  const repo = requireRepo(repoFlag, lockFile, "sysspec pin --check");
  const sha = releaseTags(repo, lock.service).get(lock.version);
  const tag = `${lock.service}/v${lock.version}`;
  const gate = "pin --check";
  if (!sha) {
    return refuse(gate, [
      { message: `${tag} is not a release tag in ${repoUrl(repo)}`, file: lockFile, service: lock.service, rule: "no-such-release" },
    ]);
  }
  if (sha !== lock.sha) {
    return refuse(
      gate,
      [{ message: `${lockFile} has sha ${lock.sha}, but ${tag} names ${sha}`, file: lockFile, service: lock.service, rule: "sha-is-not-the-tag" }],
      { advice: `Run 'sysspec pin ${lock.service}@${lock.version}' to write the commit the tag names, and never edit the sha by hand. If the tag was cut again, ask the spec repo why: a release is not moved.` },
    );
  }
  return pass(gate, `${tag} at ${sha}`);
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

/** The fetch is the pin: anything else under .contracts/ is stale. */
function fetched(lock: Lock, dir: string): void {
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

/** The pinned examples as mocks this process serves. The served engine
 * refuses what it cannot answer exactly as Microcks would (a templated
 * payload, cases a URI cannot tell apart); the stack is still there for
 * a suite that needs those. */
function pinnedBundle(service: string, specsDir: string, mocksDir: string) {
  try {
    return buildBundle(service, specsDir, mocksDir);
  } catch (err) {
    if (!(err instanceof Exit)) throw err;
    throw new Exit(`${err.message}\n(the mocks this command serves could not be built from the pin; --microcks runs the suite against the Microcks stack instead, which needs Docker)`);
  }
}

type Verdict = "pass" | "FAIL" | "not run";

/** `sysspec verify`: the definition of done for the repo that holds a
 * contracts.lock. Every check runs; one red check is a red verify. */
export async function verify(opts: VerifyOptions): Promise<number> {
  const dir = opts.dir ?? CONTRACTS_DIR;
  // What is verified against: the pinned fetch, or - where the
  // implementation lives beside its specs - the service's own directory.
  let lock: Pick<Lock, "service" | "version">;
  let specsDir: string;
  let mocksDir: string;
  if (opts.serviceDir) {
    const serviceDir = contractDir(opts.serviceDir, opts.lockFile, dir);
    const manifest = loadYaml(path.join(serviceDir, "service.yaml")) as { name?: unknown; version?: unknown } | null;
    specsDir = path.dirname(path.resolve(serviceDir));
    mocksDir = opts.mocksDir ?? path.join(path.dirname(specsDir), "mocks");
    lock = {
      service: typeof manifest?.name === "string" ? manifest.name : path.basename(path.resolve(serviceDir)),
      version: String(manifest?.version ?? "0.0.0"),
    };
  } else {
    const pinned = readLock(opts.lockFile);
    fetched(pinned, dir);
    lock = pinned;
    specsDir = path.join(dir, "specs");
    mocksDir = path.join(dir, "mocks");
  }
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
  } else {
    if (!opts.baseUrl) throw new Usage(`${usage}: --base-url is required (or --against-mocks for a consumer)`);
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
      lock.service, specsDir, mocksDir, opts.microcksUrl, opts.minionUrl,
      mocks.composeFile(opts.composeFile),
    );

  if (opts.againstMocks) {
    const env = {
      BASE_URL: sfc.rest ?? "",
      SYSSPEC_REST_URL: sfc.rest ?? "",
      SYSSPEC_EVENTS_URL: sfc.events ?? "",
      SYSSPEC_RESULTS: opts.results,
    };
    // The mocks are served by this command from the pin unless the
    // Microcks stack is asked for: the same examples on the same URL
    // shapes, with nothing to start. The null run below still needs the
    // addresses, so the server outlives the suite.
    await step(`the suite against the ${opts.serviceDir ? "service's" : "pinned"} mocks`, async () => {
      if (opts.microcks) {
        await load();
        return runSuite(opts.suite, env, opts.timeout);
      }
      const { bundle, gaps } = pinnedBundle(lock.service, specsDir, mocksDir);
      const served = await serveMocks(bundle, 0, "127.0.0.1");
      const origin = `http://127.0.0.1:${(served.address() as AddressInfo).port}`;
      const at = surface(path.join(specsDir, lock.service), { microcksUrl: origin, minionUrl: origin });
      env.BASE_URL = env.SYSSPEC_REST_URL = at.rest ?? "";
      env.SYSSPEC_EVENTS_URL = at.events ?? "";
      const source = opts.serviceDir ? mocksDir : "the pin";
      console.log(`mocks: served from ${source} at ${origin} (no Docker; --microcks for the Microcks stack)`);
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
        BASE_URL: nullUrl,
        SYSSPEC_REST_URL: nullUrl,
        SYSSPEC_EVENTS_URL: nullUrl.replace("http", "ws"),
      };
      rmSync(opts.results, { force: true });
      const rc = await againstNull(opts.nullPort, opts.timeout, opts.suite, nullEnv);
      if (rc === null) return 1;
      if (existsSync(opts.results)) return checkNull(opts.results);
      // No cucumber JSON to count scenarios in: the suite must at least
      // go red as a whole against a service that does nothing.
      return rc !== 0
        ? pass("null run", `no cucumber JSON at ${opts.results}, but the suite failed against the null service`)
        : refuse("null run", [
            { message: "the suite passed against a service that answers 200 {} - it checks nothing", rule: "suite-passed" },
          ]);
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

  console.log(`\nverify: ${lock.service}/v${lock.version}`);
  for (const [name, verdict, why] of verdicts) {
    console.log(`  ${verdict.padEnd(7)} ${name}${why ? ` - ${why}` : ""}`);
  }
  const failed = verdicts.filter(([, v]) => v === "FAIL");
  if (failed.length) {
    return refuse(
      "verify",
      failed.map(([name]) => ({ message: `failed: ${name}`, service: lock.service, rule: "check-failed" })),
      // The table above is the list; what each check found is under its own heading.
      { listed: true, summary: `${failed.length} of ${verdicts.length} checks failed against ${lock.service}/v${lock.version}` },
    );
  }
  return pass("verify", `this repository satisfies ${lock.service}/v${lock.version}`);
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
  fetched(lock, dir);
  return path.join(dir, "specs", lock.service);
}

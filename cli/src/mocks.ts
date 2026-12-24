/** Microcks mock-stack orchestration, driven entirely by the specs.
 *
 * Every service's specs and examples are loaded into Microcks; contract
 * tests and smoke tests are derived from the manifests, the specs and the
 * example files - nothing here knows any service by name.
 */

import { baselinePath, EVENT_WITHOUT_EXAMPLE, loadBaseline, type Owed } from "./baseline.js";
import { notAsTheContract } from "./examples-contract.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { copyFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { asScope, inScope, scopeLabel } from "./scope.js";
import { artifactFiles, Exit, inParallel, isFile, jobs, loadYaml, run, serviceDirs as allServiceDirs, Usage } from "./util.js";
import { Found, isJson, pass, refuse } from "./findings.js";

const MOCKS_TEST = "mocks test";
const CONTRACT_TEST = "contract test";
import { parse } from "yaml";

type Dict = Record<string, any>;

export function composeFile(arg: string | null): string {
  if (arg) return arg;
  const local = path.join("mocks", "docker-compose.yml");
  if (isFile(local)) return local;
  // Fall back to the compose file shipped with the CLI, materialized where
  // both `up` and `down` can find it again.
  const target = path.join(".sysspec", "docker-compose.yml");
  mkdirSync(path.dirname(target), { recursive: true });
  const bundled = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "templates",
    "docker-compose.yml",
  );
  copyFileSync(bundled, target);
  return target;
}

function dc(file: string, ...args: string[]): void {
  const res = run(["docker", "compose", "-f", file, ...args], { inherit: isJson() ? "stderr" : true });
  if (res.status !== 0) {
    throw new Usage(`docker compose ${args.join(" ")} failed (exit ${res.status})`);
  }
}

async function http(
  method: string,
  url: string,
  body: BodyInit | null = null,
  headers: Record<string, string> = {},
  timeoutSeconds = 10,
): Promise<[number, string]> {
  let resp: Response;
  try {
    resp = await fetch(url, {
      method,
      body,
      headers,
      signal: AbortSignal.timeout(timeoutSeconds * 1000),
    });
  } catch (err) {
    // fetch reports a refused connection as a bare "fetch failed"; name
    // the endpoint and the likely fix instead.
    const cause = (err as { cause?: { code?: string } }).cause?.code ?? (err as Error).name;
    throw new Usage(
      `cannot reach ${new URL(url).origin} (${cause}) - is the Microcks stack running? ` +
        "Start it with 'task mocks:up' (or 'sysspec mocks up'), or pass the right URL flag.",
    );
  }
  return [resp.status, await resp.text()];
}

async function upload(microcksUrl: string, file: string, main: boolean): Promise<void> {
  const form = new FormData();
  form.append(
    "file",
    new Blob([readFileSync(file)], { type: "application/x-yaml" }),
    path.basename(file),
  );
  const [status, out] = await http(
    "POST",
    `${microcksUrl}/api/artifact/upload?mainArtifact=${main ? "true" : "false"}`,
    form,
    {},
    30,
  );
  if (status >= 300) {
    throw new Exit(`upload failed (${status}) for ${file}: ${out.slice(0, 200)}`);
  }
  console.log(`loaded ${file}`);
}

export function serviceDirs(specsDir: string, only: string | readonly string[] | null): string[] {
  const scope = asScope(only);
  const dirs = allServiceDirs(specsDir).filter((d) => inScope(scope, path.basename(d)));
  // A scope of clients or external systems alone has no service in it,
  // and that is not a mistake.
  const clients = (scope ?? []).some((name) => ["client.yaml", "external.yaml"].some((f) => isFile(path.join(specsDir, name, f))));
  if (dirs.length === 0 && !clients) {
    throw new Exit(`no services matching '${scopeLabel(scope)}' under ${specsDir}/`);
  }
  return dirs;
}

export function specDocs(serviceDir: string, kind: string): [string, Dict][] {
  return artifactFiles(serviceDir, kind).map((f) => [f, (loadYaml(f) ?? {}) as Dict]);
}

export function info(doc: Dict): [string, string] {
  const i: Dict = doc.info ?? {};
  if (!i.title || !i.version) {
    throw new Exit("spec is missing info.title or info.version - Microcks needs both");
  }
  return [String(i.title), String(i.version)];
}

export function sendOperations(doc: Dict): string[] {
  return Object.entries<Dict>(doc.operations ?? {})
    .filter(([, op]) => op?.action === "send")
    .map(([name]) => name);
}

/** Pulling crosses a public registry that answers 5xx often enough to
 * redden a run with nothing wrong in it, so the pull is retried on its own.
 * Starting the stack is not retried: a failure there is the stack's. */
export async function pull(compose: string, attempts = 3): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const res = run(["docker", "compose", "-f", compose, "pull"], { inherit: isJson() ? "stderr" : true });
    if (res.status === 0) return;
    if (attempt === attempts) {
      throw new Usage(`docker compose pull failed (exit ${res.status}) after ${attempts} attempts`);
    }
    const backoff = 5 * 2 ** (attempt - 1);
    console.log(
      `docker compose pull failed (exit ${res.status}) - retrying in ${backoff}s ` +
        `(attempt ${attempt + 1} of ${attempts})`,
    );
    await sleep(backoff * 1000);
  }
}

export async function up(compose: string): Promise<number> {
  await pull(compose);
  dc(compose, "up", "-d", "--wait");
  return 0;
}

export function down(compose: string): number {
  dc(compose, "down");
  return 0;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function load(
  only: string | null,
  specsDir: string,
  mocksDir: string,
  microcksUrl: string,
  minionUrl: string,
  compose: string,
): Promise<number> {
  await up(compose);
  for (const d of serviceDirs(specsDir, only)) {
    for (const kind of ["asyncapi", "openapi"]) {
      for (const [spec] of specDocs(d, kind)) {
        await upload(microcksUrl, spec, true);
      }
    }
    let exampleFiles: string[] = [];
    try {
      exampleFiles = readdirSync(mocksDir)
        .filter((f) => f.startsWith(`${path.basename(d)}.`) && f.endsWith(".examples.yaml"))
        .sort()
        .map((f) => path.join(mocksDir, f));
    } catch {
      exampleFiles = [];
    }
    for (const examples of exampleFiles) {
      await upload(microcksUrl, examples, false);
    }
  }
  dc(compose, "restart", "async-minion");
  for (let i = 0; i < 30; i++) {
    try {
      // A liveness gate, not a health assertion: any HTTP response proves
      // the minion's server is back up after the restart (the uber image
      // answers /health with a non-200), so only network errors and
      // timeouts keep the loop waiting.
      const [status] = await http("GET", `${minionUrl}/health`, null, {}, 3);
      console.log(`async-minion http up (after ${i + 1} checks, /health -> ${status})`);
      return 0;
    } catch {
      await sleep(2000);
    }
  }
  throw new Usage("async-minion not responding after 60s (no HTTP response from /health)");
}

const kept = new AsyncLocalStorage<string[]>();

/** Run the units several at once. What each prints is held and shown
 * together when it ends, so two units' lines never interleave; a unit
 * that fails does not stop the others, and every failure is reported. */
export async function together(units: (() => Promise<void>)[], limit = Math.min(jobs(), 4)): Promise<void> {
  const failures = await gathered(units, limit);
  if (failures.length === 1) throw new Exit(failures[0]);
  if (failures.length) throw new Exit(`${failures.length} failed:\n  ${failures.join("\n  ")}`);
}

/** The same, giving back what failed: one line for each unit that did. */
export async function gathered(units: (() => Promise<void>)[], limit = Math.min(jobs(), 4)): Promise<string[]> {
  const log = console.log;
  console.log = (...parts: unknown[]): void => {
    const lines = kept.getStore();
    if (lines) lines.push(parts.map(String).join(" "));
    else log(...parts);
  };
  const failures: string[] = [];
  try {
    await inParallel(units, limit, (unit) =>
      kept.run([], async () => {
        try {
          await unit();
        } catch (err) {
          if (!(err instanceof Exit)) throw err;
          failures.push(err.message);
        } finally {
          const lines = kept.getStore()!;
          if (lines.length) log(lines.join("\n"));
        }
      }),
    );
  } finally {
    console.log = log;
  }
  return failures;
}

/** The file each failure is about, by what the failure says. */
const about = new Map<string, string>();

/** A unit's failure, said with the service it is about in front, and
 * kept with the file to change: the examples, or the contract. */
async function forService(service: string, file: string, unit: () => Promise<void>): Promise<void> {
  try {
    await unit();
  } catch (err) {
    if (!(err instanceof Exit)) throw err;
    const message = `${service}: ${err.message}`;
    about.set(message, file);
    throw new Exit(message, err.code);
  }
}

function findings(failures: string[], rule: (message: string) => string): Found[] {
  return failures.map((message) => ({
    message,
    rule: rule(message),
    service: message.slice(0, message.indexOf(":")),
    file: about.get(message) ?? null,
  }));
}

/** What kind of failure a mock check's line is, from how it is said. */
function mockRule(message: string): string {
  if (message.includes("is no longer owed")) return "baseline-paid";
  if (message.includes("no event mock on") || message.includes("no message within")) return "event-without-example";
  if (message.includes("does not validate") || message.includes("the contract")) return "example-not-as-the-contract";
  return "mock-not-as-the-example";
}

/** The examples of a contract's events: the file under mocks/ that says
 * it is for this title and version. Where none does, the contract. */
function eventExamples(mocksDir: string, service: string, contract: string, doc: Dict): string {
  const [title, version] = info(doc);
  let files: string[] = [];
  try {
    files = readdirSync(mocksDir).filter((f) => f.startsWith(`${service}.`) && f.endsWith(".examples.yaml")).sort();
  } catch {
    return contract;
  }
  for (const f of files) {
    try {
      const meta = ((loadYaml(path.join(mocksDir, f)) ?? {}) as Dict).metadata ?? {};
      if (String(meta.name) === title && String(meta.version) === version) return path.join(mocksDir, f);
    } catch {
      // Not YAML: the lint of the mocks says so.
    }
  }
  return contract;
}

async function runTest(
  service: string,
  microcksUrl: string,
  serviceId: string,
  runner: string,
  endpoint: string,
  timeoutMs: number,
  operation: string | null,
): Promise<void> {
  const label = `[${runner}${operation ? ` / ${operation}` : ""}]`;
  console.log(`contract test: ${service}: ${serviceId} ${label} -> ${endpoint}`);
  const payload: Dict = {
    serviceId,
    testEndpoint: endpoint,
    runnerType: runner,
    timeout: timeoutMs,
  };
  if (operation) payload.filteredOperations = [operation];
  const [status, out] = await http(
    "POST",
    `${microcksUrl}/api/tests`,
    JSON.stringify(payload),
    { "Content-Type": "application/json" },
  );
  const testId = status < 300 ? (JSON.parse(out || "{}").id ?? null) : null;
  if (!testId) {
    throw new Exit(
      `could not start the test - is '${serviceId}' loaded? (sysspec mocks load)`,
    );
  }
  const deadline = Date.now() + timeoutMs + 60_000;
  let result: Dict;
  for (;;) {
    const [st, body] = await http("GET", `${microcksUrl}/api/tests/${testId}`);
    if (st >= 300) throw new Exit(`could not read test ${testId}`);
    result = JSON.parse(body);
    if (!result.inProgress) break;
    if (Date.now() > deadline) throw new Exit(`test ${testId} never finished`);
    await sleep(2000);
  }

  let exchanges = 0;
  for (const testCase of result.testCaseResults ?? []) {
    console.log(`  ${testCase.success ? "PASS" : "FAIL"}  ${testCase.operationName}`);
    for (const step of testCase.testStepResults ?? []) {
      exchanges += 1;
      const detail = step.message ? ` - ${step.message}` : "";
      console.log(
        `        ${step.success ? "ok  " : "FAIL"} ${step.requestName || "-"}${detail}`,
      );
    }
  }
  if (!result.success) {
    throw new Exit(
      `${serviceId} does not conform to its spec - full detail at ${microcksUrl} > Tests`,
    );
  }
  if (exchanges === 0) {
    throw new Exit(
      `${serviceId}: the runner validated nothing - a green test over ` +
        "zero exchanges is a failure",
    );
  }
  console.log(`contract ok: ${service}: ${serviceId} - ${exchanges} exchanges validated`);
}

export async function contract(
  only: string | null,
  specsDir: string,
  microcksUrl: string,
  restEndpoint: string | null,
  asyncEndpoint: string | null,
): Promise<number> {
  // One test a contract, or an operation of one: Microcks runs several at once.
  const tests: (() => Promise<void>)[] = [];
  for (const d of serviceDirs(specsDir, only)) {
    const service = path.basename(d);
    for (const [file, doc] of specDocs(d, "openapi")) {
      const [title, version] = info(doc);
      const encoded = title.replaceAll(" ", "+");
      tests.push(() =>
        forService(service, file, () =>
          runTest(
            service,
            microcksUrl,
            `${title}:${version}`,
            "OPEN_API_SCHEMA",
            restEndpoint || `http://microcks:8080/rest/${encoded}/${version}`,
            20000,
            null,
          ),
        ),
      );
    }
    for (const [file, doc] of specDocs(d, "asyncapi")) {
      const [title, version] = info(doc);
      const encoded = title.replaceAll(" ", "+");
      for (const op of sendOperations(doc)) {
        // A real WebSocket endpoint gets the operation appended,
        // mirroring the minion's own per-operation mock URLs: each
        // send operation is validated on its own path (a mixed
        // stream would fail one operation's schema), and the URL
        // always carries the path the Microcks WS consumer requires.
        // Broker endpoints (kafka://, mqtt://, amqp://) are used
        // verbatim - there the topic lives in the endpoint and a
        // shared topic is a legitimate topology.
        let endpoint: string;
        if (asyncEndpoint && /^wss?:\/\//.test(asyncEndpoint)) {
          endpoint = `${asyncEndpoint.replace(/\/+$/, "")}/${op}`;
        } else if (asyncEndpoint) {
          endpoint = asyncEndpoint;
        } else {
          endpoint = `ws://async-minion:8081/api/ws/${encoded}/${version}/${op}`;
        }
        tests.push(() =>
          forService(service, file, () => runTest(service, microcksUrl, `${title}:${version}`, "ASYNC_API_SCHEMA", endpoint, 15000, `SEND ${op}`)),
        );
      }
    }
  }
  const failures = await gathered(tests);
  if (failures.length) {
    return refuse(CONTRACT_TEST, findings(failures, () => "does-not-conform"), { specsDir });
  }
  return pass(CONTRACT_TEST, `${tests.length} contract test(s): every exchange conforms to its contract`);
}

/** Structural match: every expected value must appear in the response.
 * Mock templating (values containing '{{') is not asserted. */
export function bodyMatches(expected: any, actual: any): boolean {
  if (typeof expected === "string" && expected.includes("{{")) return true;
  if (expected !== null && typeof expected === "object" && !Array.isArray(expected)) {
    return (
      actual !== null &&
      typeof actual === "object" &&
      !Array.isArray(actual) &&
      Object.entries(expected).every(([k, v]) => k in actual && bodyMatches(v, actual[k]))
    );
  }
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      expected.length === actual.length &&
      expected.every((e, i) => bodyMatches(e, actual[i]))
    );
  }
  return expected === actual;
}

async function restSmoke(
  service: string,
  docTitle: string,
  version: string,
  examples: Dict,
  microcksUrl: string,
): Promise<void> {
  const base = `${microcksUrl}/rest/${docTitle.replaceAll(" ", "+")}/${version}`;
  for (const [op, cases] of Object.entries<Dict>(examples.operations ?? {})) {
    const spaceAt = op.indexOf(" ");
    const method = spaceAt === -1 ? op : op.slice(0, spaceAt);
    const opPath = spaceAt === -1 ? "" : op.slice(spaceAt + 1);
    for (const [caseName, caseBody] of Object.entries<Dict>(cases ?? {})) {
      const request: Dict = caseBody.request ?? {};
      const params: Dict = { ...(request.parameters ?? {}) };
      let urlPath = opPath;
      for (const key of Object.keys(params)) {
        if (urlPath.includes(`{${key}}`)) {
          urlPath = urlPath.replaceAll(`{${key}}`, String(params[key]));
          delete params[key];
        }
      }
      let url = base + urlPath;
      const remaining = Object.entries(params);
      if (remaining.length) {
        url += "?" + remaining.map(([k, v]) => `${k}=${v}`).join("&");
      }
      const body = request.body;
      const [status, out] = await http(method, url, body ?? null, request.headers ?? {});
      const expected: Dict = caseBody.response ?? {};
      const want = parseInt(String(expected.status ?? 200), 10);
      if (status !== want) {
        throw new Exit(`${op} [${caseName}]: expected ${want}, got ${status}`);
      }
      const expectedBody = expected.body;
      if (expectedBody && String(expected.mediaType ?? "").includes("json")) {
        if (!bodyMatches(JSON.parse(expectedBody), JSON.parse(out))) {
          throw new Exit(`${op} [${caseName}]: response does not match the example`);
        }
      }
      console.log(`rest mock ok: ${service}: ${op} [${caseName}] -> ${status}`);
    }
  }
}

/** The payload schema of the (single) message on an operation's channel. */
function payloadSchema(doc: Dict, opName: string): Dict | null {
  const op: Dict = (doc.operations ?? {})[opName] ?? {};
  const channelKey = String(op?.channel?.$ref ?? "").split("/").pop() ?? "";
  const channel: Dict = (doc.channels ?? {})[channelKey] ?? {};
  for (const name of Object.keys(channel.messages ?? {})) {
    const message: Dict = (doc.components?.messages ?? {})[name] ?? {};
    if ("payload" in message) return message.payload;
  }
  return null;
}

async function wsReceiveOne(url: string, timeoutMs: number): Promise<string> {
  const { default: WebSocket } = await import("ws");
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Exit(`no message within ${timeoutMs / 1000}s on ${url}`));
    }, timeoutMs);
    ws.on("message", (data) => {
      clearTimeout(timer);
      ws.close();
      resolve(data.toString());
    });
    ws.on("error", (err) => {
      clearTimeout(timer);
      // A channel the mocks do not serve is a finding, not a crash: no
      // example of that event has been written.
      reject(
        new Exit(
          `no event mock on ${url} (${err.message}) - ` +
            "an event has an example under 'SEND <operation>' in mocks/<service>.events.examples.yaml",
        ),
      );
    });
  });
}

/** Lenient schema validation: draft chosen by $schema (2020-12
 * fallback), unknown keywords tolerated, formats not enforced. */
async function validateSchema(instance: unknown, schema: Dict): Promise<void> {
  const declared = String(schema.$schema ?? "");
  const draft7 =
    declared.includes("draft-07") || declared.includes("draft-06") || declared.includes("draft-04");
  // ajv ships CJS; unwrap whichever default shape the loader hands back.
  const mod: any = draft7 ? await import("ajv") : await import("ajv/dist/2020.js");
  const Ajv = mod.Ajv ?? mod.default?.default ?? mod.default;
  const ajv = new Ajv({ strict: false, validateFormats: false });
  const validate = ajv.compile(schema);
  if (!validate(instance)) {
    throw new Exit(
      `event payload does not validate: ${ajv.errorsText(validate.errors)}`,
    );
  }
}

async function eventSmoke(service: string, doc: Dict, minionUrl: string, owed: Set<string> = new Set()): Promise<void> {
  const [title, version] = info(doc);
  const wsBase = minionUrl.replace("http://", "ws://").replace("https://", "wss://");
  for (const op of sendOperations(doc)) {
    if (owed.has(op)) {
      console.log(`event mock owed: ${service}: ${title}/${op} - no example yet, recorded in the baseline when the contract came in`);
      continue;
    }
    const url = `${wsBase}/api/ws/${title.replaceAll(" ", "+")}/${version}/${op}`;
    const message = JSON.parse(await wsReceiveOne(url, 20_000));
    const schema = payloadSchema(doc, op);
    if (schema !== null) await validateSchema(message, schema);
    console.log(`event mock ok: ${service}: ${title}/${op} - envelope validates against the spec`);
  }
}

/** The baseline's events without an example that have one now, or that
 * the contract no longer sends: paid, and to be taken out. */
export function paidEvents(specsDir: string, mocksDir: string): Owed[] {
  const out: Owed[] = [];
  for (const o of loadBaseline(specsDir).owed.filter((e) => e.kind === EVENT_WITHOUT_EXAMPLE)) {
    const file = path.join(specsDir, o.service, o.file);
    let doc: Dict;
    try {
      doc = (loadYaml(file) ?? {}) as Dict;
    } catch {
      // The contract is gone: so is what it owed.
      out.push(o);
      continue;
    }
    const examples = eventExamples(mocksDir, o.service, file, doc);
    const exampled = examples === file ? {} : (((loadYaml(examples) ?? {}) as Dict).operations ?? {});
    if (`SEND ${o.subject}` in exampled || !sendOperations(doc).includes(o.subject)) out.push(o);
  }
  return out;
}

export async function test(
  only: string | null,
  specsDir: string,
  mocksDir: string,
  microcksUrl: string,
  minionUrl: string,
  /** The gate this is run as: the Microcks stack's, or the served bundle's. */
  gate = MOCKS_TEST,
): Promise<number> {
  const smokes: (() => Promise<void>)[] = [];
  const held: (() => Promise<void>)[] = [];
  const baseline = loadBaseline(specsDir);
  const paid = paidEvents(specsDir, mocksDir);
  for (const d of serviceDirs(specsDir, only)) {
    const service = path.basename(d);
    for (const [, doc] of specDocs(d, "openapi")) {
      const examplesPath = path.join(mocksDir, `${path.basename(d)}.rest.examples.yaml`);
      if (!isFile(examplesPath)) {
        console.log(`no REST examples for ${path.basename(d)} (${examplesPath}) - skipping`);
        continue;
      }
      const [title, version] = info(doc);
      const examples = (loadYaml(examplesPath) ?? {}) as Dict;
      // The examples against the contract, then the mock against the
      // examples: a mock serves a wrong example as faithfully as a right one.
      for (const problem of await notAsTheContract(doc, examples)) {
        held.push(() => forService(service, examplesPath, async () => { throw new Exit(problem); }));
      }
      smokes.push(() => forService(service, examplesPath, () => restSmoke(service, title, version, examples, microcksUrl)));
    }
    for (const [file, doc] of specDocs(d, "asyncapi")) {
      const examples = eventExamples(mocksDir, service, file, doc);
      // An event of a contract that was brought in may have no example
      // yet: recorded, and not a failure; a recorded one that has an
      // example now is.
      const rel = path.relative(d, file).split(path.sep).join("/");
      const owed = new Set(
        baseline.owed.filter((o) => o.kind === EVENT_WITHOUT_EXAMPLE && o.service === service && o.file === rel).map((o) => o.subject),
      );
      for (const o of paid.filter((p) => p.service === service && p.file === rel)) {
        const said = `${rel}: ${EVENT_WITHOUT_EXAMPLE} ${o.subject} is no longer owed - take the entry out (sysspec baseline prune does)`;
        held.push(() => forService(service, baselinePath(specsDir), async () => { throw new Exit(said); }));
        owed.delete(o.subject);
      }
      smokes.push(() => forService(service, examples, () => eventSmoke(service, doc, minionUrl, owed)));
    }
  }
  if (smokes.length === 0) throw new Exit(`${gate} validated nothing - no specs found`);
  const failures = await gathered([...held, ...smokes]);
  if (failures.length) {
    return refuse(gate, findings(failures, mockRule), { specsDir });
  }
  return pass(gate, `${smokes.length} contract(s): every example is as its contract says, and every mock answers as its examples say`);
}

export async function watch(channel: string, minionUrl: string): Promise<number> {
  const { default: WebSocket } = await import("ws");
  const wsBase = minionUrl.replace("http://", "ws://").replace("https://", "wss://");
  const ws = new WebSocket(`${wsBase}/api/ws/${channel}`);
  await new Promise<void>((resolve, reject) => {
    ws.on("open", () => resolve());
    ws.on("error", reject);
  });
  console.log(`watching ${channel} (Ctrl-C to stop)`);
  ws.on("message", (data) => console.log(data.toString()));
  await new Promise<void>((resolve) => {
    process.on("SIGINT", () => {
      ws.close();
      resolve();
    });
    ws.on("close", () => resolve());
  });
  return 0;
}

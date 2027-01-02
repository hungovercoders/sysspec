/** The recording proxy and the run record.
 *
 * `check:intent` proves a name appears in a feature file; it cannot prove
 * a scenario ever reached the thing. This module proves it from what a
 * run observed. The proxy sits between a suite and the implementation -
 * the suite points its base URL at the proxy, in any language - holds
 * every exchange to the contract as it passes, and writes a run record:
 * each operation and the responses it returned, each event published,
 * each message delivered. The evidence gate then reads the record:
 * every documented response was returned to a scenario, every event the
 * contract says is published was seen, every message it says is
 * received was delivered.
 *
 * Events are observed where the proxy can listen: a WebSocket endpoint
 * per send operation (`--events-url`, the same shape the contract test
 * uses). On a transport it does not carry, whatever does observe the
 * event reports it to `POST /__sysspec/published`; a suite that delivers
 * a message reports it to `POST /__sysspec/delivered`. Both are held to
 * the message's schema before they count.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, IncomingMessage, request as httpRequest, Server, ServerResponse } from "node:http";
import { request as httpsRequest } from "node:https";
import path from "node:path";
import { parse } from "yaml";
import { pass, refuse } from "./findings.js";
import { artifactFiles, Exit, loadYaml, Usage } from "./util.js";

type Dict = Record<string, any>;

export const RECORD_VERSION = 1;
export const DEFAULT_RECORD = path.join(".sysspec", "run-record.json");
const HTTP_METHODS = ["get", "put", "post", "delete", "patch", "head", "options"];
const CONTROL = "/__sysspec/";

export interface HttpOperation {
  id: string;
  file: string;
  method: string;
  route: string;
  match: RegExp;
  templated: number;
  takesInput: boolean;
  /** Documented status (`201`, `4XX`, `default`) -> JSON schema of its body, or null. */
  responses: Map<string, Dict | null>;
}

export interface EventOperation {
  id: string;
  file: string;
  action: "send" | "receive";
  address: string | null;
  /** The payload schemas of the messages it carries. */
  payloads: Dict[];
  /** Who reads what a send operation publishes, and the shapes each
   * reads: set when services are verified together (together.ts). */
  readers?: { service: string; operation: string; payloads: Dict[] }[];
}

export interface Contract {
  service: string;
  http: HttpOperation[];
  events: EventOperation[];
}

export interface Violation {
  operation: string;
  where: string;
  problem: string;
}

export interface RunRecord {
  version: number;
  service: string;
  /** operation id -> status -> how many times it was returned. */
  responses: Record<string, Record<string, number>>;
  /** send operation id -> events seen. */
  published: Record<string, number>;
  /** receive operation id -> messages delivered. */
  delivered: Record<string, number>;
  violations: Violation[];
  /** Requests no operation of the contract matches. */
  unmatched: Record<string, number>;
}

export const emptyRecord = (service: string): RunRecord => ({
  version: RECORD_VERSION,
  service,
  responses: {},
  published: {},
  delivered: {},
  violations: [],
  unmatched: {},
});

// --------------------------------------------------------------------------
// The contract, as the proxy needs it
// --------------------------------------------------------------------------

/** A schema with its local $refs inlined and OpenAPI 3.0's `nullable`
 * spelled as JSON Schema spells it. A cycle is cut where it closes. */
export function inline(doc: Dict, node: unknown, seen: string[] = []): unknown {
  if (Array.isArray(node)) return node.map((n) => inline(doc, n, seen));
  if (typeof node !== "object" || node === null) return node;
  const obj = node as Dict;
  if (typeof obj.$ref === "string" && obj.$ref.startsWith("#/")) {
    if (seen.includes(obj.$ref)) return {};
    const target = obj.$ref
      .slice(2)
      .split("/")
      .map((s: string) => s.replace(/~1/g, "/").replace(/~0/g, "~"))
      .reduce((n: any, key: string) => n?.[key], doc);
    return inline(doc, target ?? {}, [...seen, obj.$ref]);
  }
  const out: Dict = {};
  for (const [k, v] of Object.entries(obj)) out[k] = inline(doc, v, seen);
  if (out.nullable === true && typeof out.type === "string") out.type = [out.type, "null"];
  delete out.nullable;
  return out;
}

const jsonSchemaOf = (content: Dict | undefined): Dict | null | undefined => {
  if (!content) return undefined;
  const key = Object.keys(content).find((k) => /json/i.test(k));
  return key ? (content[key]?.schema ?? null) : undefined;
};

export function readContract(serviceDir: string): Contract {
  const service = path.basename(serviceDir);
  const http: HttpOperation[] = [];
  const events: EventOperation[] = [];
  for (const file of artifactFiles(serviceDir, "openapi")) {
    const doc = (loadYaml(file) ?? {}) as Dict;
    for (const [route, rawItem] of Object.entries<Dict>(doc.paths ?? {})) {
      const item = inline(doc, rawItem) as Dict;
      for (const method of HTTP_METHODS.filter((m) => item?.[m])) {
        const op = item[method] as Dict;
        if (typeof op.operationId !== "string") continue;
        const responses = new Map<string, Dict | null>();
        for (const [status, res] of Object.entries<Dict>(op.responses ?? {})) {
          responses.set(String(status).toUpperCase() === "DEFAULT" ? "default" : String(status).toUpperCase(),
            (jsonSchemaOf(res?.content) as Dict | null | undefined) ?? null);
        }
        const params = [...(item.parameters ?? []), ...(op.parameters ?? [])];
        http.push({
          id: op.operationId,
          file: path.basename(file),
          method: method.toUpperCase(),
          route,
          match: new RegExp(
            "^" +
              route
                .split("/")
                .map((seg) => (/^\{.+\}$/.test(seg) ? "[^/]+" : seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
                .join("/") +
              "/?$",
          ),
          templated: (route.match(/\{/g) ?? []).length,
          takesInput: params.length > 0 || op.requestBody !== undefined,
          responses,
        });
      }
    }
  }
  for (const file of artifactFiles(serviceDir, "asyncapi")) {
    const doc = (loadYaml(file) ?? {}) as Dict;
    for (const [id, op] of Object.entries<Dict>(doc.operations ?? {})) {
      if (op?.action !== "send" && op?.action !== "receive") continue;
      const channelKey = String(op.channel?.$ref ?? "").split("/").pop() ?? "";
      const payloads: Dict[] = [];
      for (const ref of Array.isArray(op.messages) ? op.messages : []) {
        const message = inline(doc, ref) as Dict;
        if (message?.payload) payloads.push(message.payload);
      }
      events.push({
        id,
        file: path.basename(file),
        action: op.action,
        address: doc.channels?.[channelKey]?.address ?? null,
        payloads,
      });
    }
  }
  // A literal path wins over a templated one that would also match it.
  http.sort((a, b) => a.templated - b.templated);
  return { service, http, events };
}

export function matchOperation(contract: Contract, method: string, pathname: string): HttpOperation | null {
  return contract.http.find((op) => op.method === method.toUpperCase() && op.match.test(pathname)) ?? null;
}

/** The documented response a status falls under: itself, its class
 * (`4XX`), or `default`. */
export function documented(op: HttpOperation, status: number): string | null {
  for (const key of [String(status), `${String(status)[0]}XX`, "default"]) {
    if (op.responses.has(key)) return key;
  }
  return null;
}

// --------------------------------------------------------------------------
// Validation
// --------------------------------------------------------------------------

type Validate = (schema: Dict, instance: unknown) => string | null;

export async function validator(): Promise<Validate> {
  const mod: any = await import("ajv/dist/2020.js");
  const Ajv = mod.Ajv2020 ?? mod.default?.default ?? mod.default;
  const ajv = new Ajv({ strict: false, validateFormats: false, allErrors: false });
  const compiled = new WeakMap<Dict, any>();
  return (schema, instance) => {
    let fn = compiled.get(schema);
    if (!fn) {
      const { $schema: _dialect, ...rest } = schema;
      fn = ajv.compile(rest);
      compiled.set(schema, fn);
    }
    return fn(instance) ? null : ajv.errorsText(fn.errors);
  };
}

const bump = (bag: Record<string, number>, key: string) => {
  bag[key] = (bag[key] ?? 0) + 1;
};

/** Hold one HTTP exchange to the contract and add it to the record. */
export function recordExchange(
  contract: Contract,
  record: RunRecord,
  validate: Validate,
  exchange: { method: string; pathname: string; status: number; contentType: string; body: string },
): void {
  const op = matchOperation(contract, exchange.method, exchange.pathname);
  if (!op) {
    bump(record.unmatched, `${exchange.method.toUpperCase()} ${exchange.pathname}`);
    return;
  }
  bump((record.responses[op.id] ??= {}), String(exchange.status));
  const where = `${exchange.method.toUpperCase()} ${exchange.pathname} -> ${exchange.status}`;
  const say = (problem: string) => {
    // One line per distinct problem: a loop that repeats it adds nothing.
    if (!record.violations.some((v) => v.operation === op.id && v.problem === problem)) {
      record.violations.push({ operation: op.id, where, problem });
    }
  };
  const key = documented(op, exchange.status);
  if (key === null) {
    say(`status ${exchange.status} is not a response ${op.file} documents (${[...op.responses.keys()].join(", ")})`);
    return;
  }
  const schema = op.responses.get(key);
  if (!schema) return;
  if (!/json/i.test(exchange.contentType)) {
    say(`${exchange.status} is documented with a JSON body, but the response is ${exchange.contentType || "without a content type"}`);
    return;
  }
  let body: unknown;
  try {
    body = JSON.parse(exchange.body);
  } catch {
    say(`${exchange.status} body is not JSON`);
    return;
  }
  const wrong = validate(schema, body);
  if (wrong) say(`${exchange.status} body does not match its schema: ${wrong}`);
}

/** Hold one observed event or delivered message to its operation. */
export function recordMessage(
  contract: Contract,
  record: RunRecord,
  validate: Validate,
  action: "send" | "receive",
  operation: string,
  payload: unknown,
): string | null {
  const op = contract.events.find((e) => e.id === operation && e.action === action);
  if (!op) {
    const known = contract.events.filter((e) => e.action === action).map((e) => e.id);
    return `${operation} is not a ${action} operation of ${contract.service} (${known.join(", ") || "it has none"})`;
  }
  bump(action === "send" ? record.published : record.delivered, op.id);
  const hold = (payloads: Dict[], say: (wrong: string) => string) => {
    if (!payloads.length) return;
    const wrongs = payloads.map((schema) => validate(schema, payload));
    if (wrongs.some((w) => w === null)) return;
    const problem = say(wrongs[0]!);
    if (!record.violations.some((v) => v.operation === op.id && v.problem === problem)) {
      record.violations.push({ operation: op.id, where: op.address ?? op.id, problem });
    }
  };
  hold(op.payloads, (wrong) => `payload does not match its message schema: ${wrong}`);
  for (const reader of op.readers ?? []) {
    hold(reader.payloads, (wrong) => `payload is not one ${reader.service} can read (${reader.operation}): ${wrong}`);
  }
  return null;
}

// --------------------------------------------------------------------------
// The proxy
// --------------------------------------------------------------------------

export interface ProxyOptions {
  target: string;
  port: number;
  contract: Contract;
  recordFile: string;
  /** ws(s)://host/base - one socket per send operation at <base>/<operation>. */
  eventsUrl?: string | null;
}

export interface Proxy {
  url: string;
  record: RunRecord;
  close(): Promise<void>;
}

const readBody = (req: IncomingMessage): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });

export async function startProxy(opts: ProxyOptions): Promise<Proxy> {
  const target = new URL(opts.target);
  const prefix = target.pathname.replace(/\/+$/, "");
  const validate = await validator();
  const record = emptyRecord(opts.contract.service);
  const save = () => {
    mkdirSync(path.dirname(opts.recordFile) || ".", { recursive: true });
    writeFileSync(opts.recordFile, JSON.stringify(record, null, 2) + "\n");
  };
  save();

  const control = async (req: IncomingMessage, res: ServerResponse, pathname: string) => {
    const reply = (status: number, body: unknown) => {
      const text = JSON.stringify(body);
      res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) });
      res.end(text);
    };
    const what = pathname.slice(CONTROL.length);
    if (req.method === "GET" && what === "record") return reply(200, record);
    if (req.method === "POST" && (what === "published" || what === "delivered")) {
      let body: Dict;
      try {
        body = JSON.parse((await readBody(req)).toString("utf-8"));
      } catch {
        return reply(400, { error: "the body is JSON: { operation, payload }" });
      }
      const error = recordMessage(
        opts.contract, record, validate,
        what === "published" ? "send" : "receive",
        String(body?.operation ?? ""), body?.payload,
      );
      if (error) return reply(404, { error });
      save();
      return reply(204, null);
    }
    return reply(404, { error: `no such control endpoint: ${req.method} ${pathname}` });
  };

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://proxy");
    if (url.pathname.startsWith(CONTROL)) {
      return control(req, res, url.pathname).catch(() => res.destroy());
    }
    let body: Buffer;
    try {
      body = await readBody(req);
    } catch {
      return res.destroy();
    }
    const headers = { ...req.headers, host: target.host };
    delete headers["accept-encoding"]; // the body is read, so it is asked for as it is
    const forward = (target.protocol === "https:" ? httpsRequest : httpRequest)(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || (target.protocol === "https:" ? 443 : 80),
        method: req.method,
        path: `${prefix}${url.pathname}${url.search}`,
        headers,
      },
      (upstream) => {
        const chunks: Buffer[] = [];
        upstream.on("data", (c) => chunks.push(c));
        upstream.on("end", () => {
          const answer = Buffer.concat(chunks);
          recordExchange(opts.contract, record, validate, {
            method: req.method ?? "GET",
            pathname: url.pathname,
            status: upstream.statusCode ?? 0,
            contentType: String(upstream.headers["content-type"] ?? ""),
            body: answer.toString("utf-8"),
          });
          save();
          const out = { ...upstream.headers };
          delete out["transfer-encoding"];
          out["content-length"] = String(answer.length);
          res.writeHead(upstream.statusCode ?? 502, out);
          res.end(answer);
        });
      },
    );
    forward.on("error", (err) => {
      const text = JSON.stringify({ error: `sysspec proxy: ${opts.target} is not answering (${err.message})` });
      res.writeHead(502, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) });
      res.end(text);
    });
    forward.end(body);
  });

  await new Promise<void>((resolve, reject) => {
    server.on("error", (exc: Error) =>
      reject(new Usage(`sysspec proxy: cannot bind 127.0.0.1:${opts.port} (${exc.message}) - pass --proxy-port`)),
    );
    server.listen(opts.port, "127.0.0.1", () => resolve());
  });

  // Listen for every event the contract says is published.
  const sockets: { close(): void; terminate(): void }[] = [];
  const settled: Promise<void>[] = [];
  if (opts.eventsUrl) {
    const { default: WebSocket } = await import("ws");
    for (const op of opts.contract.events.filter((e) => e.action === "send")) {
      const ws = new WebSocket(`${opts.eventsUrl.replace(/\/+$/, "")}/${op.id}`);
      ws.on("message", (data) => {
        let payload: unknown;
        try {
          payload = JSON.parse(data.toString());
        } catch {
          payload = data.toString();
        }
        recordMessage(opts.contract, record, validate, "send", op.id, payload);
        save();
      });
      ws.on("error", (err) => console.log(`sysspec proxy: cannot listen for ${op.id} (${err.message})`));
      sockets.push(ws);
      // An event the suite's first request causes is not to be missed.
      settled.push(
        new Promise((resolve) => {
          const late = setTimeout(resolve, 5000);
          for (const event of ["open", "error"]) ws.once(event, () => (clearTimeout(late), resolve()));
        }),
      );
    }
  }
  await Promise.all(settled);

  const address = server.address();
  const port = typeof address === "object" && address ? address.port : opts.port;
  return {
    url: `http://127.0.0.1:${port}`,
    record,
    close: () =>
      new Promise<void>((resolve) => {
        for (const ws of sockets) ws.terminate();
        save();
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

// --------------------------------------------------------------------------
// The evidence gate
// --------------------------------------------------------------------------

export function readRecord(file: string): RunRecord {
  let doc: any;
  try {
    doc = JSON.parse(readFileSync(file, "utf-8"));
  } catch {
    throw new Exit(`${file} is not a run record - it is written by a suite run through the proxy (sysspec verify)`);
  }
  if (doc?.version !== RECORD_VERSION) {
    throw new Exit(`${file} is run record version ${doc?.version ?? "?"}; this sysspec reads version ${RECORD_VERSION}`);
  }
  return { ...emptyRecord(String(doc.service ?? "")), ...doc };
}

/** What a run failed to show. Not asked for: 5XX and default responses,
 * which no scenario should be able to cause; a 400 on an operation that
 * takes no input; and a 429 once any operation of the same contract was
 * answered with one, because throttling is one setting, not one per route. */
export function evidenceProblems(contract: Contract, record: RunRecord): string[] {
  const problems: string[] = [];
  for (const v of record.violations) {
    problems.push(`${v.operation}: ${v.problem} (${v.where})`);
  }
  const returned = (op: HttpOperation, status: string) => (record.responses[op.id]?.[status] ?? 0) > 0;
  const unanswered: string[] = [];
  for (const op of contract.http) {
    for (const status of op.responses.keys()) {
      if (!/^[1-4]\d\d$/.test(status)) continue;
      if (status === "400" && !op.takesInput) continue;
      if (returned(op, status)) continue;
      if (status === "429" && contract.http.some((o) => o.file === op.file && returned(o, "429"))) continue;
      unanswered.push(`${op.id} ${status}`);
    }
  }
  if (unanswered.length) {
    problems.push(
      "responses the contract documents that no scenario was answered with: " + unanswered.join(", ") +
        " - add a scenario that shows when each happens, or remove it from the contract if it cannot",
    );
  }
  const unseen = contract.events.filter((e) => e.action === "send" && !record.published[e.id]).map((e) => e.id);
  if (unseen.length) {
    problems.push(
      "events the contract says are published that the run never saw: " + unseen.join(", ") +
        " - pass --events-url where they can be listened for, or report them to /__sysspec/published",
    );
  }
  const undelivered = contract.events.filter((e) => e.action === "receive" && !record.delivered[e.id]).map((e) => e.id);
  if (undelivered.length) {
    problems.push(
      "messages the contract says are received that no scenario delivered: " + undelivered.join(", ") +
        " - the suite reports each delivery to /__sysspec/delivered",
    );
  }
  return problems;
}

/** `sysspec evidence check`: the gate over a run record. */
/** What kind of finding a line of evidenceProblems is. */
function ruleOf(problem: string): string {
  if (problem.startsWith("responses the contract documents")) return "response-not-returned";
  if (problem.startsWith("events the contract says")) return "event-not-seen";
  if (problem.startsWith("messages the contract says")) return "message-not-delivered";
  return "invalid-exchange";
}

export function checkEvidence(contract: Contract, recordFile: string): number {
  const gate = "evidence check";
  const record = readRecord(recordFile);
  if (record.service && record.service !== contract.service) {
    return refuse(gate, [
      {
        message: `${recordFile} is a record of ${record.service}, not ${contract.service}`,
        file: recordFile,
        service: contract.service,
        rule: "another-service",
      },
    ]);
  }
  const strays = Object.keys(record.unmatched);
  if (strays.length) {
    console.log(`evidence: ${strays.length} request(s) matched no operation of the contract: ${strays.slice(0, 5).join(", ")}`);
  }
  const problems = evidenceProblems(contract, record);
  if (problems.length) {
    return refuse(
      gate,
      // A finding is about the run, not about a line of a file: the
      // record is where it was read from, and the service is whose it is.
      problems.map((message) => ({ message, service: contract.service, rule: ruleOf(message) })),
      { advice: `The run recorded in ${recordFile} does not show what the contract says.` },
    );
  }
  const responses = contract.http.reduce((n, op) => n + Object.keys(record.responses[op.id] ?? {}).length, 0);
  return pass(
    gate,
    `${contract.service}: ${contract.http.length} operation(s) returned ${responses} documented response(s), ` +
      `${Object.keys(record.published).length} event(s) seen, ${Object.keys(record.delivered).length} message(s) delivered, ` +
      "every exchange valid",
  );
}

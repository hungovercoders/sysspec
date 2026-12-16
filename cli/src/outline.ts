/**
 * What follows from a service's specs without anybody's judgement: the
 * list of its operations with the scenarios that answer for each, and a
 * ready-to-send request for every HTTP operation. A template turns the
 * first into the stubs of its own stack (a handler per operation, a
 * pending step per sentence); the second is opened in an HTTP client.
 * Both are derived, so both can be checked: `--check` fails when the file
 * on disk is not what the specs produce.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { scenarios } from "./features.js";
import { inline } from "./proxy.js";
import { artifactFiles, Exit } from "./util.js";

type Dict = Record<string, any>;

const METHODS = ["get", "put", "post", "delete", "patch", "head", "options"];

export interface OutlineScenario {
  feature: string;
  name: string;
  /** Its sentences, as written: what a step definition has to match. */
  steps: string[];
}

export interface OutlineOperation {
  id: string;
  kind: "http" | "send" | "receive";
  contract: string;
  summary: string;
  /** http */
  method?: string;
  path?: string;
  /** Whether a caller must be signed in: every way in asks for a credential. */
  secured?: boolean;
  /** send, receive */
  channel?: string | null;
  messages?: string[];
  scenarios: OutlineScenario[];
}

export interface Outline {
  service: string;
  version: string | null;
  operations: OutlineOperation[];
  /** Scenarios tagged with no operation of the contracts. */
  untagged: OutlineScenario[];
}

const STEP = /^(Given|When|Then|And|But|\*)\s+/;
const relative = (serviceDir: string, file: string) => path.relative(serviceDir, file).split(path.sep).join("/");

function allScenarios(serviceDir: string): { scenario: OutlineScenario; operations: string[] }[] {
  const out: { scenario: OutlineScenario; operations: string[] }[] = [];
  for (const file of artifactFiles(serviceDir, "feature")) {
    for (const [name, s] of scenarios(readFileSync(file, "utf-8"))) {
      if (name === "Background") continue;
      out.push({
        scenario: {
          feature: relative(serviceDir, file),
          name,
          steps: s.body.split("\n").filter((l) => STEP.test(l)),
        },
        operations: s.operations,
      });
    }
  }
  return out;
}

const securedBy = (doc: Dict, op: Dict): boolean => {
  const security: Dict[] = op.security ?? doc.security ?? [];
  return security.length > 0 && security.every((requirement) => Object.keys(requirement).length > 0);
};

export function outline(serviceDir: string): Outline {
  const manifest = (parse(readFileSync(path.join(serviceDir, "service.yaml"), "utf-8")) ?? {}) as Dict;
  const tagged = allScenarios(serviceDir);
  const answering = (id: string) => tagged.filter((t) => t.operations.includes(id)).map((t) => t.scenario);
  const operations: OutlineOperation[] = [];
  for (const file of artifactFiles(serviceDir, "openapi")) {
    const doc = (parse(readFileSync(file, "utf-8")) ?? {}) as Dict;
    for (const [route, rawItem] of Object.entries<Dict>(doc.paths ?? {})) {
      const item = inline(doc, rawItem) as Dict;
      for (const method of METHODS.filter((m) => item?.[m])) {
        const op = item[method] as Dict;
        if (typeof op.operationId !== "string") continue;
        operations.push({
          id: op.operationId,
          kind: "http",
          contract: relative(serviceDir, file),
          summary: String(op.summary ?? "").trim(),
          method: method.toUpperCase(),
          path: route,
          secured: securedBy(doc, op),
          scenarios: answering(op.operationId),
        });
      }
    }
  }
  for (const file of artifactFiles(serviceDir, "asyncapi")) {
    const doc = (parse(readFileSync(file, "utf-8")) ?? {}) as Dict;
    for (const [id, op] of Object.entries<Dict>(doc.operations ?? {})) {
      if (op?.action !== "send" && op?.action !== "receive") continue;
      const channel = inline(doc, op.channel ?? {}) as Dict;
      operations.push({
        id,
        kind: op.action,
        contract: relative(serviceDir, file),
        summary: String(op.summary ?? op.description ?? "").trim(),
        channel: typeof channel?.address === "string" ? channel.address : null,
        messages: (Array.isArray(op.messages) ? op.messages : [])
          .map((ref: Dict) => String(ref?.$ref ?? "").split("/").pop() ?? "")
          .filter(Boolean),
        scenarios: answering(id),
      });
    }
  }
  const known = new Set(operations.map((o) => o.id));
  return {
    service: String(manifest.name ?? path.basename(serviceDir)),
    version: manifest.version === undefined ? null : String(manifest.version),
    operations,
    untagged: tagged.filter((t) => !t.operations.some((id) => known.has(id))).map((t) => t.scenario),
  };
}

/** allOf is how a schema extends another: its parts describe one value. */
function merged(schema: Dict): Dict {
  if (!Array.isArray(schema.allOf)) return schema;
  const { allOf, ...own } = schema;
  // An example or a default on a part is of that part, not of the whole.
  const parts = allOf.map(merged).map(({ example: _e, default: _d, ...part }: Dict) => part);
  return [...parts, own].reduce<Dict>(
    (all, part) => ({
      ...all,
      ...part,
      ...(all.properties || part.properties ? { properties: { ...all.properties, ...part.properties } } : {}),
      ...(all.required || part.required
        ? { required: [...new Set([...(all.required ?? []), ...(part.required ?? [])])] }
        : {}),
    }),
    {},
  );
}

/** A value that meets a JSON schema: its example, else the simplest
 * thing that satisfies it. */
export function sample(given: Dict | undefined, name = "value"): unknown {
  const schema = merged(given ?? {});
  if (schema.const !== undefined) return schema.const;
  if (schema.example !== undefined) return schema.example;
  if (Array.isArray(schema.examples) && schema.examples.length) return schema.examples[0];
  if (schema.default !== undefined) return schema.default;
  if (schema.enum?.length) return schema.enum[0];
  const type = Array.isArray(schema.type) ? schema.type.find((t: string) => t !== "null") : schema.type;
  if (type === "object" || schema.properties) {
    const required: string[] = schema.required ?? Object.keys(schema.properties ?? {});
    return Object.fromEntries(required.map((key) => [key, sample(schema.properties?.[key], key)]));
  }
  if (type === "array") {
    return Array.from({ length: Math.max(1, schema.minItems ?? 1) }, () => sample(schema.items, name));
  }
  if (type === "integer" || type === "number") return schema.minimum ?? 1;
  if (type === "boolean") return true;
  if (schema.format === "uuid") return "00000000-0000-4000-8000-000000000000";
  if (schema.format === "date-time") return "2026-01-01T00:00:00Z";
  if (schema.format === "date") return "2026-01-01";
  return name.replace(/_/g, " ").padEnd(schema.minLength ?? 0, "x");
}

/** One ready-to-send request for every HTTP operation, in the .http
 * format editors and httpYac read. */
export function httpFile(serviceDir: string): { text: string; requests: number } {
  const variables = new Map<string, unknown>();
  const requests: string[] = [];
  const sources: string[] = [];
  for (const file of artifactFiles(serviceDir, "openapi")) {
    const doc = (parse(readFileSync(file, "utf-8")) ?? {}) as Dict;
    sources.push(relative(serviceDir, file));
    for (const [route, rawItem] of Object.entries<Dict>(doc.paths ?? {})) {
      const item = inline(doc, rawItem) as Dict;
      for (const method of METHODS.filter((m) => item?.[m])) {
        const op = item[method] as Dict;
        const parameters: Dict[] = [...(item.parameters ?? []), ...(op.parameters ?? [])];
        const value = (p: Dict) => p.example ?? sample(p.schema, p.name);
        // Path parameters become file variables, set once at the top.
        for (const p of parameters.filter((p) => p.in === "path")) {
          if (!variables.has(p.name)) variables.set(p.name, value(p));
        }
        const query = parameters.filter((p) => p.in === "query");
        const sent = query.filter((p) => p.required);
        const url =
          `{{base_url}}${route.replace(/\{(\w+)\}/g, "{{$1}}")}` +
          (sent.length ? "?" + sent.map((p) => `${p.name}=${encodeURIComponent(String(value(p)))}`).join("&") : "");
        const headers = parameters.filter((p) => p.in === "header");
        const content: Dict = op.requestBody?.content ?? {};
        const type = Object.keys(content).find((k) => /json/i.test(k));
        const media = type ? content[type] : undefined;
        const body = media && (media.example ?? sample(media.schema));
        requests.push(
          [
            `### ${op.summary ?? op.operationId ?? `${method} ${route}`}`,
            ...(op.operationId ? [`# @name ${op.operationId}`] : []),
            ...query.filter((p) => !p.required).map((p) => `# optional query: ${p.name}=${String(value(p))}`),
            ...headers.filter((p) => !p.required).map((p) => `# optional header: ${p.name}: ${String(value(p))}`),
            `${method.toUpperCase()} ${url}`,
            ...headers.filter((p) => p.required).map((p) => `${p.name}: ${String(value(p))}`),
            ...(securedBy(doc, op) ? ["Authorization: Bearer {{token}}"] : []),
            ...(body === undefined ? [] : [`Content-Type: ${type}`, "", JSON.stringify(body, null, 2)]),
          ].join("\n"),
        );
      }
    }
  }
  const header = [
    `# Generated from ${sources.join(", ") || "the service's OpenAPI contracts"} by \`sysspec outline http\` - do not edit; write it again when the contract changes.`,
    "# Open in an editor with an HTTP client, or send with httpYac. Set base_url (and token) in its environment.",
    "",
    ...[...variables].map(([name, v]) => `@${name} = ${String(v)}`),
  ];
  return { text: [header.join("\n"), ...requests].join("\n\n") + "\n", requests: requests.length };
}

const asMarkdown = (o: Outline): string =>
  [
    `| Operation | Kind | Where | Scenarios |`,
    `| --- | --- | --- | --- |`,
    ...o.operations.map(
      (op) =>
        `| \`${op.id}\` | ${op.kind} | ${op.kind === "http" ? `\`${op.method} ${op.path}\`` : `\`${op.channel ?? ""}\``} | ${op.scenarios.length} |`,
    ),
  ].join("\n") + "\n";

export function runOutline(
  what: string | undefined,
  serviceDir: string,
  opts: { out: string | null; check: boolean; format: string },
): number {
  let text: string;
  let summary: string;
  if (what === "http") {
    const made = httpFile(serviceDir);
    text = made.text;
    summary = `${made.requests} request(s)`;
  } else if (what === "operations") {
    const made = outline(serviceDir);
    if (opts.format !== "json" && opts.format !== "md") throw new Exit("sysspec outline: --format is json or md");
    text = opts.format === "md" ? asMarkdown(made) : JSON.stringify(made, null, 2) + "\n";
    summary = `${made.operations.length} operation(s)`;
  } else {
    throw new Exit("usage: sysspec outline operations|http [flags]");
  }
  if (opts.check) {
    if (!opts.out) throw new Exit("sysspec outline: --check compares with a file - name it with --out");
    if (!existsSync(opts.out) || readFileSync(opts.out, "utf-8") !== text) {
      console.error(
        `outline ${what}: ${opts.out} is not what the specs produce - run 'sysspec outline ${what} --out ${opts.out}' and commit it`,
      );
      return 1;
    }
    console.log(`outline ${what} ok: ${opts.out} is what the specs produce, ${summary}`);
    return 0;
  }
  if (!opts.out) {
    process.stdout.write(text);
    return 0;
  }
  mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
  writeFileSync(opts.out, text);
  console.log(`outline ${what}: wrote ${opts.out}, ${summary}`);
  return 0;
}

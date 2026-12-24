/** A consumer's copy of a message, held to its producer's.
 *
 * A service that declares a `receive` operation carries its own copy of
 * the message: the shape it reads. Nothing else ties that copy to the
 * producer's contract, so it can quietly stop describing what arrives.
 * The rule here is one sentence: every message the producer's schema
 * allows must be one the consumer's copy accepts, and every field the
 * consumer reads must be one the producer declares.
 *
 * A consumer may read less than is sent (a copy that leaves fields out and
 * stays open is a tolerant reader); it may not expect more, expect
 * something else, or close itself against fields that are sent.
 *
 * Compared: type, format, const, enum, required, properties,
 * additionalProperties and items. Numeric and length bounds are not.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { inline } from "./proxy.js";
import { artifactFiles, loadYaml } from "./util.js";

type Dict = Record<string, any>;

const isObject = (v: unknown): v is Dict => typeof v === "object" && v !== null && !Array.isArray(v);
const show = (v: unknown) => JSON.stringify(v);
const types = (schema: Dict): string[] | null =>
  schema.type === undefined ? null : ([] as string[]).concat(schema.type);
/** The values a schema pins itself to, when it does. */
const values = (schema: Dict): unknown[] | null =>
  schema.const !== undefined ? [schema.const] : Array.isArray(schema.enum) ? schema.enum : null;

/** Why a message the producer's schema allows could fail the consumer's
 * copy, or name something the producer never sends. `at` is the path so
 * far, for the message. */
export function copyDrift(producer: unknown, consumer: unknown, at = ""): string[] {
  if (!isObject(producer) || !isObject(consumer)) return [];
  const where = at || "the payload";
  const out: string[] = [];

  const want = types(consumer);
  const sent = types(producer);
  if (want && sent) {
    const stray = sent.filter((t) => !want.includes(t) && !(t === "integer" && want.includes("number")));
    if (stray.length) out.push(`${where} is sent as ${stray.join(" or ")}, and the copy expects ${want.join(" or ")}`);
  } else if (want && !sent) {
    out.push(`${where} is ${want.join(" or ")} in the copy, and the producer gives it no type`);
  }
  if (consumer.format !== undefined && consumer.format !== producer.format) {
    out.push(
      `${where} has format ${consumer.format} in the copy, and ` +
        (producer.format === undefined ? "none" : producer.format) + " in the producer's contract",
    );
  }

  const allowed = values(consumer);
  if (allowed) {
    const possible = values(producer);
    if (!possible) {
      out.push(`${where} is limited to ${show(allowed)} in the copy, and the producer does not limit it`);
    } else {
      const stray = possible.filter((v) => !allowed.some((a) => show(a) === show(v)));
      if (stray.length) out.push(`${where} can be sent as ${show(stray)}, which the copy does not allow`);
    }
  }

  const theirs: Dict = isObject(producer.properties) ? producer.properties : {};
  const mine: Dict = isObject(consumer.properties) ? consumer.properties : {};
  const guaranteed = new Set<string>(Array.isArray(producer.required) ? producer.required : []);
  for (const field of Array.isArray(consumer.required) ? consumer.required : []) {
    if (!guaranteed.has(field)) {
      out.push(
        `${at}${field} is required by the copy, and ` +
          (field in theirs ? "optional in the producer's contract" : "not in the producer's contract"),
      );
    }
  }
  for (const [field, schema] of Object.entries(mine)) {
    if (field in theirs) out.push(...copyDrift(theirs[field], schema, `${at}${field}.`));
    else if (!guaranteed.has(field) && !(consumer.required ?? []).includes(field)) {
      out.push(`${at}${field} is read by the copy, and not in the producer's contract`);
    }
  }
  if (consumer.additionalProperties === false) {
    const unknown = Object.keys(theirs).filter((field) => !(field in mine));
    if (unknown.length) {
      out.push(
        `${where} is closed in the copy (additionalProperties: false), and the producer also sends ${unknown.join(", ")}`,
      );
    } else if (producer.additionalProperties !== false) {
      out.push(`${where} is closed in the copy (additionalProperties: false), and open in the producer's contract`);
    }
  }
  if (isObject(consumer.items) && isObject(producer.items)) {
    out.push(...copyDrift(producer.items, consumer.items, `${at}[].`));
  }
  // A path ends in a dot while it is a prefix; a message about the node itself drops it.
  return out.map((line) => line.replace(/^(\S*)\. /, "$1 "));
}

interface Carried {
  service: string;
  file: string;
  operation: string;
  action: string;
  address: string;
  message: string;
  payload: unknown;
}

/** Every message of every send and receive operation in the suite. */
function carried(dirs: string[]): Carried[] {
  const out: Carried[] = [];
  for (const dir of dirs) {
    for (const file of artifactFiles(dir, "asyncapi")) {
      let doc: Dict;
      try {
        doc = (loadYaml(file) ?? {}) as Dict;
      } catch {
        continue; // unreadable YAML is the spec lint's to report
      }
      for (const [operation, op] of Object.entries<Dict>(doc.operations ?? {})) {
        if (op?.action !== "send" && op?.action !== "receive") continue;
        const channel = String(op.channel?.$ref ?? "").split("/").pop() ?? "";
        const address = doc.channels?.[channel]?.address;
        if (typeof address !== "string") continue;
        for (const ref of Array.isArray(op.messages) ? op.messages : []) {
          const message = String(ref?.$ref ?? "").split("/").pop() ?? "";
          const payload = (inline(doc, ref) as Dict)?.payload;
          if (message) {
            out.push({
              service: path.basename(dir), file: path.basename(file), operation, action: op.action, address, message, payload,
            });
          }
        }
      }
    }
  }
  return out;
}

/** Problems for every receive operation whose copy has drifted from the
 * message its producer publishes. `only` scopes the report to one
 * service: its own copies, and the copies others hold of what it sends. */
export function driftProblems(dirs: string[], only: string | readonly string[] | null = null): string[] {
  const scope = typeof only === "string" ? [only] : only;
  const all = carried(dirs);
  const problems: string[] = [];
  for (const copy of all.filter((c) => c.action === "receive")) {
    const sends = all.filter((c) => c.action === "send" && c.address === copy.address && c.service !== copy.service);
    // No producer at all is already reported against `consumes`.
    if (!sends.length) continue;
    if (scope && !scope.includes(copy.service) && !sends.some((s) => scope.includes(s.service))) continue;
    const head = `${copy.service}: ${copy.file} ${copy.operation} reads ${copy.message} on '${copy.address}'`;
    const source = sends.find((s) => s.message === copy.message);
    if (!source) {
      const names = [...new Set(sends.map((s) => s.message))].join(", ");
      problems.push(`${head}, but ${sends[0].service} publishes ${names} there`);
      continue;
    }
    for (const drift of copyDrift(source.payload, copy.payload)) {
      problems.push(`${head}, and its copy has drifted from ${source.service}'s (${source.file}): ${drift}`);
    }
  }
  return problems;
}

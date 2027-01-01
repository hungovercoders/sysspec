/**
 * The template protocol, checked. A stack template (an API on AWS, on
 * Cloudflare, on anything) is free in how it builds and runs; what it
 * offers is not: the same tasks by the same names, the same places for
 * the specs, a declared list of what may be left out, a run record in
 * one format. The protocol is a manifest shipped with the CLI, and this
 * holds a directory to it. With a peer - another template - the files
 * the protocol says are stack-neutral must also be the same in both.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { readLock } from "./contracts.js";
import { Found, pass, refuse } from "./findings.js";
import { Exit, loadYaml, Usage } from "./util.js";

type Dict = Record<string, any>;

export interface Protocol {
  protocol: string;
  tasks: Record<string, { means: string }>;
  layout: Record<string, string>;
  pin: { lock: string; holds: string; specs: string; manifest: string };
  components: { file: string; each: string[]; oneOf: string[] };
  runRecord: { file: string; format: string; pattern: string };
  shared: { files: string[] };
}

export function protocolFile(): string {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "templates", "protocol", "template.v1.json");
}

export const readProtocol = (file = protocolFile()): Protocol => JSON.parse(readFileSync(file, "utf-8"));

export interface TemplateCheckOptions {
  dir: string;
  peer?: string | null;
  /** Check the run record even when it is not there: after a full run. */
  record?: boolean;
  protocol?: Protocol;
}

export function templateProblems(opts: TemplateCheckOptions): string[] {
  const protocol = opts.protocol ?? readProtocol();
  const problems: string[] = [];
  const at = (rel: string) => path.join(opts.dir, rel);

  for (const [rel, why] of Object.entries(protocol.layout)) {
    if (!existsSync(at(rel))) problems.push(`${rel} is missing - ${why}`);
  }

  if (existsSync(at("Taskfile.yml"))) {
    let tasks: Dict = {};
    try {
      tasks = (loadYaml(at("Taskfile.yml")) as Dict)?.tasks ?? {};
    } catch (e) {
      problems.push(`Taskfile.yml does not parse: ${(e as Error).message.split("\n")[0]}`);
    }
    for (const [name, { means }] of Object.entries(protocol.tasks)) {
      if (!(name in tasks)) problems.push(`task ${name} is missing or renamed - ${means}`);
      else if (!String(tasks[name]?.desc ?? "").trim()) problems.push(`task ${name} has no desc - a task says what it is for`);
    }
  }

  problems.push(...pinProblems(opts.dir, protocol));

  const componentsFile = at(protocol.components.file);
  if (existsSync(componentsFile)) {
    try {
      const components = (JSON.parse(readFileSync(componentsFile, "utf-8")) as Dict).components;
      if (!components || typeof components !== "object" || Array.isArray(components)) {
        problems.push(`${protocol.components.file} has no 'components' object`);
      } else {
        for (const [name, c] of Object.entries<Dict>(components)) {
          for (const key of protocol.components.each) {
            if (!c?.[key]) problems.push(`${protocol.components.file}: component ${name} has no ${key}`);
          }
          if (!protocol.components.oneOf.some((key) => c?.[key])) {
            problems.push(
              `${protocol.components.file}: component ${name} owns nothing - it needs ${protocol.components.oneOf.join(" or ")}`,
            );
          }
        }
      }
    } catch (e) {
      problems.push(`${protocol.components.file} is not JSON: ${(e as Error).message}`);
    }
  }

  const recordFile = at(protocol.runRecord.file);
  if (existsSync(recordFile)) {
    try {
      const record = JSON.parse(readFileSync(recordFile, "utf-8"));
      const pattern = new RegExp(protocol.runRecord.pattern);
      if (!Array.isArray(record)) problems.push(`${protocol.runRecord.file} is not ${protocol.runRecord.format}`);
      else {
        const bad = record.filter((entry) => typeof entry !== "string" || !pattern.test(entry));
        if (bad.length) {
          problems.push(
            `${protocol.runRecord.file}: ${bad.length} entr${bad.length === 1 ? "y is" : "ies are"} not '<operationId> <status>', first ${JSON.stringify(bad[0])}`,
          );
        }
      }
    } catch (e) {
      problems.push(`${protocol.runRecord.file} is not JSON: ${(e as Error).message}`);
    }
  } else if (opts.record) {
    problems.push(`${protocol.runRecord.file} is missing - a full feature run writes it`);
  }

  if (opts.peer) {
    if (!existsSync(opts.peer)) throw new Usage(`sysspec template check: no such peer directory ${opts.peer}`);
    for (const rel of protocol.shared.files) {
      const mine = at(rel);
      const theirs = path.join(opts.peer, rel);
      // A file neither has is a component both left out.
      if (!existsSync(mine) && !existsSync(theirs)) continue;
      if (!existsSync(mine) || !existsSync(theirs)) {
        problems.push(`${rel} is stack-neutral, and only ${existsSync(mine) ? opts.dir : opts.peer} has it`);
      } else if (!readFileSync(mine).equals(readFileSync(theirs))) {
        problems.push(`${rel} is stack-neutral, and differs from ${path.join(opts.peer, rel)}`);
      }
    }
  }
  return problems;
}

/** A repository made from a template that has taken a pin: its specs/
 * is then one service's release, and says which. Nothing is fetched
 * here; the template's own gate holds specs/ to the pinned commit. */
function pinProblems(dir: string, protocol: Protocol): string[] {
  const lockFile = path.join(dir, protocol.pin.lock);
  if (!existsSync(lockFile)) return [];
  let lock;
  try {
    lock = readLock(lockFile);
  } catch (e) {
    return [`${protocol.pin.lock} is not a pin: ${(e as Error).message.split("\n")[0]}`];
  }
  if (lock.several) {
    return [
      `${protocol.pin.lock} pins ${lock.pins.length} releases - a template builds one service's: pin that service alone (task spec:pin -- <service> --repo <owner>/<repo>)`,
    ];
  }
  const manifestFile = path.join(dir, protocol.pin.manifest);
  const tag = `${lock.service}/v${lock.version}`;
  if (!existsSync(manifestFile)) {
    return [`${protocol.pin.manifest} is missing - ${protocol.pin.lock} pins ${tag}, and specs/ is that release once it is fetched (task spec:fetch)`];
  }
  let manifest: Dict = {};
  try {
    manifest = (loadYaml(manifestFile) ?? {}) as Dict;
  } catch (e) {
    return [`${protocol.pin.manifest} does not parse: ${(e as Error).message.split("\n")[0]}`];
  }
  if (manifest.name !== lock.service || String(manifest.version) !== lock.version) {
    return [
      `${protocol.pin.manifest} is ${manifest.name ?? "?"}/v${manifest.version ?? "?"}, and ${protocol.pin.lock} pins ${tag} - specs/ is not the pinned release (task spec:fetch)`,
    ];
  }
  return [];
}

export function runTemplateCheck(opts: TemplateCheckOptions): number {
  if (!existsSync(opts.dir)) throw new Usage(`sysspec template check: no such directory ${opts.dir}`);
  const protocol = opts.protocol ?? readProtocol();
  const problems = templateProblems({ ...opts, protocol });
  if (problems.length) {
    // A problem names a file of the template, from the template's top,
    // or a task, which is in its Taskfile.
    const found = problems.map((message): Found => {
      const named = message.startsWith("task ") ? "Taskfile.yml" : (/^([\w@./-]+\.[a-z]+)[: ]/.exec(message)?.[1] ?? null);
      const file = named ? path.join(opts.dir, named) : null;
      return file && existsSync(file) ? { message, file: path.normalize(file) } : message;
    });
    return refuse("template check", found, {
      advice: `${opts.dir} does not meet template protocol ${protocol.protocol}.`,
    });
  }
  return pass(
    "template check",
    `${opts.dir} meets template protocol ${protocol.protocol} - ${Object.keys(protocol.tasks).length} tasks` +
      (opts.peer ? `, ${protocol.shared.files.length} stack-neutral files the same as ${opts.peer}` : ""),
  );
}

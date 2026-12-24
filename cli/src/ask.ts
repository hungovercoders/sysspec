/** The MCP tools' answers at a terminal: `sysspec list`, `impact`,
 * `trace` and `tool`.
 *
 * There is one implementation of the tools. sysspec-mcp registers it with
 * a server, the catalog's "Ask these specs" page runs it in the browser,
 * and these commands run it over the suite in the working directory: the
 * same bundle of the tools (the copy the scaffold's catalog carries), over
 * the same shape of the suite the catalog is built from. What a person
 * reads here is what an agent is served.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stringify } from "yaml";
import type { Args } from "./args.js";
import { specsBundle } from "./docs-data.js";
import { loadManifests } from "./docs-gen.js";
import { Exit, isFile, Usage } from "./util.js";

interface ArgSpec {
  name: string;
  type: "string" | "integer" | "boolean" | "json";
  description: string;
  required?: boolean;
}
interface ToolSpec {
  name: string;
  description: string;
  args: ArgSpec[];
}
type Dict = Record<string, any>;
type Outcome = { ok: true; result: Dict } | { ok: false; error: string };
interface Tools {
  specs: ToolSpec[];
  call(name: string, args: Dict): Promise<Outcome>;
}

/** The bundle of the tools: the copy the scaffold's catalog carries. */
async function library(): Promise<{ TOOLS: ToolSpec[]; createTools: (bundle: Dict) => { call: Tools["call"] } }> {
  const file = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "templates",
    "init",
    "docs-site",
    "src",
    "lib",
    "spec-tools.mjs",
  );
  return import(pathToFileURL(file).href);
}

/** The tools over the suite under `specsDir`. */
async function toolsOver(specsDir: string, usage: string): Promise<Tools> {
  const manifests = loadManifests(specsDir);
  if (manifests.length === 0) {
    throw new Exit(`${usage}: no service manifests found under ${specsDir}/*/service.yaml`, 2);
  }
  const lib = await library();
  return { specs: lib.TOOLS, call: lib.createTools(specsBundle(manifests, specsDir)).call };
}

const flagOf = (arg: string) => arg.replaceAll("_", "-");

/** A tool's arguments from the flags: `--operation-id x` is operation_id. */
function argsFor(spec: ToolSpec, args: Args, usage: string, given: Dict = {}): Dict {
  const out: Dict = { ...given };
  for (const arg of spec.args) {
    const flag = flagOf(arg.name);
    if (!args.given(flag)) continue;
    if (arg.type === "boolean") {
      out[arg.name] = args.bool(flag);
      continue;
    }
    const value = args.require(flag);
    if (arg.type === "integer") out[arg.name] = args.int(flag, 0);
    else if (arg.type === "json") out[arg.name] = jsonOf(value, flag, usage);
    else out[arg.name] = value;
  }
  return out;
}

/** A JSON argument: written out, or `@<file>` to read it from one. */
function jsonOf(value: string, flag: string, usage: string): unknown {
  let text = value;
  if (value.startsWith("@")) {
    const file = value.slice(1);
    if (!isFile(file)) throw new Usage(`${usage}: --${flag} @${file}: there is no such file`);
    text = readFileSync(file, "utf-8");
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Usage(`${usage}: --${flag} is JSON, or @<file> holding it: ${(err as Error).message}`);
  }
}

function formatOf(args: Args, usage: string): "text" | "json" {
  const format = args.get("format", "text")!;
  if (format !== "text" && format !== "json") throw new Usage(`${usage}: --format is text or json, got '${format}'`);
  return format;
}

/** One call. A name the suite does not have is the tool's own error,
 * which names the nearest that it has: the command could not run. */
async function ask(tools: Tools, name: string, args: Dict, usage: string): Promise<Dict> {
  const outcome = await tools.call(name, args);
  if (!outcome.ok) throw new Exit(`${usage}: ${outcome.error}`, 2);
  return outcome.result;
}

const print = (answer: Dict, format: "text" | "json") =>
  console.log(format === "json" ? JSON.stringify(answer, null, 2) : stringify(answer, { lineWidth: 0 }).trimEnd());

// ---------------------------------------------------------------- list

interface Listing {
  tool: string;
  key: string;
  one: string;
  columns: [string, (row: Dict) => string][];
}

const names = (value: unknown) => (Array.isArray(value) && value.length ? value.join(", ") : "-");

const LISTS: Record<string, Listing> = {
  services: {
    tool: "list_services",
    key: "services",
    one: "service",
    columns: [
      ["SERVICE", (r) => r.name],
      ["DOMAIN", (r) => r.domain ?? "-"],
      ["OWNER", (r) => r.owner ?? "-"],
      ["VERSION", (r) => r.version ?? "-"],
      ["STATUS", (r) => r.status ?? "-"],
      ["ARTIFACTS", (r) => String(r.artifact_count ?? 0)],
    ],
  },
  clients: {
    tool: "list_clients",
    key: "clients",
    one: "client",
    columns: [
      ["CLIENT", (r) => r.name],
      ["TYPE", (r) => r.type ?? "-"],
      ["DOMAIN", (r) => r.domain ?? "-"],
      ["OWNER", (r) => r.owner ?? "-"],
      ["USES", (r) => names(r.uses)],
    ],
  },
  domains: {
    tool: "list_domains",
    key: "domains",
    one: "domain",
    columns: [
      ["DOMAIN", (r) => r.name],
      ["OWNER", (r) => r.owner ?? "-"],
      ["SERVICES", (r) => names(r.services)],
    ],
  },
  teams: {
    tool: "list_teams",
    key: "teams",
    one: "team",
    columns: [
      ["TEAM", (r) => r.name],
      ["CONTACT", (r) => names((r.contacts ?? []).map((c: Dict) => `${c.kind}:${c.address}`))],
      ["SERVICES", (r) => names(r.services)],
    ],
  },
  channels: {
    tool: "list_channels",
    key: "channels",
    one: "channel",
    columns: [
      ["CHANNEL", (r) => r.address],
      ["PRODUCED BY", (r) => names(r.produced_by)],
      ["CONSUMED BY", (r) => names([...(r.consumed_by ?? []), ...(r.consumed_by_clients ?? [])])],
    ],
  },
  operations: {
    tool: "list_operations",
    key: "operations",
    one: "operation",
    columns: [
      ["SERVICE", (r) => r.service],
      ["KIND", (r) => r.kind],
      ["OPERATION", (r) => r.operation_id],
      ["WHERE", (r) => (r.kind === "http" ? `${r.method} ${r.route}` : `${r.action} ${r.address}`)],
    ],
  },
  concepts: {
    tool: "list_concepts",
    key: "concepts",
    one: "concept",
    columns: [
      ["CONCEPT", (r) => r.concept],
      ["OWNER", (r) => (r.external ? "(external)" : (r.owner ?? "-"))],
      ["IDENTIFIED BY", (r) => r.identified_by ?? "-"],
      ["RULES", (r) => String(r.rules ?? 0)],
    ],
  },
};

export const LIST_KINDS = Object.keys(LISTS);

function table(columns: Listing["columns"], rows: Dict[]): string[] {
  const cells = [columns.map(([head]) => head), ...rows.map((row) => columns.map(([, cell]) => String(cell(row))))];
  const widths = columns.map((_, i) => Math.max(...cells.map((line) => line[i].length)));
  return cells.map((line) =>
    line
      .map((cell, i) => (i === line.length - 1 ? cell : cell.padEnd(widths[i])))
      .join("  ")
      .trimEnd(),
  );
}

/** `sysspec list [what]`: every one of them, however many pages the tool
 * would hand an agent. */
export async function runList(what: string | undefined, args: Args, specsDir: string): Promise<number> {
  const usage = "sysspec list";
  const kind = what ?? "services";
  const listing = LISTS[kind];
  if (!listing) throw new Usage(`${usage}: lists ${LIST_KINDS.join(", ")}; got '${kind}'`);
  const format = formatOf(args, usage);
  const tools = await toolsOver(specsDir, usage);
  const spec = tools.specs.find((t) => t.name === listing.tool)!;
  // The filters are the tool's own: a flag it does not take is a mistake.
  const filters = spec.args.filter((a) => !["limit", "offset"].includes(a.name));
  args.only("specs-dir", "format", ...filters.map((a) => flagOf(a.name)));
  const asked = argsFor({ ...spec, args: filters }, args, usage);
  const paged = spec.args.some((a) => a.name === "offset");

  const rows: Dict[] = [];
  let answer: Dict = {};
  for (let offset = 0; ; ) {
    answer = await ask(tools, listing.tool, paged ? { ...asked, limit: 500, offset } : asked, usage);
    rows.push(...(answer[listing.key] ?? []));
    if (!paged || !answer.truncated || typeof answer.next_offset !== "number") break;
    offset = answer.next_offset;
  }

  if (format === "json") {
    console.log(JSON.stringify({ [listing.key]: rows, total: rows.length }, null, 2));
    return 0;
  }
  if (rows.length) for (const line of table(listing.columns, rows)) console.log(line);
  console.log(`${rows.length ? "\n" : ""}${rows.length} ${listing.one}${rows.length === 1 ? "" : "s"}`);
  return 0;
}

// ------------------------------------------------- impact, trace, tool

/** `sysspec impact`: who and what a change would reach. */
export async function runImpact(args: Args, specsDir: string): Promise<number> {
  const usage = "sysspec impact";
  const format = formatOf(args, usage);
  const tools = await toolsOver(specsDir, usage);
  const spec = tools.specs.find((t) => t.name === "impact")!;
  args.only("specs-dir", "format", ...spec.args.map((a) => flagOf(a.name)));
  print(await ask(tools, "impact", argsFor(spec, args, usage), usage), format);
  return 0;
}

/** `sysspec trace <address>`: who produces a channel and who listens. */
export async function runTrace(address: string | undefined, args: Args, specsDir: string): Promise<number> {
  const usage = "sysspec trace";
  if (!address) throw new Usage(`${usage}: the channel's address is required - sysspec list channels has them`);
  args.only("specs-dir", "format");
  const format = formatOf(args, usage);
  const tools = await toolsOver(specsDir, usage);
  const answer = await ask(tools, "trace_channel", { address }, usage);
  if (format === "json") {
    print(answer, format);
    return 0;
  }
  const consumers = [...(answer.consumed_by ?? []), ...(answer.consumed_by_clients ?? [])];
  console.log(answer.address);
  console.log(`  produced by: ${names(answer.produced_by)}${answer.sent_by_external ? ` (sent by ${names([answer.sent_by_external].flat())}, outside the suite)` : ""}`);
  console.log(`  consumed by: ${names(consumers)}`);
  for (const id of answer.identifiers ?? []) {
    console.log(`  in ${id.service}: message ${id.message}, operation ${id.operation_id} (${id.action})${id.cloudevents_type ? `, type ${id.cloudevents_type}` : ""}`);
  }
  const reach = (answer.talk_to ?? []).filter((t: Dict) => t.team);
  if (reach.length) console.log("  talk to:");
  for (const t of reach) {
    const who = t.service ?? t.client ?? t.external ?? "";
    const contacts = (t.team.contacts ?? []).map((c: Dict) => `${c.kind}:${c.address}`).join(", ");
    console.log(`    ${who}: ${t.team.name}${contacts ? ` (${contacts})` : ""}`);
  }
  return 0;
}

/** `sysspec tool [<name>]`: any of the tools, by its own name and
 * arguments; with no name, what there is to call. */
export async function runTool(name: string | undefined, args: Args, specsDir: string): Promise<number> {
  const usage = "sysspec tool";
  const specs = (await library()).TOOLS;
  const summary = (text: string) => text.split(/[.:](\s|$)/)[0].replace(/\s+/g, " ").trim();
  if (!name) {
    args.only("specs-dir");
    const width = Math.max(...specs.map((t) => t.name.length));
    for (const t of specs) console.log(`${t.name.padEnd(width)}  ${summary(t.description)}.`);
    console.log("\nsysspec tool <name> --help shows a tool's arguments.");
    return 0;
  }
  const spec = specs.find((t) => t.name === name);
  if (!spec) throw new Usage(`${usage}: there is no tool '${name}' - sysspec tool lists them`);
  if (args.given("help")) {
    console.log(`usage: sysspec tool ${name} [--<argument> <value> ...] [--specs-dir <dir>]\n`);
    console.log(spec.description);
    if (spec.args.length) console.log("\narguments:");
    const width = Math.max(0, ...spec.args.map((a) => flagOf(a.name).length));
    for (const a of spec.args) {
      console.log(`  --${flagOf(a.name).padEnd(width)}  ${a.required ? "(required) " : ""}${a.description}`);
    }
    return 0;
  }
  args.only("specs-dir", ...spec.args.map((a) => flagOf(a.name)));
  const tools = await toolsOver(specsDir, usage);
  // A tool's answer is one JSON object, here as it is anywhere.
  print(await ask(tools, name, argsFor(spec, args, `${usage} ${name}`), `${usage} ${name}`), "json");
  return 0;
}

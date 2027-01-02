/** The rows a service wrote, held to its data contract.
 *
 * A data contract promises a table to whoever reads it, and nothing in a
 * suite's HTTP exchanges shows that table. `verify --rows <table>=<file>`
 * names a file of the rows the implementation holds once the suite has
 * run: JSON Lines, or one JSON array, a row an object of column to value
 * (`row_to_json` in Postgres). However they are stored, that is what the
 * implementation or its suite writes out.
 *
 * Held: no column missing or null where it is required, no column the
 * contract does not declare, each value's type, format, bounds and
 * allowed values, and that the primary key and unique columns are. Not
 * held: `quality` rules, which are queries for a database, and
 * relationships to another table.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { pass, refuse } from "./findings.js";
import { validator } from "./proxy.js";
import { artifactFiles, isFile, loadYaml, Usage } from "./util.js";

type Dict = Record<string, any>;

interface Table {
  /** `dog_holds`. */
  name: string;
  /** `dog-holds-v1/dog_holds`: which, where two majors declare one. */
  full: string;
  file: string;
  columns: Dict[];
}

const list = (v: unknown): Dict[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);
/** The column as the table has it. */
const columnName = (c: Dict): string => String(c.physicalName ?? c.name);

/** Every table the service's data contracts declare. */
export function tables(serviceDir: string): Table[] {
  return artifactFiles(serviceDir, "data-contract").flatMap((file) => {
    const doc = (loadYaml(file) ?? {}) as Dict;
    return list(doc.schema).map((t) => ({
      name: String(t.name),
      full: `${doc.id}/${t.name}`,
      file: path.basename(file),
      columns: list(t.properties),
    }));
  });
}

const UUID = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$";
const DATE = "\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])";
const TIME = "([01]\\d|2[0-3]):[0-5]\\d(:[0-5]\\d(\\.\\d+)?)?";
const ZONE = "(Z|[+-]\\d\\d(:?\\d\\d)?)?";

/** A column (or a nested property) as JSON Schema. */
function schemaOf(column: Dict): Dict {
  const options = (column.logicalTypeOptions ?? {}) as Dict;
  const physical = String(column.physicalType ?? "").toLowerCase();
  const out: Dict = {};
  const take = (...keys: string[]) => {
    for (const key of keys) if (options[key] !== undefined) out[key] = options[key];
  };
  switch (column.logicalType) {
    case "string":
      out.type = "string";
      take("minLength", "maxLength", "pattern");
      if (physical === "uuid" || options.format === "uuid") out.allOf = [{ pattern: UUID }];
      break;
    case "integer":
    case "number":
      out.type = column.logicalType;
      take("multipleOf", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum");
      break;
    case "boolean":
      out.type = "boolean";
      break;
    case "date":
    case "timestamp":
    case "time":
      out.type = "string";
      // A format of its own is a Java pattern, and is left to the eye.
      if (options.format === undefined) {
        const moment = `^${DATE}[T ]${TIME}${ZONE}$`;
        out.pattern =
          column.logicalType === "time" ? `^${TIME}${ZONE}$` : column.logicalType === "timestamp" || /time/.test(physical) ? moment : `^${DATE}$`;
      }
      break;
    case "array":
      out.type = "array";
      take("minItems", "maxItems", "uniqueItems");
      if (column.items) out.items = nullable(column.items);
      break;
    case "object":
      out.type = "object";
      if (list(column.properties).length) Object.assign(out, objectOf(list(column.properties)));
      break;
  }
  if (Array.isArray(column.enum)) out.enum = column.enum.map((e: any) => (e && typeof e === "object" ? e.value : e));
  return out;
}

const required = (c: Dict) => c.required === true || c.primaryKey === true;
const nullable = (c: Dict): Dict => (required(c) ? schemaOf(c) : { anyOf: [{ type: "null" }, schemaOf(c)] });

function objectOf(columns: Dict[]): Dict {
  return {
    type: "object",
    required: columns.filter(required).map(columnName),
    properties: Object.fromEntries(columns.map((c) => [columnName(c), nullable(c)])),
    additionalProperties: false,
  };
}

/** `dog_holds=holds.jsonl,...`: a file for each table, by name. */
export function rowFiles(value: string, declared: Table[], service: string): Map<Table, string> {
  const out = new Map<Table, string>();
  for (const part of value.split(",").map((p) => p.trim()).filter(Boolean)) {
    const eq = part.indexOf("=");
    if (eq < 1 || eq === part.length - 1) throw new Usage(`sysspec verify: --rows: '${part}' is not <table>=<file>`);
    const name = part.slice(0, eq);
    const named = declared.filter((t) => t.name === name || t.full === name);
    if (named.length === 0) {
      throw new Usage(
        `sysspec verify: --rows names ${name}, which no data contract of ${service} declares (${declared.map((t) => t.name).join(", ") || "it has none"})`,
      );
    }
    if (named.length > 1) throw new Usage(`sysspec verify: --rows: ${name} is in more than one data contract - say which: ${named.map((t) => t.full).join(", ")}`);
    if (out.has(named[0])) throw new Usage(`sysspec verify: --rows names ${name} more than once`);
    out.set(named[0], part.slice(eq + 1));
  }
  if (out.size === 0) throw new Usage("sysspec verify: --rows needs <table>=<file>");
  return out;
}

/** The rows in a file, each with where it is; or what is wrong with it. */
export function readRows(file: string): { where: string; row: unknown }[] | string {
  if (!isFile(file)) return `${file} was not written - the implementation or the suite writes the rows there`;
  const text = readFileSync(file, "utf-8").trim();
  if (text.startsWith("[")) {
    try {
      return (JSON.parse(text) as unknown[]).map((row, i) => ({ where: `row ${i + 1}`, row }));
    } catch (err) {
      return `${file} is not JSON: ${(err as Error).message}`;
    }
  }
  const out: { where: string; row: unknown }[] = [];
  for (const [i, line] of text.split("\n").entries()) {
    if (!line.trim()) continue;
    try {
      out.push({ where: `line ${i + 1}`, row: JSON.parse(line) });
    } catch {
      return `${file} line ${i + 1} is not JSON - the file is JSON Lines, or one JSON array`;
    }
  }
  return out;
}

/** What is wrong with a table's rows: one line for each distinct
 * problem, at the first row that has it, and how many more do. */
export async function rowProblems(table: Table, rows: { where: string; row: unknown }[]): Promise<string[]> {
  const validate = await validator();
  const seen = new Map<string, { where: string; n: number }>();
  const say = (problem: string, where: string) => {
    const at = seen.get(problem);
    if (at) at.n += 1;
    else seen.set(problem, { where, n: 1 });
  };
  const names = new Set(table.columns.map(columnName));
  const columns = table.columns.map((c) => ({ c, name: columnName(c), schema: schemaOf(c) }));
  const key = table.columns
    .filter((c) => c.primaryKey === true)
    .sort((a, b) => (a.primaryKeyPosition ?? 0) - (b.primaryKeyPosition ?? 0))
    .map(columnName);
  const once = [...(key.length ? [key] : []), ...table.columns.filter((c) => c.unique === true).map((c) => [columnName(c)])];
  const taken = once.map(() => new Set<string>());
  for (const { where, row } of rows) {
    if (typeof row !== "object" || row === null || Array.isArray(row)) {
      say("is not an object of column to value", where);
      continue;
    }
    const values = row as Dict;
    for (const name of Object.keys(values)) if (!names.has(name)) say(`${name} is not a column ${table.file} declares`, where);
    for (const { c, name, schema } of columns) {
      if (values[name] === undefined || values[name] === null) {
        if (required(c)) say(`${name} is required, and is ${values[name] === null ? "null" : "missing"}`, where);
        continue;
      }
      const wrong = validate(schema, values[name]);
      // The value is not printed: a data contract classifies some as private.
      if (wrong) say(`${name}: ${wrong.replace(/^data\b/, "the value")}`, where);
    }
    for (const [i, cols] of once.entries()) {
      if (cols.some((name) => values[name] === undefined || values[name] === null)) continue;
      const value = JSON.stringify(cols.map((name) => values[name]));
      if (taken[i].has(value)) say(`${cols.join(", ")} ${cols === key ? "is the primary key" : "is unique"}, and an earlier row has the same`, where);
      taken[i].add(value);
    }
  }
  return [...seen].map(([problem, { where, n }]) => `${where}: ${problem}${n > 1 ? ` (and ${n - 1} more)` : ""}`);
}

/** Every table of the service held to the rows the run left. A table
 * with no file named, or with no row in it, shows nothing. */
export async function checkRows(files: Map<Table, string>, declared: Table[], service: string): Promise<number> {
  const gate = "data contract rows";
  const found: { message: string; file?: string; service: string; rule: string }[] = [];
  let held = 0;
  for (const table of declared) {
    const file = files.get(table);
    if (file === undefined) {
      found.push({ message: `${table.full} is in ${table.file}, and --rows names no file for it`, service, rule: "table-not-shown" });
      continue;
    }
    const rows = readRows(file);
    if (typeof rows === "string") {
      found.push({ message: rows, service, rule: "unreadable-rows" });
      continue;
    }
    if (rows.length === 0) {
      found.push({ message: `${file} has no row, so nothing shows what ${table.name} holds`, service, rule: "table-not-shown" });
      continue;
    }
    held += rows.length;
    for (const problem of await rowProblems(table, rows)) {
      found.push({ message: `${table.name} (${file}) ${problem}`, service, rule: "row-breaks-contract" });
    }
  }
  if (found.length) return refuse(gate, found);
  return pass(gate, `${held} row(s) of ${declared.map((t) => t.name).join(", ")} are as the data contract says`);
}

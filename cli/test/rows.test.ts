/** The rows a service wrote, held to its data contract. */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { main } from "../src/cli.js";
import { checkRows, readRows, rowFiles, rowProblems, tables } from "../src/rows.js";

let dir: string;
let errs: string[];
const A = "11111111-1111-4111-8111-111111111111";
const contract = (major: number) => `id: dog-holds-v${major}
schema:
  - name: dog_holds
    properties:
      - { name: dog_id, logicalType: string, physicalType: uuid, required: true, primaryKey: true, primaryKeyPosition: 1 }
      - { name: hold_number, logicalType: integer, physicalType: integer, required: true, primaryKey: true, primaryKeyPosition: 2 }
      - { name: ended_on, logicalType: date, physicalType: date, required: true }
      - { name: written_at, logicalType: date, physicalType: timestamp }
      - { name: receipt, logicalType: string, unique: true, logicalTypeOptions: { maxLength: 4 } }
      - { name: outcome, logicalType: string, required: true, enum: [{ value: lapsed }, { value: homed }] }
`;
const good = { dog_id: A, hold_number: 1, ended_on: "2027-01-08", written_at: "2027-01-08T09:00:00Z", receipt: null, outcome: "lapsed" };

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "sysspec-rows-"));
  mkdirSync(path.join(dir, "contracts"));
  writeFileSync(path.join(dir, "service.yaml"), "name: holds\nversion: 1.0.0\nartifacts:\n  - { kind: data-contract, path: contracts/datacontract.v1.yaml, version: 1.0.0 }\n");
  writeFileSync(path.join(dir, "contracts/datacontract.v1.yaml"), contract(1));
  errs = [];
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation((m) => errs.push(String(m)));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const problems = (...rows: unknown[]) => rowProblems(tables(dir)[0], rows.map((row, i) => ({ where: `line ${i + 1}`, row })));

test("rows that are as the contract says pass, a null where a column is optional included", async () => {
  expect(await problems(good, { ...good, hold_number: 2, receipt: "r1", outcome: "homed", written_at: undefined })).toEqual([]);
});

test("each way a row can break the contract is said once, at the first row that does, and never with the value", async () => {
  const bad = { dog_id: "biscuit", hold_number: "1", ended_on: "08/01/2027", receipt: "too long", outcome: "ran away", name: "Biscuit" };
  const { ended_on: _gone, ...missing } = good;
  const found = await problems(bad, missing, { ...good, outcome: null }, { ...good, ended_on: "2027-13-01" }, "row");
  expect(found.map((f) => f.slice(0, 48))).toEqual([
    "line 1: name is not a column datacontract.v1.yaml",
    "line 1: dog_id: the value must match pattern \"^[0-9a-fA-F]",
    "line 1: hold_number: the value must be integer",
    "line 1: ended_on: the value must match pattern \"^\\d{4}",
    "line 1: receipt: the value must NOT have more than 4 characters",
    "line 1: outcome: the value must be equal to one of the allowed values",
    "line 2: ended_on is required, and is missing",
    "line 3: outcome is required, and is null",
    "line 3: dog_id, hold_number is the primary key, and an earlier row has the same (and 1 more)",
    "line 5: is not an object of column to value",
  ].map((f) => f.slice(0, 48)));
  expect(found[3]).toContain("(and 1 more)");
  expect(found.join("\n")).not.toMatch(/biscuit|ran away|too long/);
});

test("a unique column repeated is a problem; the key it is beside is not", async () => {
  expect(await problems({ ...good, receipt: "r1" }, { ...good, hold_number: 2, receipt: "r1" })).toEqual([
    "line 2: receipt is unique, and an earlier row has the same",
  ]);
});

test("a table with no file, an empty one or one that is not rows shows nothing, and is red", async () => {
  const declared = tables(dir);
  const file = path.join(dir, "rows.jsonl");
  const run = () => checkRows(rowFiles(`dog_holds=${file}`, declared, "holds"), declared, "holds");
  expect(await run()).toBe(1);
  expect(errs.join("\n")).toContain("was not written");
  writeFileSync(file, "");
  expect(await run()).toBe(1);
  expect(errs.join("\n")).toContain("has no row");
  writeFileSync(file, "dog_id,hold_number\n");
  expect(readRows(file)).toMatch(/line 1 is not JSON - the file is JSON Lines/);
  writeFileSync(file, JSON.stringify([good]));
  expect(await run()).toBe(0);
  expect(await checkRows(new Map(), declared, "holds")).toBe(1);
  expect(errs.join("\n")).toContain("dog-holds-v1/dog_holds is in datacontract.v1.yaml, and --rows names no file for it");
});

test("a table is named as the contract names it, and two majors are told apart", async () => {
  expect(() => rowFiles("dogs=x", tables(dir), "holds")).toThrow(/names dogs, which no data contract of holds declares \(dog_holds\)/);
  expect(() => rowFiles("dog_holds", tables(dir), "holds")).toThrow(/is not <table>=<file>/);
  writeFileSync(path.join(dir, "service.yaml"), "name: holds\nartifacts:\n  - { kind: data-contract, path: contracts/datacontract.v1.yaml }\n  - { kind: data-contract, path: contracts/datacontract.v2.yaml }\n");
  writeFileSync(path.join(dir, "contracts/datacontract.v2.yaml"), contract(2));
  expect(() => rowFiles("dog_holds=x", tables(dir), "holds")).toThrow(/say which: dog-holds-v1\/dog_holds, dog-holds-v2\/dog_holds/);
  expect([...rowFiles("dog-holds-v2/dog_holds=x", tables(dir), "holds").keys()][0].file).toBe("datacontract.v2.yaml");
  await expect(main(["verify", "--service-dir", dir, "--against-mocks", "--rows", "dog_holds=x", "--", "true"])).rejects.toThrow(/--rows is for an implementation/);
});

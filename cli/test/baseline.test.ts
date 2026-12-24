/** specs/baseline.yaml: what a contract owed when it was brought in. It
 * holds only what a contract is, it only shrinks, and nothing else gets
 * past a lint because of it. */

import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  ALL,
  applyBaseline,
  applyRules,
  grown,
  LINT_RULE,
  loadBaseline,
  type Owed,
  owedByContract,
  readBaseline,
  writeBaseline,
} from "../src/baseline.js";

let tmp: string;
let specs: string;
beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-baseline-"));
  specs = path.join(tmp, "specs");
  mkdirSync(path.join(specs, "pets", "contracts"), { recursive: true });
  writeFileSync(
    path.join(specs, "pets", "service.yaml"),
    "name: pets\nartifacts:\n  - kind: openapi\n    path: contracts/openapi.v2.yaml\n    version: 2.4.1\n",
  );
  writeFileSync(
    path.join(specs, "pets", "contracts", "openapi.v2.yaml"),
    "openapi: 3.0.3\ninfo: {title: Pets, version: 2.4.1}\npaths:\n  /pets:\n    get: {operationId: listPets}\n    post: {operationId: createPet}\n",
  );
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const V2 = "contracts/openapi.v2.yaml";
const owes = (kind: string, subject: string, file = V2): Owed => ({ service: "pets", file, kind, subject });
const OWED = [
  owes("path-outside-major", ALL),
  owes("operation-id-without-major", ALL),
  owes("operation-without-scenario", "listPets"),
  owes("operation-without-id", "DELETE /pets/{petId}"),
  owes(LINT_RULE, "operation-description"),
];

test("what is written is read back, sorted, and nothing owed is no file", () => {
  writeBaseline(specs, OWED);
  const text = readFileSync(path.join(specs, "baseline.yaml"), "utf-8");
  expect(text).toContain("as-published: [paths, operation-ids]");
  expect(text).toContain("lint-rules:\n        - operation-description");
  const back = loadBaseline(specs);
  expect(back.problems).toEqual([]);
  expect(new Set(back.owed.map((o) => `${o.kind} ${o.subject}`))).toEqual(new Set(OWED.map((o) => `${o.kind} ${o.subject}`)));
  writeBaseline(specs, []);
  expect(loadBaseline(specs).owed).toEqual([]);
});

test("a baseline holds only its own kinds: anything else is a problem with the file", () => {
  const text = (kind: string) => `kind: Baseline\nowed:\n  pets:\n    ${V2}:\n      ${kind}: [x]\n`;
  expect(readBaseline(text("changed-without-bump"), "b").problems[0]).toContain("is not something a baseline can hold");
  expect(readBaseline(text("breaking-change"), "b").problems[0]).toContain("is not something a baseline can hold");
  // Paths and ids are declared for the contract, never listed one by one.
  expect(readBaseline(text("path-outside-major"), "b").problems[0]).toContain("is not something a baseline can hold");
  expect(readBaseline(text("as-published"), "b").problems[0]).toContain("is a list of paths and operation-ids");
  expect(readBaseline("kind: Service\n", "b").problems[0]).toContain("kind must be 'Baseline'");
});

const PROBLEMS = [
  "pets: contracts/openapi.v2.yaml: path /pets does not start /v2/ - each major is served under its own prefix",
  "pets: contracts/openapi.v2.yaml: operationId listPets does not end _v2 (listPets_v2) - it names a handler and a tag beside other majors'",
  "pets: operation listPets has no scenario tagged @operation:listPets",
  "pets: operation createPet has no scenario tagged @operation:createPet",
  "pets: summary is required and must be a non-empty string",
];

test("what is recorded is not a failure, and everything else still is", () => {
  const applied = applyBaseline({ owed: OWED.slice(0, 3), problems: [] }, PROBLEMS, specs);
  expect(applied.problems).toEqual([PROBLEMS[3], PROBLEMS[4]]);
  expect(applied.accepted.map((o) => o.kind)).toEqual(["path-outside-major", "operation-id-without-major", "operation-without-scenario"]);
  expect(applied.stale).toEqual([]);
  // With no baseline nothing is let through.
  expect(applyBaseline({ owed: [], problems: [] }, PROBLEMS, specs).problems).toEqual(PROBLEMS);
});

test("a path or an id added to a major declared as published is covered; its scenario is not", () => {
  const added = [
    "pets: contracts/openapi.v2.yaml: path /pets/{petId}/photos does not start /v2/ - each major is served under its own prefix",
    "pets: operation listPetPhotos has no scenario tagged @operation:listPetPhotos",
  ];
  const applied = applyBaseline({ owed: OWED.slice(0, 3), problems: [] }, [...PROBLEMS.slice(0, 3), ...added], specs);
  expect(applied.problems).toEqual([added[1]]);
});

test("a recorded debt that has been paid fails until it is taken out", () => {
  const applied = applyBaseline({ owed: OWED.slice(0, 3), problems: [] }, PROBLEMS.slice(0, 2), specs);
  expect(applied.stale.map((o) => o.subject)).toEqual(["listPets"]);
  expect(applied.problems).toHaveLength(1);
  expect(applied.problems[0]).toContain("operation-without-scenario listPets is no longer owed");
  expect(applied.problems[0]).toContain("sysspec baseline prune");
  // A scoped run that did not lint the service says nothing about it.
  expect(applyBaseline({ owed: OWED.slice(0, 3), problems: [] }, [], specs, () => false).problems).toEqual([]);
});

test("a lint rule is held by rule and by contract, and is stale once the contract meets it", () => {
  const file = path.join(specs, "pets", V2);
  const other = path.join(specs, "pets", "contracts", "openapi.v3.yaml");
  const found = [
    { file, rule: "operation-description" },
    { file, rule: "operation-description" },
    { file, rule: "info-contact" },
    { file: other, rule: "operation-description" },
  ];
  const baseline = { owed: [owes(LINT_RULE, "operation-description"), owes(LINT_RULE, "operation-tags")], problems: [] };
  const held = applyRules(baseline, found, specs, [file, other]);
  expect(held.accepted).toHaveLength(2);
  expect(held.standing).toEqual([found[2], found[3]]);
  expect(held.stale.map((o) => o.subject)).toEqual(["operation-tags"]);
  // A run that did not lint the contract cannot say a rule is met.
  expect(applyRules(baseline, [], specs, [other]).stale).toEqual([]);
});

test("the baseline only shrinks: nothing is added for a contract that was already in, or for a later major", () => {
  const before = [owes("operation-without-scenario", "listPets")];
  const v3 = "contracts/openapi.v3.yaml";
  const now = [...before, owes("operation-without-scenario", "createPet"), owes("path-outside-major", ALL, v3), owes(LINT_RULE, "info-contact", "contracts/asyncapi.v1.yaml")];
  const wasThere = (_: string, file: string) => file === V2;
  const majors = (_: string, file: string) => (file.includes("openapi") ? [2] : []);
  const refused = grown(now, before, wasThere, majors);
  expect(refused.map((r) => `${r.owed.file} ${r.owed.subject}`)).toEqual([`${V2} createPet`, `${v3} ${ALL}`]);
  expect(refused[0].why).toContain("was already under the gates");
  expect(refused[1].why).toContain("already had v2");
  // A contract that is new, of a kind the service had no major of, may bring its entries.
  expect(grown([owes(LINT_RULE, "info-contact", "contracts/asyncapi.v1.yaml")], [], () => false, () => [])).toEqual([]);
  // Taking entries out is always allowed.
  expect(grown([], before, wasThere, majors)).toEqual([]);
});

test("a reader is told what a contract owes in sentences", () => {
  expect(owedByContract(OWED)).toEqual([
    {
      service: "pets",
      contract: V2,
      says: [
        "its paths and operation ids are as they were published, for the life of this major",
        "1 operation has no operationId",
        "1 operation has no scenario tagged with it",
        "1 lint rule is not held on it yet",
      ],
    },
  ]);
});

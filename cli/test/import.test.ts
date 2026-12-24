/** `sysspec import`: a contract that already has callers is brought in
 * as it stands. The suite is green on the day, nothing published is
 * renamed, what is owed is listed, and every change after it is held. */

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import { parse } from "yaml";

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, "..", "dist", "cli.mjs");

const LEGACY = `openapi: 3.0.3
info:
  title: Pet Store
  version: 2.4.1
  description: The pets API we have had for years.
paths:
  /pets:
    get:
      operationId: listPets
      summary: List pets
      responses:
        "200":
          description: The pets.
    post:
      operationId: createPet
      responses:
        "201":
          description: Created.
  /pets/{petId}:
    delete:
      parameters:
        - name: petId
          in: path
          required: true
          schema:
            type: string
      responses:
        "204":
          description: Gone.
`;

let tmp: string;
let repo: string;
let legacy: string;
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (message: string) => {
  git("add", "-A");
  git("-c", "user.email=t@e.c", "-c", "user.name=t", "commit", "-qm", message, "--no-verify");
};
function sysspec(...args: string[]) {
  const res = spawnSync(process.execPath, [cli, ...args], {
    cwd: repo,
    encoding: "utf-8",
    env: { ...process.env, GITHUB_ACTIONS: "", GITHUB_STEP_SUMMARY: "", SYSSPEC_BASE: "" },
  });
  return { code: res.status, out: res.stdout, err: res.stderr, all: res.stdout + res.stderr };
}
const read = (rel: string) => readFileSync(path.join(repo, rel), "utf-8");
function rewrite(rel: string, from: string, to: string) {
  const text = read(rel);
  expect(text, `${rel} has ${from}`).toContain(from);
  writeFileSync(path.join(repo, rel), text.replace(from, to));
}

beforeAll(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-import-"));
  repo = path.join(tmp, "repo");
  legacy = path.join(tmp, "petstore.yaml");
  writeFileSync(legacy, LEGACY);
  const init = spawnSync(process.execPath, [cli, "init", repo, "--org", "com.acme"], { encoding: "utf-8" });
  expect(init.status, init.stderr).toBe(0);
  git("init", "-q", "-b", "main");
  commit("chore: scaffold");
  git("checkout", "-q", "-b", "claude/import");
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

test("what cannot be brought in is refused before anything is written", () => {
  const refused = (file: string, text: string, ...args: string[]) => {
    const at = path.join(tmp, file);
    writeFileSync(at, text);
    const res = sysspec("import", ...(args.length ? args : ["openapi", at, "--service", "pets"]));
    expect(res.code, res.all).toBe(2);
    expect(git("status", "--porcelain")).toBe("");
    return res.err;
  };
  expect(refused("swagger.yaml", "swagger: '2.0'\ninfo: {title: Old, version: 1.0.0}\n")).toContain("Swagger 2.0");
  expect(refused("dated.yaml", LEGACY.replace("2.4.1", "2024-01-01"))).toContain("not a semantic version");
  expect(refused("short.yaml", LEGACY.replace("2.4.1", "'2.4'"))).toContain("Write it out in the file as 2.4.0");
  expect(refused("x.yaml", LEGACY, "openapi", legacy)).toContain("--service <name> is required");
  expect(refused("x.yaml", LEGACY, "graphql", legacy, "--service", "pets")).toContain("openapi or asyncapi");
  expect(refused("bare.yaml", LEGACY.replace("  description: The pets API we have had for years.\n", ""))).toContain("--summary");
});

test("a contract with callers comes in as it stands, green, with a list of what it owes", () => {
  const res = sysspec("import", "openapi", legacy, "--service", "pets");
  expect(res.code, res.all).toBe(0);
  // Byte for byte: no published path or operation id is renamed.
  expect(read("specs/pets/contracts/openapi.v2.yaml")).toBe(LEGACY);
  const manifest = parse(read("specs/pets/service.yaml"));
  expect(manifest.version).toBe("2.4.1");
  expect(manifest.status).toBeUndefined();
  expect(manifest.artifacts.map((a: { path: string; version: string }) => [a.path, a.version])).toEqual([
    ["contracts/openapi.v2.yaml", "2.4.1"],
    ["features/pets.feature", "1.0.0"],
  ]);
  // A stub for each operation, and no scenario made up.
  const feature = read("specs/pets/features/pets.feature");
  expect(feature).toContain("# @operation:listPets");
  expect(feature).toContain("DELETE /pets/{petId} has no operationId");
  expect(feature).not.toMatch(/^\s*Scenario:/m);
  const owed = parse(read("specs/baseline.yaml")).owed.pets["contracts/openapi.v2.yaml"];
  expect(owed["as-published"]).toEqual(["paths", "operation-ids"]);
  expect(owed["operation-without-scenario"]).toEqual(["createPet", "listPets"]);
  expect(owed["operation-without-id"]).toEqual(["DELETE /pets/{petId}"]);
  expect(owed["lint-rules"]).toContain("contract-operation-ids-snake-case");
  expect(res.out).toContain("2 operations have no scenario tagged with them: listPets, createPet");
  // The lints hold, and say what they are not failing on.
  const lint = sysspec("lint");
  expect(lint.code, lint.all).toBe(0);
  expect(lint.out).toContain("recorded in specs/baseline.yaml");
  const listed = sysspec("baseline");
  expect(listed.code, listed.all).toBe(0);
  expect(listed.out).toContain("To pay (3)");
  expect(listed.out).toContain("2 paths do not start /v<major>/: /pets, /pets/{petId}");
  // The same contract cannot be brought in twice.
  expect(sysspec("import", "openapi", legacy, "--service", "pets").err).toContain("is already there");
  commit("feat: bring the pets API in");
  const checked = sysspec("check", "--base", "main");
  expect(checked.code, checked.all).toBe(0);
}, 240_000);

test("a debt that is paid leaves the file in the same change", () => {
  rewrite(
    "specs/pets/features/pets.feature",
    "  # @operation:listPets\n  # Scenario: GET /pets - List pets\n  #   Given ...\n  #   When ...\n  #   Then ...\n",
    "  @operation:listPets\n  Scenario: Listing the pets\n    Given two pets are in the store\n    When the pets are listed\n    Then both pets are returned\n",
  );
  const lint = sysspec("lint", "manifest");
  expect(lint.code, lint.all).toBe(1);
  expect(lint.err).toContain("operation-without-scenario listPets is no longer owed");
  const pruned = sysspec("baseline", "prune");
  expect(pruned.code, pruned.all).toBe(0);
  expect(pruned.out).toContain("took 1 paid entry out");
  expect(parse(read("specs/baseline.yaml")).owed.pets["contracts/openapi.v2.yaml"]["operation-without-scenario"]).toEqual(["createPet"]);
  expect(sysspec("lint", "manifest").code).toBe(0);
  commit("feat: say what listing the pets does");
}, 120_000);

test("after it is in, the baseline cannot grow and a change to the contract is held like any other", () => {
  git("checkout", "-q", "main");
  git("merge", "-q", "claude/import");
  git("checkout", "-q", "-b", "claude/later");
  // An entry for a contract that was already under the gates is refused.
  rewrite("specs/baseline.yaml", "  pets:\n", "  greeter:\n    contracts/openapi.v1.yaml:\n      as-published: [paths]\n  pets:\n");
  const grew = sysspec("check", "version", "--base", "main");
  expect(grew.code, grew.all).toBe(1);
  expect(grew.err).toContain("[baseline-grew]");
  expect(grew.err).toContain("was already under the gates, and a baseline only shrinks");
  git("checkout", "-q", ".");
  // A path added to the major that was declared as published may keep the
  // published shape; its scenario, its version and its intent are owed.
  rewrite(
    "specs/pets/contracts/openapi.v2.yaml",
    "  /pets/{petId}:\n",
    '  /pets/{petId}/photos:\n    get:\n      operationId: listPetPhotos\n      responses:\n        "200":\n          description: The photos.\n  /pets/{petId}:\n',
  );
  const lint = sysspec("lint", "manifest");
  expect(lint.code, lint.all).toBe(1);
  expect(lint.err).toContain("operation listPetPhotos has no scenario tagged @operation:listPetPhotos");
  expect(lint.err).not.toContain("does not start /v2/");
  const checked = sysspec("check", "--base", "main");
  expect(checked.code, checked.all).toBe(1);
  expect(checked.all).toContain("changed but version stayed at 2.4.1");
  expect(checked.all).toContain("'listPetPhotos'");
}, 120_000);

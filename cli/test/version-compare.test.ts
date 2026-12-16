/** Each version of an artifact carries what it held, so any two can be
 * compared in the page - across a move of the file too. */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import { snapshot } from "../src/docs-data.js";

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "cli.mjs");
let tmp: string;
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.email=t@e.c", "-c", "user.name=t", ...args], { cwd: tmp });

const manifest = (version: string, artifact: string, contract: string) => `apiVersion: sysspec/v1
kind: Service
name: greeter
title: Greeter
version: ${version}
domain: Examples
owner: team-greeter
summary: A fixture.
artifacts:
  - kind: openapi
    path: ${contract}
    version: ${artifact}
    gated: true
    summary: The API.
`;
const openapi = (fields: string[]) => `openapi: 3.0.3
info: { title: Greeter, version: 1.0.0 }
paths:
  /v1/greetings:
    get:
      operationId: list_greetings_v1
      responses:
        "200":
          description: ok
          content:
            application/json:
              schema:
                type: object
                properties:
${fields.map((f) => `                  ${f}: { type: string }`).join("\n")}
`;

beforeAll(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-compare-"));
  const put = (rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
    writeFileSync(path.join(tmp, rel), text);
  };
  git("init", "-q", ".");
  const release = (version: string) => {
    git("add", "-A");
    git("commit", "-qm", version);
    git("tag", `greeter/v${version}`);
  };
  put("specs/greeter/service.yaml", manifest("1.0.0", "1.0.0", "openapi/greeter.yaml"));
  put("specs/greeter/openapi/greeter.yaml", openapi(["name"]));
  release("1.0.0");
  put("specs/greeter/service.yaml", manifest("1.1.0", "1.1.0", "openapi/greeter.yaml"));
  put("specs/greeter/openapi/greeter.yaml", openapi(["name", "language"]));
  release("1.1.0");
  // The file moves and loses a field in the same release.
  mkdirSync(path.join(tmp, "specs/greeter/contracts"));
  renameSync(path.join(tmp, "specs/greeter/openapi/greeter.yaml"), path.join(tmp, "specs/greeter/contracts/openapi.v1.yaml"));
  put("specs/greeter/service.yaml", manifest("1.2.0", "1.2.0", "contracts/openapi.v1.yaml"));
  put("specs/greeter/contracts/openapi.v1.yaml", openapi(["language"]));
  release("1.2.0");
  // And the working copy is ahead of the last release.
  put("specs/greeter/service.yaml", manifest("1.3.0", "1.3.0", "contracts/openapi.v1.yaml"));
  put("specs/greeter/contracts/openapi.v1.yaml", openapi(["language", "tone"]));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

test("every released version holds its elements, the moved file keeps its history, and the working copy joins in", () => {
  execFileSync(process.execPath, [cli, "docs", "data", "--site-dir", "site"], { cwd: tmp });
  const data = JSON.parse(readFileSync(path.join(tmp, "site", "src", "data", "specs.json"), "utf-8"));
  const artifact = data.services[0].artifacts[0];
  expect(artifact.history.map((r: { version: string }) => r.version)).toEqual(["1.2.0", "1.1.0", "1.0.0"]);
  const held = (version: string) =>
    artifact.history.find((r: { version: string }) => r.version === version).elements as string[];
  expect(held("1.0.0")).toContain("list_greetings_v1 200 name");
  expect(held("1.0.0")).not.toContain("list_greetings_v1 200 language");
  expect(held("1.1.0")).toContain("list_greetings_v1 200 language");
  expect(held("1.2.0")).not.toContain("list_greetings_v1 200 name");
  expect(artifact.unreleased.elements).toContain("list_greetings_v1 200 tone");
});

test("a feature's snapshot tells a scenario that kept its name from one that kept its steps", () => {
  const feature = (then: string) => `Feature: Greeting\n\n  Scenario: A greeting is given\n    When someone is greeted\n    Then ${then}\n`;
  const a = snapshot("feature", feature("they are named"));
  const b = snapshot("feature", feature("they are named in their language"));
  expect(a.elements).toEqual(["A greeting is given"]);
  expect(a.digests["A greeting is given"]).not.toBe(b.digests["A greeting is given"]);
  expect(snapshot("feature", feature("they are named")).digests).toEqual(a.digests);
});

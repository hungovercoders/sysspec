/** A stack template held to the template protocol. */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { readProtocol, templateProblems } from "../src/template-check.js";

const protocol = readProtocol();

function template(change: (files: Record<string, string>) => void = () => {}): string {
  const dir = mkdtempSync(path.join(tmpdir(), "template-"));
  const files: Record<string, string> = {
    "Taskfile.yml":
      "version: '3'\ntasks:\n" +
      Object.keys(protocol.tasks)
        .map((name) => `  ${name}:\n    desc: does ${name}\n    cmds: ['true']\n`)
        .join(""),
    "AGENTS.md": "# a template\n",
    "specs/contracts/openapi.v1.yaml": "openapi: 3.0.3\n",
    "specs/features/a.feature": "Feature: a\n",
    "components.json": JSON.stringify({ components: { data: { title: "Data", files: ["scripts/data.ts"] } } }),
    "skeleton.lock": "{}\n",
    "skills.json": "{}\n",
    "scripts/sample.ts": "export const one = 1;\n",
  };
  change(files);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

test("a template with every task, place and declaration meets the protocol", () => {
  expect(templateProblems({ dir: template() })).toEqual([]);
});

test("a renamed task, a task that does not say what it is for and a missing place are each named", () => {
  const dir = template((files) => {
    files["Taskfile.yml"] = files["Taskfile.yml"]
      .replace("  acceptance:", "  accept:")
      .replace("    desc: does deploy\n", "");
    delete files["skeleton.lock"];
  });
  const problems = templateProblems({ dir });
  expect(problems).toHaveLength(3);
  expect(problems.join("\n")).toMatch(/task acceptance is missing or renamed/);
  expect(problems.join("\n")).toMatch(/task deploy has no desc/);
  expect(problems.join("\n")).toMatch(/skeleton\.lock is missing/);
});

test("a component says what it is and owns something", () => {
  const dir = template((files) => {
    files["components.json"] = JSON.stringify({ components: { data: { files: [] }, events: { title: "Events" } } });
  });
  const problems = templateProblems({ dir }).join("\n");
  expect(problems).toMatch(/component data has no title/);
  expect(problems).toMatch(/component events owns nothing/);
});

test("the run record is one format, and required only when asked for", () => {
  expect(templateProblems({ dir: template(), record: true }).join("\n")).toMatch(/responses-answered\.json is missing/);
  const good = template((files) => {
    files[".local/responses-answered.json"] = JSON.stringify(["get_order_v1 200", "get_order_v1 404"]);
  });
  expect(templateProblems({ dir: good, record: true })).toEqual([]);
  const bad = template((files) => {
    files[".local/responses-answered.json"] = JSON.stringify(["get_order_v1 200", { operation: "x" }]);
  });
  expect(templateProblems({ dir: bad }).join("\n")).toMatch(/1 entry is not '<operationId> <status>'/);
});

test("with a peer, a stack-neutral file that differs or is on one side only is drift", () => {
  const same = template();
  expect(templateProblems({ dir: template(), peer: same })).toEqual([]);
  const edited = template((files) => {
    files["scripts/sample.ts"] = "export const one = 2;\n";
  });
  expect(templateProblems({ dir: template(), peer: edited }).join("\n")).toMatch(/scripts\/sample\.ts is stack-neutral, and differs/);
  const without = template((files) => {
    delete files["scripts/sample.ts"];
  });
  expect(templateProblems({ dir: template(), peer: without }).join("\n")).toMatch(/only .* has it/);
});

test("the command says it as every gate does, and --format json is the same document", () => {
  const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "cli.mjs");
  const run = (dir: string, ...flags: string[]) =>
    spawnSync(process.execPath, [cli, "template", "check", "--dir", dir, ...flags], {
      encoding: "utf-8",
      env: { ...process.env, GITHUB_ACTIONS: "", GITHUB_STEP_SUMMARY: "" },
    });
  const good = run(template());
  expect(good.status).toBe(0);
  expect(good.stdout.trimEnd()).toMatch(/^sysspec template check: ok - .* meets template protocol \S+ - \d+ tasks$/);

  const dir = template((files) => {
    files["Taskfile.yml"] = files["Taskfile.yml"].replace("  acceptance:", "  accept:");
    delete files["skeleton.lock"];
  });
  const bad = run(dir);
  expect(bad.status).toBe(1);
  expect(bad.stderr).toContain("task acceptance is missing or renamed");
  expect(bad.stderr).toContain("https://sysspec.dev/gates/template-check/");
  expect(bad.stderr.trimEnd().split("\n").at(-1)).toBe("sysspec template check: REFUSED - 2 findings");

  const json = run(dir, "--format", "json");
  expect(json.status).toBe(1);
  const gate = JSON.parse(json.stdout).gates[0];
  expect(gate).toMatchObject({ gate: "template check", verdict: "refused", link: "https://sysspec.dev/gates/template-check/" });
  // A task is in the Taskfile; a file that is missing is no file to point at.
  const fileOf = (start: string) => gate.findings.find((f: { message: string }) => f.message.startsWith(start)).file;
  expect(fileOf("task acceptance")).toBe(path.join(dir, "Taskfile.yml"));
  expect(fileOf("skeleton.lock is missing")).toBeNull();
});

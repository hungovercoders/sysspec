/** `sysspec doctor`: what it finds on a machine, what it says of a tool
 * that is missing, and how it knows the way this repository installs it. */

import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { howToInstall, misePins, missing, TOOLS } from "../src/tools.js";
import { run, Usage } from "../src/util.js";

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "cli.mjs");

let tmp: string;
let bin: string;

/** A machine with only what is put on it: node, and the stand-ins named. */
function machine(tools: Record<string, string>) {
  mkdirSync(bin, { recursive: true });
  symlinkSync(process.execPath, path.join(bin, "node"));
  for (const [name, script] of Object.entries(tools)) {
    writeFileSync(path.join(bin, name), `#!/bin/sh\n${script}\n`);
    chmodSync(path.join(bin, name), 0o755);
  }
}

function doctor(...args: string[]) {
  const res = spawnSync(process.execPath, [cli, "doctor", ...args], {
    cwd: tmp,
    encoding: "utf-8",
    env: { PATH: bin, HOME: tmp },
  });
  return { code: res.status, out: res.stdout, err: res.stderr };
}

const MISE = `[tools]
node = "24"
task = "3.52"
# uv is for datacontract-cli
uv = "0.11"
"github:oasdiff/oasdiff" = "1.29.1"

[env]
oasdiff = "not a tool"
`;

const ALL = {
  git: "echo git version 2.43.0",
  npx: "echo 10.9.0",
  oasdiff: "echo oasdiff version 1.29.1",
  uvx: "echo uvx 0.11.4",
  docker: 'case "$1" in compose) echo Docker Compose version v2.29.0;; info) echo 27.0.1;; *) echo Docker version 27.0.1, build abc;; esac',
  task: "echo 3.52.0",
};

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-doctor-"));
  bin = path.join(tmp, "bin");
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe("sysspec doctor", () => {
  test("a machine with every tool is ok, and says what each is for", () => {
    machine(ALL);
    writeFileSync(path.join(tmp, "mise.toml"), MISE);
    const res = doctor();
    expect(res.code).toBe(0);
    for (const line of ["ok       git 2.43.0", "ok       oasdiff 1.29.1", "ok       uvx 0.11.4", "ok       docker 27.0.1", "ok       task 3.52.0"]) {
      expect(res.out).toContain(line);
    }
    expect(res.out).toContain("check compat and check intent, when an OpenAPI contract changes");
    expect(res.out).toContain("This repository pins its toolchain in mise.toml");
    expect(res.out).toContain("sysspec doctor: ok - every tool is here");
  });

  test("a tool the gates need, missing, is exit 1 and says how this repository installs it", () => {
    machine({ git: ALL.git, npx: ALL.npx, uvx: ALL.uvx, docker: ALL.docker, task: ALL.task });
    writeFileSync(path.join(tmp, "mise.toml"), MISE);
    const res = doctor();
    expect(res.code).toBe(1);
    expect(res.out).toContain("MISSING  oasdiff");
    expect(res.out).toContain("-> mise.toml pins github:oasdiff/oasdiff 1.29.1: run 'mise install'");
    expect(res.err).toContain("sysspec doctor: MISSING oasdiff - the gates cannot all run without it");
  });

  test("Docker and Task are reported and do not fail it: the gates run without them", () => {
    machine({ git: ALL.git, npx: ALL.npx, oasdiff: ALL.oasdiff, uvx: ALL.uvx });
    const res = doctor();
    expect(res.code).toBe(0);
    expect(res.out).toContain("missing  docker");
    // Docker is never mise's to install, whatever the repository pins.
    expect(res.out).toContain("-> install Docker Desktop, or Docker Engine with the compose plugin");
    expect(res.out).not.toContain("mise install");
    expect(res.out).toContain("This repository has no mise.toml");
    expect(res.out).toContain("sysspec doctor: ok - every gate can run; docker and task are missing, for the commands named above");
  });

  test("a tool that is there and not as pinned, or half there, is noted", () => {
    machine({
      ...ALL,
      oasdiff: "echo oasdiff version 1.20.0",
      docker: 'case "$1" in compose) exit 1;; *) echo Docker version 27.0.1;; esac',
    });
    writeFileSync(path.join(tmp, "mise.toml"), MISE);
    const res = doctor();
    expect(res.code).toBe(0);
    expect(res.out).toContain("note: mise.toml pins 1.29.1; 'mise install' brings that one");
    expect(res.out).toContain("note: 'docker compose' does not answer: the Microcks stack needs the compose plugin");
    // A pin of 0.11 is met by 0.11.4, and 3.52 by 3.52.0.
    expect(res.out.match(/mise install' brings that one/g)!.length).toBe(
      process.versions.node.startsWith("24.") ? 1 : 2,
    );
  });

  test("a daemon that is not running is said before mocks up finds out", () => {
    machine({ ...ALL, docker: 'case "$1" in compose) echo v2;; info) exit 1;; *) echo Docker version 27.0.1;; esac' });
    expect(doctor().out).toContain("note: the Docker daemon does not answer ('docker info'): start it before mocks up");
  });

  test("--format json is the same answer for a script", () => {
    machine({ git: ALL.git });
    writeFileSync(path.join(tmp, "mise.toml"), MISE);
    const res = doctor("--format", "json");
    expect(res.code).toBe(1);
    const report = JSON.parse(res.out);
    expect(report.verdict).toBe("missing");
    expect(report.missing).toEqual(["npx", "oasdiff", "uvx"]);
    expect(report.optional_missing).toEqual(["docker", "task"]);
    expect(report.mise_file).toBe("mise.toml");
    expect(report.tools.map((t: { name: string }) => t.name)).toEqual(["node", "git", "npx", "oasdiff", "uvx", "docker", "task"]);
    expect(report.tools.find((t: { name: string }) => t.name === "oasdiff")).toMatchObject({
      found: false,
      version: null,
      required: true,
      pinned: "1.29.1",
      install: "mise.toml pins github:oasdiff/oasdiff 1.29.1: run 'mise install'",
    });
    expect(report.tools.find((t: { name: string }) => t.name === "git")).toMatchObject({ found: true, version: "2.43.0" });
    expect(doctor("--format", "yaml").code).toBe(2);
    expect(doctor("extra").code).toBe(2);
  });
});

describe("how a repository installs a tool", () => {
  test("mise.toml's [tools] table is read, and nothing else in it", () => {
    writeFileSync(path.join(tmp, "mise.toml"), MISE);
    const mise = misePins(tmp)!;
    expect(mise.file).toBe("mise.toml");
    expect(Object.fromEntries(mise.pins)).toEqual({ node: "24", task: "3.52", uv: "0.11", "github:oasdiff/oasdiff": "1.29.1" });
  });

  test(".tool-versions is read where there is no mise.toml", () => {
    writeFileSync(path.join(tmp, ".tool-versions"), "nodejs 22.1.0\noasdiff 1.29.1 # pinned\n");
    expect(Object.fromEntries(misePins(tmp)!.pins)).toEqual({ nodejs: "22.1.0", oasdiff: "1.29.1" });
    expect(howToInstall(TOOLS.find((t) => t.name === "oasdiff")!, tmp)).toBe(".tool-versions pins oasdiff 1.29.1: run 'mise install'");
  });

  test("a tool the repository does not pin is installed its own way", () => {
    expect(misePins(tmp)).toBeNull();
    expect(howToInstall(TOOLS.find((t) => t.name === "oasdiff")!, tmp)).toBe(
      "install oasdiff: https://github.com/oasdiff/oasdiff#installation",
    );
    // The advice used to be 'mise install' for everything, Docker included.
    writeFileSync(path.join(tmp, "mise.toml"), MISE);
    expect(missing("docker", tmp)).toContain("install Docker Desktop");
    expect(missing("docker", tmp)).not.toContain("mise install'");
    expect(missing("docker", tmp)).toContain("'sysspec doctor' lists every tool");
  });

  test("a command that finds a tool missing could not run, and says where to look", () => {
    let thrown: unknown;
    try {
      run(["sysspec-no-such-tool"]);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(Usage);
    expect((thrown as Usage).code).toBe(2);
    expect((thrown as Usage).message).toContain("'sysspec-no-such-tool' is not installed or not on PATH");
    expect((thrown as Usage).message).toContain("'sysspec doctor'");
  });
});

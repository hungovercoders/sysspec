/** Dispatch through main(): help and version exit 0, stray arguments and
 * unknown subcommands are errors, and typo'd mocks subcommands leave no
 * .sysspec/ behind. */

import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { main } from "../src/cli.js";
import { ownVersion } from "../src/scaffold.js";

let out: string[];
let cwd: string;
let tmp: string;

beforeEach(() => {
  out = [];
  vi.spyOn(console, "log").mockImplementation((m) => out.push(String(m)));
  vi.spyOn(console, "error").mockImplementation((m) => out.push(String(m)));
  cwd = process.cwd();
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-cli-"));
  process.chdir(tmp);
});

afterEach(() => {
  process.chdir(cwd);
  rmSync(tmp, { recursive: true, force: true });
  vi.restoreAllMocks();
});

test("--help and no arguments print usage and exit 0", async () => {
  expect(await main(["--help"])).toBe(0);
  expect(out.join("\n")).toContain("usage: sysspec <command>");
  out.length = 0;
  expect(await main([])).toBe(0);
  expect(out.join("\n")).toContain("usage: sysspec <command>");
});

test("<command> --help prints that command's flags", async () => {
  expect(await main(["lint", "specs", "--help"])).toBe(0);
  expect(out.join("\n")).toContain("usage: sysspec lint");
  expect(out.join("\n")).toContain("--service <name,...>");
  expect(out.join("\n")).toContain("--changed");
  out.length = 0;
  expect(await main(["check", "-h"])).toBe(0);
  expect(out.join("\n")).toContain("--allow-missing-base");
});

test("--version prints the package version", async () => {
  expect(await main(["--version"])).toBe(0);
  expect(out).toEqual([ownVersion()]);
});

test("a stray positional argument is an error, with a hint", async () => {
  await expect(main(["lint", "specs", "orders"])).rejects.toThrow(
    "sysspec lint specs: unexpected argument 'orders' - did you mean --service?",
  );
});

test("an unknown subcommand prints the command's help and exits 2", async () => {
  expect(await main(["lint", "everything"])).toBe(2);
  expect(out.join("\n")).toContain("usage: sysspec lint");
});

test("an unknown mocks subcommand does not materialize .sysspec/", async () => {
  expect(await main(["mocks", "nope"])).toBe(2);
  expect(existsSync(path.join(tmp, ".sysspec"))).toBe(false);
});

test("a missing external tool is a setup message, not a stack trace", async () => {
  const { run, Exit } = await import("../src/util.js");
  expect(() => run(["sysspec-no-such-tool-xyz"])).toThrow(Exit);
  // How to install it is the repository's to say (test/doctor.test.ts);
  // a tool sysspec does not know gets no advice about mise.
  expect(() => run(["sysspec-no-such-tool-xyz"])).toThrow(/not installed or not on PATH - install it and put it on PATH\. 'sysspec doctor'/);
});

test("which searches PATH in-process", async () => {
  const { which } = await import("../src/docs-gen.js");
  expect(which("node")).toMatch(/node(\.exe)?$/);
  expect(which("sysspec-no-such-tool-xyz")).toBeNull();
});

test("flags may come before the subcommand, and a presence flag keeps the next word", async () => {
  // `--allow-missing-base version` must read as a flag and the subcommand,
  // not as the flag with the value "version".
  await expect(main(["check", "--allow-missing-base", "nope"])).resolves.toBe(2);
  expect(out.join("\n")).toContain("usage: sysspec check");
  await expect(main(["lint", "--specs-dir", "specs", "specs", "extra"])).rejects.toThrow(
    "unexpected argument 'extra'",
  );
});

test("SYSSPEC_ALLOW_MISSING_BASE opts the diff gates out when the command line cannot", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  execFileSync("git", ["init", "-q", "-b", "main", "."], { cwd: tmp });
  mkdirSync(path.join(tmp, "specs", "svc"), { recursive: true });
  writeFileSync(path.join(tmp, "specs", "svc", "service.yaml"), "name: svc\nversion: 1.0.0\n");
  execFileSync("git", ["add", "-A"], { cwd: tmp });
  execFileSync("git", ["-c", "user.email=t@e.c", "-c", "user.name=t", "commit", "-qm", "base"], { cwd: tmp });
  vi.stubEnv("CI", "true");
  expect(await main(["check", "version", "--base", "origin/nope"])).toBe(2);
  vi.stubEnv("SYSSPEC_ALLOW_MISSING_BASE", "1");
  expect(await main(["check", "version", "--base", "origin/nope"])).toBe(0);
  expect(out.join("\n")).toContain("sysspec check version: SKIPPED - --allow-missing-base: nothing to diff against");
  vi.stubEnv("SYSSPEC_ALLOW_MISSING_BASE", "false");
  expect(await main(["check", "version", "--base", "origin/nope"])).toBe(2);
  // Without --base, SYSSPEC_BASE names the base.
  vi.stubEnv("SYSSPEC_BASE", "origin/elsewhere");
  expect(await main(["check", "version"])).toBe(2);
  expect(out.join("\n")).toContain("base ref 'origin/elsewhere' not found");
});

// A gate scoped to a service that does not exist checked nothing and said
// green: `check compat --service ordres` passed. Every command that takes
// --service refuses a name that is no service, the same way.
const scopedCommands: [string, string[]][] = [
  ["check compat", ["check", "compat", "--base", "main"]],
  ["check intent", ["check", "intent", "--base", "main"]],
  ["bump", ["bump", "--base", "main"]],
  ["lint manifest", ["lint", "manifest"]],
  ["lint specs", ["lint", "specs"]],
  ["lint features", ["lint", "features"]],
  ["lint datacontracts", ["lint", "datacontracts"]],
  ["mocks serve", ["mocks", "serve"]],
  ["mocks bundle", ["mocks", "bundle", "--out", "bundle.json"]],
  ["mocks test --serve", ["mocks", "test", "--serve"]],
  ["mocks test", ["mocks", "test"]],
  ["mocks load", ["mocks", "load"]],
  ["contract test", ["contract", "test"]],
];

test.each(scopedCommands)("%s refuses a --service that is no service", async (_name, argv) => {
  const { mkdirSync, writeFileSync } = await import("node:fs");
  for (const name of ["orders", "payments"]) {
    mkdirSync(path.join(tmp, "specs", name), { recursive: true });
    writeFileSync(path.join(tmp, "specs", name, "service.yaml"), `name: ${name}\nversion: 1.0.0\nartifacts: []\n`);
  }
  await expect(main([...argv, "--service", "ordres"])).rejects.toThrow(
    "no such service: 'ordres' under specs/ - did you mean orders?",
  );
});

test("--service is checked against --specs-dir, and says when nothing is there", async () => {
  await expect(main(["lint", "manifest", "--specs-dir", "elsewhere", "--service", "orders"])).rejects.toThrow(
    "no such service: 'orders' under elsewhere/ (no service.yaml found there - wrong --specs-dir?)",
  );
});

test("nearest offers only names close enough to be a slip", async () => {
  const { nearest } = await import("../src/util.js");
  expect(nearest("ordres", ["orders", "payments", "order-history"])).toEqual(["orders"]);
  expect(nearest("svc01", ["svc010", "svc011", "svc001", "svc100", "billing"])).toEqual(["svc001", "svc010", "svc011"]);
  expect(nearest("zzz", ["orders", "payments"])).toEqual([]);
});

test("a flag a command does not use is refused, not ignored", async () => {
  // evidence check reads a run record: it has no target to stand in front of.
  for (const flag of ["--base-url", "--port", "--events-url"]) {
    await expect(main(["evidence", "check", flag, "x"])).rejects.toThrow(`unknown flag ${flag}`);
  }
  await expect(main(["outline", "http", "--format", "md"])).rejects.toThrow(
    "--format is for 'outline operations'",
  );
});

test("check's help names every gate it runs", async () => {
  const spy = vi.spyOn(console, "log").mockImplementation(() => {});
  expect(await main(["check", "--help"])).toBe(0);
  const text = spy.mock.calls.flat().join("\n");
  spy.mockRestore();
  expect(text).toContain("usage: sysspec check [version|compat|intent]");
  expect(text).toContain("sysspec check surface|teams");
});

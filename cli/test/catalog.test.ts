/** `sysspec catalog build|eject`: the catalog is built from the source in
 * the package, into a directory git ignores; a suite's own docs-site/ is
 * still its own. The build itself - npm and Astro - is run by
 * `task check:init`; here it is everything around it. */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vitest";
import { catalogDir, MANAGED_DIR, OWN_DIR } from "../src/catalog.js";
import { CATALOG_SCHEMA } from "../src/docs-data.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, "..", "dist", "cli.mjs");
const source = path.join(here, "..", "templates", "init", "docs-site");

let tmp: string;
let cwd: string;

/** npm, standing in: it writes what it was asked into a log, and for a
 * build the page a build would write. */
function fakeNpm(): string {
  const bin = path.join(tmp, "bin");
  mkdirSync(bin);
  writeFileSync(
    path.join(bin, "npm"),
    `#!/bin/sh
echo "$PWD: npm $* [out=$DOCS_SITE_OUT base=$DOCS_SITE_BASE telemetry=$ASTRO_TELEMETRY_DISABLED]" >> "${tmp}/npm.log"
case "$1" in
  ci|install) mkdir -p node_modules ;;
  run) [ "$2" = build ] && mkdir -p "$DOCS_SITE_OUT" && echo built > "$DOCS_SITE_OUT/index.html" ;;
esac
exit 0
`,
    { mode: 0o755 },
  );
  return bin;
}
const npmLog = () => (existsSync(path.join(tmp, "npm.log")) ? readFileSync(path.join(tmp, "npm.log"), "utf-8").trim().split("\n") : []);

function sysspec(args: string[], env: Record<string, string> = {}) {
  const res = spawnSync(process.execPath, [cli, ...args], {
    cwd: path.join(tmp, "repo"),
    encoding: "utf-8",
    env: { ...process.env, CI: "", SYSSPEC_BASE: "", PATH: `${path.join(tmp, "bin")}:${process.env.PATH}`, ...env },
  });
  return { code: res.status, out: res.stdout, err: res.stderr };
}

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-catalog-"));
  cwd = process.cwd();
  fakeNpm();
  const init = spawnSync(process.execPath, [cli, "init", path.join(tmp, "repo"), "--org", "com.acme"], { encoding: "utf-8" });
  expect(init.status, init.stderr).toBe(0);
  process.chdir(path.join(tmp, "repo"));
});
afterEach(() => {
  process.chdir(cwd);
  rmSync(tmp, { recursive: true, force: true });
});

test("the scaffold keeps no copy of the catalog, and its tasks build from the package", () => {
  expect(existsSync("docs-site")).toBe(false);
  const taskfile = readFileSync("Taskfile.yml", "utf-8");
  expect(taskfile).toContain("npx -y {{.SYSSPEC}} catalog build {{.CLI_ARGS}}");
  expect(taskfile).toContain("npx -y {{.SYSSPEC}} catalog serve {{.CLI_ARGS}}");
  expect(catalogDir(null)).toEqual({ dir: MANAGED_DIR, managed: true });
});

test("a build takes the source, installs once, writes the data and builds into --out", () => {
  const res = sysspec(["catalog", "build", "--no-change"]);
  expect(res.code, res.err).toBe(0);
  expect(res.out.trimEnd().split("\n").at(-1)).toBe("built the catalog into site/ from the source that ships with this sysspec");
  const dir = path.join(tmp, "repo", MANAGED_DIR);
  // The source, as the package has it; the file npm would not ship under its own name.
  expect(readFileSync(path.join(dir, "astro.config.mjs"), "utf-8")).toBe(readFileSync(path.join(source, "astro.config.mjs"), "utf-8"));
  expect(existsSync(path.join(dir, ".gitignore"))).toBe(true);
  expect(existsSync(path.join(dir, "gitignore"))).toBe(false);
  // The data, with its schema.
  expect(JSON.parse(readFileSync(path.join(dir, "src", "data", "specs.json"), "utf-8")).schema).toBe(CATALOG_SCHEMA);
  expect(npmLog().filter((l) => !l.includes("npm --version"))).toEqual([
    `${dir}: npm ci --no-audit --no-fund [out= base= telemetry=]`,
    `${dir}: npm run build [out=${path.join(tmp, "repo", "site")} base= telemetry=1]`,
  ]);
  // Nothing of it is the suite's to commit.
  const ignored = spawnSync("git", ["init", "-q", "."], { cwd: path.join(tmp, "repo") });
  expect(ignored.status).toBe(0);
  const status = spawnSync("git", ["status", "--porcelain", "--", ".sysspec", "site"], { cwd: path.join(tmp, "repo"), encoding: "utf-8" });
  expect(status.stdout).toBe("");
});

test("a second build installs nothing, and a changed source is taken again with what was installed kept", () => {
  expect(sysspec(["catalog", "build", "--no-change", "--out", "public", "--base-path", "/acme"]).code).toBe(0);
  expect(existsSync("public/index.html")).toBe(true);
  expect(npmLog().at(-1)).toContain(`[out=${path.join(tmp, "repo", "public")} base=/acme telemetry=1]`);
  const before = npmLog().filter((l) => l.includes("npm ci")).length;
  expect(before).toBe(1);

  // A file that is not the package's: gone at the next sync. node_modules stays.
  const dir = path.join(tmp, "repo", MANAGED_DIR);
  writeFileSync(path.join(dir, "node_modules", "kept"), "");
  writeFileSync(path.join(dir, "stray.txt"), "");
  writeFileSync(path.join(dir, ".sysspec-source"), "another version\n");
  expect(sysspec(["catalog", "build", "--no-change"]).code).toBe(0);
  expect(existsSync(path.join(dir, "stray.txt"))).toBe(false);
  expect(existsSync(path.join(dir, "node_modules", "kept"))).toBe(true);
  expect(npmLog().filter((l) => l.includes("npm ci")).length).toBe(before);

  // A lockfile that changed is installed from.
  writeFileSync(path.join(dir, "node_modules", ".sysspec-lock"), "another lock\n");
  expect(sysspec(["catalog", "build", "--no-change"]).code).toBe(0);
  expect(npmLog().filter((l) => l.includes("npm ci")).length).toBe(before + 1);
});

test("a suite's own docs-site/ is what is built, as it always was", () => {
  const eject = sysspec(["catalog", "eject"]);
  expect(eject.code, eject.err).toBe(0);
  expect(eject.out).toContain("copied the catalog's source into docs-site/");
  expect(eject.out).toContain("it no longer changes with the sysspec version");
  expect(existsSync("docs-site/package-lock.json")).toBe(true);
  expect(existsSync("docs-site/.gitignore")).toBe(true);
  expect(readdirSync("docs-site")).not.toContain("node_modules");
  expect(catalogDir(null)).toEqual({ dir: OWN_DIR, managed: false });

  const res = sysspec(["catalog", "build", "--no-change"]);
  expect(res.code, res.err).toBe(0);
  expect(res.out).toContain("built the catalog into site/ from this suite's own docs-site/");
  expect(existsSync(MANAGED_DIR)).toBe(false);
  // Its own lockfile on a machine is npm install; in CI, npm ci.
  expect(npmLog().some((l) => l.includes("docs-site: npm install --no-audit --no-fund"))).toBe(true);
  expect(sysspec(["catalog", "build", "--no-change"], { CI: "true" }).code).toBe(0);
  expect(npmLog().some((l) => l.includes("docs-site: npm ci --no-audit --no-fund"))).toBe(true);
  // And the data commands write where the build reads.
  expect(sysspec(["catalog", "data", "--no-change"]).out).toContain("docs-site/src/data/specs.json");

  expect(sysspec(["catalog", "eject"])).toMatchObject({ code: 2, err: expect.stringContaining("docs-site is already there") });
});

test("what cannot be built says why, and is exit 2", () => {
  expect(sysspec(["catalog", "build", "--catalog-dir", "nowhere"])).toMatchObject({
    code: 2,
    err: expect.stringContaining("nowhere is not a catalog's source"),
  });
  writeFileSync(path.join(tmp, "bin", "npm"), "#!/bin/sh\n[ \"$1\" = --version ] && exit 0\necho 'npm ERR! nope' >&2\nexit 7\n", { mode: 0o755 });
  const res = sysspec(["catalog", "build", "--no-change"]);
  expect(res.code).toBe(2);
  expect(res.err).toContain("npm ERR! nope");
  expect(res.err).toContain("'npm ci --no-audit --no-fund' in .sysspec/catalog failed (exit 7)");
  expect(sysspec(["catalog", "build", "--frob"]).code).toBe(2);
});

test("the source checks the data's schema, with the number sysspec writes", () => {
  const config = readFileSync(path.join(source, "astro.config.mjs"), "utf-8");
  expect(Number(/^const SCHEMA = (\d+);$/m.exec(config)?.[1])).toBe(CATALOG_SCHEMA);
  expect(config).toContain("specs.schema !== SCHEMA");
});

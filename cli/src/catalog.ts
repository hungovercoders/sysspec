/** `sysspec catalog build|serve|eject`: the catalog, built from the
 * source that ships with this sysspec.
 *
 * The catalog is an Astro site. Its source is part of the sysspec
 * package, so a suite does not keep a copy: a build takes the source at
 * the version the suite pins, into `.sysspec/catalog` (which git
 * ignores), installs what it needs from the lockfile that ships with it,
 * writes the suite's data into it and builds. A new sysspec is a new
 * catalog, with nothing in the suite to upgrade.
 *
 * A suite with a `docs-site/` of its own - one scaffolded before this, or
 * one that took its own copy with `catalog eject` to change it - is built
 * from that, as it always was.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runData } from "./docs-data.js";
import { Exit, isFile, run, Usage } from "./util.js";

/** The suite's own copy of the catalog's source, when it keeps one. */
export const OWN_DIR = "docs-site";
/** Where the source that ships with sysspec is put to be built. */
export const MANAGED_DIR = path.join(".sysspec", "catalog");

// What a build leaves inside the source in a development checkout (the
// repository's own docs-site is a link into the package's templates).
const NOT_SOURCE = new Set(["node_modules", ".astro", path.join("src", "data"), path.join("public", "specs")]);

function shippedSource(): string {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "templates", "init", "docs-site");
}

/** The catalog's source: the directory named, the suite's own copy when
 * it has one, else the one that ships with sysspec. */
export function catalogDir(named: string | null): { dir: string; managed: boolean } {
  if (named !== null) return { dir: named, managed: path.normalize(named) === MANAGED_DIR };
  if (isFile(path.join(OWN_DIR, "package.json"))) return { dir: OWN_DIR, managed: false };
  return { dir: MANAGED_DIR, managed: true };
}

function sourceFiles(root: string, rel = ""): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const at = path.join(rel, entry.name);
    if (NOT_SOURCE.has(at)) continue;
    if (entry.isDirectory()) files.push(...sourceFiles(root, at));
    else files.push(at);
  }
  return files.sort();
}

/** What the shipped source is, as one hash: it changes when a file of it
 * does, which a version number in a development checkout would not. */
function sourceStamp(root: string): string {
  const hash = createHash("sha256");
  for (const file of sourceFiles(root)) {
    hash.update(file);
    hash.update("\0");
    hash.update(readFileSync(path.join(root, file)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

function copySource(from: string, to: string): void {
  for (const file of sourceFiles(from)) {
    // A file npm would leave out of the package under its own name.
    const out = path.join(to, path.dirname(file), path.basename(file) === "gitignore" ? ".gitignore" : path.basename(file));
    mkdirSync(path.dirname(out), { recursive: true });
    cpSync(path.join(from, file), out);
  }
}

/** Bring `.sysspec/catalog` to the source this sysspec ships. What was
 * installed is kept; everything else is the package's, and replaced. */
function sync(dir: string): void {
  const from = shippedSource();
  if (!isFile(path.join(from, "package.json"))) {
    throw new Exit(`sysspec catalog: the catalog's source is not in this installation (${from})`, 2);
  }
  const stamp = sourceStamp(from);
  const stampFile = path.join(dir, ".sysspec-source");
  if (isFile(stampFile) && readFileSync(stampFile, "utf-8").trim() === stamp) return;
  if (existsSync(dir)) {
    for (const entry of readdirSync(dir)) {
      if (entry !== "node_modules") rmSync(path.join(dir, entry), { recursive: true, force: true });
    }
  }
  mkdirSync(dir, { recursive: true });
  copySource(from, dir);
  writeFileSync(stampFile, stamp + "\n");
}

function npm(dir: string, args: string[], usage: string, env: NodeJS.ProcessEnv = process.env): void {
  // A machine without npm is told so, as for any other tool.
  run(["npm", "--version"]);
  // What npm and the build print is theirs, and goes to stderr: stdout
  // stays this command's own.
  const res = spawnSync("npm", args, { cwd: dir, stdio: ["inherit", 2, "inherit"], env });
  if (res.status !== 0) {
    throw new Exit(`${usage}: 'npm ${args.join(" ")}' in ${dir} failed${res.status === null ? "" : ` (exit ${res.status})`}`, 2);
  }
}

/** The packages the catalog is built with, as its lockfile has them. */
function install(dir: string, managed: boolean, usage: string): void {
  if (!managed) {
    // The suite's own copy: its lockfile in CI, whatever it resolves to on
    // a machine where someone may be changing it.
    npm(dir, [process.env.CI ? "ci" : "install", "--no-audit", "--no-fund"], usage);
    return;
  }
  const lock = createHash("sha256").update(readFileSync(path.join(dir, "package-lock.json"))).digest("hex");
  const stampFile = path.join(dir, "node_modules", ".sysspec-lock");
  if (isFile(stampFile) && readFileSync(stampFile, "utf-8").trim() === lock) return;
  console.error(`${usage}: installing the catalog's packages into ${dir} (once for each sysspec version)`);
  npm(dir, ["ci", "--no-audit", "--no-fund"], usage);
  writeFileSync(stampFile, lock + "\n");
}

export interface CatalogOptions {
  /** `--catalog-dir`: the source to build, when it is not the default. */
  catalogDir: string | null;
  mocksDir: string;
  /** The ref the catalog's "This change" page is read against. */
  base: string | null;
  /** Where the built site goes. */
  out: string;
  /** The path the site is served under, when it is not the host's root. */
  basePath: string | null;
}

function prepare(specsDir: string, opts: CatalogOptions, usage: string): string {
  const { dir, managed } = catalogDir(opts.catalogDir);
  if (managed) sync(dir);
  else if (!isFile(path.join(dir, "package.json"))) {
    throw new Usage(`${usage}: ${dir} is not a catalog's source - there is no package.json in it`);
  }
  install(dir, managed, usage);
  const code = runData(specsDir, dir, opts.mocksDir, opts.base);
  if (code !== 0) throw new Exit(`${usage}: the catalog's data could not be written`, code);
  return dir;
}

const siteEnv = (opts: CatalogOptions): NodeJS.ProcessEnv => ({
  // A build of someone's specs tells nobody else that it ran.
  ASTRO_TELEMETRY_DISABLED: "1",
  ...process.env,
  DOCS_SITE_OUT: path.resolve(opts.out),
  ...(opts.basePath !== null ? { DOCS_SITE_BASE: opts.basePath } : {}),
});

/** `sysspec catalog build`: the site, into `--out`. */
export function runCatalogBuild(specsDir: string, opts: CatalogOptions): number {
  const usage = "sysspec catalog build";
  const dir = prepare(specsDir, opts, usage);
  npm(dir, ["run", "build"], usage, siteEnv(opts));
  const out = path.relative(process.cwd(), path.resolve(opts.out)) || ".";
  if (!isFile(path.join(out, "index.html"))) throw new Exit(`${usage}: the build wrote no ${path.join(out, "index.html")}`, 2);
  console.log(`built the catalog into ${out}/ from ${dir === OWN_DIR ? "this suite's own docs-site/" : dir === MANAGED_DIR ? "the source that ships with this sysspec" : dir}`);
  return 0;
}

/** `sysspec catalog serve`: the site on this machine, rebuilt as its
 * source changes. The data is written once: run it again after a spec
 * changes. */
export function runCatalogServe(specsDir: string, opts: CatalogOptions): number {
  const usage = "sysspec catalog serve";
  const dir = prepare(specsDir, opts, usage);
  run(["npm", "--version"]);
  const res = spawnSync("npm", ["run", "dev"], { cwd: dir, stdio: "inherit", env: siteEnv(opts) });
  // Stopped with Ctrl-C is how it ends.
  return res.status === null || res.status === 130 ? 0 : res.status;
}

/** `sysspec catalog eject`: the suite takes its own copy of the source,
 * to change it. From then on it is the suite's to keep up to date. */
export function runCatalogEject(named: string | null): number {
  const usage = "sysspec catalog eject";
  const to = named ?? OWN_DIR;
  if (existsSync(to) && (!statSync(to).isDirectory() || readdirSync(to).length)) {
    throw new Usage(`${usage}: ${to} is already there - it is this suite's own copy; remove it to take a new one`);
  }
  copySource(shippedSource(), to);
  // A suite that had one is used to its lockfile being Renovate's.
  if (existsSync(path.join(to, "gitignore"))) renameSync(path.join(to, "gitignore"), path.join(to, ".gitignore"));
  console.log(`copied the catalog's source into ${to}/ (${sourceFiles(to).length} files).`);
  console.log(
    to === OWN_DIR
      ? "From now on 'sysspec catalog build' builds from it, and it no longer changes with the sysspec version:\n" +
          "it is yours to keep in step. Remove it to go back to the source that ships with sysspec."
      : `Build from it with 'sysspec catalog build --catalog-dir ${to}'.`,
  );
  return 0;
}

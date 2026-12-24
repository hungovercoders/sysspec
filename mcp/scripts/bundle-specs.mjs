#!/usr/bin/env node
// Bake a spec tree into src/generated/specs-bundle.json for spec sources
// that have no filesystem (the Cloudflare Worker adapter, or any other
// bundled deployment). Only declared artifacts are included, preserving
// the server's "an undeclared file is not reachable" property at build
// time. Raw YAML text is stored, not parsed docs, so bundled and
// filesystem sources share one parse path at runtime.
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const here = path.dirname(fileURLToPath(import.meta.url));
const specsDir = path.resolve(process.env.SPECS_DIR ?? path.join(here, "..", "..", "specs"));
// SPECS_BUNDLE_OUT writes it elsewhere: a test's own suite, beside the
// bundle the build reads.
const outFile = path.resolve(process.env.SPECS_BUNDLE_OUT ?? path.join(here, "..", "src", "generated", "specs-bundle.json"));

const services = [];
const dirs = (await fs.readdir(specsDir, { withFileTypes: true }))
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();
for (const dir of dirs) {
  const manifestPath = path.join(specsDir, dir, "service.yaml");
  let manifestYaml;
  try {
    manifestYaml = await fs.readFile(manifestPath, "utf-8");
  } catch {
    continue;
  }
  const manifest = parse(manifestYaml) ?? {};
  const files = {};
  for (const artifact of manifest.artifacts ?? []) {
    const candidate = path.resolve(specsDir, dir, artifact.path);
    if (!candidate.startsWith(path.join(specsDir, dir) + path.sep)) continue;
    try {
      files[artifact.path] = await fs.readFile(candidate, "utf-8");
    } catch {
      // Declared but missing: the server reports that per-read at runtime.
    }
  }
  services.push({ dir, manifestYaml, files });
}

let systemYaml = null;
try {
  systemYaml = await fs.readFile(path.join(specsDir, "system.yaml"), "utf-8");
} catch {
  // No suite manifest: get_system reports that rather than failing.
}

let teamsYaml = null;
try {
  teamsYaml = await fs.readFile(path.join(specsDir, "teams.yaml"), "utf-8");
} catch {
  // No teams file: owners are then bare names, and the tools say so.
}

let domainsYaml = null;
try {
  domainsYaml = await fs.readFile(path.join(specsDir, "domains.yaml"), "utf-8");
} catch {
  // No domains file: a service's domain is then a label, and the tools say so.
}

// A domain's concepts file, by domain; none is no key at all.
const conceptsYaml = {};
try {
  for (const f of (await fs.readdir(path.join(specsDir, "concepts"))).filter((f) => /\.ya?ml$/.test(f)).sort()) {
    conceptsYaml[f.replace(/\.ya?ml$/, "")] = await fs.readFile(path.join(specsDir, "concepts", f), "utf-8");
  }
} catch {
  // No concepts.
}

// Clients: directories holding a client.yaml and no contracts of their own.
const clients = [];
for (const entry of (await fs.readdir(specsDir, { withFileTypes: true })).filter((e) => e.isDirectory()).sort((a, b) => (a.name < b.name ? -1 : 1))) {
  try {
    const manifestYaml = await fs.readFile(path.join(specsDir, entry.name, "client.yaml"), "utf-8");
    // Its journeys: the feature files under its features/.
    const files = {};
    try {
      for (const f of (await fs.readdir(path.join(specsDir, entry.name, "features"))).filter((f) => f.endsWith(".feature")).sort()) {
        files[`features/${f}`] = await fs.readFile(path.join(specsDir, entry.name, "features", f), "utf-8");
      }
    } catch {
      // No journeys.
    }
    clients.push({ dir: entry.name, manifestYaml, files });
  } catch {
    // Not a client.
  }
}

// External systems: directories holding an external.yaml.
const externals = [];
for (const entry of (await fs.readdir(specsDir, { withFileTypes: true })).filter((e) => e.isDirectory()).sort((a, b) => (a.name < b.name ? -1 : 1))) {
  try {
    externals.push({ dir: entry.name, manifestYaml: await fs.readFile(path.join(specsDir, entry.name, "external.yaml"), "utf-8") });
  } catch {
    // Not an external system.
  }
}

// What the bundle is built from, so that the server can say what it
// serves. A token in an https remote is left out.
const at = (...args) => {
  try {
    return execFileSync("git", ["-C", specsDir, ...args], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
  } catch {
    return null;
  }
};
const commit = at("rev-parse", "HEAD");
const remote = commit ? at("remote", "get-url", "origin") : null;
const ref = commit ? at("symbolic-ref", "--short", "-q", "HEAD") : null;
const builtFrom = commit
  ? {
      ...(remote ? { repository: remote.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, "$1") } : {}),
      commit,
      ...(ref ? { ref } : {}),
    }
  : null;

// Write-then-rename: a rename within one directory is atomic, so a reader
// running alongside (parallel test files, a build) sees the old bundle or
// the new one, never a half-written file.
await fs.mkdir(path.dirname(outFile), { recursive: true });
const tmpFile = `${outFile}.${process.pid}.tmp`;
try {
  await fs.writeFile(tmpFile, JSON.stringify({
      services,
      systemYaml,
      teamsYaml,
      domainsYaml,
      ...(Object.keys(conceptsYaml).length ? { conceptsYaml } : {}),
      clients,
      ...(externals.length ? { externals } : {}),
      ...(builtFrom ? { builtFrom } : {}),
    }));
  // Windows refuses to replace a file another process has open (EPERM /
  // EBUSY) - a parallel reader, briefly. Retry before giving up.
  for (let attempt = 1; ; attempt++) {
    try {
      await fs.rename(tmpFile, outFile);
      break;
    } catch (err) {
      if (attempt >= 5 || !["EPERM", "EBUSY", "EACCES"].includes(err.code)) throw err;
      await new Promise((r) => setTimeout(r, 50 * attempt));
    }
  }
} catch (err) {
  // Never leave a stray temp file next to the bundle.
  await fs.rm(tmpFile, { force: true });
  throw err;
}
console.error(`bundled ${services.length} service(s) from ${specsDir} -> ${outFile}`);

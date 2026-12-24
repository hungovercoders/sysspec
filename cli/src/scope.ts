/** What a command is scoped to: every service, or the ones named.
 *
 * One scope, read the same way by every lint and gate: `--service a,b`,
 * `--domain`, `--team` and `--changed`, each narrowing the last. The
 * names are the directories under the specs root, a service's or a
 * client's. A name that matches nothing is refused: a gate scoped to
 * nothing checks nothing, and says green. */

import path from "node:path";
import type { Args } from "./args.js";
import { CLIENT_FILE, clientDirs } from "./clients.js";
import { EXTERNAL_FILE, externalDirs } from "./externals.js";
import { loadDomains } from "./domains.js";
import { loadTeams } from "./teams.js";
import { changedSince, Exit, loadYaml, mergeBase, nearest, run, scopedService, serviceDirs, splitLines, Usage } from "./util.js";

/** null is everything; a list is those services and clients, and may be empty. */
export type Scope = string[] | null;

/** A scope from what a function was handed: one name, a list, or nothing. */
export function asScope(only: string | readonly string[] | null | undefined): Scope {
  if (only === null || only === undefined || only === "") return null;
  return typeof only === "string" ? [only] : [...only];
}

export function inScope(scope: Scope, name: string): boolean {
  return scope === null || scope.includes(name);
}

/** The scope as a message names it. */
export function scopeLabel(scope: Scope): string {
  return scope === null ? "*" : scope.join(", ");
}

/** The flags that scope a command, for `args.only`. */
export const SCOPE_FLAGS = ["service", "domain", "team"] as const;
export const CHANGED_FLAGS = ["changed", "base"] as const;

/** The files beside the specs that every lint reads: a change to one is a change to every service. */
const SUITE_FILES = [".spectral.yaml", ".spectral-datacontracts.yaml", ".gherkin-lintrc"];

interface Member {
  name: string;
  owner: string;
  domain: string;
}

function members(specsDir: string): Member[] {
  const read = (dir: string, file: string): Member => {
    let m: Record<string, unknown> = {};
    try {
      m = (loadYaml(path.join(dir, file)) ?? {}) as Record<string, unknown>;
    } catch {
      // Not YAML: the lint reports it; it has no owner or domain to match.
    }
    return { name: path.basename(dir), owner: String(m.owner ?? ""), domain: String(m.domain ?? "") };
  };
  return [
    ...serviceDirs(specsDir).map((d) => read(d, "service.yaml")),
    ...clientDirs(specsDir).map((d) => read(d, CLIENT_FILE)),
    // An external system has an owner and no domain.
    ...externalDirs(specsDir).map((d) => read(d, EXTERNAL_FILE)),
  ];
}

function noSuch(kind: string, given: string, known: string[], specsDir: string): Exit {
  const near = nearest(given, known);
  const hint = near.length ? ` - did you mean ${near.join(" or ")}?` : known.length ? ` (there: ${known.slice(0, 8).join(", ")}${known.length > 8 ? ", ..." : ""})` : "";
  return new Usage(`no such ${kind}: '${given}' under ${specsDir}/${hint}`);
}

/** What differs from the base, as a scope: the services and clients
 * with a changed file. null (everything) where a change is not one
 * service's: a suite-wide file, a ruleset, a service removed - or where
 * there is no base to compare with. */
export function changedScope(specsDir: string, base: string, mocksDir = "mocks"): { scope: Scope; why: string } {
  const mb = mergeBase(base);
  if (mb === null) return { scope: null, why: `no history in common with ${base}: everything` };
  const untracked = run(["git", "ls-files", "--others", "--exclude-standard", "--", specsDir, mocksDir, ...SUITE_FILES]);
  const files = [...changedSince(mb), ...(untracked.status === 0 ? splitLines(untracked.stdout) : [])];
  const known = new Set([...serviceDirs(specsDir), ...clientDirs(specsDir), ...externalDirs(specsDir)].map((d) => path.basename(d)));
  const below = (root: string, file: string): string[] | null => {
    const rel = path.posix.relative(path.posix.normalize(root), path.posix.normalize(file));
    return rel === "" || rel.startsWith("../") ? null : rel.split("/");
  };
  const names = new Set<string>();
  for (const file of files) {
    if (SUITE_FILES.includes(file)) return { scope: null, why: `${file} changed: everything` };
    const spec = below(specsDir, file);
    if (spec) {
      // A file of the suite's own, or of a directory that is no longer a service.
      if (spec.length === 1 || !known.has(spec[0])) return { scope: null, why: `${file} changed: everything` };
      names.add(spec[0]);
      continue;
    }
    // A service's mock examples: mocks/<service>.<kind>.examples.yaml, or a directory of its own.
    const mock = below(mocksDir, file);
    const owner = mock ? (mock.length > 1 ? mock[0] : mock[0].split(".")[0]) : "";
    if (known.has(owner)) names.add(owner);
  }
  // A changed external system reaches the services that use it: those
  // that call it, and those that consume a channel no service produces
  // (what it sends, or sent until this change).
  const outside = externalDirs(specsDir).map((d) => path.basename(d)).filter((n) => names.has(n));
  if (outside.length) {
    const manifests = serviceDirs(specsDir).map((dir) => {
      let m: Record<string, unknown> = {};
      try {
        m = (loadYaml(path.join(dir, "service.yaml")) ?? {}) as Record<string, unknown>;
      } catch {
        // Not YAML: the lint reports it.
      }
      return { name: path.basename(dir), m };
    });
    const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    const produced = new Set(manifests.flatMap(({ m }) => strings(m.produces)));
    for (const { name, m } of manifests) {
      const calls = Array.isArray(m.calls) ? (m.calls as Record<string, unknown>[]) : [];
      if (calls.some((c) => c && outside.includes(String(c.external))) || strings(m.consumes).some((a) => !produced.has(a))) names.add(name);
    }
  }
  const scope = [...names].sort();
  return { scope, why: scope.length ? `changed against ${base}: ${scope.join(", ")}` : `nothing under ${specsDir}/ differs from ${base}` };
}

/** The scope a command line asks for. `changed` is for the commands
 * that take `--changed`; `clients` for those that hold clients too. */
export function scopeFrom(args: Args, specsDir: string, opts: { changed?: boolean; base?: string; mocksDir?: string } = {}): Scope {
  let scope: Scope = null;
  const narrow = (names: string[]): void => {
    scope = scope === null ? names : scope.filter((n) => names.includes(n));
  };
  const service = args.get("service");
  if (service !== null && service !== undefined) {
    const names = service.split(",").map((s) => s.trim()).filter(Boolean);
    if (!names.length) throw new Usage("--service takes a service's name, or several with commas between");
    narrow(names.map((n) => scopedService(specsDir, n)!));
  }
  const domain = args.get("domain");
  const team = args.get("team");
  if ((domain !== null && domain !== undefined) || (team !== null && team !== undefined)) {
    const all = members(specsDir);
    if (domain !== null && domain !== undefined) {
      // A domain is named by its name, or by the title its services show.
      const declared = loadDomains(specsDir);
      const named = declared.find((d) => d.name === domain || d.title === domain);
      const wanted = named ? [named.name, named.title] : [domain];
      const found = all.filter((m) => wanted.includes(m.domain)).map((m) => m.name);
      if (!found.length && !named) {
        throw noSuch("domain", domain, [...new Set([...declared.map((d) => d.name), ...all.map((m) => m.domain).filter(Boolean)])].sort(), specsDir);
      }
      narrow(found);
    }
    if (team !== null && team !== undefined) {
      const found = all.filter((m) => m.owner === team).map((m) => m.name);
      if (!found.length && !loadTeams(specsDir).some((t) => t.name === team)) {
        throw noSuch("team", team, [...new Set([...loadTeams(specsDir).map((t) => t.name), ...all.map((m) => m.owner).filter(Boolean)])].sort(), specsDir);
      }
      narrow(found);
    }
  }
  if (opts.changed && args.bool("changed")) {
    const { scope: changed, why } = changedScope(specsDir, opts.base ?? "origin/main", opts.mocksDir);
    console.log(why);
    if (changed !== null) narrow(changed);
  }
  return scope;
}

/** A scope with nothing in it: say so, and that is a pass. */
export function nothingInScope(scope: Scope, what: string): boolean {
  if (scope === null || scope.length > 0) return false;
  console.log(`nothing in scope: no ${what}`);
  return true;
}

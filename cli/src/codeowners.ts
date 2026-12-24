/** `sysspec codeowners`: GitHub's CODEOWNERS, written from the manifests.
 *
 * Every service, client and domain names the team that owns it, and
 * `teams.yaml` can name each team's GitHub team. That is who must
 * approve a change to a contract - and until it is in CODEOWNERS, with
 * "require review from Code Owners" on the branch, anyone can approve a
 * change to anyone's contract. A hand-kept file drifts from the
 * manifests the first time a service changes hands, so this one is
 * derived, and `--check` fails when the committed file is not what the
 * manifests say.
 *
 * It owns a marked block and leaves the rest of the file alone: a
 * repository has code and workflows whose owners no manifest names.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CLIENT_FILE, clientDirs } from "./clients.js";
import { CONCEPTS_DIR, conceptFiles } from "./concepts.js";
import { DOMAINS_FILE } from "./domains.js";
import { EXTERNAL_FILE, externalDirs } from "./externals.js";
import { TEAMS_FILE } from "./teams.js";
import { pass, refuse } from "./findings.js";
import { Exit, git, isFile, lineHolding, loadYaml, serviceDirs } from "./util.js";

const GATE = "codeowners";

type Dict = Record<string, any>;

export const START = "# sysspec:codeowners:start";
export const END = "# sysspec:codeowners:end";

const HEADER = [
  START,
  "# Written by `sysspec codeowners` from the manifests under the specs root:",
  "# who owns each service, client, domain and external system, and each",
  "# team's GitHub team.",
  "# Change an owner there and run it again; what is between these two",
  "# markers is replaced. Lines outside them are yours.",
];

export interface Owned {
  /** The CODEOWNERS pattern, from the repository's top. */
  pattern: string;
  /** `@org/team-slug`. */
  owner: string;
  /** What the pattern is, for the comment above a group. */
  what: "suite" | "concepts" | "service" | "client" | "external";
}

export interface Codeowners {
  rules: Owned[];
  /** Left out, and why: an owner with no GitHub team to name. */
  warnings: string[];
  /** Under `strict_ownership`, the same are problems. */
  strict: boolean;
}

function read(file: string): Dict {
  if (!isFile(file)) return {};
  try {
    const doc = loadYaml(file);
    return doc && typeof doc === "object" && !Array.isArray(doc) ? (doc as Dict) : {};
  } catch {
    return {}; // lint manifest reports a file that is not YAML
  }
}

/** A path as CODEOWNERS wants it: from the top, forward slashes, spaces
 * escaped. */
function pattern(top: string, target: string, directory: boolean): string {
  const rel = path.relative(top, path.resolve(target)).split(path.sep).join("/");
  return "/" + rel.replace(/ /g, "\\ ") + (directory ? "/" : "");
}

/** The rules the manifests give, least specific first: in CODEOWNERS the
 * last pattern that matches a file is the one that counts. */
export function codeowners(specsDir: string, mocksDir: string, top: string): Codeowners {
  const teams = read(path.join(specsDir, TEAMS_FILE));
  if (!Array.isArray(teams.teams)) {
    throw new Exit(
      `sysspec codeowners: ${path.join(specsDir, TEAMS_FILE)} declares no teams - ` +
        "an owner is a team there, with its GitHub team as github: <org>/<team-slug>",
    );
  }
  const handle = new Map<string, string | null>();
  for (const t of teams.teams as Dict[]) {
    if (typeof t?.name !== "string") continue;
    handle.set(t.name, typeof t.github === "string" && t.github.includes("/") ? `@${t.github}` : null);
  }
  const rules: Owned[] = [];
  const warnings: string[] = [];
  const add = (what: Owned["what"], label: string, owner: unknown, patterns: string[]) => {
    if (typeof owner !== "string" || !owner.trim()) {
      warnings.push(`${label} names no owner - left out`);
      return;
    }
    if (!handle.has(owner)) {
      warnings.push(`${label} is owned by '${owner}', which is not a team in ${TEAMS_FILE} - left out`);
      return;
    }
    const at = handle.get(owner);
    if (!at) {
      warnings.push(`${label} is owned by '${owner}', which names no GitHub team (github: <org>/<team-slug>) - left out`);
      return;
    }
    for (const p of patterns) rules.push({ pattern: p, owner: at, what });
  };

  // The suite's own files: everything under the specs root that no more
  // specific rule below takes.
  const system = read(path.join(specsDir, "system.yaml"));
  if (system.owner !== undefined) {
    add("suite", `the suite (${path.join(specsDir, "system.yaml")})`, system.owner, [pattern(top, specsDir, true)]);
  }
  // A domain's language is its owner's.
  const domains = read(path.join(specsDir, DOMAINS_FILE));
  const domainOwner = new Map<string, unknown>(
    (Array.isArray(domains.domains) ? (domains.domains as Dict[]) : [])
      .filter((d) => typeof d?.name === "string")
      .map((d) => [d.name as string, d.owner]),
  );
  for (const [domain, file] of [...conceptFiles(specsDir)].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!domainOwner.has(domain)) {
      warnings.push(`${path.join(CONCEPTS_DIR, path.basename(file))} is for '${domain}', which is not a domain in ${DOMAINS_FILE} - left out`);
      continue;
    }
    add("concepts", `the concepts of domain '${domain}'`, domainOwner.get(domain), [pattern(top, file, false)]);
  }
  // A service: its folder, and its mock examples beside the specs.
  const hasMocks = existsSync(mocksDir);
  for (const dir of serviceDirs(specsDir)) {
    const name = path.basename(dir);
    const patterns = [pattern(top, dir, true)];
    if (hasMocks) patterns.push(pattern(top, path.join(mocksDir, name), false) + ".*");
    add("service", `service '${name}'`, read(path.join(dir, "service.yaml")).owner, patterns);
  }
  for (const dir of clientDirs(specsDir)) {
    add("client", `client '${path.basename(dir)}'`, read(path.join(dir, CLIENT_FILE)).owner, [pattern(top, dir, true)]);
  }
  // What the suite says of a system outside it is the say of the team
  // that manages the relationship.
  for (const dir of externalDirs(specsDir)) {
    add("external", `external system '${path.basename(dir)}'`, read(path.join(dir, EXTERNAL_FILE)).owner, [pattern(top, dir, true)]);
  }
  return { rules, warnings, strict: domains.strict_ownership === true };
}

const TITLES: Record<Owned["what"], string> = {
  suite: "The suite's own files, and anything below that no later line takes",
  concepts: "A domain's concepts, to the domain's owner",
  service: "A service's specs and its mock examples, to the service's owner",
  client: "A client's manifest and journeys, to the client's owner",
  external: "What is declared of an external system, to the team that manages the relationship",
};

/** The block, markers included. */
export function block(rules: Owned[]): string {
  const width = Math.max(...rules.map((r) => r.pattern.length));
  const lines = [...HEADER];
  for (const what of ["suite", "concepts", "service", "client", "external"] as const) {
    const group = rules.filter((r) => r.what === what);
    if (!group.length) continue;
    lines.push("", `# ${TITLES[what]}`);
    for (const r of group) lines.push(`${r.pattern.padEnd(width)}  ${r.owner}`);
  }
  lines.push(END);
  return lines.join("\n");
}

/** The block a file holds, or null when it holds none. */
export function blockIn(text: string): string | null {
  const from = text.indexOf(START);
  const to = text.indexOf(END);
  return from === -1 || to < from ? null : text.slice(from, to + END.length);
}

/** Where GitHub reads CODEOWNERS from, in the order it looks; the first
 * that exists, or `.github/CODEOWNERS` for a new one. */
export function defaultFile(top: string): string {
  const places = [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS"].map((p) => path.join(top, p));
  return places.find((p) => isFile(p)) ?? places[0];
}

function repositoryTop(): string {
  try {
    return git("rev-parse", "--show-toplevel").trim() || process.cwd();
  } catch {
    return process.cwd();
  }
}

export interface CodeownersOptions {
  out: string | null;
  check: boolean;
  mocksDir: string;
}

export function runCodeowners(specsDir: string, opts: CodeownersOptions): number {
  const top = repositoryTop();
  const file = opts.out ? path.resolve(opts.out) : defaultFile(top);
  const shown = path.relative(process.cwd(), file) || file;
  const held = isFile(file) ? blockIn(readFileSync(file, "utf-8")) : null;

  // The check is for a file this command wrote. A repository that has not
  // asked for one is not failed for lacking it.
  if (opts.check && held === null) {
    return pass(GATE, `${shown} has no block written by sysspec - nothing to hold. \`sysspec codeowners\` writes one`);
  }
  const { rules, warnings, strict } = codeowners(specsDir, opts.mocksDir, top);
  if (strict && warnings.length) {
    return refuse(
      GATE,
      warnings.map((w) => ({ message: w.replace(/ - left out$/, ""), rule: "owner-without-github-team" })),
      {
        specsDir,
        advice:
          `${path.join(specsDir, DOMAINS_FILE)} sets strict_ownership: every owner names a GitHub team, ` +
          "so that every contract has someone who must approve a change to it.",
      },
    );
  }
  for (const w of warnings) console.error(`warning: ${w}`);
  if (!rules.length) {
    throw new Exit(
      `sysspec codeowners: no owner names a GitHub team - add github: <org>/<team-slug> to a team in ` +
        `${path.join(specsDir, TEAMS_FILE)}`,
    );
  }
  const wanted = block(rules);
  if (opts.check) {
    if (held === wanted) return pass(GATE, `${shown}: ${rules.length} line(s), as the manifests say`);
    return refuse(
      GATE,
      [
        {
          message: "is not what the manifests say: an owner, a service, a client or a domain has changed since it was written",
          file: shown,
          line: lineHolding(readFileSync(file, "utf-8"), "sysspec"),
          rule: "codeowners-out-of-date",
        },
      ],
      { advice: "Run `sysspec codeowners` and commit the result." },
    );
  }
  let text: string;
  if (held !== null) {
    text = readFileSync(file, "utf-8").replace(held, () => wanted);
  } else if (isFile(file)) {
    // Appended: the last matching line wins, so the manifests' owners
    // hold over a broader line above.
    const was = readFileSync(file, "utf-8");
    text = was + (was.endsWith("\n") || was === "" ? "" : "\n") + (was.trim() ? "\n" : "") + wanted + "\n";
  } else {
    mkdirSync(path.dirname(file), { recursive: true });
    text = wanted + "\n";
  }
  if (isFile(file) && readFileSync(file, "utf-8") === text) {
    console.log(`${shown}: ${rules.length} line(s), already as the manifests say.`);
    return 0;
  }
  writeFileSync(file, text);
  console.log(`${shown}: ${rules.length} line(s) written from the manifests.`);
  return 0;
}

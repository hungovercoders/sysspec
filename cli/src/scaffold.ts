/** Scaffold a new spec repo.
 *
 * The generated repo owns only its specs: everything substantive sits
 * behind versioned references - the sysspec npm pin (Renovate bumps
 * it), the reusable workflows (@v<major> floating tag) and the Claude Code
 * plugin. Templates live as package data; dotfiles are stored without the
 * leading dot so packaging tools cannot drop them.
 */

import { chmodSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type AddOptions, runAdd } from "./add.js";
import { SYSSPEC_MCP } from "./pins.js";
import { DOMAIN_SUMMARY, TEAM_SUMMARY } from "./starter-text.js";
import { Exit, ORG_RE, Usage } from "./util.js";

const RENAMES: Record<string, string> = {
  gitignore: ".gitignore",
  "gherkin-lintrc": ".gherkin-lintrc",
  "spectral.yaml": ".spectral.yaml",
  "mcp.json": ".mcp.json",
  github: ".github",
  githooks: ".githooks",
  gitkeep: ".gitkeep",
};

/** Title Case from the org's last label: com.acme -> "Acme". The system
 * name has to be *something* per instance, and the org is the one thing
 * `init` always knows. `--system` overrides it. */
function systemTitleFrom(org: string): string {
  const label = org.split(".").pop() ?? org;
  return label
    .split("-")
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

/** Lower-kebab id from a title, the form lint:manifest requires. */
function systemName(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "system"
  );
}

// Build artifacts and generated data that live inside the docs-site
// template in a development checkout (the repo root symlinks docs-site
// into the templates). Published packages exclude them (npm pack drops
// node_modules everywhere); this skip covers checkout runs.
const SKIP = new Set([
  "docs-site/node_modules",
  "docs-site/.astro",
  "docs-site/src/data/specs.json",
  "docs-site/src/data/specs-bundle.json",
  "docs-site/src/data/specs-bundle",
  "docs-site/public/specs",
]);

function templatesRoot(): string {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "templates", "init");
}

export function ownVersion(): string {
  const pkg = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "package.json");
  return JSON.parse(readFileSync(pkg, "utf-8")).version;
}

function copy(
  node: string,
  target: string,
  subs: Record<string, string>,
  leave: (rel: string) => boolean,
  rel = "",
): string[] {
  const written: string[] = [];
  for (const child of readdirSync(node, { withFileTypes: true })) {
    const childRel = rel ? `${rel}/${child.name}` : child.name;
    if (SKIP.has(childRel) || leave(childRel)) continue;
    const out = path.join(target, RENAMES[child.name] ?? child.name);
    const source = path.join(node, child.name);
    if (child.isDirectory()) {
      mkdirSync(out, { recursive: true });
      written.push(...copy(source, out, subs, leave, childRel));
    } else {
      let text = readFileSync(source, "utf-8");
      for (const [key, value] of Object.entries(subs)) {
        text = text.replaceAll(key, value);
      }
      mkdirSync(path.dirname(out), { recursive: true });
      writeFileSync(out, text);
      // Keep the mode: a git hook that loses its execute bit is silently
      // ignored, and read/write drops it.
      chmodSync(out, statSync(source).mode & 0o777);
      written.push(out);
    }
  }
  return written;
}

/** What the scaffold starts with: the `greeter` starter, or a starter
 * service under the name given. */
export interface Starter {
  /** `--service <name>`: the first service, in place of greeter. */
  service: string | null;
  /** `--thing <name>`: what that service is about (order, gift_card). */
  thing: string | null;
}

const STARTER_FILES = /^(specs\/greeter|mocks\/greeter\.[^/]+$)/;
const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
const titled = (name: string) =>
  name
    .split(/[-_]/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");

export function runInit(
  targetDir: string,
  org: string,
  sysspecRepo: string,
  system: string | null = null,
  domain: string | null = null,
  starter: Starter = { service: null, thing: null },
): number {
  if (!ORG_RE.test(org)) {
    throw new Usage(`--org must be reverse-DNS (e.g. com.acme), got '${org}'`);
  }
  if (starter.service !== null && !NAME_RE.test(starter.service)) {
    throw new Usage(`sysspec init: --service is lower-kebab-case (orders, gift-cards), got '${starter.service}'`);
  }
  if (starter.thing !== null && starter.service === null) {
    throw new Usage("sysspec init: --thing says what --service is about - pass --service <name> with it");
  }
  const target = targetDir;
  let existing: string[] = [];
  try {
    existing = readdirSync(target);
  } catch {
    existing = [];
  }
  if (existing.length) {
    throw new Usage(`${target} exists and is not empty`);
  }
  mkdirSync(target, { recursive: true });

  const version = ownVersion();
  const systemTitle = (system ?? systemTitleFrom(org)).trim();
  const systemDomain = (domain ?? "Examples").trim();
  if (!systemTitle) throw new Usage("--system must not be empty");
  if (!systemDomain) throw new Usage("--domain must not be empty");
  // The starter the templates name: greeter, unless another was asked for.
  const service = starter.service ?? "greeter";
  const thing = starter.service === null ? "greeting" : (starter.thing ?? "record");
  const subs: Record<string, string> = {
    __STARTER_TEAM_TITLE__: titled(service),
    __STARTER_TEAM__: `team-${service}`,
    __STARTER_EVENT__: starter.service === null ? "greeter.greeted.v1" : `${service}.created.v1`,
    __STARTER__: service,
    __DOMAIN_SUMMARY__: starter.service === null ? DOMAIN_SUMMARY.starter : DOMAIN_SUMMARY.named,
    __TEAM_SUMMARY__: starter.service === null ? TEAM_SUMMARY.starter : TEAM_SUMMARY.named(service),
    __CONCEPT_TITLE__: titled(thing).replaceAll(" ", ""),
    __CONCEPT_DEFINITION__:
      starter.service === null
        ? "What the greeter says to someone it has been given the name of."
        : "What it is, in the domain's own words.",
    __CONCEPT__: thing,
    __README_STARTER__:
      starter.service === null
        ? "The `greeter` service is scaffold output - an HTTP contract, an event\ncontract, a data contract and a feature file - replace it with your first\nreal service."
        : `The contracts of \`${service}\` are a starter - an HTTP contract, an event\ncontract, a data contract and a feature file that record a name and look\nit up - replace them with what the service does.`,
    __ORG__: org,
    __SYSTEM_TITLE__: systemTitle,
    __SYSTEM_NAME__: systemName(systemTitle),
    // The first domain domains.yaml declares, by its title: the one the
    // starter service is in until a real service replaces it.
    __SYSTEM_DOMAIN__: systemDomain,
    // What the starter service and domains.yaml call it: the title, as a name.
    __DOMAIN_NAME__: systemName(systemDomain),
    __KIT_VERSION__: version,
    __KIT_MAJOR__: `v${version.split(".")[0]}`,
    __MCP_VERSION__: SYSSPEC_MCP.split("@")[1],
    __SYSSPEC_REPO_SLUG__: sysspecRepo,
  };
  // The longest key first: one placeholder may begin as another does.
  const ordered = Object.fromEntries(Object.entries(subs).sort(([a], [b]) => b.length - a.length));
  // The catalog's source is not copied: `sysspec catalog build` builds
  // from the one in the package, so it arrives with the version pin.
  const leave = (rel: string) =>
    rel === "docs-site" || rel.startsWith("docs-site/") || (starter.service !== null && STARTER_FILES.test(rel));
  const written = copy(templatesRoot(), target, ordered, leave);
  if (starter.service !== null) {
    // The same starter `sysspec add service` writes, published: a first
    // service is what the suite's gates and mocks are tried on.
    written.push(...starterService(target, starter.service, thing, org, titled(starter.service)));
  }
  for (const p of written.sort()) {
    console.log(`  ${path.relative(target, p)}`);
  }
  console.log(
    `\nscaffolded ${written.length} file(s) into ${target} ` +
      `(sysspec ${version}, org ${org}, system ${systemTitle})\n\n` +
      "Next steps:\n" +
      "  git init -b main\n" +
      "  mise install && task setup  # pinned toolchain + the git hooks\n" +
      "  git add -A && git commit -m 'chore: scaffold specs'   # through the hook\n" +
      "  task ci                     # every gate, the catalog and the mocks: green from the start, no Docker\n" +
      (starter.service !== null
        ? `  Replace the starter contracts of ${starter.service} with what it does,\n` +
          "  and the placeholder contact in specs/teams.yaml with a real one.\n"
        : "  Replace the greeter starter service with your first real one.\n") +
      "  Say what the system, its team and its domain are, in specs/system.yaml,\n" +
      "  teams.yaml and domains.yaml: sysspec doctor lists what is still starter text.\n" +
      "  On GitHub: enable Renovate and Pages, and require the 'ci green' check on main.\n" +
      "  The README has where each kind of file goes.",
  );
  return 0;
}

/** The first service of a scaffold made with `--service`: written by
 * `sysspec add service`, with every starter contract, and published. */
function starterService(target: string, service: string, thing: string, org: string, title: string): string[] {
  const specsDir = path.join(target, "specs");
  const mocksDir = path.join(target, "mocks");
  const before = new Set(walk(specsDir).concat(walk(mocksDir)));
  const opts: AddOptions = {
    specsDir,
    mocksDir,
    title,
    summary: null,
    owner: `team-${service}`,
    domain: null,
    contact: null,
    github: null,
    http: true,
    events: true,
    data: true,
    thing,
    published: true,
    org,
    type: null,
    external: false,
    calls: null,
    consumes: null,
    reads: null,
    concept: null,
    definition: null,
  };
  const log = console.log;
  // Its own account of what it wrote would be said twice.
  console.log = () => {};
  try {
    runAdd("service", service, opts);
  } finally {
    console.log = log;
  }
  return walk(specsDir)
    .concat(walk(mocksDir))
    .filter((file) => !before.has(file));
}

function walk(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) =>
    entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)],
  );
}

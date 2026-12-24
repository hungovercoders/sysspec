/** What a suite's own files are behind on, against what this version of
 * sysspec scaffolds.
 *
 * `sysspec init` writes a suite's Taskfile, workflows and Renovate config
 * once; they are the suite's from then on, and nothing rewrites them.
 * What does the work arrives with the version pin. This says where the
 * suite's own copy has not kept up, and it is only ever a note: an older
 * Taskfile runs against a newer CLI. */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { OWN_DIR } from "./catalog.js";

export interface Behind {
  /** The file or directory of the suite it is about. */
  where: string;
  what: string;
  /** What to do about it, if the suite wants to. */
  fix: string;
}

const UPGRADING = "https://sysspec.dev/upgrading/";

/** The tasks whose checks `sysspec ci` now names. */
const TIERS: Record<string, string> = {
  ci: "ci",
  "ci:gates": "ci gates",
  "ci:catalog": "ci catalog",
  "ci:mocks": "ci mocks",
  check: "ci --before push",
  "check:fast": "ci --before commit",
};

function templates(): string {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "templates", "init");
}

type Tasks = Record<string, { cmds?: unknown[]; aliases?: string[] }>;

function tasksOf(file: string): { tasks: Tasks; sysspec: boolean } | null {
  if (!existsSync(file)) return null;
  let doc: any;
  try {
    doc = parse(readFileSync(file, "utf-8"));
  } catch {
    return null;
  }
  if (!doc || typeof doc.tasks !== "object" || doc.tasks === null) return null;
  return { tasks: doc.tasks as Tasks, sysspec: typeof doc.vars?.SYSSPEC === "string" };
}

/** Every name a Taskfile answers to: its tasks and their aliases. */
function names(tasks: Tasks): Map<string, string> {
  const out = new Map<string, string>();
  for (const [name, task] of Object.entries(tasks)) {
    out.set(name, name);
    for (const alias of task?.aliases ?? []) out.set(alias, name);
  }
  return out;
}

/** null when `dir` is not a suite `sysspec init` scaffolded: a Taskfile
 * that pins sysspec as SYSSPEC is how one is known. */
export function behind(dir = "."): Behind[] | null {
  const own = tasksOf(path.join(dir, "Taskfile.yml"));
  if (!own || !own.sysspec) return null;
  const fresh = tasksOf(path.join(templates(), "Taskfile.yml"));
  if (!fresh) return null;
  const out: Behind[] = [];
  const has = names(own.tasks);

  const listed = Object.keys(TIERS).filter((tier) => {
    const task = own.tasks[has.get(tier) ?? ""];
    return (task?.cmds ?? []).some((cmd) => typeof cmd === "object" && cmd !== null && "task" in cmd);
  });
  if (listed.length) {
    out.push({
      where: "Taskfile.yml",
      what: `${listed.map((t) => `task ${t}`).join(", ")} ${listed.length === 1 ? "lists its" : "list their"} checks, so a check a later sysspec gains is not run here`,
      fix: `make ${listed.length === 1 ? "it" : "each"} one command (${listed.map((t) => `sysspec ${TIERS[t]}`).join(", ")}): ${UPGRADING}#a-suite-whose-taskfile-lists-its-checks`,
    });
  }

  const missing = Object.keys(fresh.tasks).filter((name) => !has.has(name) && !(name in TIERS));
  if (missing.length) {
    out.push({
      where: "Taskfile.yml",
      what: `has no task ${missing.join(", ")}`,
      fix: `the commands behind them are in the pinned sysspec already (npx -y sysspec@<pin> --help); to have the tasks, copy them from a fresh scaffold: ${UPGRADING}#what-the-suite-keeps`,
    });
  }

  if (existsSync(path.join(dir, OWN_DIR, "package.json"))) {
    out.push({
      where: `${OWN_DIR}/`,
      what: "the catalog is built from this suite's own copy of its source, which does not change with the sysspec version",
      fix: `keep it if you changed it; else remove it and build from the source in the package: ${UPGRADING}#a-suite-with-a-docs-site`,
    });
  }

  const mcp = path.join(dir, ".mcp.json");
  if (existsSync(mcp) && /sysspec-mcp@\d/.test(readFileSync(mcp, "utf-8"))) {
    out.push({
      where: ".mcp.json",
      what: "runs the MCP server as a package of its own, pinned apart from the CLI, so the tools an agent is served can be older than the ones sysspec tool runs",
      fix: `run the one the pinned sysspec ships - "args": ["-y", "sysspec@<pin>", "mcp"]: ${UPGRADING}#the-mcp-server`,
    });
  }

  const workflows = path.join(dir, ".github", "workflows");
  const mine = existsSync(workflows) ? readdirSync(workflows) : [];
  const theirs = readdirSync(path.join(templates(), "github", "workflows"));
  const absent = theirs.filter((file) => !mine.includes(file));
  if (absent.length) {
    out.push({
      where: ".github/workflows/",
      what: `has no ${absent.join(", ")}`,
      fix: `each is a short caller of a workflow sysspec publishes; copy it from a fresh scaffold: ${UPGRADING}#what-the-suite-keeps`,
    });
  }

  const pinned = mine.filter((file) => /(^|[^a-z-])sysspec@\d/.test(readFileSync(path.join(workflows, file), "utf-8")));
  const renovate = path.join(dir, "renovate.json");
  if (pinned.length && existsSync(renovate)) {
    let managers: any[] = [];
    try {
      managers = JSON.parse(readFileSync(renovate, "utf-8")).customManagers ?? [];
    } catch {
      managers = [];
    }
    const patterns = managers
      .filter((m) => m?.depNameTemplate === "sysspec")
      .flatMap((m) => (m.managerFilePatterns ?? m.fileMatch ?? []) as string[])
      .map((p) => {
        try {
          return new RegExp(p.startsWith("/") && p.endsWith("/") ? p.slice(1, -1) : p);
        } catch {
          return null;
        }
      });
    const unseen = pinned.filter((file) => !patterns.some((p) => p?.test(`.github/workflows/${file}`)));
    if (unseen.length) {
      out.push({
        where: "renovate.json",
        what: `does not look for the sysspec pin in ${unseen.map((f) => `.github/workflows/${f}`).join(", ")}, so it stays at the version it was written with`,
        fix: `add the workflows to the sysspec manager's file patterns: ${UPGRADING}#a-pin-renovate-does-not-move`,
      });
    }
  }
  return out;
}

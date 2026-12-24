/** `sysspec doctor`: every program a command may shell out to, whether
 * this machine has it, and how this repository installs it.
 *
 * Tools are found when a command first needs them, which can be late:
 * without oasdiff, `check compat` passes until the first pull request
 * that changes an OpenAPI file. This says it on the first day. */

import { spawnSync } from "node:child_process";
import path from "node:path";
import { which } from "./docs-gen.js";
import { type Behind, behind } from "./scaffold-drift.js";
import { type Unfilled, unfilled } from "./starter-text.js";
import { howToInstall, misePins, Tool, TOOLS } from "./tools.js";

export interface ToolReport {
  name: string;
  found: boolean;
  path: string | null;
  version: string | null;
  required: boolean;
  needed_for: string;
  /** What the repository's mise file pins it at, if it does. */
  pinned: string | null;
  /** Something to know about a tool that is there: an older Node, a
   * version other than the pinned one, Docker without compose. */
  note: string | null;
  /** How this repository installs it. */
  install: string;
}

export interface DoctorReport {
  verdict: "ok" | "missing";
  /** Tools `task check` cannot run without, that are not there. */
  missing: string[];
  /** Tools only some commands need, that are not there. */
  optional_missing: string[];
  mise_file: string | null;
  tools: ToolReport[];
  /** Where this suite's own Taskfile, workflows and Renovate config have
   * not kept up with what this sysspec scaffolds: notes, never a
   * failure. null when the directory is not a scaffolded suite. */
  behind: Behind[] | null;
  /** Text the scaffold wrote for the suite's owner to replace, that is
   * still there: notes too. */
  starter_text: Unfilled[];
}

/** Node's own minimum, as cli/package.json's engines says it. */
const NODE_MINIMUM = 20;

function ask(bin: string, args: string[]): string | null {
  const res = spawnSync(bin, args, { encoding: "utf-8", timeout: 20_000 });
  if (res.error || res.status !== 0) return null;
  return `${res.stdout ?? ""}${res.stderr ?? ""}`.trim() || null;
}

/** The version in what a tool printed: the first thing shaped like one. */
function versionIn(text: string | null): string | null {
  return /\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?/.exec(text ?? "")?.[0] ?? null;
}

/** A pin of "24" is met by 24.1.0, "0.11" by 0.11.3, "1.29.1" by itself. */
function meets(version: string, pin: string): boolean {
  const want = pin.replace(/^v/, "").split(".");
  const have = version.replace(/^v/, "").split(/[.+-]/);
  return want.every((part, i) => part === have[i]);
}

function inspect(tool: Tool, dir: string): ToolReport {
  const mise = misePins(dir);
  const key = tool.mise.find((k) => mise?.pins.has(k));
  const pinned = key ? (mise!.pins.get(key) ?? null) : null;
  const at = which(tool.bin);
  const version = at ? versionIn(ask(tool.bin, tool.version)) : null;
  let note: string | null = null;
  if (at && tool.bin === "docker" && ask("docker", ["compose", "version"]) === null) {
    note = "'docker compose' does not answer: the Microcks stack needs the compose plugin";
  } else if (at && tool.bin === "docker" && ask("docker", ["info", "--format", "{{.ServerVersion}}"]) === null) {
    note = "the Docker daemon does not answer ('docker info'): start it before mocks up";
  } else if (at && pinned && version && tool.bin !== "npx" && !meets(version, pinned)) {
    note = `${mise!.file} pins ${pinned}; 'mise install' brings that one`;
  }
  return {
    name: tool.name,
    found: at !== null,
    path: at,
    version,
    required: tool.required,
    needed_for: tool.neededFor,
    pinned,
    note,
    install: howToInstall(tool, dir),
  };
}

export function examine(dir = "."): DoctorReport {
  const mise = misePins(dir);
  const nodePin = mise?.pins.get("node") ?? null;
  const node: ToolReport = {
    name: "node",
    found: true,
    path: process.execPath,
    version: process.versions.node,
    required: true,
    needed_for: `sysspec itself (Node ${NODE_MINIMUM} or later)`,
    pinned: nodePin,
    note:
      Number(process.versions.node.split(".")[0]) < NODE_MINIMUM
        ? `sysspec needs Node ${NODE_MINIMUM} or later`
        : nodePin && !meets(process.versions.node, nodePin)
          ? `${mise!.file} pins ${nodePin}; 'mise install' brings that one`
          : null,
    install: "https://nodejs.org",
  };
  const tools = [node, ...TOOLS.map((tool) => inspect(tool, dir))];
  const gone = (required: boolean) => tools.filter((t) => !t.found && t.required === required).map((t) => t.name);
  const missing = gone(true);
  return {
    verdict: missing.length ? "missing" : "ok",
    missing,
    optional_missing: gone(false),
    mise_file: misePins(dir)?.file ?? null,
    tools,
    behind: behind(dir),
    starter_text: unfilled(path.join(dir, process.env.SPECS_DIR || "specs")),
  };
}

export function runDoctor(format: "text" | "json"): number {
  const report = examine();
  if (format === "json") {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    return report.missing.length ? 1 : 0;
  }
  console.log("sysspec doctor: the programs sysspec's commands shell out to, on this machine\n");
  const width = Math.max(...report.tools.map((t) => `${t.name} ${t.version ?? ""}`.length));
  for (const tool of report.tools) {
    const state = tool.found ? "ok" : tool.required ? "MISSING" : "missing";
    console.log(`  ${state.padEnd(8)} ${`${tool.name} ${tool.version ?? ""}`.padEnd(width)}  ${tool.needed_for}`);
    if (!tool.found) console.log(`  ${"".padEnd(8)} -> ${tool.install}`);
    if (tool.note) console.log(`  ${"".padEnd(8)} note: ${tool.note}`);
  }
  console.log(
    report.mise_file
      ? `\nThis repository pins its toolchain in ${report.mise_file}: 'mise install' installs what it lists.`
      : "\nThis repository has no mise.toml: each tool is installed its own way, as above.",
  );
  if (report.behind?.length) {
    console.log("\nThis suite's own files, against what this sysspec scaffolds (notes: nothing here stops a gate):");
    for (const b of report.behind) {
      console.log(`  ${b.where}: ${b.what}`);
      console.log(`    -> ${b.fix}`);
    }
  } else if (report.behind) {
    console.log("\nThis suite's Taskfile, workflows and Renovate config are what this sysspec scaffolds.");
  }
  if (report.starter_text.length) {
    console.log("\nStill the scaffold's starter text, which the catalog marks as not filled in:");
    for (const u of report.starter_text) console.log(`  ${u.file}: ${u.what} -> ${u.wants}`);
  }
  if (report.missing.length) {
    console.error(`\nsysspec doctor: MISSING ${report.missing.join(", ")} - the gates cannot all run without ${report.missing.length === 1 ? "it" : "them"}`);
    return 1;
  }
  console.log(
    report.optional_missing.length
      ? `\nsysspec doctor: ok - every gate can run; ${report.optional_missing.join(" and ")} ${report.optional_missing.length === 1 ? "is" : "are"} missing, for the commands named above`
      : "\nsysspec doctor: ok - every tool is here",
  );
  return 0;
}

/** The programs sysspec's commands shell out to: what each is for, and how
 * the repository at hand installs it. One table, read by `sysspec doctor`
 * and by the message a command gives when one is missing. */

import { existsSync, readFileSync } from "node:fs";

export interface Tool {
  /** What it is called. */
  name: string;
  /** The executable looked for on PATH. */
  bin: string;
  /** How it is asked for its version. */
  version: string[];
  /** The commands that need it, in a reader's words. */
  neededFor: string;
  /** True where `task check` cannot run without it; false where only
   * some commands need it and the rest work without. */
  required: boolean;
  /** Its key in mise.toml's [tools], in the spellings in use. */
  mise: string[];
  /** How to install it where mise.toml does not. */
  install: string;
}

export const TOOLS: Tool[] = [
  {
    name: "git",
    bin: "git",
    version: ["--version"],
    neededFor: "every diff gate, bump, change, the catalog's history, pin and fetch",
    required: true,
    mise: [],
    install: "install git: https://git-scm.com/downloads",
  },
  {
    name: "npx",
    bin: "npx",
    version: ["--version"],
    neededFor:
      "lint specs (Spectral), lint features (gherkin-lint), check compat on AsyncAPI, catalog diagrams and site check - each fetched at a pinned version on first use",
    required: true,
    mise: ["node"],
    install: "it comes with Node.js: https://nodejs.org",
  },
  {
    name: "oasdiff",
    bin: "oasdiff",
    version: ["--version"],
    neededFor: "check compat and check intent, when an OpenAPI contract changes",
    required: true,
    mise: ["github:oasdiff/oasdiff", "oasdiff", "ubi:oasdiff/oasdiff", "aqua:oasdiff/oasdiff"],
    install: "install oasdiff: https://github.com/oasdiff/oasdiff#installation",
  },
  {
    name: "uvx",
    bin: "uvx",
    version: ["--version"],
    neededFor:
      "lint datacontracts and check compat on a data contract (datacontract-cli), and verify's schema fuzz (schemathesis)",
    required: true,
    mise: ["uv"],
    install: "install uv, which brings uvx: https://docs.astral.sh/uv/getting-started/installation/",
  },
  {
    name: "docker",
    bin: "docker",
    version: ["--version"],
    neededFor:
      "the Microcks stack: mocks up, mocks load, mocks test, contract test and verify --microcks. Everything else runs without it, mocks serve and verify --against-mocks included",
    required: false,
    mise: [],
    install: "install Docker Desktop, or Docker Engine with the compose plugin: https://docs.docker.com/get-docker/ (mise does not install it)",
  },
  {
    name: "task",
    bin: "task",
    version: ["--version"],
    neededFor: "the Taskfile: task ci and its tiers. The commands behind them (sysspec lint, sysspec check) run without it",
    required: false,
    mise: ["task", "go-task", "aqua:go-task/task"],
    install: "install Task: https://taskfile.dev/installation/",
  },
];

const MISE_FILES = ["mise.toml", ".mise.toml", ".tool-versions"];

/** What the repository's mise file pins, by key. Read by hand: a [tools]
 * table of `key = "version"` lines is all that is looked for. */
export function misePins(dir = "."): { file: string; pins: Map<string, string> } | null {
  for (const name of MISE_FILES) {
    const file = `${dir}/${name}`;
    if (!existsSync(file)) continue;
    const pins = new Map<string, string>();
    let inTools = name === ".tool-versions";
    for (const raw of readFileSync(file, "utf-8").split("\n")) {
      const line = raw.replace(/#.*$/, "").trim();
      if (!line) continue;
      if (name === ".tool-versions") {
        const [key, version] = line.split(/\s+/);
        if (key && version) pins.set(key, version);
        continue;
      }
      const table = /^\[(.+)\]$/.exec(line);
      if (table) {
        inTools = table[1].trim() === "tools";
        continue;
      }
      const pin = /^"?([^"=]+?)"?\s*=\s*"([^"]+)"/.exec(line);
      if (inTools && pin) pins.set(pin[1].trim(), pin[2]);
    }
    return { file: name, pins };
  }
  return null;
}

/** How this repository installs a tool: by its mise file where that pins
 * it, else the tool's own instructions. */
export function howToInstall(tool: Tool, dir = "."): string {
  const mise = misePins(dir);
  const key = tool.mise.find((k) => mise?.pins.has(k));
  if (mise && key) return `${mise.file} pins ${key} ${mise.pins.get(key)}: run 'mise install'`;
  return tool.install;
}

/** What to say when a command finds a program missing. */
export function missing(bin: string, dir = "."): string {
  const tool = TOOLS.find((t) => t.bin === bin);
  const how = tool ? howToInstall(tool, dir) : "install it and put it on PATH";
  return (
    `'${bin}' is not installed or not on PATH - ${how}. ` +
    "'sysspec doctor' lists every tool sysspec's commands need and whether this machine has it."
  );
}

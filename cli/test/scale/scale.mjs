#!/usr/bin/env node
// How a suite of N services behaves, held to a budget.
//
//   node cli/test/scale/scale.mjs <services> [--dir <dir>] [--tags <n>] [--no-catalog] [--site-check] [--json <file>]
//   task scale COUNT=100
//
// It writes a realistic suite (fixtures/scale-suite.mjs), runs each thing
// a suite's owner runs - the lints, the diff gates on a one-service
// change, the catalog's data and build, the MCP server - and measures
// it. A measurement over its budget (budgets.json, for the sizes that
// have one) fails the run, so a change that makes sysspec slower or
// larger at scale fails CI rather than a suite that has grown.
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeScaleSuite } from "../fixtures/scale-suite.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..", "..");
const CLI = path.join(repo, "cli", "dist", "cli.mjs");
const MCP = path.join(repo, "mcp", "dist", "stdio.mjs");

// The gates are run on a suite written for the measurement: in GitHub
// Actions their verdicts are not this repository's, and are kept off
// the pull request and out of the job summary.
process.env.GITHUB_ACTIONS = "";
process.env.GITHUB_STEP_SUMMARY = "";

const argv = process.argv.slice(2);
const flag = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const count = Number(argv[0]);
if (!Number.isInteger(count) || count < 1) {
  console.error("usage: node scale.mjs <services> [--dir <dir>] [--tags <n>] [--no-catalog] [--site-check] [--json <file>]");
  process.exit(2);
}
const dir = path.resolve(flag("--dir") ?? path.join(repo, ".scale", String(count)));
const tags = Number(flag("--tags") ?? 5);
const budgets = JSON.parse(readFileSync(path.join(here, "budgets.json"), "utf8")).budgets[String(count)] ?? {};

/** [name, unit, value] in the order measured. */
const measured = [];
const record = (name, unit, value) => {
  measured.push([name, unit, value]);
  console.log(`  ${name}: ${value} ${unit}`);
};

function run(command, args, options = {}) {
  const started = performance.now();
  const out = spawnSync(command, args, { cwd: dir, encoding: "utf8", maxBuffer: 1 << 28, ...options });
  const seconds = (performance.now() - started) / 1000;
  if (out.status !== 0) {
    console.error(`${command} ${args.join(" ")} failed (exit ${out.status}):`);
    console.error(`${out.stdout ?? ""}${out.stderr ?? ""}`.split("\n").slice(-25).join("\n"));
    process.exit(1);
  }
  return seconds;
}
const sysspec = (...args) => run(process.execPath, [CLI, ...args]);
const timed = (name, seconds) => record(name, "s", Math.round(seconds * 10) / 10);
const git = (...args) => run("git", ["-c", "user.email=fixture@example.com", "-c", "user.name=fixture", ...args]);

console.log(`scale: ${count} services, ${tags} release tags each, in ${dir}`);
const made = writeScaleSuite(dir, count, tags);
const first = made.services[0];

// The lints, over the whole suite.
timed("lint manifest", sysspec("lint", "manifest"));
timed("lint features", sysspec("lint", "features"));
timed("lint specs", sysspec("lint", "specs"));
timed("lint datacontracts", sysspec("lint", "datacontracts"));

// The diff gates, on a branch that changes one service.
git("checkout", "-q", "-b", "change");
appendFileSync(
  path.join(dir, "specs", first.name, "features", "greet.feature"),
  "\n  @operation:get_greeting_v1\n  Scenario: A greeting fetched twice is the same greeting\n" +
    '    Given the name "Ada" was greeted via greet_v1\n' +
    "    When the greeting is fetched by greeting_id via get_greeting_v1\n    Then the response status is 200\n",
);
timed("bump", sysspec("bump", "--base", "main"));
git("commit", "-q", "--no-verify", "-am", "feat: a scenario");
timed("check version", sysspec("check", "version", "--base", "main"));
timed("check compat", sysspec("check", "compat", "--base", "main"));
timed("check intent", sysspec("check", "intent", "--base", "main"));
timed("change", sysspec("change", "--base", "main"));

// The catalog: its data, then the site. The suite takes its own copy of
// the catalog's source (the scaffold keeps none), so the install and the
// build are two steps and the build is timed alone.
if (!argv.includes("--no-catalog")) sysspec("catalog", "eject");
timed("catalog data", sysspec("catalog", "data", "--base", "main"));
if (!argv.includes("--no-catalog")) {
  const site = path.join(dir, "docs-site");
  run("npm", [existsSync(path.join(site, "package-lock.json")) ? "ci" : "install", "--no-audit", "--no-fund"], { cwd: site });
  timed("catalog build", run("npm", ["run", "build"], { cwd: site, env: { ...process.env, DOCS_SITE_BASE: "/" } }));
  const out = path.join(dir, "site");
  let bytes = 0;
  let pages = 0;
  const walk = (d) => {
    for (const entry of readdirSync(d)) {
      const full = path.join(d, entry);
      const stat = statSync(full);
      if (stat.isDirectory()) walk(full);
      else {
        bytes += stat.size;
        if (entry === "index.html") pages += 1;
      }
    }
  };
  walk(out);
  record("catalog size", "MB", Math.round(bytes / 1e6));
  record("catalog pages", "pages", pages);
  // One page of each kind a reader opens most: what a page weighs is
  // what the whole site weighs, times its pages.
  const kb = (...parts) => Math.round(statSync(path.join(out, ...parts)).size / 1000);
  const first = readdirSync(path.join(out, "services")).filter((e) => statSync(path.join(out, "services", e)).isDirectory()).sort()[0];
  record("catalog service page", "KB", kb("services", first, "index.html"));
  record("catalog overview", "KB", kb("index.html"));
  // The check a push waits for: every link, and one page of each kind in
  // a browser. It is the only run of the large suite's pages - the
  // overview by domain, the services index, the paged indexes - in one.
  if (argv.includes("--site-check")) timed("site check", sysspec("site", "check", "--dir", "site", "--sample"));
}

// The MCP server: how long until it answers, then each kind of question.
await (async () => {
  const child = spawn(process.execPath, [MCP], { env: { ...process.env, SPECS_DIR: path.join(dir, "specs") }, stdio: ["pipe", "pipe", "inherit"] });
  let buffer = "";
  const waiting = new Map();
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (!line) continue;
      const message = JSON.parse(line);
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    }
  });
  let id = 0;
  const ask = (method, params) =>
    new Promise((resolve, reject) => {
      const mine = ++id;
      const timer = setTimeout(() => reject(new Error(`sysspec-mcp did not answer ${method} in 120 s`)), 120000);
      waiting.set(mine, (message) => {
        clearTimeout(timer);
        resolve(message);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: mine, method, params }) + "\n");
    });
  const started = performance.now();
  await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "scale", version: "0" } });
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  await ask("tools/list", {});
  timed("mcp start", (performance.now() - started) / 1000);

  const calls = [
    ["list_services", {}],
    ["list_services", { domain: first.domain }],
    ["get_system", {}],
    ["list_teams", {}],
    ["list_domains", {}],
    ["get_domain", { domain: first.domain }],
    ["get_service", { service: first.name }],
    ["get_acceptance_criteria", { service: first.name, names_only: true }],
    ["trace_channel", { address: `${first.name}.greeted.v1` }],
    ["impact", { service: first.name, message: `${first.name}_greeted_v1` }],
    ["search_specs", { query: "greeting" }],
    ["search_specs", { query: "what is a greeting?", limit: 100 }],
    // A name that is not there: the refusal is the answer measured.
    ["get_service", { service: "no-such-service" }, "refused"],
  ];
  let slowest = ["", 0];
  let largest = ["", 0];
  for (const [name, args, refused] of calls) {
    const from = performance.now();
    const answer = await ask("tools/call", { name, arguments: args });
    const seconds = (performance.now() - from) / 1000;
    if (answer.error || Boolean(answer.result?.isError) !== Boolean(refused)) {
      console.error(`${name} failed: ${JSON.stringify(answer.error ?? answer.result).slice(0, 600)}`);
      child.kill();
      process.exit(1);
    }
    const bytes = Buffer.byteLength(JSON.stringify(answer.result));
    console.log(`    ${name}: ${seconds.toFixed(2)} s, ${Math.round(bytes / 1000)} KB`);
    if (seconds > slowest[1]) slowest = [name, seconds];
    if (bytes > largest[1]) largest = [name, bytes];
  }
  child.kill();
  timed(`mcp slowest call`, slowest[1]);
  record("mcp largest response", "KB", Math.round(largest[1] / 1000));
  console.log(`    slowest: ${slowest[0]}; largest: ${largest[0]}`);
})();

// The verdict.
const over = [];
console.log(`\n| ${count} services | measured | budget |\n| --- | --- | --- |`);
for (const [name, unit, value] of measured) {
  const budget = budgets[name];
  const bad = budget !== undefined && value > budget;
  if (bad) over.push(`${name}: ${value} ${unit} is over its budget of ${budget} ${unit}`);
  console.log(`| ${name} | ${value} ${unit} | ${budget === undefined ? "-" : `${budget} ${unit}`}${bad ? " **over**" : ""} |`);
}
const json = flag("--json");
if (json) writeFileSync(json, JSON.stringify({ services: count, tags, measured: Object.fromEntries(measured.map(([n, , v]) => [n, v])) }, null, 2) + "\n");
if (over.length) {
  console.error(`\nscale: over budget at ${count} services:\n  ${over.join("\n  ")}`);
  console.error("If the change is meant to cost this, raise the budget in cli/test/scale/budgets.json and say why in the pull request.");
  process.exit(1);
}
console.log(Object.keys(budgets).length ? `\nscale: within every budget at ${count} services` : `\nscale: no budgets for ${count} services - measured only`);

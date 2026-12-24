// A realistic spec suite of any size, written on demand: what the scale
// budgets are measured against (cli/test/scale/scale.mjs, `task scale`).
// Deterministic - the same arguments give the same suite.
//
//   node cli/test/fixtures/scale-suite.mjs <dir> <services> [tags-per-service=5]
//
// It scaffolds a suite with `sysspec init`, then writes <services>
// services in place of the starter, each a copy of it: an OpenAPI
// contract, an AsyncAPI contract, a data contract, a feature file and
// mock examples. Around them: a team for every four services, a domain
// for every twelve (five at least) with a concepts file and a client
// that has a journey, and events consumed from earlier services so the
// graph is connected. The directory becomes a git repository with one
// commit and one release tag a service for each of <tags-per-service>
// versions.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(here, "..", "..", "dist", "cli.mjs");

const NOUNS = [
  "orders", "payments", "basket", "catalogue", "pricing", "stock", "picking", "packing", "shipping", "returns",
  "invoices", "ledger", "refunds", "tax", "payouts", "accounts", "profiles", "loyalty", "reviews", "support",
  "identity", "notifications", "search", "audit", "reporting", "fraud", "promotions", "suppliers", "warehouses", "couriers",
];
const AREAS = ["commerce", "fulfilment", "finance", "customer", "platform", "supply", "risk", "growth", "data", "partners"];

const cap = (word) => word[0].toUpperCase() + word.slice(1);
const numbered = (words, i) => words[i % words.length] + (i < words.length ? "" : String(Math.floor(i / words.length) + 1));

/** The shape of the suite: services, teams, domains - no files yet. */
export function scaleSuite(count) {
  if (!Number.isInteger(count) || count < 1) throw new Error("services must be a whole number, 1 or more");
  const domains = Array.from({ length: Math.max(Math.min(count, 5), Math.ceil(count / 12)) }, (_, i) => ({
    name: numbered(AREAS, i),
    title: cap(numbered(AREAS, i)),
    services: [],
  }));
  const teams = Array.from({ length: Math.ceil(count / 4) }, (_, i) => ({ name: `team-${numbered(NOUNS, i * 4)}`, title: cap(numbered(NOUNS, i * 4)) }));
  const services = [];
  for (let i = 0; i < count; i++) {
    const name = numbered(NOUNS, i);
    const domain = domains[Math.floor((i * domains.length) / count)];
    // Up to three earlier services, spread so that some are hubs.
    const consumes = [...new Set([Math.floor(i / 2), i % 3, i - 1])]
      .filter((j) => j >= 0 && j < i)
      .slice(0, (i % 3) + 1)
      .map((j) => `${services[j].name}.greeted.v1`);
    const service = { name, title: cap(name), domain: domain.name, owner: teams[Math.floor(i / 4)].name, consumes };
    services.push(service);
    domain.services.push(service);
  }
  for (const domain of domains) domain.owner = domain.services[0].owner;
  return { services, teams, domains };
}

const git = (dir, ...args) =>
  execFileSync("git", ["-c", "user.email=fixture@example.com", "-c", "user.name=fixture", ...args], { cwd: dir, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });

function tree(dir, base = dir) {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    return statSync(full).isDirectory() ? tree(full, base) : [[path.relative(base, full), readFileSync(full, "utf8")]];
  });
}

export function writeScaleSuite(dir, count, tags = 5) {
  const { services, teams, domains } = scaleSuite(count);
  rmSync(dir, { recursive: true, force: true });
  execFileSync(process.execPath, [CLI, "init", dir, "--org", "com.example", "--system", `Scale ${count}`, "--domain", "Scale"], { stdio: "pipe" });
  const specs = path.join(dir, "specs");
  const mocks = path.join(dir, "mocks");

  // The starter is the template of every service; it does not stay.
  const starter = tree(path.join(specs, "greeter"));
  const starterMocks = readdirSync(mocks).filter((f) => f.startsWith("greeter.")).map((f) => [f, readFileSync(path.join(mocks, f), "utf8")]);
  rmSync(path.join(specs, "greeter"), { recursive: true });
  for (const [f] of starterMocks) rmSync(path.join(mocks, f));

  const put = (file, text) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  const named = (text, s) => text.replace(/(?<!team-)greeter/g, s.name).replace(/Greeter/g, s.title);
  const concept = (domain) => `${domain.services[0].name}-greeting`;

  for (const s of services) {
    const domain = domains.find((d) => d.name === s.domain);
    for (const [rel, text] of starter) {
      let out = named(text, s);
      if (rel === "service.yaml") {
        out = out
          .replace(/^domain: .*$/m, `domain: ${s.domain}`)
          .replace(/^owner: .*$/m, `owner: ${s.owner}`)
          .replace(/\s*$/, "\n" + (s.consumes.length ? `\nconsumes:\n${s.consumes.map((c) => `  - ${c}`).join("\n")}\n` : ""));
      }
      // The domain's concept is this service's when it is the domain's first.
      if (rel.endsWith(".feature") && domain.services[0] === s) {
        out = out.replace("  @operation:greet_v1 ", `  @rule:${domain.name}.${concept(domain)}.named @operation:greet_v1 `);
      }
      put(path.join(specs, s.name, rel), out);
    }
    for (const [f, text] of starterMocks) put(path.join(mocks, f.replace("greeter", s.name)), named(text, s));
  }

  put(
    path.join(specs, "teams.yaml"),
    `apiVersion: sysspec/v1\nkind: Teams\nteams:\n` +
      teams.map((t) => `  - name: ${t.name}\n    title: ${t.title}\n    summary: Owns part of the scale suite.\n    contacts:\n      - kind: email\n        address: ${t.name}@example.com\n`).join(""),
  );
  put(
    path.join(specs, "domains.yaml"),
    `apiVersion: sysspec/v1\nkind: Domains\ndomains:\n` +
      domains.map((d) => `  - name: ${d.name}\n    title: ${d.title}\n    summary: The ${d.title} part of the scale suite.\n    owner: ${d.owner}\n`).join(""),
  );
  for (const d of domains) {
    const first = d.services[0];
    put(
      path.join(specs, "concepts", `${d.name}.yaml`),
      `apiVersion: sysspec/v1\nkind: Concepts\nconcepts:\n  - name: ${concept(d)}\n    title: ${first.title} greeting\n    owner: ${first.name}\n` +
        `    definition: A greeting ${first.title} has given.\n    identified_by: greeting_id\n    represented_by:\n` +
        `      - { service: ${first.name}, path: contracts/openapi.v1.yaml, pointer: /components/schemas/Greeting }\n` +
        `    rules:\n      - id: named\n        statement: A greeting carries the name it was given for.\n`,
    );
    const called = d.services.slice(0, 2);
    put(
      path.join(specs, `${d.name}-app`, "client.yaml"),
      `apiVersion: sysspec/v1\nkind: Client\nname: ${d.name}-app\ntitle: ${d.title} app\ntype: ui\ndomain: ${d.name}\nowner: ${d.owner}\n` +
        `summary: Where people use the ${d.title} services.\n\ncalls:\n` +
        called.map((s) => `  - { service: ${s.name}, operation: greet_v1 }\n  - { service: ${s.name}, operation: get_greeting_v1 }\n`).join("") +
        `\njourneys:\n  - path: features/greet-and-look-up.feature\n    version: 1.0.0\n    summary: Someone is greeted and looks the greeting up.\n`,
    );
    put(
      path.join(specs, `${d.name}-app`, "features", "greet-and-look-up.feature"),
      `Feature: Being greeted and looking it up\n  What someone does with the ${d.title} app.\n\n` +
        `  @operation:greet_v1 @operation:get_greeting_v1\n  Scenario: Someone is greeted and finds the greeting again\n` +
        `    When they ask to be greeted as "Ada"\n    Then they are shown the greeting\n    And looking it up later shows the same greeting\n`,
    );
  }

  // One commit and one release tag a service for each version.
  git(dir, "init", "-q", "-b", "main", ".");
  for (let v = 0; v < Math.max(1, tags); v++) {
    if (v > 0) {
      for (const s of services) {
        const file = path.join(specs, s.name, "service.yaml");
        writeFileSync(file, readFileSync(file, "utf8").replace(/^version: .*$/m, `version: 1.0.${v}`));
      }
    }
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "--no-verify", "-m", `chore: release 1.0.${v}`);
    const sha = git(dir, "rev-parse", "HEAD").trim();
    execFileSync("git", ["update-ref", "--stdin"], {
      cwd: dir,
      input: services.map((s) => `create refs/tags/${s.name}/v1.0.${v} ${sha}\n`).join(""),
    });
  }
  return { services, teams, domains };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dir, count, tags] = process.argv.slice(2);
  if (!dir || !count) {
    console.error("usage: node scale-suite.mjs <dir> <services> [tags-per-service=5]");
    process.exit(2);
  }
  const made = writeScaleSuite(path.resolve(dir), Number(count), tags === undefined ? 5 : Number(tags));
  console.log(`${made.services.length} services, ${made.teams.length} teams, ${made.domains.length} domains and clients in ${dir}`);
}

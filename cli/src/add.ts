/** `sysspec add`: one more service, client, team, domain or concepts file
 * in a suite that already exists.
 *
 * `init` makes a whole repository; after it every addition used to be
 * `mkdir`, `cp` and a rename by hand. Each of these writes what the
 * manifest lint asks of the thing added, and nothing the suite's owner
 * has not said: a team's contact, a domain's owner and a concept's
 * definition are flags, never defaults.
 *
 * A service's starter contracts are placeholders - they record a name
 * and look the record up - so that the gates and the mocks have
 * something to run. The service is a draft until its owner says
 * otherwise.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { CONCEPTS_DIR } from "./concepts.js";
import { DOMAINS_FILE, loadDomains } from "./domains.js";
import { GITHUB_TEAM_RE, loadTeams, TEAMS_FILE } from "./teams.js";
import { isDir, isFile, nearest, ORG_RE, Usage } from "./util.js";

type Dict = Record<string, any>;

export const ADD_KINDS = ["service", "client", "team", "domain", "concepts"] as const;
export type AddKind = (typeof ADD_KINDS)[number];

const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
/** What a service is about, as the contracts spell it: lower_snake_case. */
const THING_RE = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
const CLIENT_TYPES = ["ui", "partner", "report", "job"];

export interface AddOptions {
  specsDir: string;
  mocksDir: string;
  title: string | null;
  summary: string | null;
  owner: string | null;
  domain: string | null;
  /** team: `<kind>:<address>`. */
  contact: string | null;
  github: string | null;
  /** service: the starter contracts to write. */
  http: boolean;
  events: boolean;
  data: boolean;
  thing: string | null;
  published: boolean;
  /** service: the event namespace, when system.yaml does not say. */
  org: string | null;
  /** client. */
  type: string | null;
  external: boolean;
  /** client: what it uses, each a comma-separated list. */
  calls: string | null;
  consumes: string | null;
  reads: string | null;
  /** concepts: the first concept. */
  concept: string | null;
  definition: string | null;
}

const templates = () => path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "templates", "add");

/** "gift-cards" and "gift_card" -> "Gift Cards", "Gift Card". */
const titleOf = (name: string) =>
  name
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");

/** A scalar as YAML writes it on one line. */
function scalar(value: string): string {
  const plain =
    /^[A-Za-z0-9]/.test(value) &&
    !/: | #|[\n\t]/.test(value) &&
    !/[: ]$/.test(value) &&
    !/^(true|false|null|yes|no|on|off|~)$/i.test(value) &&
    !/^[\d._-]+$/.test(value);
  return plain ? value : `'${value.replaceAll("'", "''")}'`;
}

function readDoc(file: string): Dict {
  return (parse(readFileSync(file, "utf-8")) ?? {}) as Dict;
}

function need(name: string | undefined, what: string, usage: string): string {
  if (!name) throw new Usage(`${usage}: ${what} is required`);
  if (!NAME_RE.test(name)) throw new Usage(`${usage}: ${what} is lower-kebab-case (orders, gift-cards), got '${name}'`);
  return name;
}

/** The team an `--owner` names, held to teams.yaml where the suite has one. */
function ownerOf(opts: AddOptions, usage: string, what: string): string {
  const teams = isFile(path.join(opts.specsDir, TEAMS_FILE)) ? loadTeams(opts.specsDir).map((team) => team.name) : null;
  let owner = opts.owner;
  if (owner === null && teams?.length === 1) owner = teams[0];
  if (owner === null) {
    throw new Usage(
      `${usage}: --owner <team> is required - ` +
        (teams === null ? `the team that owns the ${what}` : `one of ${teams.join(", ")}, or a new one: sysspec add team <name> --contact <kind>:<address>`),
    );
  }
  if (teams !== null && !teams.includes(owner)) {
    const near = nearest(owner, teams);
    throw new Usage(
      `${usage}: '${owner}' is not a team in ${path.join(opts.specsDir, TEAMS_FILE)}` +
        (near.length ? ` - did you mean ${near.join(" or ")}?` : ".") +
        ` To declare it: sysspec add team ${owner} --contact <kind>:<address>`,
    );
  }
  return owner;
}

/** The domain a `--domain` names, held to domains.yaml where the suite has
 * one: `{ name, title }`, or null where a suite has no domains and none
 * was given. */
function domainOf(opts: AddOptions, usage: string): { name: string; title: string } | null {
  const declared = isFile(path.join(opts.specsDir, DOMAINS_FILE)) ? loadDomains(opts.specsDir) : null;
  let domain = opts.domain;
  if (declared === null) return domain === null ? null : { name: domain, title: titleOf(domain) };
  if (domain === null && declared.length === 1) domain = declared[0].name;
  if (domain === null) {
    throw new Usage(
      `${usage}: --domain <name> is required - one of ${declared.map((d) => d.name).join(", ")}, ` +
        'or a new one: sysspec add domain <name> --owner <team> --summary "<the problem>"',
    );
  }
  const found = declared.find((d) => d.name === domain);
  if (!found) {
    const near = nearest(domain, declared.map((d) => d.name));
    throw new Usage(
      `${usage}: '${domain}' is not a domain in ${path.join(opts.specsDir, DOMAINS_FILE)}` +
        (near.length ? ` - did you mean ${near.join(" or ")}?` : ".") +
        ` To declare it: sysspec add domain ${domain} --owner <team> --summary "<the problem>"`,
    );
  }
  return { name: found.name, title: found.title || titleOf(found.name) };
}

/** Append an entry to the list a file ends with, leaving every line that
 * is there - comments included - as it is. */
function appendEntry(file: string, key: string, entry: string): void {
  const text = readFileSync(file, "utf-8");
  const doc = parse(text) as Dict;
  const keys = Object.keys(doc ?? {});
  if (keys[keys.length - 1] !== key || !Array.isArray(doc[key])) {
    throw new Usage(`${file}: '${key}:' is not the last key of the file, so the entry cannot be added to its end - add it by hand:\n\n${entry}`);
  }
  // The indent the list's entries already have.
  const indent = /^( *)- /m.exec(text.slice(text.search(new RegExp(`^${key}:`, "m"))))?.[1] ?? "  ";
  const block = entry
    .split("\n")
    .map((line) => (line ? indent + line : line))
    .join("\n");
  writeFileSync(file, `${text.replace(/\s*$/, "")}\n\n${block}\n`);
}

const wrote = (files: string[]) => files.forEach((file) => console.log(`  ${file}`));

const list = (value: string | null) =>
  (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

// --- team ------------------------------------------------------------------

function addTeam(name: string, opts: AddOptions, usage: string): string[] {
  const file = path.join(opts.specsDir, TEAMS_FILE);
  const contact = /^([a-z0-9][a-z0-9-]*):(.+)$/.exec(opts.contact ?? "");
  if (!contact) {
    throw new Usage(`${usage}: --contact <kind>:<address> is required - how the team is reached (slack:#orders, email:orders@acme.com)`);
  }
  if (opts.github !== null && !GITHUB_TEAM_RE.test(opts.github)) {
    throw new Usage(`${usage}: --github is <org>/<team-slug>, got '${opts.github}'`);
  }
  const entry = [
    `- name: ${name}`,
    `  title: ${scalar(opts.title ?? titleOf(name.replace(/^team-/, "")))}`,
    ...(opts.summary ? [`  summary: ${scalar(opts.summary)}`] : []),
    "  contacts:",
    `    - kind: ${contact[1]}`,
    `      address: ${scalar(contact[2].trim())}`,
    ...(opts.github ? [`  github: ${opts.github}`] : []),
  ].join("\n");
  if (!isFile(file)) {
    mkdirSync(opts.specsDir, { recursive: true });
    writeFileSync(
      file,
      "# The teams that own this system's services, and how each is reached.\n" +
        "# A service's `owner` names one of them.\n" +
        `apiVersion: sysspec/v1\nkind: Teams\nteams:\n${entry.replace(/^/gm, "  ")}\n`,
    );
    return [file];
  }
  if (loadTeams(opts.specsDir).some((team) => team.name === name)) throw new Usage(`${usage}: ${file} already has a team '${name}'`);
  appendEntry(file, "teams", entry);
  return [file];
}

// --- domain ----------------------------------------------------------------

function addDomain(name: string, opts: AddOptions, usage: string): string[] {
  const file = path.join(opts.specsDir, DOMAINS_FILE);
  const owner = ownerOf(opts, usage, "domain");
  if (!opts.summary) throw new Usage(`${usage}: --summary "<the business problem the domain is>" is required`);
  const entry = [
    `- name: ${name}`,
    `  title: ${scalar(opts.title ?? titleOf(name))}`,
    `  summary: ${scalar(opts.summary)}`,
    `  owner: ${owner}`,
  ].join("\n");
  if (!isFile(file)) {
    mkdirSync(opts.specsDir, { recursive: true });
    writeFileSync(
      file,
      "# The business problem areas this system is divided into, and the team\n" +
        "# that owns each. A service's `domain` names one of them.\n" +
        `apiVersion: sysspec/v1\nkind: Domains\ndomains:\n${entry.replace(/^/gm, "  ")}\n`,
    );
    return [file];
  }
  if (loadDomains(opts.specsDir).some((domain) => domain.name === name)) {
    throw new Usage(`${usage}: ${file} already has a domain '${name}'`);
  }
  appendEntry(file, "domains", entry);
  return [file];
}

// --- concepts --------------------------------------------------------------

function addConcepts(domain: string, opts: AddOptions, usage: string): string[] {
  const file = path.join(opts.specsDir, CONCEPTS_DIR, `${domain}.yaml`);
  if (isFile(file)) throw new Usage(`${usage}: ${file} is already there - add the concept to it`);
  const domains = isFile(path.join(opts.specsDir, DOMAINS_FILE)) ? loadDomains(opts.specsDir).map((d) => d.name) : null;
  if (domains !== null && !domains.includes(domain)) {
    throw new Usage(`${usage}: '${domain}' is not a domain in ${path.join(opts.specsDir, DOMAINS_FILE)} (${domains.join(", ")})`);
  }
  // A file of concepts has one at least, and what a word means is not
  // something to make up.
  const concept = opts.concept;
  if (!concept || !NAME_RE.test(concept) || !opts.definition) {
    throw new Usage(
      `${usage}: a concepts file starts with one concept, in its owner's words - ` +
        '--concept <name> --definition "<what it is>", and --owner <service> or --external',
    );
  }
  if ((opts.owner === null) === !opts.external) {
    throw new Usage(`${usage}: a concept has an owner or is external - pass --owner <service>, the service that is its source of truth, or --external`);
  }
  if (opts.owner !== null && !isFile(path.join(opts.specsDir, opts.owner, "service.yaml"))) {
    throw new Usage(`${usage}: --owner '${opts.owner}' is not a service under ${opts.specsDir}`);
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(
    file,
    [
      `# What the words of the ${domain} domain mean. A concept points into the`,
      "# contracts that represent it (represented_by) and never copies them; a",
      `# rule is held by the scenarios tagged @rule:${domain}.<concept>.<rule>.`,
      "apiVersion: sysspec/v1",
      "kind: Concepts",
      "concepts:",
      `  - name: ${concept}`,
      `    title: ${scalar(opts.title ?? titleOf(concept))}`,
      opts.external ? "    external: true" : `    owner: ${opts.owner}`,
      `    definition: ${scalar(opts.definition)}`,
      "",
    ].join("\n"),
  );
  return [file];
}

// --- client ----------------------------------------------------------------

function addClient(name: string, opts: AddOptions, usage: string): string[] {
  const dir = path.join(opts.specsDir, name);
  if (existsSync(dir)) throw new Usage(`${usage}: ${dir} is already there`);
  if (opts.type === null || !CLIENT_TYPES.includes(opts.type)) {
    throw new Usage(`${usage}: --type is required - what kind of client it is: ${CLIENT_TYPES.join(", ")}`);
  }
  if (!opts.summary) throw new Usage(`${usage}: --summary "<what it is and who uses it>" is required`);
  const owner = ownerOf(opts, usage, "client");
  const domain = domainOf(opts, usage);
  // A client is what it uses: one with nothing declared is refused by the
  // manifest lint, so it is asked for here.
  const pairs = (flag: "calls" | "reads", second: string) =>
    list(opts[flag]).map((item) => {
      const at = item.indexOf(":");
      if (at < 1 || at === item.length - 1) throw new Usage(`${usage}: --${flag} is <service>:<${second}>, got '${item}'`);
      const service = item.slice(0, at);
      if (!isFile(path.join(opts.specsDir, service, "service.yaml"))) {
        throw new Usage(`${usage}: --${flag} names '${service}', which is not a service under ${opts.specsDir}`);
      }
      return { service, rest: item.slice(at + 1) };
    });
  const calls = pairs("calls", "operation");
  const reads = pairs("reads", "data contract");
  const consumes = list(opts.consumes);
  if (!calls.length && !reads.length && !consumes.length) {
    throw new Usage(
      `${usage}: say what it uses - --calls <service>:<operation>, --consumes <channel address> or ` +
        "--reads <service>:<data contract>, each a comma-separated list",
    );
  }
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "client.yaml");
  writeFileSync(
    file,
    [
      "apiVersion: sysspec/v1",
      "kind: Client",
      `name: ${name}`,
      `title: ${scalar(opts.title ?? titleOf(name))}`,
      // Its release, <name>/v<version>: what its own repository pins. A
      // changed journey, or a change to what it uses, moves it.
      "version: 1.0.0",
      `type: ${opts.type}`,
      ...(opts.external ? ["external: true"] : []),
      ...(domain ? [`domain: ${domain.name}`] : []),
      `owner: ${owner}`,
      `summary: ${scalar(opts.summary)}`,
      // What it uses, held to the contracts by lint:manifest.
      ...(calls.length ? ["", "calls:", ...calls.flatMap((c) => [`  - service: ${c.service}`, `    operation: ${c.rest}`])] : []),
      ...(consumes.length ? ["", "consumes:", ...consumes.map((address) => `  - ${address}`)] : []),
      ...(reads.length ? ["", "reads:", ...reads.flatMap((r) => [`  - service: ${r.service}`, `    path: ${r.rest}`])] : []),
      "",
      "# What its users do, across the services it calls, is a journey: a feature",
      "# file under features/, each scenario tagged @operation:<id> with an",
      "# operation listed under calls.",
      "#",
      "# journeys:",
      "#   - path: features/<name>.feature",
      "#     version: 1.0.0",
      "#     summary: <what the journey is>",
      "",
    ].join("\n"),
  );
  return [file];
}

// --- service ---------------------------------------------------------------

const FEATURE_HEAD = `Feature: __SERVICE_TITLE__ starter
  The starter contract. Replace it with real behaviour. Every schema
  element must be named in a scenario, every operation has a scenario
  tagged @operation:<its name>, and the linter rejects references to
  events this service neither owns nor consumes.
`;

const FEATURE_HTTP = `
  __CREATE_TAGS__
  Scenario: Recording a name is accepted__AND_PUBLISHED__
    When the name "Ada" is recorded via create___THING___v1
    Then it is accepted
    And the __THING_WORDS__ carries the __THING___id, name and created_at__EVENT_STEP__

  @operation:create___THING___v1
  Scenario: An empty name is refused
    When an empty name is recorded via create___THING___v1
    Then it is refused as invalid
    And the problem body carries an error_code and message

  @operation:get___THING___v1
  Scenario: A record can be fetched by its id
    Given the name "Ada" was recorded via create___THING___v1
    When it is fetched by __THING___id via get___THING___v1
    Then it is found
    And the __THING_WORDS__ carries the __THING___id, name and created_at

  @operation:get___THING___v1
  Scenario: An unknown id is not found
    When an unknown __THING___id is fetched via get___THING___v1
    Then it is not found
    And the problem body carries an error_code and message

  @operation:get___THING___v1
  Scenario: Fetching with an id that is not a UUID is refused
    When the __THING___id "not-a-uuid" is fetched via get___THING___v1
    Then it is refused as invalid
    And the problem body carries an error_code and message
`;

const FEATURE_EVENTS = `
  @operation:publish___THING___created_v1
  Scenario: The event is published as a CloudEvents envelope
    When the name "Ada" is recorded
    Then a "__THING___created_v1" event is published on "__SERVICE__.created.v1"
    And the envelope carries specversion "1.0", a unique id, a subject and a time
    And the envelope source is /__SERVICE__ with datacontenttype "application/json"
    And its type is __ORG__.__SERVICE__.created.v1
    And the data carries the __THING___id, name and created_at
    And handlers dedupe on the envelope id
`;

const FEATURE_DATA = `
  Scenario: Each record is kept as a row
    When the name "Ada" is recorded
    Then the __TABLE__ table holds a row with its __THING___id, name and created_at
`;

function addService(name: string, opts: AddOptions, usage: string): string[] {
  const dir = path.join(opts.specsDir, name);
  if (existsSync(dir)) throw new Usage(`${usage}: ${dir} is already there`);
  const thing = opts.thing ?? "record";
  if (!THING_RE.test(thing)) throw new Usage(`${usage}: --thing is what the service is about, in lower_snake_case (order, gift_card), got '${thing}'`);
  const owner = ownerOf(opts, usage, "service");
  const domain = domainOf(opts, usage);

  let org = opts.org;
  const system = path.join(opts.specsDir, "system.yaml");
  if (org === null && isFile(system)) org = typeof readDoc(system).org === "string" ? readDoc(system).org : null;
  if (opts.events) {
    if (org === null) throw new Usage(`${usage}: --org <reverse-dns> is required for --events - ${system} does not say what the event types begin with`);
    if (!ORG_RE.test(org)) throw new Usage(`${usage}: the event namespace must be reverse-DNS (com.acme), got '${org}'`);
  }

  const title = opts.title ?? titleOf(name);
  const subs: Record<string, string> = {
    __SERVICE_TITLE__: title,
    __SERVICE__: name,
    __THING_TITLE__: titleOf(thing).replaceAll(" ", ""),
    __THING_WORDS__: thing.replaceAll("_", " "),
    __THING__: thing,
    __ORG__: org ?? "",
    __OWNER_TITLE__: titleOf(owner.replace(/^team-/, "")),
    __OWNER__: owner,
    __DOMAIN_TITLE__: domain?.title ?? title,
    __TABLE__: name.replaceAll("-", "_"),
    __EVENT_NOTE__: opts.events ? ` On success a ${thing}_created_v1 event is published.` : "",
    __CREATE_TAGS__: `@operation:create_${thing}_v1${opts.events ? ` @operation:publish_${thing}_created_v1` : ""}`,
    __AND_PUBLISHED__: opts.events ? " and its event is published" : "",
    __EVENT_STEP__: opts.events ? `\n    And a "${thing}_created_v1" event is published on "${name}.created.v1"` : "",
  };
  // The longest key first: __THING__ is inside __THING_TITLE__.
  const keys = Object.keys(subs).sort((a, b) => b.length - a.length);
  const fill = (text: string) => keys.reduce((out, key) => out.replaceAll(key, subs[key]), text);
  const from = (file: string) => fill(readFileSync(path.join(templates(), "service", file), "utf-8"));

  const files: [string, string][] = [];
  const artifacts: string[] = [];
  const artifact = (kind: string, rel: string, summary: string) =>
    artifacts.push(`  - kind: ${kind}\n    path: ${rel}\n    version: 1.0.0\n    gated: true\n    summary: ${summary}\n`);

  if (opts.events) {
    files.push([path.join(dir, "contracts", "asyncapi.v1.yaml"), from("asyncapi.v1.yaml")]);
    files.push([path.join(opts.mocksDir, `${name}.events.examples.yaml`), from("events.examples.yaml")]);
    artifact("asyncapi", "contracts/asyncapi.v1.yaml", "The starter event.");
  }
  if (opts.http) {
    files.push([path.join(dir, "contracts", "openapi.v1.yaml"), from("openapi.v1.yaml")]);
    files.push([path.join(opts.mocksDir, `${name}.rest.examples.yaml`), from("rest.examples.yaml")]);
    artifact("openapi", "contracts/openapi.v1.yaml", "The starter operations over HTTP.");
  }
  if (opts.http || opts.events || opts.data) {
    const feature =
      FEATURE_HEAD + (opts.http ? FEATURE_HTTP : "") + (opts.events ? FEATURE_EVENTS : "") + (opts.data ? FEATURE_DATA : "");
    files.push([path.join(dir, "features", "starter.feature"), fill(feature)]);
    artifact("feature", "features/starter.feature", "Acceptance criteria for the starter contract.");
  }
  if (opts.data) {
    files.push([path.join(dir, "contracts", "datacontract.v1.yaml"), from("datacontract.v1.yaml")]);
    artifact("data-contract", "contracts/datacontract.v1.yaml", "The starter table.");
  }

  const manifest = [
    "apiVersion: sysspec/v1",
    "kind: Service",
    `name: ${name}`,
    `title: ${scalar(title)}`,
    "version: 1.0.0",
    // Not yet anyone's dependency: no release tags, and the version gates
    // leave it alone. Removing the line is the first release.
    ...(opts.published ? [] : ["status: draft"]),
    ...(domain ? [`domain: ${domain.name}`] : []),
    `owner: ${owner}`,
    opts.summary ? `summary: ${scalar(opts.summary)}` : "summary: >\n  What the service does, in a sentence or two. Replace this.",
    ...(artifacts.length ? ["", "artifacts:", artifacts.join("\n").replace(/\n$/, "")] : []),
    ...(opts.events ? ["", "produces:", `  - ${name}.created.v1`] : []),
    "",
  ].join("\n");
  files.unshift([path.join(dir, "service.yaml"), manifest]);

  for (const [file] of files) {
    if (existsSync(file)) throw new Usage(`${usage}: ${file} is already there`);
  }
  for (const [file, text] of files) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return files.map(([file]) => file);
}

// ---------------------------------------------------------------------------

export function runAdd(kind: string | undefined, name: string | undefined, opts: AddOptions): number {
  const usage = `sysspec add ${kind ?? ""}`.trim();
  if (!kind || !(ADD_KINDS as readonly string[]).includes(kind)) {
    throw new Usage(`sysspec add: say what to add - ${ADD_KINDS.join(", ")}${kind ? `; got '${kind}'` : ""}`);
  }
  if (kind !== "team" && kind !== "domain" && !isDir(opts.specsDir)) {
    throw new Usage(`${usage}: no ${opts.specsDir}/ here - run it at the root of the spec repo, or pass --specs-dir`);
  }
  const what = kind === "concepts" ? "the domain's name" : `the ${kind}'s name`;
  const named = need(name, what, usage);
  // One namespace: a service, a client and an external system are each a
  // directory under the specs root.
  let files: string[];
  if (kind === "team") files = addTeam(named, opts, usage);
  else if (kind === "domain") files = addDomain(named, opts, usage);
  else if (kind === "concepts") files = addConcepts(named, opts, usage);
  else if (kind === "client") files = addClient(named, opts, usage);
  else files = addService(named, opts, usage);

  wrote(files);
  const next: Record<AddKind, string> = {
    team: `added the team ${named}.`,
    domain: `added the domain ${named}.`,
    concepts: `added ${named}'s concepts. 'sysspec lint manifest' holds each pointer and rule it gains.`,
    client: `added the client ${named}. 'sysspec lint manifest' holds what it uses to the contracts.`,
    service:
      `added the service ${named}` +
      (opts.published ? "." : ", as a draft: it has no releases until 'status: draft' is removed.") +
      (opts.http || opts.events || opts.data ? " Its contracts are a starter - replace them with what it does." : ""),
  };
  console.log(`\n${next[kind as AddKind]}`);
  return 0;
}

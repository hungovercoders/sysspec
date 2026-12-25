/** What a change would do if it merged: what it changes, in a reader's
 * terms; whether the gates allow it; and who it reaches.
 *
 * Nothing here decides anything. The verdict is the diff gates', run as
 * they are; the elements are the ones the catalog's history lists; the
 * reach is read from the manifests, as the linter holds them. This joins
 * the three, for a pull request's preview and its comment.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { clientDirs, CLIENT_FILE, clientUse, clientVersion, journeyVersions, loadClients } from "./clients.js";
import { runGate as compatGate, type CompatResult } from "./compat.js";
import { conceptFiles } from "./concepts.js";
import { loadManifests } from "./docs-gen.js";
import { scenarios } from "./features.js";
import { runGate as intentGate } from "./intent.js";
import { diffElements, levelOfChange, type ElementDiff } from "./release-diff.js";
import { inScope, scopeLabel, type Scope } from "./scope.js";
import { loadTeams } from "./teams.js";
import { baseReader, blob, changedSince, isFile, mergeBase, renamedSince, ruleTags, serviceStatus, splitLines } from "./util.js";
import { keptVerdict, verdictKey } from "./verdicts.js";
import { GATED_KINDS, listManifests, manifestVersions, runGate as versionGate, serviceVersion } from "./versioning.js";

type Dict = Record<string, any>;

export interface Reach {
  team: string;
  title: string;
  contacts: { kind: string; address: string; url?: string }[];
}

export interface Touch {
  /** `channel`, `operation` or `data`, and its name. */
  kind: "channel" | "operation" | "data";
  name: string;
  added: string[];
  removed: string[];
  changed: string[];
}

export interface ChangedArtifact {
  path: string;
  kind: string;
  state: "new" | "changed" | "removed";
  version_before: string | null;
  version_now: string | null;
  /** The step the versions declare: first, breaking, additive, clarifying or none. */
  declared: string;
  /** What check:compat made of it, where it classifies the kind. */
  compat?: CompatResult["verdict"];
  diff: ElementDiff;
}

export interface User {
  kind: "service" | "client";
  name: string;
  title: string;
  talk_to?: Reach;
  uses: { kind: Touch["kind"]; name: string }[];
  /** Of what it uses, what this change touches. Empty: not affected. */
  touched: Touch[];
  affected: boolean;
  /** Only additions: nothing it reads went or changed. */
  additions_only: boolean;
  /** A client's journeys that take a touched operation. */
  journeys?: { path: string; scenarios: string[] }[];
}

export interface ChangedService {
  name: string;
  title: string;
  status: string;
  owner: string;
  talk_to?: Reach;
  version_before: string | null;
  version_now: string | null;
  declared: string;
  artifacts: ChangedArtifact[];
  reaches: User[];
}

export interface GateResult {
  gate: "check:version" | "check:compat" | "check:intent";
  /** null: the gate could not run, and `lines` says why. */
  ok: boolean | null;
  lines: string[];
}

export interface ChangeReport {
  present: boolean;
  /** Why there is nothing to show, when there is not. */
  reason?: string;
  base: string;
  merge_base?: string;
  /** null when the gates were not run. */
  allowed?: boolean | null;
  gates?: GateResult[];
  services?: ChangedService[];
  journeys?: {
    client: string;
    title: string;
    talk_to?: Reach;
    path: string;
    state: ChangedArtifact["state"];
    version_before: string | null;
    version_now: string | null;
    diff: ElementDiff;
  }[];
  /** Clients whose own release moves, or whose list of what they use changed. */
  clients?: {
    client: string;
    title: string;
    talk_to?: Reach;
    version_before: string | null;
    version_now: string | null;
    /** What it calls, consumes and reads, as one line each. */
    uses: { added: string[]; removed: string[] };
  }[];
  rules?: { id: string; statement: string | null; scenarios: { path: string; scenario: string; what: string }[] }[];
  /** Changed under specs/ and not versioned: held by the linter. */
  also_changed?: string[];
}

const readYaml = (text: string | null): Dict => {
  if (text === null) return {};
  try {
    return (parse(text) ?? {}) as Dict;
  } catch {
    return {};
  }
};

const refName = (node: any): string | null =>
  node && typeof node.$ref === "string" ? (node.$ref.split("/").pop() ?? null) : null;

/** An event contract's own names, resolved to the addresses consumers
 * know: message -> channels that carry it, operation -> its channel. */
function asyncNames(doc: Dict): { addresses: Set<string>; byMessage: Map<string, Set<string>>; byOperation: Map<string, string> } {
  const addresses = new Set<string>();
  const byMessage = new Map<string, Set<string>>();
  const byKey = new Map<string, string>();
  for (const [key, channel] of Object.entries<Dict>(doc.channels ?? {})) {
    if (!channel?.address) continue;
    const address = String(channel.address);
    addresses.add(address);
    byKey.set(key, address);
    for (const [name, message] of Object.entries<any>(channel.messages ?? {})) {
      for (const m of new Set([name, refName(message) ?? name])) {
        byMessage.set(m, (byMessage.get(m) ?? new Set()).add(address));
      }
    }
  }
  const byOperation = new Map<string, string>();
  for (const [name, op] of Object.entries<Dict>(doc.operations ?? {})) {
    const address = byKey.get(refName(op?.channel) ?? "");
    if (address) byOperation.set(name, address);
  }
  return { addresses, byMessage, byOperation };
}

function operationIds(doc: Dict): string[] {
  const out: string[] = [];
  for (const [route, item] of Object.entries<Dict>(doc.paths ?? {})) {
    for (const method of ["get", "put", "post", "delete", "patch", "head", "options"]) {
      const op = item?.[method];
      if (!op) continue;
      out.push(typeof op.operationId === "string" ? op.operationId : `${method.toUpperCase()} ${route}`);
    }
  }
  return out;
}

/** scenario -> the rules it is tagged as holding. */
function scenarioRules(text: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let pending: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("@")) {
      pending.push(line);
      continue;
    }
    const opens = /^(?:Scenario Outline|Scenario Template|Scenario|Example):\s*(.*)$/.exec(line);
    if (opens) out.set(opens[1].trim(), ruleTags(pending.join("\n")));
    pending = [];
  }
  return out;
}

/** A gate's verdict on this change: the one a run of the gate just
 * left, where nothing it reads has changed since; else the gate, run
 * as it is, keeping what it printed. */
function gate(
  name: GateResult["gate"],
  key: string | null,
  fn: () => number,
  observe: (result: CompatResult) => void = () => {},
): GateResult {
  const kept = key === null ? null : keptVerdict(name, key);
  if (kept && (name !== "check:compat" || kept.compat)) {
    for (const result of kept.compat ?? []) observe(result);
    return { gate: name, ok: kept.ok, lines: kept.ok ? [] : kept.lines };
  }
  const lines: string[] = [];
  const [log, error] = [console.log, console.error];
  const keep = (...parts: unknown[]) => {
    lines.push(...parts.map(String).join(" ").split("\n"));
  };
  console.log = keep;
  console.error = keep;
  try {
    const rc = fn();
    return { gate: name, ok: rc === 0, lines: rc === 0 ? [] : lines.filter((l) => l.trim()) };
  } catch (err) {
    return { gate: name, ok: null, lines: [`could not run: ${(err as Error).message}`] };
  } finally {
    console.log = log;
    console.error = error;
  }
}

export interface ChangeOptions {
  /** Run the diff gates for the verdict (default true). */
  gates?: boolean;
  /** The services and clients to report on: the change as far as they go. */
  scope?: Scope;
}

export function buildChange(base: string, specsDir: string, opts: ChangeOptions = {}): ChangeReport {
  const mb = mergeBase(base);
  if (mb === null) return { present: false, base, reason: `no history in common with ${base}` };
  const prefix = `${specsDir.replace(/\/+$/, "")}/`;
  const scope = opts.scope ?? null;
  const changed = changedSince(mb)
    .filter((f) => f.startsWith(prefix))
    .filter((f) => inScope(scope, f.slice(prefix.length).split("/")[0]));
  if (changed.length === 0) {
    const where = scope === null ? `under ${prefix}` : `of ${scopeLabel(scope)}`;
    return { present: false, base, merge_base: mb, reason: `nothing ${where} differs from ${base}` };
  }
  const changedSet = new Set(changed);
  const atBase = baseReader(mb, specsDir);
  const moved = renamedSince(mb);

  const teams = new Map(loadTeams(specsDir).map((t) => [t.name, t]));
  const reach = (owner: unknown): Reach | undefined => {
    const t = teams.get(String(owner ?? ""));
    return t ? { team: t.name, title: t.title, contacts: t.contacts } : undefined;
  };
  const manifests = loadManifests(specsDir);
  const clients = loadClients(specsDir);

  // -- the verdict: the gates, as they are -----------------------------------
  const compat = new Map<string, CompatResult["verdict"]>();
  const noted = (r: CompatResult): void => void compat.set(r.path, r.verdict);
  // A kept verdict is the whole suite's: a scoped report asks the gates itself.
  const key = opts.gates === false || scope !== null ? null : verdictKey(mb, specsDir);
  const gates: GateResult[] =
    opts.gates === false
      ? []
      : [
          gate("check:version", key, () => versionGate(base, specsDir, false, scope)),
          gate("check:compat", key, () => compatGate(base, scope, specsDir, false, noted), noted),
          gate("check:intent", key, () => intentGate(base, scope, specsDir)),
        ];

  const accounted = new Set<string>();
  const rules = new Map<string, { path: string; scenario: string; what: string }[]>();
  const noteRules = (file: string, before: string | null, now: string | null, diff: ElementDiff) => {
    const [was, is] = [scenarioRules(before ?? ""), scenarioRules(now ?? "")];
    const seen = (name: string, what: string, from: Map<string, string[]>) => {
      for (const id of from.get(name) ?? []) rules.set(id, [...(rules.get(id) ?? []), { path: file, scenario: name, what }]);
    };
    for (const name of diff.added) seen(name, "added", is);
    for (const name of diff.removed) seen(name, "removed", was);
    for (const name of diff.changed) seen(name, "changed", is);
    // A rule a scenario stopped or started holding, its steps untouched.
    for (const [name, ids] of is) {
      if (!was.has(name) || diff.changed.includes(name)) continue;
      const old = new Set(was.get(name));
      for (const id of ids.filter((i) => !old.has(i))) rules.set(id, [...(rules.get(id) ?? []), { path: file, scenario: name, what: "now holds it" }]);
      for (const id of [...old].filter((i) => !ids.includes(i))) rules.set(id, [...(rules.get(id) ?? []), { path: file, scenario: name, what: "no longer holds it" }]);
    }
  };

  // -- the services ----------------------------------------------------------
  const services: ChangedService[] = [];
  for (const manifestPath of listManifests(specsDir)) {
    const serviceDir = manifestPath.slice(0, manifestPath.lastIndexOf("/"));
    const name = serviceDir.split("/").pop()!;
    if (!inScope(scope, name)) continue;
    const manifestText = readFileSync(manifestPath, "utf-8");
    const baseManifest = atBase(manifestPath);
    const now = manifestVersions(manifestText);
    const before = manifestVersions(baseManifest);
    const m = readYaml(manifestText);

    const touches = new Map<string, Touch>();
    const touch = (kind: Touch["kind"], what: string, how: "added" | "removed" | "changed", element: string) => {
      const key = `${kind}:${what}`;
      const t = touches.get(key) ?? { kind, name: what, added: [], removed: [], changed: [] };
      if (!t[how].includes(element)) t[how].push(element);
      touches.set(key, t);
    };

    // Every event operation of the service, base and head, to its channel:
    // a scenario is tagged with the operation, a consumer knows the address.
    const sendChannel = new Map<string, string>();
    for (const versions of [before, now]) {
      for (const [rel, [kind]] of versions) {
        if (kind !== "asyncapi") continue;
        const text = versions === now && isFile(`${serviceDir}/${rel}`) ? readFileSync(`${serviceDir}/${rel}`, "utf-8") : atBase(`${serviceDir}/${rel}`);
        for (const [op, address] of asyncNames(readYaml(text)).byOperation) sendChannel.set(op, address);
      }
    }

    const artifacts: ChangedArtifact[] = [];
    const continued = new Set<string>();
    for (const [rel, [kind, versionNow]] of now) {
      const full = `${serviceDir}/${rel}`;
      if (!GATED_KINDS.has(kind)) continue;
      const wasFull = moved.get(full) ?? full;
      const wasRel = wasFull.slice(serviceDir.length + 1);
      if (wasRel !== rel && before.has(wasRel)) continued.add(wasRel);
      const versionBefore = before.get(wasRel)?.[1] ?? null;
      if (!changedSet.has(full) && versionBefore === versionNow) continue;
      accounted.add(full);
      const nowText = isFile(full) ? readFileSync(full, "utf-8") : "";
      const baseText = blob(mb, wasFull);
      const diff = diffElements(kind, baseText, nowText);
      artifacts.push({
        path: rel,
        kind,
        state: baseText === null ? "new" : "changed",
        version_before: versionBefore,
        version_now: versionNow,
        declared: levelOfChange(versionBefore, String(versionNow ?? "")),
        ...(compat.has(full) ? { compat: compat.get(full) } : {}),
        diff,
      });
      collect(kind, rel, baseText, nowText, diff);
      if (kind === "feature") noteRules(full, baseText, nowText, diff);
    }
    for (const [rel, [kind, versionBefore]] of before) {
      if (now.has(rel) || continued.has(rel) || !GATED_KINDS.has(kind)) continue;
      const full = `${serviceDir}/${rel}`;
      accounted.add(full);
      const baseText = blob(mb, full);
      const diff = diffElements(kind, baseText, "");
      artifacts.push({ path: rel, kind, state: "removed", version_before: versionBefore, version_now: null, declared: "breaking", diff });
      collect(kind, rel, baseText, "", diff);
      if (kind === "feature") noteRules(full, baseText, "", diff);
    }

    function collect(kind: string, rel: string, baseText: string | null, nowText: string, diff: ElementDiff): void {
      const hows = ["added", "removed", "changed"] as const;
      if (kind === "asyncapi") {
        const names = [asyncNames(readYaml(baseText)), asyncNames(readYaml(nowText))];
        for (const how of hows) {
          for (const element of diff[how]) {
            const head = element.split(" ")[0];
            const addresses = names.some((n) => n.addresses.has(element))
              ? [element]
              : names.flatMap((n) => [...(n.byMessage.get(head) ?? [])]);
            for (const address of new Set(addresses)) touch("channel", address, how, element);
          }
        }
      } else if (kind === "openapi") {
        const ids = [...new Set([...operationIds(readYaml(baseText)), ...operationIds(readYaml(nowText))])].sort((a, b) => b.length - a.length);
        for (const how of hows) {
          for (const element of diff[how]) {
            const id = ids.find((i) => element === i || element.startsWith(`${i} `));
            if (id) touch("operation", id, how, element);
          }
        }
      } else if (kind === "data-contract") {
        for (const how of hows) for (const element of diff[how]) touch("data", rel, how, element);
      } else if (kind === "feature") {
        const [was, is] = [scenarios(baseText ?? ""), scenarios(nowText)];
        const tagged = (scenario: string, how: (typeof hows)[number]) => {
          const ops = new Set([...(was.get(scenario)?.operations ?? []), ...(is.get(scenario)?.operations ?? [])]);
          for (const op of ops) {
            const address = sendChannel.get(op);
            if (address) touch("channel", address, how, `scenario: ${scenario}`);
            else touch("operation", op, how, `scenario: ${scenario}`);
          }
        };
        for (const how of hows) for (const scenario of diff[how]) tagged(scenario, how);
      }
    }

    const versionNow = serviceVersion(manifestText);
    const versionBefore = serviceVersion(baseManifest);
    if (artifacts.length === 0 && versionNow === versionBefore) continue;
    if (changedSet.has(manifestPath)) accounted.add(manifestPath);

    // -- who uses this service, and what of theirs is touched ----------------
    const produces = new Set<string>((m.produces ?? []).map(String));
    const users: User[] = [];
    const user = (
      kind: User["kind"],
      who: { name: string; title: string; owner: unknown },
      uses: User["uses"],
      journeys?: { path: string; scenarios: { name: string; operations: string[] }[] }[],
    ) => {
      if (uses.length === 0) return;
      const touched = uses.map((u) => touches.get(`${u.kind}:${u.name}`)).filter((t): t is Touch => t !== undefined);
      const ops = new Set(touched.filter((t) => t.kind === "operation").map((t) => t.name));
      const taking = (journeys ?? [])
        .map((j) => ({ path: j.path, scenarios: j.scenarios.filter((s) => s.operations.some((o) => ops.has(o))).map((s) => s.name) }))
        .filter((j) => j.scenarios.length);
      users.push({
        kind,
        name: who.name,
        title: who.title,
        ...(reach(who.owner) ? { talk_to: reach(who.owner) } : {}),
        uses,
        touched,
        affected: touched.length > 0,
        additions_only: touched.length > 0 && touched.every((t) => t.removed.length === 0 && t.changed.length === 0),
        ...(taking.length ? { journeys: taking } : {}),
      });
    };
    for (const other of manifests) {
      if (other.name === name) continue;
      user("service", { name: other.name, title: other.title ?? other.name, owner: other.owner }, [
        ...(other.consumes ?? []).map(String).filter((a: string) => produces.has(a)).map((a: string) => ({ kind: "channel" as const, name: a })),
        ...(Array.isArray(other.calls) ? other.calls : [])
          .filter((c: Dict) => c?.service === name && c?.operation)
          .map((c: Dict) => ({ kind: "operation" as const, name: String(c.operation) })),
      ]);
    }
    for (const c of clients) {
      user(
        "client",
        c,
        [
          ...c.consumes.filter((a) => produces.has(a)).map((a) => ({ kind: "channel" as const, name: a })),
          ...c.calls.filter((x) => x.service === name).map((x) => ({ kind: "operation" as const, name: x.operation })),
          ...c.reads.filter((x) => x.service === name).map((x) => ({ kind: "data" as const, name: x.path })),
        ],
        c.journeys,
      );
    }

    services.push({
      name,
      title: String(m.title ?? name),
      status: serviceStatus(manifestText) ?? "published",
      owner: String(m.owner ?? ""),
      ...(reach(m.owner) ? { talk_to: reach(m.owner) } : {}),
      version_before: versionBefore,
      version_now: versionNow,
      declared: levelOfChange(versionBefore, String(versionNow ?? "")),
      artifacts,
      reaches: users.sort((a, b) => Number(b.affected) - Number(a.affected) || a.name.localeCompare(b.name)),
    });
  }

  // -- journeys: gated like features, pinned by nobody -----------------------
  const journeys: NonNullable<ChangeReport["journeys"]> = [];
  const movedClients: NonNullable<ChangeReport["clients"]> = [];
  const usesOf = (text: string | null) => {
    const use = clientUse(text === null ? {} : readYaml(text));
    return [
      ...use.calls.map((c) => `calls ${c.service} ${c.operation}`),
      ...use.consumes.map((a) => `consumes ${a}`),
      ...use.reads.map((r) => `reads ${r.service} ${r.path}`),
    ];
  };
  for (const dir of clientDirs(specsDir)) {
    if (!inScope(scope, path.basename(dir))) continue;
    const manifestPath = `${dir}/${CLIENT_FILE}`;
    const manifestText = readFileSync(manifestPath, "utf-8");
    const m = readYaml(manifestText);
    const now = journeyVersions(manifestText);
    const before = journeyVersions(atBase(manifestPath));
    const who = { client: path.basename(dir), title: String(m.title ?? path.basename(dir)), ...(reach(m.owner) ? { talk_to: reach(m.owner) } : {}) };
    for (const rel of new Set([...now.keys(), ...before.keys()])) {
      const full = `${dir}/${rel}`;
      const [versionBefore, versionNow] = [before.get(rel) ?? null, now.get(rel) ?? null];
      if (!changedSet.has(full) && versionBefore === versionNow) continue;
      accounted.add(full);
      const baseText = blob(mb, full);
      const nowText = now.has(rel) && isFile(full) ? readFileSync(full, "utf-8") : "";
      const diff = diffElements("feature", baseText, nowText);
      journeys.push({
        ...who,
        path: rel,
        state: baseText === null ? "new" : now.has(rel) ? "changed" : "removed",
        version_before: versionBefore,
        version_now: versionNow,
        diff,
      });
      noteRules(full, baseText, nowText, diff);
    }
    if (changedSet.has(manifestPath) && journeys.some((j) => j.client === who.client)) accounted.add(manifestPath);
    // The client's own release, where it has one: what its repository pins.
    const baseManifest = atBase(manifestPath);
    const [verBefore, verNow] = [clientVersion(baseManifest), clientVersion(manifestText)];
    const [usedBefore, usedNow] = [usesOf(baseManifest), usesOf(manifestText)];
    const uses = {
      added: usedNow.filter((u) => !usedBefore.includes(u)),
      removed: baseManifest === null ? [] : usedBefore.filter((u) => !usedNow.includes(u)),
    };
    if (verNow !== verBefore || ((verNow ?? verBefore) !== null && baseManifest !== null && (uses.added.length || uses.removed.length))) {
      movedClients.push({ ...who, version_before: verBefore, version_now: verNow, uses: baseManifest === null ? { added: [], removed: [] } : uses });
      accounted.add(manifestPath);
    }
  }

  // -- the rules those scenarios hold ----------------------------------------
  const statements = new Map<string, string>();
  for (const [domain, file] of conceptFiles(specsDir)) {
    for (const c of readYaml(readFileSync(file, "utf-8")).concepts ?? []) {
      for (const r of c?.rules ?? []) {
        if (c?.name && r?.id) statements.set(`${domain}.${c.name}.${r.id}`, String(r.statement ?? ""));
      }
    }
  }

  const ran = gates.length > 0;
  return {
    present: true,
    base,
    merge_base: mb,
    allowed: !ran ? null : gates.some((g) => g.ok === null) ? null : gates.every((g) => g.ok),
    gates,
    services,
    journeys,
    clients: movedClients,
    rules: [...rules]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, held]) => ({ id, statement: statements.get(id) ?? null, scenarios: held })),
    also_changed: changed.filter((f) => !accounted.has(f)).sort(),
  };
}

// -- as Markdown --------------------------------------------------------------

const arrow = (a: string | null, b: string | null) => (a === b ? `${b}` : `${a ?? "new"} → ${b ?? "removed"}`);

const STEP: Record<string, string> = {
  first: "first release",
  breaking: "major",
  additive: "minor",
  clarifying: "patch",
  none: "no bump",
};

const COMPAT: Record<string, string> = {
  additive: "compatible",
  breaking: "breaking",
  behaviour: "existing behaviour changed",
  new: "new",
  unclassified: "not classified",
};

function reachedBy(r: Reach | undefined): string {
  if (!r) return "";
  const where = r.contacts.map((c) => c.address).join(", ");
  return ` (${r.team}${where ? ` · ${where}` : ""})`;
}

/** The first line of the Markdown: what a pull request's sticky comment
 * is found by, and whether there is a change to say anything about. */
export const MARKER = { present: "<!-- sysspec-change: present -->", none: "<!-- sysspec-change: none -->" };

/** What a user of something touched has to do about it. */
export function owes(u: Pick<User, "touched" | "additions_only">): string {
  if (u.additions_only) return "nothing to do: only additions to what it uses";
  return u.touched.some((t) => t.removed.length)
    ? "to change: something it uses was removed"
    : "to check: something it uses changed";
}

export function renderMarkdown(report: ChangeReport): string {
  if (!report.present) return `${MARKER.none}\nNo change to the specs against \`${report.base}\`: ${report.reason}.\n`;
  const out: string[] = [MARKER.present];
  const failing = (report.gates ?? []).filter((g) => g.ok === false);
  const unknown = (report.gates ?? []).filter((g) => g.ok === null);
  out.push(
    report.allowed === true
      ? "### ✔ Allowed: the gates accept this change"
      : report.allowed === false
        ? `### ✖ Refused by ${failing.map((g) => `\`${g.gate}\``).join(", ")}`
        : unknown.length
          ? `### ? Not decided: ${unknown.map((g) => `\`${g.gate}\``).join(", ")} could not run`
          : "### The change (gates not run)",
    "",
  );
  for (const g of [...failing, ...unknown]) {
    out.push(`<details><summary><code>${g.gate}</code></summary>`, "", "```text", ...g.lines.slice(0, 40), "```", "", "</details>", "");
  }

  if (!report.services?.length && !report.journeys?.length && !report.clients?.length) {
    out.push("No gated artifact changed: no contract, feature file or journey, so no version moves and nobody is reached.", "");
  }
  for (const s of report.services ?? []) {
    out.push(
      `#### ${s.title} \`${arrow(s.version_before, s.version_now)}\` (${STEP[s.declared] ?? s.declared}${s.status === "draft" ? ", draft: not released" : ""})`,
      "",
    );
    for (const a of s.artifacts) {
      const tag = a.state === "removed" ? "removed" : a.compat ? COMPAT[a.compat] : a.state === "new" ? "new" : "";
      out.push(`- \`${a.path}\` \`${arrow(a.version_before, a.version_now)}\`${tag ? ` — ${tag}` : ""}`);
      const show = (sign: string, items: string[]) => {
        for (const item of items.slice(0, 12)) out.push(`  - ${sign} \`${item}\``);
        if (items.length > 12) out.push(`  - ${sign} … and ${items.length - 12} more`);
      };
      show("+", a.diff.added);
      show("−", a.diff.removed);
      show("~", a.diff.changed);
    }
    out.push("");
    const affected = s.reaches.filter((u) => u.affected);
    const untouched = s.reaches.filter((u) => !u.affected);
    if (s.reaches.length === 0) {
      out.push("Nothing in these specs uses it.", "");
    } else {
      out.push("**Who it reaches**", "");
      for (const u of affected) {
        out.push(
          `- **${u.name}** (${u.kind})${reachedBy(u.talk_to)} — ${owes(u)}: ${u.touched.map((t) => `\`${t.name}\``).join(", ")}`,
        );
        for (const j of u.journeys ?? []) out.push(`  - journey \`${j.path}\`: ${j.scenarios.map((x) => `“${x}”`).join(", ")}`);
      }
      if (untouched.length) {
        out.push(`- not touched: ${untouched.map((u) => `${u.name}${reachedBy(u.talk_to)}`).join("; ")}`);
      }
      out.push("");
    }
  }

  for (const j of report.journeys ?? []) {
    out.push(`#### ${j.title}: journey \`${j.path}\` \`${arrow(j.version_before, j.version_now)}\`${reachedBy(j.talk_to)}`, "");
    for (const item of j.diff.added) out.push(`- + “${item}”`);
    for (const item of j.diff.removed) out.push(`- − “${item}”`);
    for (const item of j.diff.changed) out.push(`- ~ “${item}”`);
    out.push("");
  }

  for (const c of report.clients ?? []) {
    out.push(`#### ${c.title} \`${arrow(c.version_before, c.version_now)}\` (client)${reachedBy(c.talk_to)}`, "");
    for (const item of c.uses.added) out.push(`- + ${item}`);
    for (const item of c.uses.removed) out.push(`- − ${item}`);
    out.push(
      c.version_now === null
        ? "It has no version now, so it is released by nobody."
        : c.version_now === c.version_before
          ? `What it uses changed and its version did not: its repository pins \`${c.client}/v${c.version_now}\`, which would not say so.`
          : `Released as \`${c.client}/v${c.version_now}\` when this merges: what its own repository pins.`,
      "",
    );
  }

  if (report.rules?.length) {
    out.push("**Rules touched**", "");
    for (const r of report.rules) {
      out.push(`- \`${r.id}\`${r.statement ? `: ${r.statement}` : " (no such rule in the concepts files)"}`);
      for (const s of r.scenarios) out.push(`  - ${s.what}: “${s.scenario}” (\`${s.path}\`)`);
    }
    out.push("");
  }
  if (report.also_changed?.length) {
    out.push("**Also changed, held by the linter and not versioned**", "", ...report.also_changed.map((f) => `- \`${f}\``), "");
  }
  return out.join("\n").replace(/\n+$/, "\n");
}

export function runChange(base: string, specsDir: string, format: string, gates = true, scope: Scope = null): number {
  const report = buildChange(base, specsDir, { gates, scope });
  process.stdout.write(format === "json" ? `${JSON.stringify(report, null, 2)}\n` : renderMarkdown(report));
  return 0;
}

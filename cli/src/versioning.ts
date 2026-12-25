/** Fail when a gated artifact changes without its declared version moving.
 *
 * Gated artifacts are contracts of record: AsyncAPI, OpenAPI, ODCS data
 * contracts, and Gherkin feature files. Docs are ungated and free to edit.
 *
 * The manifest is the single source of truth for an artifact's version, so
 * there is no second place to forget to update.
 */

import { asScope, inScope } from "./scope.js";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { BASELINE_FILE, describe as describeOwed, grown, readBaseline } from "./baseline.js";
import { CLIENT_FILE, clientUseKey, clientVersion, journeyVersions, versionLine } from "./clients.js";
import { Found, pass, refuse } from "./findings.js";

const GATE = "check version";
import {
  baseReader,
  blob,
  changedSince,
  Exit,
  firstChangedLine,
  git,
  isRankable,
  lineHolding,
  loadYaml,
  majorOf,
  mergeBase,
  missingBase,
  orderVersions,
  pyRepr,
  renamedSince,
  serviceStatus,
  splitLines,
} from "./util.js";

export const GATED_KINDS = new Set(["asyncapi", "openapi", "data-contract", "feature", "slo"]);

export function listManifests(specsDir: string): string[] {
  const manifests = splitLines(git("ls-files", `${specsDir}/*/service.yaml`)).sort();
  if (manifests.length === 0) {
    throw new Exit(
      `no service manifests found under ${specsDir}/*/service.yaml - ` +
        "wrong --specs-dir, or the manifests are not committed",
    );
  }
  // The gates read each manifest several times over, as text. One that is
  // not YAML is refused here, by name, before any of them meets it.
  for (const manifest of manifests) loadYaml(manifest);
  return manifests;
}

/** Map artifact path -> [kind, version] for gated artifacts. */
export function manifestVersions(text: string | null): Map<string, [string, string | null]> {
  const out = new Map<string, [string, string | null]>();
  if (text === null) return out;
  const doc = (parse(text) ?? {}) as Record<string, any>;
  for (const a of doc.artifacts ?? []) {
    const kind = a.kind;
    const gated = "gated" in a && a.gated !== undefined ? a.gated : GATED_KINDS.has(kind);
    if (gated) out.set(a.path, [kind, a.version != null ? String(a.version) : null]);
  }
  return out;
}

/** Top-level contract-surface version of a manifest. */
export function serviceVersion(text: string | null): string | null {
  if (text === null) return null;
  const doc = (parse(text) ?? {}) as Record<string, any>;
  return doc.version != null ? String(doc.version) : null;
}

/** How a version moved, when it did not simply go up. */
export interface NotABump {
  kind: "backwards" | "lost" | "same" | "unrankable" | "unordered";
  message: string;
}

/** Why a version change is not a plain bump, or null when it is one (or
 * did not change). A version only goes up: a downgrade would re-tag a
 * surface consumers may already have pinned. Ordering is the one both
 * version gates share (util.orderVersions). "same" is an equal version
 * respelled - harmless on its own, never the bump a change needs;
 * "unrankable" is a rankable version replaced by one no rule can rank
 * (1.2.3 -> dev, or an empty string) - the direction is lost, so it fails
 * like a downgrade; "unordered" is any other change no rule can rank
 * (from an unrankable version, or across schemes), accepted by callers
 * with a note. `what` names the version in messages. */
export function notABump(
  now: string | null,
  before: string | null,
  what = "version",
): NotABump | null {
  if (before === null || now === before) return null;
  if (now === null) return { kind: "lost", message: `lost its ${what} (was ${before})` };
  const order = orderVersions(now, before);
  if (order === null && isRankable(before) && !isRankable(now)) {
    return {
      kind: "unrankable",
      message: `${what} ${before} -> ${pyRepr(now)} is not a version any rule here can rank - versions only go up`,
    };
  }
  if (order === null) {
    return {
      kind: "unordered",
      message: `${what} ${before} -> ${now}: cannot order these versions; accepted`,
    };
  }
  if (order < 0) {
    return {
      kind: "backwards",
      message: `${what} moved backwards ${before} -> ${now} - versions only go up`,
    };
  }
  if (order === 0) {
    // The same version: the difference is build metadata or spelling
    // (a `v` prefix, 1.2 vs 1.2.0), and the message should say which.
    const build = (v: string) => v.split("+")[1] ?? "";
    return {
      kind: "same",
      message: build(before) !== build(now)
        ? `${what} ${before} -> ${now} differs only in build metadata - not a bump`
        : `${what} ${before} -> ${now} is the same version, respelled - not a bump`,
    };
  }
  return null;
}

export function runGate(
  base: string,
  specsDir: string,
  allowMissingBase = false,
  only: string | readonly string[] | null = null,
): number {
  const scope = asScope(only);
  // Diff the working tree against the merge-base so the gate also bites in
  // the pre-commit hook, not only on committed CI state.
  const mb = mergeBase(base);
  if (mb === null) return missingBase(base, allowMissingBase, GATE);
  const changed = new Set(changedSince(mb));
  const moved = renamedSince(mb);
  const atBase = baseReader(mb, specsDir);

  const failures: Found[] = [];
  let checked = 0;
  // A finding about a changed file points at its first changed line; one
  // about a version, at the line of the manifest that declares it.
  const changedAt = (file: string) => firstChangedLine(mb, file);

  for (const manifestPath of listManifests(specsDir)) {
    const serviceDir = manifestPath.slice(0, manifestPath.lastIndexOf("/"));
    const service = serviceDir.split("/").pop()!;
    if (!inScope(scope, service)) continue;

    const manifestText = readFileSync(manifestPath, "utf-8");
    // Baseline from the merge-base, matching the diff scope above — the
    // base ref's head may have moved past it.
    const baseText = atBase(manifestPath);
    const statusNow = serviceStatus(manifestText);
    const statusBefore = serviceStatus(baseText);
    if (statusNow === "draft") {
      if (statusBefore !== null && statusBefore !== "draft") {
        failures.push({
          message: `${service}: a ${statusBefore} service cannot return to draft - its releases are pinned`,
          file: manifestPath,
          line: lineHolding(manifestText, "status:"),
          service,
          rule: "returned-to-draft",
        });
      } else {
        console.log(`draft, not versioned yet: ${service}`);
      }
      continue;
    }
    if (statusBefore === "draft") {
      // Leaving draft is the first publication: there is no release to
      // have bumped from, and from here every gate applies.
      console.log(`published for the first time: ${service} @ ${serviceVersion(manifestText)}`);
      checked += 1;
      continue;
    }
    const now = manifestVersions(manifestText);
    const before = manifestVersions(baseText);

    let artifactBumped = false;
    let artifactMajorBumped = false;
    const continued = new Set<string>();

    for (const [rel, [kind, versionNow]] of now) {
      const full = `${serviceDir}/${rel}`;
      // A moved artifact carries on from the version it was published at.
      const was = (moved.get(full) ?? full).slice(serviceDir.length + 1);
      if (was !== rel && before.has(was)) continued.add(was);
      const versionBefore = before.get(was)?.[1] ?? null;
      const fileChanged = changed.has(full);

      // Direction is checked for every declared version, not only when the
      // artifact's file changed: a manifest-only downgrade re-tags too. A
      // respelling of the same version is harmless on an untouched file,
      // but never counts as the bump a changed file needs.
      const wrong = notABump(versionNow, versionBefore);
      if (wrong?.kind === "unordered") {
        if (fileChanged) console.log(`note: ${full} ${wrong.message}`);
      } else if (wrong && (wrong.kind !== "same" || fileChanged)) {
        failures.push({
          message: `${full} (${kind}) ${wrong.message}`,
          file: manifestPath,
          line: lineHolding(manifestText, rel),
          service,
          rule: `version-${wrong.kind}`,
        });
        continue;
      }
      if (!fileChanged) continue;
      checked += 1;

      if (versionBefore === null) {
        console.log(`new gated artifact: ${full} @ ${versionNow}`);
        artifactBumped = true;
      } else if (versionBefore === versionNow) {
        failures.push({
          message: `${full} (${kind}) changed but version stayed at ${versionBefore}`,
          file: full,
          line: changedAt(full),
          service,
          rule: "changed-without-bump",
        });
      } else {
        console.log(`ok: ${full} ${versionBefore} -> ${versionNow}`);
        artifactBumped = true;
        if (majorOf(versionNow) > majorOf(versionBefore)) artifactMajorBumped = true;
      }
    }

    // An artifact dropped from the manifest was published: whoever pinned
    // it breaks. Retiring one is deliberate, and says so with a major of
    // the service; anything less is drift.
    const removed = [...before.keys()].filter((rel) => !now.has(rel) && !continued.has(rel));
    const retiring =
      baseText !== null &&
      serviceVersion(baseText) !== null &&
      majorOf(serviceVersion(manifestText)) > majorOf(serviceVersion(baseText));
    for (const rel of removed) {
      if (retiring) {
        console.log(`retired: ${serviceDir}/${rel} (service major bump)`);
        artifactBumped = true;
      } else {
        failures.push({
          message:
            `${serviceDir}/${rel} was removed from ${service}'s manifest - ` +
            "retiring a published artifact is a major of the service",
          file: manifestPath,
          line: lineHolding(manifestText, "version:"),
          service,
          rule: "artifact-removed",
        });
      }
    }

    // The contract surface as a whole is versioned too: it is what gets
    // tagged and pinned by consumers, so it must move with its artifacts,
    // and it never moves backwards - with or without an artifact change.
    const svcNow = serviceVersion(manifestText);
    const svcBefore = serviceVersion(baseText);
    // The service's own version is the first `version:` of its manifest.
    const inManifest = (message: string, rule: string): Found => ({
      message,
      file: manifestPath,
      line: lineHolding(manifestText, "version:"),
      service,
      rule,
    });
    const svcWrong = notABump(svcNow, svcBefore, "top-level version");
    if (svcWrong?.kind === "unordered") console.log(`note: ${service}: ${svcWrong.message}`);
    if (svcBefore === null && svcNow !== null) {
      if (baseText !== null) console.log(`new service version: ${service} @ ${svcNow}`);
    } else if (svcWrong && svcWrong.kind !== "unordered" && (svcWrong.kind !== "same" || artifactBumped)) {
      failures.push(inManifest(`${service}: service ${svcWrong.message} - consumers pin it`, `version-${svcWrong.kind}`));
    } else if (artifactBumped) {
      if (svcNow === null) {
        failures.push(inManifest(`${service}: gated artifact changed but the manifest has no top-level version`, "service-version"));
      } else if (svcNow === svcBefore) {
        failures.push(
          inManifest(
            `${service}: gated artifact bumped but the service version ` +
              `stayed at ${svcBefore} - bump the top-level version`,
            "service-version",
          ),
        );
      } else if (artifactMajorBumped && majorOf(svcNow) <= majorOf(svcBefore)) {
        failures.push(
          inManifest(
            `${service}: an artifact took a major bump but the service ` +
              `version only moved ${svcBefore} -> ${svcNow} - a major ` +
              "artifact change is a major surface change",
            "service-major",
          ),
        );
      } else {
        console.log(`ok: ${service} service version ${svcBefore} -> ${svcNow}`);
      }
    }
  }

  // A client's journeys are gated too. A client that carries a version
  // is released under it, and its own repository pins that release: the
  // version moves with a journey and with what the client says it uses.
  // One without a version is released by nobody, and nothing moves.
  for (const manifestPath of splitLines(git("ls-files", `${specsDir}/*/${CLIENT_FILE}`)).sort()) {
    const clientDir = manifestPath.slice(0, manifestPath.lastIndexOf("/"));
    if (!inScope(scope, clientDir.split("/").pop()!)) continue;
    const clientText = readFileSync(manifestPath, "utf-8");
    const client = clientDir.split("/").pop()!;
    const clientBase = atBase(manifestPath);
    const now = journeyVersions(clientText);
    const before = journeyVersions(clientBase);
    // What the client's own version owes a bump for, when it has one.
    const owes: string[] = [];
    const carried = new Set<string>();
    for (const [rel, versionNow] of now) {
      const full = `${clientDir}/${rel}`;
      const was = (moved.get(full) ?? full).slice(clientDir.length + 1);
      if (before.has(was)) carried.add(was);
      const versionBefore = before.get(was) ?? null;
      const fileChanged = changed.has(full);
      const wrong = notABump(versionNow, versionBefore);
      if (wrong?.kind === "unordered") {
        if (fileChanged) console.log(`note: ${full} ${wrong.message}`);
      } else if (wrong && (wrong.kind !== "same" || fileChanged)) {
        failures.push({
          message: `${full} (journey) ${wrong.message}`,
          file: manifestPath,
          line: lineHolding(clientText, rel),
          service: client,
          rule: `version-${wrong.kind}`,
        });
        continue;
      }
      if (versionBefore !== null && versionBefore !== versionNow) owes.push(`journey ${rel} moved to ${versionNow}`);
      if (versionBefore === null && clientBase !== null) owes.push(`journey ${rel} is new`);
      if (!fileChanged) continue;
      checked += 1;
      if (versionBefore === null) console.log(`new journey: ${full} @ ${versionNow}`);
      else if (versionBefore === versionNow) {
        failures.push({
          message: `${full} (journey) changed but version stayed at ${versionBefore}`,
          file: full,
          line: changedAt(full),
          service: client,
          rule: "changed-without-bump",
        });
      } else console.log(`ok: ${full} ${versionBefore} -> ${versionNow}`);
    }

    const verNow = clientVersion(clientText);
    const verBefore = clientVersion(clientBase);
    if (verBefore === null) {
      if (verNow !== null) console.log(`${clientBase === null ? "new client" : "new client version"}: ${client} @ ${verNow}`);
      continue;
    }
    for (const rel of before.keys()) if (!now.has(rel) && !carried.has(rel)) owes.push(`journey ${rel} was withdrawn`);
    if (clientUseKey(clientText) !== clientUseKey(clientBase)) owes.push("what it calls, consumes or reads changed");
    const inClient = (message: string, rule: string): Found => ({
      message,
      file: manifestPath,
      line: versionLine(clientText),
      service: client,
      rule,
    });
    const verWrong = notABump(verNow, verBefore, "version");
    if (verWrong?.kind === "unordered") console.log(`note: ${client}: ${verWrong.message}`);
    if (verWrong && verWrong.kind !== "unordered" && (verWrong.kind !== "same" || owes.length)) {
      failures.push(inClient(`${client}: client ${verWrong.message} - its repository pins it`, `version-${verWrong.kind}`));
    } else if (owes.length && verNow === verBefore) {
      failures.push(
        inClient(
          `${client}: ${owes.join("; ")}, but the client's version stayed at ${verBefore} - ` +
            "bump the top-level version, so its repository has a release to pin",
          "client-version",
        ),
      );
    } else if (verNow !== verBefore) {
      console.log(`ok: ${client} client version ${verBefore} -> ${verNow}`);
    }
  }

  // The baseline is written when a contract comes in, and only shrinks:
  // an entry for a contract that was already here is a gate switched off.
  const baselineFile = `${specsDir}/${BASELINE_FILE}`;
  let baselineText: string | null = null;
  try {
    baselineText = readFileSync(baselineFile, "utf-8");
  } catch {
    baselineText = null;
  }
  if (baselineText !== null && scope === null) {
    const owedNow = readBaseline(baselineText, baselineFile).owed;
    const owedBefore = readBaseline(atBase(baselineFile), baselineFile).owed;
    const wasAt = (service: string, file: string) => {
      const full = `${specsDir}/${service}/${file}`;
      return moved.has(full) || atBase(full) !== null;
    };
    const majorsBefore = (service: string, file: string) => {
      const kind = /^contracts\/([a-z]+)\./.exec(file)?.[1];
      return [...manifestVersions(atBase(`${specsDir}/${service}/service.yaml`)).keys()]
        .map((rel) => new RegExp(`^contracts/${kind}\\.(?:.*\\.)?v(\\d+)\\.yaml$`).exec(rel)?.[1])
        .filter((m): m is string => m !== undefined)
        .map(Number);
    };
    for (const { owed, why } of grown(owedNow, owedBefore, wasAt, majorsBefore)) {
      failures.push({
        message: `${baselineFile}: ${describeOwed(owed)} was added, and may not be: ${why}`,
        file: baselineFile,
        line: lineHolding(baselineText, owed.subject),
        service: owed.service,
        rule: "baseline-grew",
      });
    }
  }

  if (failures.length) {
    console.error("");
    return refuse(GATE, failures, {
      specsDir,
      advice:
        "Bump the version in service.yaml (client.yaml for a journey or a client), or revert. Contracts and " +
        "feature files are not edited to match implementations.",
    });
  }

  console.log("");
  return pass(GATE, `${checked} gated artifact(s) changed, all versioned correctly`);
}

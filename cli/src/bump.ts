/** `sysspec bump` - write the version bumps a spec change owes.
 *
 * check:version says a changed gated artifact must move its version, the
 * service version with it, and check:compat that a breaking change is a
 * major. Which number that makes is arithmetic, so it is computed: for
 * each gated artifact changed since the base and not yet bumped, a major
 * when the compat classifier calls the change breaking, otherwise --level
 * (default minor); the service takes the largest of its artifacts' bumps.
 * The number is written everywhere it lives - service.yaml, the
 * contract's own info.version (or ODCS version) and the mock example
 * files that name it - by replacing the scalar in place, so nothing else
 * in a file moves.
 *
 * It never touches what a version describes, and it does not decide a
 * change is acceptable: the gates still do.
 */

import { asScope, inScope } from "./scope.js";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isScalar, parseDocument } from "yaml";
import { CLIENT_FILE, clientUseKey, clientVersion, journeyList, journeyVersions } from "./clients.js";
import { CLASSIFIERS, nextMajorFile, removeTmp, writeTmp } from "./compat.js";
import { behaviourChanges } from "./features.js";
import {
  blob,
  changedSince,
  contractName,
  Exit,
  git,
  isFile,
  majorOf,
  mergeBase,
  missingBase,
  parseSemver,
  renamedSince,
  serviceStatus,
  splitLines,
  Usage,
} from "./util.js";
import { GATED_KINDS, listManifests, manifestVersions, serviceVersion } from "./versioning.js";

export type Level = "patch" | "minor" | "major";
const RANK: Record<Level, number> = { patch: 0, minor: 1, major: 2 };

export function increment(version: string, level: Level): string {
  const v = parseSemver(version);
  if (!v || v.pre.length) {
    throw new Exit(`cannot bump '${version}': not a released x.y.z version - set the next one by hand`);
  }
  const [major, minor, patch] = v.core;
  if (level === "major") return `${major + 1}.0.0`;
  if (level === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/** The level a move from `before` to `now` amounts to. */
export function levelOf(before: string, now: string): Level {
  const a = parseSemver(before);
  const b = parseSemver(now);
  if (!a || !b) return "minor";
  if (b.core[0] !== a.core[0]) return "major";
  if (b.core[1] !== a.core[1]) return "minor";
  return "patch";
}

/** Replace the scalar at `at` in a YAML text, leaving every other byte
 * alone; null when there is no scalar there. */
export function setScalar(text: string, at: (string | number)[], value: string): string | null {
  const node = parseDocument(text).getIn(at, true);
  if (!isScalar(node) || !node.range) return null;
  const [start, end] = node.range;
  const quote = /^['"]/.test(text[start]) ? text[start] : "";
  return text.slice(0, start) + quote + value + quote + text.slice(end);
}

/** Where a contract file states its own version. */
function inFileVersionPath(kind: string): string[] | null {
  if (kind === "openapi" || kind === "asyncapi") return ["info", "version"];
  if (kind === "data-contract") return ["version"];
  return null;
}

function breaking(kind: string, baseText: string, file: string): boolean {
  const classify = CLASSIFIERS[kind];
  if (!classify) return false;
  const baseFile = writeTmp(baseText, path.extname(file));
  try {
    return classify(baseFile, file)[0];
  } finally {
    removeTmp(baseFile);
  }
}

export function runBump(
  base: string,
  only: string | readonly string[] | null,
  specsDir: string,
  mocksDir: string,
  level: string,
  allowMissingBase = false,
): number {
  if (!(level in RANK)) throw new Usage(`sysspec bump: --level is patch, minor or major, got '${level}'`);
  const asked = level as Level;
  const mb = mergeBase(base);
  if (mb === null) return missingBase(base, allowMissingBase);
  const changed = new Set(changedSince(mb));
  const moved = renamedSince(mb);
  const writes = new Map<string, string>();
  const read = (file: string) => writes.get(file) ?? readFileSync(file, "utf-8");
  let bumped = 0;

  for (const manifestPath of listManifests(specsDir)) {
    const serviceDir = manifestPath.slice(0, manifestPath.lastIndexOf("/"));
    const service = serviceDir.split("/").pop()!;
    if (!inScope(asScope(only), service)) continue;
    const baseManifest = blob(mb, manifestPath);
    if (baseManifest === null) continue; // a new service declares its own first versions
    let manifest = read(manifestPath);
    if (serviceStatus(manifest) === "draft" || serviceStatus(baseManifest) === "draft") {
      console.log(`draft, nothing to bump: ${service}`);
      continue;
    }
    const before = manifestVersions(baseManifest);
    const artifacts: any[] = (parseDocument(manifest).toJS() ?? {}).artifacts ?? [];
    let owed: Level | null = null;
    const raise = (l: Level) => {
      if (owed === null || RANK[l] > RANK[owed]) owed = l;
    };

    for (const [rel, [kind, versionNow]] of manifestVersions(manifest)) {
      const full = `${serviceDir}/${rel}`;
      if (!changed.has(full) || !GATED_KINDS.has(kind)) continue;
      const was = moved.get(full) ?? full;
      const versionBefore = before.get(was.slice(serviceDir.length + 1))?.[1] ?? null;
      const baseText = blob(mb, was);
      if (versionBefore === null || baseText === null) {
        console.log(`new: ${full} @ ${versionNow}`);
        raise("minor");
        continue;
      }
      const isBreaking = breaking(kind, baseText, full);
      if (versionNow !== versionBefore) {
        // Already moved: leave it, unless a breaking change got less than a major.
        if (!isBreaking || majorOf(versionNow) > majorOf(versionBefore)) {
          console.log(`already bumped: ${full} ${versionBefore} -> ${versionNow}`);
          raise(levelOf(versionBefore, versionNow ?? versionBefore));
          continue;
        }
      }
      if (isBreaking && contractName(kind, rel)) {
        // A file holds one major: a breaking change is not a number to
        // write but a new file beside this one, which is the author's to make.
        throw new Exit(
          `${full}: this change is breaking, and a file holds one major - make it in ` +
            `${nextMajorFile(full)} (a copy, with /v<N> paths and _v<N> names moved on) and ` +
            "leave this file as published; nothing was bumped",
        );
      }
      // An existing scenario changed or removed is existing behaviour
      // changed: at least a minor, whatever --level says.
      const behaviour =
        kind === "feature" && behaviourChanges(baseText, readFileSync(full, "utf-8")).length > 0;
      if (behaviour && asked === "patch") {
        console.log(`behaviour changed: ${full} takes at least a minor`);
      }
      const to: Level = isBreaking ? "major" : behaviour && asked === "patch" ? "minor" : asked;
      if (isBreaking && asked !== "major") {
        console.log(`breaking: ${full} takes a major, whatever --level says`);
      }
      const next = increment(versionBefore, to);
      const index = artifacts.findIndex((a) => a?.path === rel);
      const edited = setScalar(manifest, ["artifacts", index, "version"], next);
      if (edited === null) throw new Exit(`${manifestPath}: no version to set for ${rel}`);
      manifest = edited;

      const at = inFileVersionPath(kind);
      if (at) {
        const text = read(full);
        const inFile = String(parseDocument(text).getIn(at) ?? "");
        const fileEdited = setScalar(text, at, next);
        if (fileEdited === null) throw new Exit(`${full}: no ${at.join(".")} to set`);
        writes.set(full, fileEdited);
        if (kind !== "data-contract") {
          examples(mocksDir, service, String(parseDocument(text).getIn(["info", "title"]) ?? ""), inFile, next, read, writes);
        }
      }
      console.log(`bump: ${full} ${versionBefore} -> ${next} (${to})`);
      raise(to);
      bumped += 1;
    }

    if (owed !== null) {
      const svcBefore = serviceVersion(baseManifest);
      const svcNow = serviceVersion(manifest);
      if (svcBefore === null || svcNow === null) {
        throw new Exit(`${manifestPath}: no top-level version to bump`);
      }
      const enough =
        svcNow !== svcBefore && (owed !== "major" || majorOf(svcNow) > majorOf(svcBefore));
      if (enough) {
        console.log(`already bumped: ${service} ${svcBefore} -> ${svcNow}`);
      } else {
        const next = increment(svcBefore, owed);
        manifest = setScalar(manifest, ["version"], next)!;
        console.log(`bump: ${service} ${svcBefore} -> ${next} (${owed})`);
        bumped += 1;
      }
    }
    if (manifest !== read(manifestPath)) writes.set(manifestPath, manifest);
  }

  // A client's journeys: the same arithmetic. A client that carries a
  // version takes the largest of its journeys' bumps, and --level when
  // only what it uses changed. Nobody builds against a client, so nothing
  // here makes a change a major: one is taken only when asked for.
  for (const manifestPath of splitLines(git("ls-files", `${specsDir}/*/${CLIENT_FILE}`)).sort()) {
    const clientDir = manifestPath.slice(0, manifestPath.lastIndexOf("/"));
    if (!inScope(asScope(only), clientDir.split("/").pop()!)) continue;
    const baseManifest = blob(mb, manifestPath);
    if (baseManifest === null) continue;
    let manifest = read(manifestPath);
    const before = journeyVersions(baseManifest);
    const journeys = journeyList((parseDocument(manifest).toJS() ?? {}).journeys) ?? [];
    const client = clientDir.split("/").pop()!;
    let owed: Level | null = null;
    const raise = (l: Level) => {
      if (owed === null || RANK[l] > RANK[owed]) owed = l;
    };
    const carried = new Set<string>();
    journeys.forEach((j, index) => {
      const full = `${clientDir}/${j.path}`;
      const was = moved.get(full) ?? full;
      const relBefore = was.slice(clientDir.length + 1);
      if (before.has(relBefore)) carried.add(relBefore);
      const versionBefore = before.get(relBefore) ?? null;
      if (versionBefore !== null && j.version !== null && j.version !== versionBefore) {
        // Moved already, with or without a change to its file.
        raise(levelOf(versionBefore, j.version));
      }
      if (!changed.has(full)) {
        if (versionBefore === null) raise(asked);
        return;
      }
      const baseText = blob(mb, was);
      if (versionBefore === null || baseText === null) {
        console.log(`new: ${full} @ ${j.version}`);
        raise(asked);
        return;
      }
      if (j.version !== versionBefore) {
        console.log(`already bumped: ${full} ${versionBefore} -> ${j.version}`);
        return;
      }
      const behaviour = behaviourChanges(baseText, readFileSync(full, "utf-8")).length > 0;
      if (behaviour && asked === "patch") console.log(`behaviour changed: ${full} takes at least a minor`);
      const to: Level = behaviour && asked === "patch" ? "minor" : asked;
      const next = increment(versionBefore, to);
      const edited = setScalar(manifest, ["journeys", index, "version"], next);
      if (edited === null) throw new Exit(`${manifestPath}: no version to set for ${j.path}`);
      manifest = edited;
      console.log(`bump: ${full} ${versionBefore} -> ${next} (${to})`);
      raise(to);
      bumped += 1;
    });

    // The client's own version, where it had one to move from.
    const verBefore = clientVersion(baseManifest);
    if (verBefore !== null) {
      if ([...before.keys()].some((rel) => !carried.has(rel))) raise(asked); // a journey withdrawn
      if (clientUseKey(manifest) !== clientUseKey(baseManifest)) raise(asked);
      const verNow = clientVersion(manifest);
      if (owed !== null && verNow !== null) {
        if (verNow !== verBefore) {
          console.log(`already bumped: ${client} ${verBefore} -> ${verNow}`);
        } else {
          const next = increment(verBefore, owed);
          manifest = setScalar(manifest, ["version"], next)!;
          console.log(`bump: ${client} ${verBefore} -> ${next} (${owed})`);
          bumped += 1;
        }
      }
    }
    if (manifest !== read(manifestPath)) writes.set(manifestPath, manifest);
  }

  for (const [file, text] of writes) writeFileSync(file, text);
  console.log(
    bumped
      ? `\n${bumped} version(s) bumped in ${writes.size} file(s) - check:version and check:compat have the last word`
      : "\nnothing to bump: every changed gated artifact already has its version",
  );
  return 0;
}

/** Mock example files name the API they belong to by title and version. */
function examples(
  mocksDir: string,
  service: string,
  title: string,
  from: string,
  to: string,
  read: (file: string) => string,
  writes: Map<string, string>,
): void {
  let files: string[] = [];
  try {
    files = readdirSync(mocksDir).filter(
      (f) => f.startsWith(`${service}.`) && f.endsWith(".examples.yaml"),
    );
  } catch {
    return;
  }
  for (const f of files) {
    const file = path.join(mocksDir, f);
    if (!isFile(file)) continue;
    const text = read(file);
    const meta = (parseDocument(text).toJS() ?? {}).metadata ?? {};
    if (String(meta.name) !== title || String(meta.version) !== from) continue;
    const edited = setScalar(text, ["metadata", "version"], to);
    if (edited !== null) {
      writes.set(file, edited);
      console.log(`bump: ${file} names ${title} ${to}`);
    }
  }
}

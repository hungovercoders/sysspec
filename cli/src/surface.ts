/** Require a version bump when a declared surface changes.
 *
 * A "surface" is any set of paths whose contents ship somewhere - a plugin,
 * a package, a template bundle. Any change under those paths without a
 * semver-greater version in the named file (JSON or TOML, dotted key path)
 * means installs silently lag the repo.
 */

import { readFileSync } from "node:fs";
import { parse as parseToml } from "smol-toml";
import { pass, refuse } from "./findings.js";
import { blob, changedSince, firstChangedLine, lineHolding, mergeBase, missingBase } from "./util.js";

const GATE = "check surface";
import { notABump } from "./versioning.js";

/** The version string at a dotted key of a JSON or TOML file's text. */
export function versionOf(
  text: string | null,
  versionFile: string,
  key: string,
): string | null {
  if (text === null) return null;
  let doc: any = versionFile.endsWith(".toml") ? parseToml(text) : JSON.parse(text);
  for (const part of key.split(".")) doc = doc?.[part];
  // Only a scalar is a version: a key that lands on a table or object
  // must not read as "[object Object]".
  return typeof doc === "string" || typeof doc === "number" ? String(doc) : null;
}

export function runGate(
  base: string,
  versionFile: string,
  jsonKey: string,
  paths: string[],
  allowMissingBase = false,
): number {
  const mb = mergeBase(base);
  if (mb === null) return missingBase(base, allowMissingBase, GATE);
  const changed = changedSince(mb).filter((f) =>
    paths.some((p) => f.startsWith(p)),
  );
  if (changed.length === 0) {
    return pass(GATE, "surface unchanged - no bump needed");
  }

  const baseText = blob(mb, versionFile);
  const before = versionOf(baseText, versionFile, jsonKey);
  const nowText = readFileSync(versionFile, "utf-8");
  const now = versionOf(nowText, versionFile, jsonKey);
  if (now === null) {
    return refuse(GATE, [{ message: `${versionFile} has no version string at '${jsonKey}'`, file: versionFile, rule: "no-version" }]);
  }
  if (baseText === null) return pass(GATE, `new surface manifest @ ${now}`);
  if (before === null) {
    // The file existed but had no version at this key (it moved, say from
    // [tool.poetry] to [project]): there is nothing to compare against,
    // and the gate says so rather than calling it a new manifest.
    return pass(
      GATE,
      `surface changed (${changed.length} file(s)): base ${versionFile} had no version ` +
        `string at '${jsonKey}' - nothing to compare, ${now} accepted as the first`,
    );
  }
  // The same ordering and the same rules as check version (notABump).
  const wrong = notABump(now, before);
  if (wrong?.kind === "unordered") {
    return pass(GATE, `surface changed (${changed.length} file(s)), ${wrong.message}`);
  }
  if (wrong === null && now !== before) {
    return pass(GATE, `surface changed (${changed.length} file(s)), version ${before} -> ${now}`);
  }

  // One finding per changed file, each on its first changed line, and
  // the version that should have moved.
  return refuse(
    GATE,
    [
      ...changed.slice(0, 20).map((file) => ({
        message: "Surface changed without a version bump",
        file,
        line: firstChangedLine(mb, file),
        rule: "changed-without-bump",
      })),
      {
        message:
          `version is ${now} (base ${before})${wrong ? ` - ${wrong.message}` : ""}; ` +
          "bump it greater in the same change",
        file: versionFile,
        line: lineHolding(nowText, now),
        rule: wrong ? `version-${wrong.kind}` : "changed-without-bump",
      },
    ],
    { advice: changed.length > 20 ? `(${changed.length - 20} more changed file(s) not listed)` : undefined },
  );
}

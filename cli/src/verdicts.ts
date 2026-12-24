/** What a diff gate found, kept for whoever asks next about the same
 * change.
 *
 * `task check` runs the three diff gates and then builds the catalog's
 * data, whose change page shows the gates' verdict: the same three
 * gates over the same change, a second time. A gate run from the
 * command line leaves its verdict beside the repository's git data,
 * under a key made of everything the gates read: where the change
 * forked from the base, and the specs as they are in the working tree.
 * The change report takes a verdict whose key still matches, and runs
 * the gate for any that does not.
 *
 * Nothing here can fail a command: a verdict that cannot be kept or
 * read is a gate run again. */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { CompatResult } from "./compat.js";
import { mergeBase, run } from "./util.js";

export type GateName = "check:version" | "check:compat" | "check:intent";

export interface Verdict {
  ok: boolean;
  /** What the gate printed. */
  lines: string[];
  /** check:compat: its verdict on each contract it compared. */
  compat?: CompatResult[];
}

/** Everything the diff gates read, as one key: the merge base, which
 * spec files git tracks, how the working tree differs from the merge
 * base, and the files git does not track. null where git cannot say. */
export function verdictKey(mergeBaseSha: string, specsDir: string): string | null {
  const read = (...args: string[]): string | null => {
    const res = run(["git", ...args]);
    return res.status === 0 ? res.stdout : null;
  };
  const tracked = read("ls-files", "--", specsDir);
  const diff = read("diff", "--no-ext-diff", "--full-index", "--binary", mergeBaseSha, "--", specsDir);
  const untracked = read("ls-files", "--others", "--exclude-standard", "--", specsDir);
  if (tracked === null || diff === null || untracked === null) return null;
  const hash = createHash("sha256");
  for (const part of [mergeBaseSha, specsDir, tracked, diff, untracked]) hash.update(part).update("\0");
  for (const file of untracked.split("\n").filter(Boolean)) {
    try {
      hash.update(readFileSync(file)).update("\0");
    } catch {
      return null;
    }
  }
  return hash.digest("hex");
}

function fileFor(gate: GateName): string | null {
  const res = run(["git", "rev-parse", "--git-path", "sysspec"]);
  if (res.status !== 0) return null;
  return path.join(res.stdout.trim(), `${gate.replace(":", "-")}.json`);
}

export function keepVerdict(gate: GateName, key: string, verdict: Verdict): void {
  try {
    const file = fileFor(gate);
    if (!file) return;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ key, ...verdict }) + "\n");
  } catch {
    // Kept or not, the gate has given its verdict.
  }
}

export function keptVerdict(gate: GateName, key: string): Verdict | null {
  try {
    const file = fileFor(gate);
    if (!file) return null;
    const kept = JSON.parse(readFileSync(file, "utf-8"));
    if (kept.key !== key || typeof kept.ok !== "boolean" || !Array.isArray(kept.lines)) return null;
    return { ok: kept.ok, lines: kept.lines, ...(Array.isArray(kept.compat) ? { compat: kept.compat } : {}) };
  } catch {
    return null;
  }
}

/** Run a gate over the whole suite as the command line does, printing
 * as it prints, and keep its verdict. */
export function judged(
  gate: GateName,
  base: string,
  specsDir: string,
  fn: (observe: (result: CompatResult) => void) => number,
): number {
  const lines: string[] = [];
  const compat: CompatResult[] = [];
  const [log, error] = [console.log, console.error];
  const tee =
    (to: (...parts: unknown[]) => void) =>
    (...parts: unknown[]): void => {
      lines.push(...parts.map(String).join(" ").split("\n"));
      to(...parts);
    };
  console.log = tee(log);
  console.error = tee(error);
  let rc: number;
  try {
    rc = fn((result) => compat.push(result));
  } finally {
    console.log = log;
    console.error = error;
  }
  const mb = mergeBase(base);
  const key = mb === null ? null : verdictKey(mb, specsDir);
  if (key !== null) {
    keepVerdict(gate, key, {
      ok: rc === 0,
      lines: lines.filter((l) => l.trim()),
      ...(gate === "check:compat" ? { compat } : {}),
    });
  }
  return rc;
}

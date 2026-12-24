/** `sysspec baseline`: what the contracts that were brought in still owe,
 * and `sysspec baseline prune`, which takes out what has been paid. */

import { apiContracts, specFindings } from "./lint.js";
import { paidEvents } from "./mocks.js";
import type { Found } from "./findings.js";
import { applyRules, LINT_RULE, type RuleFinding, baselinePath, counted, describe, FOR_THE_LIFE_OF_THE_MAJOR, keyOf, KINDS, loadBaseline, type Owed, writeBaseline } from "./baseline.js";
import { owedNow } from "./manifest-lint.js";
import { Exit, Usage } from "./util.js";

export async function runBaseline(sub: string | undefined, specsDir: string, format: string, mocksDir = "mocks"): Promise<number> {
  if (sub !== undefined && sub !== "prune") {
    throw new Usage(`sysspec baseline: unexpected argument '${sub}' - sysspec baseline lists what is owed, sysspec baseline prune takes out what has been paid`);
  }
  if (format !== "text" && format !== "json") throw new Usage(`sysspec baseline: --format is text or json, got '${format}'`);
  const file = baselinePath(specsDir);
  const baseline = loadBaseline(specsDir);
  if (baseline.problems.length) throw new Exit(baseline.problems.join("\n"));
  const now = owedNow(specsDir);
  if (typeof now === "string") throw new Exit(`sysspec baseline: ${now}`);
  // The lint rules are read against what lint specs says today, which
  // is asked for only when the baseline lists one.
  let ruled: ReturnType<typeof applyRules<Found & RuleFinding>> = { standing: [], accepted: [], stale: [] };
  if (baseline.owed.some((o) => o.kind === LINT_RULE)) {
    const contracts = apiContracts(specsDir);
    const found = await specFindings(contracts);
    if (found === null) throw new Exit("sysspec baseline: the lint rules could not be run - sysspec lint specs says why");
    ruled = applyRules(baseline, found as (Found & RuleFinding)[], specsDir, contracts);
  }
  const paid = [...now.applied.stale, ...paidEvents(specsDir, mocksDir), ...ruled.stale];
  const stale = new Set(paid.map(keyOf));
  const still = baseline.owed.filter((o) => !stale.has(keyOf(o)));

  if (sub === "prune") {
    if (stale.size === 0) {
      console.log(baseline.owed.length ? `sysspec baseline prune: nothing to take out - all ${baseline.owed.length} entries of ${file} are still owed` : `sysspec baseline prune: ${file} holds nothing`);
      return 0;
    }
    writeBaseline(specsDir, still);
    for (const o of paid) console.log(`  paid: ${describe(o)}`);
    console.log(
      `sysspec baseline prune: took ${stale.size} paid ${stale.size === 1 ? "entry" : "entries"} out of ${file}` +
        (still.length ? `; ${still.length} still owed` : " - nothing is owed any more, so the file is gone"),
    );
    return 0;
  }

  const paying = still.filter((o) => !FOR_THE_LIFE_OF_THE_MAJOR.has(o.kind) && o.kind !== LINT_RULE);
  const rules = still.filter((o) => o.kind === LINT_RULE);
  const findingsOf = (o: Owed) =>
    ruled.accepted.filter((f) => f.rule === o.subject && f.file !== null && f.file.endsWith(`${o.service}/${o.file}`)).length;
  // A declaration is shown as the paths and ids it covers today.
  const standing = now.applied.accepted.filter((o) => FOR_THE_LIFE_OF_THE_MAJOR.has(o.kind));
  if (format === "json") {
    const shape = (o: Owed) => ({ service: o.service, contract: o.file, kind: o.kind, subject: o.subject });
    console.log(
      JSON.stringify(
        {
          file,
          to_pay: paying.map(shape),
          as_published: standing.map(shape),
          lint_rules: rules.map((o) => ({ service: o.service, contract: o.file, rule: o.subject, findings: findingsOf(o) })),
          paid: paid.map(shape),
        },
        null,
        2,
      ),
    );
    return 0;
  }
  if (baseline.owed.length === 0) {
    console.log(`Nothing is owed: ${file} holds no entry. (sysspec import writes one when a contract that already exists is brought in.)`);
    return 0;
  }
  const list = (owed: Owed[]) => {
    const contracts = [...new Set(owed.map((o) => `${o.service}/${o.file}`))].sort();
    for (const contract of contracts) {
      console.log(`  ${contract}`);
      for (const kind of Object.keys(KINDS)) {
        const of = owed.filter((o) => `${o.service}/${o.file}` === contract && o.kind === kind);
        if (of.length) console.log(`    ${counted(kind, of.length)}: ${of.map((o) => o.subject).sort().join(", ")}`);
      }
    }
  };
  if (paying.length) {
    console.log(`To pay (${paying.length}): write the scenario, or give the operation its id, then sysspec baseline prune`);
    list(paying);
  }
  if (standing.length) {
    console.log(`${paying.length ? "\n" : ""}Left as published for the life of the major (${standing.length}): renaming either would break whoever calls it, so the next major is the one that meets the dialect`);
    list(standing);
  }
  if (rules.length) {
    console.log(`${paying.length || standing.length ? "\n" : ""}Lint rules not held on a contract until they are taken out (${rules.length}): a rule about names stays for the life of the major, the rest can be paid`);
    for (const contract of [...new Set(rules.map((o) => `${o.service}/${o.file}`))].sort()) {
      console.log(`  ${contract}`);
      for (const o of rules.filter((r) => `${r.service}/${r.file}` === contract)) console.log(`    ${o.subject} (${findingsOf(o)} today)`);
    }
  }
  if (stale.size) {
    console.log(`\nPaid, and still in the file (${stale.size}): sysspec baseline prune takes these out; until then the lint fails`);
    for (const o of paid) console.log(`  ${describe(o)}`);
  }
  return 0;
}

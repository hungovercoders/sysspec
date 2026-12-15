/** Scenarios as the gates read them: by name, with the operations each is
 * tagged with and its body reduced to what it asserts.
 *
 * A rule can change while a contract's shape stays the same - the same
 * field, a different answer - and no schema diff sees that. The scenario
 * that states the rule does change, so check:compat reads feature files
 * too: an existing scenario changed or removed is existing behaviour
 * changed, listed against its operations and owed at least a minor.
 */

import { operationTags } from "./util.js";

export interface ScenarioText {
  /** Steps and example rows, trimmed; tags, comments and blank lines dropped. */
  body: string;
  operations: string[];
}

const OPENS = /^(Scenario Outline|Scenario Template|Scenario|Example|Background):\s*(.*)$/;
const ENDS = /^(Rule|Feature):/;

/** name -> scenario. A Background is behaviour every scenario under it
 * shares, so it is kept as one, named "Background". */
export function scenarios(text: string): Map<string, ScenarioText> {
  const lines = text.split("\n").map((l) => l.trim());
  const featureAt = lines.findIndex((l) => l.startsWith("Feature:"));
  const featureTags = operationTags(lines.slice(0, Math.max(featureAt, 0)).join("\n"));
  const found: { name: string; body: string[]; operations: string[] }[] = [];
  let open = false;
  let pendingTags: string[] = [];
  for (const line of lines) {
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("@")) {
      pendingTags.push(line);
      continue;
    }
    const opens = OPENS.exec(line);
    if (opens) {
      const own = operationTags(pendingTags.join("\n"));
      found.push({
        name: opens[1] === "Background" ? "Background" : opens[2].trim(),
        body: [],
        operations: [...new Set([...featureTags, ...own])],
      });
      open = true;
    } else if (ENDS.test(line)) {
      open = false;
    } else if (open) {
      found[found.length - 1].body.push(line.replace(/\s+/g, " "));
    }
    pendingTags = [];
  }
  return new Map(found.map((f) => [f.name, { body: f.body.join("\n"), operations: f.operations }]));
}

export interface BehaviourChange {
  name: string;
  what: "changed" | "removed";
  operations: string[];
}

/** The scenarios of `before` that `now` no longer states as they were. A
 * renamed scenario reads as removed: its name is its identity. Added
 * scenarios are new behaviour, not changed behaviour, and are not listed. */
export function behaviourChanges(before: string, now: string): BehaviourChange[] {
  const was = scenarios(before);
  const is = scenarios(now);
  const out: BehaviourChange[] = [];
  for (const [name, old] of was) {
    const current = is.get(name);
    if (!current) out.push({ name, what: "removed", operations: old.operations });
    else if (current.body !== old.body) {
      out.push({ name, what: "changed", operations: [...new Set([...old.operations, ...current.operations])] });
    }
  }
  return out;
}

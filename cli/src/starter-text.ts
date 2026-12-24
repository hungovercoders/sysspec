/** The text `sysspec init` writes for the suite's owner to replace, and
 * where a suite still has it.
 *
 * A scaffold has to say something where a summary goes, and what it says
 * is an instruction to its reader. Left alone it is published: a fresh
 * catalog's home page read "What this system is for, in a sentence or
 * two". The scaffold writes these strings from here and the checks know
 * them from here, so the two cannot drift. */

import path from "node:path";
import { loadDomains } from "./domains.js";
import { loadTeams } from "./teams.js";
import { isFile, loadYaml } from "./util.js";

const flat = (text: unknown) => (typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "");

/** specs/system.yaml's summary, as the template has it. */
export const SYSTEM_SUMMARY =
  "What this system is for, in a sentence or two: the business capability it owns and the boundary it holds. " +
  "Services live under specs/<name>/; this file describes the whole they add up to.";

export const DOMAIN_SUMMARY = {
  /** With the greeter starter. */
  starter: "Holds the starter service. Replace it with your first real business domain.",
  /** With `init --service`. */
  named: "The business problem this domain is, in a sentence. Replace this.",
};

export const TEAM_SUMMARY = {
  starter: "Owns the starter service. Replace it with your first real team.",
  named: (service: string) => `Owns ${service}. Say what the team is responsible for, and how it is reached.`,
};

const TEAM_NAMED = /^Owns \S+\. Say what the team is responsible for, and how it is reached\.$/;

/** Whether `text` is something the scaffold wrote to be replaced. */
export function isStarterText(text: unknown): boolean {
  const said = flat(text);
  return (
    said === SYSTEM_SUMMARY ||
    said === DOMAIN_SUMMARY.starter ||
    said === DOMAIN_SUMMARY.named ||
    said === TEAM_SUMMARY.starter ||
    TEAM_NAMED.test(said)
  );
}

/** An address nobody can be reached at: the domains reserved for
 * examples (RFC 2606), which is where the scaffold's contact is. */
export function isPlaceholderContact(address: unknown): boolean {
  return /(@|\.)example(\.(com|org|net))?$/i.test(flat(address)) || /@[^@]*\.(example|invalid|test)$/i.test(flat(address));
}

export interface Unfilled {
  file: string;
  /** What is still the scaffold's, said for a list. */
  what: string;
  /** What belongs there. */
  wants: string;
}

/** Everything in the suite's system, teams and domains files that is
 * still starter text. Lenient: a file that is not there or cannot be
 * read has nothing to say here; the lint says that. */
export function unfilled(specsDir: string): Unfilled[] {
  const out: Unfilled[] = [];
  const system = path.join(specsDir, "system.yaml");
  if (isFile(system)) {
    try {
      if (isStarterText((loadYaml(system) ?? {}).summary)) {
        out.push({ file: system, what: "the summary of the system", wants: "what this system is for: the catalog's home page opens with it" });
      }
    } catch {
      // not this check's to report
    }
  }
  for (const team of loadTeams(specsDir)) {
    const file = path.join(specsDir, "teams.yaml");
    if (isStarterText(team.summary)) out.push({ file, what: `the summary of team ${team.name}`, wants: "what the team is responsible for" });
    for (const contact of team.contacts) {
      if (isPlaceholderContact(contact.address)) {
        out.push({ file, what: `the contact of team ${team.name}, ${contact.address}`, wants: "somewhere the team can be reached: it is what a consumer is told to use" });
      }
    }
  }
  for (const domain of loadDomains(specsDir)) {
    if (isStarterText(domain.summary)) {
      out.push({ file: path.join(specsDir, "domains.yaml"), what: `the summary of domain ${domain.name}`, wants: "the business problem the domain is" });
    }
  }
  return out;
}

/** One line for the end of a run: which files, and where the list is. */
export function unfilledLine(found: Unfilled[]): string | null {
  if (found.length === 0) return null;
  const files = [...new Set(found.map((u) => u.file))];
  const list = files.length > 1 ? `${files.slice(0, -1).join(", ")} and ${files.at(-1)}` : files[0];
  return `note: ${found.length === 1 ? "one thing" : `${found.length} things`} in ${list} ${found.length === 1 ? "is" : "are"} still the scaffold's starter text - sysspec doctor lists ${found.length === 1 ? "it" : "them"}`;
}

/** `<specs>/teams.yaml`: the teams that own the system's services, and
 * how each is reached.
 *
 * Every service names an `owner`. On its own that is a string nothing
 * checks; with this file it is a reference, and `lint manifest` holds it:
 * a service's owner is a team declared here, and a declared team says how
 * to reach it. The file is optional - a suite without one is not held to
 * it - and it lists teams, not people: who is on a team is kept wherever
 * membership is kept, and a team may link to it.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { isFile, pyRepr } from "./util.js";

type Dict = Record<string, any>;

export const TEAMS_FILE = "teams.yaml";

const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
const URL_RE = /^https?:\/\/[^\s]+$/;
/** A GitHub login: letters, digits and single hyphens, 39 at most. */
export const LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
/** `<org>/<team-slug>`, as in github.com/orgs/<org>/teams/<team-slug>. */
export const GITHUB_TEAM_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}\/[a-z0-9][a-z0-9._-]*$/;
const text = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

export interface Teams {
  /** Declared team names; null when the suite has no teams.yaml. */
  names: Set<string> | null;
  problems: string[];
}

export function readTeams(specsDir: string): Teams {
  const where = path.join(specsDir, TEAMS_FILE);
  if (!isFile(where)) return { names: null, problems: [] };
  const names = new Set<string>();
  const problems: string[] = [];
  let doc: Dict;
  try {
    doc = (parse(readFileSync(where, "utf-8")) ?? {}) as Dict;
  } catch (err) {
    return { names, problems: [`${where}: not readable as YAML (${(err as Error).message.split("\n")[0]})`] };
  }
  if (doc.kind !== "Teams") problems.push(`${where}: kind must be 'Teams', got ${pyRepr(doc.kind ?? null)}`);
  if (doc.apiVersion !== "sysspec/v1") {
    problems.push(`${where}: apiVersion must be 'sysspec/v1', got ${pyRepr(doc.apiVersion ?? null)}`);
  }
  if (!Array.isArray(doc.teams) || doc.teams.length === 0) {
    problems.push(`${where}: teams must be a non-empty list`);
    return { names, problems };
  }
  doc.teams.forEach((team: Dict, i: number) => {
    const name = team?.name;
    if (typeof name !== "string" || !NAME_RE.test(name)) {
      problems.push(`${where}: teams[${i}] needs a lower-kebab-case name, got ${pyRepr(name ?? null)}`);
      return;
    }
    if (names.has(name)) problems.push(`${where}: team '${name}' is declared more than once`);
    names.add(name);
    if (!text(team.title)) problems.push(`${where}: team '${name}' needs a title`);
    // A team nobody can reach owns nothing in practice.
    const contacts: unknown = team.contacts;
    if (!Array.isArray(contacts) || contacts.length === 0) {
      problems.push(`${where}: team '${name}' needs at least one contact (kind and address) - how it is reached`);
    } else {
      contacts.forEach((contact: Dict, j: number) => {
        if (typeof contact?.kind !== "string" || !NAME_RE.test(contact.kind)) {
          problems.push(
            `${where}: team '${name}' contacts[${j}] needs a kind, one lower-case word (slack, email, teams, ...), ` +
              `got ${pyRepr(contact?.kind ?? null)}`,
          );
        }
        if (!text(contact?.address)) problems.push(`${where}: team '${name}' contacts[${j}] needs an address`);
        // Where the address opens: a Slack channel name is not a link on its own.
        if (contact?.url !== undefined && !URL_RE.test(String(contact.url))) {
          problems.push(`${where}: team '${name}' contacts[${j}] url must be an http(s) URL, got ${pyRepr(contact.url)}`);
        }
      });
    }
    if (team.github !== undefined && (typeof team.github !== "string" || !GITHUB_TEAM_RE.test(team.github))) {
      problems.push(
        `${where}: team '${name}' github must be <org>/<team-slug> ` +
          `(as in github.com/orgs/<org>/teams/<team-slug>), got ${pyRepr(team.github ?? null)}`,
      );
    }
    if (team.members !== undefined) {
      if (!Array.isArray(team.members)) {
        problems.push(`${where}: team '${name}' members must be a list of GitHub logins`);
      } else {
        const seen = new Set<string>();
        team.members.forEach((member: unknown, j: number) => {
          if (typeof member !== "string" || !LOGIN_RE.test(member)) {
            problems.push(
              `${where}: team '${name}' members[${j}] must be a GitHub login (no @, no name, no email), ` +
                `got ${pyRepr(member ?? null)}`,
            );
            return;
          }
          // GitHub logins are case-insensitive: Octocat and octocat are one person.
          if (seen.has(member.toLowerCase())) problems.push(`${where}: team '${name}' lists member '${member}' more than once`);
          seen.add(member.toLowerCase());
        });
      }
    }
    const links: unknown = team.links ?? [];
    if (!Array.isArray(links)) {
      problems.push(`${where}: team '${name}' links must be a list of title and url`);
    } else {
      links.forEach((link: Dict, j: number) => {
        if (!text(link?.title) || !URL_RE.test(String(link?.url ?? ""))) {
          problems.push(`${where}: team '${name}' links[${j}] needs a title and an http(s) url`);
        }
      });
    }
  });
  return { names, problems };
}

export interface Team {
  name: string;
  title: string;
  summary: string;
  contacts: { kind: string; address: string; url?: string }[];
  links: { title: string; url: string }[];
}

/** The declared teams as the catalog shows them. Lenient where the lint
 * is strict: a half-filled entry renders with what it has, and no file
 * (or an unreadable one) is no teams. */
export function loadTeams(specsDir: string): Team[] {
  const where = path.join(specsDir, TEAMS_FILE);
  if (!isFile(where)) return [];
  let doc: Dict;
  try {
    doc = (parse(readFileSync(where, "utf-8")) ?? {}) as Dict;
  } catch {
    return [];
  }
  const line = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
  return (Array.isArray(doc.teams) ? doc.teams : [])
    .filter((t: Dict) => typeof t?.name === "string")
    .map((t: Dict) => ({
      name: t.name,
      title: line(t.title) || t.name,
      summary: line(t.summary),
      contacts: (Array.isArray(t.contacts) ? t.contacts : [])
        .filter((c: Dict) => typeof c?.kind === "string" && c.address != null)
        .map((c: Dict) => ({
          kind: c.kind,
          address: String(c.address),
          ...(URL_RE.test(String(c.url ?? "")) ? { url: String(c.url) } : {}),
        })),
      links: (Array.isArray(t.links) ? t.links : [])
        .filter((l: Dict) => text(l?.title) && URL_RE.test(String(l?.url ?? "")))
        .map((l: Dict) => ({ title: line(l.title), url: String(l.url) })),
    }));
}

/** A service's owner, held to the declared teams. */
export function ownerProblems(service: string, owner: unknown, names: Set<string> | null): string[] {
  if (names === null) return [];
  if (!text(owner)) return [`${service}: owner is required - the suite declares its teams in ${TEAMS_FILE}`];
  if (names.has(owner)) return [];
  const known = [...names].sort().join(", ");
  return [`${service}: owner '${owner}' is not a team declared in ${TEAMS_FILE}${known ? ` (${known})` : ""}`];
}

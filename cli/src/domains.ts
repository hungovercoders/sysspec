/** `<specs>/domains.yaml`: the business problem areas the system is
 * divided into, and the team that owns each.
 *
 * A domain is a problem the business has (ordering, payments), not a
 * piece of software: services sit inside one, and a team owns it. Every
 * service names a `domain`. On its own that is a label nothing checks;
 * with this file it is a reference, and `lint manifest` holds it: a
 * service's domain is one declared here, and a declared domain says
 * what problem it is and which team owns it. The file is optional - a
 * suite without one is not held to it.
 *
 * A service is normally owned by the team that owns its domain. It may
 * be owned by another - the lint allows it - and the catalog and the
 * tools show where that is so. A suite that wants it held sets
 * `strict_ownership: true` here: a service owned by another team then
 * fails, unless its domain lists it under `exceptions`. Off by default.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { TEAMS_FILE } from "./teams.js";
import { isFile, pyRepr } from "./util.js";

type Dict = Record<string, any>;

export const DOMAINS_FILE = "domains.yaml";

const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
const text = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

export interface Domains {
  /** Declared domain names; null when the suite has no domains.yaml. */
  names: Set<string> | null;
  problems: string[];
  /** `strict_ownership: true`: a service's owner is its domain's owner. */
  strict: boolean;
  /** Each declared domain's owner. */
  owners: Map<string, string>;
  /** Each domain's `exceptions`: services another team may own. */
  exceptions: Map<string, Set<string>>;
}

/** `teams` is the declared team names, or null when the suite declares
 * none: a domain's owner is then required but not looked up. */
export function readDomains(specsDir: string, teams: Set<string> | null): Domains {
  const where = path.join(specsDir, DOMAINS_FILE);
  const owners = new Map<string, string>();
  const exceptions = new Map<string, Set<string>>();
  if (!isFile(where)) return { names: null, problems: [], strict: false, owners, exceptions };
  const names = new Set<string>();
  const problems: string[] = [];
  let doc: Dict;
  try {
    doc = (parse(readFileSync(where, "utf-8")) ?? {}) as Dict;
  } catch (err) {
    return {
      names,
      problems: [`${where}: not readable as YAML (${(err as Error).message.split("\n")[0]})`],
      strict: false,
      owners,
      exceptions,
    };
  }
  if (doc.kind !== "Domains") problems.push(`${where}: kind must be 'Domains', got ${pyRepr(doc.kind ?? null)}`);
  if (doc.apiVersion !== "sysspec/v1") {
    problems.push(`${where}: apiVersion must be 'sysspec/v1', got ${pyRepr(doc.apiVersion ?? null)}`);
  }
  if (doc.strict_ownership !== undefined && typeof doc.strict_ownership !== "boolean") {
    problems.push(`${where}: strict_ownership must be true or false, got ${pyRepr(doc.strict_ownership)}`);
  }
  const strict = doc.strict_ownership === true;
  if (!Array.isArray(doc.domains) || doc.domains.length === 0) {
    problems.push(`${where}: domains must be a non-empty list`);
    return { names, problems, strict, owners, exceptions };
  }
  doc.domains.forEach((domain: Dict, i: number) => {
    const name = domain?.name;
    if (typeof name !== "string" || !NAME_RE.test(name)) {
      problems.push(`${where}: domains[${i}] needs a lower-kebab-case name, got ${pyRepr(name ?? null)}`);
      return;
    }
    if (names.has(name)) problems.push(`${where}: domain '${name}' is declared more than once`);
    names.add(name);
    if (!text(domain.title)) problems.push(`${where}: domain '${name}' needs a title`);
    // A domain is a business problem: one that does not say which is a folder.
    if (!text(domain.summary)) {
      problems.push(`${where}: domain '${name}' needs a summary - the business problem it is`);
    }
    if (!text(domain.owner)) {
      problems.push(`${where}: domain '${name}' needs an owner - the team that owns it`);
    } else if (teams !== null && !teams.has(domain.owner)) {
      const known = [...teams].sort().join(", ");
      problems.push(
        `${where}: domain '${name}' owner '${domain.owner}' is not a team declared in ${TEAMS_FILE}` +
          (known ? ` (${known})` : ""),
      );
    }
    if (text(domain.owner)) owners.set(name, domain.owner);
    if (domain.exceptions !== undefined) {
      const list = domain.exceptions;
      if (!Array.isArray(list) || !list.every((s) => typeof s === "string" && NAME_RE.test(s))) {
        problems.push(`${where}: domain '${name}' exceptions must be a list of service names`);
      } else {
        exceptions.set(name, new Set(list));
      }
    }
  });
  return { names, problems, strict, owners, exceptions };
}

export interface Domain {
  name: string;
  title: string;
  summary: string;
  owner: string;
}

/** The declared domains as the catalog shows them. Lenient where the
 * lint is strict; no file (or an unreadable one) is no domains. */
export function loadDomains(specsDir: string): Domain[] {
  const where = path.join(specsDir, DOMAINS_FILE);
  if (!isFile(where)) return [];
  let doc: Dict;
  try {
    doc = (parse(readFileSync(where, "utf-8")) ?? {}) as Dict;
  } catch {
    return [];
  }
  const line = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
  return (Array.isArray(doc.domains) ? doc.domains : [])
    .filter((d: Dict) => typeof d?.name === "string")
    .map((d: Dict) => ({
      name: d.name,
      title: line(d.title) || d.name,
      summary: line(d.summary),
      owner: line(d.owner),
    }));
}

/** A service's domain, held to the declared domains. */
export function domainProblems(service: string, domain: unknown, names: Set<string> | null): string[] {
  if (names === null) return [];
  if (!text(domain)) return [`${service}: domain is required - the suite declares its domains in ${DOMAINS_FILE}`];
  if (names.has(domain)) return [];
  const known = [...names].sort().join(", ");
  return [
    `${service}: domain '${domain}' is not a domain declared in ${DOMAINS_FILE}${known ? ` (${known})` : ""} ` +
      `- a service names its domain by name, not title`,
  ];
}

/** Under `strict_ownership`, a service owned by a team other than its
 * domain's owner, unless the domain lists it as an exception. */
export function ownershipProblems(service: string, domain: unknown, owner: unknown, domains: Domains): string[] {
  if (!domains.strict || !text(domain) || !text(owner)) return [];
  const domainOwner = domains.owners.get(domain);
  if (domainOwner === undefined || domainOwner === owner) return [];
  if (domains.exceptions.get(domain)?.has(service)) return [];
  return [
    `${service}: owner '${owner}' is not the owner of its domain '${domain}' ('${domainOwner}') - ` +
      `${DOMAINS_FILE} sets strict_ownership; change the owner, or list '${service}' under the domain's exceptions`,
  ];
}

/** An exception that excuses nothing: not a service in that domain, or
 * one its domain's owner already owns. Suite-wide, under `strict_ownership`. */
export function exceptionProblems(
  services: { name: string; domain: unknown; owner: unknown }[],
  domains: Domains,
): string[] {
  if (!domains.strict) return [];
  const problems: string[] = [];
  for (const [domain, names] of domains.exceptions) {
    for (const name of [...names].sort()) {
      const service = services.find((s) => s.name === name);
      if (!service || service.domain !== domain) {
        problems.push(`${DOMAINS_FILE}: domain '${domain}' exception '${name}' is not a service in that domain`);
      } else if (service.owner === domains.owners.get(domain)) {
        problems.push(
          `${DOMAINS_FILE}: domain '${domain}' exception '${name}' is not needed - the domain's owner owns it`,
        );
      }
    }
  }
  return problems;
}

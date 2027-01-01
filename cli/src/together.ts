/** What the services of a system show when they run together.
 *
 * `sysspec verify` holds one implementation to its own contract, with
 * whatever it depends on stood in for. This module is the other half:
 * the real services of a lock of several pins, running and wired to each
 * other, one suite over them all, and a recording proxy in front of
 * each. Every exchange is held to the contract of the service that
 * answered. Every event heard is held to its producer's contract and to
 * the copy of it each pinned consumer reads. And the run has to show the
 * system at work: each service with an HTTP API was asked something, and
 * each channel between two of them carried an event.
 *
 * What cannot be seen from here is said, never assumed: a consumer
 * acting on an event is for the suite to ask, and a call one service
 * makes to another does not pass a proxy.
 */

import type { Contract, RunRecord } from "./proxy.js";
import { Usage } from "./util.js";

export interface Problem {
  message: string;
  service: string;
  rule: string;
}

/** A channel one pinned service sends on and others listen to. */
export interface Link {
  address: string;
  producer: string;
  operation: string;
  consumers: string[];
}

/** `orders=http://localhost:4000,payments=http://localhost:4001`: an
 * address for each service, by name. Null when it is one plain URL. */
export function addressesByName(flag: string, value: string): Map<string, string> | null {
  const named = /^([a-z0-9][a-z0-9-]*)=(.+)$/;
  const parts = value.split(",").map((p) => p.trim()).filter(Boolean);
  if (!named.test(parts[0] ?? "")) return null;
  const out = new Map<string, string>();
  for (const part of parts) {
    const m = named.exec(part);
    if (!m) throw new Usage(`sysspec verify: --${flag}: '${part}' is not <service>=<url>`);
    if (out.has(m[1])) throw new Usage(`sysspec verify: --${flag} names ${m[1]} more than once`);
    try {
      new URL(m[2]);
    } catch {
      throw new Usage(`sysspec verify: --${flag}: '${m[2]}' is not a URL`);
    }
    out.set(m[1], m[2]);
  }
  return out;
}

/** The channels between the services, and each producer's contract told
 * who reads what it sends (`readers`), so an event is held to them too. */
export function linkUp(contracts: Contract[]): Link[] {
  const links: Link[] = [];
  for (const contract of contracts) {
    for (const send of contract.events.filter((e) => e.action === "send" && e.address !== null)) {
      const readers = contracts
        .filter((c) => c !== contract)
        .flatMap((c) =>
          c.events
            .filter((e) => e.action === "receive" && e.address === send.address)
            .map((e) => ({ service: c.service, operation: e.id, payloads: e.payloads })),
        );
      if (!readers.length) continue;
      send.readers = readers;
      links.push({
        address: send.address!,
        producer: contract.service,
        operation: send.id,
        consumers: [...new Set(readers.map((r) => r.service))],
      });
    }
  }
  return links;
}

/** What a run of the services together failed to show. */
export function togetherProblems(contracts: Contract[], links: Link[], records: Map<string, RunRecord>): Problem[] {
  const found: Problem[] = [];
  for (const { service, http } of contracts) {
    const record = records.get(service)!;
    for (const v of record.violations) {
      found.push({ message: `${service} ${v.operation}: ${v.problem} (${v.where})`, service, rule: "invalid-exchange" });
    }
    if (http.length && Object.keys(record.responses).length === 0) {
      found.push({
        message: `${service} was never asked anything - the suite reads its address from its own variable, and a scenario has to reach it`,
        service,
        rule: "service-not-reached",
      });
    }
  }
  for (const link of links) {
    if (records.get(link.producer)!.published[link.operation]) continue;
    found.push({
      message:
        `${link.address} carried nothing from ${link.producer} to ${link.consumers.join(", ")} (${link.operation}) - ` +
        "add a scenario that causes the event, and name where it is heard in --events-url or report it to the service's /__sysspec/published",
      service: link.producer,
      rule: "link-not-seen",
    });
  }
  return found;
}

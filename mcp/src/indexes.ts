/** The system's channels and operations, each as one list: what a reader
 * otherwise assembles from a get_service per service.
 *
 * Channels are read off the manifests alone. Operations are read out of
 * the contracts, so a call parses each service's OpenAPI and AsyncAPI
 * files once; service= keeps that to one service.
 */

import {
  artifacts,
  clientIndex,
  domainIndex,
  externalList,
  noSuch,
  readYaml,
  service,
  skippable,
  summaryOf,
} from "./core.js";
import { pyRepr, pySorted } from "./pyformat.js";
import { ServiceEntry, SpecSource } from "./source/types.js";

type Dict = Record<string, any>;
const isRecord = (v: unknown): v is Dict => typeof v === "object" && v !== null && !Array.isArray(v);
const HTTP_METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];

/** How many entries a list returns in one call, and the most it will. */
export const INDEX_PAGE = 100;
const INDEX_PAGE_MAX = 500;

function page<T>(all: T[], args: { limit?: number; offset?: number }, key: string, narrow: string): Dict {
  const limit = Math.max(1, Math.min(args.limit ?? INDEX_PAGE, INDEX_PAGE_MAX));
  const offset = Math.max(0, args.offset ?? 0);
  const items = all.slice(offset, offset + limit);
  const next = offset + items.length;
  const more = next < all.length;
  return {
    [key]: items,
    total: all.length,
    returned: items.length,
    truncated: more,
    ...(offset > 0 ? { offset } : {}),
    ...(more
      ? { next_offset: next, note: `These are ${items.length} of ${all.length}. Pass offset=${next} for the next, or narrow with ${narrow}.` }
      : {}),
  };
}

/** The services a filter leaves: one by name, or those of a domain. */
async function scoped(
  source: SpecSource,
  args: { service?: string | null; domain?: string | null },
): Promise<ServiceEntry[]> {
  const all = [...(await source.loadServices()).values()];
  if (args.service) return [await service(source, args.service)];
  if (args.domain) {
    const inUse = new Set(all.map((s) => String(s.manifest.domain ?? "")).filter(Boolean));
    const declared = await domainIndex(source);
    if (!inUse.has(args.domain) && !declared?.has(args.domain)) {
      throw new Error(noSuch("domain", args.domain, new Set([...inUse, ...(declared?.keys() ?? [])]), "Domains", "list_domains"));
    }
    return all.filter((s) => s.manifest.domain === args.domain);
  }
  return all;
}

export interface ListChannelsArgs {
  service?: string | null;
  domain?: string | null;
  limit?: number;
  offset?: number;
}

export async function listChannels(source: SpecSource, args: ListChannelsArgs = {}): Promise<object> {
  const all = [...(await source.loadServices()).values()];
  const within = new Set((await scoped(source, args)).map((s) => s.name));
  const narrowed = Boolean(args.service || args.domain);
  const channels = new Map<string, { produced_by: string[]; consumed_by: string[]; inScope: boolean }>();
  const at = (address: string) => {
    let c = channels.get(address);
    if (!c) channels.set(address, (c = { produced_by: [], consumed_by: [], inScope: false }));
    return c;
  };
  for (const svc of all) {
    for (const key of ["produces", "consumes"] as const) {
      for (const address of (Array.isArray(svc.manifest[key]) ? svc.manifest[key] : []) as unknown[]) {
        if (typeof address !== "string") continue;
        const c = at(address);
        (key === "produces" ? c.produced_by : c.consumed_by).push(svc.name);
        if (within.has(svc.name)) c.inScope = true;
      }
    }
  }
  const clients = new Map<string, string[]>();
  for (const client of (await clientIndex(source)).values()) {
    for (const address of client.consumes) clients.set(address, [...(clients.get(address) ?? []), client.name]);
  }
  const senders = new Map<string, string>();
  for (const e of await externalList(source)) for (const c of e.channels) senders.set(c.address, e.name);
  const list = pySorted(channels.keys())
    .filter((address) => !narrowed || channels.get(address)!.inScope)
    .map((address) => {
      const c = channels.get(address)!;
      return {
        address,
        produced_by: pySorted(c.produced_by),
        consumed_by: pySorted(c.consumed_by),
        consumed_by_clients: pySorted(clients.get(address) ?? []),
        // A channel no service produces may come from outside the suite.
        ...(c.produced_by.length === 0 && senders.has(address) ? { sent_by_external: senders.get(address) } : {}),
      };
    });
  return page(list, args, "channels", "service= or domain=");
}

export interface ListOperationsArgs {
  service?: string | null;
  domain?: string | null;
  kind?: string | null;
  limit?: number;
  offset?: number;
}

/** One line of what an operation is for: a summary, else the start of
 * its description. */
function brief(op: Dict): string {
  const text = summaryOf(op.summary) || summaryOf(op.description);
  const line = text.split("\n")[0];
  return line.length > 160 ? `${line.slice(0, 157)}...` : line;
}

export async function listOperations(source: SpecSource, args: ListOperationsArgs = {}): Promise<object> {
  const kind = args.kind ?? null;
  if (kind !== null && kind !== "http" && kind !== "event") {
    throw new Error(`Unknown kind ${pyRepr(kind)}. An operation is http (in an OpenAPI contract) or event (in an AsyncAPI one).`);
  }
  const out: Dict[] = [];
  for (const svc of await scoped(source, args)) {
    for (const a of artifacts(svc)) {
      if (a.kind !== "openapi" && a.kind !== "asyncapi") continue;
      if (kind !== null && (kind === "http") !== (a.kind === "openapi")) continue;
      let doc: Dict;
      try {
        doc = ((await readYaml(source, svc, a.path)) ?? {}) as Dict;
      } catch (err) {
        if (!skippable(source, err)) throw err;
        continue;
      }
      if (a.kind === "openapi") {
        for (const [route, item] of Object.entries((doc.paths ?? {}) as Dict)) {
          for (const method of HTTP_METHODS) {
            const op = isRecord(item) ? item[method] : undefined;
            if (!isRecord(op)) continue;
            out.push({
              service: svc.name,
              kind: "http",
              operation_id: op.operationId ?? null,
              method: method.toUpperCase(),
              path: route,
              summary: brief(op),
              ...(op.deprecated === true ? { deprecated: true } : {}),
            });
          }
        }
        continue;
      }
      for (const [id, op] of Object.entries((doc.operations ?? {}) as Dict)) {
        if (!isRecord(op)) continue;
        const channel = (doc.channels as Dict | undefined)?.[String(op.channel?.$ref ?? "").split("/").pop() ?? ""];
        out.push({
          service: svc.name,
          kind: "event",
          operation_id: id,
          action: op.action ?? null,
          channel: isRecord(channel) && typeof channel.address === "string" ? channel.address : null,
          summary: brief(op),
        });
      }
    }
  }
  return page(out, args, "operations", "service=, domain= or kind=");
}

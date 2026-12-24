/** The names one event goes by. A message has four: its name in the
 * AsyncAPI contract, the address of the channel it is on, the id of the
 * operation that sends or receives it, and the CloudEvents `type` its
 * envelope carries. Whoever asks has one of them - from a log line, a
 * manifest, a feature file's tag - so every tool that takes one takes
 * any, and says the others.
 */

import { artifacts, readYaml } from "./core.js";
import { resolvePointer } from "./pointer.js";
import { pyList, pyRepr, pySorted } from "./pyformat.js";
import { ServiceEntry, SpecSource } from "./source/types.js";

type Dict = Record<string, any>;

export interface EventNames {
  service: string;
  message: string;
  address: string | null;
  operation_id: string | null;
  /** send or receive, where an operation carries the message. */
  action: string | null;
  cloudevents_type: string | null;
}

const isRecord = (v: unknown): v is Dict => typeof v === "object" && v !== null && !Array.isArray(v);
const last = (ref: unknown): string => String(isRecord(ref) ? (ref.$ref ?? "") : (ref ?? "")).split("/").pop() ?? "";

/** The `type` a CloudEvents envelope is held to, where the payload fixes it. */
function cloudEventsType(doc: Dict, message: Dict): string | null {
  let payload: unknown = message.payload;
  for (let hops = 0; hops < 5 && isRecord(payload) && typeof payload.$ref === "string" && payload.$ref.startsWith("#/"); hops++) {
    try {
      payload = resolvePointer(doc, payload.$ref.slice(1));
    } catch {
      return null;
    }
  }
  const type = isRecord(payload) && isRecord(payload.properties) ? payload.properties.type : undefined;
  if (!isRecord(type)) return null;
  if (typeof type.const === "string") return type.const;
  return Array.isArray(type.enum) && type.enum.length === 1 && typeof type.enum[0] === "string" ? type.enum[0] : null;
}

/** Every event a service's AsyncAPI contracts declare, by all its names.
 * A message on two operations is two entries; one on none is one. */
export async function eventsOf(source: SpecSource, svc: ServiceEntry): Promise<EventNames[]> {
  const out = new Map<string, EventNames>();
  for (const a of artifacts(svc).filter((x) => x.kind === "asyncapi")) {
    const doc = ((await readYaml(source, svc, a.path)) ?? {}) as Dict;
    const messages = (isRecord(doc.components) && isRecord(doc.components.messages) ? doc.components.messages : {}) as Dict;
    const channels = (isRecord(doc.channels) ? doc.channels : {}) as Dict;
    // Channel key -> its address, and message name -> the channels it is on.
    const on = new Map<string, string[]>();
    for (const [key, channel] of Object.entries(channels)) {
      if (!isRecord(channel)) continue;
      for (const [name, m] of Object.entries((isRecord(channel.messages) ? channel.messages : {}) as Dict)) {
        const message = isRecord(m) && typeof m.$ref === "string" ? last(m) : name;
        on.set(message, [...(on.get(message) ?? []), key]);
      }
    }
    const address = (key: string): string | null =>
      isRecord(channels[key]) && typeof channels[key].address === "string" ? channels[key].address : null;
    const add = (message: string, channel: string | null, operation: string | null, action: string | null) => {
      if (!isRecord(messages[message])) return;
      const entry: EventNames = {
        service: svc.name,
        message,
        address: channel === null ? null : address(channel),
        operation_id: operation,
        action,
        cloudevents_type: cloudEventsType(doc, messages[message]),
      };
      out.set(`${entry.message}\n${entry.address}\n${entry.operation_id}`, entry);
    };
    const carried = new Set<string>();
    for (const [id, op] of Object.entries((isRecord(doc.operations) ? doc.operations : {}) as Dict)) {
      if (!isRecord(op)) continue;
      const channel = last(op.channel);
      const names: string[] = Array.isArray(op.messages)
        ? op.messages.map(last)
        : Object.keys(isRecord(channels[channel]) && isRecord(channels[channel].messages) ? channels[channel].messages : {});
      for (const name of names) {
        // An operation names a message by its key on the channel, which
        // may point at a component of another name.
        const at = isRecord(channels[channel]) && isRecord(channels[channel].messages) ? channels[channel].messages[name] : undefined;
        const message = isRecord(at) && typeof at.$ref === "string" ? last(at) : name;
        carried.add(message);
        add(message, channel, id, typeof op.action === "string" ? op.action : null);
      }
    }
    for (const message of Object.keys(messages)) {
      if (carried.has(message)) continue;
      const keys = on.get(message) ?? [];
      if (keys.length === 0) add(message, null, null, null);
      for (const key of keys) add(message, key, null, null);
    }
  }
  return [...out.values()];
}

/** The entries one name picks out: it may be any of the four. */
export function eventsNamed(events: EventNames[], name: string): EventNames[] {
  return events.filter(
    (e) => e.message === name || e.address === name || e.operation_id === name || e.cloudevents_type === name,
  );
}

/** What a result says of the event it is about, beside the name asked by. */
export function identifiers(events: EventNames[]): Omit<EventNames, "service">[] {
  return events.map(({ service: _s, ...rest }) => rest);
}

/** The one value of `key` that `name` picks out among a service's events,
 * or undefined when it picks out none. Where it picks out several - an
 * address that carries two messages - the error names them. */
export function oneOf(
  events: EventNames[],
  name: string,
  key: "message" | "operation_id" | "address",
  on: string,
): string | undefined {
  const values = pySorted(new Set(eventsNamed(events, name).flatMap((e) => (e[key] === null ? [] : [e[key] as string]))));
  if (values.length <= 1) return values[0];
  const what = key === "message" ? "messages" : key === "operation_id" ? "operations" : "channels";
  throw new Error(`${pyRepr(name)} names ${values.length} ${what} on ${on}: ${pyList(values)}. Pass one of them.`);
}

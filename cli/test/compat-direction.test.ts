/** check compat reads a message a service only receives the other way
 * round from one it sends: it may loosen, it may not tighten. */

import { expect, test } from "vitest";
import { asyncapiBad, receivedDirection, receivedMessages } from "../src/compat.js";

const doc = (payloads: Record<string, any>, ops: Record<string, [string, string]>) => ({
  channels: Object.fromEntries(
    Object.entries(ops).map(([, [, m]]) => [`ch_${m}`, { address: `x.${m}`, messages: { [m]: { $ref: `#/components/messages/${m}` } } }]),
  ),
  operations: Object.fromEntries(
    Object.entries(ops).map(([id, [action, m]]) => [
      id,
      { action, channel: { $ref: `#/channels/ch_${m}` }, messages: [{ $ref: `#/channels/ch_${m}/messages/${m}` }] },
    ]),
  ),
  components: { messages: Object.fromEntries(Object.entries(payloads).map(([m, payload]) => [m, { payload }])) },
});
const closedPayload = () => ({
  type: "object",
  required: ["id", "data"],
  additionalProperties: false,
  properties: {
    id: { type: "string" },
    data: { type: "object", required: ["amount"], additionalProperties: false, properties: { amount: { type: "integer" } } },
  },
});
const ops = { receive_paid: ["receive", "paid"], publish_placed: ["send", "placed"] } as Record<string, [string, string]>;
const base = () => doc({ paid: closedPayload(), placed: closedPayload() }, ops);
// The differ reports one change at every place the message is reachable from.
const everywhere = (action: string, message: string, op: string, pointer: string) =>
  [
    `/components/messages/${message}/payload${pointer}`,
    `/operations/${op}/messages/0/payload${pointer}`,
    `/operations/${op}/channel/messages/${message}/payload${pointer}`,
    `/channels/ch_${message}/messages/${message}/payload${pointer}`,
  ].map((path) => ({ action, path }));

test("a message is received when a receive operation, and no send, carries it", () => {
  expect([...receivedMessages(base())]).toEqual(["paid"]);
  const both = doc({ paid: closedPayload() }, { receive_paid: ["receive", "paid"], publish_paid: ["send", "paid"] });
  expect([...receivedMessages(both)]).toEqual([]);
});

test("opening a received message, at any depth, is compatible", () => {
  const head = base();
  delete head.components.messages.paid.payload.additionalProperties;
  delete head.components.messages.paid.payload.properties.data.additionalProperties;
  const direction = receivedDirection(base(), head);
  expect([...direction.loosened.get("paid")!].sort()).toEqual(["/additionalProperties", "/properties/data/additionalProperties"]);
  expect(direction.tightened).toEqual([]);
  const changes = [
    ...everywhere("remove", "paid", "receive_paid", "/additionalProperties"),
    ...everywhere("remove", "paid", "receive_paid", "/properties/data/additionalProperties"),
  ];
  expect(asyncapiBad(changes, direction, [base(), head])).toEqual([]);
  // The same edit to a message it sends is still breaking.
  expect(asyncapiBad(everywhere("remove", "placed", "publish_placed", "/additionalProperties"), direction, [base(), head])).toHaveLength(4);
});

test("no longer requiring a field of a received message is compatible", () => {
  const head = base();
  head.components.messages.paid.payload.properties.data.required = [];
  const direction = receivedDirection(base(), head);
  expect([...direction.loosened.get("paid")!]).toEqual(["/properties/data/required"]);
  const changes = everywhere("remove", "paid", "receive_paid", "/properties/data/required/0");
  expect(asyncapiBad(changes, direction, [base(), head])).toEqual([]);
});

test("closing a received message, or requiring more of it, is breaking though the diff calls it an addition", () => {
  const open = base();
  delete open.components.messages.paid.payload.additionalProperties;
  open.components.messages.paid.payload.required = ["id"];
  const direction = receivedDirection(open, base());
  expect(direction.loosened.size).toBe(0);
  expect(direction.tightened).toEqual([
    "tighten /components/messages/paid/payload/additionalProperties: now refuses fields it accepted",
    "tighten /components/messages/paid/payload/required: now requires data",
  ]);
  const changes = everywhere("add", "paid", "receive_paid", "/additionalProperties");
  expect(asyncapiBad(changes, direction, [open, base()])).toEqual(direction.tightened);
});

test("swapping one required field for another is not a loosening", () => {
  const head = base();
  head.components.messages.paid.payload.required = ["id", "other"];
  const direction = receivedDirection(base(), head);
  expect(direction.loosened.size).toBe(0);
  expect(direction.tightened).toEqual(["tighten /components/messages/paid/payload/required: now requires other"]);
  const changes = everywhere("edit", "paid", "receive_paid", "/required/1");
  expect(asyncapiBad(changes, direction, [base(), head])).toHaveLength(5);
});

test("everything else about a received message is held as before", () => {
  const head = base();
  delete head.components.messages.paid.payload.additionalProperties;
  head.components.messages.paid.payload.properties.id.type = "integer";
  delete head.components.messages.paid.payload.properties.data.properties.amount;
  const direction = receivedDirection(base(), head);
  const changes = [
    { action: "remove", path: "/components/messages/paid/payload/additionalProperties" },
    { action: "edit", path: "/components/messages/paid/payload/properties/id/type" },
    { action: "remove", path: "/components/messages/paid/payload/properties/data/properties/amount" },
  ];
  expect(asyncapiBad(changes, direction, [base(), head])).toEqual([
    "edit /components/messages/paid/payload/properties/id/type",
    "remove /components/messages/paid/payload/properties/data/properties/amount",
  ]);
});

test("a message that was sent before, or is sent now, gets no leeway", () => {
  const head = doc({ paid: closedPayload(), placed: closedPayload() }, { ...ops, publish_paid: ["send", "paid"] });
  delete head.components.messages.paid.payload.additionalProperties;
  const direction = receivedDirection(base(), head);
  expect(direction.loosened.size).toBe(0);
  expect(asyncapiBad([{ action: "remove", path: "/components/messages/paid/payload/additionalProperties" }], direction, [base(), head])).toHaveLength(1);
});

test("without a direction the filter is what it was", () => {
  expect(asyncapiBad([{ action: "remove", path: "/components/messages/paid/payload/additionalProperties" }])).toEqual([
    "remove /components/messages/paid/payload/additionalProperties",
  ]);
});

/** A consumer's copy of a message, held to the producer's. */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { copyDrift, driftProblems } from "../src/consumer-drift.js";

const sent = {
  type: "object",
  required: ["id", "data"],
  additionalProperties: false,
  properties: {
    id: { type: "string", format: "uuid" },
    source: { type: "string", const: "/payments" },
    data: {
      type: "object",
      required: ["amount_pence", "reason"],
      additionalProperties: false,
      properties: {
        amount_pence: { type: "integer", minimum: 0 },
        reason: { type: "string", enum: ["settled", "refunded"] },
        note: { type: "string" },
      },
    },
  },
};
const clone = () => structuredClone(sent) as any;

test("an exact copy has not drifted", () => {
  expect(copyDrift(sent, clone())).toEqual([]);
});

test("a tolerant reader - fewer fields, left open - has not drifted", () => {
  const copy = {
    type: "object",
    required: ["id"],
    properties: { id: { type: "string" }, data: { type: "object", properties: { amount_pence: { type: "number" } } } },
  };
  expect(copyDrift(sent, copy)).toEqual([]);
});

test("a copy that requires what the producer does not guarantee has drifted", () => {
  const copy = clone();
  copy.properties.data.required.push("note", "currency");
  copy.properties.data.properties.currency = { type: "string" };
  expect(copyDrift(sent, copy)).toEqual([
    "data.note is required by the copy, and optional in the producer's contract",
    "data.currency is required by the copy, and not in the producer's contract",
  ]);
});

test("a copy that reads a field the producer never declares has drifted", () => {
  const copy = clone();
  copy.properties.data.properties.currency = { type: "string" };
  expect(copyDrift(sent, copy)).toEqual(["data.currency is read by the copy, and not in the producer's contract"]);
});

test("another type, format or allowed value has drifted", () => {
  const copy = clone();
  copy.properties.data.properties.amount_pence = { type: "string" };
  copy.properties.data.properties.reason.enum = ["settled"];
  copy.properties.source.const = "/pay";
  copy.properties.data.properties.note.format = "date";
  expect(copyDrift(sent, copy)).toEqual([
    'source can be sent as ["/payments"], which the copy does not allow',
    "data.amount_pence is sent as integer, and the copy expects string",
    'data.reason can be sent as ["refunded"], which the copy does not allow',
    "data.note has format date in the copy, and none in the producer's contract",
  ]);
});

test("a closed copy that leaves out a field the producer sends has drifted", () => {
  const copy = clone();
  delete copy.properties.data.properties.note;
  expect(copyDrift(sent, copy)).toEqual([
    "data is closed in the copy (additionalProperties: false), and the producer also sends note",
  ]);
});

// --- across a suite ---------------------------------------------------------

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-drift-"));
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

function service(name: string, action: "send" | "receive", message: string, payload: object): string {
  const dir = path.join(tmp, name);
  mkdirSync(path.join(dir, "contracts"), { recursive: true });
  writeFileSync(
    path.join(dir, "service.yaml"),
    `name: ${name}\nartifacts:\n  - kind: asyncapi\n    path: contracts/asyncapi.v1.yaml\n`,
  );
  writeFileSync(
    path.join(dir, "contracts", "asyncapi.v1.yaml"),
    JSON.stringify({
      asyncapi: "3.0.0",
      channels: { settled: { address: "payments.settled.v1", messages: { [message]: { $ref: `#/components/messages/${message}` } } } },
      operations: {
        [`${action === "send" ? "publish" : "receive"}_${message}`]: {
          action,
          channel: { $ref: "#/channels/settled" },
          messages: [{ $ref: `#/channels/settled/messages/${message}` }],
        },
      },
      components: { messages: { [message]: { payload } } },
    }),
  );
  return dir;
}

test("a suite whose copies match is clean, and a drifted copy names both sides", () => {
  const payments = service("payments", "send", "payment_settled_v1", sent);
  const orders = service("orders", "receive", "payment_settled_v1", clone());
  expect(driftProblems([payments, orders])).toEqual([]);

  const copy = clone();
  copy.properties.data.properties.amount_pence = { type: "string" };
  service("orders", "receive", "payment_settled_v1", copy);
  const problems = driftProblems([payments, orders]);
  expect(problems).toEqual([
    "orders: asyncapi.v1.yaml receive_payment_settled_v1 reads payment_settled_v1 on 'payments.settled.v1', " +
      "and its copy has drifted from payments's (asyncapi.v1.yaml): data.amount_pence is sent as integer, and the copy expects string",
  ]);
  // Scoped to either party it is still reported; to a bystander it is not.
  expect(driftProblems([payments, orders], "payments")).toEqual(problems);
  expect(driftProblems([payments, orders], "orders")).toEqual(problems);
  expect(driftProblems([payments, orders], "ledger")).toEqual([]);
});

test("a copy under a name the producer does not publish is reported", () => {
  const payments = service("payments", "send", "payment_settled_v1", sent);
  const orders = service("orders", "receive", "payment_done_v1", clone());
  expect(driftProblems([payments, orders])).toEqual([
    "orders: asyncapi.v1.yaml receive_payment_done_v1 reads payment_done_v1 on 'payments.settled.v1', " +
      "but payments publishes payment_settled_v1 there",
  ]);
});

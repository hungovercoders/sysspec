/** External systems: what the suite depends on and does not specify.
 * The tools say what the services use of each and who to ask, and say
 * plainly that there is nothing of it here to read or change.
 *
 * Runs against the filesystem source and a bundle of the same tree.
 */

import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { impact } from "../src/contracts.js";
import { getService, getSystem, getTeam, traceChannel } from "../src/core.js";
import { BundledSpecSource, SpecsBundle } from "../src/source/bundle.js";
import { FsSpecSource } from "../src/source/fs.js";
import { SpecSource } from "../src/source/types.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const demo = path.resolve(here, "..", "..", "specs");

let tmp: string;
let specs: string;

beforeAll(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-externals-"));
  specs = path.join(tmp, "specs");
  cpSync(demo, specs, { recursive: true });
  mkdirSync(path.join(specs, "card-provider"));
  writeFileSync(
    path.join(specs, "card-provider", "external.yaml"),
    `apiVersion: sysspec/v1
kind: External
name: card-provider
title: Card provider
owner: team-payments
summary: Takes card payments and says how each one went.
contact: https://card-provider.example/support
channels:
  - address: card-provider.charge_settled.v1
    summary: A card charge settled or failed, sent as a webhook.
operations:
  - id: create_charge
    summary: Charge a card.
  - id: refund_charge
    summary: Give a charge back.
`,
  );
  const manifest = path.join(specs, "payments", "service.yaml");
  writeFileSync(
    manifest,
    readFileSync(manifest, "utf-8").replace("\nconsumes:\n", "\nconsumes:\n  - card-provider.charge_settled.v1\n") +
      "\ncalls:\n  - external: card-provider\n    operation: create_charge\n",
  );
});

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const sources: [string, () => SpecSource][] = [
  ["fs", () => new FsSpecSource(specs)],
  [
    "bundle",
    () => {
      const out = path.join(tmp, "bundle.json");
      execFileSync(process.execPath, [path.join(here, "..", "scripts", "bundle-specs.mjs")], {
        env: { ...process.env, SPECS_DIR: specs, SPECS_BUNDLE_OUT: out },
      });
      return new BundledSpecSource(JSON.parse(readFileSync(out, "utf-8")) as SpecsBundle);
    },
  ],
];

describe.each(sources)("external systems, %s source", (_label, makeSource) => {
  let source: SpecSource;
  beforeAll(() => {
    source = makeSource();
  });

  test("get_system lists each with what is used of it, by whom, and the team to ask", async () => {
    const out = (await getSystem(source)) as any;
    expect(out.externals).toHaveLength(1);
    expect(out.externals[0]).toMatchObject({
      name: "card-provider",
      title: "Card provider",
      owner: "team-payments",
      contact: "https://card-provider.example/support",
      team: { name: "team-payments" },
      sends: [
        {
          address: "card-provider.charge_settled.v1",
          summary: "A card charge settled or failed, sent as a webhook.",
          consumed_by: ["payments"],
        },
      ],
      offers: [
        { operation: "create_charge", summary: "Charge a card.", called_by: ["payments"] },
        { operation: "refund_charge", summary: "Give a charge back.", called_by: [] },
      ],
    });
    expect(out.externals_note).toMatch(/declared, not specified/);
  });

  test("get_service says what a service takes from and calls on a system outside", async () => {
    const payments = (await getService(source, "payments")) as any;
    expect(payments.uses_external).toEqual([
      {
        external: "card-provider",
        title: "Card provider",
        consumes: ["card-provider.charge_settled.v1"],
        calls: ["create_charge"],
      },
    ]);
    // A call on an external system is not a call on a service.
    expect(payments.calls).toBeUndefined();
    expect(((await getService(source, "orders")) as any).uses_external).toBeUndefined();
  });

  test("trace_channel names the external system that sends a channel no service produces", async () => {
    const out = (await traceChannel(source, "card-provider.charge_settled.v1")) as any;
    expect(out.produced_by).toEqual([]);
    expect(out.consumed_by).toEqual(["payments"]);
    expect(out.sent_by_external).toMatchObject({
      name: "card-provider",
      title: "Card provider",
      owner: "team-payments",
      summary: "A card charge settled or failed, sent as a webhook.",
    });
    expect(out.note).toMatch(/Card provider sends this, and it is an external system/);
    expect(out.note).toMatch(/Payments manages the relationship/);
    // A channel a service produces is as it was.
    const ours = (await traceChannel(source, "orders.placed.v2")) as any;
    expect(ours.sent_by_external).toBeUndefined();
    expect(ours.produced_by).toEqual(["orders"]);
  });

  test("a team names the external systems it manages", async () => {
    expect(((await getTeam(source, "team-payments")) as any).externals).toEqual(["card-provider"]);
    expect(((await getTeam(source, "team-commerce")) as any).externals).toBeUndefined();
  });

  test("asked about as a service, an external system says what it is and where it is listed", async () => {
    const said = /'card-provider' is an external system, not a service: .*Card provider.*get_system lists what the services use of it/;
    await expect(getService(source, "card-provider")).rejects.toThrow(said);
    await expect(impact(source, { service: "card-provider", operation: "create_charge" })).rejects.toThrow(said);
  });
});

test("a suite that declares none answers as it did", async () => {
  const out = (await getSystem(new FsSpecSource(demo))) as any;
  expect(out.externals).toBeUndefined();
  expect(out.externals_note).toBeUndefined();
});

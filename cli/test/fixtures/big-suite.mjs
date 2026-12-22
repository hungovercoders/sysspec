// A spec suite of many services, written on demand: what the catalog and
// the system graph are designed and tested against beyond the two-service
// demo. Deterministic - the same count gives the same suite.
//
//   node cli/test/fixtures/big-suite.mjs <dir> [services=24]
//
// then point a catalog build at it (the suite is <dir>/specs). Every
// service publishes one event in the dialect and consumes up to three
// published by earlier services, so the graph is connected and acyclic,
// with a few busy hubs.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DOMAINS = ["Commerce", "Fulfilment", "Finance", "Customer", "Platform"];
const NOUNS = [
  "orders", "payments", "basket", "catalogue", "pricing", "stock", "picking", "packing", "shipping", "returns",
  "invoices", "ledger", "refunds", "tax", "payouts", "accounts", "profiles", "loyalty", "reviews", "support",
  "identity", "notifications", "search", "audit", "reporting", "fraud", "promotions", "suppliers", "warehouses", "couriers",
];
const VERBS = ["created", "updated", "settled", "approved", "dispatched", "closed"];

export function bigSuite(count = 24) {
  if (count > NOUNS.length) throw new Error(`at most ${NOUNS.length} services`);
  const services = [];
  for (let i = 0; i < count; i++) {
    const name = NOUNS[i];
    const verb = VERBS[i % VERBS.length];
    // Up to three earlier services, spread so that some are hubs.
    const consumes = [...new Set([Math.floor(i / 2), i % 3, i - 1])]
      .filter((j) => j >= 0 && j < i)
      .slice(0, (i % 3) + 1)
      .map((j) => services[j]);
    services.push({
      name,
      title: name[0].toUpperCase() + name.slice(1),
      domain: DOMAINS[Math.floor((i * DOMAINS.length) / count)],
      verb,
      channel: `${name}.${verb}.v1`,
      message: `${name}_${verb}_v1`,
      consumes,
    });
  }
  return services;
}

const manifest = (s) => `apiVersion: sysspec/v1
kind: Service
name: ${s.name}
title: ${s.title}
version: 1.0.0
domain: ${s.domain}
owner: team-${s.name}
summary: >
  ${s.title} for the many-service fixture suite.

artifacts:
  - kind: asyncapi
    path: contracts/asyncapi.v1.yaml
    version: 1.0.0
    gated: true
    summary: ${s.title} lifecycle events.

  - kind: feature
    path: features/${s.name}.feature
    version: 1.0.0
    gated: true
    summary: Acceptance criteria for ${s.name}.

produces:
  - ${s.channel}
${s.consumes.length ? `\nconsumes:\n${s.consumes.map((c) => `  - ${c.channel}`).join("\n")}\n` : ""}`;

const asyncapi = (s, org) => `asyncapi: 3.0.0
info:
  title: ${s.title}
  version: 1.0.0
  description: Events emitted by ${s.title} as CloudEvents 1.0 structured envelopes.
  contact:
    name: team-${s.name}
    url: https://example.com
    email: team-${s.name}@example.com
  tags:
    - name: ${s.name}

defaultContentType: application/cloudevents+json

channels:
  ${s.verb}:
    address: ${s.channel}
    bindings:
      ws: {}
    messages:
      ${s.message}:
        $ref: '#/components/messages/${s.message}'

operations:
  publish_${s.message}:
    action: send
    description: Emitted when ${s.name} are ${s.verb}.
    channel:
      $ref: '#/channels/${s.verb}'
    messages:
      - $ref: '#/channels/${s.verb}/messages/${s.message}'

components:
  messages:
    ${s.message}:
      name: ${s.message}
      title: ${s.title} ${s.verb}
      payload:
        type: object
        required: [specversion, id, source, type, time, datacontenttype, data, subject]
        additionalProperties: false
        properties:
          specversion: { type: string, const: '1.0' }
          id: { type: string, format: uuid }
          source: { type: string, const: /${s.name} }
          type: { type: string, const: ${org}.${s.name}.${s.verb}.v1 }
          subject: { type: string, format: uuid }
          time: { type: string, format: date-time }
          datacontenttype: { type: string, const: application/json }
          data:
            type: object
            required: [${s.name}_id, ${s.verb}_at]
            additionalProperties: false
            properties:
              ${s.name}_id: { type: string, format: uuid }
              ${s.verb}_at: { type: string, format: date-time }
`;

const feature = (s, org) => `Feature: ${s.title}
  ${s.title} publish what happened to them, once.

  @operation:publish_${s.message}
  Scenario: ${s.title} ${s.verb} is published as a CloudEvents envelope
${s.consumes.map((c, i) => `    ${i ? "And" : "Given"} a "${c.message}" event arrived on "${c.channel}"`).join("\n")}${s.consumes.length ? "\n" : ""}    When the ${s.name} are ${s.verb}
    Then a "${s.message}" event is published on "${s.channel}"
    And the envelope carries specversion "1.0", a unique id, a subject and a time
    And the envelope source is /${s.name} with datacontenttype "application/json"
    And its type is ${org}.${s.name}.${s.verb}.v1
    And the data carries the ${s.name}_id and ${s.verb}_at
`;

export function writeBigSuite(dir, count = 24, org = "com.example", { concepts = false } = {}) {
  const services = bigSuite(count);
  // With concepts: domains are declared by name, and each has a concepts
  // file with one concept per service, pointing at its message.
  if (concepts) for (const s of services) s.domain = s.domain.toLowerCase();
  const put = (rel, text) => {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), text);
  };
  put(
    "specs/system.yaml",
    `apiVersion: sysspec/v1\nkind: System\nname: many-services\ntitle: Many services\ndomain: ${DOMAINS[0]}\norg: ${org}\nsummary: >\n  ${count} services across ${DOMAINS.length} domains: the fixture the catalog and its graph are tested against.\n`,
  );
  if (concepts) {
    const domains = [...new Set(services.map((s) => s.domain))];
    put(
      "specs/domains.yaml",
      `apiVersion: sysspec/v1\nkind: Domains\ndomains:\n${domains
        .map((d) => `  - name: ${d}\n    title: ${d}\n    summary: The ${d} problem.\n    owner: team-${d}\n`)
        .join("")}`,
    );
    for (const d of domains) {
      put(
        `specs/concepts/${d}.yaml`,
        `apiVersion: sysspec/v1\nkind: Concepts\nconcepts:\n${services
          .filter((s) => s.domain === d)
          .map(
            (s) =>
              `  - name: ${s.name}\n    title: ${s.title}\n    owner: ${s.name}\n    definition: ${s.title}, for the fixture.\n` +
              `    identified_by: ${s.name}_id\n    represented_by:\n` +
              `      - { service: ${s.name}, path: contracts/asyncapi.v1.yaml, pointer: /components/messages/${s.message} }\n`,
          )
          .join("")}`,
      );
    }
  }
  for (const s of services) {
    put(`specs/${s.name}/service.yaml`, manifest(s));
    put(`specs/${s.name}/contracts/asyncapi.v1.yaml`, asyncapi(s, org));
    put(`specs/${s.name}/features/${s.name}.feature`, feature(s, org));
  }
  return services;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir, count] = process.argv.slice(2);
  if (!dir) {
    console.error("usage: node big-suite.mjs <dir> [services=24]");
    process.exit(2);
  }
  const made = writeBigSuite(dir, count ? Number(count) : 24);
  console.log(`wrote ${made.length} services to ${path.join(dir, "specs")}`);
}

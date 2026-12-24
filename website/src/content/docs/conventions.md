---
title: Conventions
description: What the tool needs of every suite, and the house rules that ship as a default a suite can change.
---

These conventions are the ones the skills read
([`skills/sysspec/conventions.md`](https://github.com/hungovercoders/sysspec/blob/main/plugin/skills/sysspec/conventions.md)),
which agents load before reading a contract closely or writing one. They are enforced by the
linters (`lint:specs`, `lint:datacontracts`, `lint:manifest`), not advisory.

## What the tool needs, and what the house prefers

Two kinds of rule are enforced, and only one is fixed.

**The dialect** is what the tool needs to do its work, and every suite
follows it: a manifest per service, semver versions, one producer per
channel, a contract file per live major with `/v<N>` paths and `_v<N>`
names, and a scenario tagged for every operation. `lint:manifest` holds
it, and it is not configurable.

**The house rules** are preferences: `lower_snake_case` names, an
`operationId` and a summary on every HTTP operation, PascalCase schema
names, CloudEvents envelopes, money in minor units, reverse-DNS event types. They ship as the
default rulesets, `sysspec:house` for OpenAPI and AsyncAPI and
`sysspec:house-datacontracts` for ODCS, and the rest of this page
describes them. A suite decides what it takes in its own `.spectral.yaml`:

```yaml
# keep the house rules, minus one
extends: [sysspec:house]
rules:
  contract-property-names-snake-case: off
```

```yaml
# none of them: this suite's own rules
extends: [spectral:oas, spectral:asyncapi]
rules:
  my-property-names-camel-case: { ... }
```

```yaml
# the house rules, and how the API answers
extends: [sysspec:house-strict]
```

`sysspec:house-strict` is the house rules and three more, for a suite
whose services are built on a stack that validates every request against
the contract: every 4xx and 5xx response is `application/problem+json`,
every operation documents a 400, and request body objects set
`additionalProperties: false`. They are opt-in because they describe what
a router does, which depends on what the contract is built on. Where a
gateway answers some statuses with its own body (a 401 from an
authorizer, a 429 from a throttle), copy `contract-errors-are-problems`
into the suite's ruleset and leave those statuses out.

`.spectral-datacontracts.yaml` does the same for data contracts. A suite
with neither file gets the defaults. `sysspec init` writes a
`.spectral.yaml` that extends `sysspec:house`, so a new suite starts with
all of them and gets their updates with the CLI. Nothing in
`lint:manifest` or `check:intent` assumes an envelope or a casing: the
sysspec's own tests keep a camelCase, plain-JSON, decimal-money suite
green through every gate (`task check:conventions`).

## Naming

- **Attributes and their values are `lower_snake_case`.** That covers
  every payload property, schema property, path and query parameter, ODCS
  column, and enumerated value (`out_of_stock`, not `outOfStock`). A field is spelled the
  same in the AsyncAPI payload, the OpenAPI schema and the data contract, so
  no consumer translates between them. Spectral rules enforce this across
  the specs and the ODCS files. The deliberately human parts of ODCS 3.2 are
  exempt: a `synonym` is the business phrase ("settlement amount") and an
  enum `label` is for display.
- **Header parameters are the one exception.** They keep canonical HTTP
  casing (`Idempotency-Key`, not `idempotency_key`). HTTP header names are
  case-insensitive hyphenated identifiers rather than payload attributes,
  so the Spectral snake_case rule is scoped to path and query parameters
  only.
- The names two majors of a contract would share are `lower_snake_case`
  too, and carry their version: OpenAPI `operationId`s end `_v<N>`, the
  major of their file (`place_order_v5`); AsyncAPI messages are past tense
  and end `_v<M>`, the major of the event's type (`order_placed_v2`), as
  do the operations that carry them (`publish_order_placed_v2`). Channel
  keys are `lower_snake_case`, schema names `PascalCase`, channel
  addresses dotted lowercase. See [a file per live major](/model/#a-file-per-live-major).
- Channel addresses: `<service>.<event>.v<major>`, lowercase, dot separated
  (`orders.placed.v2`). The major version lives in the address; minor changes
  never change it.

## Events

- Every event is a CloudEvents 1.0 **structured** envelope
  (`application/cloudevents+json`): `specversion` `"1.0"`, `id` (uuid),
  `source` (`/<service>`), `type` (`<org>.<service>.<event>.v<major>`, where
  `org` is the system's reverse-DNS name such as `com.acme`, and the major matches the channel's), `subject` (the aggregate id),
  `time`, `datacontenttype`, and the domain payload under `data`. Envelope
  and `data` both set `additionalProperties: false` and an explicit
  `required`.
- Delivery is at-least-once; handlers dedupe on the envelope `id`. The
  natural key in `data` (`order_id`, `payment_id`) identifies the aggregate,
  not the event.
- Ordering holds only within a partition key (the aggregate id), never
  across channels.
- AsyncAPI channels carry a `ws` binding (the mock transport) and every
  operation lists explicit `messages` refs, without which the Microcks
  async runner cannot validate them.

## Values

- Money is an integer in minor units, suffixed `_pence`. Never a float.
- Identifiers are `format: uuid`. Timestamps `format: date-time`, UTC.

The house rules hold the two that a name can promise: a property ending
`_pence` is `type: integer` (`contract-pence-fields-are-integers`) and
one ending `_id` is `type: string, format: uuid`
(`contract-id-fields-are-uuids`). An identifier that is not yours to
shape (a carrier's reference, a SKU) takes another name, or the suite
turns the rule off in its `.spectral.yaml`.

## Versions

- Spec `info.version` always equals the manifest version. Mock URLs and
  rendered docs surface `info.version`, and `lint:manifest` enforces the
  match.
- Every manifest carries a top-level `version:`, the version of the
  service's whole contract surface, which is what consumers pin. Any gated
  artifact bump bumps it; a breaking change bumps its major. `sysspec bump`
  writes all of these numbers from the diff.
- Merges to main publish each changed service's contract surface as a
  lightweight tag `<service>/v<version>`.

## Data contracts (ODCS 3.2)

- Declare a controlled vocabulary as `enum`, with a `label` and a
  `description` per value, rather than as a `validValues` quality rule,
  which is how it had to be written before 3.2.
- Declare foreign keys as `relationships` rather than leaving a reader to
  infer them from matching column names. They may point into another
  contract, which is how lineage between two services' data products
  becomes explicit; `lint:manifest` resolves every one, and the catalog
  draws them as ER edges.
- Put reader guidance in `context`, which holds `instructions`,
  `verifiedStatements` (curated questions with their answers) and
  `constraints` (what must not be done with the data). It is part of the gated artifact, so it is
  versioned like the schema, and the catalog's *Ask these specs* page and
  the MCP server both serve it.
- `synonyms` and `semanticType` are for vocabulary, not decoration:
  `semanticType: measure` means an aggregate whose expression lives in
  `transformLogic`, so a raw per-row column stays the default `column`.
- Deprecate before removing: `deprecated: true` is a minor, the removal
  that follows is a major, and `check:compat` will hold you to it.

## Service levels (OpenSLO)

How available and how quick a service must be is a requirement, so it is
a gated artifact: kind `slo`, one [OpenSLO](https://github.com/OpenSLO/OpenSLO)
v1 `SLO` per file.

- The file is `slos/<metadata.name>.yaml`, and `spec.service` is the
  service it is declared in.
- An SLO is about the whole service, or about the operations its
  `metadata.labels.operation` names; each must be an operation the
  service's contracts declare.
- One `timeWindow`, a `budgetingMethod`, and at least one objective with
  a `target` below 1. A `thresholdMetric` objective also says `op` and
  `value`.
- The metric source is written in whatever the platform measures. The
  objective is the spec; how it is measured is the implementation's.
- Changing an objective is a versioned change like any other.

Rate limits stay in the OpenAPI contract, and retention, classification
and freshness in the data contract: each requirement has one home.

## Intent

Every schema element you add to a contract (message, payload property,
endpoint, parameter, ODCS column, ODCS `enum` value) must be named in
that service's feature files. The feature change is part of the contract
change, not an afterthought; `check:intent` enforces this with no escape
hatch. If it is not worth a scenario, it is not worth adding to the
contract yet.

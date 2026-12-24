# The conventions

How a suite's specs are written. Every skill reads this file: `sysspec`
to read a contract, `author-service` to write one, `shape-suite` to name
what it adds. It is the one copy; the linters hold most of it
(`task lint`), and the suite's own `.spectral.yaml` may change the house
rules, so where the two disagree the suite's ruleset wins.

## Every contract

- **Attributes and their values are `lower_snake_case`.** That covers
  every payload property, every schema property, every path and query
  parameter, every ODCS column, and every enumerated value (`out_of_stock`,
  not `outOfStock`). This is the default across all four artifact kinds, so a
  field is spelled the same in the AsyncAPI payload, the OpenAPI schema and
  the data contract, and no consumer has to translate between them.
  Enforced, not advisory: Spectral rules over the specs
  (`contract-*-snake-case` in the default ruleset, which `.spectral.yaml`
  extends as `sysspec:house`) and a Spectral ruleset over
  the ODCS files, which `lint:datacontracts` runs alongside the vendored
  ODCS 3.2 JSON Schema and datacontract-cli.
  These naming rules, CloudEvents envelopes, minor-unit money and
  reverse-DNS event types are house rules: the defaults, which a suite's
  own `.spectral.yaml` may change or replace. Follow what the suite's
  ruleset says; never loosen it to make a contract pass.
- **A contract is a file per live major**:
  `contracts/openapi.v<N>.yaml`, `asyncapi.v<N>.yaml`,
  `datacontract.v<N>.yaml` (a second of a kind takes a name,
  `datacontract.daily.v1.yaml`), N the major of the version the file
  declares. What two majors would share a name in carries the version:
  paths start `/v<N>`, `operationId`s are `lower_snake_case` ending `_v<N>`
  (`place_order_v5`), a message and its operations end `_v<M>`, the major
  of the event's type, and an ODCS `id` ends `-v<N>`. Channel keys are
  `lower_snake_case`, schema names `PascalCase`, channel addresses dotted
  lowercase. `lint:manifest` and Spectral hold all of it.
- **A breaking change is a new file beside the old one**
  (`openapi.v5.yaml`), never a major bumped in place; the old major stays
  as published until it is retired, and removing it is a major of the
  service. `sysspec bump` refuses to bump a breaking change and says which
  file to make.
- **Every operation has a scenario tagged `@operation:<id>`**, HTTP and
  event alike, and every tag names a real operation. Tag a scenario with
  each operation it exercises.
- Free-form string values are not gated. A `const` like
  `com.example.orders.placed.v2` or `application/json` is an
  identifier, and only `enum` members are treated as a controlled
  vocabulary.
- Channel addresses: `<service>.<event>.v<major>`, lowercase, dot separated
  (`orders.placed.v2`). Major version lives in the address; minor changes
  never change it.
- Every event is a CloudEvents 1.0 **structured** envelope
  (`application/cloudevents+json`): `specversion` `"1.0"`, `id` (uuid),
  `source` (`/<service>`), `type`
  (`<org>.<service>.<event>.v<major>`: `org` is the reverse-DNS name in
  `system.yaml`, such as `com.acme`, and the major matches the channel's;
  the suite's existing events show which org to use), `subject` (the aggregate id), `time`, `datacontenttype`, and the
  domain payload under `data`. Envelope and `data` both set
  `additionalProperties: false` and an explicit `required`.
- Money is an integer in minor units, suffixed `_pence`. Never a float.
- Identifiers are `format: uuid`. Timestamps `format: date-time`, UTC.
- Message names are `lower_snake_case`, past tense, ending `_v<M>`, the
  major of the event's type (`order_placed_v2`, `payment_settled_v2`); the
  operation that publishes one is `publish_<message>`
  (`publish_order_placed_v2`).
- Delivery is at-least-once; handlers dedupe on the envelope `id`. The
  natural key in `data` (`order_id`, `payment_id`) identifies the aggregate,
  not the event.
- Ordering holds only within a partition key (the aggregate id), never
  across channels.
- Spec `info.version` always equals the manifest version. Mock URLs and
  rendered docs surface `info.version`, and `lint:manifest` enforces the
  match.
- Every manifest also carries a top-level `version:`, the version of the
  service's whole contract surface, which is what consumers pin. Any gated
  artifact bump bumps it; an artifact major bump or breaking change bumps
  its major. Merges to main are tagged `<service>/v<version>`. Do not work
  the numbers out: `task bump` (`sysspec bump`) writes every version a
  change owes, in every file that carries it.
- AsyncAPI channels carry a `ws` binding (the mock transport) and every
  operation lists explicit `messages` refs, without which the Microcks
  async runner cannot validate them.
- Merges to main publish each changed service's contract surface as a
  lightweight tag `<service>/v<version>`. Implementation repos pull these
  tags; the specs never pushes work at them.
- A service that has a live implementation may name it in the manifest as
  `implementationRepo: <owner>/<repo>`, which is optional metadata for docs
  and the specs graph, nothing more.
- A manifest's keys are fixed: `lint:manifest` refuses a key the manifest
  does not have and names the one it is near. Something of the suite's
  own goes under a key that starts with `x-`, which nothing reads.
- Every schema element you add (message, payload property, endpoint,
  parameter, ODCS column, ODCS `enum` value) must be named in that
  service's feature files. The feature change is part of the contract
  change, not an afterthought; `check:intent` enforces this with no escape
  hatch. If it is not worth a scenario, it is not worth adding to the
  contract yet.

## Data contracts (ODCS 3.2)

- `apiVersion: v3.2.0`. A controlled vocabulary is an `enum` with a
  `label` and `description` per value, never a `validValues` quality rule
  (the pre-3.2 workaround). Values stay `lower_snake_case`; labels and
  synonyms are the human phrasing and are deliberately exempt.
- Foreign keys are declared as `relationships`, not inferred from matching
  column names. A reference may point into another contract file, which is
  how lineage between two services' data products becomes explicit;
  `lint:manifest` resolves every one. Fully qualified references resolve by
  `id`, so give an `id` to any element another contract points at.
- `context` carries reader guidance as part of the gated artifact, through
  `instructions`, `verifiedStatements` (curated questions *with* their
  answers) and `constraints` (what must not be done with the data). Write
  it as spec rather than as prompt-engineering. It is versioned like the
  schema, and it is what the catalog's *Ask these specs* page and the MCP
  server's `get_data_contract` serve when someone asks about the domain.
- `semanticType: measure` means an aggregate whose expression lives in
  `transformLogic`; a raw per-row column stays the default `column`.
  `dimension` suits the columns people group by.
- Quality checks use the 3.2 flavours: a library `metric` (`rowCount`,
  `nullValues`, `invalidValues`, `duplicateValues`, `missingValues`) with a
  comparison operator, `type: sql` with a `query`, or `type: custom` with
  an engine. The operator is `mustBeGreaterOrEqualTo`, not
  `mustBeGreaterThanOrEqualTo`, which never existed.
- Removing a column or an allowed value is breaking and takes a major
  (`check:compat` runs `datacontract breaking`); adding an allowed value is
  a minor that still needs a scenario. Deprecate first (`deprecated: true`,
  a minor), remove later.

---
name: sysspec
description: Use when working against any service in the specs, such as implementing an event handler or HTTP endpoint, changing a message or payload shape, writing tests, checking what an event contains, or asking who consumes a channel. Also use when the user mentions AsyncAPI, OpenAPI, ODCS or data contracts, feature files, acceptance criteria, or names one of the suite's services.
---

# Working against the system specs

The specs are reached through the `sysspec` MCP tools: the server this
repository's `.mcp.json` names, which serves this repository's specs. The
plugin brings no server of its own, so a `sysspec` server from anywhere
else may be answering about another system; `get_system` names the suite.
Where the repository has no such server, read its record and nothing
else: `specs/` in a spec repo, the pinned copy under `.contracts/` in an
implementation or a client. Do not search the filesystem for other
specs or feature files; the copies you would find are not the record.

## Two classes of artifact

**Gated** artifacts are the AsyncAPI, OpenAPI, ODCS data contracts,
Gherkin features and service levels (OpenSLO). These are the contract of record. If an implementation disagrees with a
gated artifact, the implementation is wrong. Never adjust one to make a
failing test or handler pass. If a gated artifact genuinely looks wrong,
say so and stop: changing it is a deliberate, versioned act in the specs
repo, gated in CI.

**Ungated** artifacts are the `doc` files that carry domain notes, context
and rationale. Read them for the *why*, but they bind nothing and you may
propose edits freely.

Every `get_artifact` response tells you which class it is. Believe it.

## Order of operations

1. `list_services()` tells you what exists, and each service's `status`:
   a `draft` is not released and cannot be pinned; a `deprecated` one says
   in `deprecation` what its consumers should do, so do not build on it
   without telling the user. It returns at most 100 services a call and
   says when there are more: in a large suite ask for what you need with
   `domain=` or `team=`, or begin with `get_system()` and
   `list_domains()`.
2. `get_service(service)` gives the artifact index, the produce/consume
   edges and the service level objectives (`slos`: how available and how
   quick it must be). It returns no file contents, so it is cheap. When
   the suite declares its teams it also gives `team`: who owns the
   service and how they are reached. `list_teams()` and `get_team(team)`
   answer "who owns what" directly, and `impact` and `trace_channel`
   return `talk_to`, the team behind each consumer: name them when you
   report a change that reaches someone else. When it declares its
   domains it gives `in_domain` too; `list_domains()` and
   `get_domain(domain)` answer "what business areas are there, who owns
   each and what is inside". `called_by` and `clients` name what uses
   the service beyond its channels: `list_clients()` and
   `get_client(client)` (with `journey=<path>` for one of its journeys in full) describe the UIs, partner integrations, reports and
   jobs built on the system, and `impact` on an operation returns
   `called_by` and `called_by_clients`. A client marked `external` is one
   nobody here can change: a breaking change to what it uses needs a new
   major beside the old.
3. Then fetch narrowly:
   - `get_message_schema(service)`, with no message argument, to list
     message and schema names; `get_message_schema(service, message)` for
     one payload (AsyncAPI messages and OpenAPI schemas both resolve here).
     A service with two live majors declares the same schema name in both
     files: the answer is from the newest and `also_in` names the others;
     pass `path=` (as the listing gives it) for the major you are working
     against. `validate_payload` takes the same `path=`.
   - `get_acceptance_criteria(service, names_only=true)` for the scenario
     index; then `scenario="..."` or `path="..."` for just the ones you
     need. Omit all filters only when implementing the whole service.
   - `get_operation(service, operation_id="place_order_v5")` for one REST
     operation with its request and responses resolved inline, or one
     event operation (`publish_order_placed_v2`) with its channel and
     message; with no `operation_id` it lists both kinds
   - `get_data_contract(service, table="...")` for one table of a data
     contract as columns, enums and relationships; with neither `table`
     nor `path` it lists the service's data contracts and their tables;
     with `path` alone it returns that contract's reader `context`
     (instructions, verified question/answer pairs, constraints), which
     you follow when answering questions about the data
   - `get_artifact(service, path, section="/components/schemas/Order")`
     for one section of a YAML spec (RFC 6901 pointer; `~1` escapes `/`
     in OpenAPI paths); omit `section` only for a whole spec or doc
4. `impact(service, message=...)` (or `column="table.column"`, or
   `operation_id="<id>"` for exactly the scenarios tagged for one operation) before
   changing any published shape: the consumers, scenarios, data contracts
   and relationships it lists are what you will break. For a column,
   `read_by_clients` is every client that declares it reads the contract.
   Asked of a service that only receives a message, the answer names
   whose message it is (`copy_of`): ask there. A long answer is cut to
   `max_bytes` and says which lists it cut, in `truncated`.
   `trace_channel(address)` answers the narrower question for one address;
   an empty `produced_by` and `consumed_by` means nothing references it,
   not an error.
5. `search_specs(query, kind=..., service=...)` when you do not know where
   something lives. Hits are ranked and, in YAML, carry a `pointer` to pass
   straight to `get_artifact(section=...)`. The response says `truncated`
   when there were more hits than it returned; raise `limit` only then.
   Where a domain declares its business concepts
   (`specs/concepts/<domain>.yaml`), a query that names one returns it
   under `concepts`, ahead of the hits: its definition, the service that
   owns it, the field that identifies it, its terms and its rules. Ask
   this before assuming what a business word means, and never infer that
   two fields are the same thing from their names: the read tools mark
   the fields that mean a concept (`concepts`, or `concept` on a data
   contract column), and `impact(concept="<domain>/<name>")` lists every
   place one is carried. Before changing a rule,
   `impact(rule="<domain>.<concept>.<rule>")` gives the scenarios that
   hold it and who their operations reach. A suite with no concepts
   files answers none of this: say so, and do not make up a definition.
6. `validate_payload(service, message, payload)` to check an example, a
   fixture or a captured event against the contract of record.

Do not pull whole documents when a single message or scenario would do.
Every accessor above has a mode for exactly one, and any response that had
to cut content says so with a `truncated` flag.

## Implementing from Gherkin

Feature files are acceptance criteria, not inspiration. Each scenario maps
to a test. Implement toward the scenarios as written; if one cannot be
satisfied, that is a finding to report, not a line to edit.

Where a scenario and a schema seem to disagree, the schema wins on shape
and the scenario wins on behaviour. Raise the conflict either way.

## Conventions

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

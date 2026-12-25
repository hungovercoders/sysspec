---
title: The model
description: Two classes of artifact, gated and ungated; the service as the unit, with its manifest; and the manifests that say who owns what.
---

A suite is a set of **services**. Each owns artifacts and declares the
channels it produces and consumes, so the suite is a graph rather than a
folder. (Each word used here has one meaning: the [glossary](/glossary/)
has them all, a line each. Every key of every manifest is in the
[manifest reference](/manifests/).)

## Two classes of artifact

| Class | Kinds | Authority | Editable |
| --- | --- | --- | --- |
| **Gated** | `asyncapi`, `openapi`, `data-contract`, `feature`, `slo` | Spec of record | Only via versioned change, CI enforced |
| **Ungated** | `doc` | Context and rationale | Freely |

Gherkin sits in the gated class on purpose. Feature files are behavioural
specs, and they are the ones most at risk of being softened to make a test
pass, so they get the same protection as a schema. If an implementation
disagrees with a gated artifact, the implementation is wrong; adjusting the
artifact is always a finding, not a fix.

## A service

```text
specs/
├── system.yaml           the system these services add up to
├── teams.yaml            the teams that own them, and how each is reached
├── domains.yaml          the business domains, and the team that owns each
├── concepts/
│   └── <domain>.yaml     what a domain's words mean (optional)
├── <service>/
│   ├── service.yaml      manifest: version, status, artifacts, produces, consumes
│   ├── contracts/        a file per live major: openapi.v<N>.yaml,
│   │                     asyncapi.v<N>.yaml, datacontract.v<N>.yaml
│   ├── features/         acceptance criteria, tagged @operation:<id>
│   └── slos/             service level objectives, one OpenSLO file each
├── <client>/
│   └── client.yaml       a UI, partner, report or job that uses the services
└── <external>/
    └── external.yaml     a system outside the suite that services depend on
mocks/
├── <service>.rest.examples.yaml     an example of each HTTP response
└── <service>.events.examples.yaml   an example of each event
```

`service.yaml` is the service's manifest, and the single source of truth
for an artifact's version, so there is no second place to forget to
update:

<!-- generated:model-service-example:start - task site:reference -->

```yaml title="specs/orders/service.yaml"
apiVersion: sysspec/v1
kind: Service
name: orders
title: Orders
version: 1.0.0
status: published
domain: commerce
owner: team-orders
implementationRepo: acme/orders-service
summary: >
  Records an order when a customer places it, and tells the rest of the
  system that it was placed.

artifacts:
  - kind: asyncapi
    path: contracts/asyncapi.v1.yaml
    version: 1.0.0
    gated: true
    summary: The event published when an order is created.

  - kind: openapi
    path: contracts/openapi.v1.yaml
    version: 1.0.0
    gated: true
    summary: Creating an order and looking one up, over HTTP.

  - kind: feature
    path: features/orders.feature
    version: 1.0.0
    gated: true
    summary: What creating and fetching an order does.

  - kind: data-contract
    path: contracts/datacontract.v1.yaml
    version: 1.0.0
    gated: true
    summary: Every order, a row each.

  - kind: doc
    path: docs/decisions.md
    gated: false
    summary: Why the service is shaped as it is.

produces:
  - orders.created.v1

consumes:
  - card-provider.charge_settled.v1

calls:
  - service: payments
    operation: create_payment_v1
  - external: card-provider
    operation: create_charge
```

<!-- generated:model-service-example:end - task site:reference -->

- **`artifacts`** lists every file that is part of the service's specs.
  Each has a `kind`, its `path` from the service's directory, a `version`
  and a one-line `summary`. For a contract the version is the one the
  contract itself states (`info.version`), and the lint holds the two
  equal. `gated` says whether a change to the file takes a version bump;
  left out, the kind decides (the table above).
- **`produces` and `consumes`** are channel addresses. Each produced
  channel has a `send` operation in the service's AsyncAPI contract; each
  consumed one is produced by another service or sent by an
  [external system](#external-systems).
- **`calls`** lists the operations the service calls over HTTP, of
  another service or of an external system
  ([a service that calls another](#a-service-that-calls-another)).
- **`implementationRepo`** is where the service is built, as
  `<owner>/<repo>`. The catalog links to it and `get_service` returns
  it, so a reader or an agent can go from the spec to the code. Left
  out, the suite does not say where the service is built.
- **`status` and `deprecation`** are the service's [lifecycle](#lifecycle).
- **`domain` and `owner`** name a [domain](#domains) and a [team](#teams).

A service level objective is an artifact like any other: `kind: slo`, an
OpenSLO file under `slos/`, gated. [The dialect](/conventions/#service-levels-openslo)
says what is asked of one.

## Mock examples

A contract says what a response looks like. An example is one such
response, written down: what a consumer builds against before the
service exists, and what the built-in mocks and Microcks serve.

- **Where.** `mocks/<service>.rest.examples.yaml` and
  `mocks/<service>.events.examples.yaml`, outside `specs/`. Each file
  names the contract it belongs to by that contract's `info.title` and
  `info.version`, so a service with two majors live has a file for each
  (`<service>.events.v2.examples.yaml` beside the first;
  [the format](/mocks-examples/)).
- **When one is needed.** Every event a contract sends needs an example:
  an event contract without one fails
  [`mocks:parity`](/gates/mocks-test/). An HTTP operation does not need
  one, but a consumer has nothing to build against until it has.
- **Whether they are gated.** They are not artifacts: the manifest does
  not list them and they carry no version of their own, so changing an
  example takes no bump. They are held another way. Every example is
  checked against its contract (the operation, the status, the body's
  schema), and the mocks must answer as the examples say. And because a
  file names its contract's version, a contract's bump moves its
  examples in the same change.
- **Who writes them.** The service's owner, with the contract. An
  example is a claim about what the service returns, so it is never
  made up to get a check green.

## Domains

A domain is a business problem area - ordering, payments - not a piece of
software. Services sit inside one, and a team owns it. A service's
`domain` names its domain; `specs/domains.yaml` declares them, and with it
the name is a reference `lint:manifest` holds: a service in a domain
nobody declared fails, and so does a domain that does not say what
problem it is or which team owns it.

```yaml
apiVersion: sysspec/v1
kind: Domains
domains:
  - name: payments               # what a service's domain names
    title: Payments
    summary: Taking the money for an order, and accounting for it.
    owner: team-payments         # a team in teams.yaml
```

A team owns a domain and, normally, the services in it. A service may
still name another team as its `owner`: the lint allows it, since a
domain can be worked on by more than one team, and the service's own
`owner` is who to talk to about that service. The file is optional: a
suite without one is not held to it, and `domain` is then a label.

A suite that wants one team per domain says so, and names the services
it lets through:

```yaml
kind: Domains
strict_ownership: true           # off unless set
domains:
  - name: commerce
    owner: team-commerce
    exceptions: [notifications]  # services in it another team may own
```

`lint manifest` then fails a service whose owner is not its domain's,
unless the domain lists it, and fails an exception that excuses nothing.

The catalog gives each domain a page (the problem, its owner, the
services inside and the channels that cross its edge), and the MCP tools
answer with it: `list_domains`, `get_domain`, and an `in_domain` on
`get_service`.

### Concepts

A contract says what an `order_id` looks like. It does not say what an
Order is, which service is its source of truth, or that the `order_id`
in two services is the same one. A domain may say so in
`specs/concepts/<domain>.yaml`: one file per domain, because a domain
has its own language and its own team to own the file.

```yaml
# specs/concepts/commerce.yaml
apiVersion: sysspec/v1
kind: Concepts
concepts:
  - name: order
    title: Order
    owner: orders                 # the service that is its source of truth
    definition: A customer's request for goods at a price.
    identified_by: order_id       # in this domain's contracts
    represented_by:               # pointers into contracts, never copies
      - { service: orders, path: contracts/openapi.v5.yaml, pointer: /components/schemas/Order }
      - { service: orders, path: contracts/datacontract.v1.yaml, table: order_placed_events }
    relationships:
      - { to: customer, as: placed by }
    terms:
      - name: paid
        definition: The payment for the order has settled.
```

A concept has an `owner`, a service in the domain, or is
`external: true` when nothing in the suite owns it. A relationship
reaches a concept in the same file by name, and another domain's as
`<domain>/<name>`. `lint manifest` holds every file that exists: a
pointer to a field a contract does not have fails.

A concept may state rules, what must always be true of it, each with a
stable id:

```yaml
    rules:
      - id: at-least-one-line
        statement: An order has at least one valid line.
```

The rule's full id is `<domain>.<concept>.<rule>`, and it is held by
the scenarios tagged with it, in any service's features or a client's
journeys:

```gherkin
@operation:place_order_v5 @rule:commerce.order.at-least-one-line
Scenario: An order with no lines is refused
```

A rule no scenario is tagged with fails the lint, and so does a tag
that names no rule: a statement that cannot be a scenario belongs in the
concept's `definition`. Adding the tag to a scenario is not a behaviour
change. The files are
optional, need a `domains.yaml`, and a domain without one is not held
to it.

A file per domain keeps each domain's language its own, so three rules
say what a field means wherever it is:

- In a domain's own contracts, a concept's `identified_by` names it:
  `order_id` in any commerce service is commerce's Order.
- In a consumer's copy of a message, a field means what the producer's
  domain says. Payments' copy of Orders' `order_placed_v2` carries
  commerce's `order_id` and `customer_id`, and the payments file says
  nothing about them.
- In its own contracts, a domain uses another domain's concept by
  saying how one of its own relates to it. Payment's `order_id` is
  commerce's Order because the payments file says
  `relationships: [{ to: commerce/order, as: settles }]`.

The MCP tools answer from the files. `list_concepts` lists them and
`get_concept("commerce/customer")` gives one in full: "what is a
Customer?" has an answer. `search_specs` returns a concept the query
names, ahead of its hits. `impact(concept="commerce/order")` lists every contract property
that means it, and `impact(rule="payments.payment.settles-once")` the
scenarios that hold a rule and who their operations reach.
`get_message_schema`, `get_operation` and `get_data_contract` say which
fields mean a concept, and `get_domain` lists the domain's concepts.

## Teams

A service's `owner` names a team. `specs/teams.yaml` declares the teams,
and with it the name is a reference `lint:manifest` holds: an owner that
is not a declared team fails, and so does a team that does not say how it
is reached.

```yaml
apiVersion: sysspec/v1
kind: Teams
teams:
  - name: team-commerce          # what a service's owner names
    title: Commerce
    summary: Owns the Order aggregate, from placement to payment.
    contacts:                    # at least one; any kind you use
      - kind: slack
        address: '#commerce-dev'
        url: https://acme.slack.com/archives/C0123   # optional: where it opens
      - kind: email
        address: team-commerce@example.com
    links:                       # optional
      - title: Members
        url: https://github.com/orgs/acme/teams/commerce
```

The catalog gives each team a page (what it owns, how to reach it, and
the teams on the far end of its channels), and the MCP tools answer with
it: `list_teams`, `get_team`, and a `talk_to` on `impact` and
`trace_channel` naming the team behind each consumer.

A team may say who is on it, by GitHub login, and which GitHub team that
is:

```yaml
  - name: team-commerce
    # ...
    github: acme/commerce        # github.com/orgs/acme/teams/commerce
    members:
      - octocat
      - hubot
```

`lint:manifest` holds the shape (logins, each once), and
[`check:teams`](/gates/check-teams/) asks GitHub and fails when the two
lists differ, in either direction. Membership then changes by pull
request, and the history of who was on a team is the history of this
file. Both keys are optional, and so is the file: a suite without one is
not held to it. Members are not shown in the catalog or returned by the
MCP tools.

The GitHub team is also who must approve a change to what the team
owns: `task codeowners` writes GitHub's `CODEOWNERS` from the owners the
manifests name, and `task check` holds it to them. See
[One spec repo, many teams](/repositories/#one-spec-repo-many-teams).

## Clients

A service serves; a client only uses. A UI, a mobile app, a partner's
integration, a report over a data contract and a scheduled job all use
the system's contracts and publish none of their own. Nothing depends on
a client, so it has no contracts and no compatibility to hold. What it
has is a list of what it depends on, in `specs/<name>/client.yaml`:

```yaml
apiVersion: sysspec/v1
kind: Client
name: storefront
title: Storefront
version: 1.0.0                   # optional: its release, storefront/v1.0.0
type: ui                         # ui, partner, report or job
domain: commerce
owner: team-commerce
summary: Where customers place and track orders.
calls:                           # HTTP operations it uses
  - service: orders
    operation: place_order_v5
consumes:                        # channels it reads
  - orders.placed.v2
reads:                           # data contracts it reads
  - service: payments
    path: contracts/datacontract.daily.v1.yaml
```

`lint:manifest` holds the list: every operation, channel and data
contract it names is one a service declares, so a contract cannot be
removed from under a client unnoticed. Its `owner` and `domain` are held
as a service's are. `external: true` marks a client nobody here can
change - a partner's system - and its `owner` is then the team that
manages the relationship.

The MCP tools answer with clients: `list_clients`, `get_client`, and on
`impact`, `get_operation`, `get_service` and `trace_channel` the clients
and services that use what you asked about.

### A client's version

A client may carry a `version`. It is the version of what the client
says it does and what it uses, and it is what gets released: when it
moves, [`sysspec release`](/cli/#release) tags the commit
`<client>/v<version>`, as it tags a service's. Every state of a client's
journeys then has a name, without waiting for a service to release.

Two things move it, and [`check:version`](/gates/check-version/) holds
both:

- a journey is added, changed or withdrawn;
- what the client `calls`, `consumes` or `reads` changes. The same list
  in another order is not a change.

`sysspec bump` writes it: the largest of its journeys' bumps, or
`--level` when only what it uses changed. Nobody builds against a
client, so no gate ever asks it for a major. A version only goes up, and
a client that has one keeps it.

The client's own repository pins that release, with one release of each
service the client uses, in [one lock](/contracts-lock/#several-pins):
`sysspec pin --client <name>`.

A `client.yaml` without a `version` is valid: the client is released by
nobody, and its journeys reach its repository with a service's release,
as [below](#journeys). `sysspec add client` writes `version: 1.0.0`.

### Journeys

A feature file belongs to one service, and a journey does not: placing
an order, paying and seeing it paid crosses three. A client states its
journeys as feature files under its own `features/`, listed in
`client.yaml`:

```yaml
journeys:
  - path: features/buy-and-follow-an-order.feature
    version: 1.0.0
    summary: A customer places an order and follows it until it is paid.
```

```gherkin
@operation:place_order_v5 @operation:get_order_v5
Scenario: A customer places an order and sees it was taken
```

A journey is gated like a service's feature file. `lint:manifest` holds
that every journey file is listed with a version, that every scenario is
tagged with the operations it takes, and that each of those is an
operation the client lists under `calls`, whichever service defines it.
[`check:version`](/gates/check-version/) fails a changed journey whose
version did not move, and `sysspec bump` writes it. Nobody builds
against a client, so a journey has no compatibility gate. Where the
client has [a version](#a-clients-version), a changed journey moves that
too.

A journey says what the client does with the operations; what each
operation promises stays in its service's feature files. The client's
catalog lists a client's journeys on its page; `get_client` gives them
by scenario (and one in full with `journey=`), and `impact` on an HTTP
operation names the journeys that take it. The client's
own repository pins its release (`sysspec pin --client <name>`), and
`sysspec fetch` brings `specs/<name>/` at that release with the
contracts of every service it uses. A client that has no version is
named beside one service (`sysspec pin <service> --client <name>`), and
its journeys then come from the commit of that service's release.

### Service or client

The line is whose behaviour the suite specifies.

- A **service** is a part of the system. The suite says what it must do:
  its feature files are its acceptance criteria, it has a version and
  releases, and an implementation is held to it by `sysspec verify`.
- A **client** is at the system's edge. The suite says what it uses and
  the journeys it takes, and nothing about how it is built.

Something that publishes a contract of its own is a service, however
little it does: a backend-for-frontend, or an API that only translates
the system for outside parties, has consumers and so has promises to
keep.

Something that publishes nothing can be a service too. `notifications`
in the demo reads three events and publishes none, and it is a service:
the suite says what it must do when each arrives, and its implementation
is verified against that. A report that reads the same events and is
nobody's to specify is a client.

**Consumer** is a role either can play, not a third kind: whatever uses
a service's contract is a consumer of it. A client always is one; a
service is one of each service it names under `consumes` or `calls`.

### A service that calls another

A service says the same thing about its own synchronous dependencies:
`calls` in `service.yaml`, beside `consumes`, lists the operations of
other services it uses, and `lint:manifest` holds each to the callee's
contract.

```yaml
consumes:
  - orders.placed.v2
calls:
  - service: orders
    operation: get_order_v5
```

## External systems

Some of what a system depends on is not its own: a payment provider's
webhooks, a partner's API, a legacy system, another organisation's
events. It is declared, not specified, in `specs/<name>/external.yaml`:

```yaml
apiVersion: sysspec/v1
kind: External
name: card-provider
title: Card provider
owner: team-payments              # the team here that manages the relationship
summary: Takes card payments for us and tells us how each one went.
contact: https://card-provider.example/support
channels:                         # what it sends that a service consumes
  - address: card-provider.charge_settled.v1
    summary: A card charge settled or failed, sent as a webhook.
operations:                       # what it offers that a service calls
  - id: create_charge
    summary: Charge a card.
```

A service then uses it as it uses another service: a channel under
`consumes`, an operation under `calls` with `external:` in place of
`service:`.

```yaml
consumes:
  - card-provider.charge_settled.v1
calls:
  - external: card-provider
    operation: create_charge
```

`lint:manifest` holds that what is used is what is declared: a consumed
channel is one a service produces or an external system sends, and a
called operation is one the external system lists. So a dependency on
something outside cannot be taken without being written down, and it
shows on the graph, in the catalog and in the MCP tools' answers
(`get_system`, `get_service`, `trace_channel`, `get_team`).

An external system has no version, no status and no gated artifacts:
none of it is yours to change, so there is nothing for the version and
compatibility gates to hold. It may keep copies of the third party's own
contracts beside the manifest, each with where it came from:

```yaml
contracts:
  - path: contracts/card-provider.openapi.yaml
    source: https://card-provider.example/openapi.yaml
```

A copy is read as it is and never linted to the house rules: it is
theirs. Where one is an OpenAPI document, every operation the manifest
declares must be an `operationId` in it, so the declaration cannot name
something the provider does not offer.

Only a service uses an external system. A client that needs one goes
through a service, as it does for everything else.

### What is not specified about a UI

sysspec holds a thing only if something enforces it. For a UI that is
what it calls and reads, and who owns it. Its layouts, components,
design tokens and copy are not here: no gate could check them against
anything, and design tools and component libraries already own them.

## A file per live major

A contract file holds one major of one contract, and its name says which:
`contracts/openapi.v5.yaml` declares a `5.x.x` version. Whatever two
majors of a contract would share a name in carries the version, so both
can be served, published and kept side by side:

| In | The name that carries the version |
| --- | --- |
| OpenAPI | every path starts `/v<N>`; every `operationId` ends `_v<N>` (`place_order_v5`) |
| AsyncAPI | an event's own version is its type's `.v<M>`; its message and the operations that carry it end `_v<M>` (`order_placed_v2`, `publish_order_placed_v2`) |
| ODCS | the contract's `id` ends `-v<N>` |

A second contract of one kind in a service takes a name:
`datacontract.daily.v1.yaml` beside `datacontract.events.v1.yaml`.

A compatible change is made in the file and bumps its minor. A breaking
change is not a bump in place: it is a new file, `openapi.v5.yaml`, beside
the old one, which stays as published until it is retired. Removing a
published file is a major of the service. `lint:manifest` holds the names;
`check:compat` and `check:version` hold the rest.

Every operation, HTTP or event, has at least one scenario tagged
`@operation:<its id>`, and every tag names an operation the service
declares. The tag is what ties a sentence to the contract.

## The system

One level up sits the suite itself. `specs/system.yaml` says which system
these services belong to, naming its `title` and the reverse-DNS `org`
every event type is prefixed with:

```yaml
apiVersion: sysspec/v1
kind: System
name: acme-commerce
title: Acme Commerce
org: com.acme
summary: >
  What this system is for, in a sentence or two.
```

An optional `mcp` is the http(s) address of a hosted
[MCP server](/mcp/) that answers for these specs; the catalog's "Ask
these specs" page then gives readers that address in place of a command
to run.

An optional `owner` names the team that owns the suite itself - this
file, `teams.yaml`, `domains.yaml` and the rulesets - and is who
`task codeowners` gives the rest of `specs/` to.

It is ungated, with no versioned change ceremony, but `lint:manifest` holds
it to being complete when present. The generated catalog reads it for its
title, its header badge, its overview annotation and its footer, which is
what makes one suite's catalog recognisably its own. `sysspec init` seeds it
from `--org` and `--system`; a suite without the file still renders,
generically.

The file used to carry a `domain` too: the line of business the whole
system sits in, written `Commerce`, beside the domains the system is
divided into, written `commerce`. One word meant two things, and
`get_domain("Commerce")` failed on a name `get_system` had just given.
It is no longer read. The system's domains are the ones
[`domains.yaml`](#domains) declares, the catalog's home page lists them,
and `sysspec init --domain` names the first. A suite that still has the
line is told by `lint:manifest`, which passes; delete it when convenient.

## The manifests' keys

Each manifest has a fixed set of keys, and `lint:manifest` refuses any
other, at any depth. A misspelt key would otherwise be a key nothing
reads, and what it was meant to say would not be said:

```text
specs/teams.yaml: unknown key 'contcats' in teams[0] - did you mean 'contacts'? (a key of your own starts with x-)
```

A key of your own starts with `x-`. sysspec reads nothing under it, so
it is where a cost centre, a tier or a link to another tool goes:

```yaml
name: orders
x-cost-centre: 4410
```

The keys are in a JSON Schema per manifest, shipped with the CLI
(`templates/schemas/` in the package) and readable at
`https://raw.githubusercontent.com/hungovercoders/sysspec/main/cli/templates/schemas/<manifest>.schema.json`,
where `<manifest>` is `service`, `client`, `external`, `system`, `teams`,
`domains` or `concepts`. An editor that reads YAML schemas (the YAML language
server, which VS Code's YAML extension uses) completes the keys and
flags a wrong one as you type, given the schema on the file's first line:

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/hungovercoders/sysspec/main/cli/templates/schemas/service.schema.json
apiVersion: sysspec/v1
kind: Service
```

The lint, not the schema, has the last word: it also holds what a
schema cannot, such as an owner being a declared team.

## Lifecycle

`status:` in `service.yaml` says where a service is in its life. Leave it
out and the service is `published`.

| Status | What it means |
| --- | --- |
| `draft` | Not yet anyone's dependency. It gets no release tags and cannot be pinned, and `check:version`, `check:compat` and `bump` leave it alone, so it can be iterated on freely. Every lint still applies. |
| `published` | The default. Every gate applies. |
| `deprecated` | On its way out. Every gate still applies, and `deprecation:`, a sentence or two of text, says what consumers should do; the lint requires it. The catalog, `list_services`, `impact` and `sysspec pin` / `fetch` all show it. |

Leaving draft is a deliberate change: remove `status: draft` and that
merge is the first release. A published service cannot return to draft,
because its releases are already pinned.

## Versioned change

When you change a gated artifact deliberately:

1. Run `task bump` (`sysspec bump`): it writes the version each changed
   artifact owes - a minor (`task bump -- --level patch` for a
   clarification) - to
   `specs/<service>/service.yaml`, to the contract's own `info.version`
   and to the mock example files that name it, and moves the service's
   top-level `version:` to match. A breaking change it refuses, and
   writes nothing: a file holds one major, so that change is a new file
   beside the old (`openapi.v6.yaml`), which it names. `check:version`
   and `check:compat` still have the last word.
2. If you added a schema element, name it in a scenario in that service's
   `features/`, or `check:intent` fails; there is deliberately no escape
   hatch.

Every event is a CloudEvents 1.0 structured envelope with a
`<org>.<service>.<event>.v<major>` type (`org` is reverse-DNS, so `com.acme.orders.placed.v2`); the gates enforce that breaking
changes take majors (`check:compat`) and that every added schema element is
named in the service's features (`check:intent`).

On merge to main, each changed service is published as a lightweight git tag
`<service>/v<version>`. Implementation and consumer repos pin those tags via
a `contracts.lock` and pull updates through Renovate. The specs never push
work at them.

See [Gates and CI](/gates-and-ci/) for how each rule is enforced, and
[Conventions](/conventions/) for the house rules the linters apply.

## Moving a suite to a file per live major

Suites written before sysspec 0.13 kept contracts as
`asyncapi/<name>.asyncapi.yaml`, `openapi/<name>.openapi.yaml` and
`data-contracts/<name>.odcs.yaml`, with camelCase operation ids and
PascalCase message names. `lint:manifest` now says, for each file, what it
should be called. To move one service:

1. `git mv` each contract to `contracts/<kind>.v<N>.yaml`, N the major it
   declares, and update its `path:` in `service.yaml`. The gates follow a
   moved file to what was published of it, so its history is kept.
2. Put the OpenAPI paths under `/v<N>` and end each `operationId` `_v<N>`;
   rename each AsyncAPI message and operation to `lower_snake_case` ending
   `_v<M>`, the major of the event's type; end each ODCS `id` `-v<N>`.
   `check:compat` calls the path and name changes breaking, so each of
   those contracts becomes its next major, and so does the service.
3. Tag every scenario with the operations it exercises, and use the new
   names where a sentence quotes a message.
4. Move the mock example files' operation names and versions with them.

Anyone pinned to an older `<service>/v*` tag keeps what they pinned: tags
are commits, and the old layout is still there. Their next pin is a major,
and the new paths and names are what that major changed.

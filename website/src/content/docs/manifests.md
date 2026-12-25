---
title: Manifest reference
description: Every key each manifest may carry, what it holds and what it means, with a complete example of each. Generated from the schemas the lint reads.
---

A suite has seven manifests: the YAML files that say what the system is,
who owns it and what each service declares. [The model](/model/) says
what each is for. This page is the reference: every key, key by key.

It is generated, so it cannot drift from the tools:

- **The keys and what each means** are the manifests' JSON Schemas, the
  same files [`lint:manifest`](/gates/lint-manifest/) reads to refuse a
  key a manifest does not have. They ship with the CLI
  (`templates/schemas/`) and [an editor can read them](/model/#the-manifests-keys).
- **The examples** are the manifests of a small suite kept with the CLI's
  tests. The lint accepts it, and it uses every key below.

"Required" is what the schema asks of the file alone. The lint asks for
more once the suite has the file a key refers to: an `owner` when there
is a `teams.yaml`, a `domain` when there is a `domains.yaml`. A key of
your own starts with `x-`, in any manifest and at any depth; sysspec
reads nothing under it.

## service.yaml

<!-- generated:manifest-service:start - task site:reference -->

`specs/<service>/service.yaml`: one service, what it declares and the artifacts that are its spec of record.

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

```yaml title="specs/legacy-orders/service.yaml"
apiVersion: sysspec/v1
kind: Service
name: legacy-orders
title: Legacy Orders
version: 3.2.0
status: deprecated
deprecation: Use orders. This service takes no new callers and is switched off once the last one has moved.
domain: commerce
owner: team-orders
summary: The order service before orders, kept for the callers that have not moved.
```

| Key | Holds | Required | What it is |
| --- | --- | --- | --- |
| `apiVersion` | `sysspec/v1` |  | The manifest format. Always sysspec/v1. |
| `kind` | `Service` |  | What this file is. Always Service. |
| `name` | text | yes | The service's name. It is the name of its directory. |
| `title` | text |  | The name people read, shown in the catalog. Without it the name is used. |
| `version` | text | yes | The service's version, x.y.z. A change to a gated artifact moves it. |
| `status` | `draft`, `published`, `deprecated` |  | Where the service is in its life. Absent means published. A draft changes without version bumps and cannot be pinned. |
| `deprecation` | text |  | What consumers of a deprecated service should do. Required with status: deprecated, refused without it. |
| `domain` | text |  | The business domain the service belongs to. With a domains.yaml it is required and must be a domain declared there. |
| `owner` | text |  | The team that owns the service. With a teams.yaml it is required and must be a team declared there. |
| `summary` | text | yes | What the service does, in a sentence or two. |
| `implementationRepo` | text |  | Where the service is built, as &lt;owner>/&lt;repo>. The catalog links to it. |
| `artifacts` | list |  | The files that make up the service's specs. Every file under contracts/, features/ and slos/ is listed here. |
| `artifacts[].kind` | text |  | What the file is. The gated kinds are asyncapi, openapi, data-contract, feature and slo; doc is context and is not gated. |
| `artifacts[].path` | text | yes | The file, relative to the service's directory. |
| `artifacts[].version` | text |  | The artifact's version. For a contract it is the version the contract itself states. |
| `artifacts[].gated` | true or false |  | Whether a change to the file takes a version bump. Absent, the kind decides: every kind but doc is gated. |
| `artifacts[].summary` | text |  | What the file holds, in a line. |
| `produces` | list |  | The channel addresses the service publishes on. Each has a send operation in its AsyncAPI contract. |
| `consumes` | list |  | The channel addresses the service listens on. Each is produced by a service in the suite, or sent by an external system it declares. |
| `calls` | list |  | The operations this service calls over HTTP: of other services, and of external systems the suite declares. |
| `calls[].service` | text |  | The service called: the name in its service.yaml. |
| `calls[].external` | text |  | The external system called, in place of service: the name in its external.yaml. |
| `calls[].operation` | text | yes | The operation called: an operationId in that service's OpenAPI contract, or an operation the external system's external.yaml declares. |

<!-- generated:manifest-service:end - task site:reference -->

## client.yaml

<!-- generated:manifest-client:start - task site:reference -->

`specs/<client>/client.yaml`: something that uses the system's contracts and publishes none of its own - a user interface, a partner, a report or a job.

```yaml title="specs/storefront/client.yaml"
apiVersion: sysspec/v1
kind: Client
name: storefront
title: Storefront
version: 1.0.0
type: ui
external: false
domain: commerce
owner: team-orders
summary: The shop customers buy from.

calls:
  - service: orders
    operation: create_order_v1
  - service: orders
    operation: get_order_v1

consumes:
  - orders.created.v1

reads:
  - service: orders
    path: contracts/datacontract.v1.yaml

journeys:
  - path: features/checkout.feature
    version: 1.0.0
    summary: A customer places an order and sees it.
```

| Key | Holds | Required | What it is |
| --- | --- | --- | --- |
| `apiVersion` | `sysspec/v1` | yes | The manifest format. Always sysspec/v1. |
| `kind` | `Client` | yes | What this file is. Always Client. |
| `name` | text | yes | The client's name, lower-kebab-case. It is the name of its directory. |
| `title` | text | yes | The name people read. |
| `version` | text |  | The client's version, x.y.z. Optional. With one, the client is released as &lt;name>/v&lt;version> for its own repository to pin, and a changed journey or a change to calls, consumes or reads moves it. |
| `summary` | text | yes | What the client is and who uses it. |
| `type` | `ui`, `partner`, `report`, `job` | yes | What kind of client it is. |
| `external` | true or false |  | Whether the client is run by someone outside the organisation. |
| `owner` | text | yes | The team that owns the client. With a teams.yaml it must be a team declared there. |
| `domain` | text |  | The business domain the client belongs to. With a domains.yaml it is required and must be a domain declared there. |
| `calls` | list |  | The operations the client calls. |
| `calls[].service` | text | yes | The service called: the name in its service.yaml. |
| `calls[].operation` | text | yes | The operation called: an operationId in that service's OpenAPI contract. |
| `consumes` | list |  | The channel addresses the client listens on. Each is produced by a service in the suite. |
| `reads` | list |  | The data contracts the client reads. |
| `reads[].service` | text | yes | The service whose data it is. |
| `reads[].path` | text | yes | The data contract, as that service's manifest lists it. |
| `journeys` | list |  | The client's feature files: what its users do, across the services it calls. Gated like a service's features. |
| `journeys[].path` | text | yes | The feature file, features/&lt;name>.feature. |
| `journeys[].version` | text | yes | The journey's version, x.y.z. A changed journey moves it. |
| `journeys[].summary` | text | yes | What the journey is, in a line. |

<!-- generated:manifest-client:end - task site:reference -->

## external.yaml

<!-- generated:manifest-external:start - task site:reference -->

`specs/<name>/external.yaml`: a system the suite depends on and does not specify - a provider's webhooks, a partner's API, a legacy system. It is declared, not specified: no version, no gated artifacts.

```yaml title="specs/card-provider/external.yaml"
apiVersion: sysspec/v1
kind: External
name: card-provider
title: Card provider
owner: team-payments
summary: Takes card payments for us and tells us how each one went.
contact: https://card-provider.example/support
channels:
  - address: card-provider.charge_settled.v1
    summary: A card charge settled or failed, sent as a webhook.
operations:
  - id: create_charge
    summary: Charge a card.
contracts:
  - path: contracts/card-provider.openapi.yaml
    source: https://card-provider.example/openapi.yaml, fetched 2026-01-05
```

| Key | Holds | Required | What it is |
| --- | --- | --- | --- |
| `apiVersion` | `sysspec/v1` | yes | The manifest format. Always sysspec/v1. |
| `kind` | `External` | yes | What this file is. Always External. |
| `name` | text | yes | The external system's name, lower-kebab-case. It is the name of its directory. |
| `title` | text | yes | The name people read. |
| `summary` | text | yes | What it is, and what the system uses it for. |
| `owner` | text | yes | The team here that manages the relationship. With a teams.yaml it must be a team declared there. |
| `contact` | text |  | Where the other party is reached or documented: a support address, a developer portal. |
| `channels` | list |  | The channels it sends that the system takes: webhooks, events. A service lists one under consumes. |
| `channels[].address` | text | yes | The channel's address, as the services that consume it name it. |
| `channels[].summary` | text | yes | What it carries, and when it is sent. |
| `operations` | list |  | The operations it offers that the system calls. A service lists one under calls, with external: in place of service:. |
| `operations[].id` | text | yes | The operation's name. Where the suite keeps a copy of the third party's OpenAPI, an operationId in it. |
| `operations[].summary` | text | yes | What it does. |
| `contracts` | list |  | Copies of the third party's own contracts, kept beside this file. They are read, never linted to the house rules, and are not the suite's to change. |
| `contracts[].path` | text | yes | The copy, relative to this file's directory. |
| `contracts[].source` | text | yes | Where the copy came from: the URL it was fetched from, and when if that matters. |

<!-- generated:manifest-external:end - task site:reference -->

## system.yaml

<!-- generated:manifest-system:start - task site:reference -->

`specs/system.yaml`: the system this suite describes, which names its catalog.

```yaml title="specs/system.yaml"
apiVersion: sysspec/v1
kind: System
name: acme-commerce
title: Acme Commerce
org: com.acme
mcp: https://specs.acme.example/mcp
owner: team-orders
summary: >
  Takes an order from a customer and the payment for it, and tells the
  rest of the business when either has happened.
```

| Key | Holds | Required | What it is |
| --- | --- | --- | --- |
| `apiVersion` | `sysspec/v1` | yes | The manifest format. Always sysspec/v1. |
| `kind` | `System` | yes | What this file is. Always System. |
| `name` | text | yes | The system's name, lower-kebab-case. |
| `title` | text | yes | The name people read, shown in the catalog's header. |
| `domain` | text |  | No longer read. It named the line of business the system sits in; the system's domains are the ones domains.yaml declares. Remove it: lint manifest says so and does not fail. |
| `org` | text or number |  | The organisation's namespace for event types, reverse-DNS and without spaces: com.acme. |
| `mcp` | text |  | The http(s) address of the MCP endpoint that answers for these specs. |
| `owner` | text |  | The team that owns the suite itself - system.yaml, teams.yaml, domains.yaml and the rulesets: a name in teams.yaml. Optional; sysspec codeowners gives it the specs root. |
| `summary` | text |  | What the system is, in a sentence or two. |

<!-- generated:manifest-system:end - task site:reference -->

## teams.yaml

<!-- generated:manifest-teams:start - task site:reference -->

`specs/teams.yaml`: the teams that own the suite's services, domains and clients, and how each is reached.

```yaml title="specs/teams.yaml"
apiVersion: sysspec/v1
kind: Teams
teams:
  - name: team-orders
    title: Orders
    summary: Owns the order from the moment it is placed until it is paid for.
    contacts:
      - kind: slack
        address: "#team-orders"
        url: https://acme.example/slack/team-orders
      - kind: email
        address: orders@acme.example
    github: acme/orders
    members: [ada-acme, grace-acme]
    links:
      - title: Runbook
        url: https://acme.example/runbooks/orders

  - name: team-payments
    title: Payments
    summary: Owns taking a payment and the relationship with the card provider.
    contacts:
      - kind: email
        address: payments@acme.example
```

| Key | Holds | Required | What it is |
| --- | --- | --- | --- |
| `apiVersion` | `sysspec/v1` | yes | The manifest format. Always sysspec/v1. |
| `kind` | `Teams` | yes | What this file is. Always Teams. |
| `teams` | list | yes | The teams. |
| `teams[].name` | text | yes | The team's name, lower-kebab-case. It is what an owner: names. |
| `teams[].title` | text | yes | The name people read. |
| `teams[].summary` | text |  | What the team is responsible for. |
| `teams[].contacts` | list | yes | How the team is reached. At least one. |
| `teams[].contacts[].kind` | text | yes | The kind of contact, one lower-case word: email, slack. |
| `teams[].contacts[].address` | text | yes | The address: an email address, a channel name. |
| `teams[].contacts[].url` | text |  | A link that opens it. |
| `teams[].github` | text |  | The GitHub team, as &lt;org>/&lt;team-slug>. check teams holds members to it. |
| `teams[].members` | list |  | The team's members, as GitHub logins. |
| `teams[].links` | list |  | Places worth knowing about: a runbook, a board. |
| `teams[].links[].title` | text | yes | What it is. |
| `teams[].links[].url` | text | yes | Where it is. |

<!-- generated:manifest-teams:end - task site:reference -->

## domains.yaml

<!-- generated:manifest-domains:start - task site:reference -->

`specs/domains.yaml`: the business domains the suite's services belong to, and the team that owns each.

```yaml title="specs/domains.yaml"
apiVersion: sysspec/v1
kind: Domains
strict_ownership: true
domains:
  - name: commerce
    title: Commerce
    summary: Selling to a customer - the order, and the payment for it.
    owner: team-orders
    exceptions: [payments]
```

| Key | Holds | Required | What it is |
| --- | --- | --- | --- |
| `apiVersion` | `sysspec/v1` | yes | The manifest format. Always sysspec/v1. |
| `kind` | `Domains` | yes | What this file is. Always Domains. |
| `strict_ownership` | true or false |  | When true, every service in a domain is owned by the domain's team, unless the domain lists it under exceptions. |
| `domains` | list | yes | The domains. |
| `domains[].name` | text | yes | The domain's name, lower-kebab-case. It is what a domain: names. |
| `domains[].title` | text | yes | The name people read. |
| `domains[].summary` | text | yes | The business problem the domain is. |
| `domains[].owner` | text | yes | The team that owns the domain. |
| `domains[].exceptions` | list |  | Services in the domain that another team owns, under strict_ownership. |

<!-- generated:manifest-domains:end - task site:reference -->

## concepts/<domain>.yaml

<!-- generated:manifest-concepts:start - task site:reference -->

`specs/concepts/<domain>.yaml`: the business concepts of one domain - what each means, which service is its source of truth, and where the contracts carry it.

```yaml title="specs/concepts/commerce.yaml"
apiVersion: sysspec/v1
kind: Concepts
concepts:
  - name: order
    title: Order
    owner: orders
    definition: A customer's request to buy, once it has been placed.
    identified_by: order_id
    represented_by:
      - { service: orders, path: contracts/openapi.v1.yaml, pointer: /components/schemas/Order }
      - { service: orders, path: contracts/datacontract.v1.yaml, table: orders }
    relationships:
      - { to: customer, as: placed by }
    rules:
      - id: has-a-name
        statement: An order is recorded under a name that is not empty.
    terms:
      - name: placed
        definition: The order has been recorded and its event published.
        represented_by: { service: orders, path: contracts/datacontract.v1.yaml, table: orders.created_at }
      - name: name
        definition: What the order is recorded under.
        represented_by:
          - { service: orders, path: contracts/openapi.v1.yaml, pointer: /components/schemas/Order/properties/name }
          - { service: orders, path: contracts/datacontract.v1.yaml, table: orders.name }

  - name: customer
    title: Customer
    external: true
    definition: Whoever placed the order. Nothing in this suite is the source of truth for one.
```

| Key | Holds | Required | What it is |
| --- | --- | --- | --- |
| `apiVersion` | `sysspec/v1` | yes | The manifest format. Always sysspec/v1. |
| `kind` | `Concepts` | yes | What this file is. Always Concepts. |
| `concepts` | list | yes | The domain's concepts. |
| `concepts[].name` | text | yes | The concept's name, lower-kebab-case. |
| `concepts[].title` | text | yes | The name people read. |
| `concepts[].definition` | text | yes | What it is. |
| `concepts[].owner` | text |  | The service in this domain that is the concept's source of truth. A concept has an owner or is external, not both. |
| `concepts[].external` | true or false |  | True for a concept another domain or system owns, which this domain only refers to. |
| `concepts[].identified_by` | text |  | The property that identifies one of them, as the contracts name it. |
| `concepts[].represented_by` | list |  | Where the contracts represent the concept. |
| `concepts[].represented_by[].service` | text | yes | The service whose artifact it is. |
| `concepts[].represented_by[].path` | text | yes | The artifact, as that service's manifest lists it. |
| `concepts[].represented_by[].pointer` | text |  | A JSON pointer into a YAML contract. One of pointer and table. |
| `concepts[].represented_by[].table` | text |  | A table, or &lt;table>.&lt;column>, of a data contract. One of pointer and table. |
| `concepts[].relationships` | list |  | How the concept relates to others. |
| `concepts[].relationships[].to` | text | yes | The other concept: its name, or &lt;domain>/&lt;name> in another domain. |
| `concepts[].relationships[].as` | text | yes | What this concept is to it. |
| `concepts[].rules` | list |  | What must always be true of the concept. Each has a scenario tagged @rule:&lt;domain>.&lt;concept>.&lt;id>. |
| `concepts[].rules[].id` | text | yes | The rule's id, lower-kebab-case. |
| `concepts[].rules[].statement` | text | yes | What must always be true. |
| `concepts[].terms` | list |  | Words the domain uses about the concept. |
| `concepts[].terms[].name` | text | yes | The term. |
| `concepts[].terms[].definition` | text | yes | What it means. |
| `concepts[].terms[].represented_by` | one, or a list |  | Where the contracts carry the term: one place, or a list of them. |
| `concepts[].terms[].represented_by.service` | text | yes | The service whose artifact it is. |
| `concepts[].terms[].represented_by.path` | text | yes | The artifact, as that service's manifest lists it. |
| `concepts[].terms[].represented_by.pointer` | text |  | A JSON pointer into a YAML contract. One of pointer and table. |
| `concepts[].terms[].represented_by.table` | text |  | A table, or &lt;table>.&lt;column>, of a data contract. One of pointer and table. |

<!-- generated:manifest-concepts:end - task site:reference -->

## What is not a manifest

- **Contracts, feature files and SLO files** are in their own formats
  (OpenAPI, AsyncAPI, ODCS, Gherkin, OpenSLO). [The dialect](/conventions/)
  says what sysspec asks of each.
- **Mock examples**, under `mocks/`, are Microcks `APIExamples` files:
  [what they are and when one is needed](/model/#mock-examples), and
  [their format](/mocks-examples/).
- **`specs/baseline.yaml`** is written by `sysspec import` and only
  shrinks: [Adopting an existing API](/adopting/).

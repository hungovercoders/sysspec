---
title: lint:manifest
description: Each service.yaml agrees with its contracts, with the other services, and with the dialect.
---

**Where it runs:** the spec repo, in `task lint`, `task check:fast` and `task ci`.

## What it checks

`service.yaml` is the index of a service, and this holds it to what it
indexes:

- every artifact it declares exists, and every contract file is declared
- every key in every manifest (`service.yaml`, `client.yaml`,
  `external.yaml`, `system.yaml`, `teams.yaml`, `domains.yaml`, a concepts file) is one
  the manifest has: a misspelt key is otherwise a key nothing reads. A
  key of your own starts with `x-`
  ([the manifests' keys](/model/#the-manifests-keys))
- what it says it produces and consumes is what the contracts and the
  other services say
- [the dialect](/conventions/): a contract is `contracts/<kind>.v<N>.yaml`
  of major N, OpenAPI paths start `/v<N>`, `operationId`s end `_v<N>`,
  messages and their operations end `_v<M>`, an ODCS `id` ends `-v<N>`
- every operation has a scenario tagged `@operation:<id>`, and every such
  tag names a real operation
- every [client](/model/#clients) (`client.yaml`) says what it is and who
  owns it, and every operation it calls, channel it consumes and data
  contract it reads is one a service declares; every
  [journey](/model/#journeys) under its `features/` is listed with a
  version, and every scenario in one is tagged with operations the
  client calls
- every operation a service says it `calls` on another service is one
  that service's OpenAPI contract defines
- every [external system](/model/#external-systems) (`external.yaml`)
  says what it is and which team manages the relationship, and lists
  what the system uses of it; every channel a service consumes is one a
  service produces or an external system sends, and every operation a
  service calls on an external system is one it lists
- when the suite has a [`domains.yaml`](/model/#domains), every service's
  `domain` is a domain declared there, and every domain says what
  business problem it is and which team owns it; where that file sets
  `strict_ownership: true`, every service is owned by its domain's
  owner or listed under the domain's `exceptions`
- where a domain has a [concepts file](/model/#concepts), it is named
  after a declared domain; every concept says what it is and names a
  service in the domain as its owner, or is external; its identifier
  names one concept and is a property of a contract in the domain;
  every `represented_by` resolves to a place in an artifact a service
  declares; every relationship reaches a declared concept; every rule
  has a scenario tagged `@rule:<domain>.<concept>.<rule>`, and every
  such tag names a declared rule
- when the suite has a [`teams.yaml`](/model/#teams), every service's
  `owner` is a team declared there, and every team says how it is reached
  (and, where it lists `members`, lists GitHub logins, each once;
  [`check:teams`](/gates/check-teams/) holds them to GitHub)
- the message a `receive` operation carries is a copy of its producer's,
  and has not drifted from it: every message the producer may send is one
  the copy accepts, and every field the copy reads is one the producer
  declares

A contract that was [brought in as it stood](/adopting/) is not failed
for what `specs/baseline.yaml` records of it: that its major's paths and
operation ids are as published, and which of its operations had no
scenario or no `operationId`. An entry that is no longer owed is a
finding, and `task baseline -- prune` takes it out.

## What red looks like

A scenario lost its tag:

```text
  specs/greeter/service.yaml: greeter: operation publish_greeter_greeted_v1 has no scenario tagged @operation:publish_greeter_greeted_v1  [lint-manifest]

What this gate checks and how to fix it: https://sysspec.dev/gates/lint-manifest/

sysspec lint manifest: REFUSED - 1 finding
```

Every finding is a line like that one: the file it is in (and the line,
where the first name the message quotes is on one line of it), the
message, and the rule in brackets. The rest of this page shows the message alone.

An operation was named without its version:

```text
greeter: contracts/asyncapi.v1.yaml: operation publish_greeter_greeted carries v1 messages, so its name ends _v1 (publish_greeter_greeted_v1)
```

A service is owned by a team nobody declared:

```text
payments: owner 'team-payments' is not a team declared in teams.yaml (team-commerce, team-money)
```

A client calls an operation that is not in the contract:

```text
storefront: calls orders operation 'place_order_v4', which its OpenAPI contracts do not define (get_order_v5, place_order_v5)
```

A service consumes an event from outside the suite that nothing declares:

```text
payments: consumes 'card-provider.charge_settled.v1' but no service produces it - if it comes from outside the suite, declare the system that sends it in specs/<name>/external.yaml
```

A client's journey takes an operation the client does not say it calls:

```text
storefront: features/buy-and-follow-an-order.feature is tagged @operation:ship_order_v1, which storefront does not list under calls (get_order_v5, place_order_v5)
```

A service sits in a domain nobody declared:

```text
payments: domain 'Commerce' is not a domain declared in domains.yaml (commerce, payments) - a service names its domain by name, not title
```

Under `strict_ownership`, a service is owned by a team other than its domain's:

```text
notifications: owner 'team-engagement' is not the owner of its domain 'commerce' ('team-commerce') - domains.yaml sets strict_ownership; change the owner, or list 'notifications' under the domain's exceptions
```

A concept points at a field the contract does not have:

```text
concepts/commerce.yaml: concept 'order' represented_by 'orders/contracts/openapi.v5.yaml' pointer '/components/schemas/Ordr' does not resolve
```

A rule that no scenario holds:

```text
concepts/payments.yaml: rule 'payments.payment.settles-once' has no scenario tagged @rule:payments.payment.settles-once - a rule is held by a scenario, and what cannot be one belongs in the definition
```

A consumer's copy of a message no longer describes what arrives:

```text
orders: asyncapi.v4.yaml receive_payment_settled_v2 reads payment_settled_v2 on 'payments.settled.v2', and its copy has drifted from payments's (asyncapi.v3.yaml): data.amount_pence is sent as integer, and the copy expects string
```

A key the manifest does not have:

```text
specs/teams.yaml: unknown key 'contcats' in teams[0] - did you mean 'contacts'? (a key of your own starts with x-)
```

## How to fix it

Each line names the service, the file and what it expected, usually with
the corrected name in brackets. Change the manifest or the contract so the
two agree. An operation with no scenario is a promise nobody has
described: write the scenario, tagged with the operation's name, or take
the operation out.

A drifted copy is fixed in the consumer: its copy says what it reads, and
the producer's contract says what is sent. A copy may read less than is
sent. Leave fields out and leave the object open (no
`additionalProperties: false`), and a field the producer adds later does
not touch it. Opening a copy is a compatible change ([`check:compat`](/gates/check-compat/)
reads a received message as an input). A closed copy has to list every field the producer sends,
so it fails each time the producer adds one. The check compares type,
format, const, enum, required, properties, additionalProperties and
items; numeric and length bounds are not compared.

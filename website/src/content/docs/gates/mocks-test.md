---
title: mocks:test, mocks:parity and contract:test
description: The mocks answer as the examples say, the examples are as the contract says, and both mock engines agree.
---

**Where it runs:** the spec repo. `task mocks:parity` needs nothing but
Node and runs anywhere; `task mocks:test` and `task contract:test` run
against the Microcks stack, so they need Docker and are in `task ci`
(the `ci:mocks` group), not in `task check`.

## What they check

A consumer builds against the examples under `mocks/`. Three checks hold
those examples and what serves them:

- **`mocks:test`** asks the Microcks stack for every example and expects
  the answer the example states: the status, and a JSON body that
  matches. Every event example is received and validated against its
  message's schema in the AsyncAPI contract.
- **`mocks:parity`** (`sysspec mocks test --serve`) runs that same suite
  against the mocks sysspec serves itself. Both engines answer the same
  assertions, or one of them is wrong.
- **`contract:test`** has Microcks call each service and validate every
  exchange against the contract: the mocks by default, a real
  implementation with `REST_ENDPOINT=` and `ASYNC_ENDPOINT=`. A test
  that validated nothing is a failure.

An event contract with no example is a finding: nobody can build
against it.

Every line names the service it is about, so a suite's run can be read
when a hundred services' lines are in it.

## What red looks like

Two event contracts have no example:

```text
rest mock ok: badges: GET /v1/badges/{badge_id} [awarded] -> 200
rest mock ok: badges: GET /v1/badges/{badge_id} [not_found] -> 404
  specs/badges/contracts/asyncapi.v1.yaml: badges: no event mock on ws://127.0.0.1:34347/api/ws/Badges/1.0.0/publish_badge_awarded_v1 (Unexpected server response: 404) - an event has an example under 'SEND <operation>' in mocks/<service>.events.examples.yaml  [event-without-example]
  specs/greeter/contracts/asyncapi.v2.yaml: greeter: no event mock on ws://127.0.0.1:34347/api/ws/Greeter/2.0.0/publish_greeter_greeted_v2 (Unexpected server response: 404) - an event has an example under 'SEND <operation>' in mocks/<service>.events.examples.yaml  [event-without-example]

What this gate checks and how to fix it: https://sysspec.dev/gates/mocks-test/

sysspec mocks parity: REFUSED - 2 findings
```

An example that is not what its contract says:

```text
  mocks/greeter.events.v2.examples.yaml: greeter: event payload does not validate: data/data must have required property 'display_name'  [example-not-as-the-contract]
```

The rule says which it is:

| Rule | What it means | The file named |
| --- | --- | --- |
| `event-without-example` | an event the contract sends has no example | the contract |
| `example-not-as-the-contract` | an event example does not validate against its message schema | the examples file |
| `mock-not-as-the-example` | a mock answered with another status or body than the example states | the examples file |
| `does-not-conform` (`contract:test`) | an exchange did not validate against the contract; the detail is in Microcks, under Tests | the contract |

## How to fix it

- **`event-without-example`**: write the example, in
  `mocks/<service>.events.examples.yaml`, under `SEND <operation>`.
  `metadata.name` and `metadata.version` are the contract's `info.title`
  and `info.version`; that pair is how an example finds its contract.
  [Lesson 9 of the course](/course/write-a-contract/) writes one.
- **`example-not-as-the-contract`**: change the example. The contract is
  the authority, and an example is held to it.
- **`mock-not-as-the-example`** from `mocks:parity` and not from
  `mocks:test`, or the other way round, is the two engines disagreeing:
  [report it](https://github.com/hungovercoders/sysspec/issues), with
  the example.
- **`does-not-conform`** against the mocks is an example the contract
  does not allow; against a real implementation it is the
  implementation, and [`sysspec verify`](/implement-and-consume/) is the
  check that belongs in its repository.

`SERVICE=<name>` runs any of the three for one service.

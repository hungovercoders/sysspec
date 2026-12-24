---
title: mocks:test, mocks:parity and contract:test
description: The examples are as the contract says and the mocks answer as the examples say, with no Docker; the Microcks stack is a second engine a suite can ask as well.
---

**Where it runs:** the spec repo. `task mocks:parity` needs nothing but
Node and is the mock check `task ci` runs (the `ci:mocks` group).
`task mocks:test` and `task contract:test` run against the Microcks
stack, so they need Docker; they are in `task ci:microcks`, which is not
part of `task ci` and runs only where a suite asks for it.

## What they check

A consumer builds against the examples under `mocks/`. Three checks hold
those examples and what serves them:

- **`mocks:parity`** (`sysspec mocks test --serve`) first holds every
  HTTP example to the OpenAPI contract, reading the files: the operation
  is one the contract declares, the status is one it documents for that
  operation, the response body validates against that response's
  schema, and where the example says the service accepted the request,
  the request body validates against the request's. Then it serves the
  mocks itself, asks for every example and expects the answer the
  example states: the status, and a JSON body that matches. Every event
  example is received and validated against its message's schema in the
  AsyncAPI contract.
- **`mocks:test`** runs that same suite against the Microcks stack. Both
  engines answer the same assertions, or one of them is wrong.
- **`contract:test`** has Microcks call each service and validate every
  exchange against the contract: the mocks by default, a real
  implementation with `REST_ENDPOINT=` and `ASYNC_ENDPOINT=`. A test
  that validated nothing is a failure.

An event contract with no example is a finding: nobody can build
against it. The one exception is an event of a contract that was
[brought in as it stood](/adopting/), recorded in `specs/baseline.yaml`
as having none on that day; once it has one, the entry is a finding
until `task baseline -- prune` takes it out.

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

An example that is not what its contract says, an event's and then
three of an HTTP contract's:

```text
  mocks/greeter.events.v2.examples.yaml: greeter: event payload does not validate: data/data must have required property 'display_name'  [example-not-as-the-contract]
  mocks/greeter.rest.examples.yaml: greeter: POST /v1/greetings [greeted]: the response body does not validate against the contract's 201 response: body must have required property 'greeted_at', body/name must be string  [example-not-as-the-contract]
  mocks/greeter.rest.examples.yaml: greeter: POST /v1/greetings [greeted]: the request body does not validate against the contract's request: body must have required property 'name', body must NOT have additional properties  [example-not-as-the-contract]
  mocks/greeter.rest.examples.yaml: greeter: GET /v1/greetings/{greeting_id} [not_found]: the contract documents no 410 response for this operation (it documents 200, 400, 404)  [example-not-as-the-contract]
```

A mock serves a wrong example as faithfully as a right one, so the
examples are held to the contract before anything is asked of a mock.
Formats (`uuid`, `date-time`) are not enforced, and a response the
contract gives no schema is not judged.

The rule says which it is:

| Rule | What it means | The file named |
| --- | --- | --- |
| `event-without-example` | an event the contract sends has no example | the contract |
| `example-not-as-the-contract` | an event example does not validate against its message schema; an HTTP example is for an operation or a status the contract does not have, or its body does not validate against the contract's schema | the examples file |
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

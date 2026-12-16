---
title: lint:manifest
description: Each service.yaml agrees with its contracts, with the other services, and with the dialect.
---

**Where it runs:** the spec repo, in `task lint`, `task check:fast` and `task ci`.

## What it checks

`service.yaml` is the index of a service, and this holds it to what it
indexes:

- every artifact it declares exists, and every contract file is declared
- what it says it produces and consumes is what the contracts and the
  other services say
- [the dialect](/conventions/): a contract is `contracts/<kind>.v<N>.yaml`
  of major N, OpenAPI paths start `/v<N>`, `operationId`s end `_v<N>`,
  messages and their operations end `_v<M>`, an ODCS `id` ends `-v<N>`
- every operation has a scenario tagged `@operation:<id>`, and every such
  tag names a real operation

## What red looks like

A scenario lost its tag:

```text
Manifest drift:
  greeter: operation publish_greeter_greeted_v1 has no scenario tagged @operation:publish_greeter_greeted_v1
```

An operation was named without its version:

```text
Manifest drift:
  greeter: contracts/asyncapi.v1.yaml: operation publish_greeter_greeted carries v1 messages, so its name ends _v1 (publish_greeter_greeted_v1)
```

## How to fix it

Each line names the service, the file and what it expected, usually with
the corrected name in brackets. Change the manifest or the contract so the
two agree. An operation with no scenario is a promise nobody has
described: write the scenario, tagged with the operation's name, or take
the operation out.

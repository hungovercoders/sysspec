---
title: Mock example files
description: The Microcks APIExamples fixtures that make the mocks answer, with their format, matching rules and dispatch limits.
---

The gated specs carry no example payloads. Fixtures live beside them in
`mocks/*.examples.yaml` (Microcks `APIExamples` documents), uploaded as
secondary artifacts by `task mocks:load`. One file per contract:
`<service>.rest.examples.yaml` and `<service>.events.examples.yaml`, and
a second of either for a second major that is live
(`<service>.events.v2.examples.yaml`), since a file belongs to the one
contract whose title and version it names. [The model](/model/#mock-examples)
says when one is needed and how they are held.

## The matching rule that bites

`metadata.name` and `metadata.version` **must match the spec's
`info.title` and `info.version`**. Microcks joins examples to services on
that pair, so a mismatched upload silently lands on the wrong (or a
phantom) service. `lint:manifest` keeps the spec side honest
(`info.version` equals the manifest artifact version), which is why a spec
version bump moves the examples file in the same commit.

## REST cases

```yaml
apiVersion: mocks.microcks.io/v1alpha1
kind: APIExamples
metadata:
  name: Orders API      # == info.title
  version: 5.0.0        # == info.version
operations:
  'POST /v5/orders':
    placed:
      request:
        headers: { Content-Type: application/json }
        body: |-
          { "customer_id": "…", "lines": [ … ] }
      response:
        status: "201"          # quoted - Microcks wants a string
        mediaType: application/json
        body: |-
          { "order_id": "…", "status": "placed", "total_pence": 2500 }
```

- Path parameters go under `request.parameters` and fill `{placeholders}`
  in the operation key; leftover parameters become query string.
- `status` is a **quoted string**; bodies use a `body:` key (block scalar).
- The smoke test (`task mocks:test`) replays every case against the mock
  and structurally matches the response body; values containing `{{ }}`
  templating are not asserted.

## Event cases

Event messages use `eventMessage` with the CloudEvents envelope as the
payload:

```yaml
operations:
  'SEND publish_order_placed_v2':
    placed:
      eventMessage:
        payload: |-
          { "specversion": "1.0", "id": "…", "type": "…", "data": { … } }
```

The async minion publishes each example on its channel every few seconds,
and that ambient stream is what consumers build against.

## Dispatch limits for error cases

Error examples dispatch by URI, not body. A path-parameterized GET can
carry a happy and an error case side by side (distinct parameter values
dispatch to distinct responses, which is how the orders `404` example
works). POST error cases (e.g. a `400` for an invalid body) would need a
body-aware dispatcher on the operation to coexist with the happy-path
example, so the smoke suite replays error surfaces only where URI dispatch
reaches them.

## Where they end up

- REST mocks: `http://localhost:8585/rest/<info.title>/<version>/…`
  (spaces in the title become `+`), or `:8686` with `task mocks:serve`.
- Event channels: `ws://localhost:8081/api/ws/<info.title>/<version>/<operation>`,
  same path on the served mocks.
- Implementations replay the same REST cases **verbatim against the real
  service** in `contract test`, so the example fixtures are contract rather
  than decoration.

Two engines serve these files: the Microcks stack, and `sysspec mocks
serve`, which reads them directly and needs no Docker (`sysspec mocks bundle` bakes the same
data into a file another runtime can serve). The served engine
refuses what it cannot reproduce exactly - templated payloads, cases a URI
cannot tell apart, an operation no contract declares - and
`sysspec mocks test --serve` holds it to the same suite the stack answers,
so the two never drift apart quietly.

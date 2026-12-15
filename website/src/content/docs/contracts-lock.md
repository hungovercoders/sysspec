---
title: contracts.lock and .contracts/
description: How an implementation or consumer pins a released contract surface and proves itself against it.
---

Implementation and consumer repos never vendor specs. They pin one
released surface and fetch it read-only on every run. The
[implement/consume journeys](/implement-and-consume/) are built on two
pieces of machinery.

## The lock

Merges to the spec repo's main publish each changed service as a
lightweight git tag `<service>/v<version>`. A consuming repo records one
of those in a `contracts.lock` at its root, written by the CLI:

```bash
sysspec pin orders --repo <owner>/<specs-repo>   # the newest release; orders@3.3.0 names one
```

```yaml
# contract pin - version is the spec repo's release tag, sha its commit
repo: <owner>/<specs-repo>
version: orders/v3.3.0
sha: 0f6c49430651f7bb5c99efc6a85e8f26cf8ee1f1
```

The **sha, not the tag, is what gets checked out**, so a re-cut tag cannot
silently change what you build against. `sysspec pin --check` fails when
the sha is no longer the commit the tag names.

## The fetch

`sysspec fetch` checks out `specs/<service>` and `mocks/` at the pinned
sha into `.contracts/` (gitignored), then write-protects the specs:

- **Read-only by construction.** Every fetch wipes and re-fetches, so a
  local edit cannot survive, and the file modes block casual ones.
- **The pin decides what, the CLI decides how.** The contracts and mock
  examples come from the pin; the commands that load and verify them are
  the `sysspec` version your repo pins, so one CLI release behaves the
  same against every pin.

## The verification

`sysspec verify` is the definition of done, identical locally and in CI.
It refuses to run unless `.contracts/` is the commit the lock names, runs
every check even after a red one, and ends with a verdict per check:

```bash
sysspec verify --base-url http://localhost:3000 \
  --events-url ws://localhost:3001/events \
  -- <suite command>
```

1. **Strict-bound scenarios, through the recording proxy.** The suite
   command runs with `BASE_URL` set to a proxy the CLI serves in front of
   `--base-url`: every pinned feature-file scenario, with no pending or
   unbound steps. The proxy holds every exchange to the contract as it
   passes, a status the contract does not document or a body that breaks
   its schema, and writes the run record.
2. **Evidence.** The run record must show every response the contract
   documents returned to a scenario, every event it says is published
   seen, and every message it says is received delivered. A scenario that
   names a response without reaching it fails here.
3. **The negative control.** The same command replayed against the CLI's
   null service (`200 {}` to everything, no events) must fail entirely,
   because a suite that stays green against nothing verifies nothing.
4. **Schema fuzz.** For services with an OpenAPI surface, schemathesis
   checks declared-but-unexampled paths still honour the schemas.

With `--rest-endpoint` and `--async-endpoint` (how the mock stack's
containers reach the implementation), Microcks also replays the mock
examples against it. That needs the implementation to hold the examples'
state, so it is optional: the proxy already holds the suite's own
exchanges to the contract.

### The run record

`.sysspec/run-record.json` is what the run observed, in a format any
harness can write or read:

```json
{
  "version": 1,
  "service": "orders",
  "responses": { "place_order_v4": { "201": 3, "400": 2, "409": 1 } },
  "published": { "publish_order_placed_v2": 3 },
  "delivered": { "receive_payment_settled_v2": 1 },
  "violations": [],
  "unmatched": {}
}
```

Responses are recorded by the proxy. Events are recorded where it can
listen: `--events-url` names a WebSocket base, and it opens one socket
per send operation at `<url>/<operation>`. On a transport the proxy does
not carry (Kafka, MQTT, AMQP), whatever does observe the event reports it:
`POST $SYSSPEC_EVIDENCE_URL/published` with `{ "operation", "payload" }`.
A suite that delivers a message to the implementation reports it the same
way to `/delivered`. Both are held to the message's schema before they
count. Not asked for: 5XX and `default` responses, a 400 on an operation
that takes no input, and a 429 once any operation of the same contract
returned one.

`sysspec proxy --target <url>` serves the proxy on its own, and
`sysspec evidence check` reads the record, for a suite that is not run
through `verify`.

Consumers run `sysspec verify --against-mocks -- <suite command>`: the
suite against the pinned mocks (`SYSSPEC_REST_URL`, `SYSSPEC_EVENTS_URL`),
then against the null service.

## Staying current

Renovate watches the spec repo's tags and bumps `contracts.lock` like any
other dependency. Additive minors go green and auto-merge; a red run or a
major bump means the surface moved, and only then does convergence work
start, with the failing suite as its scope. The specs never push work at
implementations; they pull.

The full journeys, covering repo scaffolding, binding rules and CI wiring,
live in the
[implement-service and consume-service skills](/plugin-and-skills/).

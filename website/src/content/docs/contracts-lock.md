---
title: contracts.lock and .contracts/
description: How an implementation or consumer pins a released contract surface and proves itself against it.
---

Implementation and consumer repos never vendor specs. They pin one
released surface and fetch it read-only on every run. The
[implement/consume journeys](/implement-and-consume/) are built on two
things.

<div style="overflow-x:auto" tabindex="0" role="group" aria-label="The loop from a spec change to a verified implementation">
<svg class="ss-flow" viewBox="0 0 830 225" role="img" aria-label="A gated change merges in the spec repo; CI tags the release; a repository pins the tag and its commit in contracts.lock, fetches the specs and mocks read-only into .contracts, and verify runs its suite against them." xmlns="http://www.w3.org/2000/svg" font-family="inherit" font-size="14" fill="currentColor" style="width:100%;height:auto;min-width:640px"><rect x="10" y="30" width="150" height="60" rx="8" fill="none" stroke="currentColor" stroke-width="1.5"/><text x="85.0" y="54" text-anchor="middle" font-weight="600">Spec repo</text><text x="85.0" y="74" text-anchor="middle" font-size="12" opacity="0.8">a change merges, gated</text><rect x="230" y="30" width="150" height="60" rx="8" fill="none" stroke="currentColor" stroke-width="1.5"/><text x="305.0" y="54" text-anchor="middle" font-weight="600">Release tag</text><text x="305.0" y="74" text-anchor="middle" font-size="12" opacity="0.8">orders/v5.0.0</text><rect x="450" y="30" width="150" height="60" rx="8" fill="none" stroke="currentColor" stroke-width="1.5"/><text x="525.0" y="54" text-anchor="middle" font-weight="600">contracts.lock</text><text x="525.0" y="74" text-anchor="middle" font-size="12" opacity="0.8">tag and its commit</text><rect x="670" y="30" width="150" height="60" rx="8" fill="none" stroke="currentColor" stroke-width="1.5"/><text x="745.0" y="54" text-anchor="middle" font-weight="600">.contracts/</text><text x="745.0" y="74" text-anchor="middle" font-size="12" opacity="0.8">read-only specs, mocks</text><line x1="160" y1="60" x2="223" y2="60" stroke="currentColor" stroke-width="1.5"/><path d="M222,55 L230,60 L222,65 z" fill="currentColor"/><text x="195.0" y="52" text-anchor="middle" font-size="12">CI tags</text><line x1="380" y1="60" x2="443" y2="60" stroke="currentColor" stroke-width="1.5"/><path d="M442,55 L450,60 L442,65 z" fill="currentColor"/><text x="415.0" y="52" text-anchor="middle" font-size="12">pin</text><line x1="600" y1="60" x2="663" y2="60" stroke="currentColor" stroke-width="1.5"/><path d="M662,55 L670,60 L662,65 z" fill="currentColor"/><text x="635.0" y="52" text-anchor="middle" font-size="12">fetch</text><rect x="670" y="150" width="150" height="60" rx="8" fill="none" stroke="currentColor" stroke-width="1.5"/><text x="745.0" y="174" text-anchor="middle" font-weight="600">verify</text><text x="745.0" y="194" text-anchor="middle" font-size="12" opacity="0.8">the definition of done</text><line x1="745.0" y1="90" x2="745.0" y2="143" stroke="currentColor" stroke-width="1.5"/><path d="M740.0,142 L745.0,150 L750.0,142 z" fill="currentColor"/><rect x="230" y="150" width="370" height="60" rx="8" fill="none" stroke="currentColor" stroke-width="1.5"/><text x="415.0" y="174" text-anchor="middle" font-weight="600">Your implementation or consumer</text><text x="415.0" y="194" text-anchor="middle" font-size="12" opacity="0.8">suite through the proxy, the null service, the mocks</text><line x1="670" y1="180" x2="607" y2="180" stroke="currentColor" stroke-width="1.5"/><path d="M608,175 L600,180 L608,185 z" fill="currentColor"/><text x="635.0" y="172" text-anchor="middle" font-size="12">runs</text></svg>
</div>

A spec change reaches a repository that builds against it in four steps,
and each is one command.

## The lock

Merges to the spec repo's main publish each changed service as a
lightweight git tag `<service>/v<version>`. A consumer repo records one
of those in a `contracts.lock` at its root, written by the CLI:

```bash title="in the implementation or consumer repo"
sysspec pin orders --repo <owner>/<specs-repo>   # the newest release; orders@5.0.0 names one
```

```yaml
# contract pin - version is the spec repo's release tag, sha its commit
repo: <owner>/<specs-repo>
version: orders/v5.0.0
sha: 0f6c49430651f7bb5c99efc6a85e8f26cf8ee1f1
```

The **sha, not the tag, is what gets checked out**, so a re-cut tag cannot
silently change what you build against. [`sysspec pin --check`](/gates/pin-check/) fails when
the sha is no longer the commit the tag names.

`pin` also writes a `.mcp.json` beside the lock, or adds a `sysspec`
server to the one there, pointing the [MCP tools](/mcp/#in-a-repository-that-builds-against-a-pin)
at the fetch: an agent in this repository then reads the release the
build is held to. A `sysspec` server already in the file is left alone,
and `--no-mcp` leaves the file alone.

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

```bash title="in the implementation or consumer repo"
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
3. **The null service.** The same command replayed against the CLI's
   null service (`200 {}` to everything, no events) must fail entirely,
   because a suite that stays green against nothing verifies nothing.
4. **Schema fuzz.** For services with an OpenAPI surface, schemathesis
   checks declared-but-unexampled paths still honour the schemas.

With `--rest-endpoint` and `--async-endpoint` (how the Microcks stack's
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
  "responses": { "place_order_v5": { "201": 3, "400": 2, "409": 1 } },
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

`sysspec proxy --base-url <url>` serves the proxy on its own, and
`sysspec evidence check` reads the record, for a suite that is not run
through `verify`.

`verify`, `evidence check` and `null run` each end with one verdict line
and a link to their page ([verify](/gates/verify/),
[evidence check](/gates/evidence-check/), [null run](/gates/null-run/)),
and `--format json` prints the same as one document for a script.

Consumers run `sysspec verify --against-mocks -- <suite command>`: the
suite against the pinned mocks (`SYSSPEC_REST_URL`, `SYSSPEC_EVENTS_URL`),
then against the null service. The command serves the mocks itself from
the fetched examples, on a free port, so it needs no Docker and the suite
must read its addresses from those two variables. Where the served mocks
refuse an example (a templated payload, two cases a URL cannot tell
apart) it says so, and `--microcks` runs the suite against the Microcks
stack instead.

## Staying current

Renovate watches the spec repo's tags and bumps `contracts.lock` like any
other dependency. Additive minors go green and auto-merge; a red run or a
major bump means the surface moved, and only then does convergence work
start, with the failing suite as its scope. The specs never push work at
implementations; they pull.

The full journeys, covering repo scaffolding, binding rules and CI wiring,
live in the
[implement-service and consume-service skills](/plugin-and-skills/).

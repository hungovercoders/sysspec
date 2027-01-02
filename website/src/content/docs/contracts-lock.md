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

### Several pins

A lock holds one pin, or several. A client uses more than one service
and has [a release of its own](/model/#a-clients-version), so its
repository pins each:

```bash title="in the client's repository"
sysspec pin --client storefront --repo <owner>/<specs-repo>
```

```yaml
# contract pins - each version is a release tag of the spec repo, sha its commit
repo: <owner>/<specs-repo>
client: storefront
pins:
  - version: storefront/v1.0.0
    sha: f6418016055960a379809a165ca2b38602d48959
  - version: fulfilment/v1.3.0
    sha: a2b0ae88cc5b1c6e84a96a72d0f696144844a362
  - version: orders/v5.4.0
    sha: a2b0ae88cc5b1c6e84a96a72d0f696144844a362
```

It reads the client's manifest at the client's newest release and pins
that tag with the newest release of each service the client `calls`,
`consumes` from or `reads`. `client:` says which pin is the client's
own. Every pin is still a release tag and the commit it names, and
`pin --check` holds each.

After that, a pin moves alone:

| Command | What it does to a lock of several |
| --- | --- |
| `sysspec pin orders` (or `orders@5.5.0`) | Moves the `orders` pin and leaves the rest. |
| `sysspec pin storefront@1.1.0` | Moves the client's pin, keeps the service pins it has, and adds the newest release of a service the client has started to use. |
| `sysspec pin --client storefront` | Writes every pin again, each at its newest release. |
| `sysspec pin payments --add` | Adds a pin beside the others. |

A consumer of two services that is not a declared client pins the first
and adds the second: `sysspec pin orders --repo …`, then
`sysspec pin fulfilment --add`. Without `--add`, a pin of another
service replaces a lock's one pin, as it always has.

A lock with one pin is written as before, and nothing about it changes.
A client that has no release is still pinned beside one service,
`sysspec pin <service> --client <name>`, and its journeys then come from
that service's commit.

### The whole system

`--all` pins every released service of the suite at once, for a
repository that builds or runs all of them: one that holds every
implementation, or an environment the services are deployed to together.

```bash title="in a repository that builds the whole system"
sysspec pin --all --repo <owner>/<specs-repo>
```

```text
pinned the system in contracts.lock: 4 services, at releases that fit together
  fulfilment/v1.3.0 at a2b0ae88cc5b1c6e84a96a72d0f696144844a362
  notifications/v1.1.0 at f07a8b923903958ec0510ddb1ef6ea43e03af6db
  orders/v5.4.0 at a2b0ae88cc5b1c6e84a96a72d0f696144844a362
  payments/v4.4.1 at 67076bd00f49202206e9122b53d4c936b296a896
```

The services are the ones on the spec repo's default branch, each at its
newest release. A draft and a service with no release yet are named and
left out, and a retired service is not part of the system, though its
tags are still there. Clients are not pinned: each has a lock of its own.

The releases are held to each other before the lock is written:

- an operation one service calls is in the pinned release of the other;
- a channel a service listens to is produced by a pinned release, or
  sent by an external system the suite declares;
- a service's copy of a message still accepts what the pinned release of
  its producer sends.

Releases that do not fit are refused by name, and nothing is written.

The lock is a list of pins with `system: true`, so the same commands
work on it: `sysspec pin orders@5.3.0` moves one, and `sysspec pin --all`
writes them all again, which is also how a new service joins. Every
`fetch` holds the releases to each other again, so pins moved apart are
refused before anything is built against them. Each implementation in
the repository is then verified against its own service:
`sysspec verify --service-dir .contracts/specs/<service> --base-url …`.
That shows each service keeps its own contract. To show that they work
with each other, verify [the services together](#the-services-together).

## The fetch

`sysspec fetch` checks out `specs/<service>` and `mocks/` at the pinned
sha into `.contracts/` (gitignored), then write-protects the specs:

- **Read-only by construction.** Every fetch wipes and re-fetches, so a
  local edit cannot survive, and the file modes block casual ones.
- **The pin decides what, the CLI decides how.** The contracts and mock
  examples come from the pin; the commands that load and verify them are
  the `sysspec` version your repo pins, so one CLI release behaves the
  same against every pin.

With several pins, each part of `.contracts/` comes from its own pin's
commit: `specs/orders/` and the `orders` mock examples from the `orders`
pin, `specs/storefront/` from the client's. `.contracts/pins.json`
records which commit each came from.

Pins at different commits can disagree: a client's release may call an
operation that the pinned release of a service does not have. `fetch`
holds what the client says it uses to the contracts it fetched, and
refuses by name:

```text
contracts.lock pins releases that do not fit together:
  storefront/v1.1.0 calls orders get_order_v6, which orders/v5.4.0 does not have - the two pins disagree: move one (sysspec pin orders[@version])
.contracts/ is not to be built against until they do.
```

A service the client uses and the lock does not pin is said the same
way, with the command that adds it.

## The verification

`sysspec verify` is the definition of done, identical locally and in CI.
It refuses to run unless `.contracts/` is the commit the lock names, runs
every check even after a red one, and ends with a verdict per check:

```bash title="in the implementation or consumer repo"
sysspec verify --base-url http://localhost:3000 \
  --events-url ws://localhost:3001/events \
  -- <suite command>
```

The checks it runs, for an implementation and for a consumer, are listed
once, on [verify](/gates/verify/), with what red looks like and how to
fix it. Replaying the mock examples (`--rest-endpoint`,
`--async-endpoint`) needs the implementation to hold the examples' state,
so it is optional: the proxy already holds the suite's own exchanges to
the contract.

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

### The rows behind a data contract

A [data contract](/model/) promises a table, and the suite's requests
never show one. Write out what the implementation holds after the suite,
a JSON object for each row, and name the file for each table:

```bash title="in the implementation repo"
sysspec verify --base-url http://localhost:3000 \
  --rows dog_holds=dog_holds.jsonl \
  -- <suite command>
```

The file is JSON Lines or one JSON array, written by the implementation
or by the suite as it ends (`select row_to_json(t) from dog_holds t` in
Postgres). It is read after the suite and before the null service and
the fuzz, so start from an empty table: a row left by an earlier run is
held too.

Refused: a required column that is missing or null, a column the
contract does not declare, a value of the wrong type or format, outside
its bounds or not one of its `enum`, a repeated primary key or `unique`
column, and a table with no row to show. A finding names the line and
the column and never prints the value. `quality` rules and relationships
to other tables are not checked: they are queries for the database that
has the data.

Consumers run `sysspec verify --against-mocks -- <suite command>`: the
suite against the pinned mocks (`SYSSPEC_REST_URL`, `SYSSPEC_EVENTS_URL`),
then against the null service. The command serves the mocks itself from
the fetched examples, on a free port, so it needs no Docker and the suite
must read its addresses from those two variables. Where the served mocks
refuse an example (a templated payload, two cases a URL cannot tell
apart) it says so, and `--microcks` runs the suite against the Microcks
stack instead.

### A suite against several services

With [several pins](#several-pins), `verify --against-mocks` serves the
mocks of every pinned service from one address and hands the suite an
address per service, by name:

```text
mocks: served from the pins at http://127.0.0.1:45957 (no Docker; --microcks for the Microcks stack)
  2 services, each at its own address - the suite reads them by name:
    SYSSPEC_REST_URL_FULFILMENT=http://127.0.0.1:45957/rest/Fulfilment+API/1.1.0
    SYSSPEC_EVENTS_URL_FULFILMENT=ws://127.0.0.1:45957/api/ws/Fulfilment/1.0.0
    SYSSPEC_REST_URL_ORDERS=http://127.0.0.1:45957/rest/Orders+API/5.0.0
    SYSSPEC_EVENTS_URL_ORDERS=ws://127.0.0.1:45957/api/ws/Orders/4.2.0
```

The name is the service's in upper case, with `-` as `_`. A variable is
empty for a service with nothing of that kind to serve. `BASE_URL`,
`SYSSPEC_REST_URL` and `SYSSPEC_EVENTS_URL` are not set, and are taken
out of the suite's environment if they were: one address would mean the
wrong service for all but one, so a suite that reads it fails at once.

With one pin the names per service are set too, beside the three, so a
suite can read `SYSSPEC_REST_URL_ORDERS` from the start and not change
when a second service is pinned.

The null service then answers at every one of those addresses, and the
verdict names every pin:

```text
sysspec verify: ok - this repository satisfies storefront/v1.0.0 with fulfilment/v1.3.0, orders/v5.4.0
```

An implementation is held to one service's contract, so `verify
--base-url` with a lock of several asks which:
`--service-dir .contracts/specs/<service>`.

### The services together

Each implementation verified alone is verified with a stand-in for
whatever it depends on. With [the whole system](#the-whole-system)
pinned and its services running, wired to each other as they are when
deployed, name them all:

```bash title="in a repository that runs the whole system"
sysspec verify \
  --base-url holds=http://localhost:4000,visits=http://localhost:4001 \
  --events-url holds=ws://localhost:4000/events \
  -- <suite command>
```

```text
verify: together - every exchange valid, every service reached, every channel between them carrying events
  holds -> visits on holds.moved.v1: 1 event(s)
...
verify: holds/v1.0.0, visits/v1.0.0, together
  pass    the suite against the running services
  pass    together - every exchange valid, every service reached, every channel between them carrying events
  pass    null service - the suite against services that answer 200 {}
sysspec verify: ok - the running services work together as holds/v1.0.0, visits/v1.0.0
```

`verify` starts none of them: start them first, as you would to try the
system by hand. Every service the lock pins that has an HTTP API has to
be named. A client's lock works the same way, and runs the client's
journeys against the real services and not their mocks.

The suite reads `SYSSPEC_REST_URL_<SERVICE>` and
`SYSSPEC_EVENTS_URL_<SERVICE>`, as it does against several mocks. An
event on a transport `--events-url` cannot listen to is reported to
`$SYSSPEC_EVIDENCE_URL_<SERVICE>/published`. The run records are
`.sysspec/together/<service>.json`.

Two things it cannot see, so the suite has to:

- **That a consumer acted on an event.** The channel carried it, and it
  was one the consumer can read. Ask the consumer: after Holds moves a
  hold, does Visits have a visit?
- **A call one service makes to another.** It does not pass a proxy, so
  each is listed in a note. Check what the caller did with the answer.

## Staying current

Renovate watches the spec repo's tags and bumps `contracts.lock` like any
other dependency. Additive minors go green and auto-merge; a red run or a
major bump means the surface moved, and only then does convergence work
start, with the failing suite as its scope. The specs never push work at
implementations; they pull.

In a lock of several pins each pin is its own update, so a service's
release and the client's arrive as separate pull requests. Where one
needs the other (the client's new release calls an operation of a
service release the lock does not pin yet), `fetch` refuses the first
by name and the run is red until both are in. The skills ship the
Renovate rule for it, `renovate.pins.json`.

The full journeys, covering repo scaffolding, binding rules and CI wiring,
live in the
[implement-service and consume-service skills](/plugin-and-skills/).

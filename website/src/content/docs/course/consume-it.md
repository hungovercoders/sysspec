---
title: "Lesson 7: the consumer's side"
description: Pin the same release from the code that will become badges, build its handler against greeter's mocks, and verify it, with no Docker and without the real greeter.
---

`badges` awards a badge when someone is greeted, so its code reads
greeter's event. It does not need the greeter service of lesson 6 to be
running, or even to exist: the release it pins carries examples, and the
examples are enough to build against.

## 1. A repository for the consumer

```bash title="next to the spec repo, not inside it"
cd ..
mkdir badges-service && cd badges-service
git init -b main
sysspec pin greeter --repo ../my-specs
sysspec fetch
```

```text
pinned greeter/v1.3.0 at f295132eeb1fa32389f159a33f77eb22f369da4c in contracts.lock
wrote .mcp.json: the sysspec MCP tools answer from the pinned release, once it is fetched (.contracts/specs)
fetched greeter/v1.3.0 (f295132eeb1f) into .contracts/, read-only
```

Your sha will differ. It is the newest release, the one lesson 6 made: a
consumer pins what it reads exactly as an implementation pins what it
builds.

## 2. Serve the mocks from the pin

```bash title="in the badges-service repo"
sysspec mocks serve --specs-dir .contracts/specs --mocks-dir .contracts/mocks
```

```text
sysspec mocks serving on http://127.0.0.1:8686
  REST   http://127.0.0.1:8686/rest/Greeter+API/1.1.0 (2 operations)
         POST /v1/greetings
         GET /v1/greetings/{greeting_id}
  EVENT  ws://127.0.0.1:8686/api/ws/Greeter/1.1.0/publish_greeter_greeted_v1
  note: .contracts/specs/greeter/contracts/asyncapi.v2.yaml: no event examples for Greeter 2.0.0
Ctrl-C to stop
```

No Docker and nothing to load: it read the pinned contracts and the
example files beside them, and answers on the same paths as Microcks, the
mock server a spec repo can also run them on.

Read the `note`. Lesson 3 added a second version of the event and no
example of it, so there is nothing to serve on `greeter.greeted.v2`. It
is a gap in the spec repo, named here by the first consumer to look. It
does not hurt `badges`, which reads `.v1`.

## 3. See what you have to handle

In a second terminal, listen where `badges` will:

```bash title="in the badges-service repo, second terminal"
sysspec mocks watch --channel Greeter/1.1.0/publish_greeter_greeted_v1 \
  --async-minion-url http://127.0.0.1:8686
```

```json
{
  "specversion": "1.0",
  "id": "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa",
  "source": "/greeter",
  "type": "com.acme.greeter.greeted.v1",
  "subject": "11111111-1111-1111-1111-111111111111",
  "time": "2026-01-01T09:00:00Z",
  "datacontenttype": "application/json",
  "data": {
    "greeting_id": "11111111-1111-1111-1111-111111111111",
    "name": "Ada",
    "greeted_at": "2026-01-01T09:00:00Z"
  }
}
```

The same event arrives every few seconds, with the same `id` each time.
That is the second scenario you wrote for `badges` in lesson 2, handed to
you as a test: the same greeting delivered twice earns one badge.

The HTTP side answers too:

```bash title="in the badges-service repo, second terminal"
curl -s -X POST http://127.0.0.1:8686/rest/Greeter+API/1.1.0/v1/greetings \
  -H 'content-type: application/json' -d '{"name":"Ada"}'
```

```json
{
  "greeting_id": "11111111-1111-1111-1111-111111111111",
  "name": "Ada",
  "greeted_at": "2026-01-01T09:00:00Z"
}
```

It is the example, whatever you send: the mocks are stateless, so they
show a consumer the shapes and never pretend to be the service.

Stop the server with Ctrl-C. The next step starts its own.

## 4. A handler, and a test of it

The part of `badges` that reads greeter is one function. Any stack would
do; this is Node, like lesson 6:

```js title="badges.mjs"
// One badge per greeting, however many times its event is delivered.
import { randomUUID } from "node:crypto";

const awarded = new Map();

export function onGreeted(event) {
  if (awarded.has(event.id)) return;
  awarded.set(event.id, {
    badge_id: randomUUID(),
    name: event.data.name,
    awarded_at: new Date().toISOString(),
  });
}

export const badges = () => [...awarded.values()];
```

And a test that listens where the handler will, gives it two deliveries
and counts:

```js title="check.mjs"
import WebSocket from "ws";
import { badges, onGreeted } from "./badges.mjs";

const stop = (why) => {
  console.error(`check: ${why}`);
  process.exit(1);
};
const socket = new WebSocket(`${process.env.SYSSPEC_EVENTS_URL}/publish_greeter_greeted_v1`);
socket.on("error", () => stop("nothing to listen to"));
setTimeout(() => stop("fewer than two deliveries in ten seconds"), 10_000);

let deliveries = 0;
socket.on("message", (data) => {
  onGreeted(JSON.parse(data));
  if (++deliveries < 2) return;
  const all = badges();
  if (all.length !== 1) stop(`${all.length} badges for one greeting delivered twice`);
  if (all[0].name !== "Ada") stop("the badge does not name who was greeted");
  console.log("check: one greeting, delivered twice, one badge");
  process.exit(0);
});
```

```bash title="in the badges-service repo"
npm init -y
npm install ws
```

The test does not know where the mocks are. It reads
`SYSSPEC_EVENTS_URL`, which the next command sets.

## 5. Verify

The consumer's definition of done is one command, the counterpart of
lesson 6's:

```bash title="in the badges-service repo"
sysspec verify --against-mocks -- node check.mjs
```

```text
verify: the suite against the pinned mocks
mocks: served from the pin at http://127.0.0.1:46857 (no Docker; --microcks for the Microcks stack)
  note: .contracts/specs/greeter/contracts/asyncapi.v2.yaml: no event examples for Greeter 2.0.0
check: one greeting, delivered twice, one badge

verify: null service - the suite against a service that answers 200 {}
null service answering 200 {} on http://127.0.0.1:9099 - every scenario must fail
check: nothing to listen to
null run: suite exited 1 (non-zero expected here)
sysspec null run: ok - no cucumber JSON at .null-results.json, but the suite failed against the null service

verify: greeter/v1.3.0
  pass    the suite against the pinned mocks
  pass    null service - the suite against a service that answers 200 {}
sysspec verify: ok - this repository satisfies greeter/v1.3.0
```

Two checks, and both have to hold:

- **The suite against the pinned mocks.** `verify` served them itself, on
  a port of its choosing, for as long as the test ran.
- **Null service.** The same test against a service that answers
  `200 {}` to everything and publishes nothing. It failed there, which is
  the proof that it checks something.

Now break the handler: take out the `if (awarded.has(event.id)) return;`
line, key the map on `randomUUID()` instead of `event.id`, and run the
command again.

```text
check: 2 badges for one greeting delivered twice
...
  FAIL    the suite against the pinned mocks
  pass    null service - the suite against a service that answers 200 {}

What this gate checks and how to fix it: https://sysspec.dev/gates/verify/

sysspec verify: REFUSED - 1 of 2 checks failed against greeter/v1.3.0
```

That is lesson 2's scenario catching the bug it was written for, in a
repository that has never seen the real greeter. Put the two lines back.

## 6. Where it goes from here

The rest of `badges` is yours to write: publishing `badge_awarded_v1`,
storage, the transport it really listens on. `sysspec verify
--against-mocks` goes in its CI, with nothing to start beforehand.

When greeter releases again, `sysspec pin greeter` moves the lock and
your tests say whether you still read it correctly. When greeter wants
to retire `greeter.greeted.v1`, lesson 3 already said how it finds out
who is in the way: `badges` is in its `consumed_by` until this repository
moves to `.v2`.

## Check yourself

<details>
<summary>Greeter was built in lesson 6. Why did this lesson not start it?</summary>

A consumer builds against the contract, not against a running copy of
somebody else's service. The mocks come from the pinned release, so they
are there before the real service is, and they do not change when it is
redeployed.
</details>

<details>
<summary>The mock sends the same event, with the same id, again and again. Is that a flaw?</summary>

It is what a queue does: at least once. A handler that awards a second
badge on the second delivery fails the scenario lesson 2 wrote, and the
mock is the cheapest place to find that out.
</details>

<details>
<summary>The mocks had nothing for <code>greeter.greeted.v2</code>. Whose problem is that?</summary>

The spec repo's. The contract is there and no example of it is, so no
consumer can build against the new version yet. The fix is an example in
`mocks/`, through the spec repo's gates, and a new release to pin.
</details>

## You have finished part 1

You scaffolded a suite, made a gated change, added a service the linter
held to its neighbour, shipped a breaking change without breaking anyone,
asked the system about itself, pinned a release from outside, built a
service the release accepts, and verified a consumer of it against its
mocks.

That is the loop, and it stands on its own. Part 2 is the rest of what
a suite holds: who owns what, how a contract is written from nothing,
what the words mean, the things that only use the system, and working
on all of it with an agent.

Next: [lesson 8, who owns it](/course/who-owns-it/). Or, if this is
where you stop:

- To build a service or a client with an agent, in any stack:
  [Implement or consume a service](/implement-and-consume/).
- To put the gates in CI: [Gates and CI](/gates-and-ci/).

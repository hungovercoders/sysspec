---
name: consume-service
description: Build a consumer of a service in a sysspec suite, meaning a UI, client app, or downstream system that calls its API or subscribes to its events, against mocks and before or without the real service existing. Use when asked to build a frontend or client against one of the suite's services, integrate with a service's API or events from outside, generate a client from the contracts, or develop against mock data.
---

# Consume a service

You are building something that *uses* a service. You implement none of its
contracts; you rely on them. The Microcks stack stands in for the real service,
so the consumer can be built and verified end-to-end before an
implementation exists. Every path below is parameterized by the consumed
service's name; a consumer may pin more than one.

## Before you build: is the consumer declared?

A consumer that publishes no contract of its own is a *client* of the
system, declared in the spec repo as `specs/<name>/client.yaml`: what it
is, who owns it, and the operations it calls, the channels it consumes
and the data contracts it reads. That is what lets a contract change say
it reaches this consumer. If it is not declared, or you are about to use
an operation it does not list, say so and propose the change to the spec
repo; do not use what it does not declare.

A client's **journeys** are feature files under `specs/<name>/features/`
in the spec repo, listed in its `client.yaml`: what its users do, across
the services it calls. They are yours to bind: write the step
definitions in the client's repository and run them against the pinned
mocks in phase 3. They are gated in the spec repo, so a journey that
looks wrong is a change to propose there, with its owner, never a file
to edit here. Pin with `--client <name>` and `fetch` brings them to
`.contracts/specs/<name>/features/`.

## Phase 0. Locate the contracts and mocks

- **Interactive sessions** use the `sysspec` MCP tools, where this
  repository's `.mcp.json` has that server (the plugin brings skills, not
  a server). `sysspec pin` writes it: the server reads the fetch under
  `.contracts/specs`, answers for the pinned release of that one service,
  and says so (`get_system` `serving`; `pinned_view` on every answer).
  It cannot see the rest of the system, so who else is on a channel is a
  question for the suite's own endpoint. `get_service(<name>)`
  gives the surface, `get_acceptance_criteria(<name>, names_only=true)` the
  index of what the service guarantees (then the scenarios you depend on,
  one at a time), `get_operation(<name>, operation_id=...)` one request
  and its responses, and `get_message_schema(<name>, <Message>)` the event
  shapes. Without the MCP
  server, read the fetched files under `.contracts/` instead: the same
  pinned surface.
- **CI, and anything needing reproducible paths**, pins a released surface
  in `contracts.lock`, exactly as an implementation repo does, with the
  `sysspec` CLI (the npm package, at one pinned version):

  ```sh
  npx -y sysspec@<version> pin <service> --repo <owner/specs-repo>   # writes contracts.lock
  npx -y sysspec@<version> fetch                                      # read-only .contracts/
  npx -y sysspec@<version> mocks serve \
    --specs-dir .contracts/specs --mocks-dir .contracts/mocks        # the pinned mocks, no Docker
  ```

  `mocks serve` answers from the pinned examples on Microcks' URL shapes
  and needs nothing else running. It refuses an example it cannot answer
  exactly as Microcks would (a templated payload, two cases a URL cannot
  tell apart) and says which; for those, `mocks load` with the same two
  flags brings the Microcks stack up instead, which needs Docker, and
  `mocks down` stops it.

  Wrap `fetch` and `verify` (phase 3) as the tasks `contracts:fetch` and
  `contracts:verify`; never write the lock or the checkout by hand.

## Ground rules

- The contracts bind the *service*; you inherit them read-only. Never edit
  anything under `.contracts/`. If a contract blocks you, that is a
  change to the suite to propose, not a local fix.
- The feature files are the behavioural contract to **rely on**, not
  scenarios to bind, because the service's implementers own the step
  definitions.
  Read them to learn what a 409 means, when an order becomes `paid`, what
  delivery guarantees hold; test *your* behaviour on top of those promises.
- Generate client types from the fetched specs; never hand-model a payload
  from memory or from observed mock traffic.
- Honour the event conventions the features state: dedupe on the CloudEvents
  envelope `id`, expect at-least-once delivery, assume ordering only within
  an aggregate, and tolerate additive change, because a minor bump must
  never break you.

## Phase 1. Interview

1. **Which service or services are consumed?** Ask if it is not already
   stated.
2. **What kind of consumer is it?** A UI, a service, a batch job, an agent.
3. **Which language and framework?** That also picks the type-generation
   tool.
4. **Which event transport in production?** Mocks emit over WebSocket,
   while the real subscription (Kafka, MQTT, AMQP, SSE and so on) is the
   consumer's choice and only changes the adapter, never the envelope
   handling.
5. **Where does the consumer live?** Its own repository, as with
   implementations.

Do **not** interview about anything the contract decides: endpoints, status
codes, payload shapes, event semantics.

## Phase 2. Build against the mocks

- Serve the pinned mocks (`sysspec mocks serve`, above), then point the client at
  them (title and version come from the spec's `info` block):
  - REST mocks answer at `http://localhost:8686/rest/<Title>/<version>/...`
    with fixture data included, so list and detail screens render
    real-looking aggregates.
  - Events arrive on `ws://localhost:8686/api/ws/<Title>/<version>/<operation>`,
    where the example CloudEvents are emitted on a schedule. Run
    `sysspec mocks watch --channel <Title>/<version>/<operation> --async-minion-url http://localhost:8686`
    to eyeball them.
  - On the Microcks stack the same paths are on `http://localhost:8585`
    and `ws://localhost:8081`.
- Generate types from `.contracts/specs/<service>/contracts/openapi.v<N>.yaml` and the
  message payload schemas in the AsyncAPI file; wire the client through
  them.
- A UI built this way is demonstrable, with data, before any backend
  exists.

## Phase 3. Verify (the consumer's definition of done)

One command runs the suite headlessly against the pinned mocks and then
proves it can fail (this is the `contracts:verify` task the sync loop
calls):

```sh
npx -y sysspec@<version> verify --against-mocks -- <suite command>
```

It serves the pinned specs and examples itself, on a free port and with
no Docker, and runs the suite with `SYSSPEC_REST_URL` (also `BASE_URL`)
and `SYSSPEC_EVENTS_URL` pointing at the mocks; then runs it again
against the null service. So the suite takes its addresses from those
variables, never from a fixed port. Add `--microcks` to run it against
the Microcks stack instead (Docker), which is only needed where the
served mocks refuse an example. What the suite must cover:

0. **The client's journeys, where it declares any.** Every scenario in
   `.contracts/specs/<client>/features/` has step definitions and passes
   against the mocks. A journey step the mocks have no example for (an
   order becoming `paid`) is driven through the client's own seam for
   that state, and says so.
1. **Client flows against the REST mocks.** Every call the consumer makes
   is exercised against the mocks, with responses parsed through the
   generated types.
2. **Event handling against real envelopes.** Feed the handler from the WS
   mock or directly from `.contracts/mocks/<service>.events.examples.yaml`, and
   validate each consumed payload against the AsyncAPI schema before acting
   on it.
3. **Idempotence.** Replaying the same envelope `id` must not double-apply.
   The features promise at-least-once delivery, so this is contract rather
   than hygiene.
4. **The null service.** A verify suite whose checks are empty shells
   passes forever and verifies nothing, so `sysspec verify` replays it
   against the null service, which answers `200 {}` to every request and
   emits no events. With cucumber JSON written to `$SYSSPEC_RESULTS`,
   zero scenarios may pass; without it, the suite as a whole must exit
   non-zero. So the suite must take its URLs from the environment.

Green here proves the consumer satisfies the pinned surface's examples and
schemas, and the lock records exactly which surface that was. It does not
prove the real service behaves; that is the *service's* verification loop.

## Phase 4. Wire the consumer's CI

mise-action → `task contracts:fetch` → `task contracts:verify`. Nothing
to start and nothing to stop: `verify` serves the mocks for as long as
the suite runs. (With `--microcks`, end with `sysspec mocks down`.)
Everything resolves against `.contracts/`, so CI verifies exactly the
surface the lock names.

## Phase 5. Stay current

The same as for an implementation: the spec repo publishes
`<service>/v<version>` tags, Renovate bumps `contracts.lock`, and the
templates in `skills/implement-service/templates/` (`renovate.json`,
`contract-converge.yml`) drive the loop. Copy them in and substitute the
service name and specs owner/repo (`__SERVICE__`, `__SPECS_REPO__`), and
replace the gates step's start-the-implementation lines with nothing: a
consumer's `contracts:verify` is `sysspec verify --against-mocks`. Additive minors go green
and auto-merge, bringing new mocks and new fixtures with no human involved.
A red run or a major bump means the surface moved under you, and only then
does an agent wake to converge the consumer, with the failing suite as its
scope.

## Done when

- [ ] `contracts.lock`, written by `sysspec pin`, pins the intended release tag
- [ ] `task contracts:fetch` produces a read-only `.contracts/` (gitignored)
- [ ] every call and handler runs against the pinned mocks, responses and
      payloads validated through the generated types and schemas
- [ ] replaying an envelope `id` does not double-apply
- [ ] `task contracts:verify` is green: the suite passes against the pinned
      mocks and fails against the null service
- [ ] CI runs fetch → verify on every push
- [ ] `renovate.json` + `contract-converge.yml` installed with the
      placeholders substituted

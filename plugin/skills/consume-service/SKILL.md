---
name: consume-service
description: Build something that uses a service in a sysspec suite - a UI, a frontend, a client app, a partner integration, a report, a job or a downstream system - against its pinned mocks, before the service itself exists or without it. Use when asked to build a frontend or a client against one of the suite's services, to call its API or subscribe to its events from outside, to generate a client or types from the contracts, to develop against mock data, or to bring a consumer up to a new release of what it uses.
---

# Consume a service

You are building something that *uses* a service. You implement none of its
contracts; you rely on them. The mocks stand in for the real service, so
the consumer can be built and verified end-to-end before an
implementation exists. Every path below is parameterized by the consumed
service's name; a consumer may pin more than one.

`pinning.md` beside the `sysspec` skill says what a contract surface, a
release tag and the lock are, and how a repository pins, fetches and
stays in step.

## When to use it

- A UI, a client, an integration, a report or a job is to be built on a
  service's API or events.
- A consumer's verification is red, or a new release of what it uses has
  arrived.

If the thing you are building publishes a contract of its own, it is a
service: `implement-service`.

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

## Steps

### 1. Check the consumer is declared

A consumer that publishes no contract of its own is a *client* of the
system, declared in the spec repo as `specs/<name>/client.yaml`: what it
is, who owns it, and the operations it calls, the channels it consumes
and the data contracts it reads. That is what lets a contract change say
it reaches this consumer. If it is not declared, or you are about to use
an operation it does not list, say so and propose the change to the spec
repo, where `author-service` makes it; do not use what it does not
declare.

A client's **journeys** are feature files under `specs/<name>/features/`
in the spec repo, listed in its `client.yaml`: what its users do, across
the services it calls. They are yours to bind: write the step
definitions in the client's repository and run them against the pinned
mocks in step 5. They are gated in the spec repo, so a journey that
looks wrong is a change to propose there, with its owner, never a file
to edit here.

### 2. Interview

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

### 3. Pin, fetch and serve the mocks

Pin and fetch as `pinning.md` says, with the `sysspec` CLI at one pinned
version, then serve what was fetched. A declared client that has a
release pins itself and every service it uses in one lock, with
`pin --client <name> --repo <owner/specs-repo>` in place of the first
line; `pinning.md` has the rest (a pin that moves alone, `--add`, pins
that disagree, a client with no release).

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

Wrap `fetch` and `verify` (step 5) as the tasks `contracts:fetch` and
`contracts:verify`.

Read the pinned surface as the `sysspec` skill says, through the tools
`sysspec pin` wired or the fetched files: `get_service(<name>)` gives the
surface, `get_acceptance_criteria(<name>, names_only=true)` the index of
what the service guarantees (then the scenarios you depend on, one at a
time), `get_operation(<name>, operation_id=...)` one request and its
responses, and `get_message_schema(<name>, <Message>)` the event shapes.
From a pin the tools see only what was pinned: who else is on a channel
is a question for the suite itself.

### 4. Build against the mocks

- Serve the pinned mocks (`sysspec mocks serve`, step 3), then point the client at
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

### 5. Verify (the consumer's definition of done)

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
variables, never from a fixed port.

With several services pinned, the mocks of all of them are served and
each has its own address, by name: `SYSSPEC_REST_URL_<SERVICE>` and
`SYSSPEC_EVENTS_URL_<SERVICE>`, the service's name in upper case with
`-` as `_` (`SYSSPEC_REST_URL_ORDERS`). `BASE_URL`, `SYSSPEC_REST_URL`
and `SYSSPEC_EVENTS_URL` are then not set, so a suite that still reads
one fails at once. The names per service are set with one pin too:
write a client's suite against them from the start.

Add `--microcks` to run it against
the Microcks stack instead (Docker), which is only needed where the
served mocks refuse an example. What the suite must cover:

1. **The client's journeys, where it declares any.** Every scenario in
   `.contracts/specs/<client>/features/` has step definitions and passes
   against the mocks. A journey step the mocks have no example for (an
   order becoming `paid`) is driven through the client's own seam for
   that state, and says so.
2. **Client flows against the REST mocks.** Every call the consumer makes
   is exercised against the mocks, with responses parsed through the
   generated types.
3. **Event handling against real envelopes.** Feed the handler from the WS
   mock or directly from `.contracts/mocks/<service>.events.examples.yaml`, and
   validate each consumed payload against the AsyncAPI schema before acting
   on it.
4. **Idempotence.** Replaying the same envelope `id` must not double-apply.
   The features promise at-least-once delivery, so this is contract rather
   than hygiene.
5. **The null service.** A verify suite whose checks are empty shells
   passes forever and verifies nothing, so `sysspec verify` replays it
   against the null service, which answers `200 {}` to every request and
   emits no events. With cucumber JSON written to `$SYSSPEC_RESULTS`,
   zero scenarios may pass; without it, the suite as a whole must exit
   non-zero. So the suite must take its URLs from the environment.

Green here proves the consumer satisfies the pinned surface's examples and
schemas, and the lock records exactly which surface that was. It does not
prove the real service behaves; that is the *service's* verification loop.

### 6. Wire CI and stay current

mise-action → `task contracts:fetch` → `task contracts:verify`. Nothing
to start and nothing to stop: `verify` serves the mocks for as long as
the suite runs. (With `--microcks`, end with `sysspec mocks down`.)

Staying current is the loop `pinning.md` sets out, the same as for an
implementation: Renovate bumps `contracts.lock` when a release is
tagged, and the templates in `../implement-service/templates/`
(`renovate.json`, or `renovate.pins.json` for a lock of several pins, and
`contract-converge.yml`) drive it. Copy them in,
substitute the placeholders, and replace the gates step's
start-the-implementation lines with nothing (and its
`task contracts:verify` arguments: a consumer's takes none): a consumer's
`contracts:verify` is `sysspec verify --against-mocks`. In the agent's
prompt, say what the repository is - a consumer of which services - in
place of "the `__SERVICE__` service this repo implements". Additive minors
go green and auto-merge, bringing new mocks and new fixtures with no
human involved. A red run or a major bump means the surface moved under
you, and only then does an agent wake to converge the consumer, with the
failing suite as its scope.

## Done when

- [ ] the consumer is declared as a client in the spec repo, and uses
      only what it declares
- [ ] `contracts.lock`, written by `sysspec pin`, pins the intended release tag:
      for a client that has a release, its own and one of each service it uses
- [ ] `task contracts:fetch` produces a read-only `.contracts/` (gitignored)
- [ ] every call and handler runs against the pinned mocks, responses and
      payloads validated through the generated types and schemas
- [ ] replaying an envelope `id` does not double-apply
- [ ] `task contracts:verify` is green: the suite passes against the pinned
      mocks and fails against the null service
- [ ] CI runs fetch → verify on every push
- [ ] `renovate.json` + `contract-converge.yml` installed with the
      placeholders substituted

## Hand over

| When | The skill |
| --- | --- |
| the consumer is not declared, needs an operation it does not list, or a journey looks wrong | `author-service`, in the spec repo |
| a contract blocks you, or the service should do something it does not | `author-service`, with the service's owner |
| what you are building publishes a contract of its own | `implement-service` |
| a question about the rest of the system: who else is on a channel, who to talk to | `sysspec`, asked of the suite itself |

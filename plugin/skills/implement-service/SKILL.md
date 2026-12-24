---
name: implement-service
description: Build a real implementation of a sysspec service, from interview to verified definition of done. Use when asked to implement one of the suite's services, build one of its APIs for real, or take its contracts to production.
---

# Implement a sysspec service

You are building a real service whose behaviour is already decided: the
contracts in the spec repo say what it must do; you choose how. This skill
covers the whole journey, from what to ask through what to create to the
exact commands that prove you are done. Examples use a service called
`orders` and a spec repo called `<owner>/<specs-repo>`; substitute your own.

## What you end up with

A **new repository**, separate from the spec repo, that looks like this:

```
orders-service/
├── contracts.lock          # which released contract surface this repo satisfies (sysspec pin)
├── .contracts/             # read-only fetch of that surface (sysspec fetch; gitignored)
├── Taskfile.yml            # contracts:fetch and contracts:verify, one sysspec command each
├── src/                    # your implementation; language, storage, framework all yours
├── steps/                  # step definitions binding the pinned feature files
├── renovate.json           # pulls future contract releases into contracts.lock
└── .github/workflows/
    ├── ci.yml              # fetch + verify on every push
    └── contract-converge.yml   # handles contract bumps; agent wakes only when red
```

The definition of done is one command: `task contracts:verify` green against
your running implementation. Nothing in the spec repo changes.

## Five terms, once

- The **contract surface** is the OpenAPI, AsyncAPI, feature files and data
  contracts under `specs/<service>/` in the spec repo, at one released
  version.
- A **release tag** is cut for each changed service on every merge to the
  spec repo's main, named `<service>/v<x.y.z>` (e.g. `orders/v5.0.0`).
  These are the only versions you build against.
- **The lock** is `contracts.lock`, which records the tag and its commit
  sha. It is the single source of truth for which surface this
  implementation satisfies.
- **The Microcks stack** is a docker-compose stack the `sysspec` CLI
  starts. For you it is the engine that replays every contract operation
  against your running service. `sysspec verify` starts and loads it only
  when you ask for those contract tests (`--rest-endpoint`,
  `--async-endpoint`), which is the one part of `verify` that needs
  Docker; you install nothing else.
- **Strict binding** runs the feature files against your service through
  step definitions you write. Strict means an unbound or pending step fails
  the build, so every sentence in the contract is enforced or the suite is
  red. What strict cannot see is a bound-but-*empty* step, and the
  null-service check in Step 4 exists for exactly that.

## Ground rules

- Never edit specs or features to make the implementation pass. A red suite
  is a finding about the implementation. If a contract looks wrong, stop and
  raise it; contract changes happen in the spec repo, behind its own gates.
- Never weaken verification: no disabling strict mode, no skipping scenarios,
  no exempting scenarios from the null-service check, no editing under
  `.contracts/`. The fetch re-applies read-only at the pinned sha, so local
  edits cannot survive anyway.
- Internals (storage, queue, framework) are your choice, and they stay out
  of the implementation's public documentation for the same reason they are
  absent from the contracts.
- Report results honestly: a failing suite is reported failing, with output.

## Step 1. Interview

Ask before writing code, in one round of questions where possible.

1. **Which service?** It decides every path below.
2. **Which language and framework?** They decide the Cucumber runner and
   the scaffolding.
3. **Where does the implementation live?** A new repository is recommended,
   since the spec repo stays contracts-only, but the user may name a path.
4. **Which event transport?** The mocks emit over WebSocket, but the
   contract does not mandate a transport. Your choice becomes the scheme of
   the `ASYNC_ENDPOINT` in verification (`ws://`, `kafka://`, `mqtt://` or
   `amqp://`, and it must be one the Microcks async runner can point at).
5. **Which storage?** Aggregate state and idempotency records have to live
   somewhere.
6. **Where will it be hosted, and does it deploy from CI yet?** This
   affects the scaffolding (deploy config, PR preview environments) and
   nothing contractual. Any host that serves HTTP and can run the
   service's runtime is valid; per-pull-request preview environments are
   worth having where the host offers them. Record the choice in the
   implementation repo's README.

Do **not** interview about anything the contract already decides: endpoints,
status codes, payload shapes, channel addresses, event semantics. If the
user wants one of those changed, stop, because that is spec repo work
first.

## Step 2. Scaffold and pin

Create the repository, then let the CLI do the three mechanical things.
It is the `sysspec` npm package; pin its version once, in the Taskfile,
and run every command through that pin:

```yaml
version: '3'

vars:
  SYSSPEC: npx -y sysspec@<version>   # the CLI release; Renovate moves it

tasks:
  contracts:fetch:
    desc: Fetch the pinned contract surface into read-only .contracts/
    cmds:
      - '{{.SYSSPEC}} fetch'

  contracts:verify:
    desc: The definition of done - run with the implementation up (see Step 4 for the URLs)
    cmds:
      - >-
        {{.SYSSPEC}} verify
        --base-url {{.BASE_URL}}
        {{if .EVENTS_URL}}--events-url {{.EVENTS_URL}}{{end}}
        {{if .REST_ENDPOINT}}--rest-endpoint {{.REST_ENDPOINT}}{{end}}
        {{if .ASYNC_ENDPOINT}}--async-endpoint {{.ASYNC_ENDPOINT}}{{end}}
        -- npx cucumber-js .contracts/specs/orders/features --require steps/ --format json:.null-results.json
```

Then:

```sh
npx -y sysspec@<version> pin orders --repo <owner>/<specs-repo>
task contracts:fetch
```

`sysspec pin` finds the newest `orders/v<x.y.z>` tag (`orders@5.0.0` pins
a named one), writes `contracts.lock` with the tag and the commit it
names, and gitignores `.contracts/`. `sysspec fetch` checks out
`specs/orders` and `mocks/` at that *commit* - a tag cut again cannot
change what you build against - and write-protects the specs. Never write
the lock or the checkout by hand.

The contracts land under `.contracts/specs/orders/`:

- `contracts/openapi.v<N>.yaml` holds the synchronous interface of one
  major, its paths (under `/v<N>`), status codes and schemas
- `contracts/asyncapi.v<N>.yaml` holds the events produced and consumed,
  their channels, envelopes and payloads
- `contracts/datacontract*.v<N>.yaml` holds the data products the service
  must expose
- `features/*.feature` holds the acceptance criteria, and every scenario
  must pass, bound. Each is tagged `@operation:<id>` with the operations
  it exercises, which is also how you name the handler for each

A service may keep more than one major of a contract live at once; an
implementation serves every file that is there.

In interactive sessions, where this repository's `.mcp.json` has a
`sysspec` server, also use its tools to explore (the plugin brings
skills, not a server). `sysspec pin` writes that file: the server reads
the fetch under `.contracts/specs`, so it answers for the pinned release
of this one service. `get_system` says so under `serving`, and every
answer leads with `pinned_view`. That view cannot see the rest of the
system: a `trace_channel` or `impact` that lists no consumers there
means "not visible from a fetch", never "safe to change". For who else
uses something, and who to talk to, ask the suite itself - its hosted
endpoint where it has one - and check its `get_system` `serving` for
the commit it answers from, which may be ahead of your pin.
`list_services()`, `get_service("orders")`,
`get_acceptance_criteria("orders", names_only=true)` for the scenario index
(then one scenario at a time), `get_operation("orders", operation_id=...)`
for a handler's request and responses and `get_message_schema("orders",
"order_placed_v2")` will tell you what exists. `validate_payload` checks a
fixture or a captured event against its schema. If the MCP server is not
available, nothing is lost: the fetched files under `.contracts/` are the
same pinned surface, so read those. Everything you build and everything
CI runs still resolves against the fetched files, never a remembered
copy.

## Step 3. Build

Read the specs and features before scaffolding; generate or hand-write from
the contract files. Internals are free; the surface is not.

The example files under `.contracts/mocks/` are not only mock fixtures:
the contract test replays each REST example against your real service and
expects the example's exact response status. An example that fetches a
well-known id expecting 200 means your implementation must hold that
state, so seed the example fixtures at startup (idempotently, behind an env
switch if you like) or the contract test can never pass against a real
service.

Start from what the specs already decide rather than from a blank file.
`sysspec outline operations` lists every operation of the pinned contracts
with the scenarios that answer for it and their sentences: one handler per
operation and one step definition per distinct sentence is the whole of
what you owe, so generate those stubs from it in your stack and fill them
in. `sysspec outline http --out http/contract.http` writes a request per
HTTP operation to try the running service by hand; hold it with `--check`
in CI so it never drifts from the contract.

If the service declares service level objectives (`get_service` lists
them as `slos`; the files are `.contracts/specs/<service>/slos/*.yaml`,
OpenSLO), they are requirements too: alarm on each objective and report
against it in whatever your platform measures. The objective is the spec's
to set; a target you cannot meet is a finding to report, never a number to
loosen.

Bind the feature files **in place**, so the spec repo keeps the sentences
and you own the glue. Do not copy or paraphrase them into your repo. With
cucumber-js (strict by default since v7):

```sh
npx cucumber-js .contracts/specs/orders/features --require steps/
```

and each step definition maps a contract sentence onto the running service:

```js
Then('the order status is {string}', async function (status) {
  const order = await this.api.get(`/orders/${this.orderId}`);
  assert.equal(order.status, status);
});
```

Other runners take the external path the same way: Cucumber-JVM
`@CucumberOptions(features = ".contracts/...")`, pytest-bdd
`scenarios(".contracts/...")`, Reqnroll linked feature files. Whatever the
runner, strict mode stays on, because an unbound scenario is a contract
obligation silently dropped.

## Step 4. Verify (the definition of done)

Start your implementation, then:

```sh
task contracts:verify \
  BASE_URL=http://localhost:3000 \
  EVENTS_URL=ws://localhost:3001/events \
  REST_ENDPOINT=http://host.docker.internal:3000 \
  ASYNC_ENDPOINT=ws://host.docker.internal:3001/events
```

The suite command after `--` is yours; `sysspec verify` runs it twice,
once through a recording proxy in front of `--base-url` and once against
the null service, so it must read `BASE_URL` (never a hard-coded address)
and write cucumber JSON to `.null-results.json` (`$SYSSPEC_RESULTS`).

The proxy holds every exchange to the contract and writes the run record
(`.sysspec/run-record.json`). It hears events at `EVENTS_URL`, a WebSocket
base your machine can reach, one socket per send operation at
`<url>/<operation>`. On another transport, have whatever observes the
event report it: `POST $SYSSPEC_EVIDENCE_URL/published` with
`{ "operation", "payload" }`. When a step delivers a message to your
service (a `receive` operation), it reports that to
`$SYSSPEC_EVIDENCE_URL/delivered` the same way. `REST_ENDPOINT` and
`ASYNC_ENDPOINT` are optional: leave them out and the mock examples are
not replayed, so you need not seed their state.

Two views of the same running service, and mixing them up is the classic
failure: `BASE_URL` is how *your machine* reaches it (the feature suite and
schemathesis run on the host); `REST_ENDPOINT`/`ASYNC_ENDPOINT` are how the
*Microcks containers* reach it. `localhost` inside a container is the
container, so a service on the host is `host.docker.internal`, and the
`ASYNC_ENDPOINT` scheme is your chosen transport from the interview. For a
WebSocket endpoint the CLI appends `/<operation>` for each send
operation's test (`.../events/publish_order_placed_v2`, ...), so each operation
is validated on its own path. Either serve each channel at a path naming
its operation or channel address, or ignore the path and send everything.
Broker endpoints (`kafka://`, `mqtt://`, `amqp://`) are used verbatim, so
the topic in the endpoint is the subscription, and one shared topic for an
aggregate's lifecycle events is a legitimate topology (ordering is per
aggregate id; the channel split is logical, not physical). Note the
trade-off: on a shared topic every test window sees every event type, so
per-operation segregation needs per-channel topics or a filtered view to
point the test at.

What each check proves, in order:

1. **Contract tests** (only with `REST_ENDPOINT`/`ASYNC_ENDPOINT`).
   Microcks replays the mock examples against your service and validates
   the real responses and emitted events against the schemas. (This
   starts the Microcks stack; `sysspec mocks down` stops it.)
2. **The bound feature suite, through the recording proxy.** Every
   acceptance scenario passes against the running service, strict, with
   no unbound steps, and every exchange is held to the contract as it
   passes.
3. **Evidence.** The run record must show every documented response
   returned to a scenario, every published event seen and every received
   message delivered, with no exchange that broke the contract. A response
   no scenario reaches is a finding about the spec (a missing scenario, or
   a response that cannot happen): report it, do not fake the call.
4. **The negative control.** The same suite is replayed against
   a null service the CLI serves, which answers `200 {}` to every request
   and emits no events (event awaits just time out). Red unless **zero**
   scenarios pass, naming any that do. Green against your real service
   means nothing unless the suite is also fully red against a service that
   does nothing. Strict mode catches unbound steps, and this catches
   bound-but-empty ones. A named scenario is either a hollow binding (fix
   the glue) or a scenario that genuinely asserts nothing beyond a 200,
   which is a spec finding to raise rather than a gate to exempt. The
   response is deliberately a plausible 200 rather than an error so that
   status-code-only bindings are flagged too. This proves the suite is
   falsifiable, meaning every scenario *can* fail, not that its assertions
   are deep.
5. **Schema fuzz** (`schemathesis`). Declared-but-unexampled paths still
   honour the schemas.

Every check runs even when an earlier one is red, and the last lines say
which passed. Loop on red until every one is green. Green means the repo demonstrably
satisfies the surface named in `contracts.lock`. That is the claim the
lock makes, and this is the command that backs it.

## Step 5. Wire the implementation's CI

Recreate exactly that loop in the pipeline: mise-action →
`task contracts:fetch` → start the implementation → `task contracts:verify`
(with the endpoint URLs for the CI network) → teardown. Everything resolves against `.contracts/`, so CI verifies exactly
the surface the lock names, leaving one definition of "correct" and no room
for drift.

## Step 6. Stay in sync

The spec repo never pushes work at implementations; they pull. When a merge
publishes a new `<service>/v<version>` tag, Renovate opens a PR here bumping
`contracts.lock`, and CI runs the Step 5 gates against the new pin:

- **Green**, which is typical for additive minors, auto-merges the bump.
  The repo now records that it satisfies the new surface, with no human and
  no agent involved.
- **Red, or a major bump**, means the gates have proven code changes are
  needed, and only then does an agent wake to converge the implementation
  on the same branch, with the failing checks as its scope.

Copy in the `renovate.json` and `contract-converge.yml` templates bundled
beside this skill, substitute `__SERVICE__`, `__SPECS_REPO__` and
`__SYSSPEC__` (the pinned CLI command from your Taskfile), and see
their headers for the one-time repository settings. The converge workflow
runs `sysspec pin --check` (the lock's sha is still the commit its tag
names) and then the same `task contracts:fetch` and
`task contracts:verify`, so nothing new exists only in CI.

## Done when

- [ ] `contracts.lock`, written by `sysspec pin`, pins the intended release tag
- [ ] `task contracts:fetch` produces a read-only `.contracts/` (gitignored)
- [ ] every feature file scenario is bound, strict, with no pending steps
- [ ] the suite is falsifiable, with zero scenarios passing against the
      null service
- [ ] `task contracts:verify` is green against the running implementation
- [ ] CI runs fetch + verify on every push
- [ ] `renovate.json` + `contract-converge.yml` installed with the
      placeholders substituted and the one-time settings from their headers

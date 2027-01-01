---
name: implement-service
description: Build the real implementation of a service whose specs are released, in its own repository - pin a release in contracts.lock, bind the feature files, and prove it with sysspec verify. Use when asked to implement, build or code one of the suite's services or its API for real, to take its contracts to production, to start an implementation from a stack template, to make a failing verification pass, or to bring an implementation up to a new release of its contract.
---

# Implement a service

You are building a real service whose behaviour is already decided: the
contracts in the spec repo say what it must do; you choose how. This skill
covers the whole journey, from what to ask through what to create to the
exact commands that prove you are done. Examples use a service called
`orders` and a spec repo called `<owner>/<specs-repo>`; substitute your own.

What you end up with is a **new repository**, separate from the spec
repo:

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

`pinning.md` beside the `sysspec` skill says what a contract surface, a
release tag and the lock are, and how a repository pins, fetches and
stays in step. Two more terms are this skill's:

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
  null-service check in step 4 exists for exactly that.

## When to use it

- A service with a released contract is to be built, on any stack.
- An implementation's verification is red, or a new release of its
  contract has arrived.

The service must be released: a `draft` cannot be pinned, and a
`deprecated` one is built on only with the user's say-so. If the specs
are not written or not approved yet, that is `author-service` first.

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

## Steps

### 1. Interview

Ask before writing code, in one round of questions where possible.

1. **Which service?** It decides every path below.
2. **Which language and framework, and is there a stack template for
   them?** They decide the Cucumber runner and the scaffolding. With a
   template, read [From a stack template](#from-a-stack-template) before
   step 2.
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
user wants one of those changed, stop: that is a change to the specs,
made in the spec repo with `author-service`, before anything is built.

### 2. Scaffold and pin

Create the repository, then let the CLI do the mechanical things. Pin its
version once, in the Taskfile, and run every command through that pin:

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
    desc: The definition of done - run with the implementation up (see step 4 for the URLs)
    cmds:
      - >-
        {{.SYSSPEC}} verify
        --base-url {{.BASE_URL}}
        {{if .EVENTS_URL}}--events-url {{.EVENTS_URL}}{{end}}
        {{if .REST_ENDPOINT}}--rest-endpoint {{.REST_ENDPOINT}}{{end}}
        {{if .ASYNC_ENDPOINT}}--async-endpoint {{.ASYNC_ENDPOINT}}{{end}}
        -- npx cucumber-js .contracts/specs/orders/features --require steps/ --format json:.null-results.json
```

Then pin and fetch, as `pinning.md` says:

```sh
npx -y sysspec@<version> pin orders --repo <owner>/<specs-repo>
task contracts:fetch
```

The contracts land under `.contracts/specs/orders/`. Every feature
scenario there must pass, bound; each is tagged `@operation:<id>` with
the operations it exercises, which is also how you name the handler for
each. An implementation serves every major that is there.

Read the pinned surface as the `sysspec` skill says, through the tools
`sysspec pin` wired or the fetched files: `get_service("orders")`,
`get_acceptance_criteria("orders", names_only=true)` for the scenario
index (then one scenario at a time), `get_operation("orders",
operation_id=...)` for a handler's request and responses and
`get_message_schema("orders", "order_placed_v2")`. From a pin the tools
see this one service: `pinning.md` says where to ask about the rest.

### 3. Build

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

### 4. Verify (the definition of done)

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

<!-- generated:verify-checks:start - task site:reference -->

1. **Contract tests.** Only when asked for, with `--rest-endpoint` or `--async-endpoint`: the Microcks stack replays the mock examples against the implementation and holds what comes back to the schemas. It is the one check that needs Docker, and those two addresses are how the Microcks containers reach the implementation (`host.docker.internal`, not `localhost`).
2. **The bound feature suite, through the recording proxy.** The suite command runs with `BASE_URL` set to a proxy in front of the implementation: every pinned scenario, strict. The proxy holds each exchange to the contract as it passes and writes the run record.
3. **Evidence.** The run record must show every response the contract documents returned to a scenario, every event it says is published seen, and every message it says is received delivered. A scenario that names a response without reaching it fails here. What red looks like and how to fix it: https://sysspec.dev/gates/evidence-check/
4. **Data contract rows.** With `--rows <table>=<file>`, the rows the implementation holds once the suite has run are held to the data contract: columns, types, allowed values and keys. Without it, a service that has a data contract is told that nothing looked at its tables.
5. **The null service.** The same suite, replayed against a service that answers `200 {}` to everything and publishes nothing, must fail entirely. Strict binding catches a step with no code behind it; this catches a step whose code checks nothing. What red looks like and how to fix it: https://sysspec.dev/gates/null-run/
6. **Schema fuzz.** For a service with an OpenAPI contract, generated requests check that paths no example covers still answer as the schemas say.

<!-- generated:verify-checks:end - task site:reference -->

That list is written from the file the suite's catalog and sysspec's
documentation show, so all three say the same. What it leaves to you:

- **Contract tests** start the Microcks stack; `sysspec mocks down` stops
  it.
- **Evidence:** a response no scenario reaches is a finding about the
  spec (a missing scenario, or a response that cannot happen). Report
  it; do not fake the call.
- **The null service:** a scenario it names is either a hollow binding
  (fix the glue) or a scenario that asserts nothing beyond a 200, which
  is a spec finding to raise, never a gate to exempt. Event awaits just
  time out there. It proves the suite is falsifiable, meaning every
  scenario *can* fail, not that its assertions are deep.

Every check runs even when an earlier one is red. The run ends with a
table of which passed and one verdict line (`sysspec verify: ok - ...` or
`sysspec verify: REFUSED - N of M checks failed ...`); each check that is
a gate of its own ends with its verdict and a link to a page that says
how to fix it. Loop on red until every one is green. Green means the repo demonstrably
satisfies the surface named in `contracts.lock`. That is the claim the
lock makes, and this is the command that backs it.

### 5. Wire the implementation's CI

Recreate exactly that loop in the pipeline: mise-action →
`task contracts:fetch` → start the implementation → `task contracts:verify`
(with the endpoint URLs for the CI network) → teardown. Everything
resolves against `.contracts/`, so CI verifies exactly the surface the
lock names.

### 6. Stay in sync

The spec repo never pushes work at implementations; they pull, as
`pinning.md` sets out: Renovate bumps `contracts.lock` when a release is
tagged, a green bump auto-merges, and a red one or a major wakes an agent
with the failing checks as its scope. Copy in the `renovate.json` and
`contract-converge.yml` templates bundled beside this skill
(`templates/`), substitute `__SERVICE__`, `__SPECS_REPO__` and
`__SYSSPEC__` (the pinned CLI command from your Taskfile), and see their
headers for the one-time repository settings. In the converge workflow's
gates step, start the implementation as your `ci.yml` does.

## From a stack template

A stack template is a repository an API is made from: the router, the
harness, the gates and the deployment of one platform, already built, so
that only the business logic the specs describe is left to write. Every
template offers the same commands under the same names (`ci`, `check`,
`dev`, `mock`, `generate`, `scaffold`, `features`, `acceptance`,
`deploy`), keeps its specs in the same places and the same dialect
(`specs/contracts/`, `specs/features/`), and writes a record of a
feature run. `sysspec template check --dir .` holds a repository to
that.

Made from one, the repository already has most of steps 2, 3 and 5: do
not write a Taskfile, a runner or a pipeline by hand, and do not
restructure what the template built.

- **How to build is the template's.** Follow its `AGENTS.md` and its own
  skills; they know its skeleton and its gates. `task ci` there is its
  definition of done.
- **What to build is still the pinned release.** The ground rules above
  hold: the specs are never edited to make the implementation pass.
- **The template takes the pin itself.** It reads its requirement from
  `specs/`, and with a `contracts.lock` that folder is the pinned
  release. Where `task --list` has `spec:pin`, step 2 is one command,
  and nothing is copied by hand:

  ```sh
  task spec:pin -- orders --repo <owner>/<specs-repo>   # orders@5.4.0 names a release
  ```

  It writes the lock as `sysspec pin` does, takes a spec that was
  committed out of git, and fetches the release into `.contracts/` and
  `specs/`, read-only. `task spec:pin:check` is then a gate of `task ci`,
  every task fetches a pin that has moved, and the template's
  compatibility gates are skipped: versions are held in the spec repo.
  When a release follows, `task spec:pin` moves the pin.
- **A template gate that refuses the pinned release is a finding.** The
  template's lint and service-level rules still run on it. One that
  fails means the suite and the template disagree on a rule, or the
  release asks for something that stack does not do. Tell the user
  which rule and which file; never edit the copy or relax the rule.
- **A template without `spec:pin`** is an older one: pin and fetch as in
  step 2, bring `.contracts/specs/<service>/` into `specs/` with `cp -R`,
  never by typing, and hold it with `diff -r` in CI. Tell the user the
  copy exists.
- **Step 4 still applies** where the template can run its feature suite
  against an address you give it: `sysspec verify` adds the evidence
  check and the null service to the template's own run. Where it cannot,
  say so to the user; the template's `task ci` is then the proof there
  is.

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

## Hand over

| When | The skill |
| --- | --- |
| a contract or a scenario looks wrong, or the user wants the behaviour changed | `author-service`, in the spec repo; nothing is built until that change is released |
| the service is not in the suite yet | `shape-suite`, then `author-service` |
| something that uses the service is to be built: a UI, a client | `consume-service` |
| a question about the rest of the system: who consumes this, who to talk to | `sysspec`, asked of the suite itself |

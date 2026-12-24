---
title: Gates and CI
description: task ci is the definition of green, identical locally and in CI, with faster tiers in the git hooks.
---

Everything runs through [Task](https://taskfile.dev). If a command is not a
`task`, it is not part of the workflow. The checks are identical locally
and in CI, in two tiers, and neither needs Docker:

| Tier | When | What it runs |
| --- | --- | --- |
| `task check:fast` | before each commit (the pre-commit hook) | the lints over what changed, and the diff gates |
| `task ci` | in CI, before each push (the pre-push hook runs `task check`, the same checks), and whenever you want the whole answer | every lint, the diff gates, `CODEOWNERS`, the catalog built and checked, and the mocks served by sysspec |

`task ci:microcks` is not part of green. It loads the same mock example
files into the Microcks stack, has Microcks contract-test them and runs
the example suite against it: a second engine's word, for a suite that
wants it. It needs a running Docker daemon; to run it in CI, add
`microcks` to the matrix in `.github/workflows/ci.yml`.

What a tier runs is said by the CLI, not by the Taskfile: `task check:fast`
is `sysspec ci --before commit`, `task check` is
`sysspec ci --before push` and `task ci` is `sysspec ci`. A check that a
later sysspec gains is therefore run by a suite when its version pin
moves, with nothing to copy. `task ci -- --dry-run` prints the commands
a tier runs, and they mean the same without Task: `sysspec lint` is
every lint and `sysspec check` is the three diff gates, each running all
of its parts whatever the first finds.

```bash
task ci
```

In a spec repo it composes, in order:

| Task | What it enforces |
| --- | --- |
| [`lint:specs`](/gates/lint-specs/) | Spectral over the OpenAPI/AsyncAPI contracts, house naming rules included |
| [`lint:features`](/gates/lint-features/) | gherkin-lint over the acceptance criteria |
| [`lint:datacontracts`](/gates/lint-datacontracts/) | the ODCS 3.2 JSON Schema (vendored, strict), then datacontract-cli, then Spectral for naming |
| [`lint:manifest`](/gates/lint-manifest/) | manifests ⇄ contracts ⇄ spec graph consistency, and the dialect - a contract is `contracts/<kind>.v<N>.yaml` of major N, its paths start `/v<N>`, its `operationId`s end `_v<N>`, a message and its operations end `_v<M>` of the event's type, an ODCS `id` ends `-v<N>`, every operation has a scenario tagged `@operation:<id>` and every tag names an operation; also semver versions, feature references resolve to real messages and channels, `specs/system.yaml` is complete when present, and with a `specs/teams.yaml` every service's `owner` is a declared team that says how it is reached, every client's (`client.yaml`) operations, channels and data contracts are ones a service declares and its journeys are listed and tagged, every channel a service consumes is one a service produces or a declared external system (`external.yaml`) sends, with a `specs/domains.yaml` every service's `domain` is a declared domain owned by a team, and where a domain has a `specs/concepts/<domain>.yaml` its pointers resolve and every rule has a scenario tagged `@rule:<id>` |
| [`check:version`](/gates/check-version/) | any gated artifact change bumps its manifest version *and* the service's top-level version; artifact major ⇒ service major; a `status: draft` service is left alone until it is published |
| [`check:compat`](/gates/check-compat/) | breaking contract changes carry major bumps (artifact and service); a changed or removed scenario is existing behaviour changed and takes at least a minor |
| [`check:intent`](/gates/check-intent/) | every schema element added to a contract is named in the service's feature files, with no escape hatch; ODCS columns and enum values included |
| `catalog:build` | the catalog builds, from the source that ships with the pinned sysspec |
| [`catalog:diagrams`](/gates/catalog-diagrams/) | every mermaid diagram the catalog draws parses |
| [`catalog:check`](/gates/site-check/) | the built catalog holds up in a browser: links and anchors resolve, no sideways scroll on a phone, no console error, no request to another host, no page over its weight budget, accessible in both themes. Every link is checked; in the browser a kind of page with more than eight pages is held by its largest (`task docs:check ALL=1` loads every page) |
| [`mocks:parity`](/gates/mocks-test/) | the mock example files answer as the contracts say, served by the CLI itself: every HTTP example and every event, with no Docker |
| [`contract:test` / `mocks:test`](/gates/mocks-test/) | only in `task ci:microcks`: the Microcks stack loads the examples, contract-tests them and answers that example suite (needs a running Docker daemon) |

Scope most tasks with `SERVICE=<name>` (or several, `SERVICE=a,b`), and
the lints to what differs from the base with `CHANGED=true`; the flags
behind them are in [scoping a run](/cli/#scoping-a-run). A task that
wraps one command passes on whatever follows `--`:
`task lint:specs -- --domain sales`.

The catalog's tasks were `docs:*` (`docs:generate`, `docs:build`,
`docs:diagrams`, `docs:check`, `docs:serve`, and the CI group `ci:docs`).
A suite scaffolded today answers to those names too; one scaffolded
before the rename has only them, and they keep working there.

Five gates run in the repositories that pin a release, not in a spec
repo's `task ci`. They say what they found in the same way, take
`--format json`, and each has a page:

| Gate | It refuses when |
| --- | --- |
| [`sysspec verify`](/gates/verify/) | any check a repository owes the release it pins is red |
| [`sysspec evidence check`](/gates/evidence-check/) | the run record does not show every exchange valid and every documented response, event and message reached |
| [`sysspec null run`](/gates/null-run/) | a scenario passes against a service that answers `200 {}` |
| [`sysspec pin --check`](/gates/pin-check/) | the lock's sha is not the commit its release tag names |
| [`sysspec template check`](/gates/template-check/) | a stack template does not offer what [the template protocol](/template-protocol/) says every template offers |

## Every task in a scaffolded suite

Run `task` to list them; this is that list, written from the scaffold's
own Taskfile.

<!-- generated:scaffold-tasks:start - task site:reference -->

| Task | What it does |
| --- | --- |
| `task setup` | One-shot onboarding - install the pinned toolchain and the git hooks (pre-commit, pre-push) |
| `task ci` | Full verification - identical locally and in CI |
| `task ci:gates` | CI group - the lints, the diff gates and CODEOWNERS |
| `task ci:catalog` | CI group - the catalog, its diagrams and the site check (ALL=1 loads every page, not one of each kind) |
| `task ci:mocks` | CI group - the mock example files answer as the contracts say, served by sysspec (no Docker) |
| `task ci:microcks` | The same examples on the Microcks stack, and Microcks' own contract test of them (needs Docker) |
| `task check:fast` | Pre-commit tier - the lints over what changed, and the diff gates |
| `task check` | Pre-push tier - the checks ci runs |
| `task base` | Fetch the base the diff gates compare against - once, however many gates run |
| `task add` | One more service, client, team, domain or concepts file - task add -- service orders --http --events (task add -- --help lists the flags) |
| `task import` | Bring in a contract that already has callers, as it stands - task import -- openapi ../api/openapi.yaml --service orders |
| `task baseline` | What the contracts that were brought in still owe - task baseline, and task baseline -- prune to take out what has been paid |
| `task list` | What the suite has, as a table - task list, or task list -- channels (also clients, domains, teams, operations, concepts) |
| `task impact` | Who and what a change to one thing would reach - task impact -- --service orders --message order_placed_v2 (task change asks it of the change in front of you) |
| `task trace` | Who produces a channel, who listens and who to talk to - task trace -- orders.placed.v2 |
| `task tool` | Any tool of the MCP server, at a terminal - task tool lists them, task tool -- get_service --service orders runs one |
| `task release:plan` | What merging this commit would release - a &lt;service>/v&lt;version> tag for each service whose version no tag names yet (the release-tags workflow makes them; task release:plan -- --remote origin asks the remote) |
| `task bump` | Write the version bumps a spec change owes - a minor, or task bump -- --level patch; a breaking change is refused and belongs in a new major file |
| `task change` | What the working tree would do if it merged - what changes, whether the gates allow it, who it reaches (task change -- --format json) |
| `task check:gates` | The diff gates together - version, compat and intent (scope with SERVICE=&lt;name,...>) |
| `task check:version` | Gated artifacts must bump their manifest versions when they change |
| `task check:compat` | Breaking contract changes must carry a major version bump |
| `task check:intent` | Added schema elements must be named in the service's features |
| `task codeowners` | Write CODEOWNERS from who owns what in the manifests - each owner as the GitHub team specs/teams.yaml names for it |
| `task check:codeowners` | CODEOWNERS is what the manifests say (passes until task codeowners has written one) |
| `task check:teams` | Members declared in specs/teams.yaml are the members of the GitHub teams it names (needs GH_TOKEN; not in ci - run it on a schedule) |
| `task lint` | Lint specs, features, data contracts and manifests (scope with SERVICE=&lt;name,...>, or CHANGED=true for what differs from the base) |
| `task lint:specs` | Spectral over the OpenAPI and AsyncAPI contracts |
| `task lint:features` | gherkin-lint over the acceptance criteria |
| `task lint:datacontracts` | ODCS schema, datacontract-cli and Spectral over the data contracts |
| `task lint:manifest` | Manifests against contracts and the spec graph |
| `task catalog:data` | Write the spec data the catalog renders from |
| `task catalog:diagrams` | Every mermaid diagram the catalog draws must parse (mermaid-cli) |
| `task catalog:build` | Build the catalog into ./site, from the source that ships with the pinned sysspec (task catalog:build -- --help for its flags) |
| `task catalog:check` | The built catalog holds up in a browser - links, phones, both themes, accessibility, no request to another host (ALL=1 loads every page, not one of each kind) |
| `task catalog:serve` | Serve the catalog on this machine with live reload (run it again after a spec changes) |
| `task mocks:up` | Start the Microcks stack |
| `task mocks:down` | Stop the Microcks stack |
| `task mocks:load` | Load every service's contracts and examples into Microcks (scope with SERVICE=) |
| `task mocks:serve` | Serve the mocks straight from the specs and examples, no Docker (PORT=, HOST=) |
| `task mocks:bundle` | Bake the mocks into a bundle a Worker or other runtime can serve (OUT=) |
| `task mocks:parity` | The mock example files answer as the contracts say, served by sysspec - the example suite the Microcks stack is held to (no Docker) |
| `task mocks:watch` | Watch a mock event channel (CHANNEL=&lt;Title>/&lt;version>/&lt;operation>) |
| `task contract:test` | Hold a real implementation (REST_ENDPOINT/ASYNC_ENDPOINT) - or, with no overrides, the mocks - to the contracts |
| `task mocks:test` | Smoke-test the HTTP and event mocks against the example files |
| `task null:run` | The null service check - run a bound feature suite against a service that answers 200 &#123;} to everything; red unless every scenario fails (task null:run RESULTS=&lt;file> -- &lt;suite cmd>) |

<!-- generated:scaffold-tasks:end - task site:reference -->

## A red gate is information

Gated artifacts are the spec of record. Never edit one to make an
implementation, a check, or a test pass; that direction is a finding, not
a fix. Changing one deliberately is a versioned act with its
own gates ([the model](/model/) walks through it).

Every check and lint says what it found the same way: each finding as
`<file>:<line>: <message>  [<rule>]`, a link to the gate's page, and a
last line that is the verdict. In GitHub Actions each finding is also
marked on its line of the pull request and the verdict is in the job
summary, with nothing to turn on; `--format json` gives a script the
same findings as data. [What a check says](/cli/#what-a-check-says) has
the format and the document.

## What a change reaches, before it merges

The gates say whether a change is allowed. `task change` (`sysspec
change`) says what it does:

```bash
task change
```

- **The verdict**: allowed, or refused and by which of `check:version`,
  `check:compat` and `check:intent`, with what each said. The gates are
  run as they are; the report decides nothing of its own.
- **What changes**, in a reader's terms and not as lines of YAML: the
  operations, responses, fields, messages, columns and scenarios that
  came, went or changed, each artifact's version before and after, and
  whether the change is compatible or breaking.
- **Who it reaches**: every service and client that uses what changed,
  the team that owns each and how to reach it, a client's journeys that
  take a changed operation, and what the change asks of each: nothing
  (only additions), a check (something it uses changed) or a change
  (something it uses was removed). Those who use the service and are not
  touched are listed as such.
- **Rules touched**: the business rules whose scenarios were added,
  altered or dropped.

It is a report, not a gate: it exits 0 either way. A pull request gets
it twice. The scaffolded `change` workflow keeps it as one comment on
the pull request, and a catalog built from specs that differ from their
base has a **This change** page with the same content, linked to the
services, channels, clients and teams it names. On the trunk there is no
change, so there is no page. `task change -- --format json` prints the
data both are rendered from.

## Reusable workflows

Scaffolded repos don't copy CI, they reference it. The sysspec repo
publishes reusable GitHub workflows, pinned by floating major tag:

```yaml
uses: hungovercoders/sysspec/.github/workflows/sysspec-ci.yml@v0
```

| Workflow | What it does |
| --- | --- |
| `sysspec-ci.yml` | checkout, pinned toolchain via mise, npm cache, `task ci` (or any `task-command`), with a `timeout-minutes` input |
| `sysspec-pages.yml` | build the catalog and deploy it to GitHub Pages |
| `sysspec-release-tags.yml` | tag each changed service `<service>/v<version>` at the commit given as `ref`. One job asks `sysspec release --dry-run`, at the version your Taskfile pins, what is owed, and holds no write token; a second makes the tags, and runs nothing of the suite's |
| `sysspec-change.yml` | on a pull request, `task change` into the job summary and one comment on the pull request, kept up to date; it reports and never fails a change |
| `sysspec-mcp-image.yml` | build and push a Docker image of the MCP server with your specs: the server your `.mcp.json` pins by default (`sysspec mcp`, or the `sysspec-mcp` package where a suite still pins that), or your own `dockerfile` |

The scaffold's `ci.yml` calls `sysspec-ci.yml` once for each group of
`task ci` (`ci:gates`, `ci:catalog` and `ci:mocks`) as parallel jobs, so a
pull request waits for the slowest group and not for their sum. One
check, `ci green`, passes when every group has: that is the one to
require in branch protection. A suite scaffolded before the groups runs
`task ci` as one job; to move it, take the three `ci:*` tasks and
`.github/workflows/ci.yml` from a fresh scaffold.

The mock checks run up to four contract tests at once (`SYSSPEC_JOBS`
lowers it), each one's output kept together, and reports every contract
that fails.

`sysspec init` wires the first four up for you; updates arrive by moving
the major tag, never by editing your repo. The scaffolded release tagging
runs only after the `ci` workflow succeeds on a push to main, and tags the
commit that went green, so a red main never publishes a contract version.

Every third-party action inside these workflows is pinned to a commit SHA,
each job declares least-privilege `permissions` and a timeout, and inputs
reach shell steps through the environment, never by interpolation.

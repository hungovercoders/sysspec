---
title: Gates and CI
description: task ci is the definition of green, identical locally and in CI, with faster tiers in the git hooks.
---

Everything runs through [Task](https://taskfile.dev). If a command is not a
`task`, it is not part of the workflow. The checks are identical locally
and in CI, and the git hooks run tiers of the same tasks: `task check:fast`
(lint and the diff gates) before each commit, and `task lint check` (adding
the docs build) before each push. The full run is:

```bash
task ci
```

In a spec repo it composes, in order:

| Task | What it enforces |
| --- | --- |
| `lint:specs` | Spectral over the OpenAPI/AsyncAPI contracts, house naming rules included |
| `lint:features` | gherkin-lint over the acceptance criteria |
| `lint:datacontracts` | the ODCS 3.2 JSON Schema (vendored, strict), then datacontract-cli, then Spectral for naming |
| [`lint:manifest`](/gates/lint-manifest/) | manifests ⇄ contracts ⇄ spec graph consistency, and the dialect - a contract is `contracts/<kind>.v<N>.yaml` of major N, its paths start `/v<N>`, its `operationId`s end `_v<N>`, a message and its operations end `_v<M>` of the event's type, an ODCS `id` ends `-v<N>`, every operation has a scenario tagged `@operation:<id>` and every tag names an operation; also semver versions, feature references resolve to real messages and channels, `specs/system.yaml` is complete when present, and with a `specs/teams.yaml` every service's `owner` is a declared team that says how it is reached, every client's (`client.yaml`) operations, channels and data contracts are ones a service declares and its journeys are listed and tagged, every channel a service consumes is one a service produces or a declared external system (`external.yaml`) sends, with a `specs/domains.yaml` every service's `domain` is a declared domain owned by a team, and where a domain has a `specs/concepts/<domain>.yaml` its pointers resolve and every rule has a scenario tagged `@rule:<id>` |
| [`check:version`](/gates/check-version/) | any gated artifact change bumps its manifest version *and* the service's top-level version; artifact major ⇒ service major; a `status: draft` service is left alone until it is published |
| [`check:compat`](/gates/check-compat/) | breaking contract changes carry major bumps (artifact and service); a changed or removed scenario is existing behaviour changed and takes at least a minor |
| [`check:intent`](/gates/check-intent/) | every schema element added to a contract is named in the service's feature files, with no escape hatch; ODCS columns and enum values included |
| `docs:build` | the generated docs site builds `--strict` |
| `docs:diagrams` | every mermaid diagram in the generated site parses |
| `docs:check` | the built site holds up in a browser: links and anchors resolve, no sideways scroll on a phone, no console error, no request to another host, no page over its weight budget, accessible in both themes. Every link is checked; in the browser a kind of page with more than eight pages is held by its largest (`task docs:check ALL=1` loads every page) |
| `contract:test` / `mocks:test` | Microcks mocks load, contract-test, and smoke-test green (needs a running Docker daemon) |
| `mocks:parity` | the mocks the CLI serves itself answer that example suite exactly as the Microcks stack does |

Scope most tasks with `SERVICE=<name>` (or several, `SERVICE=a,b`), and
the lints to what differs from the base with `CHANGED=true`; the flags
behind them are in [scoping a run](/cli/#scoping-a-run).

The falsifiability gate (`sysspec null run`) belongs to the
[implement/consume journeys](/implement-and-consume/) rather than a spec
repo's `task ci`: an implementation's bound suite must fail entirely
against a service that proves nothing before its green means anything.

## Every task in a scaffolded suite

Run `task` to list them; this is that list, written from the scaffold's
own Taskfile.

<!-- generated:scaffold-tasks:start - task site:reference -->

| Task | What it does |
| --- | --- |
| `task setup` | One-shot onboarding - install the pinned toolchain and the git hooks (pre-commit, pre-push) |
| `task ci` | Full verification - identical locally and in CI |
| `task ci:gates` | CI group - the lints and the diff gates |
| `task ci:docs` | CI group - the docs site, its diagrams and the site check |
| `task ci:mocks` | CI group - the mock cycle (needs Docker) |
| `task check:fast` | Pre-commit tier - lint of what changed and the diff gates, without the docs build |
| `task check` | Diff gates and the docs build |
| `task bump` | Write the version bumps a spec change owes - a minor, or task bump -- --level patch; a breaking change is refused and belongs in a new major file |
| `task change` | What the working tree would do if it merged - what changes, whether the gates allow it, who it reaches (task change -- --format json) |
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
| `task docs:generate` | Emit the spec data the docs site renders from |
| `task docs:diagrams` | Every mermaid diagram the docs site renders must parse (mermaid-cli) |
| `task docs:build` | Build the docs site into ./site |
| `task docs:check` | The built docs site holds up in a browser - links, phones, both themes, accessibility, no request to another host (ALL=1 loads every page, not one of each kind) |
| `task docs:serve` | Serve the docs site locally with live reload |
| `task mocks:up` | Start the Microcks mock stack |
| `task mocks:down` | Stop the Microcks mock stack |
| `task mocks:load` | Load every service's contracts and examples into Microcks (scope with SERVICE=) |
| `task mocks:serve` | Serve the mocks straight from the specs and examples, no Docker (PORT=, HOST=) |
| `task mocks:bundle` | Bake the mocks into a bundle a Worker or other runtime can serve (OUT=) |
| `task mocks:parity` | The served mocks must answer the example suite exactly as the Microcks stack does |
| `task mocks:watch` | Watch a mock event channel (CHANNEL=&lt;Title>/&lt;version>/&lt;operation>) |
| `task contract:test` | Hold a real implementation (REST_ENDPOINT/ASYNC_ENDPOINT) - or, with no overrides, the mocks - to the contracts |
| `task mocks:test` | Smoke-test the HTTP and event mocks against the example files |
| `task null:run` | Falsifiability gate - run a bound feature suite against the null service; red unless zero scenarios pass (task null:run RESULTS=&lt;file> -- &lt;suite cmd>) |

<!-- generated:scaffold-tasks:end - task site:reference -->

## A red gate is information

Gated artifacts are the spec of record. Never edit one to make an
implementation, a check, or a test pass; that direction is a finding, not
a fix. Changing one deliberately is a versioned act with its
own gates ([the model](/model/) walks through it).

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
| `sysspec-pages.yml` | build the generated docs site and deploy to GitHub Pages |
| `sysspec-release-tags.yml` | tag each changed service `<service>/v<version>` at the commit given as `ref` |
| `sysspec-change.yml` | on a pull request, `task change` into the job summary and one comment on the pull request, kept up to date; it reports and never fails a change |
| `sysspec-mcp-image.yml` | build and push a Docker image of the MCP server with your specs: the published `sysspec-mcp` at your `.mcp.json` pin by default, or your own `dockerfile` |

The scaffold's `ci.yml` calls `sysspec-ci.yml` once for each group of
`task ci` (`ci:gates`, `ci:docs` and `ci:mocks`) as parallel jobs, so a
pull request waits for the slowest group and not for their sum. One
check, `ci green`, passes when every group has: that is the one to
require in branch protection. A suite scaffolded before the groups runs
`task ci` as one job; to move it, take the three `ci:*` tasks and
`.github/workflows/ci.yml` from a fresh scaffold.

The mock cycle runs up to four contract tests at once (`SYSSPEC_JOBS`
lowers it), each one's output kept together, and reports every contract
that fails.

`sysspec init` wires the first four up for you; updates arrive by moving
the major tag, never by editing your repo. The scaffolded release tagging
runs only after the `ci` workflow succeeds on a push to main, and tags the
commit that went green, so a red main never publishes a contract version.

Every third-party action inside these workflows is pinned to a commit SHA,
each job declares least-privilege `permissions` and a timeout, and inputs
reach shell steps through the environment, never by interpolation.

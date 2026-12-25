# Contributing

This applies to humans and coding agents equally: the checks are the
contract, and they are identical locally and in CI. The git hooks run
tiers of the same tasks: `task check:fast` before each commit (lint, the
version gates, dist freshness) and `task check` before each push (plus
both test suites and the site builds).

This repo is both sysspec (the CLI, the MCP server, the plugin and the workflows) and its living example
(the commerce suite under `specs/`). Contributions here change the product. Adopters running
their own suites never edit this repo; they pin the CLI, the reusable
workflows and the plugin, per the README's "Start your own suite".

## Setup

```sh
task setup   # installs the pinned toolchain (mise) and the git hooks
```

Everything runs through [Task](https://taskfile.dev). If a command is not a
`task`, it is not part of the workflow.

## The one command that matters

```sh
task ci
```

Exactly what CI runs. CI runs it as six parallel jobs, one per `ci:*`
group (`ci:gates`, `ci:cli`, `ci:mcp`, `ci:docs`, `ci:mocks`, `ci:scale`), whose union
is `task ci`; the aggregate `ci green` job is the one check for branch
protection to require.
Add a new gate to one of the groups, never to `ci` directly. It composes,
in order:

| Task | What it enforces |
| --- | --- |
| `check:branch` | branch is `main`, `<user>/gri-<number>-<slug>` (Linear convention), `claude/<slug>` (agent sessions), or `dependabot/...` (Dependabot's updates) |
| `lint:specs` | Spectral over the OpenAPI/AsyncAPI contracts, house naming rules included |
| `lint:features` | gherkin-lint over the acceptance criteria |
| `lint:datacontracts` | the ODCS 3.2 JSON Schema (vendored, strict) over the data contracts, then datacontract-cli, then Spectral for naming |
| `lint:manifest` | manifests ⇄ contracts ⇄ spec graph consistency, and the dialect - a contract is `contracts/<kind>.v<N>.yaml` of major N, its paths start `/v<N>`, its `operationId`s end `_v<N>`, a message and its operations end `_v<M>` of the event's type, an ODCS `id` ends `-v<N>`, every operation has a scenario tagged `@operation:<id>` and every tag names an operation; also `name` matching its directory, a `summary`, one producer per channel, semver versions, feature references resolve to real messages and channels, ODCS relationships resolve to columns that exist, `status` is `draft`, `published` or `deprecated` and a deprecated service carries a `deprecation` note, an `slo` is valid OpenSLO v1 at `slos/<name>.yaml`, about its own service and operations that exist, and `specs/system.yaml` is complete when present. The optional files are held once they exist: `domains.yaml` (every service's `domain` is declared and owned by a team), `teams.yaml` (every `owner` is a declared team that says how it is reached), a `client.yaml` (what it calls, consumes and reads exists; its journeys are listed, versioned and tagged), a consumer's copy of a message (it has not drifted from its producer's) and `concepts/<domain>.yaml` (pointers resolve, and every rule has a scenario tagged `@rule:<id>`) |
| `check:version` | any gated artifact change bumps its manifest version *and* the service's top-level version (upwards only); artifact major ⇒ service major; a moved file carries on from the version it was published at; removing a published artifact ⇒ service major; a `status: draft` service is left alone, and a published one cannot return to draft |
| `check:notices` | the scaffold's copy of the third-party notices generator is the canonical one (`scripts/third-party-notices.mjs`) |
| `check:plugin` | a change to the plugin (`plugin/`: the skills and their manifest, and the marketplace manifest) bumps the plugin version |
| `check:cli` / `check:mcp` | changes under `cli/` / `mcp/` bump that package's version |
| `check:cli:dist` / `check:mcp:dist` | the committed bundles match the source (checked before the tests, which execute them) |
| `test:cli` / `test:mcp` | each package typechecks and its vitest suite passes |
| `catalog:build` | the demo suite's catalog builds `--strict` |
| `catalog:diagrams` | every mermaid diagram the catalog draws parses (mermaid-cli, headless Chromium) |
| `site:build` | the sysspec website (`website/`, the tool's own docs) builds |
| `site:check` | both built sites hold up in a browser: every internal link and anchor resolves, no page scrolls sideways at 390, 768 or 1440 wide, no console error, no request to a host other than the site's own, no page fetching more than its weight budget (1500 KB as served, `--budget-kb`), and no serious accessibility violation (axe, WCAG 2 A and AA) in either theme. Its browser passes run three at a time (`SYSSPEC_SITE_CHECK_JOBS`) |
| `check:terms` | one word for one thing: the names the [glossary](https://sysspec.dev/glossary/) retired (`website/scripts/terms.mjs` lists them) are in no page, message, task or skill |
| `check:loop` | the landing page's loop (change a contract, red `check:intent`, a scenario, green) is run against a fresh scaffold and must print what `website/src/data/loop.json` holds; `task site:loop` writes it again |
| `scale` | a generated suite of 100 services, then of 300 (`cli/test/fixtures/scale-suite.mjs`: every contract kind, teams, domains, clients, concepts, release tags), with the lints, the diff gates, `catalog data`, the catalog build and the MCP server each held to a budget (`cli/test/scale/budgets.json`, shown on the website's "How big a suite can get"). A change that costs more raises its budget in the same pull request and says why |
| `catalog:big` | the catalog built from a generated suite of 24 services across five domains (`cli/test/fixtures/big-suite.mjs`) builds with every link resolving (`FULL=1` runs the whole site check over it, which takes minutes): what the graph, the indexes and the sidebar are held to beyond the four-service demo. `node cli/test/fixtures/big-suite.mjs <dir> [n]` writes the suite to design against |
| `check:commits` | conventional commit messages |
| `check:compat` | breaking contract changes carry major bumps on both artifact and service, checked with oasdiff for OpenAPI, structurally for AsyncAPI (a message a service only receives is read as an input: it may loosen, it may not tighten), and `datacontract breaking` for ODCS; a feature file whose existing scenario changed or went takes at least a minor, and the gate names the scenario and its operations |
| `check:intent` | every schema element added to a contract is named in the service's feature files, with no escape hatch; ODCS columns and enum values included |
| `check:init` | the init scaffold passes its own lint, version, and docs gates |
| `check:conventions` | the gates hold the dialect, not the house's preferences: a suite with other conventions passes them all, and fails the house rules it does not take |
| `check:rules` | the house rules about values each fail on a violation: an identifier that is not a uuid, money that is not an integer |
| `check:example` | the reference implementation (`examples/greeter-service`) satisfies a fresh scaffold: pinned, fetched and held by `verify`, as an implementation repo runs it |
| `check:reference` | the website's generated reference (CLI, MCP tools, scaffold tasks) is what the tool prints today (`task site:reference` writes it again); and every `sysspec` command and flag, `task` and MCP tool or argument that the skills and the scaffold's own docs show in code exists |
| `check:null` | the null service check's self-test: a hollow suite goes red, an honest all-failing one green |
| `check:verify` | `fetch` and `verify` self-test, as a consumer repo runs them: this commit pinned and fetched, a suite that passes against the mocks `verify` serves and fails against the null service, and a suite that checks nothing flagged |
| `check:verify:microcks` | the same self-test with `--microcks`, against the Microcks stack (in the mocks group: needs Docker) |
| `mocks:load` / `contract:test` / `mocks:test` | Microcks mocks load, contract-test, and smoke-test green |
| `mocks:parity` | the served mocks (`mocks serve`, no Docker) answer the same example suite as the Microcks stack |

Scope most tasks with `SERVICE=<name>` (or several, `SERVICE=a,b`), and
the lints to what differs from the base with `CHANGED=true`.

## Changing the specs

Gated artifacts (AsyncAPI, OpenAPI, ODCS data contracts, feature files,
service levels) are the spec of record, the system intent. Never edit one to make an
implementation or a test pass; that direction is a finding, not a fix. When
you do change one deliberately:

1. Run `task bump` (`sysspec bump`): it writes the version each changed
   artifact owes - a minor (`task bump -- --level patch` for a
   clarification) - to
   `specs/<service>/service.yaml`, to the contract's own `info.version`
   and to the mock example files that name it, and moves the service's
   top-level `version:` to match. A breaking change it refuses, and
   writes nothing: a file holds one major, so that change is a new file
   beside the old (`openapi.v6.yaml`), which it names. `check:version`
   and `check:compat` still have the last word.
2. If you added a schema element, name it in a scenario in that service's
   `features/`, or `check:intent` fails; there is deliberately no escape
   hatch. That includes an ODCS column and an ODCS `enum` value, because a
   new allowed value is a new case a consumer has to handle, so it gets a
   sentence like everything else.
3. Conventions (channel naming, payload rules, money, idempotency) live in
   `plugin/skills/sysspec/conventions.md`, the one copy every skill reads. Attribute names and enumerated values are
   `lower_snake_case` everywhere. These are house rules, and they ship
   as the default rulesets (`cli/templates/spectral/house.yaml` for the
   specs, `datacontracts.yaml` for ODCS; neither the JSON Schema nor
   datacontract-cli has a hook for house rules, so Spectral does that
   third). A suite's `.spectral.yaml` extends them as `sysspec:house`,
   takes the stricter `sysspec:house-strict` (problem+json errors, a
   documented 400, closed request bodies), turns single rules off, or
   replaces them; `.spectral-datacontracts.yaml`
   does the same with `sysspec:house-datacontracts`. What the tool needs,
   the dialect, is in `lint:manifest` and is not configurable.
   `check:conventions` keeps a suite with other conventions green.
4. Data contracts are ODCS **3.2** (`apiVersion: v3.2.0`). Declare a
   controlled vocabulary as `enum`, never as a `validValues` quality rule;
   declare foreign keys as `relationships`, which `lint:manifest` resolves
   and the catalog draws; put reader guidance in `context`, which is part
   of the gated artifact rather than a comment. Removing a column or an
   allowed value is breaking and takes a major; adding an allowed value is
   a minor that needs a scenario.

`sysspec check teams` (declared team members against GitHub's) is not
part of `task ci`: it needs a token that can read the organisation, so it
runs on a schedule.

`specs/system.yaml` sits alongside the services and describes the suite
itself, naming its title, its business domain, its event namespace, and
the optional `mcp:` endpoint the specs are served on for anyone who wants
to ask them questions. It is ungated (no version ceremony), but `lint:manifest` holds
it to being complete, and the generated catalog reads it for its title,
annotations and its *Ask these specs* page, so keep it honest.

On merge to main, each changed service is published as a lightweight git tag
`<service>/v<version>`. Implementation and consumer repos pin those tags
via a `contracts.lock` and pull updates through Renovate; see
`plugin/skills/implement-service/SKILL.md` and
`plugin/skills/consume-service/SKILL.md`.
The specs never push work at them.

## Pull requests

One Linear ticket per PR, branch named from the ticket, conventional
commits (`feat:`, `fix:`, `chore:` and so on, which the hooks enforce).
Open PRs as drafts, and keep `task ci` green.

Agent sessions that arrive with a pre-assigned `claude/<slug>` branch may
push it as-is (`check:branch` accepts the prefix); the preferred flow is
still to create the Linear ticket first and push to its generated
`gitBranchName`, linking the ticket from the PR body either way.

## The Claude Code plugin

The plugin is the `plugin/` directory: its manifest
(`plugin/.claude-plugin/plugin.json`) and the five skills. It carries no
MCP server, so an installed plugin never answers about this repository's
example suite; `.claude-plugin/marketplace.json` at the root names
`./plugin` as its source. If a change alters a skill or its bundled
templates, bump the plugin `version` in the same PR (semver:
breaking/feature/fix). `task check:plugin` enforces this, and a test
(`cli/test/plugin.test.ts`) holds the plugin to skills only.

The root `.mcp.json` is this repository's own project configuration, not
part of the plugin: it runs the committed server bundle
(`mcp/dist/stdio.mjs`) over `specs/`, so a server change also means
rebuilding it (`npm run build` in `mcp/`); `task check:mcp:dist` fails
when the bundle is stale. The CLI bundle (`cli/dist/cli.mjs`, which the
Taskfile itself runs) has the same rule via `task check:cli:dist`.

## Releasing sysspec

The CLI (gates, mocks, docs, `init` scaffold) is published to npm as
`sysspec`. `check:cli` forces a new version in `cli/package.json` whenever
`cli/` changes, and `release.yml` releases it one of two ways:

- **On merge.** With the repository variable `RELEASE_ON_MERGE` set to
  `true`, every green `main` whose `cli/package.json` version has no
  `v<version>` tag is released and tagged. Nothing to remember.
- **By hand.** Tag the merge commit `v<version>` and push the tag.

Either way it builds and tests, stages the package via npm trusted
publishing (OIDC, so provenance is attached and no token is stored), and
moves the floating `v<major>` tag that adopter workflows reference. A
staged version goes live when a maintainer approves it:
`npm stage approve <uuid>`, with the uuid from `npm stage list sysspec`
(it does not take `sysspec@<version>`), or on npmjs.com. Product `v*` tags live alongside
the `<service>/v*` contract tags.

One-time setup: publish the first version manually (`npm publish` from
`cli/`, so the package exists), then on npmjs.com add a *trusted
publisher* for `sysspec` pointing at this repository and workflow
`release.yml`.

## Releasing sysspec-mcp

The MCP server (`mcp/`) is published to npm as `sysspec-mcp`, the same
two ways by `mcp-release.yml`: on merge under `RELEASE_ON_MERGE`, whenever
`mcp/package.json` carries a version with no `mcp-v<version>` tag, or by
pushing that tag by hand. Approve the staged version the same way, with the
uuid from `npm stage list sysspec-mcp`.

`SYSSPEC_MCP` in `cli/src/pins.ts` is the version scaffolded repos pin.
Move it only to a version that is live on npm, or every new scaffold's
`.mcp.json` names a package that does not exist.

One-time setup: publish the first version manually (`npm publish` from
`mcp/`, so the package exists), then on npmjs.com add a *trusted
publisher* for `sysspec-mcp` pointing at this repository and workflow
`mcp-release.yml`.

The hosted-URL image needs no release: `mcp-image.yml` republishes
`ghcr.io/hungovercoders/sysspec-mcp` (server + this repo's specs) on
every push to main, and any container host serves it. See
[mcp/README.md](mcp/README.md).

## Licensing

The project is MIT ([LICENSE](LICENSE); copies in `cli/` and `mcp/` ship
with the npm packages). Contributions are accepted under the same terms.

Everything we publish redistributes bundled third-party code, so every
build writes a notices file from the packages the artifact actually
contains — `scripts/third-party-notices.mjs`, driven by the bundle's
esbuild markers (`cli/dist`, `mcp/dist`, committed and covered by the dist
gates) or by the Vite plugin it exports (both Astro sites, written next to
the built site). The scaffold template carries an identical copy of the
script so generated catalogs get the same file; `task check:notices` fails
when the two copies drift. When you add a dependency that reaches a shipped
bundle you need do nothing; when you add one the module graph cannot see
(fonts through CSS, a runtime copied in by an integration) add it to the
build script's `--add` list. The catalog also carries a copy of the MCP
server's browser bundle (`src/lib/spec-tools.mjs`) and does not install
what that inlines, so the MCP build writes the copy's notices beside it
(`spec-tools.NOTICES.txt`) and the catalog's build appends them.

---
title: CLI (sysspec)
description: Gates, lint, docs, mocks, contract testing and the init scaffold, as one npm package.
---

The [`sysspec` package](https://www.npmjs.com/package/sysspec) is the CLI
behind every gate and task. In a scaffolded repo you rarely call it
directly, because every command is wrapped in a `task`, but the surface is:

```text
usage: sysspec <command> <subcommand> [flags]

commands:
  check version|compat|intent|surface   diff-based gates against a base ref
  bump [--level patch|minor|major]       write the version bumps a spec change owes
  lint manifest|specs|features|datacontracts
  docs data|diagrams
  init <dir> --org <reverse-dns> [--system <title>] [--domain <name>]
  mocks up|down|load|test|watch
  contract test
  null run --results <file> -- <suite command>

in the repository of an implementation or a consumer:
  pin <service>[@version] --repo <owner/repo>   write contracts.lock
  fetch                                         the pinned surface, read-only, into .contracts/
  verify --base-url <url> -- <suite command>    the definition of done
  proxy --target <url>                          hold a suite's exchanges to the contract, and record them
  evidence check                                what the recorded run reached

sysspec <command> --help shows a command's flags; sysspec --version its version.
```

Stray arguments are errors: `sysspec lint specs orders` says to use
`--service orders` rather than quietly linting every service. A tool the
command shells out to that is missing from `PATH` (oasdiff, uvx, docker)
produces a one-line setup message, and so does a mock stack that is not
running.

## Commands

### The `check` gates

All four compare the working tree against a base ref (`--base`, default
`$SYSSPEC_BASE`, else `origin/$GITHUB_BASE_REF`, else `origin/main`).

- `check version` fails unless a gated artifact change bumps its manifest
  version *and* the service's top-level version; an artifact major forces a
  service major. Versions only go up (see below).
- `check compat` fails when a breaking contract change does not carry a
  major bump.
- `check intent` requires every schema element added to an OpenAPI/AsyncAPI
  contract to be named in the service's feature files. There is no escape
  hatch, and ODCS columns and enum values count.
- `check surface` requires changes under given paths to bump a named
  version file, which is how the repo enforces its own package and plugin
  version bumps.

| Flag | Applies to | Default |
| --- | --- | --- |
| `--base <ref>` | all four | `$SYSSPEC_BASE`, else `origin/$GITHUB_BASE_REF`, else `origin/main` |
| `--specs-dir <dir>` | all four | `specs` |
| `--service <name>` | `compat`, `intent` | all services |
| `--version-file <file>` | `surface` | required |
| `--json-key <key>` | `surface` | `version` (dotted path into the version file) |
| `--paths <a/,b/>` | `surface` | required, comma-separated path prefixes |
| `--allow-missing-base` | all four | off |

A typo'd or unknown flag is an error, never a silent fall-back to a
default.

When the gates find no merge-base with the base ref, they work out why:

- Not inside a git work tree at all: they fail, since nothing can be
  diffed.
- `HEAD` has no commits yet (the first commit in a new repo): there is
  no history to compare, so they skip.
- The ref exists but shares no history with `HEAD`. The history is cut
  short (a shallow clone) or unrelated, so the gates fail wherever they
  run and suggest `git fetch --unshallow`.
- The ref does not exist. In a fresh repo with no remote yet there is
  honestly nothing to compare, so locally the gates say so and skip. In
  CI (the `CI` environment variable set to anything but `false` or `0`)
  or in a shallow clone, a missing base almost always means it was never
  fetched, so the gates fail rather than pass without checking anything.

Check out with `fetch-depth: 0`, as the reusable workflows do, or pass
`--allow-missing-base` (or set `SYSSPEC_ALLOW_MISSING_BASE=1`) where
skipping really is what you want; it skips in every case above,
saying why.

Without `--base`, the gates diff against `SYSSPEC_BASE` when it is
set, else the pull request's base branch on GitHub Actions
(`origin/$GITHUB_BASE_REF`), else `origin/main`. The scaffolded
Taskfile resolves the base the same way and fetches that branch before
diffing. The reusable `sysspec-ci.yml` sets `SYSSPEC_BASE` to the pull
request's base branch, or on a push to the repository's default branch,
so a repository whose default branch is not `main` works as is. The
workflow's `allow-missing-base` input sets `SYSSPEC_ALLOW_MISSING_BASE`.

Versions only go up. `check version` and `check surface` order versions
the same way: semver precedence when both sides are semver (a
pre-release promoted to its release, `2.0.0-rc.1` to `2.0.0`, is a
bump), otherwise PEP 440-style (`1.2` < `1.3`, `1.2.3rc1` < `1.2.3` <
`1.2.3.post1`). When one side is semver-only (build metadata, or a
pre-release like `1.0.0-SNAPSHOT`), the release numbers decide, then a
release outranks a pre-release; two pre-releases of one release in
different schemes cannot be ranked. `check version` checks the
direction of every declared version, whether or not its file changed:

- A downgrade fails, and so does a version that disappears or is
  replaced by one no rule can rank (`1.2.3` to `dev`, or to an empty
  string).
- The same version respelled (`1.0.0` to `v1.0.0`, `1.2` to `1.2.0`) or
  differing only in build metadata passes on an untouched artifact, but
  it is not the bump a changed artifact (or `check surface`) needs, so
  there it fails.
- Any other change no rule can rank (from `latest` to `nightly`, or
  across schemes as above) is accepted, with a note when it is the bump
  a change relies on.

### `lint`

- `lint specs` runs Spectral over the OpenAPI/AsyncAPI contracts, house
  naming rules included.
- `lint features` runs gherkin-lint over the acceptance criteria.
- `lint datacontracts` runs the vendored ODCS 3.2 JSON Schema and
  datacontract-cli over the ODCS files, plus a Spectral ruleset for the
  naming rules.
- `lint manifest` checks manifests ⇄ contracts ⇄ spec graph consistency,
  semver versions, and that feature references resolve to real messages and
  channels. It also holds the names of
  [a file per live major](/model/#a-file-per-live-major): the file name and
  the major of its version, `/v<N>` paths, `_v<N>` operation ids, `_v<M>`
  messages and their operations, `-v<N>` data contract ids, and that every
  operation has a scenario tagged `@operation:<id>`.

All four take `--specs-dir` (default `specs`) and `--service <name>` to
scope to one service.

### `docs`

- `docs data` emits the spec data the generated docs site renders from.
  Flags: `--specs-dir`, `--site-dir` (default `docs-site`), `--mocks-dir`
  (default `mocks`).
- `docs diagrams` parses every mermaid diagram in the generated site.
  Flags: `--specs-dir`, `--docs-dir` (default `docs`), `--site-dir`.

### `site`

- `site check` holds a built site to what a build cannot tell you. It
  reads the HTML for links and anchors that lead nowhere, then loads every
  page in Chromium: no sideways scroll at 390, 768 or 1440 wide, no
  console error, no request to a host other than the site's own, and no
  serious accessibility violation (axe, WCAG 2 A and AA) in the light or
  the dark theme. Playwright and axe-core are fetched by `npx` at pinned
  versions when they are not already installed.
  Flags: `--dir` (default `site`), `--base` (the path the site is served
  under, default `/`), `--links-only` (no browser).

### `init`

`sysspec init <dir> --org <reverse-dns>` scaffolds a complete spec repo:
starter service, `specs/system.yaml`, Taskfile, mise toolchain, mock stack,
docs site, GitHub workflows and Renovate wiring, green from the first
commit.

| Flag | Default | Effect |
| --- | --- | --- |
| `--org <reverse-dns>` | required | The event-type namespace (`com.acme.greeter.greeted.v1`), recorded in `specs/system.yaml`. |
| `--system <title>` | the org's last label, title-cased | The system's name, used for the generated catalog's title, header and footer. |
| `--domain <name>` | `Examples` | The business domain the system sits in, shown beside its name. |
| `--sysspec-repo <owner/repo>` | `hungovercoders/sysspec` | Points the scaffold's reusable-workflow references at a fork. |

`--system` and `--domain` are what make one catalog recognisably its own
rather than a generic "System specs"; both land in `specs/system.yaml` and
can be edited there afterwards. See [Getting started](/getting-started/).

### `bump`

`sysspec bump` writes the versions `check version` and `check compat` ask
for, so nobody works them out. For every gated artifact changed since
`--base` and not yet bumped it takes a major when the change is breaking
(the same classifiers as `check compat`), otherwise `--level` (default
`minor`), and writes that number to `service.yaml`, to the contract's own
`info.version` (ODCS `version`) and to the mock example files that name
it; the service version takes the largest bump among its artifacts. Only
the version scalars change: comments, quoting and layout stay as they
were. Run it again and it reports nothing to bump. Flags: `--level`,
`--base`, `--specs-dir`, `--mocks-dir`, `--service`.

### `mocks` and `contract test`

`mocks up|down|load|test|watch` orchestrate the Microcks mock stack from
your contracts; `contract test` holds a real implementation (or, with no
endpoint overrides, the mocks themselves) to the contracts.

| Flag | Applies to | Default |
| --- | --- | --- |
| `--compose-file <file>` | `mocks *` | `mocks/docker-compose.yml`, else the bundled stack |
| `--service <name>` | `load`, `test`, `contract test` | all services |
| `--specs-dir` / `--mocks-dir` | `load`, `test`, `contract test` | `specs` / `mocks` |
| `--microcks-url <url>` | `load`, `test`, `contract test` | `http://localhost:8585` |
| `--async-minion-url <url>` | `load`, `test`, `watch` | `http://localhost:8081` |
| `--channel <Title/version/operation>` | `watch` | required |
| `--rest-endpoint` / `--async-endpoint` | `contract test` | the mocks themselves |

### The falsifiability gate (`null run`)

Runs a bound feature suite against a *null service* that proves nothing; the
gate is red unless zero scenarios pass. A suite that goes green against
nothing is hollow, and this catches it.

Everything after `--` in
`null run --results <cucumber-json-file> [--port 9099] [--timeout 300] --
<suite command>` is the suite command, run with the null service listening
on `--port`.

### In an implementation or consumer repo (`pin`, `fetch`, `verify`)

These three run in the repository that builds against a spec repo, not in
the spec repo itself. [contracts.lock and .contracts/](/contracts-lock/)
has the whole loop.

| Command | What it does |
| --- | --- |
| `pin <service>[@version] --repo <owner/repo>` | Writes `contracts.lock`: the newest `<service>/v<x.y.z>` tag, or the one named, and the commit it names. `--repo` also takes a git URL or path, and defaults to the repo the lock already names. Warns when the service is deprecated; a draft has no release tag to pin. |
| `pin --check` | Changes nothing; fails unless the lock's sha is the commit its tag names. |
| `fetch` | Checks out `specs/<service>` and `mocks/` at the pinned commit into `.contracts/` (`--dir`), specs write-protected. `--lock` names another lock file. |
| `verify --base-url <url> [--events-url <ws-url>] -- <suite>` | An implementation: the suite run through the recording proxy, the evidence gate over the run record, the suite against the null service, schemathesis. With `--rest-endpoint` / `--async-endpoint`, the mock examples are replayed against it too. |
| `proxy --target <url>` | Serves the recording proxy on its own (`--port`, default 9098) until interrupted: point any suite's base URL at it. Every exchange is held to the contract and added to the run record (`--record`, default `.sysspec/run-record.json`). `--service-dir specs/<service>` reads a spec repo's own specs instead of the pinned fetch. |
| `evidence check` | Reads the run record: fails unless every exchange was valid, every documented response was returned, every published event was seen and every received message was delivered. |
| `verify --against-mocks -- <suite>` | A consumer: the suite against the pinned mocks, then against the null service. |

The suite command reads `BASE_URL` and writes cucumber JSON to
`$SYSSPEC_RESULTS` (`--results`, default `.null-results.json`); against
mocks it also gets `SYSSPEC_REST_URL` and `SYSSPEC_EVENTS_URL`, and
against an implementation `SYSSPEC_EVIDENCE_URL` (see
[the run record](/contracts-lock/#the-run-record)). Other
`verify` flags: `--null-port` (9099), `--timeout` (300 seconds per suite
run), `--lock`, `--dir`, `--compose-file`, `--microcks-url`, `--async-minion-url`.

## Pinned external tools

The CLI fetches its external linters at pinned versions (Spectral,
gherkin-lint, datacontract-cli and schemathesis via uvx, the AsyncAPI CLI, mermaid-cli), so a
scaffolded repo needs only node and mise. See
[`cli/README.md`](https://github.com/hungovercoders/sysspec/blob/main/cli/README.md)
for the development loop.

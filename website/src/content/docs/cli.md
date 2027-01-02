---
title: CLI (sysspec)
description: Gates, lints, the catalog, mocks, contract testing and the init scaffold, as one npm package.
---

The [`sysspec` package](https://www.npmjs.com/package/sysspec) is the CLI
behind every gate and task. In a scaffolded repo you rarely call it
directly, because every command is wrapped in a `task`, but the surface is:

<!-- generated:cli-usage:start - task site:reference -->

```text
usage: sysspec <command> <subcommand> [flags]

commands:
  ci [gates|catalog|mocks|microcks]     every check of a suite, or one group; --before commit|push for a tier
  check [version|compat|intent]         the diff gates against a base ref: all three, or one
  check surface|teams                   a version bump for changed paths; team members against GitHub's
  lint [manifest|specs|features|datacontracts]   the lints: all four, or one
  codeowners [--check]                  CODEOWNERS, written from who owns what
  bump [--level patch|minor|major]       write the version bumps a spec change owes
  change [--base <ref>] [--format md|json] what a change does, whether the gates allow it, who it reaches
  catalog build|serve|data|diagrams|eject   the catalog: the site generated from the specs
  site check --dir <built site>          links, phones, accessibility, outside requests
  doctor [--format json]                 the tools these commands need, and whether this machine has them
  init <dir> --org <reverse-dns> [--system <title>] [--domain <name>] [--service <name>]
  add service|client|team|domain|concepts <name>   one more of them, in a suite that exists
  import openapi|asyncapi <file> --service <name>   a contract that already exists, brought in as it stands
  baseline [prune]                       what the contracts that were brought in still owe
  list [services|clients|domains|teams|channels|operations|concepts]   what the suite has
  impact --service <name> --message|--operation-id|--column <it>   who and what a change would reach
  trace <channel address>                who produces a channel, who listens, who to talk to
  tool [<name>]                          any of the MCP server's tools, at a terminal
  mcp [--transport stdio|http]           the MCP server, over the suite in the working directory
  release [--dry-run] [--push]           the release tags a commit owes
  mocks up|down|load|test|watch|serve|bundle
  contract test
  null run --results <file> -- <suite command>
  outline operations|http [--service-dir <dir>] what follows from a service's specs
  template check [--dir <dir>] [--peer <dir>]   a stack template against the template protocol

in the repository of an implementation or a consumer:
  pin <service>[@version] --repo <owner/repo>   write contracts.lock
  pin --all --repo <owner/repo>                 the same, for every released service of the suite
  fetch                                         the pinned surface, read-only, into .contracts/
  verify --base-url <url> -- <suite command>    the definition of done
  proxy --base-url <url>                        hold a suite's exchanges to the contract, and record them
  evidence check                                what the recorded run reached

sysspec <command> --help (or sysspec help <command>) shows a command's flags;
sysspec --version its version.

the same word means the same thing on every command:
  --specs-dir <dir>     the specs root (default $SPECS_DIR, else specs)
  --service <name,...>  services of the suite; --service-dir <dir> one
                        service's directory, where there is no suite around it
  --base <ref>          the git ref a change is read against
  --base-url <url>      the implementation under test
  --dir <dir>           the directory the command is about: the built site
                        (site check), the fetch (fetch, verify), a template
  --record <file>       the run record
  --format <text|json>  on a check, a lint, codeowners --check, site check,
                        catalog diagrams, mocks test, contract test,
                        verify, evidence check, null run, pin --check,
                        template check and doctor: json is one document
                        on stdout, for a script

every check and lint ends with one line - sysspec <gate>: ok, REFUSED,
SKIPPED or COULD NOT RUN - and says each finding as
  <file>:<line>: <message>  [<rule>]
In GitHub Actions each finding is also marked on its line of the pull
request, and the verdict is added to the job summary.

exit codes: 0 the command did what it was asked; 1 a check ran and refused
what it found; 2 the command could not run - it was called wrongly, a tool
is not installed, or there was nothing to check against.
```

<!-- generated:cli-usage:end - task site:reference -->

## How the commands are named

`check` and `lint` are families of gates, and what follows is which one:
`check version`, `lint manifest`. With nothing after them they run the
whole family - `sysspec check` is the three diff gates and `sysspec lint`
the four lints - and every member runs whatever the one before it found,
so one run is the whole list. Every other command is a thing and what to
do with it: `site check`, `catalog data`, `mocks serve`, `contract test`.

A flag means the same on every command that takes it:

| Flag | Is always |
| --- | --- |
| `--specs-dir <dir>` | the specs root: `$SPECS_DIR` (the name the MCP server reads) when the flag is not given, else `specs` |
| `--service <name,...>` | services of the suite, by name |
| `--service-dir <dir>` | one service's directory (`specs/orders`), on the commands that otherwise read a pin: `verify`, `proxy`, `evidence check`, `outline` |
| `--base <ref>` | the git ref a change is read against |
| `--base-url <url>` | the implementation under test (`verify`, `proxy`) |
| `--dir <dir>` | the directory the command is about: the built site for `site check`, the fetch for `fetch` and `verify`, the template for `template check` |
| `--record <file>` | the run record |
| `--format <fmt>` | how the answer is written; the default is the one each command's reader wants (`md` for `change`, `json` for `outline`) |

Stray arguments are errors: `sysspec lint specs orders` says to use
`--service orders` rather than quietly linting every service.

### Exit codes

| Code | Means | For example |
| --- | --- | --- |
| 0 | the command did what it was asked | a gate that allows the change; `--help`, `--version` |
| 1 | a check ran and refused what it found | a missing version bump, a lint finding, a failed verify |
| 2 | the command could not run | an unknown flag or command, a service that does not exist, a tool missing from `PATH` (oasdiff, uvx, docker), a Microcks stack that is not running, a base ref that was named and is not there, a diff gate in CI with nothing to diff against |

A script can tell "the change is refused" from "the check is broken" by
the code alone. `sysspec check` and `sysspec lint` answer with the worst
of their parts. A missing tool or stack is a one-line message that says
what to install or start.

### What a check says

Every check and lint says what it found the same way, whichever tool
found it:

```text
  specs/greeter/contracts/asyncapi.v1.yaml:60: (asyncapi) changed but version stayed at 1.0.0  [changed-without-bump]

Bump the version in service.yaml (client.yaml for a journey), or revert. Contracts and feature files are not edited to match implementations.

What this gate checks and how to fix it: https://sysspec.dev/gates/check-version/

sysspec check version: REFUSED - 1 finding
```

- **A finding** is `<file>:<line>: <message>  [<rule>]`. The line is
  there when it is known: a diff gate points at the first changed line
  of the file, a linter at the line it read, a manifest lint at the one
  line that holds the first name its message quotes (and at no line
  where two do). The rule is the linter's
  own name for it (Spectral's, gherkin-lint's) or the gate's.
- **The last line** is the verdict: `sysspec <gate>: ok`, `REFUSED`,
  `SKIPPED` (there was nothing to diff against, and that was allowed)
  or `COULD NOT RUN`, then one line of what was checked or why not.
- **The link** is [the gate's page](/gates-and-ci/): what it checks, what
  red looks like, how to fix it.

`--format json` on any `check`, any `lint`, `codeowners --check`,
`site check`, `catalog diagrams`, `mocks test`, `contract test`, and in
an implementation or consumer repo `verify`, `evidence check`,
`null run`, `pin --check` and `template check`, prints one document on
stdout and what a person would have read on stderr. A suite that
`verify` or `null run` starts prints to stderr too. It is the same document for one gate and for several:

```json
{
  "sysspec": "0.65.29",
  "verdict": "refused",
  "gates": [
    {
      "gate": "check version",
      "verdict": "refused",
      "summary": "1 finding",
      "findings": [
        {
          "file": "specs/greeter/contracts/asyncapi.v1.yaml",
          "line": 60,
          "service": "greeter",
          "rule": "changed-without-bump",
          "message": "specs/greeter/contracts/asyncapi.v1.yaml (asyncapi) changed but version stayed at 1.0.0",
          "detail": null,
          "link": "https://sysspec.dev/gates/check-version/"
        }
      ],
      "link": "https://sysspec.dev/gates/check-version/"
    }
  ]
}
```

`verdict` is `ok`, `refused`, `skipped` or `could_not_run`, for each
gate and, the worst of them, for the run; the exit code is the same as
without the flag. `file`, `line` and `service` are `null` where a
finding is about no one file, line or service. `detail` holds what is
more than a line: the changes behind a breaking change, a tool's own
output.

In GitHub Actions (`GITHUB_ACTIONS=true`) there is nothing to turn on.
Each finding is also written as an annotation, so it shows on its line
in the pull request's files, and each gate's verdict is added to the job
summary with a table of its findings. GitHub shows ten error
annotations a step; the summary and the log have them all.

### Names that changed

These were renamed so that one word means one thing. The old spelling
still works and says what it is now, on standard error; it will be
removed in a later release.

| Was | Is now | Why |
| --- | --- | --- |
| `sysspec docs data`, `sysspec docs diagrams` | `sysspec catalog data`, `sysspec catalog diagrams` | the site generated from the specs is the catalog; "docs" is also this website and your own `docs/` |
| `--site-dir` (on those two) | `--catalog-dir` | as above; `site check --dir` is the built site |
| `site check --base <path>` | `site check --base-path <path>` | `--base` is a git ref everywhere else |
| `proxy --target <url>` | `proxy --base-url <url>` | the same URL is `--base-url` on `verify` |
| `template check --record` | `template check --require-record` | `--record` names a file everywhere else |

## Scoping a run

Every lint, the diff gates (`check version`, `check compat`,
`check intent`), `bump` and `change` take the same scope. A run with
none covers the suite, and is what CI runs.

| Flag | The run covers |
| --- | --- |
| `--service <name,...>` | the services named |
| `--domain <name>` | the services and clients of a domain, by its name or its title |
| `--team <name>` | the services and clients a team owns |
| `--changed` (lints) | the services and clients with a file that differs from the base (`--base`, as the gates read it), their mock examples included |

Given together they narrow each other: `--domain sales --changed` is
what changed in sales. A name that is no service, domain or team is an
error that offers the nearest ones. A scope with nothing in it says so
and exits 0.

`--changed` covers everything when the change is not one service's: a
file of the suite's own (`system.yaml`, `teams.yaml`, `domains.yaml`,
`concepts/`), a ruleset (`.spectral.yaml`, `.spectral-datacontracts.yaml`,
`.gherkin-lintrc`), a service removed, or no base to compare with. The
pre-commit hook (`task check:fast`) lints with it, so a commit to one
service in a suite of hundreds waits for one service's lint; the
pre-push hook and CI lint the whole suite.

A scoped run holds what is the named services' own. What belongs to the
suite - the system, teams, domains and concept files - is held by a full
run alone.

## Commands

### The `check` gates

All four compare the working tree against a base ref (`--base`, default
`$SYSSPEC_BASE`, else `origin/$GITHUB_BASE_REF`, else `origin/main`).
`sysspec check` alone runs `version`, `compat` and `intent`, one after
another, and fails when any does.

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

Every flag, with what it applies to and its default, is under
[sysspec check](#sysspec-check) below, which is generated from the
command's own help.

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

### `change`

`sysspec change` reports on the same diff the gates judge: what it
changes in a reader's terms, whether `check version`, `check compat` and
`check intent` allow it, and which services, clients, teams and journeys
it reaches. It prints Markdown (for a pull request comment) or, with
`--format json`, the data the catalog's **This change** page renders. It
is a report and exits 0 whether the change is allowed or refused; see
[what a change reaches](/gates-and-ci/#what-a-change-reaches-before-it-merges).

A diff gate run over the whole suite leaves its verdict in the
repository's git directory (`.git/sysspec/`), under a key made of the
merge base and the specs as they are in the working tree. `change`, and
`catalog data` with it, takes a verdict whose key still matches rather than
run the gate again, so `task check` runs each gate once. Any difference
in the specs or the base since, and the gate runs.

### `lint`

`sysspec lint` alone runs all four, one after another, and fails when
any does.

- `lint specs` runs Spectral over the OpenAPI/AsyncAPI contracts, house
  naming rules included.
- `lint features` runs gherkin-lint over the acceptance criteria. A
  feature's name is unique within its service (or client), not across the
  suite: where `.gherkin-lintrc` turns `no-dupe-feature-names` on, the
  lint holds it per service, so two teams may each have a "Cancellation"
  and a run scoped with `--service` agrees with a full one.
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

All four take `--specs-dir` (default `specs`) and a scope: see
[scoping a run](#scoping-a-run).

`lint specs` and `lint datacontracts` run their tools several at once
(one to a core, at most eight; `SYSSPEC_JOBS=<n>` says otherwise). A
lint that passes says so in a line. One that fails shows every file
that fails, each with what its tool said of it, so one run is the whole
list of what to fix.

### `catalog`

The catalog is the site generated from the specs. Its source ships in
the `sysspec` package, so a suite keeps no copy of it.

- `catalog build` builds it into `--out` (default `site`). It takes the
  source at this version into `.sysspec/catalog`, which git ignores;
  installs the packages its lockfile names, once for each sysspec
  version; writes the suite's data; and builds. A suite with a
  `docs-site/` of its own is built from that instead
  ([Upgrading](/upgrading/#a-suite-with-a-docs-site)). `--base-path` is
  the path the site is served under. Astro's telemetry is off.
- `catalog serve` is the same, served on this machine with live reload.
  The data is written when it starts: run it again after a spec changes.
- `catalog eject` copies the source into `docs-site/`, for a suite that
  wants to change the catalog. From then on the copy is the suite's, and
  does not change with the sysspec version.
- `catalog data` writes the spec data the catalog renders from, and
  with it the change the branch makes against `--base` (the catalog's
  "This change" page). `catalog build` runs it. Flags: `--specs-dir`,
  `--catalog-dir` (the catalog's source: `docs-site` when the suite has
  one, else `.sysspec/catalog`), `--mocks-dir` (default
  `mocks`), `--base`, `--allow-missing-base`, `--no-change`.
  A service's release history comes from its `<service>/v<version>` tags
  and the commits under `--specs-dir`, read in a handful of git calls
  whatever the number of services and releases.
- `catalog diagrams` parses every mermaid diagram the catalog draws.
  Flags: `--specs-dir`, `--docs-dir` (default `docs`), `--catalog-dir`.

The built catalog is held by `site check`, below.

### `site`

- `site check` holds a built site to what a build cannot tell you. It
  reads the HTML for links and anchors that lead nowhere, then loads every
  page in Chromium: no sideways scroll at 390, 768 or 1440 wide, no
  console error, no request to a host other than the site's own, no page
  fetching more than `--budget-kb` from its own site (1500 KB as served
  unless you say otherwise), and no serious accessibility violation (axe, WCAG 2 A and AA) in the light or
  the dark theme. Playwright and axe-core are fetched by `npx` at pinned
  versions when they are not already installed.
  `--sample` loads one page of each kind where a kind has more than
  eight: the largest, where a long name or a wide table is likeliest.
  A page's kind is the elements and classes it is made of, so the pages
  one template made are one kind whatever they say, and a kind of eight
  pages or fewer is loaded whole. Every link of every page is checked
  either way. It is for a site made from templates, as the catalog is: 2,242 pages of a
  300-service catalog are 32 in the browser, and under two minutes
  where every page is hours. A site written by hand has a kind a page
  or nearly, and is better checked whole.
  Flags: `--dir` (default `site`), `--base` (the path the site is served
  under, default `/`), `--links-only` (no browser), `--sample`.

### `init`

`sysspec init <dir> --org <reverse-dns>` scaffolds a complete spec repo:
starter service with its mock examples, `specs/system.yaml`, Taskfile,
mise toolchain, catalog, GitHub workflows and Renovate wiring, green
from the first commit. The Microcks stack is not scaffolded: the CLI
ships it and brings it up on `mocks up`.

| Flag | Default | Effect |
| --- | --- | --- |
| `--org <reverse-dns>` | required | The event-type namespace (`com.acme.greeter.greeted.v1`), recorded in `specs/system.yaml`. |
| `--system <title>` | the org's last label, title-cased | The system's name, used for the generated catalog's title, header and footer. |
| `--domain <name>` | `Examples` | The first domain in `domains.yaml`, by its title: the one the starter service is in. |
| `--service <name>` | `greeter` | The starter service's name. With it the scaffold has that service and `team-<name>`, and no `greeter`. |
| `--thing <name>` | the service's name | With `--service`: what the service is about, in lower_snake_case (`order`). The starter's operations, schemas and event are named for it. |
| `--sysspec-repo <owner/repo>` | `hungovercoders/sysspec` | Points the scaffold's reusable-workflow references at a fork. |
| `--keep-existing` | off | In a directory that already has files of the scaffold's names, leave those as they are and write the rest. |

`--system` and `--domain` are what make one catalog recognisably its own
rather than a generic "System specs"; both land in `specs/system.yaml` and
can be edited there afterwards. See [Getting started](/getting-started/).

`<dir>` may be a repository that exists. The suite is written beside what
is there; if a file of the scaffold's is in the way nothing is written
and the files are named, and `--keep-existing` leaves them and says what
each was for.

### `import` and `baseline`

`sysspec import openapi|asyncapi <file> --service <name>` brings a
contract that already has callers under the gates as it stands: the file
is copied under the major it states, the manifest declares it at its own
version, and a feature file is written with a commented-out stub for
each operation. What the contract does not meet on that day (its paths
and operation ids, the operations with no scenario, the lint rules) is
recorded in `specs/baseline.yaml`, not failed on.

`sysspec baseline` lists what is recorded there, and `sysspec baseline
prune` takes out what has been paid. The file only shrinks, and nothing
a diff gate says is ever recorded in it.
[Adopting an existing API](/adopting/) walks through both.

### `ci`

`sysspec ci` runs the checks of a suite, in the groups CI runs as
parallel jobs. Each check is the command named, run as you would run it
alone. After one fails the rest are not run, and the last lines say
which passed.

| Command | What it runs |
| --- | --- |
| `sysspec ci gates` | `sysspec lint`, `sysspec check`, `sysspec codeowners --check` |
| `sysspec ci catalog` | `sysspec catalog build`, `sysspec catalog diagrams`, `sysspec site check --dir site --sample` |
| `sysspec ci mocks` | `sysspec mocks test --serve`: the mock example files answer as the contracts say, served by sysspec itself |
| `sysspec ci` | those three: the definition of green. None needs Docker |
| `sysspec ci microcks` | the same examples on the Microcks stack: `sysspec mocks load`, `sysspec contract test`, `sysspec mocks test`, then `sysspec mocks down`. Needs Docker, and is not part of green |
| `sysspec ci --before commit` | what the pre-commit hook runs, in seconds: `sysspec lint --changed`, `sysspec check` |
| `sysspec ci --before push` | what the pre-push hook runs, in minutes: all of `sysspec ci` |

`--service <name,...>` scopes the lints, the diff gates and the mocks;
`--all-pages` has the site check load every page; `--dry-run` prints the
commands and runs none. A scaffolded suite's `task ci`, `task ci:gates`,
`task check` and the rest are these commands, so what they run is the
pinned version's to say.

### `add`

`sysspec add service|client|team|domain|concepts <name>` writes one more
of them into a suite that exists, as the manifest lint asks for it, and
prints the files it wrote. [Getting started](/getting-started/#add-to-it)
has an example of each.

- **A service** is its manifest, as a draft (`--published` for one that
  is not). `--http`, `--events` and `--data` each add a starter contract
  of that kind, a feature file with a tagged scenario for every
  operation, and the mock examples; `--thing <name>` names what the
  service is about. The starters pass every lint, the diff gates and the
  mock checks as written, and are there to be replaced.
- **A team** needs `--contact <kind>:<address>`, **a domain**
  `--summary`, **a client** `--type`, `--summary` and what it uses
  (`--calls`, `--consumes`, `--reads`), **a concepts file** its first
  concept (`--concept`, `--definition`, and `--owner <service>` or
  `--external`). None of them has a default: they are the owner's to
  say.
- `--owner` and `--domain` are taken from the suite when it has one team
  or one domain, and are required when it has more.

### Reading the suite (`list`, `impact`, `trace`, `tool`)

The [MCP server's tools](/mcp/) answer questions about a suite for an
agent. These commands give the same answers at a terminal, in the spec
repo, from the same code: there is one implementation of the tools, and
the server, the catalog's Ask page and the CLI all run it.

| Command | What it says |
| --- | --- |
| `sysspec list [services\|clients\|domains\|teams\|channels\|operations\|concepts]` | What the suite has, as a table: services with their domain, owner, version and status unless another kind is named. `--domain`, `--team`, `--status`, `--service` and `--kind` narrow it, where the kind has them. |
| `sysspec impact --service <name> --message <name>` | Who and what a change to a message would reach, and the team behind each consumer. Also `--operation-id`, `--column <table>.<column>` and `--concept <domain>/<name>`. |
| `sysspec trace <channel address>` | Who produces a channel, who listens, what the event is called where it is declared, and who to talk to. |
| `sysspec tool <name> [--<argument> <value> ...]` | Any tool, by its own name and arguments, with the JSON an agent is handed. `sysspec tool` lists them; `sysspec tool <name> --help` shows one's arguments. |

`--format json` on `list`, `impact` and `trace` is the answer as one
document. A name the suite does not have is exit 2, with the nearest
names it does have. `sysspec change` asks `impact` of the change in the
working tree; these ask it of something you name.

```bash title="in the spec repo"
sysspec list channels
sysspec trace orders.placed.v2
sysspec impact --service orders --message order_placed_v2
sysspec tool validate_payload --service orders --message order_placed_v2 --payload @event.json
```

### `mcp`

`sysspec mcp` is the [MCP server](/mcp/), from the CLI: the same server
the `sysspec-mcp` package publishes, at the version this sysspec was
built with. It serves `specs/` in the working directory over stdio, and
`--transport http` over a URL; `--specs-dir` or `SPECS_DIR` names
another suite, and every other flag is the server's own
(`sysspec mcp --help`). A scaffolded suite's `.mcp.json` runs it at the
version the Taskfile pins, so there is one package for Renovate to move.

### `release`

A service's release is the git tag `<service>/v<version>`, which is what
`sysspec pin` resolves. `sysspec release` creates the tags a commit owes:
one for every service whose manifest, at that commit, has a version no
tag names yet. A draft is not released. A client that carries
[a version](/model/#a-clients-version) is released the same way, as
`<client>/v<version>`; one without is skipped. The manifests are read at
the commit and not from the working tree, because a tag names a commit.

| Flag | Default | Effect |
| --- | --- | --- |
| `--dry-run` | off | Create nothing: say what would be released. |
| `--push` | off | Push each tag created to the remote. |
| `--remote <name>` | this clone's tags; `origin` with `--push` | The remote whose tags count as released. |
| `--ref <commit>` | `HEAD` | The commit to release. |
| `--format json` | text | One document: each tag and whether it is `owed`, `created` or already `exists`, the drafts, and what could not be released. A tag's `service` is the name of what it releases, and a client's tag also has `kind: client`. |

A service whose manifest has no semantic version is reported, the others
are released, and the exit is 1. A tag is never moved: one in the clone
that names another commit is refused. You rarely run it to release: the
scaffolded [release tagging](/gates-and-ci/#reusable-workflows) does, after
CI passes on main. `task release:plan` is its dry run, for what a merge
would release.

### `bump`

`sysspec bump` writes the versions `check version` and `check compat` ask
for, so nobody works them out. For every gated artifact changed since
`--base` and not yet bumped it takes `--level` (default `minor`; at
least a minor where an existing scenario changed), and writes that
number to `service.yaml`, to the contract's own
`info.version` (ODCS `version`) and to the mock example files that name
it; the service version takes the largest bump among its artifacts. A
client's journeys are bumped the same way in `client.yaml`, and a client
that has a version takes the largest of them, or `--level` when only
what it uses changed. Only
the version scalars change: comments, quoting and layout stay as they
were. Run it again and it reports nothing to bump. A breaking change to
a contract (the same classifiers as `check compat`) it refuses, writing
nothing: a file holds one major, so the change belongs in a new file
beside the old one, which the message names. Flags: `--level`,
`--base`, `--specs-dir`, `--mocks-dir`, `--service`.

### `mocks` and `contract test`

`mocks up|down|load|test|watch` orchestrate the Microcks stack from
your contracts; `contract test` holds a real implementation (or, with no
endpoint overrides, the mocks themselves) to the contracts.

`mocks serve` and `mocks bundle` are the same mocks without the stack:
`serve` reads the contracts and example artifacts and answers on Microcks'
own URL shapes with no Docker, and `bundle` bakes that into a JSON file a
Worker or any other runtime can serve (the engine ships as
`sysspec/mock-engine`). Because the shapes match, `mocks test --serve`
holds the served mocks to the same example suite the stack answers, and
`mocks test --microcks-url <url> --async-minion-url <url>` does the same
for a deployed one.

Every flag is under [sysspec mocks](#sysspec-mocks) and
[sysspec contract](#sysspec-contract) below, generated from the commands'
own help. Without `--rest-endpoint` or `--async-endpoint`, `contract test`
replays the examples against the mocks themselves.

### The null service check (`null run`)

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
| `pin --client <name> --repo <owner/repo>` | For a client that has [a release](/model/#a-clients-version): writes a lock of [several pins](/contracts-lock/#several-pins), the client's own tag and the newest release of each service it uses. `pin <client>[@version]` does the same at a version, and keeps the service pins the lock has. |
| `pin --all --repo <owner/repo>` | For a repository that builds or runs [the whole system](/contracts-lock/#the-whole-system): writes one lock with every released service of the suite, each at its newest release. They are held to each other first, and releases that do not fit together are refused by name and not written. |
| `pin <service> --add` | Puts the pin beside the ones the lock has. Without it, a pin of another service replaces a lock's one pin; in a lock of several, pinning one of them moves that pin and leaves the rest. |
| `pin --check` | Changes nothing; fails unless each pin's sha is the commit its tag names. |
| `fetch` | Checks out `specs/<service>` and `mocks/` at the pinned commit into `.contracts/` (`--dir`), specs write-protected. `--lock` names another lock file. With several pins, each comes from its own commit, and a client's release is held to the service releases pinned beside it. In a lock of the whole system every service is held to the others. |
| `verify --base-url <url> [--events-url <ws-url>] -- <suite>` | An implementation: the suite run through the recording proxy, the evidence gate over the run record, the suite against the null service, schemathesis. With `--rest-endpoint` / `--async-endpoint`, the mock examples are replayed against it too. |
| `verify … --rows <table>=<file>,…` | An implementation's rows, too: what it holds after the suite, as JSON Lines or a JSON array, [held to its data contract](/contracts-lock/#the-rows-behind-a-data-contract). |
| `verify --base-url <service>=<url>,… [--events-url <service>=<ws-url>,…] -- <suite>` | [The services together](/contracts-lock/#the-services-together): one suite over every running service of a lock of several pins. Each exchange and event is held to the contracts, every service has to be reached and every channel between them has to carry an event, and the suite has to fail against the null service. |
| `proxy --base-url <url>` | Serves the recording proxy on its own (`--port`, default 9098) until interrupted: point any suite's base URL at it. Every exchange is held to the contract and added to the run record (`--record`, default `.sysspec/run-record.json`). `--service-dir specs/<service>` reads a spec repo's own specs instead of the pinned fetch. |
| `evidence check` | Reads the run record: fails unless every exchange was valid, every documented response was returned, every published event was seen and every received message was delivered. |
| `template check [--dir <dir>] [--peer <dir>]` | Holds a stack template, or a repository made from one, to [the template protocol](/template-protocol/): the tasks every template offers, where the specs live, `components.json`, the run record and, where the repository has [taken a pin](/template-protocol/#how-a-template-takes-a-pin), that `specs/` is the release it pins. With `--peer`, the stack-neutral files must be the same in both templates. `--protocol` prints the manifest. |
| `outline operations` | What the specs decide on their own, as JSON (`--format md` for a table): every operation of the contracts, HTTP, `send` and `receive`, with the scenarios tagged `@operation:<id>` and their sentences. A template turns it into its stack's stubs, a handler per operation and a pending step per sentence; `untagged` lists scenarios that answer for no operation. |
| `outline http` | One ready-to-send request per HTTP operation in the `.http` format editors and httpYac read: path parameters as file variables, required query and headers, a body sampled from the schema (its example first), `Authorization` where every way in asks for a credential. `--out <file>` writes it; `--out <file> --check` fails when the committed file is not what the contract produces. |
| `verify --against-mocks -- <suite>` | A consumer: the suite against the pinned mocks, which the command serves itself (no Docker; `--microcks` for the Microcks stack), then against the null service. With [several pins](/contracts-lock/#several-pins), the mocks of every pinned service. |
| `verify --service-dir specs/<service> ...` | Either of the two, for an implementation or consumer that lives in the spec repo beside its specs: the service's own directory and `mocks/` (`--mocks-dir`) stand in for the pin, with no `contracts.lock` and no fetch. |

The suite command reads `BASE_URL` and writes cucumber JSON to
`$SYSSPEC_RESULTS` (`--results`, default `.null-results.json`); against
mocks it also gets `SYSSPEC_REST_URL` and `SYSSPEC_EVENTS_URL`, and
the same two for each service by name, `SYSSPEC_REST_URL_<SERVICE>` and
`SYSSPEC_EVENTS_URL_<SERVICE>` ([with several pins](/contracts-lock/#a-suite-against-several-services),
only those). Against an implementation it gets `SYSSPEC_EVIDENCE_URL` (see
[the run record](/contracts-lock/#the-run-record)). Other
`verify` flags: `--null-port` (9099), `--timeout` (300 seconds per suite
run), `--lock`, `--dir`, `--compose-file`, `--microcks-url`, `--async-minion-url`.

## Pinned external tools

The CLI fetches its external linters at pinned versions (Spectral,
gherkin-lint, datacontract-cli and schemathesis via uvx, the AsyncAPI CLI, mermaid-cli), so a
scaffolded repo needs only node and mise.

Five programs are not fetched: `git`, `npx`, `oasdiff`, `uvx` and, for
the Microcks stack alone, `docker`. `sysspec doctor` says which of them
this machine has, at what version, which commands need each, and how the
repository at hand installs the missing ones: `mise install` where its
`mise.toml` pins the tool, the tool's own instructions where it does
not. `--format json` is the same answer for a script; exit 1 means a
tool the gates need is missing. A command that finds one missing says
the same, and exits 2. In a scaffolded suite it also says where the
suite's own `Taskfile.yml`, workflows and Renovate config have not kept
up with what this version scaffolds, and what in `system.yaml`,
`teams.yaml` and `domains.yaml` is still the scaffold's starter text, as
notes that change no exit code
([Upgrading](/upgrading/#what-the-suite-keeps)). See
[`cli/README.md`](https://github.com/hungovercoders/sysspec/blob/main/cli/README.md)
for the development loop.

## Every command's flags

What each command prints for `--help`, written here from the CLI itself.

<!-- generated:cli-flags:start - task site:reference -->

### sysspec ci

```text
usage: sysspec ci [gates|catalog|mocks|microcks] [flags]
       sysspec ci --before commit|push

  The checks of a suite, in the groups CI runs as parallel jobs. Each is
  the command named, run as you would run it; after one fails the rest
  are not run, and the last lines say which passed.

  gates      sysspec lint, sysspec check, sysspec codeowners --check
  catalog    sysspec catalog build, sysspec catalog diagrams,
             sysspec site check --dir site --sample
  mocks      sysspec mocks test --serve: the example files answer as
             the contracts say, served by sysspec itself
  (none)     those three: the definition of green. None needs Docker.

  microcks   the same examples on the Microcks stack: sysspec mocks load,
             sysspec contract test, sysspec mocks test, then sysspec
             mocks down. Needs Docker, and is not part of green: a suite
             that wants it runs it as well.

  --before commit     what a pre-commit hook runs, in seconds:
                      sysspec lint --changed, sysspec check
  --before push       what a pre-push hook runs, in minutes: all of it
  --service <name,...>  the lints, the diff gates and the mocks of these
  --all-pages         the site check loads every page, not one of each kind
  --specs-dir <dir>   default $SPECS_DIR, else specs
  --dry-run           print the commands, and run none

  What a group runs is this version's: a check a later sysspec gains is
  run by a suite when its pin moves.
```

### sysspec check

```text
usage: sysspec check [version|compat|intent] [flags]
       sysspec check surface|teams [flags]

  With no subcommand: version, compat and intent, one after another. All
  three run whatever the first finds, and one refusal is exit 1.

  version   a changed gated artifact bumps its manifest version and the
            service version, upwards only; an artifact major forces a
            service major
  compat    a breaking contract change carries a major bump
  intent    every schema element added is named in a feature file
  surface   changes under --paths bump the version in --version-file
  teams     the members teams.yaml declares are the members of the GitHub
            team it names; not a diff - it asks GitHub, with $GH_TOKEN or
            $GITHUB_TOKEN (a token that can read the organisation's teams)

flags:
  --base <ref>             base to diff against (default $SYSSPEC_BASE, else
                           origin/$GITHUB_BASE_REF, else origin/main)
  --specs-dir <dir>        specs root (default specs)
  --service <name,...>     version, compat, intent: these services only
  --domain <name>          version, compat, intent: the services of a domain
  --team <name>            version, compat, intent: the services a team owns
                           (teams: one team only)
  --version-file <file>    surface: the JSON or TOML file holding the version
  --json-key <key>         surface: dotted key of the version (default version)
  --paths <a/,b/>          surface: comma-separated path prefixes
  --allow-missing-base     skip, even in CI, when the base ref does not exist
  --api-url <url>          teams: the GitHub API (default $GITHUB_API_URL,
                           else https://api.github.com)
  --format <text|json>     json: one document on stdout - the verdict, and
                           each gate's verdict, summary and findings (file,
                           line, service, rule, message, link); what a
                           person reads goes to stderr (default text)
```

### sysspec lint

```text
usage: sysspec lint [manifest|specs|features|datacontracts] [flags]

  With no subcommand: all four, one after another. All run whatever the
  first finds, and one failure is exit 1.

  manifest       manifests against contracts and the spec graph
  specs          Spectral over the OpenAPI and AsyncAPI contracts
  features       gherkin-lint over the acceptance criteria
  datacontracts  ODCS 3.2 schema, datacontract-cli and Spectral

  A scoped run holds what is the named services' own; what is the
  suite's (system.yaml, teams, domains, concepts) is held by a full run.
  The scopes narrow each other: --domain sales --changed is what changed
  in sales.

flags:
  --specs-dir <dir>      specs root (default specs)
  --service <name,...>   these services only
  --domain <name>        the services and clients of a domain
  --team <name>          the services and clients a team owns
  --changed              the services and clients with a file that differs
                         from the base; everything, when what changed is
                         the suite's own or a ruleset
  --base <ref>           with --changed: the base (default as for check)
  --mocks-dir <dir>      with --changed: mock examples (default mocks)
  --format <text|json>   json: one document on stdout, as for check
                         (default text)
```

### sysspec codeowners

```text
usage: sysspec codeowners [flags]

  Write GitHub's CODEOWNERS from the manifests: each service's folder and
  mock examples to its owner, each client's folder to its owner, each
  domain's concepts file to the domain's owner, and the rest of the specs
  root to the owner system.yaml names. An owner is a team in teams.yaml,
  and is written as the GitHub team it names (github: <org>/<team-slug>).

  It writes a marked block and leaves every other line of the file as it
  is. With "require review from Code Owners" on the branch, a change to a
  contract then needs its owner's approval.

  An owner that names no GitHub team is left out with a warning; where
  domains.yaml sets strict_ownership, it is refused.

flags:
  --check                  fail when the committed block is not what the
                           manifests say; a file with no such block passes
  --out <file>             the file (default: the CODEOWNERS the repository
                           has, else .github/CODEOWNERS)
  --specs-dir <dir>        specs root (default specs)
  --mocks-dir <dir>        mock examples (default mocks)
  --format <text|json>     with --check: json is one document on stdout, as
                           for check (default text)
```

### sysspec bump

```text
usage: sysspec bump [flags]

  For every gated artifact changed since the base and not yet bumped:
  a major when the change is breaking, otherwise --level. Writes the
  version to service.yaml, the contract's own version and the mock
  example files that name it, and moves the service version to match.

flags:
  --level <level>          patch, minor or major for a compatible change
                           (default minor); a breaking change is a major
  --base <ref>             base to diff against (default as for check)
  --specs-dir <dir>        specs root (default specs)
  --mocks-dir <dir>        mock examples (default mocks)
  --service <name,...>     these services only
  --domain <name>          the services of a domain
  --team <name>            the services a team owns
  --allow-missing-base     skip, even in CI, when the base ref does not exist
```

### sysspec change

```text
usage: sysspec change [flags]

  What the working tree would do if it merged, against the base:
  what it changes, in a reader's terms (operations, fields, responses,
  messages, columns, scenarios); whether the diff gates allow it, run
  as they are; and who it reaches - the services and clients that use
  what changed, their teams, and the journeys that take it.

  A report, not a gate: it exits 0 whether the change is allowed or
  refused, and says which.

flags:
  --base <ref>             base to diff against (default as for check)
  --specs-dir <dir>        specs root (default specs)
  --allow-missing-base     report nothing, rather than fail, when a base
                           that was named does not exist
  --format <md|json>       Markdown for a pull request comment (default),
                           or the data the catalog's page renders
  --service <name,...>     the change as far as these services go
  --domain <name>          ... as far as a domain's services go
  --team <name>            ... as far as a team's services go
```

### sysspec catalog

```text
usage: sysspec catalog build|serve|data|diagrams|eject [flags]

  The catalog is the site generated from the specs. Its source ships with
  sysspec: a build takes it at this version into .sysspec/catalog, so a
  suite keeps no copy and has nothing to upgrade. A suite with a
  docs-site/ of its own is built from that.

  build      build the site into --out: the source, the packages its
             lockfile names (installed once for each sysspec version),
             the data, then the build
  serve      the same, served on this machine with live reload
  data       write the spec data the catalog renders; when the specs
             differ from the base it carries that change too (sysspec
             change), and the catalog gains a "This change" page
  diagrams   parse every mermaid diagram the catalog draws
  eject      copy the catalog's source into docs-site/, to change it;
             from then on it is the suite's own and does not change with
             the sysspec version

  The built catalog is checked by 'sysspec site check'.

flags:
  --specs-dir <dir>     specs root (default specs)
  --catalog-dir <dir>   the catalog's source (default docs-site when the
                        suite has one, else .sysspec/catalog)
  --out <dir>           build: where the site goes (default site)
  --base-path <path>    build, serve: the path the site is served under
                        (default: /<repository> in GitHub Actions, else /)
  --mocks-dir <dir>     build, serve, data: mock examples (default mocks)
  --base <ref>          build, serve, data: base the change is read
                        against (default as for check)
  --allow-missing-base  build, serve, data: leave the change out, rather
                        than fail, when a base that was named does not exist
  --no-change           build, serve, data: leave the change out
  --docs-dir <dir>      diagrams: extra markdown docs (default docs)
  --format <text|json>  diagrams: json is one document on stdout, as for
                        check (default text)

'sysspec docs data|diagrams' and --site-dir are the old spellings: they
still work, with a warning.
```

### sysspec site

```text
usage: sysspec site check [flags]

  check   hold a built site to what a build cannot tell you: every
          internal link and anchor resolves; no page scrolls sideways at
          390, 768 or 1440 wide; no console error; no request to a host
          other than the site's own; no page fetches more than the
          budget from its own site; no serious accessibility violation
          (axe, WCAG 2 A and AA) in the light or the dark theme

flags:
  --dir <dir>       the built site (default site)
  --base-path <p>   the path the site is served under (default /);
                    --base is the old spelling
  --budget-kb <n>   what a page may weigh as served (default 1500; 0 is off)
  --links-only      the link check alone: no browser is started
  --sample          load in the browser the largest page of each kind,
                    where a kind has more than 8 pages: a catalog of
                    hundreds of services is a handful of templates.
                    Every link of every page is still checked. A
                    page's kind is the elements and classes it is made
                    of, so use it on a site made from templates, as
                    the catalog is, not one written by hand
  --format <text|json>  json: one document on stdout, as for check; a
                    finding is about a page, so it names no file
                    (default text)

The browser passes (a theme and a width each) run three at a time;
$SYSSPEC_SITE_CHECK_JOBS changes that - 1 on a machine with a core to spare.
```

### sysspec doctor

```text
usage: sysspec doctor [--format text|json]

  Every program a sysspec command may shell out to: whether it is on this
  machine, at what version, which commands need it, and how this
  repository installs it (its mise.toml, where that pins the tool).

  A tool is otherwise found when a command first needs it, which can be
  late: without oasdiff, check compat passes until the first change to
  an OpenAPI contract.

  Exit 1 when a tool the gates need is missing. Docker and Task are
  reported and do not fail it: every gate but the Microcks stack's runs
  without Docker, and every task has a command behind it.

  In a suite sysspec init scaffolded, it also says where the suite's own
  Taskfile, workflows and Renovate config have not kept up with what
  this version scaffolds. Those are notes: they change no exit code.

flags:
  --format <text|json>   json for a script (default text)
```

### sysspec init

```text
usage: sysspec init <dir> --org <reverse-dns> [flags]

  A new spec repo: the gates, the workflows, the catalog and a first
  service to try them on. That service is a starter called greeter,
  unless --service names it.

flags:
  --org <reverse-dns>      event namespace, e.g. com.acme (required)
  --system <title>         the system's display name
  --domain <name>          the first domain in domains.yaml, which the
                           starter service is in (default Examples)
  --service <name>         the first service, in place of greeter, with
                           the starter contracts 'sysspec add service'
                           writes and a team named team-<name>
  --thing <name>           with --service: what it is about, as the
                           contracts spell it (order, gift_card)
  --sysspec-repo <o/r>     where the reusable workflows live
                           (default hungovercoders/sysspec)
  --keep-existing          in a directory that already has files of the
                           scaffold's names (a README.md, a .gitignore),
                           leave those as they are and write the rest

  <dir> may be a repository that exists: the suite is written beside what
  is there. If a file of the scaffold's is in the way nothing is written,
  and the files are named; --keep-existing leaves them and says what each
  was for. A .gitignore that is kept has what a build writes added to it.
```

### sysspec add

```text
usage: sysspec add service|client|team|domain|concepts <name> [flags]

  One more of them, in a suite that exists. Each writes what the manifest
  lint asks of the thing added, and prints the files it wrote. Nothing
  that is the owner's to say is made up: a team's contact, a domain's
  owner and a concept's definition are flags.

  service <name>    specs/<name>/service.yaml, as a draft. With --http,
                    --events or --data it also gets a starter contract of
                    that kind, a feature file whose scenarios are tagged
                    for every operation, and the mock examples: they
                    record a name and look the record up, and are there
                    to be replaced.
  client <name>     specs/<name>/client.yaml: something that only uses
                    the system
  team <name>       an entry in teams.yaml (the file, if there is none)
  domain <name>     an entry in domains.yaml (the file, if there is none)
  concepts <domain> specs/concepts/<domain>.yaml, with its first concept

flags:
  --owner <team>           service, client, domain: the team that owns it
                           (default: the only team there is). For
                           concepts: the service that owns the concept.
  --domain <name>          service, client: its domain (default: the only
                           domain there is)
  --title <title>          the name people read (default: from the name)
  --summary <text>         what it is, in a sentence; required for a client
                           and a domain
  --http, --events, --data service: the starter contracts to write
  --thing <name>           service: what it is about, as the contracts
                           spell it (order, gift_card; default record)
  --published              service: not a draft - its first merge is its
                           first release
  --org <reverse-dns>      service: the event namespace, where system.yaml
                           does not say
  --type <type>            client: ui, partner, report or job (required)
  --calls <svc>:<op>,...   client: the operations it calls
  --consumes <address>,... client: the channels it listens on
  --reads <svc>:<path>,... client: the data contracts it reads; a client
                           uses at least one thing
  --external               client: run by someone outside the
                           organisation. concepts: owned elsewhere.
  --contact <kind>:<addr>  team: how it is reached, e.g. slack:#orders
                           (required)
  --github <org>/<slug>    team: its GitHub team
  --concept <name>         concepts: the first concept (required)
  --definition <text>      concepts: what it is (required)
  --specs-dir <dir>        specs root (default specs)
  --mocks-dir <dir>        mock examples (default mocks)
```

### sysspec import

```text
usage: sysspec import openapi|asyncapi <file> --service <name> [flags]

  A contract that already exists, with callers, brought under the gates
  as it stands. The file is copied to specs/<name>/contracts/ under the
  major it states (YAML byte for byte), the manifest declares it at the
  version it states, and a feature file is written with a stub for each
  operation, commented out, for a person to fill. No scenario and no
  example is made up, and the contract is not rewritten.

  What it does not meet on that day is recorded in specs/baseline.yaml,
  not failed on: that its paths and operation ids stay as published (for
  the life of that major; the next one meets the dialect), the operations
  with no scenario or no operationId, the events with no example, and the
  lint rules it does not meet. Everything else holds from the first day:
  every change to it is versioned, checked for compatibility and asked
  for a scenario. The baseline only shrinks (see 'sysspec baseline').

flags:
  --service <name>     the service it is a contract of (required); one
                       the suite has, or a new one
  --summary <text>     for a new service: what it is for. Taken from the
                       contract's info.description where it has one
  --owner <team>       for a new service: one of teams.yaml (the only
                       team, where there is one)
  --domain <name>      for a new service: one of domains.yaml
  --title <title>      for a new service (default: the contract's title)
  --specs-dir <dir>    the specs root (default specs)
  --mocks-dir <dir>    mock examples (default mocks)
```

### sysspec baseline

```text
usage: sysspec baseline [prune] [--format text|json]

  What the contracts that were brought in with 'sysspec import' still owe
  the suite's rules, from specs/baseline.yaml: what can be paid (an
  operation with no scenario or no operationId, an event with no
  example), what stays for the life of a major (its paths and operation
  ids, as published), and the lint rules not held on a contract yet.

  prune    take out what has been paid. The lints and the mock check fail
           on an entry that is no longer owed, so a debt that is paid
           leaves the file in the same change.

  The file only shrinks: 'check version' refuses an entry added for a
  contract that was already in the suite, and for a major above one the
  service already had. Nothing a diff gate says is ever recorded here.

flags:
  --format <text|json>   json: one document on stdout
  --specs-dir <dir>      the specs root (default specs)
  --mocks-dir <dir>      mock examples (default mocks)
```

### sysspec list

```text
usage: sysspec list [services|clients|domains|teams|channels|operations|concepts] [flags]

  What the suite in this directory has, as a table: services with their
  domain, owner, version and status unless another kind is named. It is
  the answer of the MCP server's list tool of that name, from the same
  code, so the filters are that tool's.

  --domain <name>          services, channels, operations, concepts: of one domain
  --team <name>            services: of one team
  --status <status>        services: draft, published or deprecated
  --service <name>         channels, operations: of one service
  --kind <kind>            operations: http or event
  --specs-dir <dir>        default $SPECS_DIR, else specs
  --format <text|json>     json is one document on stdout
```

### sysspec impact

```text
usage: sysspec impact --service <name> (--message <name> | --operation-id <id> | --column <table>.<column>)
       sysspec impact --concept <domain>/<name> [--rule <id>]

  Who and what a change would reach: the consumers of a message and the
  team behind each, the callers of an operation and the scenarios tagged
  with it, what points at a column, what carries a concept. It is the
  answer of the MCP server's impact tool, from the same code.
  'sysspec change' asks the same of the change in the working tree.

  --specs-dir <dir>        default $SPECS_DIR, else specs
  --max-bytes <n>          the most to print
  --format <text|json>     text is the answer as YAML; json as the tool gives it
```

### sysspec trace

```text
usage: sysspec trace <channel address> [flags]

  Who produces a channel, who consumes it, what the event is called where
  it is declared, and the team to talk to for each. The answer of the MCP
  server's trace_channel tool, from the same code.

  --specs-dir <dir>        default $SPECS_DIR, else specs
  --format <text|json>     json as the tool gives it
```

### sysspec tool

```text
usage: sysspec tool                       the tools there are
       sysspec tool <name> --help           one tool's arguments
       sysspec tool <name> [--<argument> <value> ...] [--specs-dir <dir>]

  Any tool of the MCP server, over the suite in this directory, with the
  answer as the JSON an agent is handed. An argument is a flag of its own
  name, with - for _ (operation_id is --operation-id); one that is JSON
  is written out, or @<file> to read it from a file:

    sysspec tool get_service --service orders
    sysspec tool validate_payload --service orders --message order_placed_v2 --payload @event.json
```

### sysspec mcp

```text
usage: sysspec mcp [--transport stdio|http] [--host HOST] [--port PORT]
                   [--path PATH] [--allowed-hosts HOSTS] [--rate-limit N]
                   [--client-address-header NAME]

Serve the sysspec read-only MCP tools over stdio or HTTP.

  --transport      stdio for local clients (default); http for a
                   URL-addressable server (env: SYSSPEC_MCP_TRANSPORT)
  --host           http only: interface to bind, e.g. 0.0.0.0 in a
                   container (default 127.0.0.1; env: HOST)
  --port           http only: port to bind (default 8080; env: PORT)
  --path           http only: URL path of the MCP endpoint
                   (default /mcp; env: SYSSPEC_MCP_PATH)
  --allowed-hosts  http only: comma-separated Host header values to accept,
                   e.g. mcp.example.com — requests carrying any other Host
                   are rejected (env: SYSSPEC_MCP_ALLOWED_HOSTS). Bound to
                   this machine alone (127.0.0.1, localhost, ::1) and given
                   none, only those names at the port are accepted
  --rate-limit     http only: requests a minute one client may make; over
                   it the answer is 429 with Retry-After (default 0, no
                   limit; env: SYSSPEC_MCP_RATE_LIMIT)
  --client-address-header
                   http only: the request header your proxy puts the
                   client's address in, e.g. x-forwarded-for — without it,
                   behind a proxy, the rate limit is one limit for every
                   client (env: SYSSPEC_MCP_CLIENT_ADDRESS_HEADER)

Whatever is in front of it, the server reads no request body over 1 MiB,
answers no call with more than 1 MiB, and bounds what each tool is asked.

SPECS_DIR must point at the suite to serve. Pointed at the fetch of a
pinned release (.contracts/specs, as `sysspec pin` wires it), the tools
answer for that one service at that release and say so; SYSSPEC_LOCK
names the lock where it is not the contracts.lock beside .contracts/.

  --specs-dir      the suite to serve (default specs; env: SPECS_DIR)

The server is the one the sysspec-mcp package publishes, at the version
this sysspec was built with.
```

### sysspec release

```text
usage: sysspec release [flags]

  The release tags a commit owes. A service's release is the git tag
  <service>/v<version>, which is what 'sysspec pin' resolves. For every
  service whose manifest, at the commit, has a version that no tag names
  yet, the tag is created on that commit. A draft is not released. A
  client that has a version is released the same way, as
  <client>/v<version>. The manifests are read at the commit, not from the
  working tree.

  --dry-run                create nothing: say what would be released
  --push                   push each tag created to the remote
  --remote <name>          the remote whose tags count as released
                           (default: this clone's own tags; origin with
                           --push)
  --ref <commit>           the commit to release (default HEAD)
  --specs-dir <dir>        default $SPECS_DIR, else specs
  --format <text|json>     json is one document on stdout

  Exit 1 when a service could not be released - its manifest has no
  semantic version - after the others were.
```

### sysspec mocks

```text
usage: sysspec mocks up|down|load|test|watch|serve|bundle [flags]

  up, down   start or stop the Microcks stack
  load       upload every contract and example to Microcks
  test       smoke-test the loaded mocks; with --serve, the same suite
             against mocks this command serves itself (no Docker)
  watch      print the events published on --channel
  serve      serve the mocks straight from the specs and examples, on
             Microcks' URL shapes, with no Docker
  bundle     write the served mocks as one JSON file another runtime
             can serve

flags:
  --compose-file <file>      up, down, load: compose file (default: bundled)
  --service <name>           load, test, serve, bundle: one service only
  --specs-dir <dir>          load, test, serve, bundle: specs root
                             (default specs; for a pin, pass
                             .contracts/specs)
  --mocks-dir <dir>          load, test, serve, bundle: examples
                             (default mocks; for a pin, pass
                             .contracts/mocks)
  --microcks-url <url>       default http://localhost:8585
  --async-minion-url <url>   default http://localhost:8081; the served
                             mocks' own address to watch those
  --channel <address>        watch: <Title>/<version>/<operation> (required)
  --serve                    test: against mocks served by this command
  --port <n>                 serve: default 8686; test --serve: any free
  --host <address>           serve: default 127.0.0.1
  --out <file>               bundle: where to write it (required)
  --source <text>            bundle: what it was built from, e.g. a commit
  --format <text|json>       test: json is one document on stdout, as for
                             check (default text)
```

### sysspec contract

```text
usage: sysspec contract test [flags]

flags:
  --service <name>          one service only
  --specs-dir <dir>         specs root (default specs)
  --microcks-url <url>      default http://localhost:8585
  --rest-endpoint <url>     the implementation's REST base URL
  --async-endpoint <url>    the implementation's broker endpoint
  --format <text|json>      json: one document on stdout, as for check
                            (default text)
```

### sysspec null

```text
usage: sysspec null run --results <file> [flags] -- <suite command>

  Runs the suite against a service that answers 200 {} to everything:
  every scenario must fail, or its step bindings prove nothing.

flags:
  --results <file>   cucumber JSON the suite writes (required)
  --port <n>         null service port (default 9099)
  --timeout <s>      suite timeout in seconds (default 300)
  --format <text|json>  json: one document on stdout, as for check; what
                     the suite prints goes to stderr
```

### sysspec outline

```text
usage: sysspec outline operations|http [flags]

  What a service's specs decide without anybody's judgement, for a
  template or an editor to start from.

  operations  every operation of the contracts (HTTP, send, receive)
              with the scenarios tagged @operation:<id> and their
              sentences: the stubs a stack has to grow
  http        one ready-to-send request per HTTP operation, in the
              .http format, bodies sampled from the schemas

flags:
  --service-dir <dir>   the service's specs (default: the pinned fetch)
  --lock <file>         default contracts.lock
  --dir <dir>           the fetch (default .contracts)
  --out <file>          write here instead of standard output
  --check               fail unless --out is what the specs produce
  --format json|md      operations only (default json)
```

### sysspec template

```text
usage: sysspec template check [flags]

  Holds a stack template, or a repository made from one, to the
  template protocol shipped with this CLI: the tasks every template
  offers by name, where the specs live, components.json, and the run
  record a full feature run writes.

flags:
  --dir <dir>       the template (default .)
  --peer <dir>      another template: the files the protocol names as
                    stack-neutral must be the same in both
  --require-record  fail when the run record is missing (after a full
                    run); --record is the old spelling
  --protocol        print the protocol and stop
  --format <text|json>  json: one document on stdout, as for check
```

### sysspec pin

```text
usage: sysspec pin <service>[@version] [flags]
       sysspec pin --client <name> [flags]
       sysspec pin --all [flags]
       sysspec pin --check

  Writes contracts.lock: the service's newest release tag (or the version
  named) and the commit that tag names. Also keeps .contracts/ out of git,
  and writes .mcp.json beside the lock (or adds a sysspec server to the
  one there) so the MCP tools answer from the pinned release.

  A lock holds one pin, or several. --client <name> with no service
  writes them all for a client that has a release: its own tag, and the
  newest release of each service it calls, consumes from or reads. A
  client's name in place of a service's does the same, at the version
  named, and keeps the service pins the lock already has. In a lock of
  several, pinning one of them moves that pin and leaves the rest.

  --all pins the whole system: every released service the spec repo's
  default branch has, each at its newest release. What each service
  calls, listens to and reads of a message is held to the other releases
  first, and a set that does not fit together is refused by name and not
  written. Drafts, retired services and clients are not pinned.

flags:
  --repo <owner/repo>   the spec repo, or a git URL or path (default: the
                        repo the lock already names)
  --lock <file>         default contracts.lock
  --client <name>       a client of the spec repo. Alone: its release and
                        every service it uses. With a service: fetch
                        brings the client's journeys (specs/<name>/) from
                        that service's commit, for a client that has no
                        release, and a later pin keeps it
  --all                 every released service, in one lock
  --add                 put this pin beside the ones the lock has; a pin
                        of another service otherwise replaces a lock's
                        one pin
  --no-mcp              leave .mcp.json alone
  --check               change nothing: fail unless each pin's sha is the
                        commit its tag names
  --format <text|json>  with --check: json is one document on stdout, as
                        for check
```

### sysspec fetch

```text
usage: sysspec fetch [flags]

  Checks out specs/<service> and mocks/ at the pinned commit into
  .contracts/, replacing what is there, with the specs write-protected.
  A lock that names a client brings specs/<client>/ too: its journeys.

  With several pins, each service's specs and mock examples come from
  that service's own commit, and the client's directory from the
  client's. What the client says it uses is then held to the releases
  pinned beside it: pins that do not fit together are refused by name.
  A lock of the whole system (pin --all) has every service held to
  the others the same way.

flags:
  --repo <owner/repo>   default: the repo the lock names
  --lock <file>         default contracts.lock
  --dir <dir>           default .contracts
```

### sysspec verify

```text
usage: sysspec verify --base-url <url> [flags] -- <suite command>
       sysspec verify --against-mocks [flags] -- <suite command>
       sysspec verify --base-url <service>=<url>,... [flags] -- <suite command>

  An implementation (--base-url): the suite passes against it, run
  through a recording proxy that holds every exchange to the contract;
  the run record shows every documented response returned, every
  published event seen and every received message delivered; the suite
  fails, every scenario, against a service that answers 200 {};
  schemathesis fuzzes its OpenAPI. With --rest-endpoint or
  --async-endpoint the mock examples are replayed against it too.
  A consumer (--against-mocks): the suite passes against the pinned
  mocks, and fails against the service that answers 200 {}. The mocks
  are served by this command from the pin, with no Docker; --microcks
  runs it against the Microcks stack instead.
  The services together (--base-url with a name for each): every service
  of a lock of several pins, running and wired to each other. The suite
  passes against them; every exchange is held to the contract of the
  service that answered, and every event to its producer's contract and
  to what each pinned consumer reads; each service was reached, and each
  channel between two of them carried an event; and the suite fails
  against services that answer 200 {}. A call one service makes to
  another is not seen.

  The suite command reads BASE_URL and writes cucumber JSON to
  $SYSSPEC_RESULTS; against mocks it also gets SYSSPEC_REST_URL and
  SYSSPEC_EVENTS_URL, and the same two per service, by name:
  SYSSPEC_REST_URL_<SERVICE> and SYSSPEC_EVENTS_URL_<SERVICE> (upper
  case, - as _). A lock of several pins has every pinned service's mocks
  served, and then only the names per service are set: BASE_URL and the
  two unqualified names would mean the wrong service for all but one.
  Against an implementation it gets
  SYSSPEC_EVIDENCE_URL: POST { operation, payload } to
  $SYSSPEC_EVIDENCE_URL/delivered for each message it delivers, and to
  /published for an event seen on a transport the proxy cannot listen to.

flags:
  --base-url <url>         how this machine reaches the implementation; or
                           <service>=<url>,... for the services together
  --events-url <ws-url>    where its events can be listened for, one
                           socket per send operation at <url>/<operation>;
                           or <service>=<ws-url>,... for the services together
  --rows <table>=<file>,...
                           hold the rows the implementation has after the
                           suite to its data contract: a file for each
                           table it declares, JSON Lines or a JSON array
  --proxy-port <n>         the recording proxy (default 9098)
  --record <file>          the run record (default .sysspec/run-record.json)
  --rest-endpoint <url>    replay the mock examples too: how the Microcks
                           stack's containers reach the implementation
  --async-endpoint <url>   and where they hear its events (ws://, kafka://, ...)
  --against-mocks          verify a consumer
  --microcks               with --against-mocks: the Microcks stack
                           (Docker), for examples the served mocks refuse
  --results <file>         cucumber JSON the suite writes (default .null-results.json)
  --null-port <n>          default 9099
  --timeout <s>            per suite run (default 300)
  --lock <file>            default contracts.lock
  --dir <dir>              the fetch (default .contracts)
  --service-dir <dir>      verify against a service's own directory in a
                           spec repo (specs/<service>) rather than a pin:
                           no lock and no fetch, for an implementation
                           that lives beside its specs
  --mocks-dir <dir>        with --service-dir: its mock examples (default
                           mocks, beside the specs root)
  --compose-file <file>    the Microcks stack (default: bundled)
  --microcks-url <url>     default http://localhost:8585
  --async-minion-url <url> default http://localhost:8081
  --format <text|json>     json: one document on stdout, as for check -
                           verify's verdict and that of each check in it;
                           what the suite prints goes to stderr
```

### sysspec proxy

```text
usage: sysspec proxy --base-url <url> [flags]

  Serves a recording proxy until interrupted: point a suite's base URL
  at it, in any language. Every exchange is held to the contract and
  added to the run record, which 'sysspec evidence check' then reads.

flags:
  --base-url <url>      the implementation (required), as for verify;
                        --target is the old spelling
  --port <n>            default 9098
  --record <file>       default .sysspec/run-record.json
  --events-url <ws-url> listen for each published event at <url>/<operation>
  --service-dir <dir>   the service's specs (default: the pinned fetch)
  --lock <file>         default contracts.lock
  --dir <dir>           the fetch (default .contracts)
```

### sysspec evidence

```text
usage: sysspec evidence check [flags]

  Reads a run record: fails unless every exchange was valid, every
  response the contract documents was returned, every event it says is
  published was seen and every message it says is received was delivered.

flags:
  --record <file>       default .sysspec/run-record.json
  --service-dir <dir>   the service's specs (default: the pinned fetch)
  --lock <file>         default contracts.lock
  --dir <dir>           the fetch (default .contracts)
  --format <text|json>  json: one document on stdout, as for check
```

<!-- generated:cli-flags:end - task site:reference -->

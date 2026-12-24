---
title: Upgrading
description: What a new version of sysspec brings by itself, what a suite wrote once and keeps, and how to move a suite scaffolded before the catalog shipped with the CLI.
---

A suite takes a new sysspec by moving a version number. Renovate opens
that pull request, and merges it when the change is a minor or a patch
and CI is green. [Releases and versions](/releases/) says which versions
go together, what a new one may change and where its notes are.

## What moves with the pin

| What | Where the suite pins it | What a new version brings |
| --- | --- | --- |
| The CLI | `SYSSPEC: sysspec@<version>` in `Taskfile.yml` | Every gate and lint, the mock checks, `change`, `bump`, `add`, and the catalog: its source is in the package, so a new version is a new catalog. |
| The MCP server | the same `sysspec@<version>`, in `.mcp.json` | The tools an agent is served. The server ships with the CLI as `sysspec mcp`, so they are the tools that version's `sysspec tool` runs. |
| The reusable workflows | `uses: hungovercoders/sysspec/.github/workflows/sysspec-*.yml@v<major>` | CI, Pages, release tagging and the change comment. The major tag floats, so there is no pull request: the next run uses the new one. |
| The skills | the Claude Code plugin | `/plugin marketplace update`. |

## What the suite keeps

`sysspec init` wrote these once. They are short, they are the suite's,
and a new version does not touch them.

| File | What it is |
| --- | --- |
| `Taskfile.yml` | Names for the commands. Each task is a line that calls the pinned CLI, so what a task does moves with the pin. That includes the tiers: `task ci`, `task check` and `task check:fast` are `sysspec ci`, so a check a later version gains is run when the pin moves. A task that did not exist when the suite was scaffolded is not there until you add it; the command behind it is (`npx -y sysspec@<version> <command>`). |
| `.github/workflows/*.yml` | Five short callers of the reusable workflows: when each runs, and with what permissions. |
| `.githooks/` | The pre-commit and pre-push hooks, each one `task` line. |
| `.spectral.yaml`, `.gherkin-lintrc` | The suite's own lint rules. |
| `mise.toml`, `renovate.json` | The tool versions, and how they are kept current. |
| `AGENTS.md`, `CLAUDE.md`, `README.md` | What the repository tells the people and agents who open it. |

`sysspec doctor`, run in the suite, says where these files have not kept
up with what the pinned version scaffolds: a tier that still lists its
checks, a task or a workflow today's scaffold has and the suite does
not, a copy of the catalog's source, a pin Renovate does not see. They
are notes, with what to do about each; none of them stops a gate.

To see what today's scaffold would write, make one beside the suite and
compare:

```bash title="in the spec repo"
npx -y sysspec@<version> init /tmp/fresh --org <your org>
diff -u Taskfile.yml /tmp/fresh/Taskfile.yml
diff -ru .github /tmp/fresh/.github
```

A task or a workflow the suite does not have is a few lines to copy
across. Nothing breaks if you do not: an older `Taskfile.yml` runs
against a newer CLI.

## A suite with a `docs-site/`

Before sysspec 0.65.35, `init` copied the catalog's source into the
suite, as `docs-site/`: an Astro project of some fifty files. A suite
that has one is built from it, as it always was, and keeps working. Its
catalog does not change with the pin, because the copy is the suite's.

To build from the source that ships with the CLI instead:

1. Remove the copy: `git rm -r docs-site`.
2. In `Taskfile.yml`, make the two tasks that ran npm in it call the CLI:

   ```yaml
   catalog:build:
     aliases: [docs:build]
     desc: Build the catalog into ./site, from the source that ships with the pinned sysspec
     cmds:
       - npx -y {{.SYSSPEC}} catalog build {{.CLI_ARGS}}

   catalog:serve:
     aliases: [docs:serve]
     desc: Serve the catalog on this machine with live reload
     cmds:
       - npx -y {{.SYSSPEC}} catalog serve {{.CLI_ARGS}}
   ```

3. Check that `.gitignore` has `.sysspec/` and `site/`. The build puts
   the source and its packages under `.sysspec/catalog`.
4. `task catalog:build`, then `task catalog:check`.

Renovate stops opening pull requests for the site's npm packages, which
were the suite's to merge while it had the copy. They are now sysspec's:
the lockfile ships in the package and the build installs from it.

If you changed the copy, keep it: it is yours, and nothing takes it
away. `sysspec catalog eject` makes a fresh one from the pinned version,
to carry your changes onto.

## A suite whose Taskfile lists its checks

Before sysspec 0.65.36, the scaffold's tiers and CI groups each listed
their checks as tasks. Such a suite runs the checks it was scaffolded
with, and no others. To have the pinned version say what runs, replace
those six tasks:

```yaml
ci:
  desc: Full verification - identical locally and in CI
  deps: [base]
  cmds:
    - npx -y {{.SYSSPEC}} ci {{if .SERVICE}}--service {{.SERVICE}}{{end}} {{.CLI_ARGS}}

ci:gates:
  desc: CI group - the lints, the diff gates and CODEOWNERS
  deps: [base]
  cmds:
    - npx -y {{.SYSSPEC}} ci gates {{if .SERVICE}}--service {{.SERVICE}}{{end}} {{.CLI_ARGS}}

ci:catalog:
  aliases: [ci:docs]
  desc: CI group - the catalog, its diagrams and the site check
  deps: [base]
  cmds:
    - npx -y {{.SYSSPEC}} ci catalog {{if .ALL}}--all-pages{{end}} {{.CLI_ARGS}}

ci:mocks:
  desc: CI group - the mock example files answer as the contracts say, served by sysspec (no Docker)
  cmds:
    - npx -y {{.SYSSPEC}} ci mocks {{if .SERVICE}}--service {{.SERVICE}}{{end}} {{.CLI_ARGS}}

ci:microcks:
  desc: The same examples on the Microcks stack (needs Docker; not part of ci)
  cmds:
    - npx -y {{.SYSSPEC}} ci microcks {{if .SERVICE}}--service {{.SERVICE}}{{end}} {{.CLI_ARGS}}

check:fast:
  desc: Pre-commit tier - the lints over what changed, and the diff gates
  deps: [base]
  cmds:
    - npx -y {{.SYSSPEC}} ci --before commit {{if .SERVICE}}--service {{.SERVICE}}{{end}} {{.CLI_ARGS}}

check:
  desc: Pre-push tier - the checks ci runs
  deps: [base]
  cmds:
    - npx -y {{.SYSSPEC}} ci --before push {{if .SERVICE}}--service {{.SERVICE}}{{end}} {{.CLI_ARGS}}
```

With these, `task ci` needs no Docker: its `mocks` group serves the mock
example files itself. The Microcks cycle the older `ci:mocks` ran is
`ci:microcks`, which nothing runs unless you ask: on a machine with
Docker, or in CI by adding `microcks` to the matrix in
`.github/workflows/ci.yml`. A suite that keeps its older tasks keeps
running Microcks in `task ci`, as before.

A suite scaffolded before the CI groups has one job running `task ci`;
it keeps working, and `.github/workflows/ci.yml` from a fresh scaffold
is what runs the three groups in parallel.

## The MCP server

A suite scaffolded before sysspec 0.65.41 runs the MCP server as a
package of its own, with its own pin:

```json title=".mcp.json"
"args": ["-y", "sysspec-mcp@1.0.3"],
```

That pin moved apart from the CLI's, so the tools an agent was served
could be older than the ones the gates and `sysspec tool` ran. The
server now ships with the CLI. Run the one the suite already pins:

```json title=".mcp.json"
"args": ["-y", "sysspec@<the version in Taskfile.yml>", "mcp"],
```

and add `.mcp.json` to the sysspec manager's file patterns in
`renovate.json` so the two move together
([below](#a-pin-renovate-does-not-move)). `sysspec doctor` says when a
suite still has the old line. Nothing breaks if it stays: `sysspec-mcp`
is still published.

## A pin Renovate does not move

`.github/workflows/teams.yml` runs `npx -y sysspec@<version> check teams`.
A `renovate.json` scaffolded before sysspec 0.65.36 looks for the pin in
`Taskfile.yml` only, so that one stays where it was. Add the workflows
to the same manager:

```json
"managerFilePatterns": [
  "/^Taskfile\\.yml$/",
  "/^\\.github/workflows/[^/]+\\.ya?ml$/",
  "/^\\.mcp\\.json$/"
],
```

The last line is for a `.mcp.json` that runs [`sysspec mcp`](#the-mcp-server).

## "reads specs.json at schema"

The catalog's source and the data `catalog data` writes are one version
of sysspec. A suite with its own `docs-site/` can fall behind: the pin
moves, the data changes shape, and the copy still reads the old one. The
build then stops before any page, and says so. Remove the copy as above,
or eject a new one.

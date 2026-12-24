---
title: Upgrading
description: What a new version of sysspec brings by itself, what a suite wrote once and keeps, and how to move a suite scaffolded before the catalog shipped with the CLI.
---

A suite takes a new sysspec by moving a version number. Renovate opens
that pull request, and merges it when the change is a minor or a patch
and CI is green.

## What moves with the pin

| What | Where the suite pins it | What a new version brings |
| --- | --- | --- |
| The CLI | `SYSSPEC: sysspec@<version>` in `Taskfile.yml` | Every gate and lint, the mock checks, `change`, `bump`, `add`, and the catalog: its source is in the package, so a new version is a new catalog. |
| The MCP server | `sysspec-mcp@<version>` in `.mcp.json` | The tools an agent is served. |
| The reusable workflows | `uses: hungovercoders/sysspec/.github/workflows/sysspec-*.yml@v<major>` | CI, Pages, release tagging and the change comment. The major tag floats, so there is no pull request: the next run uses the new one. |
| The skills | the Claude Code plugin | `/plugin marketplace update`. |

## What the suite keeps

`sysspec init` wrote these once. They are short, they are the suite's,
and a new version does not touch them.

| File | What it is |
| --- | --- |
| `Taskfile.yml` | Names for the commands. Each task is a line that calls the pinned CLI, so what a task does moves with the pin; a task that did not exist when the suite was scaffolded is not there until you add it. |
| `.github/workflows/*.yml` | Five short callers of the reusable workflows: when each runs, and with what permissions. |
| `.githooks/` | The pre-commit and pre-push hooks, each one `task` line. |
| `.spectral.yaml`, `.gherkin-lintrc` | The suite's own lint rules. |
| `mise.toml`, `renovate.json` | The tool versions, and how they are kept current. |
| `AGENTS.md`, `CLAUDE.md`, `README.md` | What the repository tells the people and agents who open it. |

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

## "reads specs.json at schema"

The catalog's source and the data `catalog data` writes are one version
of sysspec. A suite with its own `docs-site/` can fall behind: the pin
moves, the data changes shape, and the copy still reads the old one. The
build then stops before any page, and says so. Remove the copy as above,
or eject a new one.

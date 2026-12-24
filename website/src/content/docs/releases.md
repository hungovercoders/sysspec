---
title: Releases and versions
description: What has a version, which versions go together, what a new one may change and where its notes are.
---

A suite pins one thing: `sysspec@<version>`, in its `Taskfile.yml` and
its `.mcp.json`. Everything a suite runs comes with that version, so
there is no table of compatible parts to keep.

## What has a version

The versions this site describes:

<!-- generated:release-versions:start - task site:reference -->

| Piece | Version | How a suite or a repository takes it |
| --- | --- | --- |
| `sysspec`: the CLI, the catalog's source and `sysspec mcp` | 0.65.44 | `sysspec@0.65.44` in `Taskfile.yml` and `.mcp.json` |
| The MCP server inside it | 2.0.6 | with the CLI; the server names it to a client that connects |
| `sysspec-mcp`: the same server, by itself | 2.0.6 | `npx -y sysspec-mcp@2.0.6`, or the container image |
| The skills (the Claude Code plugin) | 3.0.20 | `/plugin marketplace update` |
| The reusable workflows | `v0` | `@v0`, a tag that moves with each release of the CLI |

<!-- generated:release-versions:end - task site:reference -->

- **`sysspec`** is the package a suite pins. The gates, the lints, the
  mocks, the catalog and the MCP server are all in it, built together
  and tested together.
- **The MCP server** has a number of its own because it is also
  published by itself, as `sysspec-mcp`, for a container that only
  serves the tools. A suite never pins that number: `sysspec mcp` runs
  the server its sysspec was built with.
- **The skills** version separately, because they are text for an agent
  and change without the tools changing. A skill names only commands,
  flags and tools that exist: a check holds each to the CLI and server
  beside it, so update the plugin when you move the pin.
- **The reusable workflows** are read at a tag named for the major
  (`@v0`). It moves forward with every release, so a suite's workflows
  are never behind its pin, and never need a pull request.

Your own services' versions are a different thing: each is a
`<service>/v<version>` tag in your spec repo, and sysspec's version has
no bearing on them.

## What a new version may change

sysspec is before 1.0, so a minor can change behaviour as well as add
to it. What keeps that safe:

- **A suite's own CI decides.** Renovate opens the pull request that
  moves the pin and merges it only when `ci green` passes. A version
  that would refuse your specs, or build a broken catalog, does not
  merge by itself.
- **A stricter gate is announced.** A change that makes a gate refuse
  what it used to accept is a breaking change to sysspec, marked `!` in
  its commit and listed on [Upgrading](/upgrading/) with what to do.
- **Old spellings keep working.** A renamed command, flag or task
  answers to its old name with a warning
  ([names that changed](/cli/#names-that-changed)).
- **What you wrote is yours.** A new version never rewrites a file in
  your repository. `sysspec doctor` says where the files `init` wrote
  have fallen behind what today's scaffold would write, as notes.

## Release notes

Each release of `sysspec` is a `v<version>` tag on
[the repository](https://github.com/hungovercoders/sysspec/releases),
with notes that list the pull requests merged since the release before.
Each pull request says what changed, what was checked and what was
decided. Titles follow Conventional Commits: `feat` adds, `fix` mends,
and a `!` marks a breaking change.

Two pages are kept for what the notes cannot do:

- [Upgrading](/upgrading/) has every change that asks something of a
  suite that already exists, with the version it arrived in.
- This site is built from the same commit as the tools, and its
  reference pages are generated from them, so it describes the versions
  in the table above and no others.

## Which version am I on

```bash title="in the spec repo"
grep SYSSPEC: Taskfile.yml      # the pin
npx -y sysspec --version        # the newest published
npx -y sysspec doctor           # the tools it needs, and what has fallen behind
```

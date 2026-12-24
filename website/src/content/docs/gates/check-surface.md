---
title: check:surface
description: A change under the paths you name must move the version in the file you name.
---

**Where it runs:** wherever you put it. sysspec's own repository uses it
to hold its packages and its plugin to their version bumps; an
implementation or a library can hold itself the same way.

## What it checks

`sysspec check surface --version-file <file> --paths <a,b>` compares the
working tree with the base branch. If anything under one of the paths
differs, the version in the file has to be greater than it was at the
base. It reads `package.json` and other JSON files (`--json-key`, by
default `version`) and TOML files (`pyproject.toml`).

Versions are ordered as [`check:version`](/gates/check-version/) orders
them, and only go up.

It is the same rule the spec repo holds a contract to, for something
that is not a contract: a published package, a plugin, a chart.

## What red looks like

A source file changed and the package version did not:

```text
  src/handler.ts:2: Surface changed without a version bump  [changed-without-bump]
  package.json:3: version is 1.4.0 (base 1.4.0); bump it greater in the same change  [changed-without-bump]

What this gate checks and how to fix it: https://sysspec.dev/gates/check-surface/

sysspec check surface: REFUSED - 2 findings
```

One line for each changed file (the first twenty), on its first changed
line, and one for the version that should have moved.

## How to fix it

Raise the version in the file, in the same change. If the change should
not be released (a comment, a test), narrow `--paths` so that it names
only what is released; do not lower a version or edit the base.

```yaml title="Taskfile.yml"
  check:package:
    cmds:
      - npx -y sysspec check surface --version-file package.json --paths src/,templates/
```

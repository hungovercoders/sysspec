---
title: How big a suite can get
description: What a suite of 100 and of 300 services costs to lint, gate, publish and ask, and the budgets CI holds sysspec to.
---

sysspec is measured against a generated suite of 100 services and one of
300, on every change to it. Each service is a copy of the one
`sysspec init` writes: an OpenAPI contract, an AsyncAPI contract, a data
contract, a feature file and mock examples. Around them are a team for
every four services, a domain for every twelve with its concepts and a
client that has a journey, events consumed between services, and five
release tags a service.

The table is what each step takes on that suite, and the budget it is
held to. A change to sysspec that takes a step past its budget fails
`ci (scale)`.

<!-- generated:scale-budgets:start - task site:reference -->

| | 100 services: today | budget | 300 services: today | budget |
| --- | --- | --- | --- | --- |
| `lint manifest` | 0.9 s | 5 s | 2.6 s | 8 s |
| `lint features` | 0.7 s | 5 s | 1.1 s | 5 s |
| `lint specs` | 21.2 s | 65 s | 62.3 s | 190 s |
| `lint datacontracts` | 69.7 s | 210 s | 216.7 s | 650 s |
| `bump`, one service changed | 0.6 s | 5 s | 1.8 s | 6 s |
| `check version` | 0.7 s | 5 s | 2.1 s | 7 s |
| `check compat` | 0.5 s | 5 s | 1.6 s | 5 s |
| `check intent` | 0.2 s | 5 s | 0.3 s | 5 s |
| `change` | 2.1 s | 10 s | 6.6 s | 20 s |
| `docs data`, five release tags a service | 15.9 s | 50 s | 51.4 s | 155 s |
| the catalog build | 17.5 s | 55 s | 103.8 s | 315 s |
| the catalog on disk | 171 MB | 215 MB | 1291 MB | 1615 MB |
| the MCP server, until it answers | 0.1 s | 3 s | 0.1 s | 3 s |
| the slowest MCP tool call | 2.3 s | 7 s | 8.2 s | 25 s |
| the largest MCP response | 36 KB | 45 KB | 109 KB | 137 KB |

<!-- generated:scale-budgets:end - task site:reference -->

"Today" is one run on a four-core machine, and CI's runners differ, so a
budget is set well above it: it is there to catch a step that has
become several times slower or larger, not a slow day.

## What the steps are

- **The lints** run over the whole suite, as CI runs them. The
  pre-commit hook lints [what changed](/cli/#scoping-a-run), which takes
  what those services take, whatever the size of the suite.
- **The diff gates and `bump`** run on a branch that adds one scenario to
  one service, against the suite's `main`.
- **`docs data`** reads the specs and every release tag for the
  catalog's change history, and carries the change report. **The catalog build** is the site it makes,
  with its size on disk.
- **The MCP server** is started on the suite and asked one question of
  each kind: the slowest answer and the largest are what is held.

## Run it

```bash title="in the sysspec repository"
task scale COUNT=100     # or any size; 100 and 300 have budgets
```

It writes the suite to `.scale/<count>/`, which stays there to look at:
it is a spec repository like any other, so `task`, the catalog and an MCP
client all work on it. `node cli/test/fixtures/scale-suite.mjs <dir> <services> [tags]`
writes one anywhere.

The budgets are in `cli/test/scale/budgets.json`. Raising one is a
change like any other: the pull request says why the step costs more.

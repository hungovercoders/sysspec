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
| `lint manifest` | 1.1 s | 5 s | 2.5 s | 8 s |
| `lint features` | 0.9 s | 5 s | 0.9 s | 5 s |
| `lint specs` | 9.6 s | 30 s | 27.8 s | 85 s |
| `lint datacontracts` | 9.5 s | 30 s | 23.7 s | 75 s |
| `bump`, one service changed | 0.6 s | 5 s | 1.5 s | 5 s |
| `check version` | 0.4 s | 5 s | 0.9 s | 5 s |
| `check compat` | 0.3 s | 5 s | 0.6 s | 5 s |
| `check intent` | 0.2 s | 5 s | 0.3 s | 5 s |
| `change` | 0.7 s | 5 s | 1.1 s | 5 s |
| `catalog data`, five release tags a service | 2.6 s | 10 s | 6 s | 20 s |
| the catalog build | 10.7 s | 35 s | 27.3 s | 85 s |
| the catalog on disk | 42 MB | 55 MB | 124 MB | 150 MB |
| a service's page in the catalog | 45 KB | 100 KB | 49 KB | 100 KB |
| the catalog's overview page | 36 KB | 100 KB | 48 KB | 100 KB |
| `site check --sample` of the catalog | 96.2 s | 300 s | - s | - s |
| the MCP server, until it answers | 0.1 s | 3 s | 0.1 s | 3 s |
| the slowest MCP tool call | 0.2 s | 1 s | 0.4 s | 2 s |
| the largest MCP response | 41 KB | 50 KB | 41 KB | 50 KB |

<!-- generated:scale-budgets:end - task site:reference -->

"Today" is one run on a four-core machine, and CI's runners differ, so a
budget is set well above it: it is there to catch a step that has
become several times slower or larger, not a slow day. A page of the
catalog is held to 100 KB whatever it measures.

[From one service to many](/growing/) is what to do about it as a suite
grows: what to turn on at ten services, at thirty and at a hundred.

## What the steps are

- **The lints** run over the whole suite, as CI runs them. The
  pre-commit hook lints [what changed](/cli/#scoping-a-run), which takes
  what those services take, whatever the size of the suite.
- **The diff gates and `bump`** run on a branch that adds one scenario to
  one service, against the suite's `main`.
- **`catalog data`** reads the specs and every release tag for the
  catalog's change history, and carries the change report. **The catalog build** is the site it makes,
  with its size on disk and the weight of two of its pages. At 100
  services the built catalog is then held to **the sampled site
  check**, as a scaffolded suite's `task catalog:check` runs it.
- **The MCP server** is started on the suite and asked one question of
  each kind, a name that is not there among them: the slowest answer and
  the largest are what is held. No answer grows with the suite without
  saying so: `list_services` returns 100 services a call and where the
  next begin, `search_specs` a page of its hits, and a name that is not
  found the nearest few.

## The catalog of a large suite

Up to 30 services the catalog lists every service and its pages in the
sidebar, and the overview has a card for each. Past 30 it is arranged
by domain, so that no page grows with the suite:

- **The sidebar** lists the domains, each with how many services it
  has. On a service's pages its own domain is open: that service's
  pages, and the other services of the domain as links.
- **Services** (`/services/`) lists every service by domain, with a
  filter over name, domain, team and summary; `?q=` in its address
  carries the filter. From the overview a service is a domain away, or
  one word in that filter or in the search.
- **The overview** has a card for each domain. Its graph is fetched when
  the page is open, and starts with every domain folded to one node (as
  it does past 12 services, where there is more than one domain);
  the graph as a table is a page of its own (`/connections/`).
- **A service's graph** carries that service's neighbourhood and no
  more, as it always drew.
- **What's new** lists the 100 newest releases; each service's
  changelog has all of its own. **Fields** is paged by name once its
  rows are too many for one page.

**Ask these specs** reads the specs in parts at any size, 20 services
to a part: a question about one service fetches the part it is in, and
a search fetches them all. Past 30 services its forms' lists are
fetched when the page is open, and its worked answer to "which
services make up this system" lists the first twelve.

`task catalog:check`, which a push waits for, checks every link of every
page and loads one page of each kind in the browser
([`site check --sample`](/cli/#site)): what it takes does not grow
with the suite.

A suite that declares no domains is arranged the same way under the
one heading, so declare them ([domains](/model/#domains)) before the
suite is large.

## Run it

```bash title="in the sysspec repository"
task scale COUNT=100     # or any size; 100 and 300 have budgets
```

It writes the suite to `.scale/<count>/`, which stays there to look at:
it is a spec repo like any other, so `task`, the catalog and an MCP
client all work on it. `node cli/test/fixtures/scale-suite.mjs <dir> <services> [tags]`
writes one anywhere.

The budgets are in `cli/test/scale/budgets.json`. Raising one is a
change like any other: the pull request says why the step costs more.

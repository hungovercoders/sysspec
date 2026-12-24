---
title: From one service to many
description: What a suite meets at one service, at ten, at thirty and at a hundred, what to turn on at each, and what a split costs.
---

A suite of one service and a suite of three hundred are the same files
and the same commands. What changes is which parts of sysspec are doing
the work. This page is the order to turn them on in, with a link to
where each is described.

| The suite has | What starts to hurt | What answers it |
| --- | --- | --- |
| One service | Nothing yet | [`sysspec init`](/getting-started/), or [`sysspec import`](/adopting/) for a contract that already exists |
| A second service, or a client | Two things now depend on one contract | A [spec repo](/repositories/) of its own, `consumes` and `calls` in the manifests, [`check compat`](/gates/check-compat/) |
| A second team | Someone changes a contract that is not theirs | [Teams](/model/#teams), [`CODEOWNERS`](/gates/codeowners/) written from them, the [change report](/gates-and-ci/#what-a-change-reaches-before-it-merges) on every pull request |
| About ten services | A commit waits for lints of services it did not touch | [Scoped runs](/cli/#scoping-a-run): the pre-commit hook lints what changed |
| About thirty | Nobody can hold the whole system in their head; the catalog's sidebar is a wall | [Domains](/model/#domains): the catalog [arranges itself by domain](/scale/#the-catalog-of-a-large-suite) past thirty services |
| A hundred and more | CI time, and the size of everything | The [measured budgets](/scale/); CI's parallel groups; a split, last |

## One service

Everything is in one place and there is nothing to coordinate. An API
that stands alone can even keep its specs
[beside its code](/repositories/#one-api-one-repository). Write the
contract, the scenarios and the examples, and keep `task ci` green.

## A second service, or a client

This is when the specs move to a repository of their own, if they are
not in one already: two repositories that each hold "the" contract
drift, and nothing can check one against the other.

- `sysspec add service` writes the second service as a draft, which
  changes freely until its owner publishes it.
- What it reads of the first goes in its manifest: `consumes` for an
  event, `calls` for an operation. From then on `lint manifest` holds
  the consumer's copy of a message to the producer's, and `impact`
  names it whenever the producer changes.
- A UI, a report or a partner's integration is a
  [client](/model/#clients), declared the same way.

## A second team

- Give each team its entry in [`teams.yaml`](/model/#teams), with how to
  reach it and its GitHub team.
- `task codeowners` writes `CODEOWNERS` from the manifests. With
  "Require review from Code Owners" on, a contract's owner approves a
  change to it, and nobody else has to.
- The `change` workflow comments on each pull request with who the
  change reaches. Consumers are told; the owner approves.
- Require the one `ci green` check, not each job.

[One spec repo, many teams](/repositories/#one-spec-repo-many-teams) has
each of these in full.

## About ten services

What a commit waits for should be what it changed.

- The pre-commit hook lints the services with a changed file
  (`--changed`), so its time does not grow with the suite.
- Every lint and gate takes `--service`, `--domain` and `--team`, for
  working on one part: `task lint SERVICE=orders`.
- The pre-push hook and CI still run everything. CI runs it as
  parallel groups (`gates`, `catalog`, `mocks`), so the slowest group is
  the wait, not the sum.

## About thirty

- Declare [domains](/model/#domains) before this point, not after: past
  thirty services the catalog is arranged by them, and a suite with none
  is one long list under one heading.
- `strict_ownership` on a domain says its team owns every service in it.
- A domain can say what its words mean
  ([business concepts](/model/#concepts)), which is when
  "customer" stops meaning three things.
- The MCP tools page their answers and say so, so an agent's context is
  not spent on a list of every service.

## A hundred and more

[How big a suite can get](/scale/) has what each step costs at 100 and
300 services, measured on every change to sysspec and held to a budget.
The short version: the diff gates take about a second at any size; the
lints and the catalog build grow with the suite and are the ones to
watch.

To keep CI fast without splitting:

- Leave the groups parallel, and require `ci green`.
- `task catalog:check` loads one page of each kind and checks every
  link, so it does not grow with the suite. `ALL=1` is for a release of
  the catalog itself, not for every push.
- The mock checks need no Docker and no service start-up. The Microcks
  group is opt-in; leave it off unless you need its conformance run.
- Do not scope CI. A scoped run holds a service's own files and not the
  suite's (`teams.yaml`, `domains.yaml`, concepts), and a full run is
  what proves that a change to one service broke no other.

## Splitting a suite

Keep one spec repo for as long as you can. A split is for when the size
of the repository, not of any one change, is what slows people down.
What it costs is in
[Splitting the spec repo](/repositories/#splitting-the-spec-repo): the
graph, `impact` and the copy check all stop at the repository's edge.

When you do, cut along a domain, which is owned by one team and whose
services change together:

1. **Make the second suite** with `sysspec init`, and move the domain
   into it: its services' folders under `specs/`, their mock examples,
   its entry in `domains.yaml`, its teams, and its concepts file.
2. **Carry the release tags.** An implementation pins
   `<service>/v<version>` in the repository its `contracts.lock` names.
   The tags of the services that moved have to exist in the new
   repository, at commits that hold those contracts, before anything
   re-pins.
3. **Declare the other side.** In each suite, a service across the cut
   that something still uses becomes an
   [external system](/model/#external-systems): its channels and
   operations are listed, and a copy of its contract can sit beside the
   manifest with where it came from. `lint manifest` then holds what is
   used to what is declared, as it does for any third party.
4. **Re-pin.** Each implementation and consumer of a moved service
   changes `repo` in its `contracts.lock` and runs `sysspec fetch`.

sysspec has no command that does a split. Steps 1 and 2 are git; 3 and
4 are the ordinary commands.

## Several systems in one organisation

A suite is one system: one `system.yaml`, one graph, one catalog, one
set of teams. Two systems are two suites, and each sees the other the
way it sees any outside party, as external systems it declares. That is
right for systems that change apart and are owned apart. For parts of
one product, prefer one suite with domains: what you get from a shared
graph is most of what sysspec is for.

A team that works in both is declared in both `teams.yaml` files, and
`sysspec check teams` holds each to the same GitHub team.

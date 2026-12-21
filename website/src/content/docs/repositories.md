---
title: Setting up repositories
description: One spec repo for the system, one repo for each thing built from it, and when to do otherwise.
---

sysspec assumes the specs and the things built from them live apart. The
specs change by review, are released by tag, and are pulled by whoever
builds against them; nothing built from a spec can change it on the way.

## The recommended layout

| Repository | Holds | Does |
| --- | --- | --- |
| **The spec repo**, one for the system | `specs/`: every service and client, `system.yaml`, `domains.yaml`, `teams.yaml`; the mock example files | Runs the gates on every change, tags each service release `<service>/v<version>`, publishes the catalog and the MCP endpoint |
| **An implementation repo**, one for each service | The service's code, and a [`contracts.lock`](/contracts-lock/) pinning the release it implements | Fetches the pinned contracts read-only, and proves itself with `sysspec verify` |
| **A client repo**, one for each UI, integration, report or job | The client's code, and a `contracts.lock` pinning the releases it uses | Builds against the pinned mocks; is declared in the spec repo as a [client](/model/#clients) |

Start the spec repo with [`sysspec init`](/getting-started/). An
implementation repo is usually made from a stack template, which follows
[the template protocol](/template-protocol/); what it builds against is
described in [Implement or consume a service](/implement-and-consume/).

## Why the specs get their own repo

- **One graph.** Who produces a channel, who consumes it, which client
  calls which operation and which team to talk to are answered from one
  place. `lint:manifest` can only hold a consumer's copy of a message to
  its producer's, or a client's calls to a contract, when both are in
  front of it.
- **One review.** A contract change and the list of who it reaches are in
  the same pull request, seen by the teams it reaches.
- **Released, not shared.** An implementation pins a tag and its commit.
  It moves to a new contract when it chooses to, by a pin bump, and a
  spec change never lands in its build unannounced.
- **The spec cannot be bent to fit the code.** The fetched contracts are
  read-only. A test that fails is fixed in the code, or the spec is
  changed in its own repo, through its own gates.

## What changes where

| You want to | Change | In |
| --- | --- | --- |
| Add or change behaviour | the feature file and contract, with version bumps | the spec repo |
| Build that behaviour | the code, after bumping the pin | the implementation repo |
| Use a new operation from a UI | the client's `client.yaml` | the spec repo |
| Then build on it | the code, after bumping the pin | the client repo |
| Add a team, a domain or a member | `teams.yaml`, `domains.yaml` | the spec repo |

## One API, one repository

An API that stands alone - one team, no other service of yours depending
on it - can keep its specs beside its code. The stack templates do this:
`specs/` in the repository is the requirement, and the same gates hold it.
That is the right start for a single service.

It stops being right when a second service or a client depends on it. Two
repositories that each hold "the" contract will drift, and nothing can
check one against the other. Move the specs into a spec repo then, and
have the API pin them like every other implementation.

## Splitting the spec repo

Keep one spec repo for as long as you can. Split it by domain only when
its size is what slows people down - reviews queue behind unrelated
teams, or CI takes too long for a one-line change. What a split costs:

- the system graph, `impact` and `talk_to` stop at the repo's edge
- a consumer's copy of a message can no longer be held to a producer in
  another repo
- teams and domains are declared more than once

A domain is the only sensible line to cut along: it is owned by one team
and its services change together.

## What does not go in the spec repo

Implementation code, infrastructure, secrets, and anything about a UI
that no gate could check: layouts, components, design tokens, copy.

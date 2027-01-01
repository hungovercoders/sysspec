---
title: Setting up repositories
description: One spec repo for the system, one repo for each thing built from it, and when to do otherwise.
---

sysspec assumes the specs and the things built from them live apart. The
specs change by review, are released by tag, and are pulled by whoever
builds against them; nothing built from a spec can change it on the way.
(The names used here - spec repo, implementation repo, consumer repo,
pin - are in the [glossary](/glossary/).)

## The recommended layout

| Repository | Holds | Does |
| --- | --- | --- |
| **The spec repo**, one for the system | `specs/`: every service and client, `system.yaml`, `domains.yaml`, `teams.yaml`; the mock example files | Runs the gates on every change, tags each service release `<service>/v<version>`, publishes the catalog and the MCP endpoint |
| **An implementation repo**, one for each service | The service's code, and a [`contracts.lock`](/contracts-lock/) pinning the release it implements | Fetches the pinned contracts read-only, and proves itself with `sysspec verify` |
| **A consumer repo**, one for each UI, integration, report or job | The client's code, and a `contracts.lock` pinning the releases it uses | Builds against the pinned mocks; is declared in the spec repo as a [client](/model/#clients) |

A repository that builds every service itself pins them all in one lock,
with [`sysspec pin --all`](/contracts-lock/#the-whole-system).

Start the spec repo with [`sysspec init`](/getting-started/). An
implementation repo is usually made from a stack template, which follows
[the template protocol](/template-protocol/); what it builds against is
described in [Implement or consume a service](/implement-and-consume/).
[From one service to many](/growing/) says what to turn on as the suite
grows.

### Stack templates

A stack template is a repository to start a service from, with the
platform already built: the router, the infrastructure, the local
emulator and the CI. One is public:

- [template-aws-api](https://github.com/hungovercoders/template-aws-api):
  an AWS Lambda API, driven by an OpenAPI contract and Gherkin feature
  files in the same dialect as sysspec. It keeps its specs in its own
  `specs/` folder, which suits
  [one API in one repository](#one-api-one-repository), and a repository
  made from it becomes an implementation repo by
  [taking a pin](/template-protocol/#how-a-template-takes-a-pin):
  `task spec:pin` makes `specs/` the pinned release of a service.

Any repository can be an implementation without a template:
[the template protocol](/template-protocol/) is the list of what it has
to offer, and `sysspec template check` holds it to that.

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
| Then build on it | the code, after bumping the pin | the consumer repo |
| Add a team, a domain or a member | `teams.yaml`, `domains.yaml` | the spec repo |

## One API, one repository

An API that stands alone - one team, no other service of yours depending
on it - can keep its specs beside its code. The stack templates do this:
`specs/` in the repository is the requirement, and the same gates hold it.
That is the right start for a single service.

It stops being right when a second service or a client depends on it. Two
repositories that each hold "the" contract will drift, and nothing can
check one against the other. Move the specs into a spec repo then, and
have the API pin them like every other implementation: in a repository
made from a stack template, `task spec:pin` does that, and takes the copy
that was committed out of git.

## One spec repo, many teams

Sharing a repository does not mean anyone can change anyone's contract.
Four things make one repo work for many teams:

- **A contract's owner approves a change to it.** Every service, client
  and domain names its owning team, and [`teams.yaml`](/model/#teams)
  can name each team's GitHub team. `task codeowners` writes GitHub's
  `CODEOWNERS` from them: a service's folder and mock examples to its
  owner, a client's folder to its owner, a domain's concepts to the
  domain's owner, and the rest of `specs/` to the `owner` in
  `system.yaml`. Turn on "Require review from Code Owners" for the
  default branch. The file is never kept by hand: it is a marked block
  that the command replaces, and `task check` fails when it is not what
  the manifests say.
- **One check is required.** CI runs as parallel groups, and `ci green`
  passes when all of them have. Require that one, and a group added later
  is required with it.
- **The teams a change reaches are told, not asked.** The
  [change report](/gates-and-ci/#what-a-change-reaches-before-it-merges) on each pull request names the services, clients
  and teams that use what changed. A consumer should hear of a change; it
  is the owner who approves it.
- **A push waits for what it changed.** The pre-commit hook lints the
  services a change touches, and every lint and gate takes
  [a scope](/cli/#scoping-a-run): some services, a domain or a team.
  [How big a suite can get](/scale/) says what a full run costs at 100
  and 300 services.

### A private spec repo

The tools fetch contracts with git itself. `contracts.lock` names the
spec repo as `owner/repo`, which is read as its `https://github.com`
address, or as any address git accepts. Whatever builds from the specs
needs read access to them:

- an implementation or consumer repo's CI, through a deploy key or a token
  that git is configured to use for the spec repo
- Renovate, which bumps the pins: it has to be able to read the spec
  repo's tags

### GitHub

The workflows, the catalog's publishing, `check teams`, `codeowners` and
the `owner/repo` shorthand are written for GitHub. The lints, the gates,
the mocks and `verify` need only git, and run anywhere.

## Splitting the spec repo

([From one service to many](/growing/#splitting-a-suite) has the steps.)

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

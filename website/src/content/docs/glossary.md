---
title: Glossary
description: One line a term. Each word here means one thing, everywhere in sysspec.
---

Each word means one thing, in these pages, in what the commands print and
in the skills. Where a thing had several names, the others are retired
and a check keeps them out.

## The specs

| Term | Means |
| --- | --- |
| **suite** | All the specs of one system: everything under `specs/`. |
| **spec repo** | The repository a suite lives in. It holds specs and no implementation ([Setting up repositories](/repositories/)). |
| **system** | What the suite describes as a whole, named in `specs/system.yaml`. |
| **service** | A part of the system whose behaviour the suite specifies: it has a manifest, contracts, feature files and a version, and an implementation is held to it ([the model](/model/)). |
| **client** | Something at the system's edge that uses services and is not specified itself: a UI, a partner's integration, a report, a job. It lists what it uses and the journeys it takes ([clients](/model/#clients)). |
| **consumer** | A role, not a kind: whatever uses a service's contract. A client always is one; a service is one of each service it lists under `consumes` or `calls`. |
| **external system** | A system outside the suite that services depend on, declared so the dependency is visible ([external systems](/model/#external-systems)). |
| **domain** | A business problem area the system is divided into, declared in `specs/domains.yaml`; a service is in one ([domains](/model/#domains)). |
| **team** | Who owns services, clients and domains, and how to reach them, declared in `specs/teams.yaml` ([teams](/model/#teams)). |
| **owner** | Of a service, a client or a domain: a team. Of a concept: the service that is its source of truth. |
| **concept** | A business term a domain defines once, with its rules, linked to the contracts that carry it ([concepts](/model/#concepts)). |
| **org** | The reverse-DNS name every event type starts with, such as `com.acme`. |
| **manifest** | `service.yaml`, `client.yaml` or `external.yaml`: what the thing is, its version and its artifacts. |
| **artifact** | A file a manifest declares: a contract, a feature file, a service level. |
| **gated artifact** | An artifact that cannot change without the version bumps and the stated intent the gates ask for. Contracts, feature files and service levels are gated. |
| **contract** | An OpenAPI, AsyncAPI or ODCS file: the shape of an interface. A feature file is gated too, and is not a contract. |
| **feature file** | Acceptance criteria in Gherkin: what a service must do, a scenario at a time. |
| **journey** | A client's feature file: what the client does with the operations it uses. |
| **operation** | One thing a contract lets a caller do, by its id: an HTTP operation, or an event sent or received. |
| **channel** | Where an event travels, by its address (`orders.placed.v2`). Services `produce` and `consume` channels. |
| **a file per live major** | A contract is `contracts/<kind>.v<N>.yaml`; a breaking change is a new file beside the old one ([a file per live major](/model/#a-file-per-live-major)). |

## Changing them

| Term | Means |
| --- | --- |
| **gate** | A check a change must pass to merge. `task ci` is all of them. |
| **lint** | A gate over the specs as they are: `lint specs`, `lint features`, `lint datacontracts`, `lint manifest`. |
| **diff gate** | A gate over what a change does against a base: `check version`, `check compat`, `check intent`. |
| **base** | The git ref a change is read against: `origin/main`, or a pull request's base branch. |
| **tier** | How much runs when: `check:fast` before a commit, `check` before a push, `ci` for the whole answer ([gates and CI](/gates-and-ci/)). |
| **bump** | The version change a gated change owes, to the artifact and to its service. `sysspec bump` writes it. |
| **release** | A service at a version, as the tag `<service>/v<version>` on the spec repo's main branch. |

## Building against them

| Term | Means |
| --- | --- |
| **implementation repo** | The repository that builds a service. |
| **consumer repo** | The repository that builds something that uses a service: a client, or another service. |
| **pin** | The one release a repository builds against, recorded in `contracts.lock` ([contracts.lock](/contracts-lock/)). A lock can hold several: a client's, or [the whole system's](/contracts-lock/#the-whole-system). |
| **fetch** | The pinned specs and mocks, checked out read-only into `.contracts/`. |
| **verify** | `sysspec verify`: the definition of done for a repository with a pin. |
| **run record** | What `verify` saw the suite exchange with the implementation, which the evidence check reads. |
| **null service** | A service that answers `200 {}` to everything and publishes nothing. A suite must fail against it entirely: one that passes against nothing checks nothing. It is the negative control of the experiment. |
| **mock example file** | The requests, responses and events the mocks answer with, beside the specs in `mocks/` ([mock example files](/mocks-examples/)). |
| **Microcks stack** | The mocks run by Microcks in Docker: `mocks up`, `mocks load`. |
| **served mocks** | The same examples served by sysspec itself, with no Docker: `mocks serve`, and what `verify --against-mocks` uses. |
| **mock checks** | The gates over the mocks: `contract:test`, `mocks:test` and `mocks:parity`. |
| **stack template** | A repository template for one stack that an implementation repo is made from, held to [the template protocol](/template-protocol/). |

## What sysspec is made of

| Term | Means |
| --- | --- |
| **CLI** | The `sysspec` npm package: the gates, the catalog, the mocks, `verify` and `init` ([CLI](/cli/)). |
| **MCP server** | Read-only tools over a suite, for agents and people: `sysspec mcp` from the CLI, or the `sysspec-mcp` npm package by itself ([MCP server](/mcp/)). |
| **catalog** | The site generated from a suite: its services, contracts, feature files, graph and history. This website is not it; this website documents sysspec. |
| **plugin** | The Claude Code plugin that carries the skills ([plugin and skills](/plugin-and-skills/)). |
| **skill** | Instructions an agent follows for one job: writing a service's specs, implementing one, consuming one. |
| **scaffold** | What `sysspec init` writes: a suite that is green from the first commit. |
| **demo** | The commerce suite in sysspec's own repository, and its catalog at demo.sysspec.dev ([the live demo](/demo/)). |

## Retired names

These are not used any more. A check (`task check:terms`) fails a page,
a message or a skill that brings one back.

| Retired | Say |
| --- | --- |
| spec suite, spec tree | suite |
| spec repository, specs repository | spec repo |
| docs site, generated docs, generated site, spec catalog | catalog |
| falsifiability gate, negative control (as a name) | null service |
| mock stack | Microcks stack |
| mock cycle | mock checks |
| toolkit, machinery | sysspec, or the part meant: the CLI, the MCP server, the plugin |
| client repo, consuming repo | consumer repo |

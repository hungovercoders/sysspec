---
title: Getting started
description: The one first step - what to install, a suite scaffolded and green with no Docker, and a first question answered.
---

This is the first step, and the only one: from nothing to a suite that
is green and has answered a question. Everything else on this site
starts from what it leaves you with. A suite is all the specs of one
system; the [glossary](/glossary/) has every term, a line each.

## Before you start

You need three things installed:

- **Node 20 or later**, which brings `npx`.
- **git**.
- **[mise](https://mise.jdx.dev)**, which installs the rest at the
  versions the suite pins: [Task](https://taskfile.dev), `oasdiff`, `uv`.

Docker is not needed. `npx -y sysspec doctor` says which of the tools
this machine has, and how to get the rest.

## 1. Scaffold it

```bash title="anywhere: this creates the spec repo"
npx -y sysspec init my-specs --org com.acme
cd my-specs
git init -b main
mise install && task setup   # pinned toolchain + the git hooks
git add -A && git commit -m "chore: scaffold specs"   # runs the hook
```

`--org` is the reverse-DNS name every event type in the system starts
with. The suite has one starter service, `greeter`, which is the one
[the course](/course/) works on. For a suite named for your own system
from the first commit, say so: `--system "Acme Commerce" --domain Sales
--service orders --thing order` gives the same starter under those
names.

## 2. See it green

```bash title="in the spec repo"
task ci
```

That is every lint, the diff gates, the catalog built and checked in a
browser, and the mocks served and asked for every example. It ends:

```text
  ok       sysspec lint
  ok       sysspec check
  ok       sysspec codeowners --check
  ok       sysspec catalog build
  ok       sysspec catalog diagrams
  ok       sysspec site check --dir site --base-path / --sample
  ok       sysspec mocks test --serve

note: 4 things in specs/system.yaml, specs/teams.yaml and specs/domains.yaml are still the scaffold's starter text - sysspec doctor lists them
sysspec ci (all): ok - 7 of 7 check(s) passed
```

`task ci` is the definition of green, the same here and in CI, and it
needs no Docker: the mocks it checks are served by sysspec itself.
(`task ci:microcks` runs them on the Microcks stack as well, for a suite
that wants a second engine's word. That one needs a running Docker
daemon.)

The note is the scaffold being honest: it wrote a sentence where the
system's summary goes, and one for the team and the domain, and they
are yours to replace. Until you do, the catalog leaves them out and
says so on its home page.

## 3. Ask it a question

The specs are data, and the suite answers questions about them. Who
publishes `greeter.greeted.v1`, who listens, and who do I talk to?

```bash title="in the spec repo"
task trace -- greeter.greeted.v1
```

```text
greeter.greeted.v1
  produced by: greeter
  consumed by: -
  in greeter: message greeter_greeted_v1, operation publish_greeter_greeted_v1 (send), type com.acme.greeter.greeted.v1
  talk to:
    greeter: team-greeter (email:team-greeter@example.com)
```

`task list` is what the suite has, `task impact` is who a change would
reach, and `task tool` is every tool of the MCP server at a terminal.
An agent gets the same answers: the scaffold's `.mcp.json` wires them,
so opening the repository in Claude Code or any MCP client is enough.
[Ask the specs](/ask-the-specs/) has the rest.

## 4. Make a first change

[Lesson 1 of the course](/tutorial/) starts here, in this repository: it
adds a field to the event, watches a gate refuse it, says what the field
is for and goes green, in about ten minutes. The course then carries the
same suite on to a second service, a breaking change, an implementation
held to a pinned release and a consumer of it.

## When it has a remote

Three settings on the repository, once, and none of them is in a file:

- **Require the `ci green` check on `main`** (Settings, Branches or
  Rulesets). The `ci` workflow runs `task ci` as parallel jobs, and
  `ci green` is the one check that stands for all of them.
- **Pages: set the source to GitHub Actions** (Settings, Pages). The
  `pages` workflow publishes the catalog on every merge to `main`.
- **Enable Renovate** on the repository. It moves the sysspec pins, and
  merges the minors and patches that are green.

From then on every pull request that touches `specs/` gets one comment,
kept up to date: what the change does, whether the gates allow it, and
which services, clients and teams it reaches. `task change` prints the
same report before you push
([what a change reaches](/gates-and-ci/#what-a-change-reaches-before-it-merges)).

Merges to `main` publish each changed service as a `<service>/v<version>`
git tag, which is the release an
[implementation or a consumer](/implement-and-consume/) pins.

## What arrives by reference

The scaffold owns its specs, and a thin layer that says how sysspec is
run on them: a `Taskfile.yml` whose tasks each call the CLI, five short
workflows that call sysspec's, two git hooks and the lint rules. What
does the work arrives by reference and stays current without you copying
anything:

| Piece | Reference | Updates via |
| --- | --- | --- |
| Gates, mocks, the catalog | `sysspec@X` pin in `Taskfile.yml` | Renovate (npm), minor/patch automerge |
| MCP server | the same `sysspec@X`, in `.mcp.json` (`sysspec mcp`) | with the CLI: one pin |
| CI / Pages / release tagging | `uses: hungovercoders/sysspec/.github/workflows/sysspec-*.yml@v<major>` | floating major tag |
| Agent skills | Claude Code plugin | `/plugin marketplace update` |

[Upgrading](/upgrading/) says what a new version brings and what a suite keeps.

## What you get

- A `specs/` tree with a starter service (manifest, an OpenAPI contract,
  an AsyncAPI contract, a data contract and a feature file) that already
  passes every gate. It is called `greeter`, which is the service
  [the course](/course/) works on. To start under your own service's
  name, add `--service orders --thing order` to `init`: the same starter,
  named for the service and for what it is about.
- A `specs/system.yaml` naming the system those services add up to, with
  its title, event namespace and, optionally, the `mcp:`
  endpoint your specs are served on. It annotates every page of your
  catalog, so the site is unmistakably yours rather than a generic
  "System specs". `--system` and `--org` seed it, and you edit it in
  place from there.
- A `specs/domains.yaml` declaring the business domain the starter
  service sits in (`--domain` names it) and the team that owns it. A
  service's `domain` has to be a domain in this file.
- A `specs/teams.yaml` declaring the team that owns the starter service
  and how to reach it. A service's `owner` has to be a team in this file.
- A [catalog](/catalog/) (Astro/Starlight) rendering your services, contracts
  and system graph, deployable to GitHub Pages out of the box. Its
  source is not in your repository: `task catalog:build` builds it from
  the pinned sysspec, so a new version is a new catalog. It carries
  an **Ask these specs** page: questions about your own services answered
  when the site is built, the tools to try in the page with no client, a
  payload checker, and how to connect an MCP client, so colleagues who
  will never open the repo can still [interrogate it](/ask-the-specs/).
- Mock example files under `mocks/`, one for each API: sysspec serves
  them, so consumers can build against mocks before any implementation
  exists, and holds each example to its contract. Every contract needs
  one ([mock example files](/mocks-examples/)).
- Renovate wiring, so sysspec updates arrive as pin-bump PRs and green minors
  auto-merge.
- An `AGENTS.md` (and a `CLAUDE.md` that imports it), so a coding agent
  opening the repository knows the specs are gated, that requirements are
  yours to state, and which skill to follow to write one.

## Add to it

After `init`, each addition is one command, run at the root of the spec
repo. Each writes what the manifest lint asks of the thing added, and
prints the files it wrote:

```bash title="in the spec repo"
task add -- team team-payments --contact 'slack:#payments'
task add -- domain payments --owner team-payments --summary "Taking money, and giving it back."
task add -- service payments --http --events --thing payment --domain payments --owner team-payments
task add -- client storefront --type ui --summary "The shop customers buy from." \
  --calls payments:create_payment_v1
```

- **A service** is added as a draft: it has no releases, and the version
  gates leave it alone, until `status: draft` is taken out of its
  manifest. With `--http`, `--events` or `--data` it gets a starter
  contract of that kind, a feature file with a tagged scenario for every
  operation, and the mock examples. The starter records a name and looks
  the record up; it is there so that the gates and the mocks have
  something to run, and to be replaced. With no flag it gets its
  manifest and nothing else.
- **What is the owner's to say is asked for, never filled in**: a team's
  contact, a domain's summary and what a client uses are required, and a
  concepts file starts with one concept and its definition
  (`task add -- concepts payments --concept payment --definition "..." --owner payments`).
- `task add -- --help` lists every flag.

## Where to next

- Have a contract with callers already? [Bring it in as it stands](/adopting/).
- Decide [how to set up your repositories](/repositories/): one for the
  specs, one for each thing built from them.
- Understand [the model](/model/), which covers services, gated artifacts
  and versioned change.
- Learn the [authoring conventions](/conventions/) the linters enforce.
- [Ask your specs questions](/ask-the-specs/), which is the fastest payback
  and not only for agents.
- Point an agent at your specs with the [MCP server](/mcp/), and give it
  the processes with the [Claude Code plugin](/plugin-and-skills/).

---
title: Getting started
description: Scaffold a suite that is green from the first commit.
---

Start a suite of your own (a suite is all the specs of one system; the
[glossary](/glossary/) has every term, a line each):

```bash
npx -y sysspec init my-specs --org com.acme \
  --system "Acme Commerce" --domain Commerce
cd my-specs
git init
mise install && task setup   # pinned toolchain + the git hooks
git add -A && git commit -m "chore: scaffold specs"   # runs the hook
task ci                      # every gate, the catalog and the mocks: green from the first commit
```

`mise install` covers the toolchain, and `task ci` needs no Docker: the
mocks it checks are served by sysspec itself. `task ci:microcks` runs
them on the Microcks stack as well, and that one needs a running Docker
daemon. `npx -y sysspec doctor` says which of the tools this machine
has, and how to get the rest.

The scaffold owns its specs, and a thin layer that says how sysspec is
run on them: a `Taskfile.yml` whose tasks each call the CLI, five short
workflows that call sysspec's, two git hooks and the lint rules. What
does the work arrives by reference and stays current without you copying
anything:

| Piece | Reference | Updates via |
| --- | --- | --- |
| Gates, mocks, the catalog | `sysspec@X` pin in `Taskfile.yml` | Renovate (npm), minor/patch automerge |
| MCP server | `sysspec-mcp@X` pin in `.mcp.json` | Renovate (npm), minor/patch automerge |
| CI / Pages / release tagging | `uses: hungovercoders/sysspec/.github/workflows/sysspec-*.yml@v<major>` | floating major tag |
| Agent skills | Claude Code plugin | `/plugin marketplace update` |

[Upgrading](/upgrading/) says what a new version brings and what a suite keeps.

Merges to main publish each changed service as a `<service>/v<version>` git
tag, which is the release hook the
[implement/consume journeys](/implement-and-consume/) pin against.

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
- A catalog (Astro/Starlight) rendering your services, contracts
  and system graph, deployable to GitHub Pages out of the box. Its
  source is not in your repository: `task catalog:build` builds it from
  the pinned sysspec, so a new version is a new catalog. It carries
  an **Ask these specs** page: questions about your own services answered
  when the site is built, the tools to try in the page with no client, a
  payload checker, and how to connect an MCP client, so colleagues who
  will never open the repo can still [interrogate it](/ask-the-specs/).
- The Microcks stack, loaded from your contracts, so consumers can build
  against mocks before any implementation exists.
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

New to this? The [tutorial](/tutorial/) takes one change through the
gates, red then green, in about ten minutes. It is the first lesson of
[the course](/course/), which carries the same suite on to a second
service, a breaking change, a service a pinned release accepts and a
consumer of it.

## Where to next

- Decide [how to set up your repositories](/repositories/): one for the
  specs, one for each thing built from them.
- Understand [the model](/model/), which covers services, gated artifacts
  and versioned change.
- Learn the [authoring conventions](/conventions/) the linters enforce.
- [Ask your specs questions](/ask-the-specs/), which is the fastest payback
  and not only for agents.
- Point an agent at your specs with the [MCP server](/mcp/), and give it
  the processes with the [Claude Code plugin](/plugin-and-skills/).

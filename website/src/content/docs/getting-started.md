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
task ci                      # gates + mock checks, green from the first commit
```

`mise install` covers the toolchain; the mock checks (`contract:test`,
`mocks:test`) additionally needs a running Docker daemon. Without Docker,
`task check` runs every other gate. `npx -y sysspec doctor` says which
of the tools this machine has, and how to get the rest.

The scaffold owns only its specs. Everything substantive arrives by
reference and stays current without you copying anything:

| Piece | Reference | Updates via |
| --- | --- | --- |
| Gates, mocks, docs | `sysspec@X` pin in `Taskfile.yml` | Renovate (npm), minor/patch automerge |
| MCP server | `sysspec-mcp@X` pin in `.mcp.json` | Renovate (npm), minor/patch automerge |
| CI / Pages / release tagging | `uses: hungovercoders/sysspec/.github/workflows/sysspec-*.yml@v<major>` | floating major tag |
| Agent skills | Claude Code plugin | `/plugin marketplace update` |

Merges to main publish each changed service as a `<service>/v<version>` git
tag, which is the release hook the
[implement/consume journeys](/implement-and-consume/) pin against.

## What you get

- A `specs/` tree with a starter service (manifest, an OpenAPI contract,
  an AsyncAPI contract, a data contract and a feature file) that already
  passes every gate. Swap it for your first real service.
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
  and system graph, deployable to GitHub Pages out of the box. It carries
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

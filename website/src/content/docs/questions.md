---
title: Questions
description: When sysspec is the wrong tool, the questions asked most, and where to ask one.
---

## When not to use it

sysspec earns its cost when more than one thing depends on a contract.
It is the wrong tool, or too much of one, when:

- **One service, one team, no consumers you do not control.** Tests and
  an OpenAPI file in the service's own repository are enough. sysspec
  starts to pay when a second service or a client reads that contract.
  If you want the discipline anyway,
  [keep the specs beside the code](/repositories/#one-api-one-repository).
- **The contract is not yours to decide.** For a third party's API,
  declare it as an [external system](/model/#external-systems) and stop
  there. sysspec gates what you publish, not what you are given.
- **Nothing will be built from the specs.** The gates hold a spec to
  its own history and to its scenarios; `sysspec verify` holds an
  implementation to the spec. A suite nobody pins is documentation with
  a slow build.
- **You want the code first and the contract generated from it.**
  sysspec assumes the spec is written, reviewed and released before the
  code that meets it. A generated contract can be
  [imported](/adopting/) once, and is then the authority.
- **The design is still moving every day.** Keep a service at
  `status: draft`, which changes without version ceremony, or wait.
  Publishing is the point at which a change starts to cost something.
- **What matters cannot be checked.** Layouts, copy, design tokens and
  performance under load are not here, because no gate here could hold
  them.

It does not run, deploy or monitor anything, and it is not a schema
registry, an API gateway or a test framework.

## Questions

**Does it need Claude, or any model?**
No. The CLI, the gates, the mocks and the catalog use none. The MCP
server serves the specs to any MCP client, and the catalog's **Ask
these specs** page runs the same tools in the browser with no model at
all. The skills are for Claude Code and are optional.

**Does it need Docker?**
No. `task ci` runs without it. Docker is for the optional Microcks
stack, which serves the same mock examples with a conformance run.

**Does it need GitHub?**
The lints, the gates, the mocks and `verify` need only git. The
scaffolded workflows, `CODEOWNERS`, `check teams` and the `owner/repo`
shorthand in a `contracts.lock` are written for GitHub
([what is GitHub's](/repositories/#github)).

**Which languages and stacks?**
Any. The specs are OpenAPI, AsyncAPI, ODCS data contracts and Gherkin.
An implementation is held to them over HTTP and through its run record,
so it can be written in anything
([the template protocol](/template-protocol/)).

**We already have OpenAPI files. Do we start again?**
No. [`sysspec import`](/adopting/) brings a contract in as it stands,
records what it owes as a list that can only shrink, and never renames
a published path.

**Can the specs live in the service's repository?**
For one API, [yes](/repositories/#one-api-one-repository). Once
something else depends on it, move them to a spec repo.

**Is a spec repo a monorepo?**
Of specs, yes: every service's contracts in one place is what makes
`impact`, the graph and the consumer checks possible. The code stays in
a repository for each service.

**How do the three versions relate?**
[Releases and versions](/releases/) has the table. A suite pins one:
`sysspec@<version>`.

**Why was my change refused?**
The gate that refused it says what it found and what would satisfy it.
[A red gate is information](/gates-and-ci/#a-red-gate-is-information);
[Troubleshooting](/troubleshooting/) has the failures that are about the
machine and not the specs.

**Can an agent change the specs?**
Through a pull request, like anyone. The MCP server has no write tool,
and a gated artifact changes only with its version, through the same
gates. The `author-service` skill has the agent ask, propose and
confirm with the owner, and never invent a requirement.

**How big can a suite get?**
It is [measured at 100 and 300 services](/scale/) on every change to
sysspec. [From one service to many](/growing/) says what to turn on as
it grows.

**Is my suite sent anywhere?**
Not by sysspec. The CLI and the MCP server read the files on the machine
they run on. The CLI downloads the tools it pins
([the list](/cli/#pinned-external-tools)) and the catalog's packages
from their registries, and `check teams` asks GitHub who is in a team.
The built catalog loads nothing from another host, and a gate holds it
to that. An MCP server you host over a URL is as public as you make it
([hardening](/mcp/#hardening)).

## Where to ask

- **A bug, or something this site got wrong:**
  [open an issue](https://github.com/hungovercoders/sysspec/issues).
  `sysspec doctor` and the command's own output are what to paste.
- **A question about your own suite:** ask it. `sysspec tool` at a
  terminal, the catalog's **Ask these specs** page, or an agent on the
  MCP server.

- **What is planned:** the
  [roadmap](https://github.com/hungovercoders/sysspec/blob/main/ROADMAP.md)
  in the repository: what is left to build, and what is still to be
  decided.

sysspec is MIT licensed and has no paid support.

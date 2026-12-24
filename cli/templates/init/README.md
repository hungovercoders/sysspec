# __SYSTEM_TITLE__ system specs

The spec of record for __SYSTEM_TITLE__ (__SYSTEM_DOMAIN__): AsyncAPI,
OpenAPI, ODCS data contracts and Gherkin acceptance criteria, holding
system intent as versioned, gated artifacts. Built on
[sysspec](https://sysspec.dev).

__README_STARTER__

## First five things

1. **See it green.** `mise install && task setup`, then `task ci`. It is
   the definition of green, the same here and in CI, and needs no
   Docker.
2. **Say what the system is.** `specs/system.yaml`, `specs/teams.yaml`
   and `specs/domains.yaml` each have a sentence the scaffold wrote for
   you to replace, and the team's contact is a placeholder.
   `npx -y sysspec doctor` lists what is left; the catalog leaves it out
   until you have.
3. **Ask it a question.** `task list`, or
   `task trace -- __STARTER_EVENT__`: who publishes it, who listens, who
   to talk to.
4. **Make a change through the gates.** Edit a contract, say what the
   change is for in a scenario, `task bump`, `task ci`.
   [The course](https://sysspec.dev/course/) does this with you.
5. **Turn it on, once it has a remote.** Require the `ci green` check on
   `main`, set Pages to deploy from GitHub Actions, and enable Renovate.

## Layout

```text
specs/
  system.yaml            the system: its title, event namespace, summary
  teams.yaml             the teams, and how each is reached
  domains.yaml           the business domains, and the team that owns each
  concepts/<domain>.yaml what a domain's words mean (optional)
  baseline.yaml          what contracts brought in with task import still
                         owe; only there when one was, and it only shrinks
  <service>/
    service.yaml         the manifest: owner, domain, version, artifacts,
                         what it produces, consumes and calls
    contracts/
      openapi.v<N>.yaml       the HTTP contract of major N
      asyncapi.v<N>.yaml      the events it publishes and receives
      datacontract.v<N>.yaml  the data it keeps for others (ODCS)
    features/*.feature   the behaviour: a scenario for every operation
  <client>/client.yaml   a UI, partner, report or job that uses the services
  <system>/external.yaml a system outside the suite a service depends on
mocks/
  <service>.rest.examples.yaml     an example of every HTTP response
  <service>.events.examples.yaml   an example of every event
Taskfile.yml             names for the commands; each calls the pinned sysspec
.github/workflows/       five short callers of sysspec's workflows
.githooks/               the pre-commit and pre-push hooks
.spectral.yaml, .gherkin-lintrc   this suite's own lint rules
.mcp.json                the MCP server, over these specs
```

The catalog's source is not here: `task catalog:build` builds it from
the pinned sysspec into `site/`, so a new sysspec is a new catalog.

## Where each kind of file goes

| To add | Do | Then |
| --- | --- | --- |
| A service | `task add -- service <name> --http --events --data` | it is a draft, with starter contracts by flag, until `status: draft` is taken out of its manifest |
| A team, a domain | `task add -- team <name> --contact <kind>:<address>`, `task add -- domain <name> --owner <team> --summary "..."` | a service's `owner` is a team and its `domain` a domain |
| An operation, an event or a field | edit the contract under `specs/<service>/contracts/`, and say what it is for in a scenario under `features/` | `task bump` writes the versions the change owes |
| An example for a contract | `mocks/<service>.rest.examples.yaml` or `.events.examples.yaml` | every HTTP contract and every event needs one, and each is held to its contract |
| A breaking change | a new file beside the old, `openapi.v<N+1>.yaml` | both majors are live until the old one is retired |
| A client | `task add -- client <name> --type ui --summary "..." --calls <service>:<operation>` | `lint:manifest` holds what it uses to the contracts |
| A system outside the suite | `specs/<name>/external.yaml`: who it is, which team manages it, the channels and operations used of it | |
| What a domain's words mean | `task add -- concepts <domain> --concept <name> --definition "..." --owner <service>` | below |

`task add -- --help` lists every flag.

## Every day

- `task ci` is the definition of green. The git hooks run the lints over
  what changed and the diff gates before each commit (`task check:fast`),
  and all of it before each push (`task check`). `task ci:microcks` runs
  the mocks on the Microcks stack as well, for a suite that wants a
  second engine's word on them; that one needs a running Docker daemon.
- Gated artifacts are never edited to make an implementation pass. Run
  `task bump` after every change: it writes the artifact and service
  versions the change owes to `service.yaml`; merges
  to main publish each changed service as a `<service>/v<version>` git tag
  that implementation and consumer repos pin.
- `task list` says what the suite has (`task list -- channels`, `teams`,
  `operations`), `task trace -- <channel>` who is on a channel and
  `task impact` who a change to one thing would reach: the answers the
  MCP server gives an agent, at a terminal.
- `task change` says what the change in front of you does before it
  merges: what it changes, whether the gates allow it, and which
  services, clients and teams it reaches. A pull request gets the same
  report as a comment (`.github/workflows/change.yml`), and a catalog
  built from changed specs has a **This change** page.
- `task catalog:serve` serves the catalog on this machine. The build
  writes `third-party-notices.txt` next to the site (the licenses of
  everything it bundles), so publishing it is compliant as-is.
- `task mocks:serve` serves mocks of every service, with no Docker, so
  UIs and consumers can build before implementations exist.
- A team may list its `members` by GitHub login; `task check:teams`
  holds the list to the GitHub team it names, and
  `.github/workflows/teams.yml` runs it on a schedule (it needs the
  secret `ORG_MEMBERS_READ_TOKEN` once a team declares members).

## What a domain's words mean

A domain may say what its words mean. Nothing holds you to it until the
file exists; to start, write `specs/concepts/__DOMAIN_NAME__.yaml` (the
file is named after the domain):

```yaml
apiVersion: sysspec/v1
kind: Concepts
concepts:
  - name: __CONCEPT__
    title: __CONCEPT_TITLE__
    owner: __STARTER__                # the service that is its source of truth
    definition: __CONCEPT_DEFINITION__
    identified_by: __CONCEPT___id    # the field that means it in this domain's contracts
    represented_by:               # pointers into contracts, never copies
      - { service: __STARTER__, path: contracts/openapi.v1.yaml, pointer: /components/schemas/__CONCEPT_TITLE__ }
```

`lint:manifest` then fails a pointer to a field the contract does not
have. A concept may also list `rules`, each held by the scenarios
tagged `@rule:__DOMAIN_NAME__.<concept>.<rule>`, and the MCP tools
answer "what is a __CONCEPT_TITLE__?" from the file.

## What arrives by reference

sysspec is not copied into this repository, and stays current via
Renovate: the `sysspec@` pin in `Taskfile.yml` and in `.mcp.json` (the
MCP server ships with the CLI, as `sysspec mcp`, so it is one package
and one version), and the reusable workflows the files under
`.github/workflows/` call. [Upgrading](https://sysspec.dev/upgrading/)
says what a new version brings and what this repository keeps.

## Ask it, and build from it

- Anyone can ask these specs questions over MCP. The catalog's **Ask
  these specs** page has the connect line and starter questions drawn from
  this suite. It is the same server agents build from, so a product
  question and an implementation get the same answer.
- Agents get the same specs over MCP (`.mcp.json`), the rules of this
  repository from `AGENTS.md`, and the deeper processes via the sysspec
  plugin's skills. Install with
  `/plugin marketplace add __SYSSPEC_REPO_SLUG__` then
  `/plugin install sysspec@hungovercoders`. Here, ask for an operation,
  an event or a field and `author-service` writes the spec with you; ask
  for a new service, a team or a domain and `shape-suite` gives it its
  place. In
  the repository of what is built, `implement-service` and
  `consume-service` carry the whole loop, from contract pin to verified
  definition of done. Each reads as a walkthrough in its own right.

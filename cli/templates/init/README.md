# __SYSTEM_TITLE__ system specs

The spec of record for __SYSTEM_TITLE__ (__SYSTEM_DOMAIN__): AsyncAPI,
OpenAPI, ODCS data contracts and Gherkin acceptance criteria, holding
system intent as versioned, gated artifacts. Built on
[sysspec](https://sysspec.dev).

- `task ci` is the definition of green - the same gates run locally and in
  CI, and none of them needs Docker. The git hooks run the lints over
  what changed and the diff gates before each commit (`task check:fast`),
  and all of it before each push (`task check`). `task setup` installs
  the pinned toolchain (mise) and the hooks. `task ci:microcks` runs the
  mocks on the Microcks stack as well, for a suite that wants a second
  engine's word on them; that one needs a running Docker daemon.
- Gated artifacts are never edited to make an implementation pass. Run
  `task bump` after every change: it writes the artifact and service
  versions the change owes to `service.yaml`; merges
  to main publish each changed service as a `<service>/v<version>` git tag
  that implementation and consumer repos pin.
- `task add -- service <name>` adds a service, as a draft, with starter
  contracts by flag (`--http`, `--events`, `--data`); `task add -- team`,
  `domain`, `client` and `concepts` add those. `task add -- --help` lists
  the flags.
- `task list` says what the suite has (`task list -- channels`, `teams`,
  `operations`), `task trace -- <channel>` who is on a channel and
  `task impact` who a change to one thing would reach: the answers the
  MCP server gives an agent, at a terminal.
- `task change` says what the change in front of you does before it
  merges: what it changes, whether the gates allow it, and which
  services, clients and teams it reaches. A pull request gets the same
  report as a comment (`.github/workflows/change.yml`), and a catalog
  built from changed specs has a **This change** page.
- The catalog's source is not in this repository: `task catalog:build`
  builds it from the pinned sysspec, into `site/`, so a new sysspec is a
  new catalog. `task catalog:serve` serves it on this machine.
- The catalog build writes `third-party-notices.txt` next to the site (the
  licenses of everything it bundles), so publishing it is compliant as-is.
- `task mocks:load` stands up Microcks mocks of every service so UIs and
  consumers can build before implementations exist.
- sysspec arrives by reference and stays current via Renovate: the
  `sysspec@` pin in `Taskfile.yml`, the `sysspec-mcp@` pin in
  `.mcp.json` (both npm), and the reusable workflows under `.github/workflows/`.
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

- `specs/system.yaml` describes the system as a whole, naming its title,
  its domain, its event namespace and, once you host one, the `mcp:`
  endpoint these specs answer questions on. It annotates every page of the generated catalog, so
  fill it in for real once the starter service is gone.

- A UI, partner integration, report or job that uses these services is a
  client: `specs/<name>/client.yaml` lists what it calls and reads, and
  `lint:manifest` holds it to the contracts.

- A system outside the suite that a service depends on - a provider's
  webhooks, a partner's API - is declared in
  `specs/<name>/external.yaml`: who it is, which team manages the
  relationship, and the channels and operations the services use of it.

- `specs/domains.yaml` declares the business domains the services sit in
  and the team that owns each. A service's `domain` must be one of them.

- A domain may say what its words mean. Nothing holds you to it until
  the file exists; to start, write `specs/concepts/__DOMAIN_NAME__.yaml`
  (the file is named after the domain):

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

- `specs/teams.yaml` declares the teams that own the services and how
  each is reached. A service's `owner` must be one of them. A team may
  list its `members` by GitHub login; `task check:teams` holds the list
  to the GitHub team it names, and `.github/workflows/teams.yml` runs it
  on a schedule (it needs the secret `ORG_MEMBERS_READ_TOKEN` once a team
  declares members).

__README_STARTER__

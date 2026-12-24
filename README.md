# sysspec

**System specs first.** sysspec is a system spec tool: you write down what
the system is *intended* to do (AsyncAPI, OpenAPI, ODCS data contracts and
Gherkin acceptance criteria), and those specs then do three jobs:

1. **Context to build from.** Engineers and AI agents read the specs (over
   MCP, at implementation time) instead of guessing from code.
2. **A domain expert anyone can interrogate.** The same MCP tools answer
   plain-language questions about what a service is for, what an event
   carries and who breaks if it changes, so product, analysts, architects,
   support and new joiners get the system's intent without opening a file.
3. **Deterministic gates.** The same specs are packaged and consumed by
   implementations for local and CI testing. They cannot be quietly
   amended to make failing code pass, because they live and version
   separately from every implementation.

Specs written next to an implementation drift toward whatever the code
happens to do. sysspec works the other way round. Intent is authored once,
versioned deliberately and reached only through tools, and the gates hold
the implementation to it rather than the reverse.

The repo holds three things.

1. **The packages.** Two, on npm. [`sysspec`](cli/) is the CLI (gates,
   lint, docs, mock orchestration for consumers, contract testing for
   implementations, `init` scaffold), and [`sysspec-mcp`](mcp/) is the MCP
   server, serving stdio locally and streamable HTTP behind a URL. ODCS
   files are held to the standard's own JSON Schema (ODCS 3.2, vendored)
   and to datacontract-cli, fetched on demand by uvx.
2. **The distribution.** Reusable GitHub workflows
   (`.github/workflows/sysspec-*.yml`) and a Claude Code plugin carrying
   the five skills.
3. **The living example.** **sysspec demo** is the commerce suite
   that `specs/system.yaml` names (four services, `orders`, `payments`,
   `fulfilment` and `notifications`, and a `storefront` client), and it
   doubles as the
   regression suite of sysspec itself, so every change here has to keep it
   green. It is published as a live catalog at
   **<https://demo.sysspec.dev>**, with its MCP endpoint at `/mcp`.

Docs for the tool itself (CLI, MCP server, plugin and the spec model) live
at **<https://sysspec.dev>** (source in [website/](website/)) and deploy to
Cloudflare as the `sysspec-site` Worker, separate from the demo's
catalog. [deploy/README.md](deploy/README.md) covers both.

## Start your own suite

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
daemon.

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

[Upgrading](https://sysspec.dev/upgrading/) says what a new version brings and what a suite keeps.

Merges to main publish each changed service as a `<service>/v<version>`
git tag, which is the release hook the implement/consume journey below
pins against.

## Ask the specs

Before anyone builds anything, the suite is already useful: connect an MCP
client and ask about the system in plain language. The example suite is
served publicly, so this works right now:

```bash
claude mcp add sysspec --scope project \
  --transport http https://demo.sysspec.dev/mcp
```

Then ask in your own words:

- "Who consumes `orders.placed.v2`?"
- "What is a Customer, and which service owns it?"
- "What does a customer have to supply to place an order?"
- "If we dropped `customer_id` from `order_placed_v2`, who breaks, and is that
  a major?"
- "Where is 'settled' defined, and does payments mean the same by it as
  orders?"

Answers come from the specs of record. They are versioned, gated, and the
same surface implementations are held to, so nobody is relying on memory
or on code that may have drifted. That makes the suite worth having for
people who will never open the repo.

Point it at your own specs with `SPECS_DIR` (route 3 below), or host the
endpoint once and record it in `specs/system.yaml`:

```yaml
mcp: https://specs.example.com/mcp
```

Every generated catalog then carries an **Ask these specs** page with that
URL and starter questions drawn from your own services, events and
scenarios. The full story: <https://sysspec.dev/ask-the-specs/>.

## Implement or consume a service

Building against a suite happens in its own repository; the spec repo
stays contracts-only. Install the plugin (see
[below](#use-it-from-another-project)) so the skills are in
your session, then ask for what you want ("implement orders", "build a UI
against payments") and the matching skill drives the loop:

- **`implement-service`** builds the real thing: a new repo that pins a
  released `<service>/v<version>` tag in `contracts.lock` (`sysspec pin`),
  fetches that surface read-only into `.contracts/` (`sysspec fetch`),
  binds the feature files strictly, and proves itself with one command,
  `sysspec verify` (wrapped as `task contracts:verify`), the same locally
  and in CI.
- **`consume-service`** builds a consumer (a UI, client, or downstream
  system) against the pinned mocks, before or without the real service
  existing.

Both start by asking about the things the contract leaves open (language,
storage, transport), and both end wired for pull-based sync, so new
release tags arrive as Renovate pin-bump PRs, green minors auto-merge
untouched, and an agent only gets involved when the gates show code
changes are needed.

The full walkthroughs live in the skills themselves,
[`plugin/skills/implement-service/SKILL.md`](plugin/skills/implement-service/SKILL.md)
and [`plugin/skills/consume-service/SKILL.md`](plugin/skills/consume-service/SKILL.md).
They are written to be read as documentation and executed as agent
process: same steps, same commands, whether a human or an agent is
driving.

## The model

A **service** is the unit. It owns artifacts and declares the channels it
produces and consumes, so the suite is a graph rather than a folder.

Artifacts come in two classes:

| Class | Kinds | Authority | Editable |
| --- | --- | --- | --- |
| **Gated** | `asyncapi`, `openapi`, `data-contract`, `feature`, `slo` | Spec of record | Only via versioned change, CI enforced |
| **Ungated** | `doc` | Context and rationale | Freely |

Gherkin sits in the gated class on purpose. Feature files are behavioural
specs, and they are the ones most at risk of being softened to make a
test pass, so they get the same protection as a schema.

Every event is a CloudEvents 1.0 structured envelope with a
`<org>.<service>.<event>.v<major>` type (`org` is reverse-DNS, such as `com.acme`). The gates enforce that
breaking changes take majors (`check:compat`) and that every schema
element added to a contract is named in the service's features
(`check:intent`, with no escape hatch), ODCS columns and enum values
included, now that ODCS 3.2 makes every allowed value a first-class
entry. `task ci` is the definition of green, and it runs identically
locally and in CI. The git hooks run faster tiers of it: lint and the
version gates before each commit, and the test suites and builds before
each push.

Around the services, a suite may declare more of the system, each in an
optional file that `lint:manifest` holds once it exists:

| File | Declares |
| --- | --- |
| `specs/domains.yaml` | The business domains the services sit in, and the team that owns each |
| `specs/teams.yaml` | The teams that own services, and how each is reached |
| `specs/<name>/client.yaml` | A client: a UI, partner integration, report or job that uses the system and publishes nothing, with its journeys as feature files |
| `specs/concepts/<domain>.yaml` | A domain's business concepts: what each is, the service that owns it, the field that identifies it and its rules, held by scenarios tagged `@rule:<id>` |

[The model](https://sysspec.dev/model/) has each in full.

## Layout

```
sysspec/
├── cli/                      sysspec: the CLI and gates (+ init templates), npm
├── mcp/                      sysspec-mcp: the MCP server (stdio + HTTP,
│                             Dockerfile, optional Cloudflare adapter), npm
├── .github/workflows/        sysspec-*.yml reusable; thin local callers
├── plugin/                   the Claude Code plugin: its manifest and
│                             skills/ (sysspec, author-service,
│                             shape-suite, implement-service,
│                             consume-service)
├── .claude-plugin/           the marketplace manifest, naming plugin/
├── .mcp.json                 this repository's own: the server over specs/
├── mocks/                    Microcks stack + per-service example files
├── deploy/                   the demo Worker (catalog + MCP), Cloudflare
├── website/                  the sysspec website (tool docs), Cloudflare
├── examples/                 a reference implementation of the scaffold's
│                             starter service, held by `sysspec verify`
├── docs/proposals/           design proposals, kept once decided
└── specs/                    the example: orders, payments, fulfilment,
    │                         notifications and the storefront client
    ├── system.yaml           the system these specs describe: title,
    │                         domain, event namespace, MCP endpoint - the
    │                         catalog's annotation, unique to each suite
    ├── domains.yaml          the business domains, and who owns each
    ├── teams.yaml            the teams, and how each is reached
    ├── concepts/<domain>.yaml  a domain's business concepts and rules
    ├── <service>/
    │   ├── service.yaml      manifest: version, artifacts, produces, consumes
    │   ├── contracts/        a file per live major: openapi.v<N>.yaml,
    │   │                     asyncapi.v<N>.yaml, datacontract.v<N>.yaml
    │   ├── features/         acceptance criteria, tagged @operation:<id>
    │   └── slos/             service levels, in OpenSLO
    └── <client>/
        ├── client.yaml       what it calls, consumes and reads
        └── features/         its journeys across the services it calls
```

`service.yaml` is the single source of truth for an artifact's version, so
there is no second place to forget to update.

## Tools

Twenty-two read-only tools, the same ones behind both uses above:

| Tool | Use |
| --- | --- |
| `get_system()` | The system as a whole: name, domain, event namespace, summary. |
| `list_services()` | Discovery, with the version each service is pinned at and its lifecycle status. Start here. |
| `get_service(service)` | Artifact index, produce/consume edges, service level objectives, the owning team and where the code is. No file contents. |
| `list_channels()` | Every channel, with who produces and consumes it. |
| `list_operations()` | Every HTTP and event operation, of the system, a domain or one service. |
| `list_clients()` | What uses the system and publishes nothing: UIs, partner integrations, reports, jobs. |
| `get_client(client)` | One client: everything it calls, consumes and reads, and the teams behind it. |
| `list_domains()` | The business domains: the problem each is, the team that owns it and the services in it. |
| `get_domain(domain)` | One domain: its owner, services and channels, and the domains on the far end of them. |
| `list_concepts()` | The business concepts the suite declares, each in a sentence. |
| `get_concept(concept)` | What one concept is: its owner, identifier, terms, rules and the contracts that represent it. |
| `list_teams()` | The teams that own the services: what each owns and how it is reached. |
| `get_team(team)` | One team: its contacts, services and channels, and the teams on the far end of them. |
| `get_message_schema(service, message)` | One event payload, the cheap call. |
| `get_operation(service, operation_id)` | One HTTP or event operation, `$ref`s resolved. |
| `get_data_contract(service, table)` | An ODCS contract as tables, columns and reader context. |
| `get_acceptance_criteria(service)` | Gherkin, labelled binding. |
| `get_artifact(service, path)` | Any declared artifact, with its authority class. |
| `trace_channel(address)` | Who produces and consumes it, i.e. who you break, and the team to talk to at each end. |
| `impact(service, message \| column \| operation)` | Consumers, scenarios, records and relationships a change reaches; for an operation, exactly its tagged scenarios. |
| `impact(concept \| rule)` | Every contract property that means a business concept, or the scenarios that hold one of its rules and who their operations reach. |
| `validate_payload(service, message \| operation_id, payload)` | Does this JSON meet the contract: a message, a request body or a response? Leaf errors if not. |
| `search_specs(query, kind)` | Ranked matching lines with JSON pointers, not whole files; a business concept, client, team or domain the query names comes first. |

No write tool exists. Reads are confined to the service directory **and**
to paths the manifest actually declares, so dropping a file into the tree
does not silently expose it.

## Try it

From inside this repo (the dev loop), the repository's own `.mcp.json`
starts the server over the example suite:

```bash
claude --plugin-dir plugin   # the skills, from the working tree
/mcp                         # confirm the sysspec server started
```

Then ask things like:

- "What fields are on order_placed_v2?"
- "Who consumes payments.settled.v2?"
- Ask it to implement the order placement handler, and it should pull the
  Gherkin first
- Ask it to drop `customer_id` from order_placed_v2, and it should refuse and
  cite the consumers

Requires `node` on PATH (`.mcp.json` runs the committed server bundle
directly, so there is no install step).

## Use it from another project

The skills and the tools arrive separately, because the skills are the
same for everyone and the specs are not.

**The skills: install the plugin (no clone needed).** Inside any Claude
Code session:

```
/plugin marketplace add hungovercoders/sysspec
/plugin install sysspec@hungovercoders
```

You get the five skills in every project, and no MCP server: since
plugin 3.0.0 the plugin brings none, where it used to bring one that
answered about this repository's example suite whatever project it was
in. To pick up a new version later: `/plugin marketplace update
hungovercoders` then reinstall (or `/reload-plugins` after an
auto-update). From a clone, `claude --plugin-dir /path/to/sysspec/plugin`
loads the same skills for one session.

**The tools: the project's own `.mcp.json`.** A server named `sysspec`
then serves that project's specs, or does not exist.

- A spec repo scaffolded by `sysspec init` already has it, pinned.
- Any other suite, by its path:

  ```bash
  claude mcp add sysspec --scope project \
    --env SPECS_DIR=/path/to/your-specs/specs \
    -- npx -y sysspec-mcp
  ```

  `SPECS_DIR` is the only path the server reads.
- A hosted endpoint, with no local process at all. `sysspec-mcp` also
  serves streamable HTTP, so a suite can be deployed once and shared:

  ```bash
  claude mcp add sysspec --scope project --transport http https://<your-deploy>/mcp
  ```

  It works from clients that cannot spawn a local process (remote
  sessions, CI). [mcp/](mcp/README.md) has the Dockerfile, the GHCR image
  CI keeps current with this repo's specs, and notes for individual
  hosts (any Docker host, Coolify, AWS, Cloudflare); the deployment is
  host-agnostic.

In an implementation or consumer repo, use the suite's hosted
endpoint where it has one (`mcp:` in its `system.yaml`): it answers for
the whole suite. What the build is held to is still the pinned copy
under `.contracts/`.

Verify with `/mcp` and then `get_system()`, which names the suite the
tools are answering about.

## Contributing and releasing

The gate table, spec change rules, and the `sysspec` release
process live in [CONTRIBUTING.md](CONTRIBUTING.md). Agents: read
[AGENTS.md](AGENTS.md) first.

## License

sysspec is [MIT licensed](LICENSE). Every published artifact carries the
notices for the third-party code it bundles: the `sysspec` and
`sysspec-mcp` npm packages and the MCP container image ship
`THIRD_PARTY_NOTICES.txt` next to their bundles, and the website and every
catalog built from the scaffold serve `third-party-notices.txt` at their
root. The files are generated at build time by
[scripts/third-party-notices.mjs](scripts/third-party-notices.mjs) from
exactly the packages each artifact contains.

# Working in this repository (agents)

This repository is the spec of record for __SYSTEM_TITLE__: what the
system must do, as versioned, gated artifacts. README.md has the layout.
It holds specs only; what is built from them lives in other repositories.

- **The specs are the authority.** Gated artifacts (AsyncAPI, OpenAPI,
  data contracts, feature files, service levels) are never edited to make
  a check, a test or an implementation pass. If one looks wrong, stop and
  say so: changing it is a deliberate, versioned act with its own gates.
- **The user owns the requirements.** A rule, a field, a status, who may
  do what: each is in a spec because the user said so, or agreed when you
  proposed it. Ask, propose, confirm; never invent. To write or change a
  spec, follow the `author-service` skill.
- **Skills define the processes.** They come with the sysspec plugin
  (`/plugin marketplace add __SYSSPEC_REPO_SLUG__`, then
  `/plugin install sysspec@hungovercoders`): `author-service` for writing
  specs here and reviewing a change to them, `shape-suite` for teams,
  domains and adding, deprecating or moving a service, `sysspec` for
  reading the suite and its conventions, and `implement-service` and
  `consume-service` for building against a release, in the repository of
  what is built. If your tool does not load plugins, read the skill at
  `https://github.com/__SYSSPEC_REPO_SLUG__/blob/main/plugin/skills/<name>/SKILL.md`
  and follow it.
- **Read the specs through the MCP tools** where your tool offers them:
  the `sysspec` server in `.mcp.json` serves this repository's `specs/`.
  Start with `list_services`; the tools say which artifacts are gated,
  who consumes what and who to talk to. Otherwise read the files.
- **Verify through `task`, nothing else.** `task ci` is the definition of
  green, the same locally and in CI. `task check:fast` (seconds: the lints
  over what changed, and the diff gates) and `task check` (everything in
  `ci` but the mocks, which need Docker) are the tiers below it.
  Never weaken a gate (the Taskfile, the lint rules, the workflows) to
  get green: a red gate is information, reported as it is.
- **Say who a change reaches.** `task change` reports what the change in
  the working tree does and which services, clients and teams it
  reaches. Tell the user before proposing it, not after.
- **Version what you change.** After changing a gated artifact run
  `task bump`, which writes the versions the change owes. A schema
  element you add must be named in a scenario, or `check:intent` fails.

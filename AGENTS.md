# Working in this repository (agents)

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. The workflow, gates, and
spec rules there apply to you exactly as they do to humans. The points
below are the agent-specific sharp edges.

- **The specs are the authority.** Gated artifacts (AsyncAPI, OpenAPI,
  data contracts, feature files, service levels) are never edited to make a check, test, or
  implementation pass. They document system intent; if a gated artifact
  looks wrong, stop and say so. Changing it is a deliberate, versioned act
  with its own gates.
- **Verify through `task`, nothing else.** `task ci` is the definition of
  green. Do not re-implement checks ad hoc or bypass a failing gate; a red
  gate is information, and the negative result gets reported as it is.
- **Read the specs through the MCP tools when available** (`sysspec`
  server: `get_system`, `list_services`, `get_service`, `list_clients`,
  `get_client`, `list_domains`, `get_domain`, `list_concepts`, `get_concept`,
  `list_channels`, `list_operations`, `list_teams`, `get_team`, `get_artifact`,
  `get_message_schema`, `get_operation`, `get_data_contract`,
  `get_acceptance_criteria`, `trace_channel`, `impact`,
  `validate_payload`, `search_specs`) rather than grepping files. The
  tools tell you which artifacts are gated, who consumes what and which
  team to talk to.
- **Skills define the deeper processes.** `plugin/skills/sysspec/SKILL.md` covers
  how to read a suite, with the conventions beside it (`conventions.md`).
  `plugin/skills/author-service/SKILL.md` covers writing and changing a service's
  specs with their owner, and reviewing a spec change: ask, propose,
  confirm, never invent. `plugin/skills/shape-suite/SKILL.md` covers the
  suite's shape: teams, domains, and adding, deprecating, retiring,
  splitting and moving a service.
  `plugin/skills/implement-service/SKILL.md` covers building a real implementation
  of a service, from contracts.lock pinning through the verification loop
  to staying in sync. `plugin/skills/consume-service/SKILL.md` covers building a
  consumer, a UI or client, against a service's pinned mocks.
- **Version everything you touch.** A gated artifact change takes artifact
  and service version bumps; a change under `cli/` or `mcp/` takes
  that package's version bump and a rebuilt `dist/`; a change to the
  plugin (`plugin/`: the skills and their manifest) takes a
  `plugin/.claude-plugin/plugin.json` bump. `check:version`, `check:cli`,
  `check:mcp` and `check:plugin` catch each.

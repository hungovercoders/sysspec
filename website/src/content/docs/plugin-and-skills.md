---
title: Claude Code plugin & skills
description: Four skills, installable in any Claude Code session. The tools come from each repository's own .mcp.json.
---

The plugin is the four skills, the same for everyone. It brings no MCP
server: the tools answer about a repository's own specs, so each
repository says where those are.

## Install the skills

Inside any Claude Code session:

```text
/plugin marketplace add hungovercoders/sysspec
/plugin install sysspec@hungovercoders
```

The skills are then available in every project. To pick up a new version
later: `/plugin marketplace update hungovercoders` then reinstall (or
`/reload-plugins` after an auto-update). From a clone,
`claude --plugin-dir /path/to/sysspec/plugin` loads the same skills for
one session.

## Where the tools come from

A server named `sysspec` in a project's `.mcp.json` serves that project's
specs, or does not exist.

| Repository | Its tools |
| --- | --- |
| A spec repo from `sysspec init` | Already wired, pinned: `.mcp.json` runs `sysspec-mcp` over `specs/` |
| Any other spec tree | [Register the server](/mcp/) with `SPECS_DIR` set to it |
| An implementation or a client | `sysspec pin` writes `.mcp.json`: `sysspec-mcp` over the fetch (`.contracts/specs`), so the tools answer for the pinned release and [say so](/mcp/#in-a-repository-that-builds-against-a-pin). For the rest of the system, the suite's hosted endpoint, where it has one (`mcp:` in its `system.yaml`) |

Verify with `/mcp` and then `get_system()`, which names the suite the
tools are answering about and, under `serving`, the commit or the pinned
release they are answering from.

:::caution[Before plugin 3.0.0]
The plugin used to bring a server of its own, and that server read the
example suite in the sysspec repository, whatever project it was
installed in. If an agent answers about orders and payments in a project
that has neither, update the plugin.
:::

## The four skills

The skills are written to be read as documentation and executed as agent
process: same steps, same commands, whether a human or an agent is driving.

| Skill | What it drives |
| --- | --- |
| [`sysspec`](https://github.com/hungovercoders/sysspec/blob/main/plugin/skills/sysspec/SKILL.md) | Working against specs: the gated/ungated distinction, the order of operations across the tools, implementing from Gherkin, and the full [conventions](/conventions/) list. |
| [`author-service`](https://github.com/hungovercoders/sysspec/blob/main/plugin/skills/author-service/SKILL.md) | Writing and changing a service's specs with their owner, on any stack: features first, then contracts, service levels, and the route for a breaking change. Asks, proposes and confirms; never invents a requirement. |
| [`implement-service`](https://github.com/hungovercoders/sysspec/blob/main/plugin/skills/implement-service/SKILL.md) | Building the real thing: a new repo pinning a released `<service>/v<version>` tag in `contracts.lock`, verified end to end with one command, `sysspec verify` (wrapped as `task contracts:verify`). |
| [`consume-service`](https://github.com/hungovercoders/sysspec/blob/main/plugin/skills/consume-service/SKILL.md) | Building a consumer (a UI, client, or downstream system) against the pinned mocks, before or without the real service existing. |

With the plugin installed, ask for what you want ("implement orders",
"build a UI against payments") and the matching skill drives the loop. See
[Implement or consume a service](/implement-and-consume/).

---
title: Claude Code plugin & skills
description: Five skills, installable in any Claude Code session. The tools come from each repository's own .mcp.json.
---

The plugin is the five skills, the same for everyone. It brings no MCP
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
| A spec repo from `sysspec init` | Already wired, pinned: `.mcp.json` runs `sysspec mcp` over `specs/`, at the version the Taskfile pins |
| Any other suite | [Register the server](/mcp/) with `SPECS_DIR` set to it |
| An implementation or a client | `sysspec pin` writes `.mcp.json`: `sysspec mcp` over the fetch (`.contracts/specs`), so the tools answer for the pinned release and [say so](/mcp/#in-a-repository-that-builds-against-a-pin). For the rest of the system, the suite's hosted endpoint, where it has one (`mcp:` in its `system.yaml`) |

Verify with `/mcp` and then `get_system()`, which names the suite the
tools are answering about and, under `serving`, the commit or the pinned
release they are answering from.

:::caution[Before plugin 3.0.0]
The plugin used to bring a server of its own, and that server read the
example suite in the sysspec repository, whatever project it was
installed in. If an agent answers about orders and payments in a project
that has neither, update the plugin.
:::

## The five skills

The skills are written to be read as documentation and executed as agent
process: same steps, same commands, whether a human or an agent is driving.
Each has the same shape - when to use it, ground rules, steps, done when,
and which skill takes over at each way out - so one read teaches how to
read the rest.

| Skill | Use it to | It ends with |
| --- | --- | --- |
| [`sysspec`](https://github.com/hungovercoders/sysspec/blob/main/plugin/skills/sysspec/SKILL.md) | Read a suite and answer a question about it: what exists, what a message carries, who is on a channel, who owns what, who a change reaches. | An answer that says where it came from. It changes nothing. |
| [`shape-suite`](https://github.com/hungovercoders/sysspec/blob/main/plugin/skills/shape-suite/SKILL.md) | Start a suite; declare a team or a domain; add, deprecate, retire, split, rename or move a service. | A service with its place, owner and domain, and a `CODEOWNERS` that says so. |
| [`author-service`](https://github.com/hungovercoders/sysspec/blob/main/plugin/skills/author-service/SKILL.md) | Write or change what a service promises, with its owner: features first, then contracts and service levels; declare a client, a journey or a concept; make a breaking change; review someone else's change. | Specs the gates accept and the owner approved. It does not implement. |
| [`implement-service`](https://github.com/hungovercoders/sysspec/blob/main/plugin/skills/implement-service/SKILL.md) | Build the real thing in its own repository, by hand or from a stack template, pinned to a released `<service>/v<version>`. | `sysspec verify` green (wrapped as `task contracts:verify`). |
| [`consume-service`](https://github.com/hungovercoders/sysspec/blob/main/plugin/skills/consume-service/SKILL.md) | Build a consumer (a UI, a client, a downstream system) against the pinned mocks, before or without the real service existing. | `sysspec verify --against-mocks` green. |

Two files beside the `sysspec` skill are read by the others, so that each
thing is said once:
[`conventions.md`](https://github.com/hungovercoders/sysspec/blob/main/plugin/skills/sysspec/conventions.md)
(how a suite's specs are written; [Conventions](/conventions/) is the
page for people) and
[`pinning.md`](https://github.com/hungovercoders/sysspec/blob/main/plugin/skills/sysspec/pinning.md)
(how a repository builds against a release).

With the plugin installed, ask for what you want ("add a payments
service", "orders should take a gift message", "implement orders",
"build a UI against payments") and the matching skill drives the loop. See
[Implement or consume a service](/implement-and-consume/).

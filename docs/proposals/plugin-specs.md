# Proposal: the plugin stops serving the demo's specs

Status: accepted by the owner, with the recommended answer to each question. The plugin half is built (plugin 3.0.0); the `pin` half follows once the packages publish from `main` (#165).

## Recommendation

Make the plugin skills only, and make the MCP tools a matter for each
project, wired by a file the CLI writes.

Today the plugin bundles an MCP server pointed at this repository's
`specs/`. Whoever installs it, in whatever project, gets tools named
`sysspec` that answer about orders and payments. The skills then tell
the agent to trust "the `sysspec` MCP tools". For anyone but us, that is
the wrong system.

The change has three parts:

1. **The plugin ships no server.** It carries the four skills and
   nothing else.
2. **A spec repo keeps what it has.** `sysspec init` already writes a
   `.mcp.json` serving the repo's own `specs/`. No change.
3. **An implementation or consumer repo gets the same, from `sysspec
   pin`.** `pin` writes a `.mcp.json` serving the pinned contracts under
   `.contracts/specs`, at a pinned `sysspec-mcp` version.

The result: in every repository, the server named `sysspec` serves that
repository's specs, or there is no such server. The skills' wording
stays true without change.

This is a breaking change to the plugin (a major, 3.0.0).

## What is wrong today

| Fact | Where |
| --- | --- |
| The plugin's server reads `${CLAUDE_PLUGIN_ROOT}/specs`, the demo | `.mcp.json` at the repository root |
| The plugin's root is the repository root, so the plugin is the whole repository: both websites, the CLI, the tests | `.claude-plugin/marketplace.json`, `source: "./"` |
| `implement-service` and `consume-service` say to use "the `sysspec` MCP tools", and never say how to point them at the pinned suite | `skills/implement-service/SKILL.md`, `skills/consume-service/SKILL.md` |
| A scaffolded spec repo also defines a server named `sysspec`, so with the plugin enabled an agent there has two: its own specs and the demo's | `cli/templates/init/mcp.json` |

## Options

**A. Skills only (recommended).** Remove the bundled server. Tools come
from the project's own `.mcp.json`.

**B. Keep the server, point it at the project.** Claude Code expands
`${CLAUDE_PROJECT_DIR}` in a plugin's server config, so the bundled
server could read `<project>/specs`, then `<project>/.contracts/specs`.

**C. Ask at install.** A plugin can declare `userConfig` and use
`${user_config.KEY}` in its server config, so it could ask for a specs
directory or URL.

| | A. Skills only | B. Point at the project | C. Ask at install |
| --- | --- | --- | --- |
| Serves the wrong system | Never | Never | When the user works in a second repository |
| Works with no setup | In a scaffolded spec repo; elsewhere after `sysspec pin` | Yes | After one question |
| Two `sysspec` servers in a spec repo | No | Yes: the scaffold's pinned one and the plugin's, at different versions | Yes |
| Starts a process in unrelated projects | No | Yes, wherever the plugin is enabled | Yes |
| Works for agents other than Claude Code | Yes: `.mcp.json` is the project's | Only the scaffold's does | Only the scaffold's does |
| Version of the tools | The project's pin, moved by Renovate | The plugin's, moved by a plugin update | The plugin's |

B is the tempting one, because it needs no setup. It loses on the
duplicate: a spec repo must keep its own `.mcp.json` for every agent
that is not Claude Code, so under B an agent in Claude Code sees the
same specs through two servers of different versions. C ties one
answer to a user, where the right answer differs per repository.

## What changes

### The plugin

- The plugin moves to its own directory, `plugin/`, holding
  `.claude-plugin/plugin.json` and `skills/`. `marketplace.json` stays at
  the repository root with `source: "./plugin"`.
- The root `.mcp.json` stays, as this repository's own project
  configuration, so contributors keep the tools over the demo. It is no
  longer part of the plugin, because it is outside the plugin's
  directory.
- An installed plugin is then four skills and a manifest, not the
  repository.

Moving `skills/` changes its path in about 26 places (README, website,
`AGENTS.md`, the scaffold's `AGENTS.md`, `check:plugin`). The
alternative that avoids the move is the open question below.

### `sysspec pin`

`pin` writes or updates a `sysspec` entry in the repository's
`.mcp.json`:

```json
{
  "mcpServers": {
    "sysspec": {
      "command": "npx",
      "args": ["-y", "sysspec-mcp@<pinned>"],
      "env": { "SPECS_DIR": ".contracts/specs" }
    }
  }
}
```

It leaves any other server in the file alone, and leaves an existing
`sysspec` entry alone unless `--mcp` is passed, so a repository that
points at a hosted endpoint keeps it.

### The pinned surface is part of a suite

`sysspec fetch` brings `specs/<service>/` and the mocks. Served alone,
that answers wrongly in one way that matters: `trace_channel` and
`impact` would list no consumers, which reads as "safe to change".

Two small changes close it:

- `fetch` also brings the suite-level files (`system.yaml`,
  `teams.yaml`, `domains.yaml`, `concepts/`). They are small, and they
  make `talk_to` and the concept answers work.
- `fetch` writes a marker that the tree is a pinned part of a suite. The
  server reads it and says so on every answer about who consumes or
  calls something: "this is the pinned surface of orders; other services
  of the suite are not here". Where `system.yaml` names an `mcp:`
  endpoint, the note gives it as the place to ask about the whole suite.

### The skills and the docs

- `implement-service` and `consume-service`: one sentence each, that
  `sysspec pin` wires the tools to the pinned contracts.
- The README's "Use it from another project" and the plugin page: the
  plugin gives the skills; the tools come from the project. To try the
  tools with nothing installed, the hosted demo endpoint stays the
  first example.
- Troubleshooting: "the plugin used to answer about orders and payments".

## What it does not change

- No tool, input or output of the MCP server changes, except the note
  on a pinned surface.
- A scaffolded spec repo behaves exactly as today.
- The hosted demo endpoint and the catalog are untouched.

## How to check it

- A test that the packaged plugin directory holds no `.mcp.json` and no
  `specs/`.
- A test that `pin` writes the entry, keeps other servers, and keeps an
  existing `sysspec` entry without `--mcp`.
- A test that a server over a fetched tree marks its answers as partial,
  and one over a whole suite does not.
- By hand, once, before release: install the plugin from the branch into
  an empty project and confirm it lists four skills and no server. I
  cannot run an interactive Claude Code session from here, so this step
  is yours or a colleague's.

## Verified

Both facts about how Claude Code loads a plugin were checked by
installing the plugin from a clone into an empty configuration
(`claude plugin marketplace add`, `claude plugin install`,
`claude plugin details`): a marketplace entry may point at a
subdirectory (`source: "./plugin"`), and the installed copy holds the
manifest and the four skills and nothing else, with no MCP server.

## Order, and the demo split

This does not wait for the demo to move to its own repository, and it
makes that move smaller: once the demo is gone from here, the root
`.mcp.json` goes with it.

It does depend on publishing in one place. `pin` writes a
`sysspec-mcp@<pinned>` version, and the version on npm today (1.0.3)
predates most of the tools. Until the packages publish from `main`
(#165), an implementation repo's tools would be the old ones. The plugin
half (parts 1 and 2) can ship before that; the `pin` half is better
after it.

## Decisions

The owner took the recommendation on each.

1. **Skills only, or keep a zero-setup server (option B)?** I recommend
   skills only.
2. **Move the plugin to `plugin/`, or keep `skills/` at the root?**
   Keeping it at the root means deleting the root `.mcp.json`, so
   contributors here would add the server themselves or use the hosted
   demo endpoint. I recommend the move: it also stops the plugin
   carrying the whole repository.
3. **In an implementation repo, pinned contracts or the suite's hosted
   endpoint?** Pinned contracts are exactly what the build is held to,
   but show one service. The hosted endpoint shows the whole suite, at
   its head, not at the pin. I recommend pinned contracts by default,
   with the note above pointing at the endpoint.
4. **Ship the plugin half now and the `pin` half after publishing, or
   both after?** I recommend the plugin half now: it removes the wrong
   answers today.

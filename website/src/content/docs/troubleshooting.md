---
title: Troubleshooting
description: The failures people meet first, what each message means and what to do about it.
---

A red gate is usually the product working: read what it printed first.
The cases here are the ones that are about the machine, not the specs.
[Questions](/questions/) has the ones about sysspec itself, and where to
ask.

## "'oasdiff' is not installed or not on PATH"

```text
'oasdiff' is not installed or not on PATH - mise.toml pins github:oasdiff/oasdiff 1.29.1: run 'mise install'.
```

A command found a program it shells out to missing, and could not run
(exit 2). The message says how this repository installs it: from its
`mise.toml` where that pins the tool, the tool's own instructions where
it does not. Docker is never mise's to install.

A tool is looked for when a command first needs it, which can be late:
without oasdiff, `check compat` passes until the first change to an
OpenAPI contract. `sysspec doctor` looks for all of them at once:

```text
$ npx -y sysspec doctor
  ok       node 24.1.0     sysspec itself (Node 20 or later)
  ok       git 2.43.0      every diff gate, bump, change, the catalog's history, pin and fetch
  ok       npx 11.3.0      lint specs (Spectral), lint features (gherkin-lint), ...
  MISSING  oasdiff         check compat and check intent, when an OpenAPI contract changes
           -> mise.toml pins github:oasdiff/oasdiff 1.29.1: run 'mise install'
  ok       uvx 0.11.4      lint datacontracts and check compat on a data contract, ...
  missing  docker          the Microcks stack: mocks up, mocks load, mocks test, ...
           -> install Docker Desktop, or Docker Engine with the compose plugin
  ok       task 3.52.0     the Taskfile: task ci and its tiers
```

It exits 1 when a tool the gates need is missing. Docker and Task are
reported and do not fail it. `--format json` gives a script the same
answer.

## "base ref 'origin/main' not found"

The diff gates (`check:version`, `check:compat`, `check:intent`) compare
your branch with a base, `origin/main` unless told otherwise.

- **Locally, on a new repository** there is no `origin` yet. The gates say
  `nothing to diff against, skipping` and pass. Point them at a local
  branch for now: `SYSSPEC_BASE=main task check`.
- **A base you named that is not there** (`--base origin/mian`, or a
  `SYSSPEC_BASE` that was never fetched) is an error wherever it happens,
  with exit code 2: nothing was checked, so nothing passed.
- **In CI** the same thing is a failure, because a diff gate with nothing
  to diff against has checked nothing. Fetch history in the checkout step
  (`actions/checkout` with `fetch-depth: 0`); the reusable
  `sysspec-ci.yml` workflow already does. Pass `--allow-missing-base` only
  where skipping is really what you mean.

## Docker is not running

```text
failed to connect to the docker API at unix:///var/run/docker.sock
docker compose pull failed (exit 1) after 3 attempts
```

Only the Microcks stack needs Docker: `mocks:up`, `mocks:load`,
`contract:test`, `mocks:test`, and so `task ci:microcks`. `task ci` does
not: the mocks it checks are served by sysspec itself. A suite scaffolded
before sysspec 0.65.36 still runs the Microcks checks in `task ci`;
[Upgrading](/upgrading/#a-suite-whose-taskfile-lists-its-checks) has the
tasks that change that. Until then, start Docker, or run `task check`,
which covers every other gate without it.

## Ports 8585 or 8081 are already in use

The Microcks stack publishes Microcks on host port 8585 and its async minion
on 8081. If either is taken, `mocks:up` fails to bind. Stop whatever
holds the port (`task mocks:down` if it is an earlier stack of your own),
or change the host side of the mapping. A scaffolded suite has no
compose file of its own: the CLI writes the one it ships to
`.sysspec/docker-compose.yml` on every `mocks up`. Copy that to
`mocks/docker-compose.yml`, which the CLI then uses in its place, and
change the port there.

## The first run is slow

Three things download once and are cached after:

- `lint:datacontracts` fetches datacontract-cli, a Python tool, through
  `uvx`.
- `sysspec verify` fetches schemathesis the same way.
- `catalog:check` and `sysspec site check` use Playwright's Chromium. If it
  is missing, the message names the install command to run.

## `host.docker.internal` does not resolve on Linux

`contract:test` against a real implementation has the Microcks stack's
containers call your service. On Docker Desktop they reach the host as
`host.docker.internal`; on native Linux Docker, GitHub runners included,
that name exists only when the compose file maps it. The Microcks stack the
CLI ships maps it, from sysspec 0.29.0. A suite that keeps its own
`mocks/docker-compose.yml` (one scaffolded before that, or one copied to
change a port) needs it added to both services

```yaml
    extra_hosts:
      - "host.docker.internal:host-gateway"
```

or pass the host's address on the Docker bridge in `REST_ENDPOINT` and
`ASYNC_ENDPOINT`.

## The catalog on Windows (in the sysspec repository itself)

In a checkout of sysspec, `docs-site` is a symlink into the CLI's
templates. Git on Windows creates it as a text file unless symlinks are
enabled (`git config core.symlinks true`, with Developer Mode on), and
the docs build then fails to find the site. A scaffolded suite is not
affected: its catalog is built from a real directory, `.sysspec/catalog`.

## "is not readable YAML"

```text
specs/orders/service.yaml is not readable YAML: Nested mappings are not allowed in compact mappings at line 1, column 7
```

A file the tool had to parse is not YAML. The message names the file and
where in it; fix that line.

- `lint manifest` names every such manifest in one run and still holds
  the services it can read.
- The MCP tools answer for the rest and list the file under `unreadable`
  in the result, so an agent knows the answer is short of it. Asking for
  the unreadable service or artifact itself is an error naming the file.
- A message that starts `sysspec:` and is not about your specs is a fault
  in sysspec. Run the command again with `SYSSPEC_DEBUG=1` for where it
  came from, and report it.

## An agent cannot reach the MCP server

Read the specs through the tools when they are there. When they are not
(no client, the server not installed), an implementation still has the
pinned copy that `sysspec fetch` wrote to `.contracts/`: that is the
record for its pin, read-only. In a spec repo, the catalog's
**Ask these specs** page runs the same tools in a browser.

## An agent answers about orders and payments

Before plugin 3.0.0 the Claude Code plugin brought an MCP server that
read the example suite in the sysspec repository, in every project.
Update the plugin (`/plugin marketplace update hungovercoders`, then
reinstall): it now brings skills only, and the tools come from the
project's own `.mcp.json`. `get_system()` names the suite a server is
answering about.

## A gate fails and you think the gate is wrong

Say so, and stop. A gated artifact is not edited to make a check pass,
and a gate is not weakened to get green. If a contract or a scenario
looks wrong, changing it is a deliberate, versioned act with its own
gates: [the model](/model/) covers how.

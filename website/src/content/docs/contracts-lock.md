---
title: contracts.lock and .contracts/
description: How an implementation or consumer pins a released contract surface and proves itself against it.
---

Implementation and consumer repos never vendor specs. They pin one
released surface and fetch it read-only on every run. The
[implement/consume journeys](/implement-and-consume/) are built on two
pieces of machinery.

## The lock

Merges to the spec repo's main publish each changed service as a
lightweight git tag `<service>/v<version>`. A consuming repo records one
of those in a `contracts.lock` at its root, written by the CLI:

```bash
sysspec pin orders --repo <owner>/<specs-repo>   # the newest release; orders@3.3.0 names one
```

```yaml
# contract pin - version is the spec repo's release tag, sha its commit
repo: <owner>/<specs-repo>
version: orders/v3.3.0
sha: 0f6c49430651f7bb5c99efc6a85e8f26cf8ee1f1
```

The **sha, not the tag, is what gets checked out**, so a re-cut tag cannot
silently change what you build against. `sysspec pin --check` fails when
the sha is no longer the commit the tag names.

## The fetch

`sysspec fetch` checks out `specs/<service>` and `mocks/` at the pinned
sha into `.contracts/` (gitignored), then write-protects the specs:

- **Read-only by construction.** Every fetch wipes and re-fetches, so a
  local edit cannot survive, and the file modes block casual ones.
- **The pin decides what, the CLI decides how.** The contracts and mock
  examples come from the pin; the commands that load and verify them are
  the `sysspec` version your repo pins, so one CLI release behaves the
  same against every pin.

## The verification

`sysspec verify` is the definition of done, identical locally and in CI.
It refuses to run unless `.contracts/` is the commit the lock names, runs
every check even after a red one, and ends with a verdict per check:

```bash
sysspec verify --base-url http://localhost:3000 \
  --rest-endpoint http://host.docker.internal:3000 \
  --async-endpoint ws://host.docker.internal:3001/events \
  -- <suite command>
```

1. **Contract tests.** Microcks replays every operation of the pinned
   contracts against the running implementation (`--rest-endpoint`,
   `--async-endpoint`: how the mock stack's containers reach it).
2. **Strict-bound scenarios.** The suite command runs with `BASE_URL` set
   to `--base-url`: every pinned feature-file scenario, with no pending or
   unbound steps.
3. **The negative control.** The same command replayed against the CLI's
   null service (`200 {}` to everything, no events) must fail entirely,
   because a suite that stays green against nothing verifies nothing.
4. **Schema fuzz.** For services with an OpenAPI surface, schemathesis
   checks declared-but-unexampled paths still honour the schemas.

Consumers run `sysspec verify --against-mocks -- <suite command>`: the
suite against the pinned mocks (`SYSSPEC_REST_URL`, `SYSSPEC_EVENTS_URL`),
then against the null service.

## Staying current

Renovate watches the spec repo's tags and bumps `contracts.lock` like any
other dependency. Additive minors go green and auto-merge; a red run or a
major bump means the surface moved, and only then does convergence work
start, with the failing suite as its scope. The specs never push work at
implementations; they pull.

The full journeys, covering repo scaffolding, binding rules and CI wiring,
live in the
[implement-service and consume-service skills](/plugin-and-skills/).

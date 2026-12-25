---
title: check:version
description: A gated artifact that changed must bump its version, and its service's.
---

**Where it runs:** the spec repo, in `task check:fast`, `task check` and `task ci`.

## What it checks

Every gated artifact (a contract, a feature file, an SLO) that differs
from the base branch has a higher `version` in its service's
`service.yaml` than it had there, and the service's own `version` is
higher too. Versions only go up, and an artifact's major bump takes a
service major. A service with `status: draft` is left alone until it is
published.

A client's [journey](/model/#journeys) is held the same way against its
`version` in `client.yaml`. A client that carries
[a version of its own](/model/#a-clients-version) moves it with a
journey that is added, changed or withdrawn, and with a change to what
it `calls`, `consumes` or `reads`. A client without one has nothing to
move.

A consumer pins a version. If a contract could change under the same
version, a pin would mean nothing.

It also holds [the baseline](/adopting/) to shrinking. An entry in
`specs/baseline.yaml` that the base branch did not have is refused
(`baseline-grew`) when its contract was already in the suite, or is a
later major of one that was: a baseline is written when a contract is
brought in, and never after.

## What red looks like

A field was added to a contract and nothing else was touched:

```text
  specs/greeter/contracts/asyncapi.v1.yaml:60: (asyncapi) changed but version stayed at 1.0.0  [changed-without-bump]

Bump the version in service.yaml (client.yaml for a journey), or revert. Contracts and feature files are not edited to match implementations.

What this gate checks and how to fix it: https://sysspec.dev/gates/check-version/

sysspec check version: REFUSED - 1 finding
```

## How to fix it

Let the tool write the bumps the change owes:

```bash title="in the spec repo"
task bump
```

It reads the same diff the gates read and writes a minor
(`task bump -- --level patch` for a change of wording). A breaking change
it refuses, and says which new file to make it in: a file holds one
major, so `openapi.v5.yaml` stays as published beside `openapi.v6.yaml`. If the change was not meant, revert it instead. Never lower a
version or edit the base to get green.

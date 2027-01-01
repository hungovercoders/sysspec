---
title: template check
description: A stack template, or a repository made from one, offers what the template protocol says every template offers.
---

**Where it runs:** a stack template's CI, and any repository made from
one. With `--peer`, in each template's CI against a checkout of
another.

## What it checks

[The template protocol](/template-protocol/) is the list of what every
stack template has in common, whatever platform it builds for.
`sysspec template check --dir <dir>` holds a repository to the copy of
the protocol that ships with the CLI:

- every task the protocol names is in `Taskfile.yml`, under that name,
  with a description
- the places it names exist: the contracts, the feature files,
  `AGENTS.md`, `components.json`, `skeleton.lock`, `skills.json`
- each component in `components.json` has a title and owns something
- the run record, where there is one, is in the protocol's format
  (`--require-record` also refuses when it is missing)
- where there is a `contracts.lock`, it pins one release, and
  `specs/service.yaml` is that service at that version:
  [a template that has taken a pin](/template-protocol/#how-a-template-takes-a-pin)
  builds the release, and nothing beside it
- with `--peer <dir>`, every file the protocol names as stack-neutral
  is the same in both

`--protocol` prints the protocol and stops.

## What red looks like

```text
  skeleton.lock is missing - the files that are the same for every API  [template-check]
  Taskfile.yml: task acceptance is missing or renamed - Features, that they reach every documented response, then fuzz  [template-check]

. does not meet template protocol 1.1.0.

What this gate checks and how to fix it: https://sysspec.dev/gates/template-check/

sysspec template check: REFUSED - 2 findings
```

## How to fix it

- **A task is missing or renamed:** give it back its name. The names
  are what a person, an agent and CI can rely on across stacks; what
  the task runs is the template's own.
- **A place is missing:** the protocol says what belongs there, in the
  finding.
- **A stack-neutral file differs from the peer's:** make the change in
  both templates, or take the file out of the protocol's list if it has
  stopped being stack-neutral. That second one is a change to the
  protocol, in sysspec.
- **`specs/` is not the pinned release:** `task spec:fetch` puts it
  back. A lock of several releases is a client's; a template builds one
  service, so pin that service alone with `task spec:pin`.
- **A part left out on purpose:** declare it in `components.json`, so
  that "missing by decision" is told apart from "forgotten".

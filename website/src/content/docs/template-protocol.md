---
title: The template protocol
description: What every stack template of an API offers, whatever it is built on, and the check that holds a template to it.
---

A stack template is a repository an API is made from: the router, the
harness, the gates and the deployment of one platform, already built, so
that only the business logic the specs describe is left to write. A
template is free in how it builds and runs. What it offers is not: the
same commands under the same names, the specs in the same places, a
declared list of what was left out on purpose, and a record of a feature
run in one format. That is the template protocol, and it is what lets a
practice learned on one stack arrive on the others.

The protocol is a manifest shipped with the CLI, versioned like any other
contract:

```sh
sysspec template check --protocol
```

## What it asks of a template

| Part | What the protocol fixes |
| --- | --- |
| Tasks | The names and meaning of the commands every template offers: `ci`, `check`, `dev`, `mock`, `generate`, `scaffold`, `features`, `acceptance`, `deploy`, `destroy`, the spec gates (`spec:check`, `spec:lint`, `spec:compat`, `steps:check`, `responses:check`, `slo:check`), the generated files (`http:generate`, `http:check`, `readme:check`) and the template's own upkeep (`skeleton:check`, `skills:check`, `component:list`, `component:add`, `component:remove`). Each has a `desc`. |
| Layout | `specs/contracts/` and `specs/features/` in [the dialect](/conventions/), `Taskfile.yml`, `AGENTS.md`, `components.json`, `skeleton.lock`, `skills.json`. |
| Components | `components.json` names each optional part with a `title` and the files or gates it owns, so a part that is missing by decision is told apart from one that was forgotten. |
| Run record | A full feature run writes `.local/responses-answered.json`: a JSON array of `"<operationId> <status>"`, one for each response a scenario was answered with. |
| Stack-neutral files | The scripts that do not depend on the platform. They are the same in every template. |

## Holding a template to it

```sh
sysspec template check --dir .
```

fails, naming each one, when a task is missing or renamed, a place is
missing, a component declares nothing, or the run record is in another
format. `--require-record` also fails when the record is not there, for
use after a full run. [template check](/gates/template-check/) has what
red looks like and how to fix it.

To keep two templates in step, give one the other as its peer:

```sh
sysspec template check --dir template-aws-api --peer template-cloudflare-api
```

Every file the protocol names as stack-neutral must then be the same in
both; a difference is drift, and the fix is to make the change in both
or to take the file out of the protocol's list. Run it in each template's
CI against a checkout of the other, and a practice changed on one stack
cannot be left behind on the next.

sysspec's own repository runs both checks weekly against the published
templates (the `templates` workflow), so a change to the protocol here
and a change to a template there are each held to the other.

## What it does not fix

How a template deploys, what it deploys to, how it runs locally and what
its skeleton contains are its own. A task the protocol does not name is
the template's to add. A change to the protocol itself is a new protocol
version; a breaking one is a new manifest beside the old, so a template
moves when it is ready.

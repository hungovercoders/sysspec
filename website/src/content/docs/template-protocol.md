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
| Pin | How a repository made from the template builds a release of a spec repo in place of a spec of its own: `spec:pin`, `spec:fetch`, `spec:pin:check`, and what `specs/` then is. See [How a template takes a pin](#how-a-template-takes-a-pin). |
| Components | `components.json` names each optional part with a `title` and the files or gates it owns, so a part that is missing by decision is told apart from one that was forgotten. |
| Run record | A full feature run writes `.local/responses-answered.json`: a JSON array of `"<operationId> <status>"`, one for each response a scenario was answered with. |
| Stack-neutral files | The scripts that do not depend on the platform. They are the same in every template. |

## How a template takes a pin

A template keeps its requirement in `specs/`, and everything it has reads
that one place. A service that is part of a system has its specs in the
system's spec repo instead, released as `<service>/v<version>`. The
protocol joins the two without a second copy: with a
[`contracts.lock`](/contracts-lock/) at its root, a repository's `specs/`
is the pinned release.

```sh title="in a repository made from a template"
task spec:pin -- orders --repo <owner>/<specs-repo>   # the newest release; orders@5.4.0 names one
```

| Task | What it does |
| --- | --- |
| `spec:pin` | Writes `contracts.lock` as [`sysspec pin`](/cli/#sysspec-pin) does, for one service: the release tag and the commit it names. The first time, it takes a spec that was committed out of git. With a lock, it moves the pin: to the newest release, or to `-- @<version>`. |
| `spec:fetch` | Lays the release out as [`sysspec fetch`](/cli/#sysspec-fetch) does, in `.contracts/`, and makes `specs/` the pinned service's part of it (`specs/<service>/` of the spec repo): read-only, never committed. Every task does this first when the pinned commit is not the one fetched. |
| `spec:pin:check` | A gate of `task ci`: `specs/` is the pinned release, with nothing edited, added or removed, it is not committed, and the tag still names the pinned commit. |

What changes with a pin, and what does not:

- **The spec is changed in the spec repo**, with its owner, and released
  there. The pin then moves, by `task spec:pin` or by Renovate, and the
  template's gates say what the implementation has to catch up with.
- **Versions are held where the spec is written.** `spec:compat`, and a
  template's like gates for its other contracts, are skipped with a pin:
  a release is a commit that passed the spec repo's
  [compatibility](/gates/check-compat/) and [version](/gates/check-version/) gates.
- **The template's other spec gates still run** on the pinned release.
  One that fails says the template cannot build that release as it is,
  which is a finding for whoever owns the spec, never an edit to the copy.
- **With no `contracts.lock` nothing changes.** `specs/` is the
  repository's own, as in [one API, one repository](/repositories/#one-api-one-repository).

The script that does this needs only git, so it is one of the
stack-neutral files: the same in every template.

## Holding a template to it

```sh
sysspec template check --dir .
```

fails, naming each one, when a task is missing or renamed, a place is
missing, a component declares nothing, the run record is in another
format, or a `contracts.lock` is there and `specs/` is not the one
release it pins. `--require-record` also fails when the record is not there, for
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

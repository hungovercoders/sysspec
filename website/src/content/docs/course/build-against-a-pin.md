---
title: 'Lesson 5: build against a pin'
description: From another repository, pin a release of a service, fetch it read-only, and see what you owe it.
---

Specs live in their own repository. The code that implements or consumes
them lives somewhere else, and never copies them. It names one release
and fetches it. This lesson does that for the code that will become the
`badges` service, which has to read greeter's events.

## 1. A repository beside the specs

```bash title="next to the spec repo, not inside it"
cd ..
mkdir badges-service && cd badges-service
git init -b main
```

## 2. Pin a release

```bash title="in the badges-service repo"
sysspec pin greeter --repo ../my-specs
```

```text
pinned greeter/v1.2.0 at 7148df585051d9a9d7fc0918cefcbde06bacbafa in contracts.lock
```

Your sha will differ. `--repo` takes a GitHub `owner/repo`, a git URL or,
as here, a path. It wrote one small file, which you commit:

```yaml
# contract pin - version is the spec repo's release tag, sha its commit
repo: ../my-specs
version: greeter/v1.2.0
sha: 7148df585051d9a9d7fc0918cefcbde06bacbafa
```

The tag is for people. The sha is what gets checked out, so a tag that is
moved later cannot change what you build against; `sysspec pin --check`
fails if the two ever disagree.

## 3. Fetch it

```bash title="in the badges-service repo"
sysspec fetch
```

```text
fetched greeter/v1.2.0 (7148df585051) into .contracts/, read-only
```

```text
.contracts/mocks/greeter.events.examples.yaml
.contracts/mocks/greeter.rest.examples.yaml
.contracts/specs/greeter/contracts/asyncapi.v1.yaml
.contracts/specs/greeter/contracts/asyncapi.v2.yaml
.contracts/specs/greeter/contracts/openapi.v1.yaml
.contracts/specs/greeter/features/greet.feature
.contracts/specs/greeter/service.yaml
```

Only greeter's specs and its mock examples: not `badges`, not the rest of
the spec repo. `.contracts/` is in `.gitignore` and write-protected, and
every fetch replaces it. There is no local copy to drift.

## 4. See what you are building against

```bash title="in the badges-service repo"
sysspec outline operations --format md
```

```text
| Operation | Kind | Where | Scenarios |
| --- | --- | --- | --- |
| `greet_v1` | http | `POST /v1/greetings` | 2 |
| `get_greeting_v1` | http | `GET /v1/greetings/{greeting_id}` | 3 |
| `publish_greeter_greeted_v1` | send | `greeter.greeted.v1` | 3 |
| `publish_greeter_greeted_v2` | send | `greeter.greeted.v2` | 1 |
```

With no `--service-dir`, the commands read the pinned fetch. Both
versions of the event are there, because both are live at this release.

## 5. Where it goes from here

From this point the work is code, and it is the subject of
[Implement or consume a service](/implement-and-consume/):

- A **consumer** runs its tests against mocks built from the pinned
  examples: `sysspec verify --against-mocks -- <your test command>`.
- An **implementation** runs the feature files against itself through a
  recording proxy: `sysspec verify --base-url <url> -- <your test command>`.
  It fails unless every exchange met the contract and every documented
  response and event was actually reached.
- Either way the suite is also run against a service that proves
  nothing, and must fail there. A test that passes against nothing is
  not a test.

When greeter releases again, moving is one line: `sysspec pin greeter`
rewrites the lock to the newest release, and your CI says whether you
still conform.

## Check yourself

<details>
<summary>Why is the sha in the lock, when the tag already names the release?</summary>

A tag can be moved; a commit cannot. Checking out the sha means the same
lock always builds against the same contracts.
</details>

<details>
<summary>Why are the fetched specs read-only?</summary>

So the only way to change what you build against is to change the spec
repo, through its gates, or to move the pin. An implementation that could
edit its own contract would always pass.
</details>

<details>
<summary>The fetch brought mock examples as well as specs. Why?</summary>

They are part of the released surface: a consumer's tests run against
mocks loaded from them, so the mocks are pinned at the same commit as the
contract they illustrate.
</details>

## You have finished the course

You scaffolded a suite, made a gated change, added a service the linter
held to its neighbour, shipped a breaking change without breaking anyone,
asked the system about itself, and pinned a release from outside.

- To write specs for something real, with an agent that asks before it
  assumes: the [`author-service` skill](/plugin-and-skills/).
- To build the service: [Implement or consume a service](/implement-and-consume/).
- To put the gates in CI: [Gates and CI](/gates-and-ci/).

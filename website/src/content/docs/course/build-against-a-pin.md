---
title: 'Lesson 5: build against a pin'
description: From another repository, pin a release of a service, fetch it read-only, and see what you owe it.
---

Specs live in their own repository. The code that implements or consumes
them lives somewhere else, and never copies them. It names one release
and fetches it. This lesson does that for the code that will become the
`greeter` service; [lesson 6](/course/make-it-pass/) builds it, and
[lesson 7](/course/consume-it/) does the same for `badges`, which reads
what greeter publishes.

## 1. A repository beside the specs

```bash title="next to the spec repo, not inside it"
cd ..
mkdir greeter-service && cd greeter-service
git init -b main
```

## 2. Pin a release

```bash title="in the greeter-service repo"
sysspec pin greeter --repo ../my-specs
```

```text
pinned greeter/v1.2.0 at 7148df585051d9a9d7fc0918cefcbde06bacbafa in contracts.lock
wrote .mcp.json: the sysspec MCP tools answer from the pinned release, once it is fetched (.contracts/specs)
```

Your sha will differ. `--repo` takes a GitHub `owner/repo`, a git URL or,
as here, a path. It wrote the lock, a small file you commit:

```yaml
# contract pin - version is the spec repo's release tag, sha its commit
repo: ../my-specs
version: greeter/v1.2.0
sha: 7148df585051d9a9d7fc0918cefcbde06bacbafa
```

The tag is for people. The sha is what gets checked out, so a tag that is
moved later cannot change what you build against; `sysspec pin --check`
fails if the two ever disagree.

The second file, `.mcp.json`, is for an agent working in this
repository, and is committed too. It points the MCP tools of lesson 4 at
the fetch, so what they answer is this release and not whatever the spec
repo has become since. Every answer says so (`pinned_view`), and says
that the rest of the system is not visible from here.

## 3. Fetch it

```bash title="in the greeter-service repo"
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
.contracts/specs/greeter/contracts/datacontract.v1.yaml
.contracts/specs/greeter/contracts/openapi.v1.yaml
.contracts/specs/greeter/features/greet.feature
.contracts/specs/greeter/service.yaml
```

Only greeter's specs and its mock examples: not `badges`, not the rest of
the spec repo. `.contracts/` is in `.gitignore` and write-protected, and
every fetch replaces it. There is no local copy to drift.

## 4. See what you are building against

```bash title="in the greeter-service repo"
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
That table is the work: four operations to build, and the scenarios that
say when each is right.

## 5. Where it goes from here

From this point the work is code, and one command says when it is done:

- An **implementation**, which this repository is, runs the feature files
  against itself through a recording proxy:
  `sysspec verify --base-url <url> -- <your test command>`. It fails
  unless every exchange met the contract and every documented response
  and event was actually reached. [Lesson 6](/course/make-it-pass/) runs it.
- A **consumer** runs its tests against mocks built from the pinned
  examples: `sysspec verify --against-mocks -- <your test command>`.
  [Lesson 7](/course/consume-it/) runs it.
- Either way the suite is also run against a service that proves
  nothing, and must fail there. A test that passes against nothing is
  not a test.

[Implement or consume a service](/implement-and-consume/) covers both
sides in full.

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

## Next

A pin and a fetch are where the code starts. [Lesson 6](/course/make-it-pass/)
builds the greeter service in this repository and runs `sysspec verify`
until it passes.

---
title: 'Lesson 3: a breaking change'
description: Try to rename a field in a published event, be refused, and ship a second version beside the first.
---

`greeter` wants to rename `name` to `display_name`. `badges` reads
`name`. This lesson is what happens next, and it is the reason the suite
exists.

```bash title="in the spec repo"
git checkout -b display-name
export SYSSPEC_BASE=main
```

## 1. Ask who is affected

Before touching anything, ask the specs. With an agent connected (lesson
4), that is the `impact` tool; in the catalog it is **Ask these specs →
Try the tools → impact**, with service `greeter` and message
`greeter_greeted_v1`. The answer is long; these are the parts to read:

```json
"consumers": ["badges"],
"talk_to": [
  { "service": "badges", "team": { "name": "team-badges", "title": "Badges",
    "contacts": [{ "kind": "email", "address": "team-badges@example.com" }] } }
],
…
"note": "A breaking change to greeter_greeted_v1 breaks badges: it needs a new major channel (.vN) or their agreement, and a major service bump."
```

So there is a consumer, the tool names the team to talk to, and it has
already said what the change will cost.

## 2. Try it the wrong way

Edit `specs/greeter/contracts/asyncapi.v1.yaml` in place: rename `name` to
`display_name` in `data`'s `properties` and in its `required` list. Then
ask for the version bumps:

```bash title="in the spec repo"
task bump
```

```text
specs/greeter/contracts/asyncapi.v1.yaml: this change is breaking, and a file holds one major - make it in specs/greeter/contracts/asyncapi.v2.yaml (a copy, with /v<N> paths and _v<N> names moved on) and leave this file as published; nothing was bumped
```

It refuses to write anything. The gate says the same, and shows its
working:

```bash title="in the spec repo"
task check:compat
```

```text
  specs/greeter/contracts/asyncapi.v1.yaml:54: breaking change requires a major bump (version 1.1.0 -> 1.1.0) - and a file holds one major, so make the change in specs/greeter/contracts/asyncapi.v2.yaml and leave this one as published  [breaking-needs-major]
      remove /components/messages/greeter_greeted_v1/payload/properties/data/properties/name
      edit /components/messages/greeter_greeted_v1/payload/properties/data/required/1
  specs/greeter/service.yaml:5: specs/greeter: breaking change requires a service major bump (version 1.1.0 -> 1.1.0)  [breaking-needs-service-major]

What this gate checks and how to fix it: https://sysspec.dev/gates/check-compat/

sysspec check compat: REFUSED - 2 findings
```

(The real output lists each place the removal shows; it is shortened
here.) A removed field is a break for whoever read it, and a contract
file holds one major. So the change is not an edit.

## 3. Do it the right way

Put the published file back, and make the change in a copy:

```bash title="in the spec repo"
git checkout specs/greeter/contracts/asyncapi.v1.yaml
cp specs/greeter/contracts/asyncapi.v1.yaml specs/greeter/contracts/asyncapi.v2.yaml
```

In `asyncapi.v2.yaml`:

- `info.version` becomes `2.0.0`
- every `greeter_greeted_v1` becomes `greeter_greeted_v2` (the message and
  the operation `publish_greeter_greeted_v2`)
- the channel address becomes `greeter.greeted.v2`, and the event `type`
  `com.acme.greeter.greeted.v2`
- `name` becomes `display_name`, in `properties` and in `required`

Declare it in `specs/greeter/service.yaml`, beside the first:

```yaml
  - kind: asyncapi
    path: contracts/asyncapi.v2.yaml
    version: 2.0.0
    gated: true
    summary: Greeting lifecycle events, with display_name.
```

```yaml
produces:
  - greeter.greeted.v1
  - greeter.greeted.v2
```

And say what it does, at the end of `specs/greeter/features/greet.feature`:

```gherkin
  @operation:publish_greeter_greeted_v2
  Scenario: The second version of a greeting carries a display_name
    When the name "Ada" is greeted
    Then a "greeter_greeted_v2" event is published on "greeter.greeted.v2"
    And its type is com.acme.greeter.greeted.v2
    And the data carries the greeting_id, display_name and greeted_at
```

## 4. Green, and look at the versions

```bash title="in the spec repo"
git add -A
task bump
```

```text
new: specs/greeter/contracts/asyncapi.v2.yaml @ 2.0.0
bump: specs/greeter/features/greet.feature 1.1.0 -> 1.2.0 (minor)
bump: greeter 1.1.0 -> 1.2.0 (minor)

2 version(s) bumped in 1 file(s) - check:version and check:compat have the last word
```

Read the last line of the bumps. The service went from 1.1.0 to 1.2.0: a
**minor**. Nothing that existed was taken away, so nothing broke. `badges`
still reads `greeter.greeted.v1`, which still exists, exactly as
published.

```bash title="in the spec repo"
task check:compat
```

```text
new artifact, nothing to compare: specs/greeter/contracts/asyncapi.v2.yaml
no existing scenario changed: specs/greeter/features/greet.feature
```

The gates say the change is allowed. `task change` says what it does,
and to whom, in the words a reviewer would use:

```bash title="in the spec repo"
task change
```

```md
### ✔ Allowed: the gates accept this change

#### Greeter `1.1.0 → 1.2.0` (minor)

- `contracts/asyncapi.v2.yaml` `new → 2.0.0` — new
  - + `greeter_greeted_v2`
  - + `greeter_greeted_v2 data.display_name`
  …
- `features/greet.feature` `1.1.0 → 1.2.0`
  - + `The second version of a greeting carries a display_name`

**Who it reaches**

- not touched: badges (team-badges · team-badges@example.com)
```

`badges` is named, and is not touched: that is the difference between
this and step 2. On GitHub the same report is a comment on the pull
request, kept up to date as the branch changes, and the catalog built
from the branch has it as a page
([what a change reaches](/gates-and-ci/#what-a-change-reaches-before-it-merges)).

Commit and release:

```bash title="in the spec repo"
git add -A && git commit -m "feat(greeter): a second version of the greeting, with display_name"
git checkout main && git merge --ff-only display-name
git tag greeter/v1.2.0
```

## 5. What happens to the old one

Both versions are live. `trace_channel` on each says who is where:
`greeter.greeted.v1` is consumed by `badges`, and `greeter.greeted.v2` by
nobody yet. The old channel goes when its `consumed_by` is empty: `badges`
moves to `.v2` in a change of its own, and only then does `greeter` drop
`asyncapi.v1.yaml`. That removal is the breaking change, it takes a
service major, and by then it breaks nobody.

## Check yourself

<details>
<summary>The change was breaking. Why did the service only take a minor bump?</summary>

Because nothing published was changed or removed. The break was avoided
by adding a second version beside the first. The major bump comes later,
when the first version is retired.
</details>

<details>
<summary>What would have happened if you had edited the file in place and forced the versions up to 2.0.0?</summary>

`check:compat` would still have refused: a file named `asyncapi.v1.yaml`
holds major 1, and `lint:manifest` holds the names inside it to `_v1`.
The dialect makes the in-place edit impossible to get green, on purpose.
</details>

<details>
<summary>Who decides when the old version can go?</summary>

Its consumers do, by moving. `impact` and `trace_channel` say who is
still on it; when the list is empty, retiring it breaks no one.
</details>

Next: [lesson 4, ask the specs](/course/ask-the-specs/).

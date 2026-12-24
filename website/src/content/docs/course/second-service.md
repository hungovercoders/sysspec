---
title: 'Lesson 2: a second service'
description: Add a service that consumes another's event, as a draft, and let lint:manifest find the mistakes.
---

[Lesson 1](/tutorial/) left you with one service, `greeter`, on a branch
with a new field. This lesson adds `badges`: it awards a badge the first
time someone is greeted. A service that reads another's event is where a
suite starts to earn its keep, because the link between the two is
now written down and checked.

## 1. Release what lesson 1 made

CI would do this on merge. Without a remote, do it by hand:

```bash title="in the spec repo"
git checkout main
git merge --ff-only claude/greeting-language
git tag greeter/v1.1.0
git checkout -b claude/badges
export SYSSPEC_BASE=main
```

## 2. Describe the service

A service is a directory under `specs/` with a manifest, and it has a
team that owns it. The suite keeps its teams in one file,
`specs/teams.yaml`. This service's team is new, so add the team first,
with how to reach it, and then the service:

```bash title="in the spec repo"
task add -- team team-badges --contact email:team-badges@example.com
task add -- service badges --owner team-badges \
  --summary "Awards a badge the first time someone is greeted."
```

Each says what it wrote. The first added `team-badges` to the end of
`specs/teams.yaml`. The second made `specs/badges/service.yaml`:

```yaml
apiVersion: sysspec/v1
kind: Service
name: badges
title: Badges
version: 1.0.0
status: draft
domain: examples
owner: team-badges
summary: Awards a badge the first time someone is greeted.
```

`status: draft` means it is not released yet: nobody can pin it, and the
version gates leave it alone while you shape it. `domain` names a
business domain by its `name` in `specs/domains.yaml`; the scaffold has
one, `examples`, so the command took it. A team or a domain that is not
declared is refused, by the command and by the linter.

That is the service's place in the suite. What it publishes and what it
listens to are yours to say. Add them to the end of the manifest:

```yaml

artifacts:
  - kind: asyncapi
    path: contracts/asyncapi.v1.yaml
    version: 1.0.0
    gated: true
    summary: Badge events.

  - kind: feature
    path: features/award-badge.feature
    version: 1.0.0
    gated: true
    summary: Acceptance criteria for awarding badges.

produces:
  - badges.awarded.v1

consumes:
  - greeter.greeted.v2
```

The `consumes` line has a mistake in it. Leave it; the linter will find
it.

## 3. Write the behaviour first

`specs/badges/features/award-badge.feature`:

```gherkin
Feature: Awarding badges
  Someone greeted for the first time earns a badge, once.

  Scenario: A first greeting earns a badge
    Given a "greeter_greeted_v1" event arrived on "greeter.greeted.v1" for the name "Ada"
    When the greeting is handled
    Then a "badge_awarded_v1" event is published on "badges.awarded.v1"
    And the envelope carries specversion "1.0", a unique id, a subject and a time
    And the envelope source is /badges with datacontenttype "application/json"
    And its type is com.acme.badges.awarded.v1
    And the data carries the badge_id, name and awarded_at

  Scenario: The same greeting delivered twice earns one badge
    Given a "greeter_greeted_v1" event arrived on "greeter.greeted.v1" for the name "Ada"
    When the same event arrives again
    Then no second "badge_awarded_v1" event is published
```

The second scenario is the one people forget. A queue delivers at least
once, so "the same message twice takes effect once" is behaviour, and
behaviour goes in a scenario.

## 4. Write the contract

The service listens to the greeter's event, so its contract carries a
copy of that message beside its own. Start from the greeter's contract
and rename what it carries:

```bash title="in the spec repo"
mkdir -p specs/badges/contracts
cp specs/greeter/contracts/asyncapi.v1.yaml specs/badges/contracts/asyncapi.v1.yaml
```

Edit the copy so that it describes badges. The parts that matter:

```yaml
info:
  title: Badges
  version: 1.0.0

channels:
  awarded:
    address: badges.awarded.v1
    messages:
      badge_awarded_v1:
        $ref: '#/components/messages/badge_awarded_v1'

operations:
  publish_badge_awarded_v1:
    action: send
    description: Emitted when a badge is awarded.
    channel:
      $ref: '#/channels/awarded'
    messages:
      - $ref: '#/channels/awarded/messages/badge_awarded_v1'
```

and in the message's payload, `source` is `/badges`, `type` is
`com.acme.badges.awarded.v1`, and `data` requires `badge_id`, `name` and
`awarded_at` (take out `language`, which is the greeter's). Every name ends in the event's major, `_v1`: that is
[the dialect](/conventions/), and it is what lets two majors live side by
side in lesson 3.

## 5. Let the linter read it

```bash title="in the spec repo"
task lint:manifest
```

```text
  specs/badges/service.yaml:28: badges: consumes 'greeter.greeted.v2' but no service produces it - if it comes from outside the suite, declare the system that sends it in specs/<name>/external.yaml  [lint-manifest]
  specs/badges/service.yaml: badges: operation publish_badge_awarded_v1 has no scenario tagged @operation:publish_badge_awarded_v1  [lint-manifest]
  specs/badges/features/award-badge.feature: badges: features/award-badge.feature references message "greeter_greeted_v1" which no owned or consumed AsyncAPI channel defines  [lint-manifest]
  specs/badges/features/award-badge.feature: badges: features/award-badge.feature references channel "greeter.greeted.v1" which the service neither produces nor consumes  [lint-manifest]

What this gate checks and how to fix it: https://sysspec.dev/gates/lint-manifest/

sysspec lint manifest: REFUSED - 4 findings
```

Four lines, two mistakes:

- **The manifest consumes a channel nobody publishes.** `greeter` publishes
  `.v1`. The last two lines are the same mistake seen from the feature
  file, which talks about `.v1` while the manifest says `.v2`. Change
  `consumes` to `greeter.greeted.v1`.
- **No scenario answers for the operation.** Put
  `@operation:publish_badge_awarded_v1` on the line above each of the two
  scenarios.

```bash title="in the spec repo"
task lint:manifest
```

```text
sysspec lint manifest: ok - 2 manifest(s) consistent with contracts and specs graph
```

Notice what was checked: not only that each file is valid, but that the
two services agree with each other.

## 6. Publish it

The other gates have been waiting for the draft:

```bash title="in the spec repo"
git add -A
task check:version
```

```text
draft, not versioned yet: badges

sysspec check version: ok - 0 gated artifact(s) changed, all versioned correctly
```

When it is ready for others to build against, delete the `status: draft`
line. From then on every change to it is versioned:

```text
new gated artifact: specs/badges/contracts/asyncapi.v1.yaml @ 1.0.0
new gated artifact: specs/badges/features/award-badge.feature @ 1.0.0

sysspec check version: ok - 2 gated artifact(s) changed, all versioned correctly
```

Commit, and release it as CI would:

```bash title="in the spec repo"
git add -A && git commit -m "feat(badges): a first greeting earns a badge"
git checkout main && git merge --ff-only claude/badges
git tag badges/v1.0.0
```

`task catalog:serve` now draws both services with an arrow between them, and
gives `greeter.greeted.v1` a page of its own under **Channels**.

## Check yourself

<details>
<summary>Why did the linter complain about the feature file when the mistake was in the manifest?</summary>

The feature file names `greeter.greeted.v1`. The manifest said the
service consumes `.v2`, so by the manifest the scenario was talking about
a channel the service has nothing to do with. The linter holds the three
together: manifest, contracts and features.
</details>

<details>
<summary>What does <code>status: draft</code> buy you, and what does it cost?</summary>

The version and compatibility gates leave a draft alone, so you can
reshape it freely. The cost is that it has no release tag: nobody can pin
it until you publish.
</details>

<details>
<summary>Why is "delivered twice, takes effect once" a scenario and not an implementation detail?</summary>

Because a consumer's correctness depends on it and every implementation,
on any stack, has to do it. If it is only in someone's head, the second
implementation will not.
</details>

Next: [lesson 3, a breaking change](/course/breaking-change/).

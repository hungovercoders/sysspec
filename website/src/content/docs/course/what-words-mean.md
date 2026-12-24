---
title: 'Lesson 10: what the words mean'
description: Say what a greeting and a badge are, point each at the contracts that carry it, and tie a rule to the scenario that holds it.
---

A contract says what a `badge_id` looks like. It does not say what a
badge is, which service decides, or that the rule "one badge per
greeting" exists at all: that rule is a scenario title in one file.

A domain may write its words down, in `specs/concepts/<domain>.yaml`.
One file per domain, because a domain has its own language and its own
team to own the file. It is optional, and nothing in it copies a schema:
it points at them.

```bash title="in the spec repo"
git checkout -b claude/concepts
export SYSSPEC_BASE=main
```

## 1. A concept

A concepts file starts with one concept: its name, what it means in the
domain's own words, and the service that is the source of truth for it.

```bash title="in the spec repo"
task add -- concepts welcome --concept greeting --owner greeter \
  --definition "One act of greeting one person, by name."
```

That writes `specs/concepts/welcome.yaml`: a comment, then the first
seven lines here. Add the last six, which say where the concept is in
the contracts and what is always true of it:

```yaml
apiVersion: sysspec/v1
kind: Concepts
concepts:
  - name: greeting
    title: Greeting
    owner: greeter
    definition: One act of greeting one person, by name.
    identified_by: greeting_id
    represented_by:
      - { service: greeter, path: contracts/openapi.v1.yaml, pointer: /components/schemas/Greetings }
    rules:
      - id: has-a-name
        statement: A greeting names who was greeted.
```

- `owner` is the service that is the source of truth for it.
- `identified_by` is the field that means "this greeting" wherever it
  appears in the domain's contracts.
- `represented_by` points into a contract. It is a pointer, never a copy.
- A rule is something that must always be true, with an id.

```bash title="in the spec repo"
task lint:manifest
```

```text
  specs/concepts/welcome.yaml: concept 'greeting' represented_by 'greeter/contracts/openapi.v1.yaml' pointer '/components/schemas/Greetings' does not resolve  [lint-manifest]
  specs/concepts/welcome.yaml: rule 'welcome.greeting.has-a-name' has no scenario tagged @rule:welcome.greeting.has-a-name - a rule is held by a scenario, and what cannot be one belongs in the definition  [lint-manifest]

What this gate checks and how to fix it: https://sysspec.dev/gates/lint-manifest/

sysspec lint manifest: REFUSED - 2 findings
```

Two things, and they are what keeps this file from becoming a wiki
page:

- **The pointer has to land.** The schema is `Greeting`. Fix the typo.
  From now on, renaming that schema without touching this file fails.
- **A rule has to be held.** A statement nobody tests is an opinion. The
  scenario that holds this one already exists, in
  `specs/greeter/features/greet.feature`. Tag it:

```gherkin
  @operation:greet_v1 @rule:welcome.greeting.has-a-name
  Scenario: An empty name is refused
```

```text
sysspec lint manifest: ok - 2 manifest(s) consistent with contracts and specs graph
```

## 2. A concept in another domain

`specs/concepts/recognition.yaml`:

```yaml
apiVersion: sysspec/v1
kind: Concepts
concepts:
  - name: badge
    title: Badge
    owner: badges
    definition: A mark that someone was greeted.
    identified_by: badge_id
    represented_by:
      - { service: badges, path: contracts/openapi.v1.yaml, pointer: /components/schemas/Badge }
    relationships:
      - { to: welcome/greeting, as: awarded for }
    rules:
      - id: one-per-greeting
        statement: A greeting earns one badge, however many times it is delivered.
```

The relationship reaches into the other domain by `<domain>/<name>`.
Recognition does not redefine a greeting; it says how its own word
relates to welcome's.

The rule is the scenario you wrote in lesson 2 and tested in lesson 7.
In `specs/badges/features/award-badge.feature`:

```gherkin
  @operation:publish_badge_awarded_v1 @rule:recognition.badge.one-per-greeting
  Scenario: The same greeting delivered twice earns one badge
```

```bash title="in the spec repo"
task lint:manifest
```

```text
sysspec lint manifest: ok - 2 manifest(s) consistent with contracts and specs graph
```

## 3. Version it

A feature file is gated, and a tag is a change to it:

```bash title="in the spec repo"
git add -A
task check:version
```

```text
  specs/badges/features/award-badge.feature:14: (feature) changed but version stayed at 1.0.0  [changed-without-bump]
  specs/greeter/features/greet.feature:14: (feature) changed but version stayed at 1.2.0  [changed-without-bump]

Bump the version in service.yaml (client.yaml for a journey), or revert. Contracts and feature files are not edited to match implementations.

What this gate checks and how to fix it: https://sysspec.dev/gates/check-version/

sysspec check version: REFUSED - 2 findings
```

```bash title="in the spec repo"
task bump
task check
```

```text
bump: specs/badges/features/award-badge.feature 1.0.0 -> 1.1.0 (minor)
bump: badges 1.1.0 -> 1.2.0 (minor)
bump: specs/greeter/features/greet.feature 1.2.0 -> 1.3.0 (minor)
bump: greeter 1.3.0 -> 1.4.0 (minor)
```

The concepts files themselves have no version. They are held by the
linter against the contracts, and the contracts are what is versioned.

```bash title="in the spec repo"
git add -A && git commit -m "feat: what a greeting and a badge are, and the rule each holds"
git checkout main && git merge --ff-only claude/concepts
git tag greeter/v1.4.0
git tag badges/v1.2.0
```

## 4. Ask

`task catalog:serve`, **Ask these specs**. Run `search_specs` with the
query `what is a badge?`. Ahead of the line-by-line hits there is now an
answer:

```json
"concepts": [
  {
    "concept": "recognition/badge",
    "title": "Badge",
    "definition": "A mark that someone was greeted.",
    "owner": "badges",
    "team": { "name": "team-badges", "title": "Badges", "contacts": [ … ] },
    "identified_by": "badge_id",
    "relationships": [{ "to": "welcome/greeting", "as": "awarded for" }],
    "rules": [{ "id": "recognition.badge.one-per-greeting",
                "statement": "A greeting earns one badge, however many times it is delivered." }],
    "path": "concepts/recognition.yaml"
  }
]
```

Now `impact` with the concept `welcome/greeting`. Among what it returns:

```json
"carried_by": [
  { "service": "greeter", "path": "contracts/asyncapi.v1.yaml", "via": "domain",
    "pointers": ["/components/messages/greeter_greeted_v1/payload/properties/data/properties/greeting_id"] },
  { "service": "greeter", "path": "contracts/asyncapi.v2.yaml", "via": "domain", "pointers": [ … ] },
  { "service": "greeter", "path": "contracts/openapi.v1.yaml", "via": "domain",
    "pointers": ["/paths/~1v1~1greetings~1{greeting_id}/get/parameters/0",
                 "/components/schemas/Greeting/properties/greeting_id"] },
  { "service": "greeter", "path": "contracts/datacontract.v1.yaml", "via": "domain",
    "pointers": [ … ], "columns": ["greeter_greeted_events.greeting_id"] }
],
"related_from": [{ "concept": "recognition/badge", "as": "awarded for" }],
"rules": [
  { "id": "welcome.greeting.has-a-name", "statement": "A greeting names who was greeted.",
    "scenarios": [{ "service": "greeter", "path": "features/greet.feature",
                    "scenario": "An empty name is refused" }] }
]
```

You wrote one pointer. The tool found every place the identifier
appears, in four contracts of three kinds, because `greeting_id` in a
welcome contract is welcome's Greeting. That is the question a contract
cannot answer on its own: if what a greeting is changes, where does it
reach?

And `impact` with the rule `recognition.badge.one-per-greeting` names
the scenario that holds it, the operation that scenario exercises, and
the team to talk to.

## Check yourself

<details>
<summary>Why does a rule need a scenario? It is true whether or not anyone tests it.</summary>

It is true today. A rule in a file that nothing checks drifts from what
the system does, and nobody finds out. Tied to a scenario, it is held by
every implementation's `verify`, and a change to it is a visible change
to a gated file.
</details>

<details>
<summary>The concepts file points at <code>/components/schemas/Greeting</code>. Why not paste the schema in?</summary>

Two copies disagree eventually, and nothing would say which is right.
The contract is the authority for shape; the concepts file is the
authority for meaning, and a pointer keeps it honest: it fails the
linter the moment the schema is renamed or removed.
</details>

<details>
<summary>What does recognition's file say about a greeting?</summary>

Only how a badge relates to one. What a greeting is belongs to welcome,
which owns the word. A field in recognition's contracts that carries a
greeting means what welcome says it means.
</details>

Next: [lesson 11, a client and its journey](/course/a-client/).

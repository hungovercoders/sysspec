---
title: 'Lesson 11: a client and its journey'
description: Declare something that uses the system and publishes nothing - a screen at the door - and write what a visitor does across both services.
---

Everything so far has been a service: it publishes a contract, so others
depend on it. A screen, a partner's integration, a report and a
scheduled job are different. They use the system's contracts and publish
none. Nothing depends on them, so they have no contracts and no
compatibility to hold.

What they do have is a list of what they depend on, and that list is
worth writing down: it is how a service finds out a screen will break.

This lesson adds a kiosk: the screen at the door that greets a visitor
and shows the badge they earned.

```bash title="in the spec repo"
git checkout -b kiosk
export SYSSPEC_BASE=main
```

## 1. Declare it

A client is what it is and what it uses, so the command asks for both:

```bash title="in the spec repo"
task add -- client kiosk --type ui --domain welcome --owner team-greeter \
  --summary "The screen at the door. It greets a visitor by name and shows the badge they earned." \
  --calls greeter:greet_v1,badges:get_badges_v1 \
  --consumes badges.awarded.v1
```

It writes `specs/kiosk/client.yaml`:

```yaml
apiVersion: sysspec/v1
kind: Client
name: kiosk
title: Kiosk
version: 1.0.0
type: ui
domain: welcome
owner: team-greeter
summary: The screen at the door. It greets a visitor by name and shows the badge they earned.

calls:
  - service: greeter
    operation: greet_v1
  - service: badges
    operation: get_badges_v1

consumes:
  - badges.awarded.v1
```

`type` is `ui`, `partner`, `report` or `job`. `calls` lists HTTP
operations, `consumes` lists channels, and a report would list the data
contracts it `reads`. `version` is the kiosk's own, and step 3 says what
it is for. The file ends with a comment about journeys, which is the
next step.

## 2. A journey

A service's feature file says what one operation promises. What a
visitor does crosses two services, and belongs to neither. It is the
client's, in `specs/kiosk/features/arrive.feature`:

```gherkin
Feature: Arriving
  A visitor gives their name at the door, is greeted, and sees the badge
  they earned for it.

  @operation:greet_v1 @operation:get_badge_v1
  Scenario: A visitor is greeted and shown their badge
    Given a visitor types the name "Ada"
    When they press "Greet me"
    Then they are shown a greeting for "Ada"
    And once a badge is awarded for that greeting, they are shown the badge for "Ada"

  @operation:get_greeting_v1
  Scenario: A visitor who gives no name is asked for one
    When a visitor presses "Greet me" without typing a name
    Then they are asked for their name
```

It is written in the visitor's words. Status codes and field names stay
in the services' own features; the tags say which operations each
scenario takes.

Declare it: in `specs/kiosk/client.yaml`, put this in place of the
comment at the end.

```yaml
journeys:
  - path: features/arrive.feature
    version: 1.0.0
    summary: A visitor is greeted and shown their badge.
```

```bash title="in the spec repo"
task lint:manifest
```

```text
  specs/kiosk/client.yaml:15: kiosk: calls badges operation 'get_badges_v1', which its OpenAPI contracts do not define (get_badge_v1)  [lint-manifest]
  specs/kiosk/features/arrive.feature: kiosk: features/arrive.feature is tagged @operation:get_badge_v1, which kiosk does not list under calls (get_badges_v1, greet_v1)  [lint-manifest]
  specs/kiosk/features/arrive.feature: kiosk: features/arrive.feature is tagged @operation:get_greeting_v1, which kiosk does not list under calls (get_badges_v1, greet_v1)  [lint-manifest]

What this gate checks and how to fix it: https://sysspec.dev/gates/lint-manifest/

sysspec lint manifest: REFUSED - 3 findings
```

Three lines, two mistakes:

- **The client calls an operation that does not exist.** `badges` has
  `get_badge_v1`; the linter says so. Fix `calls`, and the second line
  goes with it.
- **A journey takes an operation the client never said it uses.** The
  second scenario is about a refused greeting, which is `greet_v1`. A
  journey can only use what the client declares, so the list stays true.

```text
sysspec lint manifest: ok - 2 manifest(s) and 1 client(s) consistent with contracts and specs graph
```

## 3. Version it

```bash title="in the spec repo"
git add -A
task check:version
```

```text
new journey: specs/kiosk/features/arrive.feature @ 1.0.0
new client: kiosk @ 1.0.0

sysspec check version: ok - 1 gated artifact(s) changed, all versioned correctly
```

A journey is gated like any feature file. The kiosk has a version too,
and it is the version of two things: what the kiosk does (its journeys)
and what it uses (`calls`, `consumes`, `reads`). Change either and
`check:version` asks for a bump, which `task bump` writes. Nobody builds
against a kiosk, so it is never asked for a major.

The version is there to be released. When this merges, the kiosk is
tagged `kiosk/v1.0.0`, as a service is, without waiting for `greeter`
or `badges` to change.

```bash title="in the spec repo"
git commit -m "feat(kiosk): the screen at the door, and what a visitor does with it"
git checkout main && git merge --ff-only kiosk
git tag kiosk/v1.0.0
```

## 4. Ask the services' side

This is what the file is for. `task catalog:serve`, **Ask these specs**,
and run `impact` for the service `badges` and the operation
`get_badge_v1`, as the badges team would before changing it:

```json
{
  "service": "badges",
  "operation_id": "get_badge_v1",
  "kind": "http",
  "path": "contracts/openapi.v1.yaml",
  "method": "GET",
  "route": "/v1/badges/{badge_id}",
  "responses": ["200", "404"],
  "called_by": [],
  "called_by_clients": ["kiosk"],
  "journeys": [
    { "client": "kiosk", "path": "features/arrive.feature",
      "scenarios": ["A visitor is greeted and shown their badge"] }
  ],
  "talk_to": [
    { "client": "kiosk", "team": { "name": "team-greeter", "title": "Greeter",
      "contacts": [{ "kind": "email", "address": "team-greeter@example.com" }] } }
  ],
  "scenarios": [ … ]
}
```

No service calls it, and a screen does. Before this lesson the answer
was "nobody", and it would have been wrong.

`trace_channel` on `badges.awarded.v1` now has a `consumed_by_clients`,
and `get_domain` for `welcome` lists the kiosk beside the greeter. The
catalog gives the client a page with its journeys on it.

## 5. In the client's own repository

The kiosk's code lives elsewhere, like any consumer's, and starts as
lesson 7 did, with one difference. That consumer used one service and
pinned it. The kiosk uses two and has a release of its own, so it pins
all three at once:

```bash title="in a new, empty directory beside the spec repo"
sysspec pin --client kiosk --repo ../my-specs
sysspec fetch
```

```text
pinned kiosk/v1.0.0 at c3a73b627fe5b7824d3a56f58d5626f1cf9db3e2 in contracts.lock
  with badges/v1.2.0 at 8d2f13d572d2e23df391bf33825787be27e65e54
  with greeter/v1.4.0 at 8d2f13d572d2e23df391bf33825787be27e65e54
wrote .mcp.json: the sysspec MCP tools answer from the pinned release, once it is fetched (.contracts/specs)
fetched kiosk/v1.0.0 (c3a73b627fe5) into .contracts/, read-only
fetched badges/v1.2.0 (8d2f13d572d2) into .contracts/, read-only
fetched greeter/v1.4.0 (8d2f13d572d2) into .contracts/, read-only
```

`pin` read the kiosk's manifest at its release and took the newest
release of each service it uses. The lock holds the three pins, each a
tag and its commit:

```yaml
# contract pins - each version is a release tag of the spec repo, sha its commit
repo: ../my-specs
client: kiosk
pins:
  - version: kiosk/v1.0.0
    sha: c3a73b627fe5b7824d3a56f58d5626f1cf9db3e2
  - version: badges/v1.2.0
    sha: 8d2f13d572d2e23df391bf33825787be27e65e54
  - version: greeter/v1.4.0
    sha: 8d2f13d572d2e23df391bf33825787be27e65e54
```

Under `.contracts/` are `specs/kiosk/` from the kiosk's release, and
each service's contracts and mock examples from its own. The journeys
are there to bind step definitions to, with the contract of every
operation they take.

`sysspec verify --against-mocks -- <suite>` then serves the mocks of
both services, and the suite reads each one's address by name:
`SYSSPEC_REST_URL_GREETER`, `SYSSPEC_REST_URL_BADGES`, and
`SYSSPEC_EVENTS_URL_` the same. The one `SYSSPEC_REST_URL` of lesson 7
is not set here, because it could only mean one of the two.

Each pin then moves alone: `sysspec pin greeter` when greeter releases,
`sysspec pin kiosk` when a journey changes. Pins at different commits
can disagree, so `fetch` holds what the kiosk says it uses to the
contracts it fetched, and names the pin to move when they do not fit.

## 6. What is outside the suite

The kiosk is yours to change. Some of what a system depends on is not:
a provider's webhooks, a partner's API, a system another organisation
runs. Say the badges are printed by a print shop: `badges` asks it to
print one, and it calls back when the badge is ready. Add both to
`specs/badges/service.yaml`:

```yaml
consumes:
  - greeter.greeted.v1
  - print-shop.badge_printed.v1

calls:
  - external: print-shop
    operation: print_badge
```

```bash title="in the spec repo"
task lint:manifest
```

```text
  specs/badges/service.yaml: badges: calls external system 'print-shop', which no external.yaml declares (the suite declares none)  [lint-manifest]
  specs/badges/service.yaml:41: badges: consumes 'print-shop.badge_printed.v1' but no service produces it - if it comes from outside the suite, declare the system that sends it in specs/<name>/external.yaml  [lint-manifest]

What this gate checks and how to fix it: https://sysspec.dev/gates/lint-manifest/

sysspec lint manifest: REFUSED - 2 findings
```

Nobody here produces that event, and the suite will not take a
dependency on something it has never heard of. Declare it, in
`specs/print-shop/external.yaml`:

```yaml
apiVersion: sysspec/v1
kind: External
name: print-shop
title: Print shop
owner: team-badges
summary: >
  Prints the badges we award, and tells us when each one is ready.
contact: https://print-shop.example/support

channels:
  - address: print-shop.badge_printed.v1
    summary: A badge has been printed, sent to us as a webhook.

operations:
  - id: print_badge
    summary: Ask for one badge to be printed.
```

```text
sysspec lint manifest: ok - 2 manifest(s), 1 client(s) and 1 external system(s) consistent with contracts and specs graph
```

It is declared, not specified. There is no version, because nothing of
it is yours to version, and no contract of record, because the print
shop's contract is the print shop's. `owner` is the team here that
manages the relationship: who to ask when it changes under you. What
the file buys is the same as the kiosk's: the dependency is written
down, so it is on the graph and the tools can answer about it.
`trace_channel` on `print-shop.badge_printed.v1`:

```json
{
  "address": "print-shop.badge_printed.v1",
  "produced_by": [],
  "sent_by_external": {
    "name": "print-shop",
    "title": "Print shop",
    "owner": "team-badges",
    "summary": "A badge has been printed, sent to us as a webhook."
  },
  "consumed_by": ["badges"],
  "note": "Print shop sends this, and it is an external system: the payload is not this suite's to change, and no contract of record for it is held here. Badges manages the relationship."
}
```

(The answer also carries each team's contacts.) Commit it; no version
moves, because no gated artifact changed.

## What is not here

How the kiosk looks. Its layout, components and copy are not in the
spec repo, because no gate could hold them to anything and design tools
already own them. The suite holds what it can check: what the client
uses, who owns it, and what its users do.

## Check yourself

<details>
<summary>The kiosk has no contract. Why declare it at all?</summary>

Because services cannot see it otherwise. `impact` answers from what is
written down; a consumer that is not written down is a consumer nobody
warns. The declaration costs a file and makes "who would I break?"
correct.
</details>

<details>
<summary>Why is the journey not in greeter's or badges' feature files?</summary>

It crosses both, and neither owns it. A service's features say what each
operation promises to any caller. A journey says what one client does
with several, and changes when the client's users do something
different, not when a service does.
</details>

<details>
<summary>A backend-for-frontend sits between the kiosk and the services. Client or service?</summary>

Service. It publishes an API the kiosk depends on, so it has promises to
keep and a contract to version. A client is only ever the end of the
line.
</details>

Next: [lesson 12, write a spec with an agent](/course/with-an-agent/).

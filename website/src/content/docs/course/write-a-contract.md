---
title: 'Lesson 9: a contract from nothing'
description: Give badges an HTTP operation, written from an empty file - behaviour, contract, manifest and examples - and let four gates correct it.
---

Lesson 2 made a contract by copying one and renaming it. That hid the
hard part. This lesson writes one from an empty file: `badges` gets an
HTTP operation, so that a badge can be looked up.

A contract here is four things, and a gate holds each: the behaviour, the
shape, the manifest's index of both, and an example.

```bash title="in the spec repo"
git checkout -b badge-lookup
export SYSSPEC_BASE=main
```

## 1. The behaviour

`specs/badges/features/get-badge.feature`:

```gherkin
Feature: Looking a badge up
  A badge that was awarded can be fetched by its id.

  @operation:get_badge_v1
  Scenario: A badge can be fetched by its id
    Given a badge was awarded to "Ada"
    When the badge is fetched by badge_id via get_badge_v1
    Then it is found
    And the badge carries the badge_id, name and awarded_at

  @operation:get_badge_v1
  Scenario: An unknown badge is not found
    When an unknown badge_id is fetched via get_badge_v1
    Then it is not found
    And the problem body carries an error_code and message
```

Two outcomes, so the contract will document two responses. It works the
other way too: a response no scenario explains should not be in the
contract.

The scenarios say what happens in the business's words: "it is found",
not "the response is 200". The status code belongs to the contract, and
a step definition is where the sentence meets it.

## 2. The shape, as most people first write it

`specs/badges/contracts/openapi.v1.yaml`:

```yaml
openapi: 3.1.0
info:
  title: Badges API
  version: 1.0.0
  description: Looks a badge up.

paths:
  /badges/{badgeId}:
    get:
      operationId: getBadge
      summary: Fetch a badge
      parameters:
        - name: badgeId
          in: path
          required: true
          schema: { type: string }
      responses:
        '200':
          description: The badge.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Badge'

components:
  schemas:
    Badge:
      type: object
      properties:
        badgeId: { type: string }
        name: { type: string }
        awardedAt: { type: string }
```

It is valid OpenAPI. Type it as it is; the gates will say what is wrong
with it here.

## 3. The index

Declare both files in `specs/badges/service.yaml`, under `artifacts`:

```yaml
  - kind: openapi
    path: contracts/openapi.v1.yaml
    version: 1.0.0
    gated: true
    summary: Looking a badge up over HTTP.

  - kind: feature
    path: features/get-badge.feature
    version: 1.0.0
    gated: true
    summary: Acceptance criteria for looking a badge up.
```

## 4. What the gates make of it

```bash title="in the spec repo"
task lint:specs
```

```text
  specs/badges/contracts/openapi.v1.yaml:2: Info object must have "contact" object. (info)  [info-contact]
  specs/badges/contracts/openapi.v1.yaml:8: /badges/{badgeId} templates a variable that is not lower_snake_case (paths./badges/{badgeId})  [contract-path-template-names-snake-case]
  specs/badges/contracts/openapi.v1.yaml:9: Operation "description" must be present and non-empty string. (paths./badges/{badgeId}.get)  [operation-description]
  specs/badges/contracts/openapi.v1.yaml:9: Operation must have non-empty "tags" array. (paths./badges/{badgeId}.get)  [operation-tags]
  specs/badges/contracts/openapi.v1.yaml:10: operationId "getBadge" is not lower_snake_case (paths./badges/{badgeId}.get.operationId)  [contract-operation-ids-snake-case]
  specs/badges/contracts/openapi.v1.yaml:13: parameter "badgeId" is not lower_snake_case (paths./badges/{badgeId}.get.parameters.0.name)  [contract-parameter-names-snake-case]
  specs/badges/contracts/openapi.v1.yaml:30: property "badgeId" is not lower_snake_case (components.schemas.Badge.properties.badgeId)  [contract-property-names-snake-case]
  specs/badges/contracts/openapi.v1.yaml:32: property "awardedAt" is not lower_snake_case (components.schemas.Badge.properties.awardedAt)  [contract-property-names-snake-case]

What this gate checks and how to fix it: https://sysspec.dev/gates/lint-specs/

sysspec lint specs: REFUSED - 8 findings
```

Each line is the file and line it is about, what is wrong, and the rule
that says so in brackets. These are the suite's rules about names. They
are rules so that no two services spell the same thing two ways.

```bash title="in the spec repo"
task lint:manifest
```

```text
  specs/badges/contracts/openapi.v1.yaml: path /badges/{badgeId} does not start /v1/ - each major is served under its own prefix  [lint-manifest]
  specs/badges/contracts/openapi.v1.yaml: operationId getBadge does not end _v1 (getBadge_v1) - it names a handler and a tag beside other majors'  [lint-manifest]
  specs/badges/features/get-badge.feature: badges: features/get-badge.feature is tagged @operation:get_badge_v1, which no contract of badges declares  [lint-manifest]
  specs/badges/service.yaml: badges: operation getBadge has no scenario tagged @operation:getBadge  [lint-manifest]

What this gate checks and how to fix it: https://sysspec.dev/gates/lint-manifest/

sysspec lint manifest: REFUSED - 4 findings
```

These are about the suite hanging together: the file is `v1`, so its
paths and names say `v1`, which is what let two versions of an event
live side by side in lesson 3. And the feature file and the contract do
not yet name the same operation.

Neither gate said the contract was too loose, because looseness is not
an error: no `required`, no formats, no closed object, no answer for a
badge that does not exist. Those are yours to notice. The scenario
already told you about the last one.

## 5. The shape, held to the scenario

```yaml
openapi: 3.1.0
info:
  title: Badges API
  version: 1.0.0
  description: Looks a badge up.
  contact:
    name: team-badges

tags:
  - name: badges
    description: Badge lookup.

paths:
  /v1/badges/{badge_id}:
    get:
      operationId: get_badge_v1
      summary: Fetch a badge
      description: Returns the badge by its id.
      tags: [badges]
      parameters:
        - name: badge_id
          in: path
          required: true
          schema: { type: string, format: uuid }
      responses:
        '200':
          description: The badge.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Badge'
        '404':
          description: No such badge.
          content:
            application/problem+json:
              schema:
                $ref: '#/components/schemas/Problem'

components:
  schemas:
    Badge:
      type: object
      required: [badge_id, name, awarded_at]
      additionalProperties: false
      properties:
        badge_id: { type: string, format: uuid }
        name: { type: string }
        awarded_at: { type: string, format: date-time }
    Problem:
      type: object
      required: [error_code, message]
      additionalProperties: false
      properties:
        error_code:
          type: string
          description: Machine-readable reason, lower_snake_case (e.g. badge_not_found).
        message:
          type: string
          description: Human-readable explanation of the failure.
```

Every line that was added is a promise an implementation now has to
keep without being told twice: the id is a UUID, the three fields are
always there, nothing else is, and a missing badge is a `404` with a
reason a program can read.

```bash title="in the spec repo"
task lint
```

ends with

```text
sysspec lint manifest: ok - 2 manifest(s) consistent with contracts and specs graph

sysspec lint: specs ok, features ok, datacontracts ok, manifest ok
```

## 6. An example

A consumer builds against examples, as lesson 7 did. Without one this
contract can be read and cannot be used. `mocks/badges.rest.examples.yaml`:

```yaml
apiVersion: mocks.microcks.io/v1alpha1
kind: APIExamples
metadata:
  name: Badges API
  version: 1.0.0
operations:
  'GET /v1/badges/{badge_id}':
    awarded:
      request:
        parameters:
          badge_id: 22222222-2222-2222-2222-222222222222
      response:
        status: "200"
        mediaType: application/json
        body: |-
          {
            "badge_id": "22222222-2222-2222-2222-222222222222",
            "name": "Ada",
            "awarded_at": "2026-01-01T09:00:01Z"
          }
    not_found:
      request:
        parameters:
          badge_id: 99999999-9999-9999-9999-999999999999
      response:
        status: "404"
        mediaType: application/problem+json
        body: |-
          {
            "error_code": "badge_not_found",
            "message": "No badge 99999999-9999-9999-9999-999999999999"
          }
```

`metadata.name` and `version` are the contract's `info.title` and
`info.version`. That pair is how an example finds its contract.

```bash title="in the spec repo"
task mocks:parity
```

```text
mocks parity: the example suite, against the served bundle at http://127.0.0.1:42819
  note: specs/badges/contracts/asyncapi.v1.yaml: no event examples for Badges 1.0.0
  note: specs/greeter/contracts/asyncapi.v2.yaml: no event examples for Greeter 2.0.0
event mock ok: greeter: Greeter/publish_greeter_greeted_v1 - envelope validates against the spec
rest mock ok: badges: GET /v1/badges/{badge_id} [awarded] -> 200
rest mock ok: badges: GET /v1/badges/{badge_id} [not_found] -> 404
rest mock ok: greeter: POST /v1/greetings [greeted] -> 201
rest mock ok: greeter: GET /v1/greetings/{greeting_id} [greeted] -> 200
rest mock ok: greeter: GET /v1/greetings/{greeting_id} [not_found] -> 404
  specs/badges/contracts/asyncapi.v1.yaml: badges: no event mock on ws://127.0.0.1:42819/api/ws/Badges/1.0.0/publish_badge_awarded_v1 (Unexpected server response: 404) - an event has an example under 'SEND <operation>' in mocks/<service>.events.examples.yaml  [event-without-example]
  specs/greeter/contracts/asyncapi.v2.yaml: greeter: no event mock on ws://127.0.0.1:42819/api/ws/Greeter/2.0.0/publish_greeter_greeted_v2 (Unexpected server response: 404) - an event has an example under 'SEND <operation>' in mocks/<service>.events.examples.yaml  [event-without-example]

What this gate checks and how to fix it: https://sysspec.dev/gates/mocks-test/

sysspec mocks parity: REFUSED - 2 findings
```

Your new examples answer. The gate is still red, and not because of
this lesson: lessons 2 and 3 each wrote an event contract and no example
of it. Lesson 7's consumer noticed one of them. Close both.

`mocks/badges.events.examples.yaml`:

```yaml
apiVersion: mocks.microcks.io/v1alpha1
kind: APIExamples
metadata:
  name: Badges
  version: 1.0.0
operations:
  'SEND publish_badge_awarded_v1':
    awarded:
      eventMessage:
        payload: |-
          {
            "specversion": "1.0",
            "id": "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb",
            "source": "/badges",
            "type": "com.acme.badges.awarded.v1",
            "subject": "22222222-2222-2222-2222-222222222222",
            "time": "2026-01-01T09:00:01Z",
            "datacontenttype": "application/json",
            "data": {
              "badge_id": "22222222-2222-2222-2222-222222222222",
              "name": "Ada",
              "awarded_at": "2026-01-01T09:00:01Z"
            }
          }
```

For greeter's second version, copy the first and change what the header
says, as anyone would:

```bash title="in the spec repo"
cp mocks/greeter.events.examples.yaml mocks/greeter.events.v2.examples.yaml
```

In the copy: `metadata.version` is `2.0.0`, the operation is
`SEND publish_greeter_greeted_v2`, the envelope's `type` ends `.v2`, and
its `id` is one of its own (`aaaaaaaa-2222-4222-8222-aaaaaaaaaaaa`).

```bash title="in the spec repo"
task mocks:parity
```

ends with

```text
  mocks/greeter.events.v2.examples.yaml: greeter: event payload does not validate: data/data must have required property 'display_name'  [example-not-as-the-contract]

What this gate checks and how to fix it: https://sysspec.dev/gates/mocks-test/

sysspec mocks parity: REFUSED - 1 finding
```

The copy still says `name`. Version 2 exists because that field became
`display_name`, and the example is held to the contract it claims to be
an example of. Rename it in the payload:

```text
mocks parity: the example suite, against the served bundle at http://127.0.0.1:41275
event mock ok: badges: Badges/publish_badge_awarded_v1 - envelope validates against the spec
event mock ok: greeter: Greeter/publish_greeter_greeted_v1 - envelope validates against the spec
rest mock ok: badges: GET /v1/badges/{badge_id} [awarded] -> 200
rest mock ok: badges: GET /v1/badges/{badge_id} [not_found] -> 404
event mock ok: greeter: Greeter/publish_greeter_greeted_v2 - envelope validates against the spec
rest mock ok: greeter: POST /v1/greetings [greeted] -> 201
rest mock ok: greeter: GET /v1/greetings/{greeting_id} [greeted] -> 200
rest mock ok: greeter: GET /v1/greetings/{greeting_id} [not_found] -> 404
sysspec mocks parity: ok - 5 contract(s): every example is as its contract says, and every mock answers as its examples say
```

Every contract in the suite now has an example, and the note lesson 7
printed is gone.

## 7. Version it and release

```bash title="in the spec repo"
git add -A
task check:version
```

```text
new gated artifact: specs/badges/contracts/openapi.v1.yaml @ 1.0.0
new gated artifact: specs/badges/features/get-badge.feature @ 1.0.0

  specs/badges/service.yaml:5: badges: gated artifact bumped but the service version stayed at 1.0.0 - bump the top-level version  [service-version]

Bump the version in service.yaml (client.yaml for a journey), or revert. Contracts and feature files are not edited to match implementations.

What this gate checks and how to fix it: https://sysspec.dev/gates/check-version/

sysspec check version: REFUSED - 1 finding
```

The two new files start at `1.0.0`. The service gained an operation, so
the service moves:

```bash title="in the spec repo"
task bump
task check
```

```text
new: specs/badges/contracts/openapi.v1.yaml @ 1.0.0
new: specs/badges/features/get-badge.feature @ 1.0.0
bump: badges 1.0.0 -> 1.1.0 (minor)
```

Among what `task check` prints is the gate that reads the two files
against each other:

```text
intent ok: specs/badges/contracts/openapi.v1.yaml adds 'get_badge_v1', named in features
```

```bash title="in the spec repo"
git add -A && git commit -m "feat(badges): a badge can be looked up"
git checkout main && git merge --ff-only badge-lookup
git tag badges/v1.1.0
```

## Check yourself

<details>
<summary>The first draft was valid OpenAPI. What was wrong with it that no gate reported?</summary>

It promised almost nothing. No field was required, the id could be any
string, the object was open, and a missing badge had no documented
answer. A gate can hold a name to a rule; it cannot know what you meant
to promise. The scenarios are where you find out.
</details>

<details>
<summary>Why did the copied example fail, when it was a perfectly good event?</summary>

It was a good version 1 event. An example belongs to the contract its
header names, and is validated against that one. This is the same
mistake a consumer would make moving from `.v1` to `.v2`, caught in the
spec repo first.
</details>

<details>
<summary>The new files are at 1.0.0 and the service went to 1.1.0. Why two numbers?</summary>

Each artifact has its own version, and the service has one for the whole
surface, which is what consumers pin. A new contract starts at `1.0.0`;
the surface grew by an operation, which is a minor.
</details>

Next: [lesson 10, what the words mean](/course/what-words-mean/).

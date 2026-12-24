---
title: check:intent
description: Every schema element added to a contract is named in the service's feature files.
---

**Where it runs:** the spec repo, in `task check:fast`, `task check` and `task ci`.

## What it checks

Every element added to a contract since the base branch appears by name
in one of the service's feature files: an operation, a message, a channel,
a property of a request, a response or a payload (at any depth), a
parameter, a response header, and an ODCS column or allowed value. There
is no flag to skip it.

One thing it does not name: a value added to an `enum` in an OpenAPI or
AsyncAPI schema, which has no name of its own there.

A contract says what shape a thing has. Only a scenario says when it
appears and what it means. This gate stops shape arriving without
behaviour.

## What red looks like

`language` was added to an event's data and no scenario mentions it:

```text
  specs/greeter/contracts/asyncapi.v1.yaml:60: greeter: new schema element 'language' (contracts/asyncapi.v1.yaml) is not mentioned in specs/greeter/features/*.feature - state the behaviour in a scenario (and bump the feature artifact version)  [addition-without-scenario]

Every added element must be named in the service's features. There is no escape hatch: if it is not worth a scenario, it is not worth adding to the contract.

What this gate checks and how to fix it: https://sysspec.dev/gates/check-intent/

sysspec check intent: REFUSED - 1 finding
```

## How to fix it

Write the scenario that says what the element is for, using its name as
the contract spells it:

```gherkin
  @operation:publish_greeter_greeted_v1
  Scenario: A greeting carries the language it was given in
    When the name "Ada" is greeted in "en"
    Then the data carries the language "en"
```

Then `task bump`, since the feature file changed too. If no behaviour
comes to mind, the element is not ready for the contract: take it out.
[The tutorial](/tutorial/) walks through exactly this.

---
title: lint:specs
description: Every OpenAPI and AsyncAPI contract holds to the suite's ruleset.
---

**Where it runs:** the spec repo, in `task check:fast`, `task check` and `task ci`.

## What it checks

Every OpenAPI and AsyncAPI contract a service declares is linted by
[Spectral](https://github.com/stoplightio/spectral) against the suite's
`.spectral.yaml`, or against sysspec's house rules where the suite has
none. [The dialect](/conventions/) says what the house rules are and how
a suite takes more or fewer of them.

Errors and warnings both refuse. What Spectral only remarks on
(information, hints) is not a finding.

A contract that was [brought in as it stood](/adopting/) is not held to
the rules `specs/baseline.yaml` lists for it under `lint-rules`, and is
held to every other. Once it meets a listed rule the entry is a finding
(`baseline-paid`) until `task baseline -- prune` takes it out.

## What red looks like

A contract as most people first write it:

```text
  specs/badges/contracts/openapi.v1.yaml:2: Info object must have "contact" object. (info)  [info-contact]
  specs/badges/contracts/openapi.v1.yaml:8: /badges/{badgeId} templates a variable that is not lower_snake_case (paths./badges/{badgeId})  [contract-path-template-names-snake-case]
  specs/badges/contracts/openapi.v1.yaml:10: operationId "getBadge" is not lower_snake_case (paths./badges/{badgeId}.get.operationId)  [contract-operation-ids-snake-case]

What this gate checks and how to fix it: https://sysspec.dev/gates/lint-specs/

sysspec lint specs: REFUSED - 3 findings
```

Each line is the file and the line in it, what is wrong, where in the
document that is, and the rule's name in brackets.

## How to fix it

Change the contract to hold the rule. The name in brackets is the rule:
a `contract-` rule is one of sysspec's, described in
[the dialect](/conventions/); the rest are Spectral's own, for OpenAPI
and AsyncAPI.

If the rule is wrong for your suite, that is a decision about the suite
and it is made in `.spectral.yaml`, once, for every service:

```yaml
extends: [sysspec:house]
rules:
  operation-tags: off
```

Do not turn a rule off to get one contract through.

`sysspec lint specs --service <name>` lints one service's contracts, and
`--changed` those of the services a branch touched.

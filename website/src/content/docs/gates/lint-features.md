---
title: lint:features
description: Every feature file is well-formed Gherkin, and holds to the suite's gherkin-lint rules.
---

**Where it runs:** the spec repo, in `task check:fast`, `task check` and `task ci`.

## What it checks

Every `.feature` file under a service's or a client's `features/` is
linted by [gherkin-lint](https://github.com/gherkin-lint/gherkin-lint)
against the repository's `.gherkin-lintrc`, or its defaults where there
is none. A file that is not Gherkin at all is a finding too.

One rule is held differently from how gherkin-lint holds it. A feature's
name (`no-dupe-feature-names`) is unique within its service or client,
not across the suite: two teams may each have a feature called
"Refunds". The scaffold's `.gherkin-lintrc` has the rule on, and this
lint keeps it per service.

## What red looks like

Two scenarios in one file have the same name:

```text
  specs/orders/features/place-order.feature:113: Scenario name is already used in: specs/orders/features/place-order.feature:14  [no-dupe-scenario-names]

What this gate checks and how to fix it: https://sysspec.dev/gates/lint-features/

sysspec lint features: REFUSED - 1 finding
```

## How to fix it

Change the feature file. The name in brackets is gherkin-lint's rule,
and its documentation says what each asks for.

A scenario's name is how a failure is reported and how
[`impact`](/mcp/) and the catalog refer to it, so two with one name
cannot be told apart. Name each for the behaviour it states.

A changed feature file is a changed gated artifact:
[`check:version`](/gates/check-version/) will ask for its bump.

If a rule is wrong for your suite, change `.gherkin-lintrc`. It is the
repository's file and applies to every service.

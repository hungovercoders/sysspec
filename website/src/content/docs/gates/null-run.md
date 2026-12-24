---
title: null run
description: The suite must fail, every scenario of it, against a service that answers 200 {} to everything.
---

**Where it runs:** an implementation or consumer repository, as a check
of [`sysspec verify`](/gates/verify/), or by itself
(`sysspec null run --results <file> -- <suite command>`).

## What it checks

A suite with every step bound proves that every step has code behind
it. It does not prove that the code checks anything. The null service
answers `200 {}` to every request and publishes no events, which is the
most convincing wrong answer there is: a step that only looks at the
status code passes against it.

`sysspec null run` serves that, runs the suite against it, and reads
the cucumber JSON the suite wrote. It refuses unless every scenario
failed.

## What red looks like

```text
  features/greet.feature:12 A greeting is accepted - passed against the null service  [scenario-passed]

1 of 8 scenarios passed against a service that answers 200 {} to everything: their bindings prove nothing. Make each step assert on what the response or the event carries.

What this gate checks and how to fix it: https://sysspec.dev/gates/null-run/

sysspec null run: REFUSED - 1 finding
```

Each finding is a scenario, at the line it is written on. The other
rules are about the run itself:

| Rule | It means |
| --- | --- |
| `scenario-passed` | Every step of the scenario passed against the null service |
| `suite-passed` | No cucumber JSON was written, and the suite as a whole exited 0 |
| `no-results`, `not-cucumber-json`, `no-scenarios` | The results file is missing, or is not what the suite should have written. A missing result is never a pass |
| `timed-out` | The suite did not end: usually a wait for an event with no timeout of its own |
| `cannot-bind` | The port is taken: pass `--port` (`--null-port` on `verify`) |

## How to fix it

Open the step definitions the scenario uses and find the `Then` that
passed. It asserts on something an empty answer also satisfies: a
status of 200, a field that is merely absent, a list that may be empty.
Make it assert on what the contract says the response or the event
carries: the id that was created, the field's value, the event that
arrived.

Do not special-case the null service in the suite. It is there to be
indistinguishable from an implementation that does nothing.

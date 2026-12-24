---
title: evidence check
description: The run record shows that every exchange was valid and that every documented response, event and message was reached.
---

**Where it runs:** an implementation repository, as the second check of
[`sysspec verify`](/gates/verify/), or by itself after a suite was run
through `sysspec proxy`.

## What it checks

`check intent` proves that a response or a field is named in a
scenario. It cannot prove that any scenario reached it. The run record
can: it is what the recording proxy saw while the suite ran
([the run record](/contracts-lock/#the-run-record)).
`sysspec evidence check` reads it and refuses unless:

- every exchange was valid against the contract: a documented status,
  and a body that meets its schema
- every response the contract documents was returned to some scenario
- every event the contract says the service publishes was seen
- every message the contract says it receives was delivered

Not asked for: 5XX and `default` responses, a 400 on an operation that
takes no input, and a 429 once any operation of the same contract
returned one.

## What red looks like

```text
  publish_greeter_greeted_v1: payload does not match its message schema: data/type must be equal to constant (greeter.greeted.v1)  [invalid-exchange]
  events the contract says are published that the run never saw: publish_greeter_greeted_v2 - pass --events-url where they can be listened for, or report them to /__sysspec/published  [event-not-seen]

The run recorded in .sysspec/run-record.json does not show what the contract says.

What this gate checks and how to fix it: https://sysspec.dev/gates/evidence-check/

sysspec evidence check: REFUSED - 2 findings
```

| Rule | It means |
| --- | --- |
| `invalid-exchange` | The implementation answered, or published, something the contract does not allow |
| `response-not-returned` | A documented response that no scenario was answered with |
| `event-not-seen` | A published event the run never saw |
| `message-not-delivered` | A received message no scenario delivered |

## How to fix it

- **`invalid-exchange`:** the implementation is wrong. Make its answer
  meet the contract.
- **`response-not-returned`:** usually a scenario names the response
  without causing it. Make the scenario reach it. If no scenario exists,
  that is a missing scenario in the spec repo; if the response cannot
  happen, it comes out of the contract there, as a versioned change.
- **`event-not-seen`:** the implementation does not publish it, or the
  proxy could not listen. Pass `--events-url` for a WebSocket, or have
  whatever observes the event report it to
  `$SYSSPEC_EVIDENCE_URL/published`.
- **`message-not-delivered`:** the suite delivers the message and
  reports it to `$SYSSPEC_EVIDENCE_URL/delivered`.

Never edit the run record: it is written by the run, and the next run
replaces it.

---
title: verify
description: The definition of done for a repository that pins a release - every check runs, and one red check is a red verify.
---

**Where it runs:** an implementation or consumer repository, the one
that holds a `contracts.lock`, on a developer's machine and in its CI.
An implementation that lives beside its specs runs it with
`--service-dir` and no lock.

## What it checks

`sysspec verify` runs every check a repository owes the release it
pins, and does not stop at the first red one.

For an implementation (`--base-url`):

1. **The bound feature suite, through the recording proxy.** The suite
   command runs against a proxy in front of the implementation, which
   holds every exchange to the contract and writes the run record.
2. **[Evidence](/gates/evidence-check/).** The run record shows every
   documented response, event and message was reached.
3. **[The null service](/gates/null-run/).** The same suite fails
   entirely against a service that answers `200 {}`.
4. **Schema fuzz.** Generated requests, held to the OpenAPI contract.

With `--rest-endpoint` or `--async-endpoint`, the Microcks stack also
replays the mock examples against the implementation
([contract:test](/gates/mocks-test/)).

For a consumer (`--against-mocks`): the suite against the pinned mocks,
which the command serves itself, then against the null service.

It refuses to start unless `.contracts/` is the commit the lock names.
[contracts.lock and .contracts/](/contracts-lock/#the-verification) has
each check in full.

## What red looks like

```text
verify: greeter/v1.2.0
  not run contract tests - the mock examples replayed against the implementation - no --rest-endpoint or --async-endpoint; the proxy holds the suite's exchanges to the contract
  FAIL    the bound feature suite, through the recording proxy
  FAIL    evidence - every exchange valid, every documented response, event and message reached
  pass    null service - the suite against a service that answers 200 {}
  pass    schema fuzz

What this gate checks and how to fix it: https://sysspec.dev/gates/verify/

sysspec verify: REFUSED - 2 of 5 checks failed against greeter/v1.2.0
```

The table is the last thing printed. What each check found is further
up, under a line that names it (`verify: evidence - ...`), and the
checks that are gates of their own end with their own verdict there.

`--format json` prints one document: the verdict of each of those
gates, then `verify`'s, whose findings are the checks that failed. What
the suite prints goes to stderr.

## How to fix it

Start with the first `FAIL` in the table, and scroll up to its heading.

- **The suite failed:** a scenario of the pinned release is not met.
  Fix the implementation. An undefined step is a scenario with no
  binding yet; `sysspec outline steps` writes the outline.
- **Evidence** and **the null service:** see their pages.
- **Schema fuzz:** an answer did not match the OpenAPI contract for a
  request no example covers. The output names the operation and the
  request that showed it.
- **"`.contracts/` is not the pinned commit":** run `sysspec fetch`.

The pinned specs are read-only, and are not what gives way. If a
scenario or a contract is wrong, that is a change in the spec repo,
through its own gates, and then a new pin.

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

For an implementation (`--base-url`), in the order its table prints them:

<!-- generated:verify-checks-implement:start - task site:reference -->

1. **Contract tests.** Only when asked for, with `--rest-endpoint` or `--async-endpoint`: the Microcks stack replays the mock examples against the implementation and holds what comes back to the schemas. It is the one check that needs Docker, and those two addresses are how the Microcks containers reach the implementation (`host.docker.internal`, not `localhost`).
2. **The bound feature suite, through the recording proxy.** The suite command runs with `BASE_URL` set to a proxy in front of the implementation: every pinned scenario, strict. The proxy holds each exchange to the contract as it passes and writes the run record.
3. **Evidence.** The run record must show every response the contract documents returned to a scenario, every event it says is published seen, and every message it says is received delivered. A scenario that names a response without reaching it fails here. [What red looks like and how to fix it](/gates/evidence-check/).
4. **Data contract rows.** With `--rows <table>=<file>`, the rows the implementation holds once the suite has run are held to the data contract: columns, types, allowed values and keys. Without it, a service that has a data contract is told that nothing looked at its tables.
5. **The null service.** The same suite, replayed against a service that answers `200 {}` to everything and publishes nothing, must fail entirely. Strict binding catches a step with no code behind it; this catches a step whose code checks nothing. [What red looks like and how to fix it](/gates/null-run/).
6. **Schema fuzz.** For a service with an OpenAPI contract, generated requests check that paths no example covers still answer as the schemas say.

<!-- generated:verify-checks-implement:end - task site:reference -->

For a consumer (`--against-mocks`), where the command serves the pinned
mocks itself, of every service the lock pins
([a suite against several services](/contracts-lock/#a-suite-against-several-services)):

<!-- generated:verify-checks-consume:start - task site:reference -->

1. **The suite against the pinned mocks.** Every call the consumer makes, and every event it handles, against the examples of the release it pinned.
2. **The null service.** The same suite against a service that answers `200 {}` to everything and publishes nothing, where it must fail. A check that stays green there verifies nothing. [What red looks like and how to fix it](/gates/null-run/).

<!-- generated:verify-checks-consume:end - task site:reference -->

For the services of a system running together (`--base-url` with a name
for each, over a lock of [several pins](/contracts-lock/#several-pins)):

1. **The suite against the running services.** One suite over them all,
   which reads each address by name (`SYSSPEC_REST_URL_<SERVICE>`). Each
   address is a recording proxy in front of that service.
2. **Together.** Every exchange is held to the contract of the service
   that answered. Every event is held to its producer's contract and to
   what each pinned consumer reads. Every service with an HTTP API was
   asked something, and every channel between two of them carried an
   event.
3. **The null service.** The same suite against services that answer
   `200 {}`, where it must fail.

[The services together](/contracts-lock/#the-services-together) shows a
run, and what it does not see.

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
- **Data contract rows:** the finding names the table, the line and the
  column. Fix what writes the row.
  [What is held](/contracts-lock/#the-rows-behind-a-data-contract).
- **Schema fuzz:** an answer did not match the OpenAPI contract for a
  request no example covers. The output names the operation and the
  request that showed it.
- **"`.contracts/` is not the pinned commit":** run `sysspec fetch`.

The pinned specs are read-only, and are not what gives way. If a
scenario or a contract is wrong, that is a change in the spec repo,
through its own gates, and then a new pin.

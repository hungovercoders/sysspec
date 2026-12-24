---
title: Implement or consume a service
description: The two journeys of a repository that builds against a suite - pin, fetch, build, verify, stay in step.
---

Building against a [suite](/glossary/) happens in its own repository; the spec repo
stays contracts-only ([Setting up repositories](/repositories/) says why). Install the [plugin](/plugin-and-skills/) so the
skills are in your session, then ask for what you want
("implement orders", "build a UI against payments") and the matching skill
drives the loop. The steps below are that loop, so you can recognise it,
review it, or run it by hand.

This page is the one place the two journeys are written down. A suite's
catalog shows the same steps on its "Drive an implementation" and "Build
a consumer" pages, and the skills carry them out; all three are made from
[one file](https://github.com/hungovercoders/sysspec/blob/main/cli/templates/init/docs-site/src/lib/journeys.json).

## Implement a service

A new repository that proves it satisfies a released surface. It never
redefines it.

<!-- generated:journey-implement:start - task site:reference -->

1. **Pin a release.** A merge to the spec repo's main publishes each changed service as a tag, `<service>/v<version>`. `contracts.lock`, at the root of the implementation, records the tag and the commit it names: that is the surface this repository says it satisfies.

   ```sh
   sysspec pin <service> --repo <owner>/<specs-repo>
   ```

2. **Fetch it, read-only.** Checks out the service's specs and the mock examples at the pinned commit into a write-protected `.contracts/`. Every fetch replaces what is there, so a local edit cannot survive, and the commit rather than the tag is what is checked out, so a tag cut again cannot change what you build against.

   ```sh
   sysspec fetch
   ```

3. **Read the specs through the tools.** `sysspec pin` also writes a `.mcp.json` that points the MCP tools at the fetch, so an agent in the repository reads the release the build is held to and never a remembered copy. The files under `.contracts/` are the same surface, for CI and for anything that needs a path.

4. **Bind the feature files, strict.** The feature files run from `.contracts/` as they are: the specs keep the sentences and the implementation owns the step definitions. Strict means an unbound or pending step fails the build, so every sentence of the contract is enforced or the suite is red.

5. **Verify.** The definition of done, the same on a laptop and in CI, run with the implementation up. Every check runs even after a red one, and one red check is a red `verify`.

   ```sh
   sysspec verify --base-url <url> --events-url <url> -- <suite command>
   ```

6. **Stay in step.** The specs never push work at an implementation; it pulls. When a release is tagged, Renovate opens a pull request that moves the pin, and `verify` runs against the new surface. Green, which is usual for an additive minor, merges with no person and no agent. Red, or a major, means the gates have shown that code must change, and only then is an agent woken, with the failing checks as its scope.

<!-- generated:journey-implement:end - task site:reference -->

What `verify` checks, what red looks like and how to fix it are on
[verify](/gates/verify/). The mechanics of the lock, the fetch and the run
record are in [contracts.lock and .contracts/](/contracts-lock/).

## Consume a service

A consumer (a UI, a client, a downstream system) built against the pinned
mocks, before or without the real service existing. The mocks are made
from the same gated contracts, so when the real service ships, the
consumer already speaks its language.

<!-- generated:journey-consume:start - task site:reference -->

1. **Pin and fetch, as an implementation does.** The same lock and the same read-only fetch, mock examples included, so the mocks a consumer sees are the ones of the release it pinned. A consumer of several services keeps a lock and a directory for each (`--lock`, `--dir`).

   ```sh
   sysspec pin <service> --repo <owner>/<specs-repo>
   sysspec fetch
   ```

2. **Serve the pinned mocks.** Answers from the pinned examples with nothing else running, Docker included, and prints the addresses it serves on. Where it cannot answer an example exactly as Microcks would, it refuses and says which; `sysspec mocks load` with the same two flags brings up the Microcks stack instead.

   ```sh
   sysspec mocks serve --specs-dir .contracts/specs --mocks-dir .contracts/mocks
   ```

3. **Build against them.** Generate the client's types from the fetched OpenAPI and AsyncAPI, and never model a payload from memory or from what a mock happened to send. Handle events as the feature files say they arrive: dedupe on the envelope `id`, expect a delivery more than once, assume order only within one aggregate, and tolerate a field that a later minor adds.

4. **Verify.** The consumer's definition of done. The command serves the pinned mocks itself, on a free port, so the suite reads its addresses from `SYSSPEC_REST_URL` and `SYSSPEC_EVENTS_URL`. Green shows the consumer agrees with the pinned examples and schemas; whether the real service behaves is the implementation's `verify`.

   ```sh
   sysspec verify --against-mocks -- <suite command>
   ```

5. **Stay in step.** As for an implementation: a new release arrives as a pull request that moves the pin, the same command runs against the new mocks, and a green minor merges by itself.

<!-- generated:journey-consume:end - task site:reference -->

## Before the first step, and after the last

Both journeys start by asking about the things the contract leaves open
(language, storage, transport), and both end wired to pull: the specs
never push work at the repositories that build from them.

The skills are the full process an agent follows, interview included:
[`implement-service`](https://github.com/hungovercoders/sysspec/blob/main/plugin/skills/implement-service/SKILL.md)
and
[`consume-service`](https://github.com/hungovercoders/sysspec/blob/main/plugin/skills/consume-service/SKILL.md).

To see one finished, [`examples/greeter-service`](https://github.com/hungovercoders/sysspec/tree/main/examples/greeter-service)
is a hundred-line implementation of the service the scaffold writes,
which `sysspec verify` accepts, and [lesson 6 of the course](/course/make-it-pass/)
builds on it by hand. [Lesson 7](/course/consume-it/) verifies a consumer
against the same release's mocks.

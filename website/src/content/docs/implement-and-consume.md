---
title: Implement or consume a service
description: Building against a suite is its own journey, in its own repository.
---

Building against a [suite](/glossary/) happens in its own repository; the spec repo
stays contracts-only ([Setting up repositories](/repositories/) says why). Install the [plugin](/plugin-and-skills/) so the
skills are in your session, then ask for what you want
("implement orders", "build a UI against payments") and the matching skill
drives the loop.

## implement-service builds the real thing

A new repo that:

1. Pins a released `<service>/v<version>` tag in `contracts.lock`
   (`sysspec pin`).
2. Fetches that surface read-only into `.contracts/` (`sysspec fetch`).
3. Binds the feature files strictly: each scenario maps to a test, and the
   null service check proves the suite would go red against a service that
   does nothing.
4. Proves itself with one command, `sysspec verify`, the same locally and
   in CI.

## consume-service builds against mocks

A consumer (a UI, client, or downstream system) built against the pinned
mocks, before or without the real service existing. The mocks are
generated from the same gated contracts, so when the real service ships,
the consumer already speaks its language. Its one command is
`sysspec verify --against-mocks`, which serves those mocks itself: no
Docker, nothing to start first. `--microcks` runs it against the Microcks
stack instead.

## Staying in sync

Both journeys start by asking about the things the contract leaves open
(language, storage, transport), and both end wired for pull-based sync, so
new release tags arrive as Renovate pin-bump PRs, green minors auto-merge
untouched, and an agent only gets involved when the gates show code changes
are needed. The specs never push work at implementations.

The full walkthroughs live in the skills themselves,
[`implement-service/SKILL.md`](https://github.com/hungovercoders/sysspec/blob/main/plugin/skills/implement-service/SKILL.md)
and
[`consume-service/SKILL.md`](https://github.com/hungovercoders/sysspec/blob/main/plugin/skills/consume-service/SKILL.md),
written to be read as documentation and executed as agent process.

To see one finished, [`examples/greeter-service`](https://github.com/hungovercoders/sysspec/tree/main/examples/greeter-service)
is a hundred-line implementation of the service the scaffold writes,
which `sysspec verify` accepts, and [lesson 6 of the course](/course/make-it-pass/)
builds on it by hand. [Lesson 7](/course/consume-it/) verifies a consumer
against the same release's mocks.

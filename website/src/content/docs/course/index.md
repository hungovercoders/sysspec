---
title: 'Course: sysspec from nothing to a verified service'
description: Seven lessons on one small system. Write a spec, grow it, break it on purpose, ask it questions, pin a release, build a service the release accepts, and consume it.
---

Seven lessons, about an hour and three quarters in all. You build one small system and keep
it through the whole course: a `greeter` service that publishes an event,
and a `badges` service that reacts to it. Each lesson ends with something
that works and a few questions to check yourself against.

Every command is one you run, and every output shown is what it printed
when the course was written.

| | Lesson | You will | Time |
| --- | --- | --- | --- |
| 1 | [A first gated change](/tutorial/) | scaffold a suite, add a field, watch a gate refuse it, fix it the way the gate asks | 10 min |
| 2 | [A second service](/course/second-service/) | add a service that consumes the first, and let the linter find what you got wrong | 15 min |
| 3 | [A breaking change](/course/breaking-change/) | try to change a published event, be refused, and ship a second version beside the first | 15 min |
| 4 | [Ask the specs](/course/ask-the-specs/) | get answers about the system from the tools, without opening a file | 10 min |
| 5 | [Build against a pin](/course/build-against-a-pin/) | start the repository that will implement `greeter`: pin a release and fetch it read-only | 10 min |
| 6 | [Make it pass](/course/make-it-pass/) | run a real implementation against the pin until `verify` accepts it, and fix what the spec forgot | 25 min |
| 7 | [The consumer's side](/course/consume-it/) | pin the same release from the code that will become `badges`, and verify a handler against its mocks, with no Docker | 15 min |

## Before you start

You need Node 20 or later, git and [mise](https://mise.jdx.dev). Docker is
not needed: the one place the course runs mocks, lesson 7, serves them
without it.

Inside the spec repository every command is a `task`. Lessons 4 to 7 also
run `sysspec` directly, some of them in other directories, so put it on
your path once:

```bash title="anywhere"
npm install --global sysspec
```

(or write `npx -y sysspec` wherever a lesson writes `sysspec`).

The course has no remote repository, so two things CI would do are done
by hand, and each lesson says when:

- **Tagging a release.** Merging to `main` normally tags
  `<service>/v<version>`. Here you run `git tag` yourself.
- **The base to compare with.** The gates compare your branch with
  `origin/main`. Here you point them at your local `main` once per
  terminal:

```bash title="in the spec repo, once per terminal"
export SYSSPEC_BASE=main
```

## What you will know at the end

- What a gated artifact is, and what each gate is protecting.
- How to add a service, an event and a field so the gates accept them.
- Why a breaking change is a new file and not an edit, and how consumers
  move across.
- How to ask who consumes what before you change it.
- How another repository builds against a release without copying it.
- How a consumer runs against a producer's mocks before, or without, the
  producer existing.
- What `sysspec verify` proves about an implementation, and what to do
  when it finds a hole in the spec.

Start with [lesson 1](/tutorial/).

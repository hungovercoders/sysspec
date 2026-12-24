---
title: 'Lesson 12: write a spec with an agent'
description: Hand a requirement to an agent that follows the author-service skill, and know what it should ask, what it should never decide, and how to tell.
---

You have now done by hand everything an agent does in a spec repo. That
is the right order: you can only judge its work if you know what the
gates would have said to you.

This lesson has no transcript. An agent's words differ on every run, and
a pasted conversation would teach you to expect one. It gives you the
set-up, a brief, and a list to hold the agent to.

## 1. What the agent starts with

The scaffold already carries three things for it:

- `AGENTS.md` (and a `CLAUDE.md` that imports it): the rules of this
  repository. The specs are the authority, the user owns the
  requirements, verify through `task`, version what you change.
- `.mcp.json`: the `sysspec` server over this repository's `specs/`, so
  the agent asks the tools of lesson 4 and does not grep.
- The gates, which hold its work exactly as they held yours.

The fourth comes from a plugin: the skills, which are the processes. In
Claude Code:

```text
/plugin marketplace add hungovercoders/sysspec
/plugin install sysspec@hungovercoders
```

Five skills. In a spec repo the one that matters most is `author-service`;
`shape-suite` is the one for teams, domains and adding a service.
An agent that does not load plugins can be pointed at
[the skill's file](https://github.com/hungovercoders/sysspec/blob/main/plugin/skills/author-service/SKILL.md)
and told to follow it.

## 2. Give it a requirement, not a design

Open the spec repo in the agent and say what you want in business
words. Use something you would really want; if you have nothing, this
is enough to start a conversation:

> Badges should be able to be taken away.

It is deliberately too short. Who may take one away? Is it gone, or
marked? Does anyone need to be told? Can it be given back? A good agent
does not know, and says so.

## 3. What it should do, in order

1. **Look before writing.** It reads what exists through the tools, and
   because `badges` has a release, it asks who is affected. It should
   tell you about the kiosk without being asked: lesson 11 is why it can.
2. **Ask you what only you know.** A few questions at a time, each with
   options and a recommendation: who may do it, what is refused, what
   happens at the edges.
3. **Propose what convention decides, and show it.** The operation's
   name, the status codes, the error body. It does not ask you to design
   those, and it does not hide them either.
4. **Write the behaviour first.** Scenarios in your words, for you to
   read, before any contract.
5. **Then the contract, the manifest and the examples**, as in lesson 9.
6. **Run the gates and fix what they say, in the specs' favour.**
   `task lint`, `task check:intent`, `task bump`, `task check`.
7. **Stop, with a summary:** what the service now does, and every
   assumption it made. It does not go on to build anything.

## 4. What it must never do

Hold it to these. Each is something you have already seen a gate or a
lesson insist on.

- **Invent a rule.** "A badge can be taken away within 30 days" is a
  requirement. If you did not say thirty, it should not be there.
- **Edit a released contract in place to make a breaking change.**
  Lesson 3: that is a new file beside the old, and it is your decision.
- **Change a spec to make a gate pass.** A red gate is information. It
  reports it.
- **Relax a rule.** Not the Taskfile, not the lint rules.
- **Add a concept to explain a field it did not understand.** It asks.
- **Fill a gap with a plausible guess and move on.** If it assumed
  something, the summary says so and you get to say no.

## 5. Read what it wrote the way the gates do

You have every tool for this already:

```bash title="in the spec repo"
git status --short
task check
sysspec outline operations --service-dir specs/badges --format md
```

- Every new scenario: did you say that, or agree to it?
- Every new field, status and limit: is it named in a scenario?
- The versions: do they say what kind of change this was?
- `impact` on what changed: is the list of who to tell the one the
  agent gave you?

If the answer to the first question is ever "no", that line comes out.
It does not matter how reasonable it looks.

## Building, too

The same division of labour holds on the other side. In the repository
of what is built, `implement-service` drives lessons 5 and 6, and
`consume-service` drives lesson 7: pin, fetch, build, and `verify` until
it is green, with the specs read-only throughout.
[Implement or consume a service](/implement-and-consume/) describes
both.

## Check yourself

<details>
<summary>The agent wrote a sensible rule you never mentioned. The gates are green. Keep it?</summary>

No, not on those grounds. The gates check that the suite is consistent,
not that it is what you want. A rule is in the spec because you said so
or agreed to it. Read it, and either agree out loud or take it out.
</details>

<details>
<summary>Why does the skill make the agent write scenarios before the contract?</summary>

Scenarios are in your language, so you can check them. A contract's
shape follows from the behaviour; written first, it gets reviewed by
nobody and the scenarios are then bent to fit it.
</details>

<details>
<summary>Why does the agent stop after the spec?</summary>

Writing the requirement and building it are different jobs with
different owners, in different repositories. A spec is released, pinned
and then built against. An agent that does both at once has nothing
fixed to be held to.
</details>

## You have finished the course

In part 2 you said who owns what and let the linter hold it, wrote a
contract from an empty file with an example for every one, wrote down
what the words mean and tied each rule to a scenario, declared a client
so that the services can see it, and learned what to expect of an agent
doing all of it.

- The whole model: [The model](/model/), and every key of every manifest in the [manifest reference](/manifests/).
- The rules about names: [Conventions](/conventions/).
- Service levels and data contracts, which the course left out:
  [The model](/model/) and the
  [`author-service` skill](/plugin-and-skills/).
- To put the gates in CI: [Gates and CI](/gates-and-ci/).

---
title: 'Lesson 8: who owns it'
description: Read the suite's teams and domains, ask for one team per domain, and give badges a domain of its own.
---

Part 1 built the loop: spec, change, break, ask, build, consume. Part 2
is about the rest of what a suite holds, starting with the question
every answer in lesson 4 already carried: who do I talk to?

Lesson 2 gave `badges` an `owner` and a `domain` because the linter
wanted them. This lesson says what they are for.

## 1. Where you are

Back in the spec repo, on `main`, where lesson 6 left it:

```bash title="in the spec repo"
git checkout main
git checkout -b claude/ownership
export SYSSPEC_BASE=main
```

## 2. Read the two files

`specs/teams.yaml` lists the teams and how each is reached. A service's
`owner` names one. There are two: the scaffold's `team-greeter`, and the
`team-badges` you added in lesson 2.

`specs/domains.yaml` lists the domains. A domain is a business problem
area, not a piece of software: services sit inside one, and a team owns
it. There is one, the scaffold's:

```yaml
domains:
  - name: examples
    title: Examples
    summary: Holds the starter service. Replace it with your first real business domain.
    owner: team-greeter
```

Both services are in it. One of them, `badges`, is owned by a team that
does not own the domain. Nothing has complained, because a domain may be
worked on by more than one team unless the suite says otherwise.

## 3. Say otherwise

Add one line to `specs/domains.yaml`, under `kind: Domains`:

```yaml
kind: Domains
strict_ownership: true
```

```bash title="in the spec repo"
task lint:manifest
```

```text
  specs/badges/service.yaml:7: badges: owner 'team-badges' is not the owner of its domain 'examples' ('team-greeter') - domains.yaml sets strict_ownership; change the owner, or list 'badges' under the domain's exceptions  [lint-manifest]

What this gate checks and how to fix it: https://sysspec.dev/gates/lint-manifest/

sysspec lint manifest: REFUSED - 1 finding
```

The message offers two ways out. There is a third, and here it is the
honest one: awarding badges is not the same problem as greeting people,
so it is not in the same domain.

## 4. A second domain

A domain is a name, the team that owns it, and the business problem it
is, in a sentence. The sentence is yours to write, so the command asks
for it:

```bash title="in the spec repo"
task add -- domain recognition --owner team-badge \
  --summary "Noticing that someone took part, and marking it."
```

```text
sysspec add domain: 'team-badge' is not a team in specs/teams.yaml - did you mean team-badges? To declare it: sysspec add team team-badge --contact <kind>:<address>
```

A name that points at nothing is a mistake, and it is found before
anything is written, with the name that was meant. The linter finds the
same mistake in a file written by hand. Run it again with
`--owner team-badges`, and it adds the domain to the end of
`specs/domains.yaml`:

```yaml

  - name: recognition
    title: Recognition
    summary: Noticing that someone took part, and marking it.
    owner: team-badges
```

Then move the service: in `specs/badges/service.yaml` change
`domain: examples` to `domain: recognition`.

```bash title="in the spec repo"
task lint:manifest
```

```text
sysspec lint manifest: ok - 2 manifest(s) consistent with contracts and specs graph
```

## 5. Replace the starter's words

The scaffold told you to replace its domain. Do it now that there is
something to say. In `specs/domains.yaml`:

```yaml
  - name: welcome
    title: Welcome
    summary: Greeting the people who arrive, by name.
    owner: team-greeter
```

and `domain: welcome` in `specs/greeter/service.yaml`. In
`specs/teams.yaml`, say what each team is for, and give `team-badges`
the place people will really ask:

```yaml
  - name: team-greeter
    title: Greeter
    summary: Owns welcome, how people are greeted.
    # contacts as before

  - name: team-badges
    title: Badges
    summary: Owns recognition, what people earn for taking part.
    contacts:
      - kind: slack
        address: '#badges'
      - kind: email
        address: team-badges@example.com
```

```bash title="in the spec repo"
task lint:manifest
git add -A
task check:version
```

```text
sysspec lint manifest: ok - 2 manifest(s) consistent with contracts and specs graph

sysspec check version: ok - 0 gated artifact(s) changed, all versioned correctly
```

Nothing to version. Who owns a service is not part of its contract: no
consumer breaks when a team is renamed, so there is no release to make.

## 6. Ask

`task catalog:serve`, then **Ask these specs**, and run `get_domain` with
the domain `recognition`:

```json
{
  "name": "recognition",
  "title": "Recognition",
  "summary": "Noticing that someone took part, and marking it.",
  "owner": "team-badges",
  "team": { "name": "team-badges", "title": "Badges",
    "contacts": [{ "kind": "slack", "address": "#badges" },
                 { "kind": "email", "address": "team-badges@example.com" }] },
  "services": [{ "name": "badges", "title": "Badges", "owner": "team-badges",
                 "version": "1.0.0", "status": "published" }],
  "clients": [],
  "concepts": [],
  "produces": ["badges.awarded.v1"],
  "consumes": ["greeter.greeted.v1"],
  "consumed_by_domains": [],
  "depends_on_domains": ["welcome"]
}
```

(laid out more compactly here than the tool prints it). The last line is
new knowledge: one business area depends on another, and the channel
that crosses the line is named. The catalog draws the same thing on a
page per domain and a page per team.

Run `trace_channel` on `greeter.greeted.v1` again, as in lesson 4. Its
`talk_to` now says `#badges`. That is the point of the file: the answer
to "who would I break?" comes with where to tell them.

Commit it:

```bash title="in the spec repo"
git commit -m "chore: recognition is a domain of its own, owned by team-badges"
git checkout main && git merge --ff-only claude/ownership
```

## Who is on a team

A team may also list its members by GitHub login, with the GitHub team
they should match:

```yaml
    github: your-org/badges
    members: [a-github-login]
```

`task check:teams` then asks GitHub and fails when the two lists differ,
so joining a team is a pull request and the file's history is the
team's. The course has no GitHub organisation, so it stops at saying so.

## Check yourself

<details>
<summary>Why did changing a service's owner and domain need no version bump?</summary>

A version tells consumers what changed in what they depend on. They
depend on the contracts and the behaviour, and neither moved. Ownership
is held by the linter, not by the version gates.
</details>

<details>
<summary>When would you list a service under a domain's <code>exceptions</code> instead of moving it?</summary>

When it really is part of that business problem and another team runs it
anyway: a notifications service inside ordering, run by a platform team.
The exception is written down, so it is a decision and not an accident.
</details>

<details>
<summary>What does <code>depends_on_domains</code> tell you that <code>consumes</code> did not?</summary>

That the dependency crosses a line between two teams' areas. A channel
read inside one domain is that team's own business; one read across
domains is an agreement between two.
</details>

Next: [lesson 9, a contract from nothing](/course/write-a-contract/).

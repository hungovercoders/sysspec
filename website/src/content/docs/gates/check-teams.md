---
title: check:teams
description: The members a team declares in teams.yaml are the members of the GitHub team it names.
---

**Where it runs:** the spec repo, on a schedule and on demand
(`task check:teams`). Not in `task ci`: membership changes on GitHub
without a commit, so a pull request is the wrong moment to find out, and
the token CI is given by default cannot read an organisation's teams.

## What it checks

For every team in [`teams.yaml`](/model/#teams) that declares both
`github: <org>/<team-slug>` and `members`, it asks GitHub who is on that
team and compares the two lists, ignoring case:

- everyone declared is on the GitHub team
- everyone on the GitHub team is declared

GitHub counts the members of a team's child teams as its members, and so
does this. A pending invitation is not a member yet. A team with only one
of the two keys is reported and not checked. It reads both sides and
changes neither.

## What it needs

A token in `GH_TOKEN` or `GITHUB_TOKEN` that can read the organisation's
teams: a fine-grained token with the organisation permission
**Members: read**, a classic token with `read:org`, or a GitHub App
installation token with the same permission. The `GITHUB_TOKEN` a
workflow is given by default cannot. With teams to check and no token it
could not run, and says so (exit 2); it never passes by not asking.

The scaffold ships the schedule as `.github/workflows/teams.yml`. It
runs on weekday mornings and on demand, and reads the token from the
repository secret `ORG_MEMBERS_READ_TOKEN`. Until a team declares both
`members` and `github` there is nothing to ask GitHub, so it passes
without the secret.

`--team <name>` checks one team; `--api-url` points it at GitHub
Enterprise Server (it defaults to `$GITHUB_API_URL`).

## What red looks like

```text
team-payments: 1 member(s), as on GitHub team acme/payments.
  specs/teams.yaml:9: team-commerce: members have drifted from GitHub team acme/commerce - leaver: declared in teams.yaml, not on the GitHub team  [member-not-on-github]
  specs/teams.yaml:7: team-commerce: members have drifted from GitHub team acme/commerce - joiner: on the GitHub team, not declared in teams.yaml  [member-not-declared]

1 of 2 team(s) failed. teams.yaml says who should be on a team: change it there (reviewed, versioned) or put GitHub back - whichever is wrong.

What this gate checks and how to fix it: https://sysspec.dev/gates/check-teams/

sysspec check teams: REFUSED - 2 findings
```

The token cannot see the team, or the name is wrong:

```text
  specs/teams.yaml:6: team-commerce: GitHub has no team acme/comerce that this token can see - check the name, and that the token may read the organisation's teams  [github-team-unreadable]
```

There are teams to check and no token (exit 2: it could not ask, so it
has not checked):

```text
sysspec check teams: COULD NOT RUN - 2 team(s) to check against GitHub, and no token: set GH_TOKEN or GITHUB_TOKEN to one that can read the organisation's teams. https://sysspec.dev/gates/check-teams/
```

## How to fix it

Decide which side is right. If the change on GitHub was meant, make it in
`teams.yaml` by pull request, so it is reviewed and recorded. If it was
not, undo it on GitHub. The check passes when the two agree.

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
fails; it never passes by not asking.

```yaml
# .github/workflows/teams.yml
on:
  schedule:
    - cron: '17 6 * * 1-5'
  workflow_dispatch:
jobs:
  teams:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: arduino/setup-task@v2
      - run: task check:teams
        env:
          GH_TOKEN: ${{ secrets.ORG_MEMBERS_READ_TOKEN }}
```

`--team <name>` checks one team; `--api-url` points it at GitHub
Enterprise Server (it defaults to `$GITHUB_API_URL`).

## What red looks like

```text
team-commerce: members have drifted from GitHub team acme/commerce
  leaver: declared in teams.yaml, not on the GitHub team
  joiner: on the GitHub team, not declared in teams.yaml

1 of 2 team(s) failed. teams.yaml says who should be on a team: change it there (reviewed, versioned) or put GitHub back - whichever is wrong.
```

The token cannot see the team, or the name is wrong:

```text
team-commerce: GitHub has no team acme/commerce that this token can see - check the name, and that the token may read the organisation's teams
```

## How to fix it

Decide which side is right. If the change on GitHub was meant, make it in
`teams.yaml` by pull request, so it is reviewed and recorded. If it was
not, undo it on GitHub. The check passes when the two agree.

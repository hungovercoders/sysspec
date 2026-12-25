---
title: pin --check
description: The lock still names the commit its release tag names.
---

**Where it runs:** an implementation or consumer repository's CI,
before anything is fetched.

## What it checks

A `contracts.lock` names a release and the commit that release was cut
from. `sysspec pin --check` asks the spec repo what commit the tag
names now, and refuses unless it is the one in the lock. It changes
nothing. A lock of [several pins](/contracts-lock/#several-pins) is
checked pin by pin, and a finding names the one that is wrong.

That catches two things a fetch alone would not: a `sha` edited by
hand, so that the build is held to something that was never released,
and a tag that was moved in the spec repo after the lock was written.

## What red looks like

```text
  contracts.lock has sha 1f4a3e4fc4960e1438958b622ae5d1c974385889, but greeter/v1.2.0 names 1f4a3e4fc4960e1438958b622ae5d1c974385888  [sha-is-not-the-tag]

Run 'sysspec pin greeter@1.2.0' to write the commit the tag names, and never edit the sha by hand. If the tag was cut again, ask the spec repo why: a release is not moved.

What this gate checks and how to fix it: https://sysspec.dev/gates/pin-check/

sysspec pin --check: REFUSED - 1 finding
```

`no-such-release` is the other rule: the version in the lock is not a
release tag of that service in the spec repo.

## How to fix it

- **The sha was edited:** run `sysspec pin <service>@<version>`, which
  writes the commit the tag names, then `sysspec fetch`.
- **The tag moved:** find out why before re-pinning. A release that
  changes under the same version is the thing a pin exists to prevent,
  so the fix belongs in the spec repo: a new version, not a moved tag.
- **No such release:** pin a version that exists. `sysspec pin
  <service>` with no version takes the newest.

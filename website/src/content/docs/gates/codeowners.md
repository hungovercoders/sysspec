---
title: check:codeowners
description: CODEOWNERS says what the manifests say about who owns each service, client and domain.
---

**Where it runs:** the spec repo, in `task check` and `task ci`
(`task check:codeowners`), once `task codeowners` has written the file.

## What it checks

`sysspec codeowners` writes a block of
[CODEOWNERS](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-customizing-your-repository/about-code-owners)
from the manifests: each service's, client's and external system's
directory and its mock examples to its owner's GitHub team, each
domain's concepts to the domain's owner, and the rest of the suite to
the `owner` in `system.yaml`, where it names one.
`sysspec codeowners --check` holds the file to what that command would
write now.

The block sits between two marker lines. Lines outside them are yours
and are not read.

A repository that has never run `sysspec codeowners` has no block, and
the check passes: it holds a file the command wrote, and does not demand
one.

With `strict_ownership: true` in `domains.yaml`, every owner has to name
a GitHub team (`github: <org>/<team-slug>` in `teams.yaml`), so that
every contract has someone who must approve a change to it.

## What red looks like

A service changed hands and the file was not written again:

```text
  .github/CODEOWNERS:1: is not what the manifests say: an owner, a service, a client or a domain has changed since it was written  [codeowners-out-of-date]

Run `sysspec codeowners` and commit the result.

What this gate checks and how to fix it: https://sysspec.dev/gates/codeowners/

sysspec codeowners: REFUSED - 1 finding
```

## How to fix it

```bash title="in the spec repo"
task codeowners
git add .github/CODEOWNERS
```

The manifests are the source: change who owns something in
`service.yaml`, `client.yaml`, `domains.yaml` or `teams.yaml`, then
write the file again. Do not edit between the markers by hand; the next
run replaces it.

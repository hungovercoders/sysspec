---
title: Adopting an existing API
description: Bring a contract that already has callers under the gates as it stands - without renaming a published path, with a list of what it owes, and with every change to it gated from the first day.
---

Everything else in these pages starts a contract from nothing. Most
teams do not: they have an OpenAPI file with a dozen operations, people
calling it, and no scenarios. Its paths are not under `/v2`, its
operation ids are `camelCase`, and none of that can be renamed without
breaking a caller.

`sysspec import` brings that file in as it stands. What it does not meet
on that day is written down, not failed on, and the list only shrinks.
Every change made to the contract from then on is held like any other.

## 1. Somewhere to put it

A suite of its own is the usual place: [Getting started](/getting-started/)
makes one, and [Setting up repositories](/repositories/) says why the
specs are kept apart from what is built from them.

To put the suite in a repository that already has files:

```bash title="in the repository"
npx sysspec init . --org com.acme --keep-existing
```

The suite is written beside what is there. A file of yours with one of
the scaffold's names (`README.md`, `.gitignore`, a `Taskfile.yml`) is
left as it is and named, with what the scaffold's copy was for. Without
`--keep-existing` nothing is written while one is in the way. A
`.gitignore` that is kept has what a build writes added to it.

## 2. Bring the contract in

```bash title="in the spec repo"
task import -- openapi ../petstore/openapi.yaml --service pets
```

```text
imported ../petstore/openapi.yaml as specs/pets/contracts/openapi.v2.yaml: Pet Store 2.4.1, the first contract of a new service, pets
  specs/pets/contracts/openapi.v2.yaml
  specs/pets/features/pets.feature
  specs/pets/service.yaml
  specs/baseline.yaml

Owed, and recorded in specs/baseline.yaml (not failures; the list only shrinks):
  1 operation has no operationId: DELETE /pets/{petId}
  3 operations have no scenario tagged with them: listPets, createPet, getPet

Left as published for as long as v2 is live, and asked of v3 (renaming either would break whoever calls it):
  2 paths do not start /v<major>/: /pets, /pets/{petId}
  3 operation ids do not end _v<major>: listPets, createPet, getPet

Lint rules it does not meet, recorded with it and not held on it until they are taken out (21 finding(s)):
  contract-operation-ids-snake-case (3)
  contract-property-names-snake-case (1)
  operation-description (4)
  ...
```

What it wrote:

- **The contract, byte for byte**, under the major it states:
  `2.4.1` is `contracts/openapi.v2.yaml`. JSON is written as YAML.
- **The manifest**, at the version the contract states and published,
  not a draft. A service the suite does not have yet is added; it needs
  an owner (`--owner`, or the suite's only team) and a summary
  (`--summary`, or the contract's `info.description`).
- **A feature file with a stub for each operation**, commented out. No
  scenario is written for you: what an operation does is its owner's to
  say.
- **`specs/baseline.yaml`**, the list of what the contract owes.

`task ci` is green straight after, and nothing published was renamed.

An AsyncAPI 3 document comes in the same way, with `asyncapi` in place
of `openapi`; the channels it sends on become what the service
`produces`. Swagger 2 and AsyncAPI 2 are converted first: the gates read
OpenAPI 3 and AsyncAPI 3. A contract whose version is not a semantic
version (`2024-01-01`, `2.4`) is given one in the file before it is
brought in, since the manifest and the contract state the same one.

## 3. What is held, and what is written down

| | From the first day | Written down in the baseline |
| --- | --- | --- |
| A change to the contract | Its version, its compatibility, and a scenario for what it adds: [check:version](/gates/check-version/), [check:compat](/gates/check-compat/), [check:intent](/gates/check-intent/) | Never. Nothing a diff gate says can be recorded. |
| Paths and operation ids | An operation id is declared once across the service | That this major's are as published, not under `/v<major>` and without `_v<major>`. A path added to it later may keep the published shape. |
| Scenarios | A scenario for every operation added from now on | The operations that had none on the day. |
| Lint rules | Every rule the contract met on the day | The rules it did not meet, by name. A listed rule is not held on that contract at all until it is taken out. |
| Mock examples | An example that is there is held to the contract | The events it sends that have no example. |

```yaml title="specs/baseline.yaml"
apiVersion: sysspec/v1
kind: Baseline
owed:
  pets:
    contracts/openapi.v2.yaml:
      as-published: [paths, operation-ids]
      operation-without-id:
        - "DELETE /pets/{petId}"
      operation-without-scenario:
        - createPet
        - getPet
        - listPets
      lint-rules:
        - contract-operation-ids-snake-case
        - operation-description
```

The file is committed, and it only shrinks:

- **An entry that is no longer owed fails the check that holds it**, so
  a debt that is paid leaves the file in the same change.
- **An entry cannot be added for a contract that was already in the
  suite.** `check:version` refuses it: a baseline is written when a
  contract comes in, not when a rule becomes inconvenient.
- **The next major gets none of it.** `openapi.v3.yaml` of a service
  that already has `v2` under the gates is under `/v3`, with `_v3`
  operation ids and a scenario for every operation. That is where the
  dialect is met, with both majors served side by side until the old one
  is retired.

The catalog says so on the service's page, so a reader knows which rules
a contract is not yet held to.

## 4. Pay it down

```bash title="in the spec repo"
task baseline
```

```text
To pay (4): write the scenario, or give the operation its id, then sysspec baseline prune
  pets/contracts/openapi.v2.yaml
    1 operation has no operationId: DELETE /pets/{petId}
    3 operations have no scenario tagged with them: createPet, getPet, listPets

Left as published for the life of the major (5): renaming either would break whoever calls it, so the next major is the one that meets the dialect
  pets/contracts/openapi.v2.yaml
    2 paths do not start /v<major>/: /pets, /pets/{petId}
    3 operation ids do not end _v<major>: createPet, getPet, listPets
```

To pay a scenario, uncomment its stub in the feature file and say what
the operation does:

```gherkin title="specs/pets/features/pets.feature"
  @operation:listPets
  Scenario: Listing the pets
    Given two pets are in the store
    When the pets are listed
    Then both pets are returned
```

Then take the entry out and version the change:

```bash title="in the spec repo"
task baseline -- prune
task bump
```

A lint rule that is not about a name (a missing description, a missing
contact) is paid the same way: fix the contract, prune, bump. A rule
about names stays for the life of the major, like its paths.

How fast the list shrinks is the team's to decide. What sysspec holds is
that it never grows.

## More than one contract

Run `import` once for each. A service with two majors live brings both
in the same change, and each gets its own entries. Contracts of different
services can come in one at a time: the gates hold each from the day it
arrives.

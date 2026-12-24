---
title: lint:datacontracts
description: Every data contract is valid ODCS, passes datacontract-cli's lint and holds to the suite's naming rules.
---

**Where it runs:** the spec repo, in `task check:fast`, `task check` and `task ci`.

## What it checks

Three things about every data contract a service declares
(`kind: data-contract`), each over every file, so one run shows
everything:

- it satisfies the [Open Data Contract Standard](https://bitol-io.github.io/open-data-contract-standard/)
  JSON Schema, which sysspec carries
- it passes `datacontract lint`
  ([datacontract-cli](https://github.com/datacontract/datacontract-cli))
- it holds to the suite's `.spectral-datacontracts.yaml`, or to
  sysspec's naming rules for data contracts where the suite has none:
  lower snake case, as [the dialect](/conventions/) says

What a data contract's relationships and its message schema are held to
is [`lint:manifest`](/gates/lint-manifest/)'s to say.

## What red looks like

A version of the standard that does not exist, and a column in camel
case:

```text
  specs/orders/contracts/datacontract.v1.yaml: does not satisfy odcs-json-schema-v3.2.0.json at /apiVersion: must be equal to one of the allowed values  [odcs-schema]
  specs/orders/contracts/datacontract.v1.yaml:68: property "orderId" is not lower_snake_case (schema.0.properties.0.name)  [datacontract-property-names-snake-case]

What this gate checks and how to fix it: https://sysspec.dev/gates/lint-datacontracts/

sysspec lint datacontracts: REFUSED - 2 findings
```

The rule in brackets says which of the three it was: `odcs-schema`,
`datacontract-lint` (with what datacontract-cli printed under the
finding), or the name of a naming rule.

## How to fix it

Change the contract. For `odcs-schema`, the path after "at" is where in
the document the schema is not satisfied. For a naming rule, rename the
column: a published column's name is part of the contract, so on a
released contract that is a breaking change, made in the next major
([`check:compat`](/gates/check-compat/)).

If a naming rule is wrong for your suite, it is turned off in
`.spectral-datacontracts.yaml`, for every service.

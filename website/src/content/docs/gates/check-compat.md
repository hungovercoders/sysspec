---
title: check:compat
description: A breaking contract change carries a major bump, and in this dialect a new file.
---

**Where it runs:** the spec repo, in `task check:fast`, `task check` and `task ci`.

## What it checks

Each changed OpenAPI, AsyncAPI and ODCS contract is compared with the
base branch and the change is classified. A breaking change (something
removed, a type narrowed, a field made required) needs a major bump on
the artifact and on the service. A changed or removed scenario is
existing behaviour changed, and takes at least a minor.

A message a service only receives is read the other way round, because
it is the service's input. There the service may ask for less: it may
stop refusing unknown fields (drop `additionalProperties: false`) or
stop requiring a field, and that is compatible. It may not ask for more:
starting to refuse unknown fields or to require a field breaks whoever
sends the message today, though nothing was removed. A message counts as
received when a `receive` operation carries it and no `send` does, before
and after the change. Everything else about it (a removed property, a
changed type) is held as for any message.

In [the dialect](/conventions/) a contract file holds one major, so a
breaking change is not an edit at all: it is a new `contracts/<kind>.v<N+1>.yaml`
beside the published one, which stays as it was for the consumers still
on it.

## What red looks like

A field was removed from an event and the versions moved by a minor:

```text
  specs/greeter/contracts/asyncapi.v1.yaml:4: breaking change requires a major bump (version 1.0.0 -> 1.1.0) - and a file holds one major, so make the change in specs/greeter/contracts/asyncapi.v2.yaml and leave this one as published  [breaking-needs-major]
      remove /components/messages/greeter_greeted_v1/payload/properties/data/properties/name
      remove /components/messages/greeter_greeted_v1/payload/properties/data/required/2
      edit /components/messages/greeter_greeted_v1/payload/properties/data/required/1
  specs/greeter/service.yaml:5: specs/greeter: breaking change requires a service major bump (version 1.0.0 -> 1.1.0)  [breaking-needs-service-major]

What this gate checks and how to fix it: https://sysspec.dev/gates/check-compat/

sysspec check compat: REFUSED - 2 findings
```

(The real output lists each place the change shows; it is shortened here.)

A received message started to refuse fields it used to accept:

```text
      tighten /components/messages/payment_settled_v2/payload/additionalProperties: now refuses fields it accepted
```

## How to fix it

Decide which it is:

- **The break is intended.** Restore the published file, copy it to the
  next major (`asyncapi.v2.yaml`, names ending `_v2`, a `.v2` channel
  address), make the change there, declare the new artifact in
  `service.yaml` and run `task bump`. Ask who is affected first: the MCP
  tool `impact` lists every consumer of the element.
- **The break is not intended.** Make the change additive (a new optional
  field beside the old one) or revert it.

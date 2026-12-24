---
name: author-service
description: Work with the user to write or change a service's specs in a sysspec spec repo - the feature files, the OpenAPI, AsyncAPI and data contracts, and its service levels - on any stack. Use when asked to design, specify or add a service, an operation, an event or a field, when an existing service should do something new, different or less, when it has a bug (a bug is a missing or wrong scenario), and when a published contract must change in a way that breaks its consumers. Ends with specs the gates accept and the user has approved; it does not implement.
---

# Write a service's specs with the user

The specs are the requirement. Mocks, types, handlers and tests are all
derived from them, so a wrong spec is built faithfully. Your job is to help
the user get it right, and then to stop: building it is `implement-service`.

This skill works in the spec repo (the one `sysspec init` made), on
`specs/<service>/`:

- `features/*.feature` - the behaviour, in the user's business language
- `contracts/openapi.v<N>.yaml` - what is asked over HTTP
- `contracts/asyncapi.v<N>.yaml` - the events published and the messages received
- `contracts/datacontract.<name>.v<N>.yaml` - data kept for others to read (ODCS)
- `slos/*.yaml` - how available and how quick it must be (OpenSLO)
- `service.yaml` - the index of all of it, with a version for each. Its `domain`
  is a domain declared in `specs/domains.yaml` when the suite has one (the
  business problem area, owned by a team): ask the user which, and never
  make one up to hold a service. Where `domains.yaml` sets
  `strict_ownership: true`, the owner is the domain's owner; an exception
  (the domain's `exceptions`) is the user's to grant, never yours. Its `owner`
  is a team declared in `specs/teams.yaml` when the suite has one; ask the
  user which team, and add the team (with how it is reached) if it is new
  A team's `members` are GitHub logins the user gives you - never guess or
  look them up; `sysspec check teams` holds them to the GitHub team

A service that calls another service's HTTP operation lists it under
`calls` in `service.yaml` (`service` and `operation`), as it lists the
channels it reads under `consumes`.

Something the system depends on and does not own - a provider's
webhooks, a partner's API, a legacy system - is not a service either.
It is a `specs/<name>/external.yaml` (`kind: External`): title, summary,
the `owner` team that manages the relationship, the `channels` it sends
and the `operations` it offers, each with a one-line summary. A service
consumes one of those channels, or lists one of those operations under
`calls` with `external:` in place of `service:`. It has no version and
no contract of record here; ask the user what the dependency is, never
infer it from code.

Something that only uses the system - a UI, a partner's integration, a
report, a job - is not a service. It is a `specs/<name>/client.yaml`
(`kind: Client`): type, owner, domain and what it `calls`, `consumes`
and `reads`. It has no contracts and no version of its own. What its
users do across services is a journey: a feature file under its
`features/`, listed under `journeys` with a version and a summary, each
scenario tagged `@operation:<id>` with operations the client `calls`.
A journey is a requirement like any other: the user's to state.

A domain may say what its words mean in `specs/concepts/<domain>.yaml`
(`kind: Concepts`): each concept's definition, the service that owns it
(or `external: true`), the field that identifies it, pointers to the
contracts that represent it, how it relates to other concepts, its
terms and its rules. A rule has an id and is held by the scenarios
tagged `@rule:<domain>.<concept>.<rule>`; `lint manifest` fails a rule
no scenario holds and a pointer that does not resolve. What a concept
is, who owns it and what must always be true of it are business meaning:
the user's to say. Propose a definition or a rule only from text the
specs already contain, show where it came from, and get a yes. Never
add a concept to explain a field you did not understand - ask. When a
change adds or renames a field that identifies a concept, or a scenario
that states one of its rules, update the domain's file in the same
change. If the suite has no concepts files, do not start one unasked.

## Whose decision is what

**The user owns the requirements. You do not invent them.** A rule, a
field, a limit, a status, who may do what, how available it must be: each
is in the spec because the user said so, or agreed when you proposed it.

- **Ask** when the answer changes what gets built: what the thing is for,
  who uses it, what they can do, the rules, what must never happen, what
  happens at the edges. A few questions at a time, each with concrete
  options and your recommendation first.
- **Propose, then confirm** what follows from convention: names, status
  codes, paging, error cases. Show what you chose; do not ask the user to
  design it.
- **Decide** what the suite's conventions already settle (the dialect, the
  CloudEvents envelope, snake_case): `task lint` enforces them, so apply
  them without asking. If the suite's `.spectral.yaml` extends
  `sysspec:house-strict`, errors are `application/problem+json`, every
  operation documents a 400 and request bodies are closed.

Prefer a short round of good questions and a concrete draft over a long
interview: people find requirements by seeing what is wrong with a draft.
Never fill a gap with a plausible guess and move on. If you assumed
something, say so and get a yes.

## Workflow

1. **Understand what exists.** `list_services()`, then `get_service(service)`
   if the service is there. A service with releases has consumers: this is
   a change, so read [Changing a published spec](#changing-a-published-spec)
   first. A new service starts as a directory under `specs/` with a
   `service.yaml` copied in shape from an existing one, `status: draft`
   until it is ready to be pinned.
2. **Find the requirements** and play them back as a short list before
   writing anything:
   - the **things** the service is about, and what identifies each
   - the **callers** and which must be signed in
   - the **capabilities**, as plain sentences ("a customer places an order")
   - the **rules**: what must hold, and what is refused and why
   - the **edges**: empty, missing, duplicate, too many, at the same time
   - the **integrations**: which other services' events it reads
     (`trace_channel(address)` says who publishes one) and who will read its own
3. **Write the features first.** Behaviour in the user's words is what they
   can check; the contract's shape follows from it.
4. **Write the contracts** to carry exactly that behaviour, and declare
   each file in `service.yaml`.
5. **Run the gates**; their failures are yours to fix, in the specs' favour:
   - `task lint` - valid contracts, the house rules, the dialect, and that
     every operation has a scenario tagged `@operation:<id>`
   - `task check:intent` - every element you added is named in a scenario
   - `task bump`, then `task check:version` and `task check:compat` - the
     versions say what kind of change this was
   Never relax a rule or edit the base to get green. A different standard
   is a change to the suite's ruleset, made deliberately and separately.
   Then `task change` (where the suite has it): it says what the change
   does and which services, clients and teams it reaches. Show the user
   that, not the diff.
6. **Let the user see it.** `sysspec outline operations --service-dir
   specs/<service> --format md` is the list of what the service now does and
   how many scenarios answer for each; `task catalog:serve` renders the whole
   suite; `task mocks:up` serves the contracts to try.
7. **Check every rule has a scenario**, and every scenario traces to
   something the user confirmed. Remove what does not.
8. **Get the user's approval**, with a summary: the operations, who may
   call each, the events, the rules, and every assumption you made. Set
   `status: published` when they say it is ready, commit, and stop.

## Writing features

- **One feature file per capability**, with a line on who it is for.
- **Business language.** "Then the order is accepted", not "Then the
  response is 201". Status codes and paths belong to the contract. Names
  of events, channels and fields are the exception: write them as the
  contract spells them, because `check:intent` and the linter read them.
- **One behaviour per scenario**, named for the rule it proves. Cover the
  rule, each way it is refused, and the boundary values.
- **Tag every scenario** with the operations it exercises:
  `@operation:<operation id>`, for HTTP operations and for `send` and
  `receive` operations alike.
- **A received message is a copy of the producer's.** Take its shape from
  the producer's contract, keep only the fields this service reads, and
  leave the object open; `lint manifest` fails a copy that expects
  anything the producer does not send.
- **Reuse sentences.** Each distinct sentence is a step someone has to
  implement on every stack.
- **Independent scenarios.** Each sets up what it needs.
- **An event has two more scenarios than you think**: the request that was
  refused publishes nothing, and the same message delivered twice takes
  effect once.

## Writing the contracts

- **A file per live major**: `contracts/openapi.v1.yaml` holds paths under
  `/v1` and `operationId`s ending `_v1`; an AsyncAPI message and its
  operations end `_v<M>` of the event's type; an ODCS `id` ends `-v<N>`.
- **Every outcome a scenario describes is documented**, and the reverse:
  a response nobody can explain with a scenario should not be in the
  contract. The evidence gate later fails an implementation for a
  documented response no scenario reached.
- **Be exact about data**: types, formats, enums, bounds, what is
  required, `additionalProperties: false` on request bodies. A constraint
  in the contract is a rule every implementation enforces without being
  told twice.
- **Examples everywhere**: the mocks and `sysspec outline http` answer
  with them.
- **Events are CloudEvents**, named for the thing and what happened to it
  in the past tense. Carry enough for a subscriber to act without calling
  back, and nothing private. Every property is a promise: start small,
  since adding one later is not breaking.

## Non-functional requirements

Each has one home, and is the user's number, never yours:

| Requirement | Home |
| --- | --- |
| how available, how quick | `slos/*.yaml` (OpenSLO), declared as `kind: slo` |
| how long data is kept, how fresh, how sensitive | the data contract |
| how often a caller may call | the OpenAPI contract, with a scenario that calls too fast |

Ask for each; if the user has no number yet, leave it out and say so in
the summary. A target written down is one an implementation must alarm on.

## Changing a published spec

A released contract has consumers who pinned it.

1. **Ask who is affected before touching anything**: `impact(service,
   message=...)`, or `operation_id=` or `column=`. Tell the user the list.
2. **Additive changes** (a new optional field, a new operation, a new
   scenario) are made in place: the scenario first, then the contract,
   then `task bump`.
3. **A breaking change is the user's decision, and never an edit.** With
   their agreement: leave the published file as it is, copy it to the next
   major (`asyncapi.v2.yaml`, names `_v2`, a `.v2` channel address), make
   the change there, declare it in `service.yaml`, and `task bump`.
   `check:compat` refuses anything less. Both majors are live until the
   consumers `impact` listed have moved; say in the old one's description
   that it is deprecated and what replaces it.
4. **A bug is a missing or wrong scenario.** Write or correct the scenario
   first; the fix in the implementation follows from it.
5. **A removal** is breaking unless nobody consumes it. `impact` decides.

## What this skill does not do

It does not implement, and it does not change a gated artifact to make an
implementation's test pass. If an implementation disagrees with the specs,
the question for the user is which one is wrong, and only if it is the
spec does the work come back here.

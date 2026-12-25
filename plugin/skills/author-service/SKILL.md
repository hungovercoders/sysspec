---
name: author-service
description: Write or change what a service, a client or a domain promises, with its owner, in a sysspec spec repo, on any stack - the feature files, the OpenAPI, AsyncAPI and data contracts, the service levels, a client and its journeys, an external system, a domain's business concepts and rules. Use when asked to design or specify a service's behaviour, to add or change an operation, an endpoint, an event, a message or a field, to declare a client such as a UI, a partner integration, a report or a job, to write a journey, or to define a concept or a rule; when a service has a bug (a bug is a missing or wrong scenario); when a published contract must change in a way that breaks its consumers; and to review someone else's spec change. Ends with specs the gates accept and the owner has approved, and stops there.
---

# Write specs with their owner

The specs are the requirement. Mocks, types, handlers and tests are all
derived from them, so a wrong spec is built faithfully. Your job is to help
the user get it right, and then to stop.

This skill works in the spec repo (the one `sysspec init` made), on
`specs/<service>/`:

- `features/*.feature` - the behaviour, in the user's business language
- `contracts/openapi.v<N>.yaml` - what is asked over HTTP
- `contracts/asyncapi.v<N>.yaml` - the events published and the messages received
- `contracts/datacontract.<name>.v<N>.yaml` - data kept for others to read (ODCS)
- `slos/*.yaml` - how available and how quick it must be (OpenSLO)
- `service.yaml` - the index of all of it, with a version for each

and on the three things that are not services:

- **A client** - something that only uses the system: a UI, a partner's
  integration, a report, a job. It is a `specs/<name>/client.yaml`
  (`kind: Client`): type, owner, domain and what it `calls`, `consumes`
  and `reads`. It has no contracts. It may carry a `version`, which is
  its release (`<name>/v<version>`): a changed journey moves it, and so
  does a change to what it uses, and `sysspec bump` writes it. What its
  users do across services is a journey: a feature file under its
  `features/`, listed under `journeys` with a version and a summary, each
  scenario tagged `@operation:<id>` with operations the client `calls`.
  A journey is a requirement like any other: the user's to state.
- **An external system** - something the system depends on and does not
  own: a provider's webhooks, a partner's API, a legacy system. It is a
  `specs/<name>/external.yaml` (`kind: External`): title, summary, the
  `owner` team that manages the relationship, the `channels` it sends and
  the `operations` it offers, each with a one-line summary. A service
  consumes one of those channels, or lists one of those operations under
  `calls` with `external:` in place of `service:`. It has no version and
  no contract of record here; ask the user what the dependency is, never
  infer it from code.
- **A domain's concepts** - what its words mean, in
  `specs/concepts/<domain>.yaml` (`kind: Concepts`): each concept's
  definition, the service that owns it (or `external: true`), the field
  that identifies it, pointers to the contracts that represent it, how it
  relates to other concepts, its terms and its rules. A rule has an id
  and is held by the scenarios tagged `@rule:<domain>.<concept>.<rule>`;
  `lint manifest` fails a rule no scenario holds and a pointer that does
  not resolve.

A service that calls another service's HTTP operation lists it under
`calls` in `service.yaml` (`service` and `operation`), as it lists the
channels it reads under `consumes`.

## When to use it

- A service should do something new, different or less: an operation, an
  event, a field, a rule, a service level.
- A service has a bug. A bug is a missing or wrong scenario.
- A published contract must change in a way that breaks its consumers.
- A client, a journey, an external system or a concept is to be declared
  or changed.
- Someone else's spec change is to be reviewed.

It writes what a service promises, not where the service sits: a new
service's directory, manifest, owner and domain come from `shape-suite`,
which hands over here.

## Ground rules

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
  CloudEvents envelope, snake_case): they are in `conventions.md` beside
  the `sysspec` skill, `task lint` enforces them, so apply them without
  asking. If the suite's `.spectral.yaml` extends `sysspec:house-strict`,
  errors are `application/problem+json`, every operation documents a 400
  and request bodies are closed.
- **Business meaning is the user's to say.** What a concept is, who owns
  it and what must always be true of it: propose a definition or a rule
  only from text the specs already contain, show where it came from, and
  get a yes. Never add a concept to explain a field you did not
  understand - ask. If the suite has no concepts files, do not start one
  unasked.
- **Never relax a rule or edit the base to get green.** A different
  standard is a change to the suite's ruleset, made deliberately and
  separately.

Prefer a short round of good questions and a concrete draft over a long
interview: people find requirements by seeing what is wrong with a draft.
Never fill a gap with a plausible guess and move on. If you assumed
something, say so and get a yes.

## Steps

### 1. Understand what exists

Read the suite as the `sysspec` skill says: `list_services()`, then
`get_service(service)`. A service with releases has consumers: this is a
change, so read [Changing a published spec](#changing-a-published-spec)
first. A service that is not there yet is added by `shape-suite`, as a
`draft`, before anything is written here.

### 2. Find the requirements

Play them back as a short list before writing anything:

- the **things** the service is about, and what identifies each
- the **callers** and which must be signed in
- the **capabilities**, as plain sentences ("a customer places an order")
- the **rules**: what must hold, and what is refused and why
- the **edges**: empty, missing, duplicate, too many, at the same time
- the **integrations**: which other services' events it reads
  (`trace_channel(address)` says who publishes one) and who will read
  its own

### 3. Write the features first

Behaviour in the user's words is what they can check; the contract's
shape follows from it.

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

### 4. Write the contracts

They carry exactly that behaviour, in the dialect `conventions.md` beside
the `sysspec` skill sets out (a file per live major, names that carry the
major, CloudEvents, minor-unit money). Declare each file in
`service.yaml`. What the conventions cannot decide for you:

- **Every outcome a scenario describes is documented**, and the reverse:
  a response nobody can explain with a scenario should not be in the
  contract. The evidence gate later fails an implementation for a
  documented response no scenario reached.
- **Be exact about data**: types, formats, enums, bounds, what is
  required, `additionalProperties: false` on request bodies. A constraint
  in the contract is a rule every implementation enforces without being
  told twice.
- **Examples everywhere**: the mocks and `sysspec outline http` answer
  with them. The ones a consumer builds against are files of their own,
  outside `specs/`: `mocks/<service>.rest.examples.yaml` and
  `mocks/<service>.events.examples.yaml`, each naming its contract's
  title and version. Every event a contract sends needs one, and every
  HTTP response a consumer will rely on should have one. They are not
  artifacts and take no version bump, but `task mocks:parity` holds each
  to its contract. An example is a claim about what the service returns:
  take it from the user, and never write one to turn a check green.
- **An event carries enough for a subscriber to act** without calling
  back, and nothing private. Every property is a promise: start small,
  since adding one later is not breaking.
- **A concept moves with its field.** When a change adds or renames a
  field that identifies a concept, or a scenario that states one of its
  rules, update the domain's concepts file in the same change.

### 5. Write the non-functional requirements

Each has one home, and is the user's number, never yours:

| Requirement | Home |
| --- | --- |
| how available, how quick | `slos/*.yaml` (OpenSLO), declared as `kind: slo` |
| how long data is kept, how fresh, how sensitive | the data contract |
| how often a caller may call | the OpenAPI contract, with a scenario that calls too fast |

Ask for each; if the user has no number yet, leave it out and say so in
the summary. A target written down is one an implementation must alarm on.

### 6. Run the gates

Their failures are yours to fix, in the specs' favour:

- `task lint` - valid contracts, the house rules, the dialect, and that
  every operation has a scenario tagged `@operation:<id>`
- `task check:intent` - every element you added is named in a scenario
- `task bump`, then `task check:version` and `task check:compat` - the
  versions say what kind of change this was

Then `task change` (where the suite has it): it says what the change
does and which services, clients and teams it reaches. Show the user
that, not the diff.

### 7. Let the user see it

`sysspec outline operations --service-dir specs/<service> --format md` is
the list of what the service now does and how many scenarios answer for
each; `task catalog:serve` renders the whole suite; `task mocks:up`
serves the contracts to try.

### 8. Get the user's approval

Check every rule has a scenario, and every scenario traces to something
the user confirmed. Remove what does not. Then a summary: the
operations, who may call each, the events, the rules, and every
assumption you made. Set `status: published` when they say it is ready,
commit, and stop.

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
   Retiring a whole service is `shape-suite`'s.

## Reviewing someone else's change

A spec change is reviewed as a change to what the system promises, not as
a diff of YAML. You are reading for the owner: report, do not rewrite.

1. **Read what it does.** On the change's branch, `task change`
   (`sysspec change --base <ref>`): what it changes in a reader's terms,
   whether the diff gates allow it, and who it reaches. A pull request
   carries the same report as a comment, and a catalog built from the
   branch has a **This change** page.
2. **Read the scenarios before the contracts.** Does each changed
   scenario state a rule someone could disagree with, or does it only
   name the new element so that `check:intent` passes? Is each way the
   rule is refused there?
3. **Hold the contract to the scenarios.** Every documented response and
   every field is explained by a scenario, and the reverse.
4. **Check who it reaches.** For each service, client and team the
   report lists, has anyone told them? `impact` gives the detail. A
   breaking change is a new major beside the old, and was the owner's
   decision: ask where that was agreed.
5. **Ask whose requirement each new rule is.** A limit, a status, a
   number with no one behind it is the finding most worth raising.
6. **Report** what you found as questions to its author, each naming the
   file and the scenario. A gate that is red is reported as it is. Do not
   push fixes to a gated artifact on someone else's branch, and do not
   approve on the user's behalf.

## Done when

- [ ] every rule has a scenario, and every scenario traces to something
      the user confirmed
- [ ] every operation, event and field added is named in a scenario
      (`task check:intent`)
- [ ] `task lint`, `task check:version` and `task check:compat` are
      green, with the versions written by `task bump`
- [ ] the user has seen who the change reaches (`task change`) and has
      approved the summary, assumptions included
- [ ] a breaking change is a new major beside the old, agreed by the user

## Hand over

| When | The skill |
| --- | --- |
| the service does not exist yet, or its owner, domain or place in the suite changes | `shape-suite` |
| the approved specs are to be built | `implement-service` |
| a declared client is to be built | `consume-service` |
| an implementation disagrees with the specs | ask the user which is wrong; only if it is the spec does the work come back here |
| a question is only to be answered | `sysspec` |

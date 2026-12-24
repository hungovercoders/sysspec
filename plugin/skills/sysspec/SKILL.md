---
name: sysspec
description: Read a sysspec suite and answer questions about it, changing nothing. Use to find out what a service does, what an event, a payload or a column contains, who produces or consumes a channel, who calls an operation, which team owns a service, what a business word means, who a change would reach, or whether a payload is valid against the contract. Also use when the user mentions AsyncAPI, OpenAPI, ODCS, acceptance criteria or one of the suite's services and nothing is to be written or built yet. The other skills read this one for the tools and the conventions.
---

# Read a suite

The specs say what the system must do. This skill is how to read them:
which answers bind, which tool to ask, and in what order. It changes
nothing, and the other four skills begin here.

The specs are reached through the `sysspec` MCP tools: the server this
repository's `.mcp.json` names, which serves this repository's specs. The
plugin brings no server of its own, so a `sysspec` server from anywhere
else may be answering about another system; `get_system` names the suite.
In a spec repo with no such server, the CLI gives the same answers from
the same code: `task tool -- <name> --<argument> <value>` runs any tool
named here (`task tool -- get_service --service orders`), and `task tool`
lists them. Where there is neither, read the record and nothing
else: `specs/` in a spec repo, the pinned copy under `.contracts/` in an
implementation or a client. Do not search the filesystem for other
specs or feature files; the copies you would find are not the record.

Two files sit beside this one, and the other skills read them too:

- `conventions.md` - how a suite's specs are written: names, versions,
  events, money, data contracts. Read it before reading a contract
  closely, and before writing one.
- `pinning.md` - how a repository builds against a released contract:
  `contracts.lock`, the fetch, what the tools can see from a pin, and
  staying in step with new releases.

## When to use it

- To answer a question about the system from its specs: what exists, what
  a message carries, who is on a channel, who owns what, what a word
  means, who a change reaches.
- As the first step of every other skill, before anything is written.

It is not the skill for changing anything. The last section says which is.

## Ground rules

- **Gated artifacts are the contract of record**: the AsyncAPI, OpenAPI
  and ODCS data contracts, the Gherkin features and the service levels
  (OpenSLO). If an implementation disagrees with one, the implementation
  is wrong. Never adjust one to make a failing test or handler pass. If
  one genuinely looks wrong, say so and stop: changing it is a
  deliberate, versioned act in the spec repo, gated in CI.
- **Ungated artifacts bind nothing**: the `doc` files that carry domain
  notes, context and rationale. Read them for the *why*; you may propose
  edits freely.
- Every `get_artifact` response says which class it is. Believe it.
- **Feature files are acceptance criteria, not inspiration.** Each
  scenario maps to a test. If one cannot be satisfied, that is a finding
  to report, not a line to edit. Where a scenario and a schema seem to
  disagree, the schema wins on shape and the scenario wins on behaviour;
  raise the conflict either way.
- **Never infer what a word means from a name.** Two fields are the same
  thing when the specs say so (step 5), not when they are spelled alike.
- **Fetch narrowly.** Every accessor has a mode for exactly one message,
  scenario or section, and a response that had to cut content says so
  with a `truncated` flag.

## Steps

### 1. See what exists

`list_services()` tells you what exists, and each service's `status`: a
`draft` is not released and cannot be pinned; a `deprecated` one says in
`deprecation` what its consumers should do, so do not build on it without
telling the user. It returns at most 100 services a call and says when
there are more: in a large suite ask for what you need with `domain=` or
`team=`, or begin with `get_system()` and `list_domains()`.

### 2. Read one service

`get_service(service)` gives the artifact index, the produce/consume
edges and the service level objectives (`slos`: how available and how
quick it must be). It returns no file contents, so it is cheap.

- **Who owns it.** When the suite declares its teams it gives `team`: who
  owns the service and how they are reached. `list_teams()` and
  `get_team(team)` answer "who owns what" directly. When it declares its
  domains it gives `in_domain`; `list_domains()` and `get_domain(domain)`
  answer "what business areas are there, who owns each and what is
  inside".
- **Who uses it.** `called_by` and `clients` name what uses the service
  beyond its channels: `list_clients()` and `get_client(client)` (with
  `journey=<path>` for one of its journeys in full) describe the UIs,
  partner integrations, reports and jobs built on the system. A client
  marked `external` is one nobody here can change: a breaking change to
  what it uses needs a new major beside the old.

### 3. Fetch narrowly

- `get_message_schema(service)`, with no message argument, to list
  message and schema names; `get_message_schema(service, message)` for
  one payload (AsyncAPI messages and OpenAPI schemas both resolve here).
  A service with two live majors declares the same schema name in both
  files: the answer is from the newest and `also_in` names the others;
  pass `path=` (as the listing gives it) for the major you are working
  against. `validate_payload` takes the same `path=`.
- `get_acceptance_criteria(service, names_only=true)` for the scenario
  index; then `scenario="..."` or `path="..."` for just the ones you
  need. Omit all filters only when implementing the whole service.
- `get_operation(service, operation_id="place_order_v5")` for one REST
  operation with its request and responses resolved inline, or one
  event operation (`publish_order_placed_v2`) with its channel and
  message; with no `operation_id` it lists both kinds.
- `get_data_contract(service, table="...")` for one table of a data
  contract as columns, enums and relationships; with neither `table`
  nor `path` it lists the service's data contracts and their tables;
  with `path` alone it returns that contract's reader `context`
  (instructions, verified question/answer pairs, constraints), which
  you follow when answering questions about the data.
- `get_artifact(service, path, section="/components/schemas/Order")`
  for one section of a YAML spec (RFC 6901 pointer; `~1` escapes `/`
  in OpenAPI paths); omit `section` only for a whole spec or doc.

### 4. Ask who a change reaches

`impact(service, message=...)` (or `column="table.column"`, or
`operation_id="<id>"` for exactly the scenarios tagged for one
operation) before anyone changes a published shape: the consumers,
scenarios, data contracts and relationships it lists are what the change
will break. `talk_to` is the team behind each consumer: name them when
you report a change that reaches someone else.

- For a column, `read_by_clients` is every client that declares it reads
  the contract. For an operation, `called_by` and `called_by_clients`.
- Asked of a service that only receives a message, the answer names
  whose message it is (`copy_of`): ask there.
- A long answer is cut to `max_bytes` and says which lists it cut, in
  `truncated`.
- `trace_channel(address)` answers the narrower question for one
  address; an empty `produced_by` and `consumed_by` means nothing
  references it, not an error.

### 5. Search, and ask what a word means

`search_specs(query, kind=..., service=...)` when you do not know where
something lives. Hits are ranked and, in YAML, carry a `pointer` to pass
straight to `get_artifact(section=...)`. The response says `truncated`
when there were more hits than it returned; raise `limit` only then.

Where a domain declares its business concepts
(`specs/concepts/<domain>.yaml`), a query that names one returns it under
`concepts`, ahead of the hits: its definition, the service that owns it,
the field that identifies it, its terms and its rules. Ask this before
assuming what a business word means. The read tools mark the fields that
mean a concept (`concepts`, or `concept` on a data contract column), and
`impact(concept="<domain>/<name>")` lists every place one is carried.
Before a rule changes, `impact(rule="<domain>.<concept>.<rule>")` gives
the scenarios that hold it and who their operations reach. A suite with
no concepts files answers none of this: say so, and do not make up a
definition.

### 6. Check a payload

`validate_payload(service, message, payload)` checks an example, a
fixture or a captured event against the contract of record.

## Done when

- [ ] every statement about the system came from a tool's answer or a
      file of the record, and says which
- [ ] an answer that was cut (`truncated`) was said to be cut, or asked
      again more narrowly
- [ ] a gated artifact that looked wrong was reported, and not changed
- [ ] a change that reaches someone else names their team (`talk_to`)

## Hand over

| When the user wants | The skill |
| --- | --- |
| a service, an operation, an event, a field, a client, a journey or a concept written or changed; a spec change reviewed | `author-service` |
| a suite started, a team or a domain declared, a service added, deprecated, retired, split or moved | `shape-suite` |
| a service built for real from its released contract | `implement-service` |
| a UI, a client or anything else built on a service | `consume-service` |

---
name: shape-suite
description: Set up a sysspec suite and change its shape, with the people responsible for it - the services it has, the domain each belongs to and the team behind each. Use when asked to start or set up a suite or a spec repo (sysspec init), to replace the starter service, to declare, rename or remove a team or a domain, to change the team that owns a service or a domain, to add a new service to the suite, to deprecate, sunset or retire a service, to split one service in two, merge two or rename one, or to move a service to another domain or team. It gives a service its place in the suite; what the service promises is written with author-service.
---

# Set up a suite and change its shape

A suite's shape is which services exist, which business domain each sits
in, and which team owns what. It lives in four places:

- `specs/system.yaml` - the system: its `title`, its `org` (the
  reverse-DNS namespace of every event type), a `summary`, the `owner`
  team of the suite itself, and `mcp:` once the specs are served
- `specs/teams.yaml` - the teams and how each is reached
- `specs/domains.yaml` - the domains and the team that owns each
- each `specs/<service>/service.yaml` - the service's `name`, `status`,
  `domain` and `owner`

None of these is a gated artifact: `lint manifest` holds them and no
version moves when they change. They still decide who is asked to review
a change (`CODEOWNERS`), who is named when a change reaches someone, and
what a newcomer finds in the catalog.

## When to use it

- A spec repo is to be started, or the scaffold's starter replaced.
- A team or a domain is to be declared, renamed or removed, or ownership
  reorganised.
- A service is to be added, deprecated, retired, split, merged, renamed,
  or moved to another domain or team.

What a service promises - its features and contracts - is not written
here. This skill makes the place; `author-service` fills it.

## Ground rules

- **Who owns what is the user's to say.** Never make up a team, a
  domain, a contact or a summary. A team's `members` are GitHub logins
  the user gives you: never guess them or look them up.
- **A domain is a business problem area, not a piece of software.** Ask
  the user which domain a service belongs to; never make one up to hold
  a service.
- **`org` is decided once.** It is in every event type the system will
  ever publish (`<org>.<service>.<event>.v<major>`), so changing it later
  is a breaking change to every event. Ask; do not default it.
- **A service's name does not change.** It is in its release tags, its
  channel addresses, its event types and their `source`. A rename is a
  new service and the retirement of the old one.
- **Nothing published disappears in one step.** Deprecate, wait for the
  consumers to move, then retire.
- **The gates see the suite, not the repositories built from it.**
  `lint manifest` fails a removal that a service, a client or a concept
  in the suite still depends on. It cannot see an implementation or a
  consumer that pinned a release, so a removal the gates accept may still
  be one somebody is building against: ask the user who that is.
- **An exception is the user's to grant**: a service owned by a team
  that does not own its domain (`exceptions`, under `strict_ownership`).
- **Never weaken a gate** (the Taskfile, the lint rules, the workflows)
  to make a new shape pass.

## Steps

### 1. Read what is there

As the `sysspec` skill says: `get_system()`, `list_teams()`,
`list_domains()`, `list_services()`. In a repository with no suite yet,
there is nothing to read: go to [Starting a suite](#starting-a-suite).

### 2. Agree the change

Say back what will exist afterwards, in a few lines: the teams, the
domains, the services and who owns each. For anything that leaves, say
who uses it today: `impact` and `trace_channel` for services and clients
in the suite, and the user for who has pinned it elsewhere. Get a yes
before writing.

### 3. Make it, by its route

One of the sections below. A team and a domain are named in
`lower-kebab-case`. A service's name is its directory's, lowercase, and
begins every channel address it publishes on (`conventions.md` beside
the `sysspec` skill).

### 4. Run the gates

- `task lint:manifest` - every `owner` is a declared team, every `domain`
  a declared domain, every channel consumed is produced, every operation
  called exists
- `task codeowners` - writes the block of `CODEOWNERS` the manifests
  imply; `task check:codeowners` fails when it is out of date
- `task check` - the lot, before pushing

### 5. Say who it reaches

`task change` reports what the change does and which services, clients
and teams it reaches. A change of shape that touches no gated artifact
reaches nobody by that measure; the people it moves between teams are
still told, by the user or with their say-so.

## Starting a suite

1. **Ask**: the system's name, its `org`, the first domain, and the
   first team with how it is reached.
2. **Scaffold**, under the first service's own name:
   `npx -y sysspec@<version> init <dir> --org <reverse-dns> --system "<title>" --domain "<name>" --service <name> --thing <what it is about>`.
   It writes the gates, the workflows, the catalog, `.mcp.json`, a team
   called `team-<name>` and the service with starter contracts, and
   prints what to do next: `git init`, `mise install && task setup` (the
   pinned tools and the git hooks), a first commit, and `task ci`, which
   is green from the start. Without `--service` the starter is a service
   called `greeter`.
3. **Fill in `specs/system.yaml`** with the user's words: `title`, `org`
   and a `summary` of what the system is for. In `specs/teams.yaml` the
   team's contact is a placeholder: ask for the real one. In
   `specs/domains.yaml` the summary is one too.
4. **Replace the starter contracts.** They record a name and look the
   record up, so that the gates and the mocks have something to run:
   `author-service` writes what the service really does in their place.
   A suite scaffolded without `--service` has `greeter` to remove
   instead, once its first real service is in: `specs/greeter/`,
   `mocks/greeter.*.yaml`, `team-greeter`, the starter domain, and the
   README's line about the starter. Nobody has pinned a starter.
5. **Tell the user what only they can switch on**: Renovate and GitHub
   Pages on the repository; "require review from Code Owners" on the
   main branch, which is what makes `CODEOWNERS` bind; and, once a team
   declares `members`, the secret `ORG_MEMBERS_READ_TOKEN` that the
   scheduled `check:teams` reads GitHub with.

## Teams and domains

One command adds each, with what the user said, and never a default for
it:

```sh
task add -- team team-orders --contact 'slack:#orders' --github acme/orders
task add -- domain commerce --owner team-commerce --summary "<the business problem>"
```

A team, in `specs/teams.yaml`:

```yaml
  - name: team-orders
    title: Orders
    summary: What the team is responsible for.
    contacts:
      - kind: slack            # any kind the organisation uses
        address: '#orders'
    github: acme/orders        # the GitHub team, <org>/<team-slug>
    members: [a-github-login]  # optional; check:teams holds it to GitHub
```

A domain, in `specs/domains.yaml`:

```yaml
  - name: commerce
    title: Commerce
    summary: The business problem, in a sentence.
    owner: team-commerce
    exceptions: [notifications]   # services in it another team may own
```

- A team needs at least one contact. Without `github`, `task codeowners`
  leaves its paths out with a warning, and refuses under
  `strict_ownership`.
- `strict_ownership: true`, at the top of `domains.yaml`, makes
  `lint manifest` fail a service owned by a team other than its domain's
  owner. Turning it on is the user's decision: run the linter first and
  show them what it would refuse.
- **Renaming** a team or a domain changes every manifest that names it,
  in one change; `lint manifest` names each one missed. A domain's
  concepts file is named after it (`specs/concepts/<domain>.yaml`), and
  its rule ids begin with it (`@rule:<domain>.<concept>.<rule>` in
  feature files, which are gated): renaming a domain that has concepts
  is a change to those scenarios too, with `task bump`.
- **Removing** one comes after everything it owns or holds has moved.

## Adding a service

1. **Ask** what it is for in a sentence, which domain it belongs to and
   which team owns it. Declare the team or the domain first if it is new.
2. **Create its place**, as a draft:

   ```sh
   task add -- service orders --domain commerce --owner team-orders
   ```

   With `--http`, `--events` or `--data` (and `--thing order`, what the
   service is about) it also writes a starter contract of that kind, a
   feature file tagged for every operation and the mock examples, all of
   which the gates accept as written. Use them when the user wants
   something running to shape; leave them out when the specs are to be
   written from the requirements. Either way the manifest is:

   ```yaml
   apiVersion: sysspec/v1
   kind: Service
   name: orders            # the directory's name; it never changes
   title: Orders
   version: 1.0.0
   status: draft
   domain: commerce
   owner: team-orders
   summary: >
     What the service does, in the user's sentence.
   ```

   A draft has no release tags and cannot be pinned, and the version
   gates leave it alone, so it can be shaped freely. Every lint still
   applies.
3. **`task lint:manifest`, then `task codeowners`.**
4. **Hand over to `author-service`** for the features and the contracts.
   Leaving draft is its last step and the user's decision: removing
   `status: draft` makes that merge the first release.

### A service that already exists

A contract that has callers is not written again: it is brought in as it
stands.

1. **Ask** for the contract's file (OpenAPI 3 or AsyncAPI 3), the
   service's name, its team and its domain. Do not rename a path, an
   operation id or a property to fit the dialect: its callers depend on
   them.
2. **Bring it in**:

   ```sh
   task import -- openapi ../orders-api/openapi.yaml --service orders --owner team-orders --domain commerce
   ```

   It copies the file under the major it states, writes the manifest at
   the contract's own version (published, not a draft), writes a feature
   file with a commented-out stub for each operation, and records what
   the contract does not meet in `specs/baseline.yaml`. `task ci` is
   green afterwards, and every later change to the contract is gated.
3. **Show the user `task baseline`**: what can be paid (operations with
   no scenario or no `operationId`, events with no example, lint rules
   that are not about names) and what stays for the life of that major
   (its paths, ids and names, as published).
4. **Pay a debt only with the user's words.** A scenario says what an
   operation does: ask, propose, confirm (`author-service`), uncomment
   the stub, then `task baseline -- prune` and `task bump`. Never write
   scenarios to empty the list, never add an entry to
   `specs/baseline.yaml` by hand, and never use it for a contract that
   is already in the suite: `check:version` refuses it.
5. **The next major meets the dialect.** `openapi.v<N+1>.yaml` is under
   `/v<N+1>`, with `_v<N+1>` operation ids and a scenario for every
   operation; nothing of it can be recorded in the baseline.

To put a suite into a repository that already has files:
`npx -y sysspec@<version> init . --org <reverse-dns> --keep-existing`
leaves the files that are there and says what each of the scaffold's
would have been for.

Something that only uses the system (a UI, a report, a job) or that the
system depends on and does not own (a provider, a partner's API) is not a
service: it is a client or an external system, and `author-service`
declares it. `task add -- client <name> --type <ui|partner|report|job>
--summary "<what it is>" --calls <service>:<operation>` writes a client's
manifest once the user has said what it uses.

## Deprecating and retiring a service

1. **Find who uses it**: `get_service(service)` for `called_by` and
   `clients`, `impact` and `trace_channel` for each message and channel.
   Ask the user who builds against it outside the suite.
2. **Deprecate.** In `service.yaml`:

   ```yaml
   status: deprecated
   deprecation: Use fulfilment's shipments instead; orders stops answering on 2027-06-30.
   ```

   The note is what consumers should do, in the user's words, with a
   date if there is one. The catalog, `list_services` and `impact` show
   it at once. `sysspec pin` and `fetch` show it to a repository only
   from a release that carries it: move the service's `version` up a
   patch in the same change, so that the merge is tagged and the
   repositories that pin the service are offered the release with the
   notice in it.
3. **Wait.** The teams `talk_to` named are told. Each consumer in the
   suite removes the channel from its `consumes`, the operation from its
   `calls`; each client likewise.
4. **Retire one major** of a contract while the service lives: take the
   file out of `service.yaml` and delete it, with a major of the service.
   `check:version` refuses anything less.
5. **Retire the service** when the user says its consumers have moved:
   delete `specs/<name>/` and `mocks/<name>.*.yaml`, take it out of any
   domain's `exceptions`, and move or remove the concepts it owned.
   `task lint:manifest` fails while anything in the suite still names
   it. Its release tags stay, so a repository that still pins it can
   still fetch what it pinned; it gets no further releases. Then
   `task codeowners`.

## Splitting, merging and renaming

A service's name is in everything it has published, so each of these is
the same three moves, in this order, and never one edit:

1. **Add** the service that will hold the behaviour
   ([Adding a service](#adding-a-service)), and have `author-service`
   write its specs. An event that moves is a new channel, because the
   address begins with the service (`<service>.<event>.v<major>`), and a
   new event type; an operation that moves is a new `operationId` under
   the new service's paths.
2. **Deprecate** what it replaces. A whole service: as above. Part of
   one: `author-service` says in the old contract which operations and
   messages are deprecated and what replaces them, which is not breaking.
3. **Retire** the old once `impact` shows nothing in the suite on it and
   the user says the same of what is outside: a whole service as above;
   part of one as a new major of its contract without the part, beside
   the old (`author-service`, "Changing a published spec").

Both are live in between, and an implementation may have to publish to
both. Say so to the user before starting: the length of that overlap is
their decision.

## Moving a service to another domain or team

- **Another team**: change `owner` in its `service.yaml`. Under
  `strict_ownership` the owner must be its domain's, or the domain lists
  the service under `exceptions`.
- **Another domain**: change `domain`. A concept is owned by a service
  of its own domain, so one the service owns moves with it, to the new
  domain's concepts file; its id and its rule ids change
  (`<domain>/<name>`, `@rule:<domain>.<concept>.<rule>`), which is a
  change to the scenarios that carry the tags, with `task bump`.
- Then `task lint:manifest` and `task codeowners`. No version moves for
  the move itself, and nothing a consumer pins has changed.

## Done when

- [ ] the user has said who owns what; no team, domain, contact or
      member was made up
- [ ] `task lint:manifest` is green: every owner, domain, channel and
      call resolves
- [ ] `CODEOWNERS` is what the manifests say (`task check:codeowners`)
- [ ] a new service is a `draft` with an owner and a domain, and
      `author-service` has it
- [ ] anything deprecated says what its consumers should do, in a
      release they can pin
- [ ] nothing was removed that a service or a client in the suite still
      uses, and the user has said the same of what is outside it

## Hand over

| When | The skill |
| --- | --- |
| a service has its place and needs its features and contracts | `author-service` |
| part of a service is to be deprecated or retired, or a contract changed | `author-service` |
| a client, a journey, an external system or a concept is to be declared | `author-service` |
| the service is to be built | `implement-service` |
| only a question about the suite is to be answered | `sysspec` |

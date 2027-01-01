# Building against a pin

How a repository that builds from a suite - an implementation of a
service, or a consumer of one - holds itself to one released contract.
`implement-service` and `consume-service` both read this file; it is the
one copy. Examples use a service called `orders` and a spec repo called
`<owner>/<specs-repo>`.

## Three terms

- The **contract surface** is the OpenAPI, AsyncAPI, feature files, data
  contracts and service levels under `specs/<service>/` in the spec repo,
  at one released version.
- A **release tag** is cut for each changed service on every merge to the
  spec repo's main, named `<service>/v<x.y.z>` (`orders/v5.0.0`). These
  are the only versions anything is built against. A `draft` service has
  none and cannot be pinned.
- **The lock** is `contracts.lock`, which records the tag and its commit
  sha. It is the single source of truth for which surface this
  repository satisfies.

## Pin and fetch

The CLI is the `sysspec` npm package. Pin its version once, in the
Taskfile, and run every command through that pin:

```sh
npx -y sysspec@<version> pin orders --repo <owner>/<specs-repo>
npx -y sysspec@<version> fetch
```

`sysspec pin` finds the newest `orders/v<x.y.z>` tag (`orders@5.0.0` pins
a named one), writes `contracts.lock` with the tag and the commit it
names, gitignores `.contracts/`, and writes `.mcp.json` (below). It warns
when the service is deprecated: tell the user what the notice says before
building on it. `sysspec fetch` checks out `specs/orders` and `mocks/` at
that *commit* - a tag cut again cannot change what you build against -
and write-protects the specs. Never write the lock or the checkout by
hand, and never edit under `.contracts/`: every fetch wipes it.

### A client, or a consumer of several services

A lock holds one pin, or several. A consumer that is a declared client
with a release of its own (`version` in its `client.yaml`, tagged
`<client>/v<x.y.z>`) pins them all at once:

```sh
npx -y sysspec@<version> pin --client storefront --repo <owner>/<specs-repo>
npx -y sysspec@<version> fetch
```

That writes the client's own release and the newest release of each
service it calls, consumes from or reads, each a tag and its commit.
The fetch brings each service's contracts and mock examples from that
service's commit, and the client's journeys, from its own, to
`.contracts/specs/<client>/features/`.

- A pin then moves alone: `pin orders` (or `orders@5.5.0`) moves that
  one and leaves the rest; `pin storefront@1.1.0` moves the client's.
- `pin <service> --add` puts a pin beside the others. A consumer of two
  services that is not a declared client pins the first and adds the
  second.
- Pins at different commits can disagree: the client's release may call
  an operation the pinned release of a service does not have. `fetch`
  refuses that by name and says which pin to move. Move it; never edit
  the lock's sha.
- A client with no `version` has no release. Pin one service and name
  the client, `pin <service> --client <name>`: its journeys then come
  from that service's commit, and only that service is fetched. Say so
  to the user, and propose a version for the client in the spec repo
  where it uses more than one service.

### The whole system

A repository that builds or runs every service pins them all at once:

```sh
npx -y sysspec@<version> pin --all --repo <owner>/<specs-repo>
npx -y sysspec@<version> fetch
```

That writes the newest release of every released service, once they are
held to each other: what one calls, listens to or reads of a message,
another pinned release has. Releases that do not fit are refused by name
and no lock is written. Tell the user which they are: the fix is a
release or a change in the spec repo, not an edit to the lock. Drafts,
retired services and clients are not pinned.

- `pin <service>[@version]` moves one of them, and `fetch` checks the
  fit again. `pin --all` writes them all again, and adds a service
  released since.
- Build and verify one service at a time, each against its own
  directory: `verify --service-dir .contracts/specs/<service>
  --base-url <url> -- <suite command>`. Green for each says each keeps
  its contract.
- Then run them wired to each other and verify them together: `verify
  --base-url holds=<url>,visits=<url> --events-url holds=<ws-url> --
  <suite command>`, every service named. The suite reads
  `SYSSPEC_REST_URL_<SERVICE>` and crosses the services: cause an event
  in one, and ask the other what it did about it. That a consumer acted
  on an event, and a call one service makes to another, are not seen by
  `verify`, so the suite has to assert on them.

What lands under `.contracts/specs/orders/`:

- `contracts/openapi.v<N>.yaml` - the synchronous interface of one major:
  its paths (under `/v<N>`), status codes and schemas
- `contracts/asyncapi.v<N>.yaml` - the events produced and consumed,
  their channels, envelopes and payloads
- `contracts/datacontract*.v<N>.yaml` - the data products the service
  must expose
- `features/*.feature` - the acceptance criteria, each scenario tagged
  `@operation:<id>` with the operations it exercises
- `slos/*.yaml` - the service level objectives, where it declares any

A service may keep more than one major of a contract live at once; every
file that is there is in force. `.contracts/mocks/` holds the example
files the mocks answer from.

## What the tools see from a pin

`sysspec pin` writes `.mcp.json` so that the `sysspec` MCP server reads
the fetch under `.contracts/specs`: it answers for the pinned release of
that one service. `get_system` says so under `serving`, and every answer
leads with `pinned_view`. Read the surface as the `sysspec` skill says.

That view cannot see the rest of the system: a `trace_channel` or
`impact` that lists no consumers there means "not visible from a fetch",
never "safe to change". For who else uses something, and who to talk to,
ask the suite itself - its hosted endpoint where it has one - and check
its `get_system` `serving` for the commit it answers from, which may be
ahead of your pin.

If the MCP server is not available, nothing is lost: the fetched files
under `.contracts/` are the same pinned surface, so read those.
Everything you build and everything CI runs resolves against the fetched
files, never a remembered copy.

## Two tasks, the same in CI

A repository that builds against a pin has two tasks, each one `sysspec`
command, and its skill says what the second one runs:

- `contracts:fetch` - `sysspec fetch`
- `contracts:verify` - `sysspec verify ...`, the definition of done

CI is the same loop: mise-action, then `task contracts:fetch`, then
`task contracts:verify`. Everything resolves against `.contracts/`, so
CI verifies exactly the surface the lock names, leaving one definition
of "correct" and no room for drift.

## Staying in step

The spec repo never pushes work at the repositories that build from it;
they pull. When a merge publishes a new `<service>/v<version>` tag,
Renovate opens a pull request bumping `contracts.lock`, and CI runs the
two tasks against the new pin:

- **Green**, which is typical for additive minors, auto-merges the bump.
  The repository now records that it satisfies the new surface, with no
  human and no agent involved.
- **Red, or a major bump**, means the gates have proven code changes are
  needed, and only then does an agent wake to converge the repository on
  the same branch, with the failing checks as its scope.

Copy in `renovate.json` and `contract-converge.yml` from
`../implement-service/templates/`, substitute `__SERVICE__`,
`__SPECS_REPO__` and `__SYSSPEC__` (the pinned CLI command from the
Taskfile), and see their headers for the one-time repository settings.
For a lock of several pins, copy `renovate.pins.json` as `renovate.json`
instead: one rule follows every pin in the lock, each as its own update,
and only `__SPECS_REPO__` is substituted.
The converge workflow runs `sysspec pin --check` (the lock's sha is still
the commit its tag names) and then the same two tasks, so nothing new
exists only in CI.

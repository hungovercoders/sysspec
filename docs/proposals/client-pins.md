# Proposal: a client can pin its own journeys, and everything it uses

Status: for the owner's review. Nothing here is built. Covers #219 and
#220. Each decision that is the owner's is marked **Question**, with my
recommendation beside it.

## Recommendation

Do two things, in this order:

1. **Give a client a version and a release tag of its own**
   (`storefront/v1.3.0`), cut by the same `sysspec release` that tags a
   service, and moved by the same `sysspec bump` when one of its
   journeys or the list of what it uses changes.
2. **Let one `contracts.lock` hold several pins**: the client's own
   release and one release of each service it uses. `fetch` lays each
   out from its own commit, `verify --against-mocks` serves all of them
   and hands the suite an address per service, and `pin --client <name>`
   writes the whole lock from the client's manifest.

A lock with one pin stays exactly as it is, byte for byte, so an
implementation or a consumer of one service sees no change.

The two issues are one gap seen from two sides. Today the unit a
repository pins is "one release of one service", and a client is not a
service: it has no release (#219) and it uses several (#220). Fixing
only the second leaves the journeys with nowhere to come from; fixing
only the first leaves them tagged with operations whose contracts were
never fetched.

## What happens today

Read from the code (`cli/src/contracts.ts`, `cli/src/release.ts`) and
run in the course's suite:

- `contracts.lock` is one `version: <service>/v<x.y.z>` and one `sha`,
  with an optional `client:`.
- `fetch` checks out one commit: `specs/<service>/`, `mocks/`, and with
  `client:` also `specs/<client>/`, all from **the service's** pinned
  commit.
- A client has no version and is never tagged. Its journeys are
  versioned one by one in `client.yaml`.
- `verify --against-mocks` serves the pinned service's mocks and sets
  one `SYSSPEC_REST_URL` and one `SYSSPEC_EVENTS_URL`.

So:

- A client declared after its service's last release cannot be fetched
  at all (`greeter/v1.4.0 has no specs/kiosk/client.yaml`), and a
  changed journey reaches the client's repository only when that service
  next releases, which it has no reason to do.
- The demo's storefront calls `orders` and `fulfilment`. Pinned to
  `orders`, it has no fulfilment contract to generate types from, no
  fulfilment mocks, and a journey that crosses both cannot run.
- A consumer of several services can already keep a lock and a
  directory for each (`--lock`, `--dir`), which the docs mention. That
  fetches them. It does not verify across them, and it does nothing for
  the journeys.

## Part 1: a client has a release

### The change

`client.yaml` may carry a top-level `version`. When it does:

- `sysspec bump` moves it when a journey of the client changes, or when
  its `calls`, `consumes` or `reads` change. `check version` refuses the
  change without it, as it does for a service.
- `sysspec release` tags `<client>/v<version>` on the commit that
  carries a version no tag yet names. It is the same lightweight tag,
  made by the same workflow.
- The client's repository pins that tag. A journey added today is
  fetchable as soon as its change merges.

A `client.yaml` without a `version` is valid and behaves as today: it
is not released, and its journeys ride on a service's pin.

### Why a tag, and not the other two options on #219

- **Pin a bare commit of `main` for the journeys.** It works, and it
  breaks the one rule a lock has: everything in it is a release. There
  is no version for Renovate to compare, so every commit to the spec
  repo would look like an update, and "which commit" has no answer
  anyone can state.
- **Leave it, and have adding a client be a reason to release a
  service.** That needs a way to release a service that did not change,
  which is a version that means nothing. The service's consumers would
  each get a pin bump for a change that is not theirs.

A tag costs one sentence of the model. Today it says a client has "no
contracts, no version of its own". It would say: a client has no
contracts and nothing that others build against, and it has a version,
which is the version of what it says it does and what it uses.

### What a client's version means

Nobody consumes a client, so there is no compatibility to hold and no
gate asks for a major. `bump` writes a minor; a patch is by choice;
a major is the owner's to call and is never required. The version
exists so that a change is a release, and a release can be pinned.

**Question 1.** Does a client get a version and a release tag? This
reverses a line of the model you wrote. _Recommendation: yes._

**Question 2.** What moves it: a changed journey only, or also a change
to `calls`, `consumes` and `reads`? _Recommendation: both. What a client
uses decides what its repository must fetch, so the lock has to learn of
it._

**Question 3.** Do the demo's `storefront` and the course's `kiosk` get
a version in the same change, and starting at what? The specs do not
say. _Recommendation: yes, both at 1.0.0. For the demo it is a gated
change to `storefront`._

## Part 2: a lock with several pins

### The lock

One file. A lock with one pin is written as it is today. With more than
one, the pins are a list, and each keeps `version` and `sha` on adjacent
lines so the Renovate rule that moves a pin still matches a pair:

```yaml
# contract pins - each version is a release tag of the spec repo, sha its commit
repo: acme/specs
client: storefront
pins:
  - version: storefront/v1.3.0
    sha: 2f1c…
  - version: orders/v5.4.0
    sha: a2b0…
  - version: fulfilment/v1.3.0
    sha: a2b0…
```

`client:` says which pin is the client's own. A lock that has `client:`
and one service pin, as written today, keeps working: the journeys come
from that service's commit.

**Question 4.** One file with several pins, or a file per pinned
service? _Recommendation: one file. A reader, a reviewer and
`pin --check` then see in one place what the repository is built
against. A file per service already half-exists and is what makes the
gap easy to miss._

### pin

- `sysspec pin --client storefront --repo acme/specs`, with no service,
  reads the client's manifest at its newest release and writes every
  pin: the client's tag, and the newest release of each service it
  names under `calls`, `consumes` and `reads`.
- `sysspec pin orders@5.5.0` in a repository that has such a lock moves
  that one pin and leaves the rest.
- `sysspec pin --check` checks every pin: each `sha` is the commit its
  tag names.

**Question 5.** When `pin --client` writes the service pins, does it
take each service's newest release, or the version each service was at
on the commit of the client's release? _Recommendation: the newest.
`lint manifest` already refuses a merge that removes an operation a
client calls, so the newest of everything is consistent when taken
together, and the check below catches the case where pins later move
apart._

### fetch

`.contracts/specs/<name>/` and `.contracts/mocks/` keep their places, so
nothing that reads them moves. With several pins, each directory comes
from its own pin's commit: `specs/orders/` and `mocks/orders.*` from the
orders pin, `specs/storefront/` from the client's.

Two things follow from pins being at different commits:

- **`.contracts/` is no longer one checkout**, so "is the fetch the
  pin?" cannot be answered by asking git for `HEAD`. `fetch` writes a
  record of what it laid out (each directory and the commit it came
  from), and `verify` and the MCP server read that. With one pin,
  nothing changes: it stays a checkout.
- **The pins can disagree.** The client's release may call an operation
  that the pinned release of a service does not have, in either
  direction. `fetch` holds the client's `calls`, `consumes` and `reads`
  to the fetched contracts, with the check `lint manifest` already runs
  in the spec repo, and refuses by name:
  `storefront/v1.3.0 calls fulfilment get_shipment_v2, which
  fulfilment/v1.3.0 does not have - move the fulfilment pin`.

### verify

`sysspec verify --against-mocks -- <suite>` serves the mocks of every
pinned service from one address (the mock paths already carry each
contract's title and version, so they do not collide) and then runs the
null service, as now. The suite gets an address per service, by name:

```text
SYSSPEC_REST_URL_ORDERS       SYSSPEC_EVENTS_URL_ORDERS
SYSSPEC_REST_URL_FULFILMENT   SYSSPEC_EVENTS_URL_FULFILMENT
```

With one pin, `SYSSPEC_REST_URL` and `SYSSPEC_EVENTS_URL` are set as
today. With several they are not set, so a suite that reads them fails
at once and not against the wrong service.

**Question 6.** Are those the names? _Recommendation: yes: the service's
name in upper case, with `-` as `_`._

### Staying in step

- **Renovate:** one rule that matches every `version`/`sha` pair in the
  lock, the client's own included. Each release arrives as a pull
  request that moves one pin; a green minor merges by itself, as now.
- **The MCP tools in the repository:** `.mcp.json` still points at
  `.contracts/specs`, so the tools answer for the client and for each
  service at its pinned release. `get_system`'s `serving` lists every
  pin where today it names one.

## What does not change

- A lock with one pin, and the repository that holds it.
- `client.yaml` without a `version`.
- The spec repo's gates, apart from `check version`, `bump` and
  `release` learning that a client can have a version.
- The rule that everything a repository builds against is a release.

## Not in the first version

A **service** that `calls` or `consumes` another has the same shape of
gap: its implementation pins itself and cannot fetch what it depends on.
The lock above can carry it, but something must say which pin the
repository implements, and `verify` for an implementation would need
the upstream's mocks beside the running service. I would build the
client case first and return to this.

**Question 7.** Is that order right, or does the insurance API's case
need the service-to-service half sooner?

## How I would build it

Four pull requests, each green and useful by itself:

1. **A client's version and tag**, in the spec repo: the manifest
   schema, `bump`, `check version`, `release`, the catalog's client page
   and `get_client`. The demo's storefront and the course's kiosk, if
   Question 3 is a yes.
2. **The lock with several pins**: reading and writing it, `pin`,
   `pin --check`, `fetch` with its record and its cross-check.
3. **`verify --against-mocks` across several services.**
4. **Around it**: the MCP `serving` view, the Renovate template, the
   `contracts.lock` and model pages, the `consume-service` skill, and
   course lesson 11, which today states the limit and stops.

## Done when

As the two issues say:

- A client declared today can be pinned and fetched by its own
  repository without waiting for a service to change.
- A changed journey reaches that repository by moving a pin, and the
  lock still says exactly what was fetched.
- A client that uses two services pins both, fetches both read-only,
  and runs its journeys against both services' pinned mocks with one
  `verify`.
- A repository with one pin sees no change.

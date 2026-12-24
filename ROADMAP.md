# Roadmap

> **For** whoever decides what sysspec builds next. **When** choosing the
> next piece of work, or asking whether a proposed change belongs here.

This is a plan, not a record: each section's issues say what has been
built, and [What is left](#what-is-left) lists what has not. It came out of comparing sysspec with
[template-aws-api](https://github.com/hungovercoders/template-aws-api),
which solved several of the same problems for one stack, and from the
question of how a second template (Cloudflare) stays in step with the first.

## Where sysspec stands

Three ideas are sysspec's own, and the plan protects them:

- Gherkin is gated like a schema.
- `check:intent` makes every schema element appear in a scenario.
- The null service proves a bound suite can fail.

Four things hold adoption back, and the plan removes them:

- **The cost of the first green run.** Four spec formats, three version
  bumps for one change, a separate repository, and Docker with Microcks.
- **Processes written as prose.** `implement-service` tells an agent to
  hand-write a Taskfile; every implementation is built from nothing.
- **House opinions in the tool.** CloudEvents, `lower_snake_case`, `_pence`
  and reverse-DNS `<org>` naming are rules of this suite, enforced as if they were
  rules of every suite.
- **Two dialects.** sysspec and the templates describe the same things
  differently, so a template cannot build from a sysspec release.

## The direction

sysspec owns **what** a system must do, and the stack-neutral gates that
hold anything to it. A stack template owns **how** one service is built on
one platform. Practices are kept in step by being shared at a pinned
version, never by being copied: a copy drifts, a pin cannot drift silently.

## 0. Before anything else

| Change | Done when |
| --- | --- |
| A `LICENSE` file at the repository root (MIT), added with this roadmap. `cli/package.json` said MIT, but GitHub reported no licence, which stops a company adopting it | GitHub shows the licence |
| The licence in each npm package and the image, and third-party notices (#68, landed as #211) | Each package carries its licence and notices |
| **One dialect** (#86). sysspec adopts the templates': a contract file per live major, `lower_snake_case` operation ids ending `_v<N>`, paths under `/v<N>`, scenarios tagged `@operation:<id>`. Decided; a major for every service, the CLI, the MCP server and the plugin | The same `specs/` for one service passes sysspec's gates and template-aws-api's unchanged |

## 1. Commands, not prose (#89)

Anything a command can derive is produced by that command.

| Change | Done when |
| --- | --- |
| `sysspec pin`, `sysspec fetch`, `sysspec verify` replace the Taskfile, the `awk` and the sparse checkout that `implement-service` has the agent write | The skill contains no shell to copy, and no caveats about what an older pin calls a task |
| `sysspec bump` works out the artifact, `info.version` and service bumps from the diff and writes them. `check:compat` already knows the answer | One command takes a spec change from red to green on `check:version` and `check:compat` |
| `consume-service` uses the same `pin` and `fetch` | Both skills are an interview and a list of commands |

## 2. Evidence, not names (#90, #91)

`check:intent` proves a name appears in a feature file. It does not prove
any scenario exercised it.

| Change | Done when |
| --- | --- |
| A recording proxy, served by the CLI as the null service is, sits between a suite and the implementation. It validates every exchange against the contract and writes a **run record**: each operation and response returned, each event published, each message delivered | A suite in any language gets contract validation and a run record by pointing its base URL at the proxy |
| Coverage gates read the run record: every documented response was returned, every published event was seen, every received message was delivered | A scenario that names a response without reaching it fails `verify` |
| Scenarios carry `@operation:<id>` tags, held by a gate: every operation has a tagged scenario | `impact()` lists the scenarios of one operation exactly |
| `check:compat` lists every existing scenario that was changed or removed as "existing behaviour changed", and requires at least a minor | A rule that changes while the schema stays the same cannot merge unnoticed |

The run record also removes the need for an implementation to seed the
mock examples so that `contract:test` can replay them.

## 3. One shared layer for every template (#88, #87)

Most of a template's gates never touch its platform. Those move here, and
each template keeps a pin and thin task wrappers.

| Share from sysspec | Stays in each template |
| --- | --- |
| Spec validity, lint and compat for OpenAPI, AsyncAPI and ODCS | Infrastructure code and its checks |
| The evidence gates of section 2, and "every step is used" | The local platform emulator and `task dev` |
| Outlines for operations and steps, `.http` requests, the README's API section, SLO checks | The router, handler, store and outbox |
| House rules, as a ruleset a suite or template extends | Deploy, bootstrap, alarms and runbook |
| The spec-writing and NFR-writing skills | The implementation skill's platform detail |

What cannot be shared is held to a common contract:

| Change | Done when |
| --- | --- |
| A **template protocol**: the tasks every template must offer, the run record it must write, and how it takes a `contracts.lock` pin as its specs | A gate in each template fails when a required task is missing or renamed |
| One example spec is built on every template in CI | The same spec going green on one stack and red on another fails a check |
| A part a template leaves out on purpose is declared, as a component is | "Missing by decision" and "forgotten" are told apart by a gate |
| template-aws-api moves onto the pin first, then the Cloudflare template | Whatever breaks on the second is the drift between them, listed |

The cost: a change to the shared layer needs a sysspec release before a
template sees it. With two templates that is worth paying.

## 4. The model

| Change | Done when |
| --- | --- |
| #92: an `slo` artifact kind, in OpenSLO, gated like the others | The MCP tools answer "how available must orders be?" from a spec of record |
| #93: `status: draft \| published \| deprecated` on a service. A draft changes without version ceremony and cannot be pinned | A new service can be iterated on before its first release |
| #86: live majors side by side, so a producer can serve v2 and v3 at once and retire v2 deliberately | `check:compat` holds each live major to its own history |
| #94: conventions become a default ruleset a suite can replace, not rules of the tool | A suite that does not use CloudEvents or minor-unit money passes its gates |
| #76: a mock tier that needs no Docker. Microcks stays as the deep tier | `sysspec init` reaches a green `task ci` on a machine without Docker |

## 5. The two sites

What a visitor sees first is the catalog and the website, and both
undersell the tool. These run beside the work above, not after it.

| Change | Done when |
| --- | --- |
| #103: a quality gate for both sites - phones, dark mode, accessibility, no third-party requests | A pull request that breaks either site that way fails `task ci` |
| #96: one rendering of each contract; the embedded viewers go | A contract page is readable in both themes and calls no other host |
| #97: a system graph that can be read, at two services and at twenty | "What happens after an order is placed?" is answered from the graph |
| #98: navigate by contract element - cross-links, channel pages, a field index | A scenario reaches the operation and events it exercises in one click |
| #99: release pages, contract diffs and a what's-new feed | A consumer sees what a `contracts.lock` bump means on one page |
| #100: ask the specs in the page, with no model - a tool explorer, worked answers, a payload checker | Someone with only a browser gets a correct answer from the page |
| #101: a landing page that shows the product, generated from the demo suite | A visitor sees a catalog and a failing gate near the top, on a phone too |
| #102: docs that end in a result - a tutorial, paths by reader, generated reference | No reference page can disagree with the tool |

## Order

1. Section 0. The dialect comes first: everything shared depends on it.
2. The template protocol and the shared spec gates (section 3), with
   template-aws-api as the first to pin them. This turns two projects into
   one product. The Cloudflare template is read before the protocol is fixed.
3. Section 1, then section 2.
4. Section 4, as adopters ask for each part.
5. Section 5 alongside: the gate (#103) and the embedded viewers (#96)
   first, since they are faults a visitor meets today.

## What is left

Sections 0, 1, 2 and 5 are built, and the stack-neutral half of section 3:
the outlines (`sysspec outline`), the template protocol and its check
(`sysspec template check`), and the spec-writing skill (`author-service`).
Of section 4, the `slo` kind (#92), the lifecycle status (#93), live
majors side by side (#86) and replaceable conventions (#94) are built;
and so is the mock tier without Docker (#76, landed as #212 and #217;
the scaffold's `task ci` runs on it, and needs no Docker, since #250).
The licence notices of section 0 (#68) landed as #211.

The model has also grown beyond this plan, each part optional and held
by `lint:manifest` once declared: teams and their members, business
domains, clients and their journeys, and a domain's business concepts
and rules ([docs/proposals/business-concepts.md](docs/proposals/business-concepts.md);
what it left for later is #195).

What remains needs something outside this repository:

- **Publishing.** The npm packages are far behind the repository. Until
  they are released, no template can pin sysspec and the tutorial's first
  command installs an old version.
- **The templates take the protocol** (#87): `template check --peer` in
  each template's CI, a `contracts.lock` pin, and one example spec built
  on every stack. Each is a skeleton change in the template's repository.
- **Smaller pieces left on open issues**: a diff between two chosen
  versions of a contract (#99), search results labelled by kind and a
  channel's history (#98), a recording of the loop on the landing page
  (#101), a what's-new page for the tool once it has releases (#102), and
  a render-time budget (#103).

## Decisions that are the owner's

Each of these changes a published surface, so none is assumed here. The
dialect was one of them, and is decided (#86).

- **Whether the shared layer is the `sysspec` package** or a second
  package beside it that both sysspec and the templates pin.
- **Whether a hosted "ask the specs" endpoint and registry is a product.**
  The gates stay free either way.

## Not planned

- A write tool in the MCP server. Specs change through versioned commits.
- Any platform's infrastructure in this repository. That is a template's.

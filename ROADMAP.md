# Roadmap

> **For** whoever decides what sysspec builds next. **When** choosing the
> next piece of work, or asking whether a proposed change belongs here.

This is a plan, not a record. What has been built is in the closed
issues and on [sysspec.dev](https://sysspec.dev); this file is what is
left, in the order it would be taken, and what is the owner's to decide
first. Each line names the issue that holds the detail.

## Where sysspec stands

Three ideas are sysspec's own, and the plan protects them:

- Gherkin is gated like a schema.
- `check intent` makes every schema element appear in a scenario.
- The null service proves a bound suite can fail.

Around them, built and held by `task ci`:

- **The model.** Services with gated contracts (OpenAPI, AsyncAPI, ODCS
  data contracts, Gherkin, OpenSLO), live majors side by side, a
  lifecycle status, teams, domains, clients and their journeys, external
  systems, and a domain's business concepts and rules.
- **The gates.** Version, compatibility and intent on every change;
  lints with a replaceable house ruleset; evidence from a run record
  when an implementation is verified.
- **The surfaces.** One CLI, with the MCP server and the catalog inside
  it; a change report on every pull request; the plugin's five skills.
- **Size.** Measured at 100 and 300 services on every change, against
  budgets; scoped runs; a catalog that arranges itself by domain.
- **Adoption.** A scaffold that is green without Docker, `import` and a
  baseline for an API that already exists, and a course.

## 1. Publish it

Nothing below matters until this is done.

| What | Issue | Blocked on |
| --- | --- | --- |
| Publish `sysspec` and `sysspec-mcp` to npm from `main`. The packages on npm are far behind the repository, so `npx sysspec` gives a new adopter an old sysspec, and nothing built since reaches a suite | #165 | The owner: npm access, and the `RELEASE_ON_MERGE` switch |
| Run `sysspec check teams` against real GitHub once | #163 | The owner: an organisation token |

## 2. One product with the stack templates

sysspec owns **what** a system must do. A stack template owns **how**
one service is built on one platform. Today they share a dialect and
nothing else: a template cannot yet build from a sysspec release.

| What | Issue |
| --- | --- |
| The templates take the protocol: `sysspec template check --peer` in each template's CI, a `contracts.lock` pin as its specs, and one example spec built on every stack | #87 |
| The stack-neutral gates and skills come from sysspec at a pin, and each template keeps thin task wrappers | #88 |

Both are changes in the templates' repositories.

## 3. What a second and third adopter will ask for

| What | Issue |
| --- | --- |
| A lock pins one service, and a client uses several | #220 |
| A client's journeys cannot be fetched until a service it pins releases again | #219 |
| Gated reference data: contracts that data, not schema, decides | #223 |
| What is left of the real-world patterns in the demo and the rules | #182 |

## 4. Left open on finished work

Small, and each is written up on its issue with why it was left:

- **One source for the implement and consume walkthrough**, which is
  written in five places (#233). The starter feature and the
  `author-service` skill also disagree on whether a scenario names a
  status code (#233).
- **`--format json`, one finding format and a closing link** for the
  five commands that do not have them yet: `verify` and the other
  commands an implementation runs (#243).
- **A hosted endpoint that answers for a release**, not only for the
  commit it was deployed from (#240).
- **`init --bare`** (#248): every gate refuses a suite with no service,
  so the recommendation is to drop it.
- **`specs.json` in parts** (#236): judged unnecessary at 300 services.

## 5. Later

| What | Issue |
| --- | --- |
| Concepts: catalog pages, required coverage, versioning | #195 |
| Scenarios and journeys drawn as diagrams in the catalog | #214 |
| The skills served over MCP, for agents that cannot load the plugin | #213 |

## Decisions that are the owner's

Each changes a published surface or costs money, so none is assumed.

- **When to publish, and whether every merge does** (#165).
- **Whether the shared layer is the `sysspec` package** or a second
  package beside it that both sysspec and the templates pin (#88).
- **Whether a hosted "ask the specs" endpoint and registry is a
  product.** The gates stay free either way.
- **Whether to host the demo's mocks** (#215).
- **The four questions on gated reference data** (#223).
- **Answers recorded as recommendations** on the issues under #225, and
  built on that basis: each is marked as a recommendation until the
  owner confirms it.

## Not planned

- A write tool in the MCP server. Specs change through versioned commits.
- Any platform's infrastructure in this repository. That is a template's.
- A UI's layouts, components, design tokens or copy: no gate here could
  hold them.
- A command that splits a suite. It is rare, and it is mostly git.

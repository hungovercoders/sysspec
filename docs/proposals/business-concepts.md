# Proposal: business concepts in sysspec

Status: for review. Nothing here is built.

## Recommendation

Build a small, optional `specs/concepts.yaml`, and stop there for a first
version. It is option C, cut down to the three things the investigation
showed are actually missing:

1. **A definition and an owner for each business concept.** Today nothing
   says what a Customer is or who answers for it.
2. **One line that says which identifier means the concept everywhere**
   (`identified_by: customer_id`), so "is this the same customer?" is
   stated once and not inferred from a matching name.
3. **Rules with stable ids, each held by the scenarios tagged with it**
   (`@rule:payment.settles-once`). The rules are not missing today: they
   are already gated scenarios. What is missing is their identity, so a
   rule can be asked about, and its change traced, as one thing.

It fits the existing design: an optional suite-level file beside
`teams.yaml` and `domains.yaml`, held by `lint manifest`, pointing at
contracts and never repeating them. It needs no new MCP tool: one new
`kind` in `search_specs` and two new selectors on `impact`.

I do not recommend option A or B on their own. A fixes nothing that can
be checked. B has nowhere to point: an annotation that says "this field
is a Customer" needs a definition of Customer to refer to, and that
definition is option C.

The strongest argument against building it is size: the demo has four
services, and a glossary earns its keep at twenty. The reason to build
it anyway is what the investigation found. Writing the worked example
below turned up four places where the demo's specs disagree with
themselves or leave a business term undefined (see
[Questions for you](#questions-for-you)). A file that makes those
visible is doing useful work at any size.

## Your hypothesis, checked

| You said | Finding |
|---|---|
| sysspec models systems well | Correct. Domains, teams, services, clients, channels, messages, operations, data contracts and journeys are all modelled, and the links between them are linted. |
| It does not model business concepts | Correct. No file, field, tool or doc page defines a concept or a glossary term. A search of the repository for glossary, ontology or concept finds nothing. |
| Nothing says `customer_id` is the same everywhere | Partly wrong. For events it is held: a consumer's copy of `order_placed_v2` is checked against the producer's by `lint manifest` (`cli/src/consumer-drift.ts`). Across kinds of contract (the HTTP schema, the event, the data contract column) it is inferred from the name only. |
| Business rules exist only as prose | Wrong, and this matters for the design. "A payment settles once" is also two gated scenarios in `specs/payments/features/settle-payment.feature` ("Settlement emits exactly one event", "Duplicate settlement callbacks are idempotent"), tagged to an operation, and `impact` already lists them. What is missing is a name for the rule and a link from the prose copies to those scenarios. |

## Step 1: what exists today

What already carries meaning, with where it lives:

| What | Where | What it gives |
|---|---|---|
| Domains | `specs/domains.yaml`, `cli/src/domains.ts`, MCP `list_domains` / `get_domain` | The business problem areas, each with a summary and an owning team. The closest thing to business meaning in the model. |
| Acceptance criteria | `specs/*/features/*.feature`, `cli/src/features.ts`, MCP `get_acceptance_criteria` | Rules as scenarios, each tagged `@operation:<id>`. Gated and versioned. |
| Client journeys | `specs/storefront/features/`, `cli/src/clients.ts` | Behaviour across services, tagged to the operations a client calls. |
| Data contract context | ODCS `context.instructions`, `verifiedStatements`, `constraints` in `specs/*/contracts/datacontract*.yaml`; MCP `get_data_contract` | Curated questions with answers and "never do this" statements. Gated prose. This is where "settlement is terminal" lives. |
| Data contract vocabulary | ODCS `synonyms`, `semanticType` (documented in `website/src/content/docs/conventions.md`) | Business phrasing per column ("settlement amount", "order date"). Data contracts only. |
| Data contract relationships | ODCS `relationships`; resolved by `relationshipProblems` in `cli/src/manifest-lint.ts`; MCP `impact(column=)` | Typed links between columns, across services (`settles_order`). The only explicit entity relationship in the suite. |
| Data quality rules | ODCS `quality` (SQL checks, for example amounts are never negative) | Invariants on stored data, checkable against a table. |
| Consumer copies | `cli/src/consumer-drift.ts` | A reader's copy of a message is held to the producer's. |
| Intent gate | `cli/src/intent.ts` | Every schema element added must be named in a scenario. |
| Naming rules | `cli/templates/spectral/house.yaml` | `*_id` is a uuid, `*_pence` an integer, names are snake_case. This is what makes an identifier name a reliable key. |
| Search | MCP `search_specs` (kinds: asyncapi, openapi, data-contract, feature, slo, doc, manifest) | Finds the word, not the concept. |

What the ODCS schema allows and the demo does not use: `businessName`,
`authoritativeDefinitions`, `tags`, `customProperties`,
`criticalDataElement`, `classification`
(`cli/templates/odcs/odcs-json-schema-v3.2.0.json`). Neither sysspec's
code nor the demo uses any `x-` extension in OpenAPI or AsyncAPI.

What does not exist anywhere: a definition of a concept, a statement of
which service is the source of truth for one, a named rule, or a defined
state ("paid", "closed").

## Step 2: the six questions

The `sysspec` MCP server was connected (the hosted demo, four services,
as of the fulfilment read operation). Everything below comes from its
tool results, not from reading files.

| # | Question | Answer from the tools | How |
|---|---|---|---|
| 1 | What is a Customer, and which service owns it? | Not stated. "Customer" appears as a role in feature narratives and as `customer_id` in Orders' contracts. No service owns it; Orders' feature file says "Given the customer exists" without saying where. | **Unanswerable** |
| 2 | Is `customer_id` in orders the same as in notifications? | Yes, for the event: notifications reads `customer_id` from its copy of `order_placed_v2`, "owned by Orders". Whether that is the same thing as `customer_id` in Orders' HTTP schema or its data contract column rests on the name. `impact(column=order_placed_events.customer_id)` returns no relationships. | **Inferred** |
| 3 | What must always be true of a Payment? | Assembled from four places: the events data contract (`/context/instructions`: "a payment settles once or not at all"), the AsyncAPI description ("the only event safe to treat as terminal; authorisation may still be reversed"), five scenarios, and a quality rule (amounts never negative). Nothing lists them as rules of Payment. | **Inferred**, from explicit fragments |
| 4 | Which fields, messages and operations represent a Payment? | By searching for "payment": message `payment_settled_v2`, operation `publish_payment_settled_v2`, two `receive_payment_settled_v2`, tables `payment_settled_events` and `settled_payments`, field `payment_id`. There is no Payment schema. Found by naming convention. | **Inferred** |
| 5 | If "a payment settles once" changed, what is affected? | `impact(message=payment_settled_v2)` gives a good answer: two consumers and their teams, seven scenarios in three services, one data contract. But you must already know the rule lives on that message. The prose copies of the rule (two data contracts, a feature header, the AsyncAPI description) are not listed as things to change. | **Inferred** |
| 6 | Paid, shipped and closed: what is the difference? | Paid: explicit. Orders sets status `paid` when `payment_settled_v2` arrives (a scenario). Shipped: explicit as a fact held by Fulfilment (a shipment exists); it is not an order status. Closed: undefined. Orders' summary says it "consumes payment settlement to close orders out" and a team summary says "from placement to close-out", but the status enum is `placed`, `paid`, `cancelled`. | Paid **explicit**, shipped **explicit**, closed **unanswerable** |

Tool calls used: `list_services`; `search_specs` for "customer",
"customer_id", "settles once terminal", "payment", "closed close-out",
"status paid" and "shipped"; `get_data_contract(payments, events contract)`
and `(payments, table=payment_settled_events)`;
`impact(payments, message=payment_settled_v2)`;
`impact(orders, column=order_placed_events.customer_id)` and
`(orders, column=order_placed_events.order_id)`.

So the gap is real but narrower than the hypothesis. Two of six are
unanswerable, and both are missing definitions. The other four are
answerable by an agent willing to search and assemble, with no
guarantee it assembled everything.

## Step 3: the options

**A. Better descriptions and conventions.** A "Concepts" section in each
domain's summary or a doc artifact, and a convention to write rules in
one place.

**B. Semantic fields the formats already have.** `x-concept: customer`
on OpenAPI and AsyncAPI properties; ODCS `businessName`,
`authoritativeDefinitions` and `tags` on columns.

**C. An optional concepts file.** Definition, owning service,
relationships, rules with stable ids, and pointers to what represents
each concept.

| | A | B | C |
|---|---|---|---|
| Q1 what is a Customer, who owns it | Yes, as prose | No: nowhere to define it | Yes |
| Q2 same `customer_id` | No | Yes, if every occurrence is annotated | Yes, with one line |
| Q3 what is always true of a Payment | Partly | No | Yes |
| Q4 what represents a Payment | No | Yes | Yes |
| Q5 what a rule change reaches | No | No | Yes |
| Q6 paid, shipped, closed | Yes, as prose | No | Yes |
| Authoring effort | Low | High: an annotation per field, repeated in every consumer copy | Medium: one entry per concept |
| Drift risk | High: prose nothing reads | Medium: a new field is easily left unannotated; copies diverge | Low for pointers and rule tags (linted); the definition's prose can still go stale |
| Checked deterministically | Nothing | That annotations name a known value, if a list of values exists somewhere | Pointers resolve, identifiers are unique and exist, rule tags name declared rules, every rule has a scenario, owner and domain are declared |
| Fit with sysspec | Fits, adds nothing | Poor: touches every gated contract (a version bump each), and annotations in a consumer's copy raise new drift questions | Good: same shape as `teams.yaml` and `domains.yaml`; contracts are untouched |

B's cost is the deciding point. Marking `customer_id` as Customer in the
demo means editing five gated files across four services, each a
version bump, to state one fact.

## Step 4: the proposal

### The file

`specs/concepts.yaml`, optional. A suite without one is not held to it.

Worked example from the demo. Every definition and rule below is taken
from text the specs already contain; where they say nothing, the entry
says `QUESTION` and is listed at the end. Nothing is invented.

```yaml
apiVersion: sysspec/v1
kind: Concepts
concepts:
  - name: customer
    title: Customer
    domain: commerce                 # a domain in domains.yaml
    definition: QUESTION             # the specs never say what a customer is
    # owner: no service in this suite owns it - QUESTION
    identified_by: customer_id       # this name means this concept, in every contract

  - name: order
    title: Order
    domain: commerce
    owner: orders                    # the service that is the source of truth
    definition: >
      What a customer places: lines of goods at a price, taken by Orders
      and seen through from placement.
      # assembled from orders' summary and openapi description - confirm
    identified_by: order_id
    represented_by:                  # pointers, never copies
      - { service: orders, path: contracts/openapi.v5.yaml, pointer: /components/schemas/Order }
      - { service: orders, path: contracts/asyncapi.v4.yaml, pointer: /components/messages/order_placed_v2 }
      - { service: orders, path: contracts/asyncapi.v4.yaml, pointer: /components/messages/order_cancelled_v2 }
      - { service: orders, path: contracts/datacontract.v1.yaml, table: order_placed_events }
    relationships:
      - { to: customer, as: placed by }
    terms:
      - name: placed
        definition: Accepted and persisted by Orders.
        represented_by: { service: orders, path: contracts/openapi.v5.yaml, pointer: /components/schemas/Order/properties/status }
      - name: paid
        definition: A payment for the order has settled.
        represented_by: { service: orders, path: contracts/openapi.v5.yaml, pointer: /components/schemas/Order/properties/status }
      - name: shipped
        definition: Fulfilment holds a shipment for the order. Not an order status.
        represented_by: { service: fulfilment, path: contracts/openapi.v1.yaml, pointer: /components/schemas/Shipment }
      - name: closed
        definition: QUESTION         # used in two summaries, defined nowhere
    rules:
      - id: order.event-with-order
        statement: An order and its order_placed_v2 event exist together or not at all.
      - id: order.at-least-one-line
        statement: An order has at least one valid line.
      - id: order.ships-once
        statement: An order ships once.

  - name: payment
    title: Payment
    domain: payments
    owner: payments
    definition: >
      The money taken for an order: authorised, then settled.
      # from payments' summary - confirm
    identified_by: payment_id
    represented_by:
      - { service: payments, path: contracts/asyncapi.v3.yaml, pointer: /components/messages/payment_settled_v2 }
      - { service: payments, path: contracts/datacontract.events.v1.yaml, table: payment_settled_events }
      - { service: payments, path: contracts/datacontract.daily.v1.yaml, table: settled_payments }
    relationships:
      - { to: order, as: settles }
    rules:
      - id: payment.settles-once
        statement: A payment settles once or not at all.
      - id: payment.settlement-is-terminal
        statement: Settlement is terminal; authorisation is not and may be reversed.
```

A rule is held by scenarios, in the feature files that exist today, with
one more tag of the kind `@operation` already is:

```gherkin
@operation:publish_payment_settled_v2 @rule:payment.settles-once
Scenario: Duplicate settlement callbacks are idempotent
```

Adding a tag is not a behaviour change (`sysspec bump` already treats a
new tag that way), so tagging existing scenarios costs a patch each.

### What `lint manifest` would hold

Only when the file exists:

- `kind`, `apiVersion`; concept names are lower-kebab-case and unique;
  `title` and `definition` are required.
- `domain` is a domain in `domains.yaml` when the suite has one.
- `owner`, when given, is a service in the suite.
- `identified_by` is claimed by one concept only, and at least one
  contract in the suite has a property of that name. A name that
  identifies nothing fails.
- Every `represented_by` names a service in the suite, an artifact that
  service's manifest declares, and a pointer (or table, or
  `table.column`) that resolves in it. **A pointer to a missing field
  fails.** This reuses the JSON pointers `search_specs` already returns
  and the column form `impact(column=)` already takes.
- `relationships[].to` is a declared concept.
- Rule ids are `<concept>.<kebab-case>` and unique.
- Every `@rule:<id>` tag in any feature file, a client's journeys
  included, names a declared rule.
- Every rule has at least one scenario tagged with it. A rule nothing
  holds is prose; a statement that cannot be a scenario belongs in
  `definition`.
- Term names are unique within a concept and each has a definition.

### MCP: no new tool

- **`search_specs`** gains `kind: concept`. A hit on a concept's name,
  title or a term ranks first and carries the entry: definition, owner
  and its team, domain, `identified_by`, rule ids and term names. This is
  how "what is a Customer?" is answered.
- **`impact`** gains two selectors beside `message`, `operation` and
  `column`:
  - `concept=`: what represents it (resolved from `represented_by`),
    every contract property named by its `identified_by` across all
    services, its rules with the scenarios holding each, and `talk_to`
    for the owning service and every service that carries the
    identifier.
  - `rule=`: the scenarios tagged with it, the operations those
    scenarios are tagged with, and from those the same consumers,
    clients, journeys and `talk_to` that `impact(operation=)` returns
    today.

  `impact` takes a `service` today; for these two it would be optional.
- **`get_operation`, `get_message_schema`, `get_data_contract`**: a
  property whose name is a concept's `identified_by` gains
  `concept: <name>` in the response. Additive.

### How the six answers change

| # | Today | With the file |
|---|---|---|
| 1 | Unanswerable | Explicit: `search_specs("customer", kind=concept)` returns the definition and owner (once you have answered the questions below) |
| 2 | Inferred | Explicit: `customer_id` identifies Customer suite-wide; `impact(concept=customer)` lists every place it appears |
| 3 | Inferred | Explicit: Payment's rules, each with the scenarios that hold it |
| 4 | Inferred | Explicit: `represented_by`, resolved |
| 5 | Inferred | Explicit: `impact(rule=payment.settles-once)` |
| 6 | Paid and shipped explicit, closed unanswerable | Explicit: the terms of Order, each pointing at what shows it |

### Left out of a first version

- **Versioning and gates on the file itself.** Like `teams.yaml` and
  `domains.yaml`, it would be unversioned. The scenarios holding its
  rules are gated already. Whether a changed definition should be a
  versioned act is a question for later use to answer.
- **Attributes.** A concept does not list its fields; the contracts do.
- **Cardinality, inheritance, state machines.** `relationships` is a
  name and a target. `terms` lists states without transitions.
- **Annotations inside contracts** (option B). Nothing in a gated file
  changes except rule tags in feature files.
- **Required coverage.** No rule that every `*_id` must belong to a
  concept. It could come later as an opt-in, like `strict_ownership`.
- **Catalog pages.** A concept page per domain is the obvious follow-up;
  the first version would be the lint and the tools.
- **Concepts shared across suites.**
- **Anything OWL, RDF or graph-shaped.** It is one YAML file and a lint.

## Questions for you

The specs do not answer these, and I have not guessed.

1. **What is a Customer?** A person, an account, an organisation? The
   specs use the word as a role only.
2. **Which service is the source of truth for Customer?** None in the
   suite owns it, and Orders' feature file assumes "the customer exists".
   Is it outside this system?
3. **What does "closed" mean for an order?** Orders' summary ("close
   orders out") and a team summary ("placement to close-out") use it;
   the status enum does not have it. Is closed the same as paid, or a
   later state, or loose wording to remove?
4. **Can an order have more than one payment?** The payments events data
   contract asks "Can one order settle more than once?" and answers "No.
   payment_id is unique and settlement is terminal". That argues from
   payments, and does not establish one payment per order. Which is
   true?
5. **Is "shipped" a fact about a Shipment, or should it become an Order
   state?** Today it is the first; the storefront journey says "shows it
   as shipped".
6. **Are the two definitions I assembled for Order and Payment right?**
   They are stitched from service summaries, and marked "confirm" above.
7. **One file, or one per domain?** You suggested per domain. I
   recommend one `specs/concepts.yaml` with a `domain` on each concept,
   because sysspec has no per-domain directory today and
   `teams.yaml` / `domains.yaml` set the pattern. Per-domain files
   (`specs/concepts/<domain>.yaml`) would suit per-team code ownership
   better once the list is long.
8. **Should a rule without a scenario fail the lint, as proposed, or
   only be reported?** Failing is stricter and matches how `check intent`
   treats schema additions.

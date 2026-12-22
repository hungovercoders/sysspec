# Proposal: business concepts in sysspec

Status: accepted by the owner and built (#186 to #194). What was left out of the first version is on #195. Where the tool differs from this text, [the model page](../../website/src/content/docs/model.md) is current.

## Recommendation

Build a small, optional concepts file per domain
(`specs/concepts/<domain>.yaml`), and stop there for a first version. It is option C, cut down to the three things the investigation
showed are actually missing:

1. **A definition and an owner for each business concept.** Today nothing
   says what a Customer is or who answers for it.
2. **One line that says which identifier means the concept**
   (`identified_by: customer_id`) in its domain's contracts, and a
   checked reference where another domain uses it, so "is this the same
   customer?" is stated and not inferred from a matching name.
3. **Rules with stable ids, each held by the scenarios tagged with it**
   (`@rule:payment.settles-once`). The rules are not missing today: they
   are already gated scenarios. What is missing is their identity, so a
   rule can be asked about, and its change traced, as one thing.

It fits the existing design: optional files named after the domains in
`domains.yaml`, held by `lint manifest`, pointing at contracts and never
repeating them. A file per domain, because a domain has its own
language (the same word may mean different things in two of them) and
its own team, which can then own the file through CODEOWNERS. It needs no new MCP tool: one new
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
[Decisions](#decisions)). A file that makes those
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
| Fit with sysspec | Fits, adds nothing | Poor: touches every gated contract (a version bump each), and annotations in a consumer's copy raise new drift questions | Good: optional, linted references like `teams.yaml` and `domains.yaml`; contracts are untouched |

B's cost is the deciding point. Marking `customer_id` as Customer in the
demo means editing five gated files across four services, each a
version bump, to state one fact.

## Step 4: the proposal

### The files

`specs/concepts/<domain>.yaml`, one per domain, each optional. The file
name is a domain declared in `domains.yaml`; a suite or a domain without
one is not held to it. A domain's team owns its file (a CODEOWNERS line
per file), and its concepts are that domain's language: two domains may
each define `order` and mean different things.

Worked example from the demo. Definitions and rules are taken from text
the specs already contain, or from the answers in [Decisions](#decisions), which the owner has
confirmed. Lines that come from those answers are marked `# decided`.

`specs/concepts/commerce.yaml`:

```yaml
apiVersion: sysspec/v1
kind: Concepts
concepts:
  - name: customer
    title: Customer
    external: true                   # decided: no service in this suite owns it
    definition: >
      A person or organisation with an account at the shop, who places
      orders and is told what becomes of them.             # decided
    identified_by: customer_id       # in this domain's contracts

  - name: order
    title: Order
    owner: orders                    # the service that is the source of truth
    definition: >
      A customer's request for goods at a price, accepted by Orders.   # decided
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
        definition: The payment for the order has settled.
        represented_by: { service: orders, path: contracts/openapi.v5.yaml, pointer: /components/schemas/Order/properties/status }
      - name: cancelled
        definition: Withdrawn for one of the declared reasons.
        represented_by: { service: orders, path: contracts/openapi.v5.yaml, pointer: /components/schemas/Order/properties/status }
    rules:
      - id: event-with-order
        statement: An order and its order_placed_v2 event exist together or not at all.
      - id: at-least-one-line
        statement: An order has at least one valid line.

  - name: shipment                   # decided: shipped is a fact about a Shipment, not an Order state
    title: Shipment
    owner: fulfilment
    definition: >
      The record that an order has left the warehouse: who carries it and
      how to track it.
    identified_by: shipment_id
    represented_by:
      - { service: fulfilment, path: contracts/openapi.v1.yaml, pointer: /components/schemas/Shipment }
      - { service: fulfilment, path: contracts/asyncapi.v1.yaml, pointer: /components/messages/order_shipped_v1 }
    relationships:
      - { to: order, as: ships }
    rules:
      - id: one-per-order
        statement: An order ships once.
```

`specs/concepts/payments.yaml`:

```yaml
apiVersion: sysspec/v1
kind: Concepts
concepts:
  - name: payment
    title: Payment
    owner: payments
    definition: >
      The money taken for one order: authorised, then settled or reversed.   # decided
    identified_by: payment_id
    represented_by:
      - { service: payments, path: contracts/asyncapi.v3.yaml, pointer: /components/messages/payment_settled_v2 }
      - { service: payments, path: contracts/datacontract.events.v1.yaml, table: payment_settled_events }
      - { service: payments, path: contracts/datacontract.daily.v1.yaml, table: settled_payments }
    relationships:
      - { to: commerce/order, as: settles }     # another domain's concept, by <domain>/<name>
    rules:
      - id: settles-once
        statement: A payment settles once or not at all.
      - id: settlement-is-terminal
        statement: Settlement is terminal; authorisation is not and may be reversed.
      - id: one-per-order
        statement: An order has one payment.                # decided
```

"Closed" is not a term of Order: the suggested answer is that it is loose
wording, to be removed from the two summaries that use it.

### Meaning across domains

A file per domain must not lose the answer to "is this the same order?".
Three rules keep it:

- **In its own domain**, a concept's `identified_by` names it in the
  contracts of that domain's services. `order_id` in Orders and in
  Fulfilment is commerce's Order.
- **In a consumer's copy of a message**, a field means what the
  producer's domain says. Payments holds a copy of Orders'
  `order_placed_v2`; the `order_id` and `customer_id` in it are
  commerce's, and the payments file says nothing about them.
- **In a domain's own contracts**, another domain's concept is used by
  reference. Payment's own `order_id` (in `payment_settled_v2`) is
  commerce's Order because the payments file says
  `to: commerce/order`, and the lint checks that target exists. An
  identifier that a domain's own contracts carry, that no concept in the
  domain claims and no relationship reaches, is simply unclaimed.

### Rule ids

A rule's full id is `<domain>.<concept>.<rule>`, so two domains with a
concept of the same name cannot collide. A rule is held by scenarios,
in the feature files that exist today, with one more tag of the kind
`@operation` already is:

```gherkin
@operation:publish_payment_settled_v2 @rule:payments.payment.settles-once
Scenario: Duplicate settlement callbacks are idempotent
```

Adding a tag is not a behaviour change (`sysspec bump` already treats a
new tag that way), so tagging existing scenarios costs a patch each.

### What `lint manifest` would hold

Only for the files that exist:

- The file name is a domain declared in `domains.yaml`.
- `kind`, `apiVersion`; concept names are lower-kebab-case and unique
  within the file; `title` and `definition` are required.
- A concept has an `owner`, a service in that domain, or is
  `external: true`; not both.
- `identified_by` is claimed by one concept in the domain, and at least
  one contract of a service in the domain has a property of that name.
  A name that identifies nothing fails.
- Every `represented_by` names a service in the suite, an artifact that
  service's manifest declares, and a pointer (or table, or
  `table.column`) that resolves in it. **A pointer to a missing field
  fails.** This reuses the JSON pointers `search_specs` already returns
  and the column form `impact(column=)` already takes.
- `relationships[].to` is a concept in the same file, or
  `<domain>/<name>` naming a concept another domain's file declares.
- Rule ids are lower-kebab-case and unique within their concept.
- Every `@rule:<domain>.<concept>.<rule>` tag in any feature file, a
  client's journeys included, names a declared rule.
- Every rule has at least one scenario tagged with it. A rule nothing
  holds is prose; a statement that cannot be a scenario belongs in
  `definition`.
- Term names are unique within a concept and each has a definition.

### MCP: no new tool

- **`search_specs`** gains `kind: concept`. A hit on a concept's name,
  title or a term ranks first and carries the entry: its domain,
  definition, owner (or external) and the owner's team,
  `identified_by`, rule ids and term names. A word two domains define
  returns both, each labelled with its domain. This is how "what is a
  Customer?" is answered.
- **`impact`** gains two selectors beside `message`, `operation` and
  `column`:
  - `concept=<domain>/<name>`: what represents it (resolved from
    `represented_by`), every contract property that means it under the
    three rules above (its own domain, consumers' copies, and other
    domains that reference it), its rules with the scenarios holding
    each, and `talk_to` for the owning service and every service that
    carries it.
  - `rule=<domain>.<concept>.<rule>`: the scenarios tagged with it, the
    operations those scenarios are tagged with, and from those the same
    consumers, clients, journeys and `talk_to` that
    `impact(operation=)` returns today.

  `impact` takes a `service` today; for these two it would be optional.
- **`get_domain`** lists the domain's concepts by name and title.
- **`get_operation`, `get_message_schema`, `get_data_contract`**: a
  property that means a concept gains `concept: <domain>/<name>` in the
  response. Additive.

### How the six answers change

| # | Today | With the files |
|---|---|---|
| 1 | Unanswerable | Explicit: `search_specs("customer", kind=concept)` returns the definition, and that it is external |
| 2 | Inferred | Explicit: `customer_id` identifies commerce's Customer; `impact(concept=commerce/customer)` lists every place it appears, notifications' copy included |
| 3 | Inferred | Explicit: Payment's rules, each with the scenarios that hold it |
| 4 | Inferred | Explicit: `represented_by`, resolved |
| 5 | Inferred | Explicit: `impact(rule=payments.payment.settles-once)` |
| 6 | Paid and shipped explicit, closed unanswerable | Explicit: paid is a term of Order, shipped is the existence of a Shipment, and "closed" is gone from the specs |

### Left out of a first version

- **Versioning and gates on the files themselves.** Like `teams.yaml`
  and `domains.yaml`, they would be unversioned. The scenarios holding
  their rules are gated already. Whether a changed definition should be
  a versioned act is a question for later use to answer.
- **Attributes.** A concept does not list its fields; the contracts do.
- **Cardinality, inheritance, state machines.** `relationships` is a
  name and a target. `terms` lists states without transitions.
- **Annotations inside contracts** (option B). Nothing in a gated file
  changes except rule tags in feature files.
- **Required coverage.** No rule that every `*_id` must belong to a
  concept. It could come later as an opt-in, like `strict_ownership`.
- **Catalog pages.** A concepts section on each domain's page is the
  obvious follow-up; the first version would be the lint and the tools.
- **A mapping between two domains' different meanings of one word.**
  Each file defines its own; nothing translates between them.
- **Concepts shared across suites.**
- **Anything OWL, RDF or graph-shaped.** It is YAML files and a lint.

## Decisions

### Decided

- **A file per domain**, `specs/concepts/<domain>.yaml` (the owner's
  decision): domains have their own language, and a domain's team can
  own its file.

### Answers, confirmed by the owner

The specs do not answer these. Each answer was suggested to fit what the
demo's specs already do with the least change, and the owner accepted
all seven.

1. **What is a Customer?** A person or organisation with an account at
   the shop, who places orders and is told what becomes of them. No
   distinction between person and organisation: nothing in the demo
   behaves differently for the two.
2. **Which service owns Customer?** None in this suite: it is external.
   Orders only ever receives a `customer_id`. This is why a concept can
   be `external: true`.
3. **What does "closed" mean for an order?** Loose wording, to remove:
   Orders' summary becomes "consumes payment settlement to mark orders
   paid" and the Commerce team's "from placement to payment". The
   alternative, a real `closed` status, is new behaviour.
4. **Can an order have more than one payment?** No: one payment per
   order, which the demo already assumes (an order becomes `paid` on one
   settlement event). The payments events data contract's answer to
   "Can one order settle more than once?" should say so directly; today
   it argues from `payment_id` being unique, which does not establish
   it. Part-payments or a retry after failure would be a design change,
   and belong with the `payments.failed` item in #182.
5. **Is "shipped" an Order state?** No: a fact about a Shipment, owned
   by Fulfilment. The storefront journey's "shows it as shipped" becomes
   "shows that it has shipped".
6. **The Order and Payment definitions** are as written in the worked
   example above.
7. **A rule with no scenario fails the lint.** It matches how
   `check intent` treats a schema addition with no scenario.

Answers 3 and 4 correct the demo's specs whether or not concepts are
built. Both are gated wording changes.

### Still open

- **Where does a concept go when two domains could claim it?** Customer
  sits in commerce here because only commerce's contracts carry it. A
  suite with an accounts domain would move it there.

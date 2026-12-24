---
title: 'Lesson 4: ask the specs'
description: Get answers about the system from the tools, in the catalog or through an agent, without opening a file.
---

You now have two services, two versions of an event, and a consumer.
Nobody new to this system should have to read YAML to learn that. This
lesson asks the specs instead, three ways.

## 1. In the catalog, with no model

```bash title="in the spec repo"
task catalog:serve
```

Open the address it prints and go to **Ask these specs**. Under **Try
the tools**, run `trace_channel` with the address `greeter.greeted.v1`:

```json
{
  "address": "greeter.greeted.v1",
  "produced_by": ["greeter"],
  "consumed_by": ["badges"],
  "consumed_by_clients": [],
  "identifiers": [
    { "service": "greeter", "message": "greeter_greeted_v1",
      "address": "greeter.greeted.v1", "operation_id": "publish_greeter_greeted_v1",
      "action": "send", "cloudevents_type": "com.acme.greeter.greeted.v1" }
  ],
  "talk_to": [
    { "service": "badges", "team": { "name": "team-badges", "title": "Badges",
      "contacts": [{ "kind": "email", "address": "team-badges@example.com" }] } },
    { "service": "greeter", "team": { "name": "team-greeter", "title": "Greeter",
      "contacts": [{ "kind": "email", "address": "team-greeter@example.com" }] } }
  ],
  "note": "Changing this payload breaks the consumers listed above."
}
```

(laid out more compactly here than the tool prints it). `identifiers` is
the event's other names: asked for by its message, its operation or its
CloudEvents type, the tool finds the same channel. Run it again with
`greeter.greeted.v2`: `consumed_by` is empty. That is the
whole migration state of lesson 3, in two answers.

Now `search_specs` with the query `display_name`. The first hits are the
field in `asyncapi.v2.yaml` and the scenario that explains it, each with
its service, file and line. Search reads contracts and features alike.

These are the same tools an agent calls, run in your browser over the
same specs. Nothing is sent anywhere.

## 2. From the command line

One question has a command of its own: what does this service do, and
is every operation answered for?

```bash title="in the spec repo"
sysspec outline operations --service-dir specs/greeter --format md
```

```text
| Operation | Kind | Where | Scenarios |
| --- | --- | --- | --- |
| `greet_v1` | http | `POST /v1/greetings` | 2 |
| `get_greeting_v1` | http | `GET /v1/greetings/{greeting_id}` | 3 |
| `publish_greeter_greeted_v1` | send | `greeter.greeted.v1` | 3 |
| `publish_greeter_greeted_v2` | send | `greeter.greeted.v2` | 1 |
```

Without `--format md` it is JSON, and carries every scenario's sentences:
the list of steps an implementation has to bind.

## 3. Through an agent

The scaffold's `.mcp.json` wires the MCP server to this repository's
specs. Open the repository in Claude Code, or point any MCP client at it,
and ask in your own words:

- "Who would I break if I changed the greeting event?"
- "What does a badge event carry?"
- "Which scenarios cover greeter's second version?"

The agent calls `impact`, `get_message_schema` and
`get_acceptance_criteria` and answers from what they return. It is the
same answer the catalog gave, because it is the same tool. The
[tool reference](/mcp/) lists all twenty-two.

The server is read-only. Specs change through commits and gates, as in
lessons 1 to 3, never through a tool.

## Check yourself

<details>
<summary>Why ask a tool, when the files are right there?</summary>

The tools resolve what a file cannot show on its own: who consumes a
channel is a fact about every other service's manifest. They also say
which artifacts are gated, so an agent knows what it must not change.
</details>

<details>
<summary>What does an empty <code>consumed_by</code> mean?</summary>

That nothing in these specs reads the channel. It is not an error. For a
new version it means nobody has moved yet; for an old one it means it
can be retired.
</details>

Next: [lesson 5, build against a pin](/course/build-against-a-pin/).

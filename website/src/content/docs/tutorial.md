---
title: 'Tutorial: your first gated change'
description: Scaffold a suite, add a field, watch a gate refuse it, state the behaviour, go green, then ask the specs about it. Ten minutes.
---

This walks one change through a suite from nothing: a new field on
an event. You will see a gate go red, fix it the way the gate asks, and
then ask the specs about what you wrote. Every command is run in the
spec repo unless it says otherwise, and every output shown is what
the command prints.

You need Node 20 or later, git and [mise](https://mise.jdx.dev). Docker
is not needed for this tutorial.

## 1. Scaffold a suite

```bash title="anywhere: this creates the spec repo"
npx -y sysspec init my-specs --org com.acme
cd my-specs
git init -b main
mise install && task setup
git add -A && git commit -m "chore: scaffold specs"
```

You now have one starter service, `greeter`, with an OpenAPI contract, an
AsyncAPI contract, a data contract and a feature file. It greets a name over HTTP
(`greet_v1`, `get_greeting_v1`) and publishes one event,
`greeter_greeted_v1`, on `greeter.greeted.v1`. Everything passes:

```bash title="in the spec repo"
task check
```

## 2. Add a field

Work on a branch, as you would for any change:

```bash title="in the spec repo"
git checkout -b claude/greeting-language
export SYSSPEC_BASE=main
```

The gates compare your branch with a base, `origin/main` by default. This
repository has no remote yet, so the second line points them at your
local `main` for this terminal. Without it they would find nothing to
compare with and skip.

Open `specs/greeter/contracts/asyncapi.v1.yaml` and add a `language`
property to the event's `data`, beside `greeted_at`:

```yaml
              greeted_at: { type: string, format: date-time }
              language: { type: string, description: The language the greeting was given in. }
```

It is optional (not in `required`), so nobody who reads the event today
breaks.

## 3. Watch the gate refuse it

```bash title="in the spec repo"
task check:intent
```

```text
intent ok: specs/greeter/contracts/asyncapi.v1.yaml adds 'data', named in features

  specs/greeter/contracts/asyncapi.v1.yaml:60: greeter: new schema element 'language' (contracts/asyncapi.v1.yaml) is not mentioned in specs/greeter/features/*.feature - state the behaviour in a scenario (and bump the feature artifact version)  [addition-without-scenario]

Every added element must be named in the service's features. There is no escape hatch: if it is not worth a scenario, it is not worth adding to the contract.

What this gate checks and how to fix it: https://sysspec.dev/gates/check-intent/

sysspec check intent: REFUSED - 1 finding
```

The contract now has a field that no acceptance scenario mentions, so
nothing says what it is for or when it appears. That is the gate's whole
point: shape does not arrive without behaviour.

A second gate is red too, for a different reason:

```bash title="in the spec repo"
task check:version
```

```text
  specs/greeter/contracts/asyncapi.v1.yaml:60: (asyncapi) changed but version stayed at 1.0.0  [changed-without-bump]

Bump the version in service.yaml (client.yaml for a journey), or revert. Contracts and feature files are not edited to match implementations.

What this gate checks and how to fix it: https://sysspec.dev/gates/check-version/

sysspec check version: REFUSED - 1 finding
```

## 4. State the behaviour

Add a scenario to the end of `specs/greeter/features/greet.feature`:

```gherkin

  @operation:publish_greeter_greeted_v1
  Scenario: A greeting may say which language it was given in
    When the name "Ada" is greeted in "cy"
    Then the data of the "greeter_greeted_v1" event carries language "cy"
```

The tag says which operation the scenario answers for. Now the field has
a reason:

```bash title="in the spec repo"
task check:intent
```

```text
intent ok: specs/greeter/contracts/asyncapi.v1.yaml adds 'data', named in features
intent ok: specs/greeter/contracts/asyncapi.v1.yaml adds 'language', named in features

sysspec check intent: ok - 1 changed spec(s) checked for stated intent
```

## 5. Take the version bumps

A changed contract is a new version of it, and of its service. One
command works out what the change owes and writes it:

```bash title="in the spec repo"
task bump
```

```text
bump: mocks/greeter.events.examples.yaml names Greeter 1.1.0
bump: specs/greeter/contracts/asyncapi.v1.yaml 1.0.0 -> 1.1.0 (minor)
bump: specs/greeter/features/greet.feature 1.0.0 -> 1.1.0 (minor)
bump: greeter 1.0.0 -> 1.1.0 (minor)

3 version(s) bumped in 3 file(s) - check:version and check:compat have the last word
```

A minor, because the change adds and removes nothing. Had you removed a
field or made `language` required, `check:compat` would have asked for a
major.

## 6. Green

```bash title="in the spec repo"
task check
```

It runs the linters, the three diff gates and the docs build. From the
gates:

```text
ok: specs/greeter/contracts/asyncapi.v1.yaml 1.0.0 -> 1.1.0
ok: specs/greeter/features/greet.feature 1.0.0 -> 1.1.0
ok: greeter service version 1.0.0 -> 1.1.0

sysspec check version: ok - 2 gated artifact(s) changed, all versioned correctly
```

```text
additive ok: specs/greeter/contracts/asyncapi.v1.yaml
no existing scenario changed: specs/greeter/features/greet.feature

sysspec check compat: ok - 1 classifiable artifact(s) checked for compatibility
```

Commit it. When this merges to `main`, the release workflow tags
`greeter/v1.1.0`, and that tag is what an implementation pins.

```bash title="in the spec repo"
git add -A && git commit -m "feat(greeter): a greeting says its language"
```

## 7. Ask the specs about it

Without any client, in the catalog the suite builds:

```bash title="in the spec repo"
task catalog:serve
```

Open the address it prints and go to **Ask these specs**. Under **Try
the tools**, choose `get_message_schema`, the `greeter` service and
`greeter_greeted_v1`, and run it. The answer ends:

```json
"language": {
  "type": "string",
  "description": "The language the greeting was given in."
}
```

Under **Check a payload** the sample event validates; add
`"language": 7` to its `data` and check again to see the contract refuse
it.

With an agent, the scaffold's `.mcp.json` already wires the same tools.
Open the repository in Claude Code (or any MCP client) and ask, in your
own words, "what does a greeting event carry?" It calls
`get_message_schema` and gets the same answer, because it is the same
tool over the same specs.

## Where next

- This tutorial is lesson 1 of [the course](/course/). Keep the repository
  and carry on with [lesson 2, a second service](/course/second-service/).
- [The model](/model/): what a service, a gated artifact and a version are.
- [Gates and CI](/gates-and-ci/): every gate, and the workflows that run them.
- [Implement or consume a service](/implement-and-consume/): build the
  thing this spec describes, held to it by `sysspec verify`.
- Something went wrong on the way? [Troubleshooting](/troubleshooting/).

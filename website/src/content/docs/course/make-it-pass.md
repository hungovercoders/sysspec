---
title: 'Lesson 6: make it pass'
description: Run a real implementation against the pinned release until sysspec verify says it satisfies the contract, and find out what the spec forgot on the way.
---

Lesson 5 pinned a release from `greeter-service`. This one builds, in
that repository, the service the release describes and asks the only question that matters about it: does this
repository satisfy `greeter/v1.2.0`? The answer is a command, and it
starts red.

You need the suite from lessons 1 to 3, and Node 20 or later and
[uv](https://docs.astral.sh/uv/) on your path: the schema fuzz runs
through `uvx`. mise provides both inside the spec repo; for a directory
outside it, `mise use --global node uv` does the same.

## 1. Where you are

In `greeter-service`, the repository lesson 5 made, with `contracts.lock`
naming `greeter/v1.2.0` and that release fetched into `.contracts/`. If
you are starting here, do lesson 5's three commands first.

## 2. Start from the reference implementation

The sysspec repository keeps a small implementation of the service the
scaffold writes, the one you started from in lesson 1. Copy it in:

```bash title="in the greeter-service repo"
git clone --depth 1 https://github.com/hungovercoders/sysspec /tmp/sysspec
cp -r /tmp/sysspec/examples/greeter-service/. .
npm install
```

| File | What it is |
| --- | --- |
| `server.mjs` | The service: two HTTP operations, and its events on a WebSocket per send operation. |
| `steps/greeter.steps.mjs` | One step definition per sentence of the feature file. |
| `cucumber.mjs` | Where the features are read from. |

Two things in it are the whole idea. The feature file is read from the
fetch and never copied, so the sentences stay in the spec repo:

```js title="cucumber.mjs"
paths: [".contracts/specs/greeter/features/*.feature"],
```

And the steps send their requests wherever `BASE_URL` says, because
`verify` runs the suite twice, against two different addresses:

```js title="steps/greeter.steps.mjs"
const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
```

## 3. Ask for the verdict

Start the service in a second terminal. `ORG` is the `--org` you
scaffolded with, which is the namespace of its event types:

```bash title="in the greeter-service repo, second terminal"
ORG=com.acme npm start
```

```bash title="in the greeter-service repo"
sysspec verify --base-url http://localhost:3000 \
  --events-url ws://localhost:3000/events -- npx cucumber-js
```

It prints a lot. The last lines are the verdict:

```text
verify: greeter/v1.2.0
  not run contract tests - the mock examples replayed against the implementation - no --rest-endpoint or --async-endpoint; the proxy holds the suite's exchanges to the contract
  FAIL    the bound feature suite, through the recording proxy
  FAIL    evidence - every exchange valid, every documented response, event and message reached
  pass    null service - the suite against a service that answers 200 {}
  pass    schema fuzz

What this gate checks and how to fix it: https://sysspec.dev/gates/verify/

sysspec verify: REFUSED - 2 of 5 checks failed against greeter/v1.2.0
```

The reference implementation is the service as scaffolded. You have
changed the spec twice since then, and `verify` found both (trimmed here
to the lines that matter):

```text
Undefined scenarios:
  1) A greeting may say which language it was given in # .contracts/specs/greeter/features/greet.feature:50

Failed scenarios:
  1) The second version of a greeting carries a display_name # .contracts/specs/greeter/features/greet.feature:55
       AssertionError [ERR_ASSERTION]: no greeter_greeted_v2 event arrived for greeting c58380d7-05e3-4a1d-8bae-b9ab071c076d

  events the contract says are published that the run never saw: publish_greeter_greeted_v2 - pass --events-url where they can be listened for, or report them to /__sysspec/published  [event-not-seen]
sysspec evidence check: REFUSED - 1 finding
```

Each check that is a gate of its own ends with its own verdict, and a
link to a page that says what it checks and how to fix it:
[evidence check](/gates/evidence-check/), [null run](/gates/null-run/)
and [verify](/gates/verify/) itself.

The two checks that passed are worth a look as well:

- **Null service.** The same suite was run against a service that
  answers `200 {}` to everything, and not one of the eight scenarios
  passed there.
  A suite that passes against nothing proves nothing.
- **Schema fuzz.** Several hundred generated requests, and every answer
  matched the OpenAPI.

## 4. Publish the second version

Lesson 3 added `greeter_greeted_v2` beside the first. Both are live, so
every greeting publishes both. In `server.mjs`:

```js title="server.mjs"
function greeted(greeting) {
  const { name, ...rest } = greeting;
  publish("publish_greeter_greeted_v1", envelope("v1", greeting.greeting_id, greeting));
  publish("publish_greeter_greeted_v2", envelope("v2", greeting.greeting_id, { ...rest, display_name: name }));
}
```

And the suite has to listen for it. In `steps/greeter.steps.mjs`:

```js title="steps/greeter.steps.mjs"
const MESSAGES = ["greeter_greeted_v1", "greeter_greeted_v2"];
```

Restart the service and run `verify` again. No new step definitions were
needed: the sentences of the v2 scenario were already bound.

```text
8 scenarios (7 passed, 1 undefined)
…
sysspec evidence check: ok - greeter: 2 operation(s) returned 5 documented response(s), 2 event(s) seen, 0 message(s) delivered, every exchange valid
…
sysspec verify: REFUSED - 1 of 5 checks failed against greeter/v1.2.0
```

## 5. Try the last one the wrong way

One scenario is left, from lesson 1:

```gherkin
    When the name "Ada" is greeted in "cy"
    Then the data of the "greeter_greeted_v1" event carries language "cy"
```

Bind it in `steps/greeter.steps.mjs`. `greet` takes a language, and two
new steps use it:

```js title="steps/greeter.steps.mjs"
async function greet(world, name, language) {
  await call(world, "POST", "/v1/greetings", language === undefined ? { name } : { name, language });
  world.greeting = world.body;
}
```

```js title="steps/greeter.steps.mjs"
When("the name {string} is greeted in {string}", function (name, language) {
  return greet(this, name, language);
});

Then("the data of the {string} event carries language {string}", async function (message, language) {
  const envelope = await eventFor(message, this.greeting.greeting_id);
  assert.ok(envelope, `no ${message} event arrived for greeting ${this.greeting.greeting_id}`);
  assert.equal(envelope.data.language, language);
});
```

And make the service take it. In `greet` in `server.mjs`, allow the key,
refuse a value that is not a string, and keep it:

```js title="server.mjs"
    Object.keys(body).every((key) => key === "name" || key === "language");
  const language = closed && (body.language === undefined || typeof body.language === "string");
  if (!closed || !language || typeof body.name !== "string" || body.name.length < 1) {
```

```js title="server.mjs"
  const greeting = { greeting_id: randomUUID(), name: body.name, greeted_at: new Date().toISOString() };
  if (body.language !== undefined) greeting.language = body.language;
```

Restart and verify. Every scenario passes, and `verify` still refuses:

```text
8 scenarios (8 passed)
…
  greet_v1: 201 body does not match its schema: data must NOT have additional properties (POST /v1/greetings -> 201)  [invalid-exchange]
sysspec evidence check: REFUSED - 1 finding
…
  pass    the bound feature suite, through the recording proxy
  FAIL    evidence - every exchange valid, every documented response, event and message reached
…
sysspec verify: REFUSED - 1 of 5 checks failed against greeter/v1.2.0
```

The suite went through a recording proxy that held every exchange to the
contract, and the contract for `greet_v1` has no `language`. Lesson 1
added the field to the event and never said how a caller supplies it.
The scenario was satisfiable only by a service that goes beyond its own
contract.

That is a finding about the spec. The implementation does not get to
settle it: `.contracts/` is read-only, and passing by sending less than
the scenario asks would be worse.

## 6. Fix the spec, then move the pin

In `specs/greeter/contracts/openapi.v1.yaml`, give the request and the
greeting the field:

```bash title="in the spec repo"
git checkout -b greet-language
export SYSSPEC_BASE=main
```

```yaml
    GreetRequest:
      …
      properties:
        name: { type: string, minLength: 1 }
        language: { type: string, description: The language to greet in. }
    Greeting:
      …
      properties:
        …
        greeted_at: { type: string, format: date-time }
        language: { type: string, description: The language the greeting was given in. }
```

The scenario that names `language` already exists, so the intent gate has
its reason. Bump, check, release:

```bash title="in the spec repo"
task bump
task check
git add -A && git commit -m "feat(greeter): greet_v1 takes the language"
git checkout main && git merge --ff-only greet-language
git tag greeter/v1.3.0
```

```text
bump: mocks/greeter.rest.examples.yaml names Greeter API 1.1.0
bump: specs/greeter/contracts/openapi.v1.yaml 1.0.0 -> 1.1.0 (minor)
bump: greeter 1.2.0 -> 1.3.0 (minor)
```

Back in the code, moving to the new release is one command:

```bash title="in the greeter-service repo"
sysspec pin greeter
sysspec fetch
sysspec verify --base-url http://localhost:3000 \
  --events-url ws://localhost:3000/events -- npx cucumber-js
```

```text
pinned greeter/v1.3.0 at 92d00f3bec166d5d21112d339d1195933530d207 in contracts.lock
fetched greeter/v1.3.0 (92d00f3bec16) into .contracts/, read-only
…
verify: greeter/v1.3.0
  not run contract tests - the mock examples replayed against the implementation - no --rest-endpoint or --async-endpoint; the proxy holds the suite's exchanges to the contract
  pass    the bound feature suite, through the recording proxy
  pass    evidence - every exchange valid, every documented response, event and message reached
  pass    null service - the suite against a service that answers 200 {}
  pass    schema fuzz
sysspec verify: ok - this repository satisfies greeter/v1.3.0
```

The code did not change between the last red and this green. The
contract did, through its own gates, and the pin moved to it.

The check on `language` in step 5 earned its place here. The schema fuzz
now knows the field is a string and sends everything else; a service that
kept whatever it was given would have answered `201` with a `language`
that is not one, and failed.

Commit `contracts.lock` with the code. In CI the same `verify` line is
the definition of done.

## Check yourself

<details>
<summary>Every scenario passed in step 5. Why was that not enough?</summary>

Scenarios check what they mention. The proxy checks everything that
crossed the wire against the contract, and the response carried a field
the contract does not have. Passing tests and a conforming service are
two claims; `verify` asks for both.
</details>

<details>
<summary>Why does the suite have to fail against a service that answers 200 {}?</summary>

Because a step that asserts nothing passes against anything. If every
scenario fails against a service that does nothing, each one is checking
something the real service had to do.
</details>

<details>
<summary>The implementation found a hole in the spec. Why not patch the fetched contract and carry on?</summary>

Then the contract says whatever the implementation needs it to, and
every other consumer is building against something else. The spec repo
is the one place it changes, with a version and a scenario, and everyone
moves by moving a pin.
</details>

<details>
<summary>"Contract tests" says <code>not run</code>. What would run them?</summary>

`--rest-endpoint` and `--async-endpoint` replay the released mock
examples against the service through Microcks, which needs Docker. The
proxy already holds the suite's own exchanges to the contract, so the
verdict stands without them.
</details>

## Next

Greeter exists and its release accepts it. [Lesson 7](/course/consume-it/)
turns to `badges`, which reads what greeter publishes, and runs against
greeter's mocks without needing the service you just built.

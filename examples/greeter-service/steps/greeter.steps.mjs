// One step definition per distinct sentence of the pinned feature files.
// BASE_URL is where the suite sends its requests: `sysspec verify` points
// it at the recording proxy, then at a service that answers 200 {}.
// EVENTS_URL is where the real service's events are heard, always.

import assert from "node:assert/strict";
import { AfterAll, BeforeAll, Given, Then, When } from "@cucumber/cucumber";
import { WebSocket } from "ws";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const EVENTS_URL = process.env.EVENTS_URL ?? "ws://localhost:3000/events";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// --- hearing events -----------------------------------------------------

const heard = {}; // message name -> envelopes, in arrival order
const sockets = [];

async function listen(message) {
  heard[message] = [];
  const socket = new WebSocket(`${EVENTS_URL}/publish_${message}`);
  socket.on("message", (data) => heard[message].push(JSON.parse(data.toString())));
  await new Promise((resolve, reject) => socket.once("open", resolve).once("error", reject));
  sockets.push(socket);
}

/** The envelope of `message` about this scenario's greeting, or undefined
 * once a second has passed without one. */
async function eventFor(message, greetingId) {
  const deadline = Date.now() + 1000;
  for (;;) {
    const envelope = (heard[message] ?? []).find((e) => e.subject === greetingId);
    if (envelope || Date.now() > deadline) return envelope;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

// Every message this service publishes, one socket each.
const MESSAGES = ["greeter_greeted_v1"];

BeforeAll(() => Promise.all(MESSAGES.map(listen)));
AfterAll(() => sockets.forEach((socket) => socket.close()));

// --- calling the service ------------------------------------------------

async function call(world, method, path, body) {
  world.response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  world.body = await world.response.json();
}

async function greet(world, name) {
  await call(world, "POST", "/v1/greetings", { name });
  world.greeting = world.body;
}

const fields = (list) => list.split(/, | and /);

// --- the sentences ------------------------------------------------------

When("the name {string} is greeted via greet_v1", function (name) {
  return greet(this, name);
});

When("the name {string} is greeted", function (name) {
  return greet(this, name);
});

Given("the name {string} was greeted via greet_v1", async function (name) {
  await greet(this, name);
  assert.equal(this.response.status, 201);
});

When("an empty name is greeted via greet_v1", function () {
  return greet(this, "");
});

When("the greeting is fetched by greeting_id via get_greeting_v1", function () {
  return call(this, "GET", `/v1/greetings/${this.greeting.greeting_id}`);
});

When("an unknown greeting_id is fetched via get_greeting_v1", function () {
  return call(this, "GET", "/v1/greetings/99999999-9999-4999-8999-999999999999");
});

When("the greeting_id {string} is fetched via get_greeting_v1", function (id) {
  return call(this, "GET", `/v1/greetings/${id}`);
});

// The feature file says what happened in the business's words. This is
// where a sentence meets the status the contract documents for it.
const STATUS = { accepted: 201, "refused as invalid": 400, found: 200, "not found": 404 };

Then(/^it is (accepted|refused as invalid|found|not found)$/, function (outcome) {
  assert.equal(this.response.status, STATUS[outcome]);
});

Then(/^the greeting carries the (.+)$/, function (list) {
  for (const field of fields(list)) assert.ok(this.body[field] !== undefined, `the greeting has no ${field}`);
});

Then("the problem body carries an error_code and message", function () {
  assert.match(this.response.headers.get("content-type"), /^application\/problem\+json/);
  assert.equal(typeof this.body.error_code, "string");
  assert.equal(typeof this.body.message, "string");
});

Then("a {string} event is published on {string}", async function (message, address) {
  this.envelope = await eventFor(message, this.greeting.greeting_id);
  assert.ok(this.envelope, `no ${message} event arrived for greeting ${this.greeting.greeting_id}`);
  assert.ok(this.envelope.type.endsWith(`.${address}`), `${this.envelope.type} is not an event on ${address}`);
});

Then("the envelope carries specversion {string}, a unique id, a subject and a time", function (specversion) {
  assert.equal(this.envelope.specversion, specversion);
  assert.match(this.envelope.id, UUID);
  assert.equal(this.envelope.subject, this.greeting.greeting_id);
  assert.ok(!Number.isNaN(Date.parse(this.envelope.time)), "time is not a date-time");
});

Then(/^the envelope source is (\S+) with datacontenttype "([^"]+)"$/, function (source, type) {
  assert.equal(this.envelope.source, source);
  assert.equal(this.envelope.datacontenttype, type);
});

Then("its type is {word}", function (type) {
  assert.equal(this.envelope.type, type);
});

Then(/^the data carries the (.+)$/, function (list) {
  for (const field of fields(list)) assert.ok(this.envelope.data[field] !== undefined, `the data has no ${field}`);
});

// A handler can only dedupe on the envelope id if no two envelopes share
// one: a second greeting must arrive under an id of its own.
Then("handlers dedupe on the envelope id", async function () {
  const first = this.envelope;
  await greet(this, "Grace");
  const second = await eventFor("greeter_greeted_v1", this.greeting.greeting_id);
  assert.ok(second, "no event arrived for the second greeting");
  assert.notEqual(second.id, first.id);
});

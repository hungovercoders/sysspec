// The greeter service: two HTTP operations and one published event.
// Everything it promises is in the pinned contracts under .contracts/;
// nothing here is the authority on what the service does.

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";

const PORT = Number(process.env.PORT ?? 3000);
// The event namespace the suite was scaffolded with (sysspec init --org).
const ORG = process.env.ORG ?? "com.example";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const greetings = new Map();

// --- events: one socket path per send operation -------------------------

const listeners = new Map(); // operation id -> Set of sockets
const sockets = new WebSocketServer({ noServer: true });

function publish(operation, envelope) {
  for (const socket of listeners.get(operation) ?? []) socket.send(JSON.stringify(envelope));
}

function envelope(version, subject, data) {
  return {
    specversion: "1.0",
    id: randomUUID(),
    source: "/greeter",
    type: `${ORG}.greeter.greeted.${version}`,
    subject,
    time: new Date().toISOString(),
    datacontenttype: "application/json",
    data,
  };
}

function greeted(greeting) {
  publish("publish_greeter_greeted_v1", envelope("v1", greeting.greeting_id, greeting));
}

// --- HTTP ---------------------------------------------------------------

function send(res, status, body, type = "application/json", headers = {}) {
  res.writeHead(status, { "content-type": type, ...headers });
  res.end(JSON.stringify(body));
}

function problem(res, status, error_code, message, headers) {
  send(res, status, { error_code, message }, "application/problem+json", headers);
}

async function json(req) {
  let text = "";
  for await (const chunk of req) text += chunk;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// greet_v1
async function greet(req, res) {
  const body = await json(req);
  const closed = body !== null && typeof body === "object" && !Array.isArray(body) &&
    Object.keys(body).every((key) => key === "name");
  if (!closed || typeof body.name !== "string" || body.name.length < 1) {
    return problem(res, 400, "invalid_name", "name is required, a non-empty string, and the only field");
  }
  const greeting = { greeting_id: randomUUID(), name: body.name, greeted_at: new Date().toISOString() };
  greetings.set(greeting.greeting_id, greeting);
  greeted(greeting);
  send(res, 201, greeting);
}

// get_greeting_v1
function getGreeting(id, res) {
  if (!UUID.test(id)) return problem(res, 400, "invalid_greeting_id", `${id} is not a UUID`);
  const greeting = greetings.get(id.toLowerCase());
  if (!greeting) return problem(res, 404, "greeting_not_found", `No greeting ${id}`);
  send(res, 200, greeting);
}

const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  const one = pathname.match(/^\/v1\/greetings\/([^/]+)\/?$/);
  if (/^\/v1\/greetings\/?$/.test(pathname)) {
    if (req.method === "POST") return greet(req, res);
    return problem(res, 405, "method_not_allowed", `${req.method} is not allowed here`, { allow: "POST" });
  }
  if (one) {
    if (req.method === "GET") return getGreeting(decodeURIComponent(one[1]), res);
    return problem(res, 405, "method_not_allowed", `${req.method} is not allowed here`, { allow: "GET" });
  }
  problem(res, 404, "not_found", `Nothing at ${pathname}`);
});

server.on("upgrade", (req, socket, head) => {
  const operation = new URL(req.url, "http://localhost").pathname.match(/^\/events\/([^/]+)$/)?.[1];
  if (!operation) return socket.destroy();
  sockets.handleUpgrade(req, socket, head, (ws) => {
    if (!listeners.has(operation)) listeners.set(operation, new Set());
    listeners.get(operation).add(ws);
    ws.on("close", () => listeners.get(operation).delete(ws));
  });
});

server.listen(PORT, () => console.log(`greeter on http://localhost:${PORT}, events on ws://localhost:${PORT}/events/<operation>`));

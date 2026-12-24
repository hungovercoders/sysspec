/** What one call may ask of the server: bounded in the server itself, so
 * the bound holds wherever it is hosted. */

import { execFileSync } from "node:child_process";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { hostsFor, makeHttpServer, RateLimit } from "../src/http.js";
import { Budget, LIMITS } from "../src/limits.js";
import { sized } from "../src/server.js";
import { FsSpecSource } from "../src/source/fs.js";
import { callTool } from "../src/tools.js";
import { handle } from "../src/web.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const source = new FsSpecSource(path.join(repoRoot, "specs"));

const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };

describe("what a tool is asked", () => {
  test("a string argument has a most, and what is over it is not sent back", async () => {
    const long = "x".repeat(LIMITS.argumentChars + 1);
    const err: Error = await callTool(source, "get_service", { service: long }).then(
      () => new Error("answered"),
      (e) => e,
    );
    expect(err.message).toBe(
      `get_service: service is ${long.length} characters, and the most it may be is ${LIMITS.argumentChars}.`,
    );
    // At the limit it is read, and refused for what it is: no such service.
    await expect(callTool(source, "get_service", { service: "x".repeat(LIMITS.argumentChars) })).rejects.toThrow(
      /^No service 'x+'/,
    );
  });

  test("a search query is a phrase: so many characters, so many different words", async () => {
    await expect(callTool(source, "search_specs", { query: "a".repeat(LIMITS.argumentChars + 1) })).rejects.toThrow(
      `search_specs: query is ${LIMITS.argumentChars + 1} characters, and the most it may be is ${LIMITS.argumentChars}.`,
    );
    const words = Array.from({ length: LIMITS.queryTerms + 1 }, (_, i) => `w${i}`).join(" ");
    await expect(callTool(source, "search_specs", { query: words })).rejects.toThrow(
      `query has ${LIMITS.queryTerms + 1} different words, and the most a search takes is ${LIMITS.queryTerms}.`,
    );
    // The same word many times is one word.
    const found: any = await callTool(source, "search_specs", { query: Array(60).fill("order").join(" ") });
    expect(found.hits.length).toBeGreaterThan(0);
  });

  test("a payload to validate has a most, as a value and as a string of JSON", async () => {
    const big = { items: Array.from({ length: 30_000 }, (_, i) => `item-${i}`) };
    for (const payload of [big, JSON.stringify(big)]) {
      await expect(
        callTool(source, "validate_payload", { service: "orders", message: "order_placed_v2", payload }),
      ).rejects.toThrow(/validate_payload: payload is \d+ bytes of JSON, and the most it may be is 262144\./);
    }
  });

  test("a call that can be stopped is, once it has taken as long as one may", async () => {
    const spent = new Budget("search_specs", -1);
    expect(() => spent.check()).toThrow(
      "search_specs was stopped after -0.001 seconds, the most one call may take. Ask for less: narrow it to a service or a kind, or use a shorter query.",
    );
    expect(() => new Budget("search_specs").check()).not.toThrow();
  });

  test("an answer over the most one may be is refused, with how to ask for less", () => {
    const fits = sized(JSON.stringify({ text: "a".repeat(1000) }));
    expect(fits.isError).toBeUndefined();
    const over = sized("a".repeat(LIMITS.answerBytes + 1));
    expect(over.isError).toBe(true);
    expect(over.content[0].text).toBe(
      `The answer is ${LIMITS.answerBytes + 1} bytes, and the most one answer may be is ${LIMITS.answerBytes}. ` +
        "Ask for less: a smaller limit, names_only, one service, or one part of a contract by its pointer.",
    );
    // Counted as it is sent: three bytes a character here.
    expect(sized("\u20ac".repeat(LIMITS.answerBytes / 3 + 1)).isError).toBe(true);
  });
});

describe("what an HTTP request may be", () => {
  let server: Server;
  let url: string;
  beforeAll(async () => {
    server = makeHttpServer({ source });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  });
  afterAll(() => server.close());

  const post = (body: string | ReadableStream, extra: RequestInit = {}) =>
    fetch(url, { method: "POST", headers, body, ...extra } as RequestInit);

  test("an ordinary call is answered", async () => {
    const res = await post(JSON.stringify(list));
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).result.tools.length).toBeGreaterThan(20);
  });

  test("a body over the limit is refused by its declared length, and by what arrives", async () => {
    const big = JSON.stringify({ ...list, pad: "a".repeat(LIMITS.bodyBytes) });
    const declared = await post(big);
    expect(declared.status).toBe(413);
    expect(await declared.json()).toEqual({
      error: `The request body is more than ${LIMITS.bodyBytes} bytes, the most this server reads.`,
    });
    // No length declared: it is counted as it is read.
    const chunk = new TextEncoder().encode("a".repeat(64 * 1024));
    let sent = 0;
    const stream = new ReadableStream({
      pull(controller) {
        if (sent++ > 40) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const streamed = await post(stream, { duplex: "half" } as RequestInit).catch(() => null);
    // The server answers 413 and closes; a client still writing may see the close instead.
    if (streamed) expect(streamed.status).toBe(413);
  });

  test("what is not JSON, and more messages than one request may hold, are refused", async () => {
    const notJson = await post("{nope");
    expect(notJson.status).toBe(400);
    expect(await notJson.json()).toEqual({ error: "The request body is not JSON." });
    const many = await post(JSON.stringify(Array.from({ length: LIMITS.batch + 1 }, (_, i) => ({ ...list, id: i }))));
    expect(many.status).toBe(413);
    expect(await many.json()).toEqual({
      error: `The request holds ${LIMITS.batch + 1} messages, and the most one request may hold is ${LIMITS.batch}.`,
    });
  });

  test("a slow request is dropped: the server has its own timeouts", () => {
    expect(server.headersTimeout).toBe(10_000);
    expect(server.requestTimeout).toBe(30_000);
  });
});

describe("how often one client may ask", () => {
  test("so many a minute, then told when to come back; the next minute starts again", () => {
    let now = 60_000 * 1000;
    const limit = new RateLimit(2, () => now);
    expect([limit.wait("a"), limit.wait("a")]).toEqual([0, 0]);
    now += 15_000;
    expect(limit.wait("a")).toBe(45);
    // Another client has its own count.
    expect(limit.wait("b")).toBe(0);
    now += 45_000;
    expect(limit.wait("a")).toBe(0);
  });

  test("over the limit is 429 with Retry-After, counted for each client the proxy names", async () => {
    const limited = makeHttpServer({ source, rateLimit: 2, clientAddressHeader: "X-Forwarded-For" });
    await new Promise<void>((resolve) => limited.listen(0, "127.0.0.1", resolve));
    const at = `http://127.0.0.1:${(limited.address() as AddressInfo).port}/mcp`;
    const ask = (client: string) =>
      fetch(at, { method: "POST", headers: { ...headers, "x-forwarded-for": client }, body: JSON.stringify(list) });
    try {
      expect((await ask("203.0.113.7, 10.0.0.1")).status).toBe(200);
      expect((await ask("203.0.113.7")).status).toBe(200);
      const third = await ask("203.0.113.7");
      expect(third.status).toBe(429);
      expect(Number(third.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(((await third.json()) as any).error).toMatch(/^Too many requests: 2 a minute is the limit\. Try again in \d+ seconds\.$/);
      expect((await ask("198.51.100.9")).status).toBe(200);
      // The info page is not the endpoint, and is not counted.
      expect((await fetch(at.replace("/mcp", "/"))).status).toBe(200);
    } finally {
      limited.close();
    }
  });
});

describe("which Host a server takes", () => {
  test("bound to this machine and told nothing, this machine's names at the port", () => {
    expect(hostsFor([], "127.0.0.1", 8080)).toEqual(["127.0.0.1:8080", "localhost:8080", "[::1]:8080"]);
    expect(hostsFor([], "localhost", 9000)).toContain("localhost:9000");
  });

  test("told, what it was told; bound wider and told nothing, any", () => {
    expect(hostsFor(["mcp.example.com"], "127.0.0.1", 8080)).toEqual(["mcp.example.com"]);
    expect(hostsFor([], "0.0.0.0", 8080)).toEqual([]);
  });

  test("a request by another name is refused when hosts are held", async () => {
    const held = makeHttpServer({ source, allowedHosts: ["127.0.0.1:1"] });
    await new Promise<void>((resolve) => held.listen(0, "127.0.0.1", resolve));
    try {
      const res = await fetch(`http://127.0.0.1:${(held.address() as AddressInfo).port}/mcp`, {
        method: "POST",
        headers,
        body: JSON.stringify(list),
      });
      expect(res.status).toBe(403);
    } finally {
      held.close();
    }
  });
});

describe("the same bounds for a web-standard Request", () => {
  const request = (body: string) => new Request("https://worker.example/mcp", { method: "POST", headers, body });

  test("answered, and refused over the body and batch limits", async () => {
    expect((await handle(request(JSON.stringify(list)), { source })).status).toBe(200);
    const big = await handle(request(JSON.stringify({ ...list, pad: "a".repeat(LIMITS.bodyBytes) })), { source });
    expect(big.status).toBe(413);
    expect(((await big.json()) as any).error).toContain(`more than ${LIMITS.bodyBytes} bytes`);
    const many = await handle(
      request(JSON.stringify(Array.from({ length: LIMITS.batch + 1 }, (_, i) => ({ ...list, id: i })))),
      { source },
    );
    expect(many.status).toBe(413);
    expect((await handle(request("{nope"), { source })).status).toBe(400);
  });

  test("the Worker asks its rate limit binding, by the address Cloudflare gives, for /mcp alone", async () => {
    execFileSync(process.execPath, [path.join(here, "..", "scripts", "bundle-specs.mjs")], {
      env: { ...process.env, SPECS_DIR: path.join(repoRoot, "specs") },
    });
    const worker = (await import("../adapters/cloudflare/worker.js")).default;
    const asked: string[] = [];
    const env = {
      MCP_RATE_LIMIT: {
        async limit({ key }: { key: string }) {
          asked.push(key);
          return { success: key !== "203.0.113.7" };
        },
      },
    };
    const from = (ip: string) =>
      new Request("https://worker.example/mcp", {
        method: "POST",
        headers: { ...headers, "cf-connecting-ip": ip },
        body: JSON.stringify(list),
      });
    const refused = await worker.fetch(from("203.0.113.7"), env);
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("60");
    expect(await refused.json()).toEqual({ error: "Too many requests. Try again in 60 seconds." });
    expect((await worker.fetch(from("198.51.100.9"), env)).status).toBe(200);
    expect(asked).toEqual(["203.0.113.7", "198.51.100.9"]);
    // Not the endpoint: not counted. And with no binding there is no limit.
    expect((await worker.fetch(new Request("https://worker.example/"), env)).status).toBe(200);
    expect(asked).toHaveLength(2);
    expect((await worker.fetch(from("203.0.113.7"))).status).toBe(200);
  });
});

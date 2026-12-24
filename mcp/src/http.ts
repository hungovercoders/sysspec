import { createServer as createNodeServer, IncomingMessage, Server, ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { LIMITS, REFUSALS } from "./limits.js";
import { createServer } from "./server.js";
import { SpecSource } from "./source/types.js";

export interface HttpOptions {
  source: SpecSource;
  /** URL path the MCP endpoint is served at. Default /mcp. */
  path?: string;
  /** Host header values to accept (DNS-rebinding protection). Empty = any. */
  allowedHosts?: string[];
  /** The most bytes a request body may be. Default LIMITS.bodyBytes. */
  maxBodyBytes?: number;
  /** Requests a minute one client may make. 0, the default, is no limit:
   * a host that has a rate limiter of its own (a proxy, a platform) is
   * the better place for it. */
  rateLimit?: number;
  /** The request header that holds the client's address, where a proxy
   * is in front: without it every request comes from the proxy, and the
   * limit is one limit for everyone. Default: the socket's address. */
  clientAddressHeader?: string;
}

function refuse(res: ServerResponse, status: number, error: string, headers: Record<string, string> = {}): void {
  // Close after it: the rest of a body that was refused is not read.
  res.writeHead(status, { "content-type": "application/json", connection: "close", ...headers });
  res.end(JSON.stringify({ error }));
}

class TooLarge extends Error {}

/** The request body, read no further than it may be long. */
function body(req: IncomingMessage, most: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > most) {
        req.removeAllListeners("data");
        reject(new TooLarge());
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
    req.on("error", reject);
  });
}

/** Requests a minute, counted for each client in the minute it is in.
 * In memory and for one process: it bounds what one client can ask of
 * this server, and is not a quota shared between instances. */
export class RateLimit {
  private readonly counts = new Map<string, { minute: number; count: number }>();
  constructor(
    private readonly perMinute: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Seconds until the client may ask again, or 0 when it may now. */
  wait(client: string): number {
    const at = this.now();
    const minute = Math.floor(at / 60_000);
    const seen = this.counts.get(client);
    if (!seen || seen.minute !== minute) {
      // The clients of minutes past are forgotten, so the map stays the
      // size of one minute's callers.
      if (this.counts.size > 10_000) {
        for (const [key, value] of this.counts) if (value.minute !== minute) this.counts.delete(key);
      }
      this.counts.set(client, { minute, count: 1 });
      return 0;
    }
    seen.count += 1;
    if (seen.count <= this.perMinute) return 0;
    return Math.max(1, Math.ceil(((minute + 1) * 60_000 - at) / 1000));
  }
}

export const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);

/** The Host values a server takes. Named ones are the caller's. With
 * none named, a server bound to this machine alone takes this machine's
 * names: a page in a browser here cannot then be pointed at it by a
 * hostname of its own (DNS rebinding). Bound wider, the name it is
 * reached by is not ours to guess. */
export function hostsFor(named: string[], host: string, port: number): string[] {
  if (named.length || !LOOPBACK.has(host)) return named;
  return [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`];
}

/** A stateless streamable-HTTP MCP server as a plain Node http.Server —
 * no session store, so it runs unchanged behind any load balancer or
 * scale-to-zero container host. Each POST gets a fresh transport + server
 * pair (construction just registers a closure per tool).
 *
 * What a request may ask is bounded before a tool is reached: the body's
 * size, the messages in it, and - where a limit is set - how often one
 * client asks. limits.ts bounds what a tool is asked and answers.
 */
export function makeHttpServer(opts: HttpOptions): Server {
  const mcpPath = opts.path ?? "/mcp";
  const allowedHosts = opts.allowedHosts ?? [];
  const maxBody = opts.maxBodyBytes ?? LIMITS.bodyBytes;
  const limit = opts.rateLimit ? new RateLimit(opts.rateLimit) : null;
  const addressHeader = opts.clientAddressHeader?.toLowerCase();
  const server = createNodeServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== mcpPath) {
      const body =
        url.pathname === "/" || url.pathname === ""
          ? { name: "sysspec-mcp", endpoint: mcpPath, transport: "streamable-http" }
          : { error: `Not found. The MCP endpoint is ${mcpPath}.` };
      res.writeHead(url.pathname === "/" ? 200 : 404, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
      return;
    }
    if (limit) {
      const named = addressHeader ? req.headers[addressHeader] : undefined;
      // A forwarded-for list leads with the client.
      const client =
        (Array.isArray(named) ? named[0] : named)?.split(",")[0].trim() || req.socket?.remoteAddress || "unknown";
      const wait = limit.wait(client);
      if (wait > 0) {
        refuse(res, 429, REFUSALS.rate(opts.rateLimit!, wait), { "retry-after": String(wait) });
        return;
      }
    }
    let parsed: unknown;
    if (req.method === "POST") {
      const declared = Number(req.headers["content-length"] ?? "0");
      const tooLarge = REFUSALS.body(maxBody);
      if (declared > maxBody) {
        refuse(res, 413, tooLarge);
        return;
      }
      let text: string;
      try {
        text = await body(req, maxBody);
      } catch (err) {
        if (err instanceof TooLarge) refuse(res, 413, tooLarge);
        else refuse(res, 400, "The request body could not be read.");
        return;
      }
      try {
        parsed = JSON.parse(text);
      } catch {
        refuse(res, 400, REFUSALS.notJson);
        return;
      }
      if (Array.isArray(parsed) && parsed.length > LIMITS.batch) {
        refuse(res, 413, REFUSALS.batch(parsed.length));
        return;
      }
    }
    const mcp = createServer(opts.source);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      ...(allowedHosts.length
        ? { allowedHosts, enableDnsRebindingProtection: true }
        : {}),
    });
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      void transport.close();
      void mcp.close();
    };
    // JSON-response mode completes the response inside handleRequest, so
    // the finally is the deterministic close; the 'close' listener covers
    // premature client disconnects mid-request.
    res.on("close", cleanup);
    try {
      await mcp.connect(transport);
      await transport.handleRequest(req, res, parsed);
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
      }
    } finally {
      cleanup();
    }
  });
  // A client that sends its headers or its body a byte at a time is
  // dropped: a request is whole within half a minute or it is not one.
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  return server;
}

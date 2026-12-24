/** The MCP endpoint as a function of a web-standard Request: what a
 * Worker, Deno or Bun calls. It is the same server every other
 * deployment runs, with the same bounds on what a request may ask - a
 * platform's own limits are a hundred times wider than a tool call.
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { LIMITS, REFUSALS } from "./limits.js";
import { createServer } from "./server.js";
import { SpecSource } from "./source/types.js";

export interface WebOptions {
  source: SpecSource;
  /** URL path the MCP endpoint is served at. Default /mcp. */
  path?: string;
  /** The most bytes a request body may be. Default LIMITS.bodyBytes. */
  maxBodyBytes?: number;
}

function refuse(status: number, error: string, headers: Record<string, string> = {}): Response {
  return Response.json({ error }, { status, headers });
}

/** 429, as the Node server says it: for a host that counts requests itself. */
export function tooManyRequests(wait: number): Response {
  return refuse(429, REFUSALS.rate(null, wait), { "retry-after": String(wait) });
}

/** The body as text, read no further than it may be long. */
async function text(request: Request, most: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let out = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > most) {
      void reader.cancel();
      return null;
    }
    out += decoder.decode(value, { stream: true });
  }
  return out + decoder.decode();
}

export async function handle(request: Request, opts: WebOptions): Promise<Response> {
  const mcpPath = opts.path ?? "/mcp";
  const maxBody = opts.maxBodyBytes ?? LIMITS.bodyBytes;
  const url = new URL(request.url);
  if (url.pathname === "/") {
    return Response.json({ name: "sysspec-mcp", endpoint: mcpPath, transport: "streamable-http" });
  }
  if (url.pathname !== mcpPath) {
    return refuse(404, `Not found. The MCP endpoint is ${mcpPath}.`);
  }
  let parsed: unknown;
  if (request.method === "POST") {
    if (Number(request.headers.get("content-length") ?? "0") > maxBody) return refuse(413, REFUSALS.body(maxBody));
    const body = await text(request, maxBody);
    if (body === null) return refuse(413, REFUSALS.body(maxBody));
    try {
      parsed = JSON.parse(body);
    } catch {
      return refuse(400, REFUSALS.notJson);
    }
    if (Array.isArray(parsed) && parsed.length > LIMITS.batch) return refuse(413, REFUSALS.batch(parsed.length));
  }
  const server = createServer(opts.source);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(request, { parsedBody: parsed });
}

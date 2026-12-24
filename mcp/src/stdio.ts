#!/usr/bin/env node
/** Entry point for the sysspec MCP server.
 *
 * Two ways to serve the same read-only spec tools:
 *
 * - stdio (default) — how a repository's `.mcp.json` wires it up.
 * - http — stateless streamable HTTP for a hosted deployment (any container
 *   host), so remote clients connect with just a URL.
 *
 * Flags win over environment variables; the environment variables exist so
 * container platforms (which prefer env over argv) can configure the server
 * without a wrapper script.
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";
import { hostsFor, LOOPBACK, makeHttpServer } from "./http.js";
import { FsSpecSource } from "./source/fs.js";

/** The command this was started as: `sysspec mcp` runs the same server. */
const NAME = process.env.SYSSPEC_MCP_AS || "sysspec-mcp";

const USAGE = `usage: ${NAME} [--transport stdio|http] [--host HOST] [--port PORT]
                   [--path PATH] [--allowed-hosts HOSTS] [--rate-limit N]
                   [--client-address-header NAME]

Serve the sysspec read-only MCP tools over stdio or HTTP.

  --transport      stdio for local clients (default); http for a
                   URL-addressable server (env: SYSSPEC_MCP_TRANSPORT)
  --host           http only: interface to bind, e.g. 0.0.0.0 in a
                   container (default 127.0.0.1; env: HOST)
  --port           http only: port to bind (default 8080; env: PORT)
  --path           http only: URL path of the MCP endpoint
                   (default /mcp; env: SYSSPEC_MCP_PATH)
  --allowed-hosts  http only: comma-separated Host header values to accept,
                   e.g. mcp.example.com — requests carrying any other Host
                   are rejected (env: SYSSPEC_MCP_ALLOWED_HOSTS). Bound to
                   this machine alone (127.0.0.1, localhost, ::1) and given
                   none, only those names at the port are accepted
  --rate-limit     http only: requests a minute one client may make; over
                   it the answer is 429 with Retry-After (default 0, no
                   limit; env: SYSSPEC_MCP_RATE_LIMIT)
  --client-address-header
                   http only: the request header your proxy puts the
                   client's address in, e.g. x-forwarded-for — without it,
                   behind a proxy, the rate limit is one limit for every
                   client (env: SYSSPEC_MCP_CLIENT_ADDRESS_HEADER)

Whatever is in front of it, the server reads no request body over 1 MiB,
answers no call with more than 1 MiB, and bounds what each tool is asked.

SPECS_DIR must point at the suite to serve. Pointed at the fetch of a
pinned release (.contracts/specs, as \`sysspec pin\` wires it), the tools
answer for that one service at that release and say so; SYSSPEC_LOCK
names the lock where it is not the contracts.lock beside .contracts/.`;

function parseArgs(argv: string[]) {
  const opts = {
    transport: process.env.SYSSPEC_MCP_TRANSPORT ?? "stdio",
    host: process.env.HOST ?? "127.0.0.1",
    port: Number(process.env.PORT ?? "8080"),
    path: process.env.SYSSPEC_MCP_PATH ?? "/mcp",
    allowedHosts: process.env.SYSSPEC_MCP_ALLOWED_HOSTS ?? "",
    rateLimit: Number(process.env.SYSSPEC_MCP_RATE_LIMIT ?? "0"),
    clientAddressHeader: process.env.SYSSPEC_MCP_CLIENT_ADDRESS_HEADER ?? "",
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${arg} needs a value`);
      return v;
    };
    if (arg === "--transport") opts.transport = next();
    else if (arg === "--host") opts.host = next();
    else if (arg === "--port") opts.port = Number(next());
    else if (arg === "--path") opts.path = next();
    else if (arg === "--allowed-hosts") opts.allowedHosts = next();
    else if (arg === "--rate-limit") opts.rateLimit = Number(next());
    else if (arg === "--client-address-header") opts.clientAddressHeader = next();
    else if (arg === "--help" || arg === "-h") {
      console.log(USAGE);
      process.exit(0);
    } else throw new Error(`unknown argument: ${arg}`);
  }
  if (opts.transport !== "stdio" && opts.transport !== "http") {
    throw new Error(`--transport must be stdio or http, not ${opts.transport}`);
  }
  if (!Number.isInteger(opts.rateLimit) || opts.rateLimit < 0) {
    throw new Error("--rate-limit must be a whole number of requests a minute, or 0 for no limit");
  }
  return opts;
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const opts = parseArgs(argv);
  const source = new FsSpecSource(process.env.SPECS_DIR, process.env.SYSSPEC_LOCK || undefined);
  if (opts.transport === "stdio") {
    await createServer(source).connect(new StdioServerTransport());
    return;
  }
  const allowedHosts = opts.allowedHosts
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);
  const server = makeHttpServer({
    source,
    path: opts.path,
    allowedHosts: hostsFor(allowedHosts, opts.host, opts.port),
    rateLimit: opts.rateLimit,
    clientAddressHeader: opts.clientAddressHeader || undefined,
  });
  server.listen(opts.port, opts.host, () => {
    console.error(`sysspec-mcp serving http://${opts.host}:${opts.port}${opts.path}`);
    if (!LOOPBACK.has(opts.host)) {
      // Reachable from other machines: said once, where it starts.
      if (!allowedHosts.length) {
        console.error("  any Host header is accepted: name the hostname it is reached by with --allowed-hosts");
      }
      if (!opts.rateLimit) {
        console.error("  no rate limit: set one with --rate-limit, or at the proxy or platform in front");
      }
    }
  });
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

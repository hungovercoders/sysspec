/** The Cloudflare Worker entry: the one there is. An adopter deploys it
 * on its own (wrangler.jsonc beside this file), and the demo deploys it
 * behind its catalog (deploy/cloudflare/wrangler.jsonc, which routes
 * only /mcp here). Nothing else depends on this directory; the portable
 * deploy route is the Docker image (see mcp/README.md).
 *
 * Specs come from the bundle the build step generates
 * (scripts/bundle-specs.mjs), so a deploy is a snapshot of the suite at
 * deploy time. It imports the mcp source, not the committed dist: the
 * dist is bundled for Node.
 */
import { handle, tooManyRequests } from "../../src/web.js";
import { BundledSpecSource, SpecsBundle } from "../../src/source/bundle.js";
import bundleJson from "../../src/generated/specs-bundle.json" with { type: "json" };

const source = new BundledSpecSource(bundleJson as unknown as SpecsBundle);

/** Cloudflare's rate limiting binding, where the Worker is given one
 * (`ratelimits` in wrangler.jsonc). It counts in each Cloudflare
 * location and is approximate: it bounds what one client can spend, and
 * is not a quota. */
interface Env {
  MCP_RATE_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

export default {
  async fetch(request: Request, env?: Env): Promise<Response> {
    if (env?.MCP_RATE_LIMIT && new URL(request.url).pathname === "/mcp") {
      // Cloudflare sets it on every request; no client can.
      const client = request.headers.get("cf-connecting-ip") ?? "unknown";
      const { success } = await env.MCP_RATE_LIMIT.limit({ key: client });
      // The binding's period is a minute (wrangler.jsonc).
      if (!success) return tooManyRequests(60);
    }
    return handle(request, { source });
  },
};

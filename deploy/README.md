# Deploying the sysspec demo

The demo is live at **<https://demo.sysspec.dev>** (spec catalog at `/`, MCP
endpoint at `/mcp`); the tool's own website is at
**<https://sysspec.dev>**. Both are Cloudflare Workers in this repo, and
both custom domains are attached to their Worker in the Cloudflare
dashboard rather than declared in `wrangler.jsonc`, so a deploy never
touches DNS.

The demo is one deployable unit built from the same spec commit: the
generated docs site and the read-only spec MCP server. Anything that can
serve static files and run the stateless streamable-HTTP MCP server can
host it. The server keeps no session state and reads specs from a baked
bundle (`mcp/scripts/bundle-specs.mjs`), so there is no filesystem or
database dependency.

## Cloudflare (implemented, and what this repo's demo runs on)

One Worker (`deploy/cloudflare/`): the docs site as static assets at `/`,
the MCP server at `/mcp` via `nodejs_compat` (the unchanged `node:http`
server behind `httpServerHandler`).

- `cloudflare-deploy.yml` deploys on every main push.
- `cloudflare-preview.yml` uploads a version per PR with a stable
  `pr-<number>` preview alias and comments the URL. The preview is the
  *whole system* (docs + live MCP) at that PR's spec commit.
- Repo secrets: `CLOUDFLARE_API_TOKEN` (Workers Scripts:Edit) and
  `CLOUDFLARE_ACCOUNT_ID`.

Local run: `task catalog:build` with `DOCS_SITE_BASE=/`, then
`npm ci --prefix mcp && node mcp/scripts/bundle-specs.mjs` (the Worker
imports the baked specs bundle), then `npm run dev` in `deploy/cloudflare/`.

## The sysspec website (second Worker)

The tool's own website ([`website/`](../website/), which documents the
CLI, MCP server, plugin and the spec model rather than rendering a spec
catalog) deploys
as a separate static-assets-only Worker, `sysspec-site`, with the same
pattern: `site-deploy.yml` on main pushes touching `website/`,
`site-preview.yml` for per-PR `pr-<number>` preview aliases, the same two
Cloudflare secrets. The demo and site URLs are committed in
`website/src/lib/links.ts` and `website/astro.config.mjs`; the repo Actions
*variables* `SYSSPEC_DEMO_URL`, `SYSSPEC_DEMO_MCP_URL` and
`SYSSPEC_SITE_URL` stay as overrides for preview deployments that should
point at themselves rather than at production. First deploy: run
`site-deploy.yml` once via workflow_dispatch to bootstrap the Worker the
preview versions target.

Local run: `task site:serve`.

## AWS (known option, not implemented)

The same two halves map directly:

- **The site** uploads to S3 behind CloudFront, built with
  `DOCS_SITE_BASE=/`. PR previews would be a bucket prefix, a per-PR
  CloudFront Function-routed path, or AWS Amplify Hosting, which has
  built-in PR previews.
- **The MCP server** runs as-is from the published container image
  (`ghcr.io/hungovercoders/sysspec-mcp`, built by `mcp-image.yml`) on App
  Runner, Lambda (with the web adapter), or Fargate. It is a plain
  stateless HTTP server configured by `PORT`/`HOST` env vars, so
  scale-to-zero hosts work.

The split exists because AWS has no single primitive serving both halves;
on Cloudflare one Worker does. If AWS becomes a real target, mirror
`cloudflare-deploy.yml` with an OIDC role (`aws-actions/configure-aws-credentials`)
instead of an API-token secret.

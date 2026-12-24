# sysspec-mcp

**Documentation: <https://sysspec.dev/mcp/>.** The same server ships in
the [`sysspec`](https://www.npmjs.com/package/sysspec) CLI as
`sysspec mcp`, which is what a suite's `.mcp.json` runs; this package is
the server by itself.

Read-only MCP access to a sysspec suite: AsyncAPI, OpenAPI, ODCS data
contracts and Gherkin acceptance criteria, served as twenty-two narrow tools
(`get_system`, `list_services`, `get_service`, `list_clients`, `get_client`,
`list_domains`, `get_domain`, `list_concepts`, `get_concept`,
`list_channels`, `list_operations`,
`list_teams`, `get_team`,
`get_artifact`,
`get_message_schema`, `get_operation`, `get_data_contract`,
`get_acceptance_criteria`, `trace_channel`, `impact`, `validate_payload`,
`search_specs`), all annotated read-only and idempotent. One
TypeScript implementation behind every route in: stdio for local clients,
stateless streamable HTTP for a hosted URL. There is no write tool, and
reads are confined to artifacts a service manifest declares.

The server is a generic engine. The specs are per-repo data, pointed at
with `SPECS_DIR`.

`get_system` says what is being served (`serving`): the directory, the
repository and the commit, or for a bundle the commit it was built from.
Pointed at the fetch of a pinned release (`.contracts/specs`, with the
`contracts.lock` beside `.contracts/` or named by `SYSSPEC_LOCK`), the
server answers as a pinned view: one service at one release, and every
answer leads with `pinned_view` saying so. `sysspec pin` writes the
`.mcp.json` for that.

## Run it locally

```bash
# stdio (what a repository's .mcp.json wires up)
SPECS_DIR=./specs npx -y sysspec-mcp

# streamable HTTP on a port
SPECS_DIR=./specs npx -y sysspec-mcp --transport http --host 0.0.0.0 --port 8080
```

Env equivalents (container-friendly): `SYSSPEC_MCP_TRANSPORT`, `HOST`,
`PORT`, `SYSSPEC_MCP_PATH`, `SYSSPEC_MCP_ALLOWED_HOSTS`. See `--help`.
HTTP mode is stateless, with no session affinity needed, so it works
behind any load balancer or scale-to-zero platform. The MCP endpoint is `/mcp`;
`/` answers with a small info document.

## Serve it over a URL

The [Dockerfile](Dockerfile) packages the server with this repo's specs.
Build from the repo root:

```bash
docker build -f mcp/Dockerfile -t sysspec-mcp .
docker run --rm -p 8080:8080 sysspec-mcp
```

CI pushes this image to `ghcr.io/hungovercoders/sysspec-mcp`
(`:latest` and `:<commit sha>`) on every push to main, using only the
built-in `GITHUB_TOKEN`, so the image stays current with the specs
without any host being wired into the repo. Deployment is then just
pointing a host at the image; nothing here depends on which one:

- **Any Docker host, VPS or Coolify.** Deploy the GHCR image, or point
  Coolify at this repo with `mcp/Dockerfile` as the Dockerfile (build
  context: repo root) for build-on-push.
- **AWS.** App Runner or ECS pulling `ghcr.io/hungovercoders/sysspec-mcp`,
  port 8080.
- **Cloudflare.** Containers can run the same image (paid plan), or use
  the optional free-tier Worker:
  `cd mcp && npx wrangler deploy --config adapters/cloudflare/wrangler.jsonc`
  ([adapters/cloudflare/](adapters/cloudflare/) is a thin fetch entry over
  the same server, with specs bundled at deploy time. It is the one Worker
  entry point: the demo in `deploy/cloudflare/` deploys the same file
  behind its catalog).

Connect a client to whichever URL results:

```bash
claude mcp add sysspec --scope project --transport http https://<your-deploy>/mcp
```

## Hardening

The tools are read-only and confined to declared artifacts, so the blast
radius of an open endpoint is "someone reads the specs". If the specs are
not public:

- put an authenticating proxy (Cloudflare Access, an ALB with OIDC, ...)
  in front of the URL;
- set `SYSSPEC_MCP_ALLOWED_HOSTS=mcp.example.com` to reject requests
  carrying any other Host header (DNS-rebinding protection).

An open endpoint can also be made to work. The server bounds every
request itself (`src/limits.ts`): a body of 1 MiB, 16 messages a
request, 500 characters a string argument, 32 words a search, a 256 KiB
payload, a 1 MiB answer, 5 seconds a search. How often a client may ask
is the rate limit: `SYSSPEC_MCP_RATE_LIMIT=120` (requests a minute a
client; with `SYSSPEC_MCP_CLIENT_ADDRESS_HEADER=x-forwarded-for` behind
a proxy) for the Node server and the image, and `ratelimits` in
`wrangler.jsonc` for the Worker. The
[Hardening section of the docs](https://sysspec.dev/mcp/#hardening) has
the table and what each refusal says.

## Development

```bash
cd mcp
npm install
npm test            # tool contract (fs + bundled sources), stdio + http e2e
npm run build       # dist/ is committed; this repository's .mcp.json runs it directly
```

`dist/browser.mjs` is the tools with no server: `createTools(bundle).call(name, args)`
over a bundled suite, with nothing from Node. Given the bundle's index and
a function that reads a part (`createTools(index, loadPart)`, as `splitBundle`
divides one), it reads a service's files when a call needs them. The build copies it into the
catalog template (`cli/templates/init/docs-site/src/lib/spec-tools.mjs`), where
the "Ask these specs" page runs it; `task check:mcp:dist` fails when they differ.

`dist/stdio.mjs` is a dependency-free bundle committed to the repo so this
repository's own `.mcp.json` can run the server from a checkout with nothing
but node. `task check:mcp:dist` fails CI when it is stale, so rebuild and
commit after changing `src/`.

Behavioral contract notes live in `src/core.ts`; the test suite in
`test/tools.test.ts` pins the tool contract and runs against this repo's
real `specs/` tree.

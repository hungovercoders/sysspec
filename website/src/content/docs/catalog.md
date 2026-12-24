---
title: The catalog
description: What the catalog contains, how to host it anywhere, how to give a pull request a preview, and how to serve your own MCP endpoint beside it.
---

The catalog is the website generated from a suite: what every service
does, who owns it and what depends on it, for the people who will never
open the repository. It is built from the specs and nothing else, so it
cannot say something the specs do not.

```bash title="in the spec repo"
task catalog:serve     # on this machine, with live reload
task catalog:build     # into ./site
task catalog:check     # the built site holds up in a browser
```

Its source ships with the CLI, so a suite keeps no copy and a new
sysspec is a new catalog ([Upgrading](/upgrading/)). `sysspec catalog
eject` copies the source into `docs-site/` for a suite that wants to
change it; from then on that copy is the suite's own to keep up.

## What is in it

| Page | What it answers |
| --- | --- |
| **Overview** | What the system is, and the graph of its services, clients and external systems |
| **A service** | Its summary, owner, version and status; what it produces, consumes and calls, and who uses it; each contract rendered (OpenAPI, AsyncAPI, data contract); its scenarios and service levels; its releases and what each changed |
| **Channels** | Every event channel: who produces it, who consumes it, its message |
| **Fields** | Every field of every contract, by name, with where it is used |
| **Clients** | Each UI, integration or report: what it calls and reads, and its journeys |
| **Domains** and **Teams** | What each domain holds and means; what each team owns and how to reach it |
| **What's new** | The newest releases across the suite, and a feed to subscribe to |
| **This change** | On a build of specs that differ from their base: what the change does and who it reaches |
| **Ask these specs** | Worked answers, the MCP tools to run in the page, a payload checker, and how to connect a client |
| **Implementing** and **Consuming** | How to build a service of this suite, or a client of one, from a pin |

Search is built in, and works with no server. Nothing on any page is
loaded from another host.

## Hosting it

The scaffold publishes to **GitHub Pages** on every merge to `main`:
set the repository's Pages source to GitHub Actions, and the `pages`
workflow does the rest.

Anywhere else, the catalog is a directory of static files:

```bash title="in the spec repo"
task catalog:build -- --base-path /
```

- `--base-path` is the path the site is served under: `/` for a host or
  subdomain of its own, `/specs` if it lives at `example.com/specs`. In
  GitHub Actions it defaults to `/<repository>`, which is what Pages
  needs, so say it when deploying anywhere else from a workflow.
- Upload `./site` to whatever serves files: an object store behind a
  CDN, Cloudflare Pages, Netlify, an internal web server. There is
  nothing to run.
- Build with the full history (`fetch-depth: 0`): the release pages are
  read from the `<service>/v<version>` tags.
- A private catalog is the host's to arrange. The site has no sign-in of
  its own; put it behind the access control you already have.

## A preview for a pull request

A catalog built from a branch has a **This change** page, with the
[change report](/gates-and-ci/#what-a-change-reaches-before-it-merges)
linked into the services, channels and teams it names. The scaffold
builds the catalog on a pull request, in `ci (catalog)`, and deploys it
only from `main`, so to read that page a reviewer needs the build
somewhere.

The plainest way keeps the built site as an artifact of the run:

```yaml title=".github/workflows/catalog-preview.yml"
name: catalog-preview

on:
  pull_request:

permissions:
  contents: read

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: jdx/mise-action@v5
      - run: task catalog:build -- --base-path /
      - uses: actions/upload-artifact@v4
        with:
          name: catalog
          path: site
```

On a pull request the change is read against the branch it targets, as
the gates read it. Download the artifact from the run, and serve the
folder (`npx serve catalog`).
For a link in the pull request instead, deploy `./site` from the same
job to a host that gives each branch an address; most static hosts do.
The sysspec repository does this for its own demo, with a Cloudflare
Worker for each pull request.

## Your own MCP endpoint

The catalog's **Ask these specs** page runs the tools in the browser,
which needs nothing hosted. An endpoint is for agents and clients that
cannot start a local process, and for everyone who should be asking the
same commit.

- **The image.** The `sysspec-mcp-image.yml` workflow bakes `specs/`
  into an image of the server and pushes it to your registry on GitHub:

  ```yaml title=".github/workflows/mcp-image.yml"
  name: mcp-image
  on:
    push:
      branches: [main]
  permissions:
    contents: read
    packages: write
  jobs:
    image:
      uses: hungovercoders/sysspec/.github/workflows/sysspec-mcp-image.yml@v0
  ```

  Run it on any container host, port 8080; the endpoint is `/mcp`.
- **Without a container:** `sysspec mcp --transport http` anywhere the
  specs are checked out.
- [Serve it over a URL](/mcp/#serve-it-over-a-url) has the hosts, and
  [Hardening](/mcp/#hardening) what to set before it is public: the
  hostnames it answers to and a rate limit.

Then tell the suite where it is, and the catalog and `get_system` will
tell everyone else:

```yaml title="specs/system.yaml"
mcp: https://specs.example.com/mcp
```

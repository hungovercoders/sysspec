#!/usr/bin/env node
/** The `sysspec` command - deterministic gates, lint, docs and mock
 * orchestration for a contract-first service specs. Run from the specs
 * repo's root.
 *
 * The flag parser lives in args.ts; the `--` tail split happens here,
 * before parsing.
 */

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Args } from "./args.js";
import { runBump } from "./bump.js";
import { runChange } from "./change.js";
import * as compat from "./compat.js";
import * as contracts from "./contracts.js";
import { checkDiagrams } from "./docs-gen.js";
import { runData } from "./docs-data.js";
import * as intent from "./intent.js";
import * as linters from "./lint.js";
import { runLint as manifestLint } from "./manifest-lint.js";
import * as mocks from "./mocks.js";
import { runBundle, runParity, runServe } from "./mocks-serve.js";
import { runNull } from "./nullsvc.js";
import { runOutline } from "./outline.js";
import { checkEvidence, DEFAULT_RECORD, readContract, startProxy } from "./proxy.js";
import { ownVersion, runInit } from "./scaffold.js";
import { runSiteCheck } from "./site-check.js";
import { readProtocol, runTemplateCheck } from "./template-check.js";
import * as surface from "./surface.js";
import { runTeamsCheck } from "./team-members.js";
import { runCodeowners } from "./codeowners.js";
import { defaultBase, envFlag, Exit, scopedService } from "./util.js";
import { CHANGED_FLAGS, nothingInScope, SCOPE_FLAGS, scopeFrom } from "./scope.js";
import { judged } from "./verdicts.js";
import * as versioning from "./versioning.js";

const USAGE = `usage: sysspec <command> <subcommand> [flags]

commands:
  check version|compat|intent|surface   diff-based gates against a base ref
  check teams                           declared team members against GitHub's
  codeowners [--check]                  CODEOWNERS, written from who owns what
  bump [--level patch|minor|major]       write the version bumps a spec change owes
  change [--base <ref>] [--format md|json] what a change does, whether the gates allow it, who it reaches
  lint manifest|specs|features|datacontracts
  docs data|diagrams
  site check --dir <built site>          links, phones, accessibility, outside requests
  init <dir> --org <reverse-dns> [--system <title>] [--domain <name>]
  mocks up|down|load|test|watch|serve|bundle
  contract test
  null run --results <file> -- <suite command>
  outline operations|http [--service-dir <dir>] what follows from a service's specs
  template check [--dir <dir>] [--peer <dir>]   a stack template against the template protocol

in the repository of an implementation or a consumer:
  pin <service>[@version] --repo <owner/repo>   write contracts.lock
  fetch                                         the pinned surface, read-only, into .contracts/
  verify --base-url <url> -- <suite command>    the definition of done
  proxy --target <url>                          hold a suite's exchanges to the contract, and record them
  evidence check                                what the recorded run reached

sysspec <command> --help shows a command's flags; sysspec --version its version.`;

const HELP: Record<string, string> = {
  check: `usage: sysspec check version|compat|intent|surface|teams [flags]

  version   a changed gated artifact bumps its manifest version and the
            service version, upwards only; an artifact major forces a
            service major
  compat    a breaking contract change carries a major bump
  intent    every schema element added is named in a feature file
  surface   changes under --paths bump the version in --version-file
  teams     the members teams.yaml declares are the members of the GitHub
            team it names; not a diff - it asks GitHub, with $GH_TOKEN or
            $GITHUB_TOKEN (a token that can read the organisation's teams)

flags:
  --base <ref>             base to diff against (default $SYSSPEC_BASE, else
                           origin/$GITHUB_BASE_REF, else origin/main)
  --specs-dir <dir>        specs root (default specs)
  --service <name,...>     version, compat, intent: these services only
  --domain <name>          version, compat, intent: the services of a domain
  --team <name>            version, compat, intent: the services a team owns
                           (teams: one team only)
  --version-file <file>    surface: the JSON or TOML file holding the version
  --json-key <key>         surface: dotted key of the version (default version)
  --paths <a/,b/>          surface: comma-separated path prefixes
  --allow-missing-base     skip, even in CI, when the base ref does not exist
  --api-url <url>          teams: the GitHub API (default $GITHUB_API_URL,
                           else https://api.github.com)`,
  codeowners: `usage: sysspec codeowners [flags]

  Write GitHub's CODEOWNERS from the manifests: each service's folder and
  mock examples to its owner, each client's folder to its owner, each
  domain's concepts file to the domain's owner, and the rest of the specs
  root to the owner system.yaml names. An owner is a team in teams.yaml,
  and is written as the GitHub team it names (github: <org>/<team-slug>).

  It writes a marked block and leaves every other line of the file as it
  is. With "require review from Code Owners" on the branch, a change to a
  contract then needs its owner's approval.

  An owner that names no GitHub team is left out with a warning; where
  domains.yaml sets strict_ownership, it is refused.

flags:
  --check                  fail when the committed block is not what the
                           manifests say; a file with no such block passes
  --out <file>             the file (default: the CODEOWNERS the repository
                           has, else .github/CODEOWNERS)
  --specs-dir <dir>        specs root (default specs)
  --mocks-dir <dir>        mock examples (default mocks)`,
  change: `usage: sysspec change [flags]

  What the working tree would do if it merged, against the base:
  what it changes, in a reader's terms (operations, fields, responses,
  messages, columns, scenarios); whether the diff gates allow it, run
  as they are; and who it reaches - the services and clients that use
  what changed, their teams, and the journeys that take it.

  A report, not a gate: it exits 0 whether the change is allowed or
  refused, and says which.

flags:
  --base <ref>             base to diff against (default as for check)
  --specs-dir <dir>        specs root (default specs)
  --format <md|json>       Markdown for a pull request comment (default),
                           or the data the catalog's page renders
  --service <name,...>     the change as far as these services go
  --domain <name>          ... as far as a domain's services go
  --team <name>            ... as far as a team's services go`,
  bump: `usage: sysspec bump [flags]

  For every gated artifact changed since the base and not yet bumped:
  a major when the change is breaking, otherwise --level. Writes the
  version to service.yaml, the contract's own version and the mock
  example files that name it, and moves the service version to match.

flags:
  --level <level>          patch, minor or major for a compatible change
                           (default minor); a breaking change is a major
  --base <ref>             base to diff against (default as for check)
  --specs-dir <dir>        specs root (default specs)
  --mocks-dir <dir>        mock examples (default mocks)
  --service <name,...>     these services only
  --domain <name>          the services of a domain
  --team <name>            the services a team owns
  --allow-missing-base     skip, even in CI, when the base ref does not exist`,
  lint: `usage: sysspec lint manifest|specs|features|datacontracts [flags]

  manifest       manifests against contracts and the spec graph
  specs          Spectral over the OpenAPI and AsyncAPI contracts
  features       gherkin-lint over the acceptance criteria
  datacontracts  ODCS 3.2 schema, datacontract-cli and Spectral

  A scoped run holds what is the named services' own; what is the
  suite's (system.yaml, teams, domains, concepts) is held by a full run.
  The scopes narrow each other: --domain sales --changed is what changed
  in sales.

flags:
  --specs-dir <dir>      specs root (default specs)
  --service <name,...>   these services only
  --domain <name>        the services and clients of a domain
  --team <name>          the services and clients a team owns
  --changed              the services and clients with a file that differs
                         from the base; everything, when what changed is
                         the suite's own or a ruleset
  --base <ref>           with --changed: the base (default as for check)
  --mocks-dir <dir>      with --changed: mock examples (default mocks)`,
  docs: `usage: sysspec docs data|diagrams [flags]

  data       write the spec data the docs site renders; when the specs
             differ from the base it carries that change too (sysspec
             change), and the site gains a "This change" page
  diagrams   parse every mermaid diagram in the generated site

flags:
  --specs-dir <dir>   specs root (default specs)
  --site-dir <dir>    docs site (default docs-site)
  --mocks-dir <dir>   data: mock examples (default mocks)
  --base <ref>        data: base the change is read against (default as
                      for check)
  --no-change         data: leave the change out
  --docs-dir <dir>    diagrams: extra markdown docs (default docs)`,
  site: `usage: sysspec site check [flags]

  check   hold a built site to what a build cannot tell you: every
          internal link and anchor resolves; no page scrolls sideways at
          390, 768 or 1440 wide; no console error; no request to a host
          other than the site's own; no page fetches more than the
          budget from its own site; no serious accessibility violation
          (axe, WCAG 2 A and AA) in the light or the dark theme

flags:
  --dir <dir>       the built site (default site)
  --base <path>     the path the site is served under (default /)
  --budget-kb <n>   what a page may weigh as served (default 1500; 0 is off)
  --links-only      the link check alone: no browser is started
  --sample          load in the browser the largest page of each kind,
                    where a kind has more than 8 pages: a catalog of
                    hundreds of services is a handful of templates.
                    Every link of every page is still checked. A
                    page's kind is the elements and classes it is made
                    of, so use it on a generated site, not one written
                    by hand

The browser passes (a theme and a width each) run three at a time;
$SYSSPEC_SITE_CHECK_JOBS changes that - 1 on a machine with a core to spare.`,
  init: `usage: sysspec init <dir> --org <reverse-dns> [flags]

flags:
  --org <reverse-dns>      event namespace, e.g. com.acme (required)
  --system <title>         the system's display name
  --domain <name>          the business domain
  --sysspec-repo <o/r>     where the reusable workflows live
                           (default hungovercoders/sysspec)`,
  mocks: `usage: sysspec mocks up|down|load|test|watch|serve|bundle [flags]

  up, down   start or stop the Microcks stack
  load       upload every contract and example to Microcks
  test       smoke-test the loaded mocks; with --serve, the same suite
             against mocks this command serves itself (no Docker)
  watch      print the events published on --channel
  serve      serve the mocks straight from the specs and examples, on
             Microcks' URL shapes, with no Docker
  bundle     write the served mocks as one JSON file another runtime
             can serve

flags:
  --compose-file <file>      up, down, load: compose file (default: bundled)
  --service <name>           load, test, serve, bundle: one service only
  --specs-dir <dir>          load, test, serve, bundle: specs root
                             (default specs; for a pin, pass
                             .contracts/specs)
  --mocks-dir <dir>          load, test, serve, bundle: examples
                             (default mocks; for a pin, pass
                             .contracts/mocks)
  --microcks-url <url>       default http://localhost:8585
  --async-minion-url <url>   default http://localhost:8081; the served
                             mocks' own address to watch those
  --channel <address>        watch: <Title>/<version>/<operation> (required)
  --serve                    test: against mocks served by this command
  --port <n>                 serve: default 8686; test --serve: any free
  --host <address>           serve: default 127.0.0.1
  --out <file>               bundle: where to write it (required)
  --source <text>            bundle: what it was built from, e.g. a commit`,
  contract: `usage: sysspec contract test [flags]

flags:
  --service <name>          one service only
  --specs-dir <dir>         specs root (default specs)
  --microcks-url <url>      default http://localhost:8585
  --rest-endpoint <url>     the implementation's REST base URL
  --async-endpoint <url>    the implementation's broker endpoint`,
  pin: `usage: sysspec pin <service>[@version] [flags]
       sysspec pin --check

  Writes contracts.lock: the service's newest release tag (or the version
  named) and the commit that tag names. Also keeps .contracts/ out of git,
  and writes .mcp.json beside the lock (or adds a sysspec server to the
  one there) so the MCP tools answer from the pinned release.

flags:
  --repo <owner/repo>   the spec repo, or a git URL or path (default: the
                        repo the lock already names)
  --lock <file>         default contracts.lock
  --client <name>       a client of the spec repo: fetch brings its
                        journeys (specs/<name>/) with the pin, and a
                        later pin keeps it
  --no-mcp              leave .mcp.json alone
  --check               change nothing: fail unless the lock's sha is the
                        commit its tag names`,
  fetch: `usage: sysspec fetch [flags]

  Checks out specs/<service> and mocks/ at the pinned commit into
  .contracts/, replacing what is there, with the specs write-protected.
  A lock that names a client brings specs/<client>/ too: its journeys.

flags:
  --repo <owner/repo>   default: the repo the lock names
  --lock <file>         default contracts.lock
  --dir <dir>           default .contracts`,
  verify: `usage: sysspec verify --base-url <url> [flags] -- <suite command>
       sysspec verify --against-mocks [flags] -- <suite command>

  An implementation (--base-url): the suite passes against it, run
  through a recording proxy that holds every exchange to the contract;
  the run record shows every documented response returned, every
  published event seen and every received message delivered; the suite
  fails, every scenario, against a service that answers 200 {};
  schemathesis fuzzes its OpenAPI. With --rest-endpoint or
  --async-endpoint the mock examples are replayed against it too.
  A consumer (--against-mocks): the suite passes against the pinned
  mocks, and fails against the service that answers 200 {}. The mocks
  are served by this command from the pin, with no Docker; --microcks
  runs it against the Microcks stack instead.

  The suite command reads BASE_URL and writes cucumber JSON to
  $SYSSPEC_RESULTS; against mocks it also gets SYSSPEC_REST_URL and
  SYSSPEC_EVENTS_URL. Against an implementation it gets
  SYSSPEC_EVIDENCE_URL: POST { operation, payload } to
  $SYSSPEC_EVIDENCE_URL/delivered for each message it delivers, and to
  /published for an event seen on a transport the proxy cannot listen to.

flags:
  --base-url <url>         how this machine reaches the implementation
  --events-url <ws-url>    where its events can be listened for, one
                           socket per send operation at <url>/<operation>
  --proxy-port <n>         the recording proxy (default 9098)
  --record <file>          the run record (default .sysspec/run-record.json)
  --rest-endpoint <url>    replay the mock examples too: how the mock
                           stack's containers reach the implementation
  --async-endpoint <url>   and where they hear its events (ws://, kafka://, ...)
  --against-mocks          verify a consumer
  --microcks               with --against-mocks: the Microcks stack
                           (Docker), for examples the served mocks refuse
  --results <file>         cucumber JSON the suite writes (default .null-results.json)
  --null-port <n>          default 9099
  --timeout <s>            per suite run (default 300)
  --lock <file>            default contracts.lock
  --dir <dir>              the fetch (default .contracts)
  --compose-file <file>    the mock stack (default: bundled)
  --microcks-url <url>     default http://localhost:8585
  --async-minion-url <url> default http://localhost:8081`,
  proxy: `usage: sysspec proxy --target <url> [flags]

  Serves a recording proxy until interrupted: point a suite's base URL
  at it, in any language. Every exchange is held to the contract and
  added to the run record, which 'sysspec evidence check' then reads.

flags:
  --target <url>        the implementation (required)
  --port <n>            default 9098
  --record <file>       default .sysspec/run-record.json
  --events-url <ws-url> listen for each published event at <url>/<operation>
  --service-dir <dir>   the service's specs (default: the pinned fetch)
  --lock <file>         default contracts.lock
  --dir <dir>           the fetch (default .contracts)`,
  outline: `usage: sysspec outline operations|http [flags]

  What a service's specs decide without anybody's judgement, for a
  template or an editor to start from.

  operations  every operation of the contracts (HTTP, send, receive)
              with the scenarios tagged @operation:<id> and their
              sentences: the stubs a stack has to grow
  http        one ready-to-send request per HTTP operation, in the
              .http format, bodies sampled from the schemas

flags:
  --service-dir <dir>   the service's specs (default: the pinned fetch)
  --lock <file>         default contracts.lock
  --dir <dir>           the fetch (default .contracts)
  --out <file>          write here instead of standard output
  --check               fail unless --out is what the specs produce
  --format json|md      operations only (default json)`,
  template: `usage: sysspec template check [flags]

  Holds a stack template, or a repository made from one, to the
  template protocol shipped with this CLI: the tasks every template
  offers by name, where the specs live, components.json, and the run
  record a full feature run writes.

flags:
  --dir <dir>     the template (default .)
  --peer <dir>    another template: the files the protocol names as
                  stack-neutral must be the same in both
  --record        fail when the run record is missing (after a full run)
  --protocol      print the protocol and stop`,
  evidence: `usage: sysspec evidence check [flags]

  Reads a run record: fails unless every exchange was valid, every
  response the contract documents was returned, every event it says is
  published was seen and every message it says is received was delivered.

flags:
  --record <file>       default .sysspec/run-record.json
  --service-dir <dir>   the service's specs (default: the pinned fetch)
  --lock <file>         default contracts.lock
  --dir <dir>           the fetch (default .contracts)`,
  null: `usage: sysspec null run --results <file> [flags] -- <suite command>

  Runs the suite against a service that answers 200 {} to everything:
  every scenario must fail, or its step bindings prove nothing.

flags:
  --results <file>   cucumber JSON the suite writes (required)
  --port <n>         null service port (default 9099)
  --timeout <s>      suite timeout in seconds (default 300)`,
};

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  let tail: string[] = [];
  const split = argv.indexOf("--");
  if (split !== -1) {
    tail = argv.slice(split + 1);
    argv = argv.slice(0, split);
  }

  if (argv[0] === "--version") {
    console.log(ownVersion());
    return 0;
  }
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    console.log(HELP[argv.find((a) => !a.startsWith("-")) ?? ""] ?? USAGE);
    return 0;
  }

  // Flags may sit anywhere, before or after the subcommand: parse the
  // whole line, then read the command words from what is left.
  const args = new Args(argv, "sysspec");
  const [command, sub, ...extra] = args.positional;
  // These take no subcommand: a word after them is a mistake, except
  // pin's <service>.
  if ((command === "fetch" || command === "verify" || command === "proxy") && sub) extra.unshift(sub);
  const usage = `sysspec ${command ?? ""} ${sub ?? ""}`.trim();
  args.usage = usage;
  // Stray words must not be silently ignored: `lint specs orders` would
  // lint every service while looking like it linted one.
  if (extra.length) {
    throw new Exit(
      `${usage}: unexpected argument '${extra[0]}'` +
        (command === "lint" || command === "check" ? " - did you mean --service?" : ""),
    );
  }

  if (command === "check") {
    // --base, else SYSSPEC_BASE / the PR's base branch / origin/main.
    const base = args.get("base", defaultBase())!;
    const specsDir = args.get("specs-dir", "specs")!;
    // The flag, or SYSSPEC_ALLOW_MISSING_BASE for callers that cannot
    // change the command line (the reusable workflow's scaffolded Taskfile).
    const allowMissing = args.bool("allow-missing-base") || envFlag("SYSSPEC_ALLOW_MISSING_BASE");
    if (sub === "version" || sub === "compat" || sub === "intent") {
      args.only("base", "specs-dir", "allow-missing-base", ...SCOPE_FLAGS);
      const scope = scopeFrom(args, specsDir);
      if (nothingInScope(scope, "service or client to check")) return 0;
      const gate = {
        version: () => versioning.runGate(base, specsDir, allowMissing, scope),
        compat: (observe?: (result: compat.CompatResult) => void) => compat.runGate(base, scope, specsDir, allowMissing, observe),
        intent: () => intent.runGate(base, scope, specsDir, allowMissing),
      }[sub];
      // A verdict on some services is not the suite's: only a whole run is kept.
      return scope === null ? judged(`check:${sub}`, base, specsDir, gate) : gate();
    }
    if (sub === "teams") {
      args.only("specs-dir", "team", "api-url");
      return runTeamsCheck(specsDir, {
        team: args.get("team"),
        apiUrl: args.get("api-url", process.env.GITHUB_API_URL || "https://api.github.com")!,
        token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN || null,
      });
    }
    if (sub === "surface") {
      args.only("base", "specs-dir", "version-file", "json-key", "paths", "allow-missing-base");
      return surface.runGate(
        base,
        args.require("version-file"),
        args.get("json-key", "version")!,
        args.require("paths").split(",").filter(Boolean),
        allowMissing,
      );
    }
  }
  if (command === "codeowners") {
    if (sub) extra.unshift(sub);
    if (extra.length) throw new Exit(`sysspec codeowners: unexpected argument '${extra[0]}'`);
    args.only("specs-dir", "mocks-dir", "out", "check");
    return runCodeowners(args.get("specs-dir", "specs")!, {
      out: args.get("out") ?? null,
      check: args.bool("check"),
      mocksDir: args.get("mocks-dir", "mocks")!,
    });
  }
  if (command === "change") {
    if (sub) extra.unshift(sub);
    if (extra.length) throw new Exit(`sysspec change: unexpected argument '${extra[0]}'`);
    args.only("base", "specs-dir", "format", ...SCOPE_FLAGS);
    const format = args.get("format", "md")!;
    if (format !== "md" && format !== "json") throw new Exit(`sysspec change: --format is md or json, got '${format}'`);
    const specsDir = args.get("specs-dir", "specs")!;
    return runChange(args.get("base", defaultBase())!, specsDir, format, true, scopeFrom(args, specsDir));
  }
  if (command === "bump") {
    if (sub) extra.unshift(sub);
    if (extra.length) throw new Exit(`sysspec bump: unexpected argument '${extra[0]}'`);
    args.only("level", "base", "specs-dir", "mocks-dir", "allow-missing-base", ...SCOPE_FLAGS);
    return runBump(
      args.get("base", defaultBase())!,
      scopeFrom(args, args.get("specs-dir", "specs")!),
      args.get("specs-dir", "specs")!,
      args.get("mocks-dir", "mocks")!,
      args.get("level", "minor")!,
      args.bool("allow-missing-base") || envFlag("SYSSPEC_ALLOW_MISSING_BASE"),
    );
  }
  if (command === "lint") {
    args.only("specs-dir", "mocks-dir", ...SCOPE_FLAGS, ...CHANGED_FLAGS);
    const specsDir = args.get("specs-dir", "specs")!;
    if (args.given("base") && !args.bool("changed")) throw new Exit(`sysspec lint ${sub}: --base goes with --changed`);
    const service = scopeFrom(args, specsDir, {
      changed: true,
      base: args.get("base", defaultBase())!,
      mocksDir: args.get("mocks-dir", "mocks")!,
    });
    if (nothingInScope(service, "service or client to lint")) return 0;
    if (sub === "manifest") return manifestLint(service, specsDir);
    if (sub === "specs") return linters.specs(service, specsDir);
    if (sub === "features") return linters.features(service, specsDir);
    if (sub === "datacontracts") return linters.datacontracts(service, specsDir);
  }
  if (command === "init") {
    // argparse form: sysspec init <dir> --org com.acme [--system "Acme Commerce"]
    //                [--domain Commerce] [--sysspec-repo o/r]
    args.only("org", "system", "domain", "sysspec-repo");
    const dir = sub;
    if (!dir) throw new Exit("sysspec init: a target directory is required");
    return runInit(
      dir,
      args.require("org"),
      args.get("sysspec-repo", "hungovercoders/sysspec")!,
      args.get("system"),
      args.get("domain"),
    );
  }
  if (command === "docs") {
    const specsDir = args.get("specs-dir", "specs")!;
    if (sub === "data") {
      args.only("specs-dir", "site-dir", "mocks-dir", "base", "no-change");
      return runData(
        specsDir,
        args.get("site-dir", "docs-site")!,
        args.get("mocks-dir", "mocks")!,
        args.bool("no-change") ? null : args.get("base", defaultBase())!,
      );
    }
    if (sub === "diagrams") {
      args.only("specs-dir", "docs-dir", "site-dir");
      return checkDiagrams(specsDir, args.get("docs-dir", "docs")!, args.get("site-dir", "docs-site")!);
    }
  }
  if (command === "site" && sub === "check") {
    args.only("dir", "base", "links-only", "budget-kb", "sample");
    const budget = args.get("budget-kb");
    if (budget !== undefined && budget !== null && !/^\d+$/.test(budget)) {
      throw new Exit("site check: --budget-kb takes a whole number of KB (0 turns the budget off)");
    }
    return runSiteCheck(
      args.get("dir", "site")!,
      args.get("base") ?? undefined,
      args.bool("links-only"),
      budget ? Number(budget) : undefined,
      args.bool("sample"),
    );
  }
  if (command === "mocks") {
    // serve and bundle are the Docker-free half: they read the specs and
    // the example artifacts directly, with no Microcks stack to start.
    if (sub === "serve") {
      args.only("service", "specs-dir", "mocks-dir", "port", "host");
      return runServe(
        scopedService(args.get("specs-dir", "specs")!, args.get("service")),
        args.get("specs-dir", "specs")!,
        args.get("mocks-dir", "mocks")!,
        args.int("port", 8686),
        args.get("host", "127.0.0.1")!,
      );
    }
    if (sub === "bundle") {
      args.only("service", "specs-dir", "mocks-dir", "out", "source");
      return runBundle(
        scopedService(args.get("specs-dir", "specs")!, args.get("service")),
        args.get("specs-dir", "specs")!,
        args.get("mocks-dir", "mocks")!,
        args.require("out"),
        args.get("source"),
      );
    }
    // The smoke suite doubles as the parity gate: --serve runs it against a
    // bundle this process serves, rather than against the Microcks stack.
    if (sub === "test" && args.has("serve")) {
      args.only("serve", "service", "specs-dir", "mocks-dir", "port");
      return runParity(
        scopedService(args.get("specs-dir", "specs")!, args.get("service")),
        args.get("specs-dir", "specs")!,
        args.get("mocks-dir", "mocks")!,
        args.int("port", 0),
      );
    }
    if (sub === "watch") {
      args.only("channel", "async-minion-url");
      return mocks.watch(
        args.require("channel"),
        args.get("async-minion-url", "http://localhost:8081")!,
      );
    }
    if (sub === "up" || sub === "down") {
      args.only("compose-file");
      // Resolved only here: the bundled fallback materializes .sysspec/,
      // which a typo'd subcommand must not leave behind.
      const compose = mocks.composeFile(args.get("compose-file"));
      return sub === "up" ? mocks.up(compose) : mocks.down(compose);
    }
    if (sub === "load" || sub === "test") {
      const service = scopedService(args.get("specs-dir", "specs")!, args.get("service"));
      const specsDir = args.get("specs-dir", "specs")!;
      const mocksDir = args.get("mocks-dir", "mocks")!;
      const microcksUrl = args.get("microcks-url", "http://localhost:8585")!;
      const minionUrl = args.get("async-minion-url", "http://localhost:8081")!;
      if (sub === "load") {
        args.only("compose-file", "service", "specs-dir", "mocks-dir", "microcks-url", "async-minion-url");
        const compose = mocks.composeFile(args.get("compose-file"));
        return mocks.load(service, specsDir, mocksDir, microcksUrl, minionUrl, compose);
      }
      args.only("service", "specs-dir", "mocks-dir", "microcks-url", "async-minion-url");
      return mocks.test(service, specsDir, mocksDir, microcksUrl, minionUrl);
    }
  }
  if (command === "contract" && sub === "test") {
    args.only("service", "specs-dir", "microcks-url", "rest-endpoint", "async-endpoint");
    return mocks.contract(
      scopedService(args.get("specs-dir", "specs")!, args.get("service")),
      args.get("specs-dir", "specs")!,
      args.get("microcks-url", "http://localhost:8585")!,
      args.get("rest-endpoint"),
      args.get("async-endpoint"),
    );
  }
  if (command === "pin") {
    args.only("repo", "lock", "check", "client", "no-mcp");
    const lock = args.get("lock", "contracts.lock")!;
    if (args.bool("check")) {
      if (sub) throw new Exit("sysspec pin --check: takes no service - it checks the lock as written");
      return contracts.checkPin(args.get("repo"), lock);
    }
    return contracts.pin(sub, args.get("repo"), lock, args.get("client"), !args.bool("no-mcp"));
  }
  if (command === "fetch") {
    args.only("repo", "lock", "dir");
    return contracts.fetch(
      args.get("repo"),
      args.get("lock", "contracts.lock")!,
      args.get("dir", contracts.CONTRACTS_DIR)!,
    );
  }
  if (command === "verify") {
    args.only(
      "base-url", "rest-endpoint", "async-endpoint", "against-mocks", "microcks", "results", "null-port",
      "events-url", "proxy-port", "record",
      "timeout", "lock", "dir", "compose-file", "microcks-url", "async-minion-url",
    );
    // The stack's own flags mean nothing to the mocks this command
    // serves; silently ignoring one would run a different check from the
    // one asked for.
    const stackFlag = ["compose-file", "microcks-url", "async-minion-url"].find((f) => args.given(f));
    if (args.bool("against-mocks") && !args.bool("microcks") && stackFlag) {
      throw new Exit(`sysspec verify: --${stackFlag} is for the Microcks stack - add --microcks, or drop it to use the mocks served from the pin`);
    }
    return contracts.verify({
      lockFile: args.get("lock", "contracts.lock")!,
      dir: args.get("dir", contracts.CONTRACTS_DIR)!,
      againstMocks: args.bool("against-mocks"),
      microcks: args.bool("microcks"),
      baseUrl: args.get("base-url"),
      restEndpoint: args.get("rest-endpoint"),
      asyncEndpoint: args.get("async-endpoint"),
      eventsUrl: args.get("events-url"),
      proxyPort: args.int("proxy-port", 9098),
      record: args.get("record", DEFAULT_RECORD)!,
      results: args.get("results", ".null-results.json")!,
      nullPort: args.int("null-port", 9099),
      timeout: args.int("timeout", 300),
      microcksUrl: args.get("microcks-url", "http://localhost:8585")!,
      minionUrl: args.get("async-minion-url", "http://localhost:8081")!,
      composeFile: args.get("compose-file"),
      suite: tail,
    });
  }
  if (command === "template" && sub === "check") {
    args.only("dir", "peer", "record", "protocol");
    if (args.bool("protocol")) {
      process.stdout.write(JSON.stringify(readProtocol(), null, 2) + "\n");
      return 0;
    }
    return runTemplateCheck({ dir: args.get("dir", ".")!, peer: args.get("peer") ?? null, record: args.bool("record") });
  }
  if (command === "outline") {
    args.only("service-dir", "lock", "dir", "out", "check", "format");
    if (sub === "http" && args.given("format")) {
      throw new Exit("sysspec outline http: --format is for 'outline operations'; http writes the .http format");
    }
    return runOutline(
      sub,
      contracts.contractDir(
        args.get("service-dir"),
        args.get("lock", "contracts.lock")!,
        args.get("dir", contracts.CONTRACTS_DIR)!,
      ),
      { out: args.get("out") ?? null, check: args.bool("check"), format: args.get("format", "json")! },
    );
  }
  if (command === "proxy" || (command === "evidence" && sub === "check")) {
    // evidence check reads a run record; only the proxy has a target to stand in front of.
    if (command === "evidence") args.only("record", "service-dir", "lock", "dir");
    else args.only("target", "port", "record", "events-url", "service-dir", "lock", "dir");
    const contract = readContract(
      contracts.contractDir(
        args.get("service-dir"),
        args.get("lock", "contracts.lock")!,
        args.get("dir", contracts.CONTRACTS_DIR)!,
      ),
    );
    const record = args.get("record", DEFAULT_RECORD)!;
    if (command === "evidence") return checkEvidence(contract, record);
    const proxy = await startProxy({
      target: args.require("target"),
      port: args.int("port", 9098),
      contract,
      recordFile: record,
      eventsUrl: args.get("events-url"),
    });
    console.log(`recording proxy on ${proxy.url} -> ${args.get("target")}, run record in ${record} (Ctrl-C to stop)`);
    await new Promise<void>((resolve) => {
      process.once("SIGINT", resolve);
      process.once("SIGTERM", resolve);
    });
    await proxy.close();
    return 0;
  }
  if (command === "null" && sub === "run") {
    args.only("port", "results", "timeout");
    return runNull(
      args.int("port", 9099),
      args.require("results"),
      args.int("timeout", 300),
      tail,
    );
  }

  console.error(HELP[command] ?? USAGE);
  return 2;
}

/** True when this module is the process entry (the npm bin, which npx
 * reaches through a symlink, or `node dist/cli.mjs`), false when imported
 * - so tests can drive main() without it also running on import. */
function isEntry(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntry()) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      // An Exit is a message for the person at the terminal. Anything
      // else is a fault in sysspec: its message is what helps, and the
      // stack is there for a report when SYSSPEC_DEBUG asks for it.
      if (err instanceof Exit) console.error(err.message);
      else if (envFlag("SYSSPEC_DEBUG")) console.error(err);
      else {
        const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
        console.error(`sysspec: ${message}\n(SYSSPEC_DEBUG=1 prints where it came from)`);
      }
      process.exitCode = 1;
    });
}

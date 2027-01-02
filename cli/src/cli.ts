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
import { runDoctor } from "./doctor.js";
import { asJson, document, ensure, given, isJson, wasHandedOver } from "./findings.js";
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
import { runAdd } from "./add.js";
import { runImpact, runList, runTool, runTrace } from "./ask.js";
import { catalogDir, runCatalogBuild, runCatalogEject, runCatalogServe } from "./catalog.js";
import { runCi } from "./ci.js";
import { runMcp } from "./mcp-cmd.js";
import { runBaseline } from "./baseline-cmd.js";
import { runImport } from "./import.js";
import { runRelease } from "./release.js";
import { runSiteCheck } from "./site-check.js";
import { readProtocol, runTemplateCheck } from "./template-check.js";
import * as surface from "./surface.js";
import { runTeamsCheck } from "./team-members.js";
import { runCodeowners } from "./codeowners.js";
import { defaultBase, deprecated, envFlag, Exit, requireNamedBase, scopedService, Usage } from "./util.js";
import { CHANGED_FLAGS, nothingInScope, SCOPE_FLAGS, scopeFrom } from "./scope.js";
import { judged } from "./verdicts.js";
import * as versioning from "./versioning.js";

const USAGE = `usage: sysspec <command> <subcommand> [flags]

commands:
  ci [gates|catalog|mocks|microcks]     every check of a suite, or one group; --before commit|push for a tier
  check [version|compat|intent]         the diff gates against a base ref: all three, or one
  check surface|teams                   a version bump for changed paths; team members against GitHub's
  lint [manifest|specs|features|datacontracts]   the lints: all four, or one
  codeowners [--check]                  CODEOWNERS, written from who owns what
  bump [--level patch|minor|major]       write the version bumps a spec change owes
  change [--base <ref>] [--format md|json] what a change does, whether the gates allow it, who it reaches
  catalog build|serve|data|diagrams|eject   the catalog: the site generated from the specs
  site check --dir <built site>          links, phones, accessibility, outside requests
  doctor [--format json]                 the tools these commands need, and whether this machine has them
  init <dir> --org <reverse-dns> [--system <title>] [--domain <name>] [--service <name>]
  add service|client|team|domain|concepts <name>   one more of them, in a suite that exists
  import openapi|asyncapi <file> --service <name>   a contract that already exists, brought in as it stands
  baseline [prune]                       what the contracts that were brought in still owe
  list [services|clients|domains|teams|channels|operations|concepts]   what the suite has
  impact --service <name> --message|--operation-id|--column <it>   who and what a change would reach
  trace <channel address>                who produces a channel, who listens, who to talk to
  tool [<name>]                          any of the MCP server's tools, at a terminal
  mcp [--transport stdio|http]           the MCP server, over the suite in the working directory
  release [--dry-run] [--push]           the release tags a commit owes
  mocks up|down|load|test|watch|serve|bundle
  contract test
  null run --results <file> -- <suite command>
  outline operations|http [--service-dir <dir>] what follows from a service's specs
  template check [--dir <dir>] [--peer <dir>]   a stack template against the template protocol

in the repository of an implementation or a consumer:
  pin <service>[@version] --repo <owner/repo>   write contracts.lock
  pin --all --repo <owner/repo>                 the same, for every released service of the suite
  fetch                                         the pinned surface, read-only, into .contracts/
  verify --base-url <url> -- <suite command>    the definition of done
  proxy --base-url <url>                        hold a suite's exchanges to the contract, and record them
  evidence check                                what the recorded run reached

sysspec <command> --help (or sysspec help <command>) shows a command's flags;
sysspec --version its version.

the same word means the same thing on every command:
  --specs-dir <dir>     the specs root (default $SPECS_DIR, else specs)
  --service <name,...>  services of the suite; --service-dir <dir> one
                        service's directory, where there is no suite around it
  --base <ref>          the git ref a change is read against
  --base-url <url>      the implementation under test
  --dir <dir>           the directory the command is about: the built site
                        (site check), the fetch (fetch, verify), a template
  --record <file>       the run record
  --format <text|json>  on a check, a lint, codeowners --check, site check,
                        catalog diagrams, mocks test, contract test,
                        verify, evidence check, null run, pin --check,
                        template check and doctor: json is one document
                        on stdout, for a script

every check and lint ends with one line - sysspec <gate>: ok, REFUSED,
SKIPPED or COULD NOT RUN - and says each finding as
  <file>:<line>: <message>  [<rule>]
In GitHub Actions each finding is also marked on its line of the pull
request, and the verdict is added to the job summary.

exit codes: 0 the command did what it was asked; 1 a check ran and refused
what it found; 2 the command could not run - it was called wrongly, a tool
is not installed, or there was nothing to check against.`;

const HELP: Record<string, string> = {
  check: `usage: sysspec check [version|compat|intent] [flags]
       sysspec check surface|teams [flags]

  With no subcommand: version, compat and intent, one after another. All
  three run whatever the first finds, and one refusal is exit 1.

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
                           else https://api.github.com)
  --format <text|json>     json: one document on stdout - the verdict, and
                           each gate's verdict, summary and findings (file,
                           line, service, rule, message, link); what a
                           person reads goes to stderr (default text)`,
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
  --mocks-dir <dir>        mock examples (default mocks)
  --format <text|json>     with --check: json is one document on stdout, as
                           for check (default text)`,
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
  --allow-missing-base     report nothing, rather than fail, when a base
                           that was named does not exist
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
  lint: `usage: sysspec lint [manifest|specs|features|datacontracts] [flags]

  With no subcommand: all four, one after another. All run whatever the
  first finds, and one failure is exit 1.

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
  --mocks-dir <dir>      with --changed: mock examples (default mocks)
  --format <text|json>   json: one document on stdout, as for check
                         (default text)`,
  doctor: `usage: sysspec doctor [--format text|json]

  Every program a sysspec command may shell out to: whether it is on this
  machine, at what version, which commands need it, and how this
  repository installs it (its mise.toml, where that pins the tool).

  A tool is otherwise found when a command first needs it, which can be
  late: without oasdiff, check compat passes until the first change to
  an OpenAPI contract.

  Exit 1 when a tool the gates need is missing. Docker and Task are
  reported and do not fail it: every gate but the Microcks stack's runs
  without Docker, and every task has a command behind it.

  In a suite sysspec init scaffolded, it also says where the suite's own
  Taskfile, workflows and Renovate config have not kept up with what
  this version scaffolds. Those are notes: they change no exit code.

flags:
  --format <text|json>   json for a script (default text)`,
  catalog: `usage: sysspec catalog build|serve|data|diagrams|eject [flags]

  The catalog is the site generated from the specs. Its source ships with
  sysspec: a build takes it at this version into .sysspec/catalog, so a
  suite keeps no copy and has nothing to upgrade. A suite with a
  docs-site/ of its own is built from that.

  build      build the site into --out: the source, the packages its
             lockfile names (installed once for each sysspec version),
             the data, then the build
  serve      the same, served on this machine with live reload
  data       write the spec data the catalog renders; when the specs
             differ from the base it carries that change too (sysspec
             change), and the catalog gains a "This change" page
  diagrams   parse every mermaid diagram the catalog draws
  eject      copy the catalog's source into docs-site/, to change it;
             from then on it is the suite's own and does not change with
             the sysspec version

  The built catalog is checked by 'sysspec site check'.

flags:
  --specs-dir <dir>     specs root (default specs)
  --catalog-dir <dir>   the catalog's source (default docs-site when the
                        suite has one, else .sysspec/catalog)
  --out <dir>           build: where the site goes (default site)
  --base-path <path>    build, serve: the path the site is served under
                        (default: /<repository> in GitHub Actions, else /)
  --mocks-dir <dir>     build, serve, data: mock examples (default mocks)
  --base <ref>          build, serve, data: base the change is read
                        against (default as for check)
  --allow-missing-base  build, serve, data: leave the change out, rather
                        than fail, when a base that was named does not exist
  --no-change           build, serve, data: leave the change out
  --docs-dir <dir>      diagrams: extra markdown docs (default docs)
  --format <text|json>  diagrams: json is one document on stdout, as for
                        check (default text)

'sysspec docs data|diagrams' and --site-dir are the old spellings: they
still work, with a warning.`,
  site: `usage: sysspec site check [flags]

  check   hold a built site to what a build cannot tell you: every
          internal link and anchor resolves; no page scrolls sideways at
          390, 768 or 1440 wide; no console error; no request to a host
          other than the site's own; no page fetches more than the
          budget from its own site; no serious accessibility violation
          (axe, WCAG 2 A and AA) in the light or the dark theme

flags:
  --dir <dir>       the built site (default site)
  --base-path <p>   the path the site is served under (default /);
                    --base is the old spelling
  --budget-kb <n>   what a page may weigh as served (default 1500; 0 is off)
  --links-only      the link check alone: no browser is started
  --sample          load in the browser the largest page of each kind,
                    where a kind has more than 8 pages: a catalog of
                    hundreds of services is a handful of templates.
                    Every link of every page is still checked. A
                    page's kind is the elements and classes it is made
                    of, so use it on a site made from templates, as
                    the catalog is, not one written by hand
  --format <text|json>  json: one document on stdout, as for check; a
                    finding is about a page, so it names no file
                    (default text)

The browser passes (a theme and a width each) run three at a time;
$SYSSPEC_SITE_CHECK_JOBS changes that - 1 on a machine with a core to spare.`,
  init: `usage: sysspec init <dir> --org <reverse-dns> [flags]

  A new spec repo: the gates, the workflows, the catalog and a first
  service to try them on. That service is a starter called greeter,
  unless --service names it.

flags:
  --org <reverse-dns>      event namespace, e.g. com.acme (required)
  --system <title>         the system's display name
  --domain <name>          the first domain in domains.yaml, which the
                           starter service is in (default Examples)
  --service <name>         the first service, in place of greeter, with
                           the starter contracts 'sysspec add service'
                           writes and a team named team-<name>
  --thing <name>           with --service: what it is about, as the
                           contracts spell it (order, gift_card)
  --sysspec-repo <o/r>     where the reusable workflows live
                           (default hungovercoders/sysspec)
  --keep-existing          in a directory that already has files of the
                           scaffold's names (a README.md, a .gitignore),
                           leave those as they are and write the rest

  <dir> may be a repository that exists: the suite is written beside what
  is there. If a file of the scaffold's is in the way nothing is written,
  and the files are named; --keep-existing leaves them and says what each
  was for. A .gitignore that is kept has what a build writes added to it.`,
  import: `usage: sysspec import openapi|asyncapi <file> --service <name> [flags]

  A contract that already exists, with callers, brought under the gates
  as it stands. The file is copied to specs/<name>/contracts/ under the
  major it states (YAML byte for byte), the manifest declares it at the
  version it states, and a feature file is written with a stub for each
  operation, commented out, for a person to fill. No scenario and no
  example is made up, and the contract is not rewritten.

  What it does not meet on that day is recorded in specs/baseline.yaml,
  not failed on: that its paths and operation ids stay as published (for
  the life of that major; the next one meets the dialect), the operations
  with no scenario or no operationId, the events with no example, and the
  lint rules it does not meet. Everything else holds from the first day:
  every change to it is versioned, checked for compatibility and asked
  for a scenario. The baseline only shrinks (see 'sysspec baseline').

flags:
  --service <name>     the service it is a contract of (required); one
                       the suite has, or a new one
  --summary <text>     for a new service: what it is for. Taken from the
                       contract's info.description where it has one
  --owner <team>       for a new service: one of teams.yaml (the only
                       team, where there is one)
  --domain <name>      for a new service: one of domains.yaml
  --title <title>      for a new service (default: the contract's title)
  --specs-dir <dir>    the specs root (default specs)
  --mocks-dir <dir>    mock examples (default mocks)`,
  baseline: `usage: sysspec baseline [prune] [--format text|json]

  What the contracts that were brought in with 'sysspec import' still owe
  the suite's rules, from specs/baseline.yaml: what can be paid (an
  operation with no scenario or no operationId, an event with no
  example), what stays for the life of a major (its paths and operation
  ids, as published), and the lint rules not held on a contract yet.

  prune    take out what has been paid. The lints and the mock check fail
           on an entry that is no longer owed, so a debt that is paid
           leaves the file in the same change.

  The file only shrinks: 'check version' refuses an entry added for a
  contract that was already in the suite, and for a major above one the
  service already had. Nothing a diff gate says is ever recorded here.

flags:
  --format <text|json>   json: one document on stdout
  --specs-dir <dir>      the specs root (default specs)
  --mocks-dir <dir>      mock examples (default mocks)`,
  add: `usage: sysspec add service|client|team|domain|concepts <name> [flags]

  One more of them, in a suite that exists. Each writes what the manifest
  lint asks of the thing added, and prints the files it wrote. Nothing
  that is the owner's to say is made up: a team's contact, a domain's
  owner and a concept's definition are flags.

  service <name>    specs/<name>/service.yaml, as a draft. With --http,
                    --events or --data it also gets a starter contract of
                    that kind, a feature file whose scenarios are tagged
                    for every operation, and the mock examples: they
                    record a name and look the record up, and are there
                    to be replaced.
  client <name>     specs/<name>/client.yaml: something that only uses
                    the system
  team <name>       an entry in teams.yaml (the file, if there is none)
  domain <name>     an entry in domains.yaml (the file, if there is none)
  concepts <domain> specs/concepts/<domain>.yaml, with its first concept

flags:
  --owner <team>           service, client, domain: the team that owns it
                           (default: the only team there is). For
                           concepts: the service that owns the concept.
  --domain <name>          service, client: its domain (default: the only
                           domain there is)
  --title <title>          the name people read (default: from the name)
  --summary <text>         what it is, in a sentence; required for a client
                           and a domain
  --http, --events, --data service: the starter contracts to write
  --thing <name>           service: what it is about, as the contracts
                           spell it (order, gift_card; default record)
  --published              service: not a draft - its first merge is its
                           first release
  --org <reverse-dns>      service: the event namespace, where system.yaml
                           does not say
  --type <type>            client: ui, partner, report or job (required)
  --calls <svc>:<op>,...   client: the operations it calls
  --consumes <address>,... client: the channels it listens on
  --reads <svc>:<path>,... client: the data contracts it reads; a client
                           uses at least one thing
  --external               client: run by someone outside the
                           organisation. concepts: owned elsewhere.
  --contact <kind>:<addr>  team: how it is reached, e.g. slack:#orders
                           (required)
  --github <org>/<slug>    team: its GitHub team
  --concept <name>         concepts: the first concept (required)
  --definition <text>      concepts: what it is (required)
  --specs-dir <dir>        specs root (default specs)
  --mocks-dir <dir>        mock examples (default mocks)`,
  ci: `usage: sysspec ci [gates|catalog|mocks|microcks] [flags]
       sysspec ci --before commit|push

  The checks of a suite, in the groups CI runs as parallel jobs. Each is
  the command named, run as you would run it; after one fails the rest
  are not run, and the last lines say which passed.

  gates      sysspec lint, sysspec check, sysspec codeowners --check
  catalog    sysspec catalog build, sysspec catalog diagrams,
             sysspec site check --dir site --sample
  mocks      sysspec mocks test --serve: the example files answer as
             the contracts say, served by sysspec itself
  (none)     those three: the definition of green. None needs Docker.

  microcks   the same examples on the Microcks stack: sysspec mocks load,
             sysspec contract test, sysspec mocks test, then sysspec
             mocks down. Needs Docker, and is not part of green: a suite
             that wants it runs it as well.

  --before commit     what a pre-commit hook runs, in seconds:
                      sysspec lint --changed, sysspec check
  --before push       what a pre-push hook runs, in minutes: all of it
  --service <name,...>  the lints, the diff gates and the mocks of these
  --all-pages         the site check loads every page, not one of each kind
  --specs-dir <dir>   default $SPECS_DIR, else specs
  --dry-run           print the commands, and run none

  What a group runs is this version's: a check a later sysspec gains is
  run by a suite when its pin moves.`,
  list: `usage: sysspec list [services|clients|domains|teams|channels|operations|concepts] [flags]

  What the suite in this directory has, as a table: services with their
  domain, owner, version and status unless another kind is named. It is
  the answer of the MCP server's list tool of that name, from the same
  code, so the filters are that tool's.

  --domain <name>          services, channels, operations, concepts: of one domain
  --team <name>            services: of one team
  --status <status>        services: draft, published or deprecated
  --service <name>         channels, operations: of one service
  --kind <kind>            operations: http or event
  --specs-dir <dir>        default $SPECS_DIR, else specs
  --format <text|json>     json is one document on stdout`,
  impact: `usage: sysspec impact --service <name> (--message <name> | --operation-id <id> | --column <table>.<column>)
       sysspec impact --concept <domain>/<name> [--rule <id>]

  Who and what a change would reach: the consumers of a message and the
  team behind each, the callers of an operation and the scenarios tagged
  with it, what points at a column, what carries a concept. It is the
  answer of the MCP server's impact tool, from the same code.
  'sysspec change' asks the same of the change in the working tree.

  --specs-dir <dir>        default $SPECS_DIR, else specs
  --max-bytes <n>          the most to print
  --format <text|json>     text is the answer as YAML; json as the tool gives it`,
  trace: `usage: sysspec trace <channel address> [flags]

  Who produces a channel, who consumes it, what the event is called where
  it is declared, and the team to talk to for each. The answer of the MCP
  server's trace_channel tool, from the same code.

  --specs-dir <dir>        default $SPECS_DIR, else specs
  --format <text|json>     json as the tool gives it`,
  tool: `usage: sysspec tool                       the tools there are
       sysspec tool <name> --help           one tool's arguments
       sysspec tool <name> [--<argument> <value> ...] [--specs-dir <dir>]

  Any tool of the MCP server, over the suite in this directory, with the
  answer as the JSON an agent is handed. An argument is a flag of its own
  name, with - for _ (operation_id is --operation-id); one that is JSON
  is written out, or @<file> to read it from a file:

    sysspec tool get_service --service orders
    sysspec tool validate_payload --service orders --message order_placed_v2 --payload @event.json`,
  release: `usage: sysspec release [flags]

  The release tags a commit owes. A service's release is the git tag
  <service>/v<version>, which is what 'sysspec pin' resolves. For every
  service whose manifest, at the commit, has a version that no tag names
  yet, the tag is created on that commit. A draft is not released. A
  client that has a version is released the same way, as
  <client>/v<version>. The manifests are read at the commit, not from the
  working tree.

  --dry-run                create nothing: say what would be released
  --push                   push each tag created to the remote
  --remote <name>          the remote whose tags count as released
                           (default: this clone's own tags; origin with
                           --push)
  --ref <commit>           the commit to release (default HEAD)
  --specs-dir <dir>        default $SPECS_DIR, else specs
  --format <text|json>     json is one document on stdout

  Exit 1 when a service could not be released - its manifest has no
  semantic version - after the others were.`,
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
  --source <text>            bundle: what it was built from, e.g. a commit
  --format <text|json>       test: json is one document on stdout, as for
                             check (default text)`,
  contract: `usage: sysspec contract test [flags]

flags:
  --service <name>          one service only
  --specs-dir <dir>         specs root (default specs)
  --microcks-url <url>      default http://localhost:8585
  --rest-endpoint <url>     the implementation's REST base URL
  --async-endpoint <url>    the implementation's broker endpoint
  --format <text|json>      json: one document on stdout, as for check
                            (default text)`,
  pin: `usage: sysspec pin <service>[@version] [flags]
       sysspec pin --client <name> [flags]
       sysspec pin --all [flags]
       sysspec pin --check

  Writes contracts.lock: the service's newest release tag (or the version
  named) and the commit that tag names. Also keeps .contracts/ out of git,
  and writes .mcp.json beside the lock (or adds a sysspec server to the
  one there) so the MCP tools answer from the pinned release.

  A lock holds one pin, or several. --client <name> with no service
  writes them all for a client that has a release: its own tag, and the
  newest release of each service it calls, consumes from or reads. A
  client's name in place of a service's does the same, at the version
  named, and keeps the service pins the lock already has. In a lock of
  several, pinning one of them moves that pin and leaves the rest.

  --all pins the whole system: every released service the spec repo's
  default branch has, each at its newest release. What each service
  calls, listens to and reads of a message is held to the other releases
  first, and a set that does not fit together is refused by name and not
  written. Drafts, retired services and clients are not pinned.

flags:
  --repo <owner/repo>   the spec repo, or a git URL or path (default: the
                        repo the lock already names)
  --lock <file>         default contracts.lock
  --client <name>       a client of the spec repo. Alone: its release and
                        every service it uses. With a service: fetch
                        brings the client's journeys (specs/<name>/) from
                        that service's commit, for a client that has no
                        release, and a later pin keeps it
  --all                 every released service, in one lock
  --add                 put this pin beside the ones the lock has; a pin
                        of another service otherwise replaces a lock's
                        one pin
  --no-mcp              leave .mcp.json alone
  --check               change nothing: fail unless each pin's sha is the
                        commit its tag names
  --format <text|json>  with --check: json is one document on stdout, as
                        for check`,
  fetch: `usage: sysspec fetch [flags]

  Checks out specs/<service> and mocks/ at the pinned commit into
  .contracts/, replacing what is there, with the specs write-protected.
  A lock that names a client brings specs/<client>/ too: its journeys.

  With several pins, each service's specs and mock examples come from
  that service's own commit, and the client's directory from the
  client's. What the client says it uses is then held to the releases
  pinned beside it: pins that do not fit together are refused by name.
  A lock of the whole system (pin --all) has every service held to
  the others the same way.

flags:
  --repo <owner/repo>   default: the repo the lock names
  --lock <file>         default contracts.lock
  --dir <dir>           default .contracts`,
  verify: `usage: sysspec verify --base-url <url> [flags] -- <suite command>
       sysspec verify --against-mocks [flags] -- <suite command>
       sysspec verify --base-url <service>=<url>,... [flags] -- <suite command>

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
  The services together (--base-url with a name for each): every service
  of a lock of several pins, running and wired to each other. The suite
  passes against them; every exchange is held to the contract of the
  service that answered, and every event to its producer's contract and
  to what each pinned consumer reads; each service was reached, and each
  channel between two of them carried an event; and the suite fails
  against services that answer 200 {}. A call one service makes to
  another is not seen.

  The suite command reads BASE_URL and writes cucumber JSON to
  $SYSSPEC_RESULTS; against mocks it also gets SYSSPEC_REST_URL and
  SYSSPEC_EVENTS_URL, and the same two per service, by name:
  SYSSPEC_REST_URL_<SERVICE> and SYSSPEC_EVENTS_URL_<SERVICE> (upper
  case, - as _). A lock of several pins has every pinned service's mocks
  served, and then only the names per service are set: BASE_URL and the
  two unqualified names would mean the wrong service for all but one.
  Against an implementation it gets
  SYSSPEC_EVIDENCE_URL: POST { operation, payload } to
  $SYSSPEC_EVIDENCE_URL/delivered for each message it delivers, and to
  /published for an event seen on a transport the proxy cannot listen to.

flags:
  --base-url <url>         how this machine reaches the implementation; or
                           <service>=<url>,... for the services together
  --events-url <ws-url>    where its events can be listened for, one
                           socket per send operation at <url>/<operation>;
                           or <service>=<ws-url>,... for the services together
  --rows <table>=<file>,...
                           hold the rows the implementation has after the
                           suite to its data contract: a file for each
                           table it declares, JSON Lines or a JSON array
  --proxy-port <n>         the recording proxy (default 9098)
  --record <file>          the run record (default .sysspec/run-record.json)
  --rest-endpoint <url>    replay the mock examples too: how the Microcks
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
  --service-dir <dir>      verify against a service's own directory in a
                           spec repo (specs/<service>) rather than a pin:
                           no lock and no fetch, for an implementation
                           that lives beside its specs
  --mocks-dir <dir>        with --service-dir: its mock examples (default
                           mocks, beside the specs root)
  --compose-file <file>    the Microcks stack (default: bundled)
  --microcks-url <url>     default http://localhost:8585
  --async-minion-url <url> default http://localhost:8081
  --format <text|json>     json: one document on stdout, as for check -
                           verify's verdict and that of each check in it;
                           what the suite prints goes to stderr`,
  proxy: `usage: sysspec proxy --base-url <url> [flags]

  Serves a recording proxy until interrupted: point a suite's base URL
  at it, in any language. Every exchange is held to the contract and
  added to the run record, which 'sysspec evidence check' then reads.

flags:
  --base-url <url>      the implementation (required), as for verify;
                        --target is the old spelling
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
  --dir <dir>       the template (default .)
  --peer <dir>      another template: the files the protocol names as
                    stack-neutral must be the same in both
  --require-record  fail when the run record is missing (after a full
                    run); --record is the old spelling
  --protocol        print the protocol and stop
  --format <text|json>  json: one document on stdout, as for check`,
  evidence: `usage: sysspec evidence check [flags]

  Reads a run record: fails unless every exchange was valid, every
  response the contract documents was returned, every event it says is
  published was seen and every message it says is received was delivered.

flags:
  --record <file>       default .sysspec/run-record.json
  --service-dir <dir>   the service's specs (default: the pinned fetch)
  --lock <file>         default contracts.lock
  --dir <dir>           the fetch (default .contracts)
  --format <text|json>  json: one document on stdout, as for check`,
  null: `usage: sysspec null run --results <file> [flags] -- <suite command>

  Runs the suite against a service that answers 200 {} to everything:
  every scenario must fail, or its step bindings prove nothing.

flags:
  --results <file>   cucumber JSON the suite writes (required)
  --port <n>         null service port (default 9099)
  --timeout <s>      suite timeout in seconds (default 300)
  --format <text|json>  json: one document on stdout, as for check; what
                     the suite prints goes to stderr`,
};

/** The commands that give a verdict, and so take --format json. */
let verdictOf: string | null = null;

/** --format on a gate: text for a person, json for a script. */
function verdictFormat(args: Args, usage: string): void {
  const format = args.get("format", "text")!;
  if (format !== "text" && format !== "json") throw new Usage(`${usage}: --format is text or json, got '${format}'`);
  verdictOf = usage.replace(/^sysspec /, "");
  if (format === "json") asJson();
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  const before = given().length;
  verdictOf = null;
  try {
    const code = await dispatch(argv);
    // A gate that gave a code and said nothing (nothing in scope) still
    // has an entry in the document.
    if (verdictOf !== null && given().length === before && !wasHandedOver()) ensure(verdictOf, code, before);
    return code;
  } catch (err) {
    // In json a gate that could not run says so in the document too.
    if (!(isJson() && verdictOf !== null && err instanceof Exit)) throw err;
    console.error(err.message);
    ensure(verdictOf, err.code, given().length, err.message);
    return err.code;
  } finally {
    if (isJson()) {
      // A run handed to another process has printed its own document.
      if (!wasHandedOver()) process.stdout.write(document(ownVersion(), before) + "\n");
      asJson(false);
    }
  }
}

async function dispatch(argv: string[]): Promise<number> {
  // Everything after `mcp` is the server's own.
  if (argv[0] === "mcp") return runMcp(argv.slice(1), specsDefault());
  let tail: string[] = [];
  const split = argv.indexOf("--");
  if (split !== -1) {
    tail = argv.slice(split + 1);
    argv = argv.slice(0, split);
  }

  // Asking for the version or for help is not misuse, however it is spelled.
  if (argv.includes("--version") || argv[0] === "-v" || argv[0] === "version") {
    console.log(ownVersion());
    return 0;
  }
  const helpOf = (word: string | undefined) => HELP[word === "docs" ? "catalog" : (word ?? "")] ?? USAGE;
  // A tool's own help is its arguments: `sysspec tool impact --help`.
  const toolHelp = argv[0] === "tool" && argv[1] !== undefined && !argv[1].startsWith("-");
  if (argv[0] === "help") {
    console.log(helpOf(argv[1]));
    return 0;
  }
  if (argv.length === 0 || ((argv.includes("--help") || argv.includes("-h")) && !toolHelp)) {
    console.log(helpOf(argv.find((a) => !a.startsWith("-"))));
    return 0;
  }

  // Flags may sit anywhere, before or after the subcommand: parse the
  // whole line, then read the command words from what is left.
  const args = new Args(argv, "sysspec");
  const [named, sub, ...extra] = args.positional;
  // The catalog's commands were `docs`: still read, with a warning.
  const command = named === "docs" ? "catalog" : named;
  if (named === "docs") deprecated(`'sysspec docs${sub ? ` ${sub}` : ""}'`, `'sysspec catalog${sub ? ` ${sub}` : ""}'`);
  // These take no subcommand: a word after them is a mistake, except
  // pin's <service>.
  if ((command === "fetch" || command === "verify" || command === "proxy") && sub) extra.unshift(sub);
  // add's <name> follows what is added: `sysspec add service orders`.
  const addName = command === "add" ? extra.shift() : undefined;
  // import's <file> follows the kind: `sysspec import openapi api.yaml`.
  const importFile = command === "import" ? extra.shift() : undefined;
  const usage = `sysspec ${command ?? ""} ${sub ?? ""}`.trim();
  args.usage = usage;
  // Stray words must not be silently ignored: `lint specs orders` would
  // lint every service while looking like it linted one.
  if (extra.length) {
    throw new Usage(
      `${usage}: unexpected argument '${extra[0]}'` +
        (command === "lint" || command === "check" ? " - did you mean --service?" : ""),
    );
  }

  if (command === "check") {
    // --base, else SYSSPEC_BASE / the PR's base branch / origin/main.
    const base = args.get("base", defaultBase())!;
    const specsDir = args.get("specs-dir", specsDefault())!;
    // The flag, or SYSSPEC_ALLOW_MISSING_BASE for callers that cannot
    // change the command line (the reusable workflow's scaffolded Taskfile).
    const allowMissing = args.bool("allow-missing-base") || envFlag("SYSSPEC_ALLOW_MISSING_BASE");
    if (sub === undefined || sub === "version" || sub === "compat" || sub === "intent") {
      args.only("base", "specs-dir", "allow-missing-base", "format", ...SCOPE_FLAGS);
      verdictFormat(args, usage);
      const scope = scopeFrom(args, specsDir);
      if (nothingInScope(scope, "service or client to check")) return 0;
      const gates = {
        version: () => versioning.runGate(base, specsDir, allowMissing, scope),
        compat: (observe?: (result: compat.CompatResult) => void) => compat.runGate(base, scope, specsDir, allowMissing, observe),
        intent: () => intent.runGate(base, scope, specsDir, allowMissing),
      };
      // A verdict on some services is not the suite's: only a whole run is kept.
      const one = (name: keyof typeof gates) =>
        scope === null ? judged(`check:${name}`, base, specsDir, gates[name]) : gates[name]();
      if (sub !== undefined) return one(sub);
      // All of them, whatever the first finds: a change that owes a bump
      // and breaks a consumer is told both at once.
      return together("check", ["version", "compat", "intent"] as const, async (name) => one(name));
    }
    if (sub === "teams") {
      args.only("specs-dir", "team", "api-url", "format");
      verdictFormat(args, usage);
      return runTeamsCheck(specsDir, {
        team: args.get("team"),
        apiUrl: args.get("api-url", process.env.GITHUB_API_URL || "https://api.github.com")!,
        token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN || null,
      });
    }
    if (sub === "surface") {
      args.only("base", "specs-dir", "version-file", "json-key", "paths", "allow-missing-base", "format");
      verdictFormat(args, usage);
      return surface.runGate(
        base,
        args.require("version-file"),
        args.get("json-key", "version")!,
        args.require("paths").split(",").filter(Boolean),
        allowMissing,
      );
    }
  }
  if (command === "doctor") {
    if (sub) throw new Usage(`sysspec doctor: unexpected argument '${sub}'`);
    args.only("format");
    const format = args.get("format", "text")!;
    if (format !== "text" && format !== "json") throw new Usage(`sysspec doctor: --format is text or json, got '${format}'`);
    return runDoctor(format);
  }
  if (command === "list" || command === "trace" || command === "tool") {
    const specsDir = args.get("specs-dir", specsDefault())!;
    if (command === "list") return runList(sub, args, specsDir);
    if (command === "trace") return runTrace(sub, args, specsDir);
    return runTool(sub, args, specsDir);
  }
  if (command === "impact") {
    if (sub) throw new Usage(`sysspec impact: unexpected argument '${sub}' - what is asked about is a flag: --message, --operation-id, --column or --concept`);
    return runImpact(args, args.get("specs-dir", specsDefault())!);
  }
  if (command === "ci") {
    args.only("before", "service", "all-pages", "specs-dir", "dry-run");
    return runCi(sub, args.get("before"), {
      service: args.get("service"),
      allPages: args.bool("all-pages"),
      specsDir: args.get("specs-dir"),
      dryRun: args.bool("dry-run"),
    });
  }
  if (command === "release") {
    if (sub) throw new Usage(`sysspec release: unexpected argument '${sub}'`);
    args.only("specs-dir", "ref", "dry-run", "push", "remote", "format");
    const format = args.get("format", "text")!;
    if (format !== "text" && format !== "json") throw new Usage(`sysspec release: --format is text or json, got '${format}'`);
    return runRelease(args.get("specs-dir", specsDefault())!, {
      ref: args.get("ref", "HEAD")!,
      dryRun: args.bool("dry-run"),
      push: args.bool("push"),
      remote: args.get("remote"),
      format,
    });
  }
  if (command === "codeowners") {
    if (sub) extra.unshift(sub);
    if (extra.length) throw new Usage(`sysspec codeowners: unexpected argument '${extra[0]}'`);
    args.only("specs-dir", "mocks-dir", "out", "check", "format");
    // Only the check is a verdict; writing the file says what it wrote.
    if (args.bool("check")) verdictFormat(args, "sysspec codeowners");
    else if (args.given("format")) throw new Usage("sysspec codeowners: --format goes with --check");
    return runCodeowners(args.get("specs-dir", specsDefault())!, {
      out: args.get("out") ?? null,
      check: args.bool("check"),
      mocksDir: args.get("mocks-dir", "mocks")!,
    });
  }
  if (command === "change") {
    if (sub) extra.unshift(sub);
    if (extra.length) throw new Usage(`sysspec change: unexpected argument '${extra[0]}'`);
    args.only("base", "specs-dir", "format", "allow-missing-base", ...SCOPE_FLAGS);
    const format = args.get("format", "md")!;
    if (format !== "md" && format !== "json") throw new Usage(`sysspec change: --format is md or json, got '${format}'`);
    const specsDir = args.get("specs-dir", specsDefault())!;
    const base = args.get("base", defaultBase())!;
    requireNamedBase(base, args.bool("allow-missing-base") || envFlag("SYSSPEC_ALLOW_MISSING_BASE"), "sysspec change");
    return runChange(base, specsDir, format, true, scopeFrom(args, specsDir));
  }
  if (command === "bump") {
    if (sub) extra.unshift(sub);
    if (extra.length) throw new Usage(`sysspec bump: unexpected argument '${extra[0]}'`);
    args.only("level", "base", "specs-dir", "mocks-dir", "allow-missing-base", ...SCOPE_FLAGS);
    return runBump(
      args.get("base", defaultBase())!,
      scopeFrom(args, args.get("specs-dir", specsDefault())!),
      args.get("specs-dir", specsDefault())!,
      args.get("mocks-dir", "mocks")!,
      args.get("level", "minor")!,
      args.bool("allow-missing-base") || envFlag("SYSSPEC_ALLOW_MISSING_BASE"),
    );
  }
  if (command === "lint") {
    args.only("specs-dir", "mocks-dir", "format", ...SCOPE_FLAGS, ...CHANGED_FLAGS);
    const specsDir = args.get("specs-dir", specsDefault())!;
    if (args.given("base") && !args.bool("changed")) throw new Usage(`${usage}: --base goes with --changed`);
    if (sub === undefined || ["manifest", "specs", "features", "datacontracts"].includes(sub)) verdictFormat(args, usage);
    const service = scopeFrom(args, specsDir, {
      changed: true,
      base: args.get("base", defaultBase())!,
      mocksDir: args.get("mocks-dir", "mocks")!,
    });
    if (nothingInScope(service, "service or client to lint")) return 0;
    const lints = {
      manifest: () => manifestLint(service, specsDir),
      specs: () => linters.specs(service, specsDir),
      features: () => linters.features(service, specsDir),
      datacontracts: () => linters.datacontracts(service, specsDir),
    };
    if (sub === undefined) {
      return together("lint", ["specs", "features", "datacontracts", "manifest"] as const, async (name) => lints[name]());
    }
    if (sub in lints) return lints[sub as keyof typeof lints]();
  }
  if (command === "init") {
    // argparse form: sysspec init <dir> --org com.acme [--system "Acme Commerce"]
    //                [--domain Commerce] [--sysspec-repo o/r]
    args.only("org", "system", "domain", "sysspec-repo", "service", "thing", "keep-existing");
    const dir = sub;
    if (!dir) throw new Usage("sysspec init: a target directory is required");
    return runInit(
      dir,
      args.require("org"),
      args.get("sysspec-repo", "hungovercoders/sysspec")!,
      args.get("system"),
      args.get("domain"),
      { service: args.get("service"), thing: args.get("thing") },
      args.bool("keep-existing"),
    );
  }
  if (command === "import") {
    args.only("service", "owner", "domain", "summary", "title", "specs-dir", "mocks-dir");
    return runImport(sub, importFile, {
      specsDir: args.get("specs-dir", specsDefault())!,
      mocksDir: args.get("mocks-dir", "mocks")!,
      service: args.get("service"),
      owner: args.get("owner"),
      domain: args.get("domain"),
      summary: args.get("summary"),
      title: args.get("title"),
    });
  }
  if (command === "baseline") {
    args.only("specs-dir", "mocks-dir", "format");
    return runBaseline(sub, args.get("specs-dir", specsDefault())!, args.get("format", "text")!, args.get("mocks-dir", "mocks")!);
  }
  if (command === "add") {
    args.only(
      "specs-dir", "mocks-dir", "title", "summary", "owner", "domain", "contact", "github",
      "http", "events", "data", "thing", "published", "org", "type", "external", "concept", "definition",
      "calls", "consumes", "reads",
    );
    return runAdd(sub, addName, {
      specsDir: args.get("specs-dir", specsDefault())!,
      mocksDir: args.get("mocks-dir", "mocks")!,
      title: args.get("title"),
      summary: args.get("summary"),
      owner: args.get("owner"),
      domain: args.get("domain"),
      contact: args.get("contact"),
      github: args.get("github"),
      http: args.bool("http"),
      events: args.bool("events"),
      data: args.bool("data"),
      thing: args.get("thing"),
      published: args.bool("published"),
      org: args.get("org"),
      type: args.get("type"),
      external: args.bool("external"),
      calls: args.get("calls"),
      consumes: args.get("consumes"),
      reads: args.get("reads"),
      concept: args.get("concept"),
      definition: args.get("definition"),
    });
  }
  if (command === "catalog") {
    const specsDir = args.get("specs-dir", specsDefault())!;
    args.renamed("site-dir", "catalog-dir");
    if (sub === "data") {
      args.only("specs-dir", "catalog-dir", "mocks-dir", "base", "no-change", "allow-missing-base");
      const base = args.bool("no-change") ? null : args.get("base", defaultBase())!;
      if (base !== null) {
        requireNamedBase(base, args.bool("allow-missing-base") || envFlag("SYSSPEC_ALLOW_MISSING_BASE"), usage);
      }
      return runData(specsDir, catalogDir(args.get("catalog-dir")).dir, args.get("mocks-dir", "mocks")!, base);
    }
    if (sub === "diagrams") {
      args.only("specs-dir", "docs-dir", "catalog-dir", "format");
      verdictFormat(args, "sysspec catalog diagrams");
      return checkDiagrams(specsDir, args.get("docs-dir", "docs")!, catalogDir(args.get("catalog-dir")).dir);
    }
    if (sub === "build" || sub === "serve") {
      args.only("specs-dir", "catalog-dir", "mocks-dir", "base", "no-change", "allow-missing-base", "base-path", ...(sub === "build" ? ["out"] : []));
      const base = args.bool("no-change") ? null : args.get("base", defaultBase())!;
      if (base !== null) {
        requireNamedBase(base, args.bool("allow-missing-base") || envFlag("SYSSPEC_ALLOW_MISSING_BASE"), usage);
      }
      const opts = {
        catalogDir: args.get("catalog-dir"),
        mocksDir: args.get("mocks-dir", "mocks")!,
        base,
        out: args.get("out", "site")!,
        basePath: args.get("base-path"),
      };
      return sub === "build" ? runCatalogBuild(specsDir, opts) : runCatalogServe(specsDir, opts);
    }
    if (sub === "eject") {
      args.only("catalog-dir");
      return runCatalogEject(args.get("catalog-dir"));
    }
  }
  if (command === "site" && sub === "check") {
    // --base is a git ref everywhere else: here it was a URL path.
    args.renamed("base", "base-path");
    args.only("dir", "base-path", "links-only", "budget-kb", "sample", "format");
    verdictFormat(args, "sysspec site check");
    const budget = args.get("budget-kb");
    if (budget !== undefined && budget !== null && !/^\d+$/.test(budget)) {
      throw new Usage("site check: --budget-kb takes a whole number of KB (0 turns the budget off)");
    }
    return runSiteCheck(
      args.get("dir", "site")!,
      args.get("base-path") ?? undefined,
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
        scopedService(args.get("specs-dir", specsDefault())!, args.get("service")),
        args.get("specs-dir", specsDefault())!,
        args.get("mocks-dir", "mocks")!,
        args.int("port", 8686),
        args.get("host", "127.0.0.1")!,
      );
    }
    if (sub === "bundle") {
      args.only("service", "specs-dir", "mocks-dir", "out", "source");
      return runBundle(
        scopedService(args.get("specs-dir", specsDefault())!, args.get("service")),
        args.get("specs-dir", specsDefault())!,
        args.get("mocks-dir", "mocks")!,
        args.require("out"),
        args.get("source"),
      );
    }
    // The smoke suite doubles as the parity gate: --serve runs it against a
    // bundle this process serves, rather than against the Microcks stack.
    if (sub === "test" && args.has("serve")) {
      args.only("serve", "service", "specs-dir", "mocks-dir", "port", "format");
      verdictFormat(args, "sysspec mocks parity");
      return runParity(
        scopedService(args.get("specs-dir", specsDefault())!, args.get("service")),
        args.get("specs-dir", specsDefault())!,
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
      const service = scopedService(args.get("specs-dir", specsDefault())!, args.get("service"));
      const specsDir = args.get("specs-dir", specsDefault())!;
      const mocksDir = args.get("mocks-dir", "mocks")!;
      const microcksUrl = args.get("microcks-url", "http://localhost:8585")!;
      const minionUrl = args.get("async-minion-url", "http://localhost:8081")!;
      if (sub === "load") {
        args.only("compose-file", "service", "specs-dir", "mocks-dir", "microcks-url", "async-minion-url");
        const compose = mocks.composeFile(args.get("compose-file"));
        return mocks.load(service, specsDir, mocksDir, microcksUrl, minionUrl, compose);
      }
      args.only("service", "specs-dir", "mocks-dir", "microcks-url", "async-minion-url", "format");
      verdictFormat(args, "sysspec mocks test");
      return mocks.test(service, specsDir, mocksDir, microcksUrl, minionUrl);
    }
  }
  if (command === "contract" && sub === "test") {
    args.only("service", "specs-dir", "microcks-url", "rest-endpoint", "async-endpoint", "format");
    verdictFormat(args, "sysspec contract test");
    return mocks.contract(
      scopedService(args.get("specs-dir", specsDefault())!, args.get("service")),
      args.get("specs-dir", specsDefault())!,
      args.get("microcks-url", "http://localhost:8585")!,
      args.get("rest-endpoint"),
      args.get("async-endpoint"),
    );
  }
  if (command === "pin") {
    args.only("repo", "lock", "check", "client", "all", "add", "no-mcp", "format");
    const lock = args.get("lock", "contracts.lock")!;
    if (args.bool("check")) {
      if (sub) throw new Usage("sysspec pin --check: takes no service - it checks the lock as written");
      if (args.bool("all")) throw new Usage("sysspec pin --check: takes no --all - it checks the lock as written");
      verdictFormat(args, "sysspec pin --check");
      return contracts.checkPin(args.get("repo"), lock);
    }
    if (args.given("format")) throw new Usage("sysspec pin: --format goes with --check");
    if (args.bool("all")) {
      if (sub || args.given("client") || args.given("add")) {
        throw new Usage("sysspec pin --all: takes no service, --client or --add - it pins every released service");
      }
      return contracts.pinSystem(args.get("repo"), lock, !args.bool("no-mcp"));
    }
    return contracts.pin(sub, args.get("repo"), lock, args.get("client"), !args.bool("no-mcp"), args.bool("add"));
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
      "events-url", "proxy-port", "record", "rows",
      "timeout", "lock", "dir", "service-dir", "mocks-dir", "compose-file", "microcks-url", "async-minion-url",
      "format",
    );
    verdictFormat(args, "sysspec verify");
    if (args.given("mocks-dir") && !args.given("service-dir")) {
      throw new Usage("sysspec verify: --mocks-dir goes with --service-dir - a pin brings its own mocks");
    }
    // The stack's own flags mean nothing to the mocks this command
    // serves; silently ignoring one would run a different check from the
    // one asked for.
    const stackFlag = ["compose-file", "microcks-url", "async-minion-url"].find((f) => args.given(f));
    if (args.bool("against-mocks") && !args.bool("microcks") && stackFlag) {
      throw new Usage(`sysspec verify: --${stackFlag} is for the Microcks stack - add --microcks, or drop it to use the mocks served from the pin`);
    }
    return contracts.verify({
      lockFile: args.get("lock", "contracts.lock")!,
      dir: args.get("dir", contracts.CONTRACTS_DIR)!,
      serviceDir: args.get("service-dir"),
      mocksDir: args.get("mocks-dir"),
      againstMocks: args.bool("against-mocks"),
      microcks: args.bool("microcks"),
      baseUrl: args.get("base-url"),
      restEndpoint: args.get("rest-endpoint"),
      asyncEndpoint: args.get("async-endpoint"),
      eventsUrl: args.get("events-url"),
      rows: args.get("rows"),
      proxyPort: args.given("proxy-port") ? args.int("proxy-port", 9098) : undefined,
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
    // --record is a file everywhere else: here it was a switch.
    args.renamed("record", "require-record");
    args.only("dir", "peer", "require-record", "protocol", "format");
    if (args.bool("protocol")) {
      process.stdout.write(JSON.stringify(readProtocol(), null, 2) + "\n");
      return 0;
    }
    verdictFormat(args, "sysspec template check");
    return runTemplateCheck({ dir: args.get("dir", ".")!, peer: args.get("peer") ?? null, record: args.bool("require-record") });
  }
  if (command === "outline") {
    args.only("service-dir", "lock", "dir", "out", "check", "format");
    if (sub === "http" && args.given("format")) {
      throw new Usage("sysspec outline http: --format is for 'outline operations'; http writes the .http format");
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
    if (command === "evidence") {
      args.only("record", "service-dir", "lock", "dir", "format");
      verdictFormat(args, "sysspec evidence check");
    }
    else {
      // The implementation's URL is --base-url, as for verify.
      args.renamed("target", "base-url");
      args.only("base-url", "port", "record", "events-url", "service-dir", "lock", "dir");
    }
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
      target: args.require("base-url"),
      port: args.int("port", 9098),
      contract,
      recordFile: record,
      eventsUrl: args.get("events-url"),
    });
    console.log(`recording proxy on ${proxy.url} -> ${args.get("base-url")}, run record in ${record} (Ctrl-C to stop)`);
    await new Promise<void>((resolve) => {
      process.once("SIGINT", resolve);
      process.once("SIGTERM", resolve);
    });
    await proxy.close();
    return 0;
  }
  if (command === "null" && sub === "run") {
    args.only("port", "results", "timeout", "format");
    verdictFormat(args, "sysspec null run");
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

/** Where the specs are when no --specs-dir says: SPECS_DIR, the name the
 * MCP server reads, else specs. */
function specsDefault(): string {
  return (process.env.SPECS_DIR ?? "").trim() || "specs";
}

/** Several checks as one command: each runs whatever the one before
 * found, and the verdict is the worst of them - 2 where one could not
 * run, else 1 where one refused. */
async function together<T extends string>(
  family: string,
  names: readonly T[],
  run: (name: T) => Promise<number> | number,
): Promise<number> {
  const codes: [T, number][] = [];
  for (const name of names) {
    console.log(`\n${family} ${name}`);
    const before = given().length;
    try {
      const code = await run(name);
      ensure(`${family} ${name}`, code, before);
      codes.push([name, code]);
    } catch (err) {
      // One that could not run does not stop the others from being heard.
      if (!(err instanceof Exit)) throw err;
      console.error(err.message);
      ensure(`${family} ${name}`, err.code, before, err.message);
      codes.push([name, err.code]);
    }
  }
  const said = (code: number) => (code === 0 ? "ok" : code === 1 ? "REFUSED" : "COULD NOT RUN");
  console.log(`\nsysspec ${family}: ${codes.map(([name, code]) => `${name} ${said(code)}`).join(", ")}`);
  return Math.max(...codes.map(([, code]) => code));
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
      // A refusal says its own code; a fault is "could not run".
      process.exitCode = err instanceof Exit ? err.code : 2;
    });
}

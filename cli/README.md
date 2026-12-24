# sysspec (CLI)

**Documentation: <https://sysspec.dev>** -
[getting started](https://sysspec.dev/getting-started/),
[every command](https://sysspec.dev/cli/),
[questions](https://sysspec.dev/questions/).

The `sysspec` command on npm: deterministic gates, lint, the catalog,
mocks (the Microcks stack, or served straight from the specs) and the
`init` scaffold for a contract-first spec repo.

```bash
npx -y sysspec init my-specs --org com.acme \
  --system "Acme Commerce" --domain Commerce   # scaffold a spec repo
npx -y sysspec lint manifest                  # any command, ad hoc
```

Scaffolded repos pin `sysspec@<version>` in their Taskfile (Renovate bumps
it, npm datasource); this repo's own Taskfile runs the committed bundle
`dist/cli.mjs` directly, so a checkout needs nothing but node.

External tools the CLI shells out to are pinned in `src/pins.ts`:
spectral, gherkin-lint, @asyncapi/cli and mermaid-cli via `npx`,
`oasdiff` from the mise toolchain, docker compose for the Microcks stack,
and `datacontract-cli` via `uvx`. That last one is the only Python tool
left (there is no npm equivalent for ODCS validation), which is why `uv`
stays in `mise.toml`.

## Layout

- `src/` holds the command implementations, with `cli.ts` as the entry.
  `mock-engine.ts` is deliberately free of node builtins and dependencies:
  it is the dispatch a Worker imports as-is, so a hosted mock and
  `mocks serve` are one implementation rather than two that agree by
  hand.
- `templates/` holds everything `sysspec init` lays down (dotfiles stored
  undotted so packaging tools cannot drop them; `scaffold.ts` renames on
  copy), plus the bundled Spectral ruleset and Microcks compose file.
- `dist/cli.mjs` is the committed dependency-free bundle.
  `task check:cli:dist` fails when it is stale, so rebuild
  (`npm run build`) and commit with any `src/` or `templates/`-adjacent
  change.
- `test/` carries the vitest suite, covering the golden `specs.json`
  byte-comparison against a frozen snapshot
  (`test/fixtures/expected-specs.json`), gate logic units,
  scaffold/rename/packaging pins (`pack.test.ts` guards the npm tarball
  contents), and the null service check.

## Development

```bash
cd cli
npm install
npm test
npm run build   # refresh dist/, then commit it
```

`release.yml` stages each new `package.json` version on npm via trusted
publishing and moves the floating `v<major>` tag adopter workflows
reference: on every green `main` once the repository variable
`RELEASE_ON_MERGE` is `true`, or when a `v<version>` tag is pushed by
hand. See CONTRIBUTING.md.

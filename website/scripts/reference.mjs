#!/usr/bin/env node
// The reference pages say what the tools say. This writes the parts of
// the docs a command already knows - the CLI's usage and flags, the MCP
// tools and their descriptions, the tasks of a scaffolded suite - between
// markers in the pages that show them. `--check` writes nothing and fails
// when a page differs, so a reference page cannot disagree with the tool.
// The implement and consume journeys are written the same way, from the
// one file the catalog's pages read (journeys.json), into the site's
// pages and the skill that carries them out.
// Either way it then holds what is written by hand and ships to every
// adopter - the skills, the scaffold's own docs - to the same tools.
//   task site:reference         write
//   task check:reference        check (part of ci:docs)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const docs = path.join(repo, 'website', 'src', 'content', 'docs');
const cli = path.join(repo, 'cli', 'dist', 'cli.mjs');

const help = (...args) => {
  const out = spawnSync(process.execPath, [cli, ...args, '--help'], { encoding: 'utf8' });
  return (out.stdout || out.stderr).trimEnd();
};

/** tools/list from the server itself, over stdio. */
function mcpTools() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(repo, 'mcp', 'dist', 'stdio.mjs')], {
      env: { ...process.env, SPECS_DIR: path.join(repo, 'specs') },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    let buffer = '';
    const send = (message) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('sysspec-mcp did not answer tools/list'));
    }, 15000);
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let at;
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (!line) continue;
        const message = JSON.parse(line);
        if (message.id === 1) {
          send({ method: 'notifications/initialized' });
          send({ id: 2, method: 'tools/list', params: {} });
        } else if (message.id === 2) {
          clearTimeout(timer);
          child.kill();
          resolve(message.result.tools);
        }
      }
    });
    child.on('error', reject);
    send({
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'reference', version: '0' } },
    });
  });
}

// Text a page can hold: MDX reads < and { as code, a table reads | as a cell.
const cell = (text) => text.replace(/\|/g, '\\|').replace(/</g, '&lt;').replace(/\{/g, '&#123;').replace(/\s+/g, ' ').trim();
const fence = (text) => '```text\n' + text + '\n```';

// A tool's arguments as it describes them: its own say which are required,
// and a name an argument used to have is described as that and left out.
const argsOf = (tool) =>
  Object.entries(tool.inputSchema?.properties ?? {})
    .map(([name, schema]) => ({ name, description: schema.description ?? '' }))
    .filter((a) => !a.description.startsWith('Deprecated:'))
    .map((a) => ({
      name: a.name,
      required: a.description.startsWith('Required. '),
      description: a.description.replace(/^Required\. /, ''),
    }));

const signature = (tool) => `${tool.name}(${argsOf(tool).map((a) => (a.required ? a.name : `${a.name}?`)).join(', ')})`;

const argumentList = (tool) =>
  argsOf(tool)
    .map((a) => `- \`${a.name}\`${a.required ? ' (required)' : ''}: ${cell(a.description)}`)
    .join('\n');

// ---------------------------------------------------------------------
// The manifests, key by key.
//
// The keys and what each means are the manifest schemas' (the ones the
// lint refuses an unknown key against); the examples are the manifests
// of a small suite kept as a test fixture, which the lint accepts and
// which uses every key (cli/test/manifest-reference.test.ts holds both).
// ---------------------------------------------------------------------

const EVERY_KEY = path.join(repo, 'cli', 'test', 'fixtures', 'every-key', 'specs');
const MANIFESTS = [
  ['service', 'specs/<service>/service.yaml', ['orders/service.yaml', 'legacy-orders/service.yaml']],
  ['client', 'specs/<client>/client.yaml', ['storefront/client.yaml']],
  ['external', 'specs/<name>/external.yaml', ['card-provider/external.yaml']],
  ['system', 'specs/system.yaml', ['system.yaml']],
  ['teams', 'specs/teams.yaml', ['teams.yaml']],
  ['domains', 'specs/domains.yaml', ['domains.yaml']],
  ['concepts', 'specs/concepts/<domain>.yaml', ['concepts/commerce.yaml']],
];

const manifestExample = (rel) =>
  '```yaml title="specs/' + rel + '"\n' + readFileSync(path.join(EVERY_KEY, rel), 'utf8').trimEnd() + '\n```';

/** What a key holds, as a reader would say it. */
function holds(schema) {
  if (schema.const !== undefined) return `\`${schema.const}\``;
  if (schema.enum) return schema.enum.map((v) => `\`${v}\``).join(', ');
  if (schema.oneOf) return 'one, or a list';
  const types = [schema.type ?? 'any'].flat().filter((t) => t !== 'null');
  const said = { string: 'text', boolean: 'true or false', array: 'list', object: 'map', number: 'number', integer: 'number' };
  return types.map((t) => said[t] ?? t).join(' or ');
}

/** A row for each key of a schema, nested keys under their parent's path. */
function keyRows(schema, prefix = '') {
  const rows = [];
  const required = new Set(schema.required ?? []);
  for (const [name, inner] of Object.entries(schema.properties ?? {})) {
    const key = `${prefix}${name}`;
    rows.push(`| \`${key}\` | ${holds(inner)} | ${required.has(name) ? 'yes' : ''} | ${cell(inner.description ?? '')} |`);
    // One shape or a list of it has the same keys either way.
    const shape = inner.oneOf ? inner.oneOf.find((s) => s.properties) : inner;
    if (shape?.properties) rows.push(...keyRows(shape, `${key}.`));
    if (shape?.items?.properties) rows.push(...keyRows(shape.items, `${key}[].`));
  }
  return rows;
}

function manifestRegions() {
  const regions = {};
  for (const [kind, where, examples] of MANIFESTS) {
    const schema = JSON.parse(readFileSync(path.join(repo, 'cli', 'templates', 'schemas', `${kind}.schema.json`), 'utf8'));
    // The schema's own first words are the file's path.
    const what = (schema.description ?? '').replace(/^[^:]+:\s*/, '');
    regions[`manifest-${kind}`] = [
      `\`${where}\`: ${cell(what)}`,
      ...examples.map(manifestExample),
      ['| Key | Holds | Required | What it is |', '| --- | --- | --- | --- |', ...keyRows(schema)].join('\n'),
    ].join('\n\n');
  }
  return regions;
}

// The implement and consume journeys are said once, in the file the
// catalog's pages read. The site's pages and the skill are written from it.
const JOURNEYS = path.join(repo, 'cli', 'templates', 'init', 'docs-site', 'src', 'lib', 'journeys.json');
const journeys = () => JSON.parse(readFileSync(JOURNEYS, 'utf8'));
const indent = (text) => text.split('\n').map((line) => (line ? `   ${line}` : line)).join('\n');

/** The steps of one journey, as a numbered list. */
const journeySteps = (name) =>
  journeys()
    [name].steps.map((step, i) => {
      const command = step.command ? `\n\n${indent('```sh\n' + step.command + '\n```')}` : '';
      return `${i + 1}. **${step.title}.** ${step.text}${command}`;
    })
    .join('\n\n');

/** What `verify` runs for one journey; `gate` says how a check's page is linked. */
const journeyChecks = (name, gate) =>
  journeys()
    [name].checks.map((check, i) => `${i + 1}. **${check.title}.** ${check.text}${check.page ? ` ${gate(check)}` : ''}`)
    .join('\n');
const onSite = (check) => `[What red looks like and how to fix it](/gates/${check.page}/).`;
const fromAnywhere = (check) => `What red looks like and how to fix it: https://sysspec.dev/gates/${check.page}/`;

/** The journeys as a page a reader of the catalog would see: what the
 * commands they name are held to, below. */
const journeysAsText = () =>
  ['implement', 'consume'].map((name) => `${journeySteps(name)}\n\n${journeyChecks(name, fromAnywhere)}`).join('\n\n');

async function generated() {
  const usage = help();
  const commands = [...usage.matchAll(/^  ([a-z]+) /gm)].map((m) => m[1]);
  const flags = [...new Set(commands)]
    .map((c) => [c, help(c)])
    // A command with no help of its own answers with the general usage.
    .filter(([, text]) => text && text !== usage)
    .map(([c, text]) => `### sysspec ${c}\n\n${fence(text)}`);

  const tools = await mcpTools();
  const table = [
    '| Tool | What it is for |',
    '| --- | --- |',
    ...tools.map((t) => `| \`${signature(t)}\` | ${cell(t.description.split(/\n\s*\n/)[0])} |`),
  ];
  const descriptions = tools.map(
    (t) => `### ${t.name}\n\n${fence(t.description.trim())}` + (argsOf(t).length ? `\n\n${argumentList(t)}` : ''),
  );

  const taskfile = parse(readFileSync(path.join(repo, 'cli', 'templates', 'init', 'Taskfile.yml'), 'utf8'));
  const tasks = [
    '| Task | What it does |',
    '| --- | --- |',
    ...Object.entries(taskfile.tasks)
      .filter(([, t]) => t && t.desc)
      .map(([name, t]) => `| \`task ${name}\` | ${cell(t.desc)} |`),
  ];

  // The scale budgets, as the scale job holds them.
  const scale = JSON.parse(readFileSync(path.join(repo, 'cli', 'test', 'scale', 'budgets.json'), 'utf8'));
  const sizes = Object.keys(scale.budgets);
  const unit = (name) => scale.units[name] ?? 's';
  const steps = [...new Set(sizes.flatMap((n) => Object.keys(scale.budgets[n])))];
  const budgets = [
    `| | ${sizes.map((n) => `${n} services: today | budget`).join(' | ')} |`,
    `| --- | ${sizes.map(() => '--- | ---').join(' | ')} |`,
    ...steps.map(
      (name) =>
        `| ${cell(scale.what[name] ?? name)} | ` +
        sizes.map((n) => `${scale.measured[n]?.[name] ?? '-'} ${unit(name)} | ${scale.budgets[n][name] ?? '-'} ${unit(name)}`).join(' | ') +
        ' |',
    ),
  ];

  // Which versions go together: read from the packages, never typed.
  const versionOf = (...rel) => JSON.parse(readFileSync(path.join(repo, ...rel), 'utf8')).version;
  const cliVersion = versionOf('cli', 'package.json');
  const mcpVersion = versionOf('mcp', 'package.json');
  const versions = [
    '| Piece | Version | How a suite or a repository takes it |',
    '| --- | --- | --- |',
    `| \`sysspec\`: the CLI, the catalog's source and \`sysspec mcp\` | ${cliVersion} | \`sysspec@${cliVersion}\` in \`Taskfile.yml\` and \`.mcp.json\` |`,
    `| The MCP server inside it | ${mcpVersion} | with the CLI; the server names it to a client that connects |`,
    `| \`sysspec-mcp\`: the same server, by itself | ${mcpVersion} | \`npx -y sysspec-mcp@${mcpVersion}\`, or the container image |`,
    `| The skills (the Claude Code plugin) | ${versionOf('plugin', '.claude-plugin', 'plugin.json')} | \`/plugin marketplace update\` |`,
    `| The reusable workflows | \`v${cliVersion.split('.')[0]}\` | \`@v${cliVersion.split('.')[0]}\`, a tag that moves with each release of the CLI |`,
  ];

  return {
    'implement-and-consume.md': { 'journey-implement': journeySteps('implement'), 'journey-consume': journeySteps('consume') },
    'gates/verify.md': {
      'verify-checks-implement': journeyChecks('implement', onSite),
      'verify-checks-consume': journeyChecks('consume', onSite),
    },
    // A skill is written from the same file: it is outside the site.
    [path.relative(docs, path.join(repo, 'plugin', 'skills', 'implement-service', 'SKILL.md'))]: {
      'verify-checks': journeyChecks('implement', fromAnywhere),
    },
    'releases.md': { 'release-versions': versions.join('\n') },
    'manifests.md': manifestRegions(),
    'model.md': { 'model-service-example': manifestExample('orders/service.yaml') },
    'scale.md': { 'scale-budgets': budgets.join('\n') },
    'cli.md': { 'cli-usage': fence(usage), 'cli-flags': flags.join('\n\n') },
    'mcp.mdx': { 'mcp-tools': table.join('\n'), 'mcp-descriptions': descriptions.join('\n\n') },
    'gates-and-ci.md': { 'scaffold-tasks': tasks.join('\n') },
  };
}

// ---------------------------------------------------------------------
// What the skills and the scaffold's docs name must exist.
//
// The pages above are generated, so they cannot be wrong. These are
// written by hand and ship to every adopter: the skills, and the README,
// AGENTS.md and catalog pages of a scaffolded suite. Each `sysspec`
// command, subcommand and flag, each `task`, and each MCP tool and
// argument they show in code is held to the tools here.
// ---------------------------------------------------------------------

/** Tasks an implementation or consumer repo is told to write. */
const THEIR_TASKS = new Set(['contracts:fetch', 'contracts:verify']);

/** Tasks a repository made from a stack template has: the template
 * protocol that ships with the CLI is the list of them. */
const templateTasks = () =>
  Object.keys(JSON.parse(readFileSync(path.join(repo, 'cli', 'templates', 'protocol', 'template.v1.json'), 'utf8')).tasks);

function shippedFiles() {
  const skills = path.join(repo, 'plugin', 'skills');
  const init = path.join(repo, 'cli', 'templates', 'init');
  return [
    // A skill, and the files beside it that the skills read.
    ...readdirSync(skills).flatMap((name) =>
      readdirSync(path.join(skills, name))
        .filter((file) => file.endsWith('.md'))
        .map((file) => path.join(skills, name, file)),
    ),
    path.join(init, 'README.md'),
    path.join(init, 'AGENTS.md'),
    ...['ask', 'implementing', 'consuming'].map((page) => path.join(init, 'docs-site', 'src', 'pages', `${page}.astro`)),
  ].filter((file) => existsSync(file));
}

/** Every piece of code a page shows, with the line it starts on. */
function codeIn(text) {
  const out = [];
  const lineOf = (index) => text.slice(0, index).split('\n').length;
  const add = (body, index) => out.push({ body, line: lineOf(index) });
  let rest = text;
  // Fenced blocks first, blanked so their backticks are not read as spans.
  rest = rest.replace(/^( *)```[^\n]*\n([\s\S]*?)^\1```/gm, (all, _i, body, index) => {
    add(body, index);
    return all.replace(/[^\n]/g, ' ');
  });
  rest = rest.replace(/<code>([\s\S]*?)<\/code>/g, (all, body, index) => {
    add(body.replace(/^\{`|`\}$/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>'), index);
    return all.replace(/[^\n]/g, ' ');
  });
  for (const m of rest.matchAll(/`([^`\n]+(?:\n[^`\n]+){0,3})`/g)) add(m[1], m.index);
  return out;
}

async function named() {
  const usage = help();
  const commands = new Map();
  for (const name of new Set([...usage.matchAll(/^  ([a-z]+) /gm)].map((m) => m[1]))) {
    const own = help(name);
    const text = own && own !== usage ? own : usage;
    // The words a command takes next: `usage: sysspec check version|compat|...`,
    // and for one without help of its own, its lines in the general usage.
    const lines = [
      ...(text.match(new RegExp(`^usage: sysspec ${name} (.*)$`, 'm')) ?? []).slice(1),
      ...[...usage.matchAll(new RegExp(`^  ${name} ([a-z|]+)`, 'gm'))].map((m) => m[1]),
    ];
    const subs = new Set(lines.flatMap((l) => (l.split(' ')[0].match(/^[a-z|]+$/) ? l.split(' ')[0].split('|') : [])));
    commands.set(name, { text, subs });
  }
  // The names its arguments have now: one they used to have is not for a page to teach.
  const tools = new Map((await mcpTools()).map((t) => [t.name, new Set(argsOf(t).map((a) => a.name))]));
  const taskfile = parse(readFileSync(path.join(repo, 'cli', 'templates', 'init', 'Taskfile.yml'), 'utf8'));
  const tasks = new Set([...Object.keys(taskfile.tasks), ...THEIR_TASKS, ...templateTasks()]);
  const groups = new Set([...tasks].filter((t) => t.includes(':')).map((t) => t.split(':')[0]));

  const problems = [];
  // The journeys are held as the text they are rendered to: a command is code there.
  const shipped = [
    ...shippedFiles().map((file) => [path.relative(repo, file), readFileSync(file, 'utf8')]),
    [`${path.relative(repo, JOURNEYS)} (as the pages show it, line`, journeysAsText()],
  ];
  for (const [where, content] of shipped) {
    for (const { body, line } of codeIn(content)) {
      const say = (message) => problems.push(`${where}${where.endsWith('line') ? ` ${line})` : `:${line}`}: ${message}`);
      const text = body.replace(/\\\n\s*/g, ' ');
      // A tool call may run over a line; a command does not.
      for (const m of text.replace(/\s+/g, ' ').matchAll(/\b((?:get|list|trace|validate|search)_[a-z_]+|impact)\(([^()]*)\)/g)) {
        const args = tools.get(m[1]);
        if (!args) {
          say(`'${m[1]}' is not an MCP tool`);
          continue;
        }
        for (const part of m[2].split(',').map((x) => x.trim()).filter(Boolean)) {
          const key = part.match(/^([a-z_]+)\s*=/)?.[1] ?? (/^[a-z_]+$/.test(part) ? part : null);
          if (key && !args.has(key)) say(`'${m[1]}' takes no ${key}`);
        }
      }
      for (const full of text.split('\n')) {
        const row = full.replace(/\s#\s.*$/, ''); // a comment is prose
        // sysspec <command> [<subcommand>] [--flags], and the same without
        // the name where a page says `mocks test --serve`.
        const calls = [
          ...row.matchAll(/(?:^|[\s;&|(])sysspec(?:@\S+)? ([a-z]+)((?: [^;&#|]*)?)/g),
          ...row.matchAll(/^\s*()([a-z]+) ([a-z|]+)((?: [^;&#]*)?)$/g),
        ];
        for (const m of calls) {
          const bare = m[1] === '';
          const name = bare ? m[2] : m[1];
          const after = (bare ? `${m[3]}${m[4]}` : m[2]).trim();
          const command = commands.get(name);
          if (!command) {
            if (!bare) say(`'sysspec ${name}' is not a command`);
            continue;
          }
          const next = after.split(/\s+/)[0] ?? '';
          const words = /^[a-z|]+$/.test(next) ? next.split('|') : [];
          if (bare && !(command.subs.size && words.length && words.every((w) => command.subs.has(w)))) continue;
          if (command.subs.size) for (const w of words) if (!command.subs.has(w)) say(`'sysspec ${name} ${w}' is not a subcommand`);
          for (const flag of after.match(/(?<![\w-])--[a-z][a-z-]*/g) ?? []) {
            if (flag === '--help') continue;
            if (!new RegExp(`${flag}(?![a-z-])`).test(command.text)) say(`'sysspec ${name}' takes no ${flag}`);
          }
        }
        for (const m of row.matchAll(/(?:^|[\s;&|(`])task ([a-z][a-z0-9:-]*)/g)) {
          if (!tasks.has(m[1])) say(`'task ${m[1]}' is not a task of a scaffolded suite, nor one the template protocol names`);
        }
        const whole = row.trim();
        if (/^[a-z]+(?::[a-z][a-z-]*)+$/.test(whole) && groups.has(whole.split(':')[0]) && !tasks.has(whole)) {
          say(`'${whole}' is not a task of a scaffolded suite, nor one the template protocol names`);
        }
      }
    }
  }
  return problems;
}

const marker = (file, name, edge) =>
  file.endsWith('.mdx') ? `{/* generated:${name}:${edge} - task site:reference */}` : `<!-- generated:${name}:${edge} - task site:reference -->`;

const check = process.argv.includes('--check');
const stale = [];
for (const [file, regions] of Object.entries(await generated())) {
  const full = path.join(docs, file);
  const before = readFileSync(full, 'utf8');
  let after = before;
  for (const [name, body] of Object.entries(regions)) {
    const start = marker(file, name, 'start');
    const end = marker(file, name, 'end');
    const from = after.indexOf(start);
    const to = after.indexOf(end);
    if (from < 0 || to < from) {
      console.error(`${file}: no ${start} ... ${end} to write between`);
      process.exit(1);
    }
    after = `${after.slice(0, from)}${start}\n\n${body}\n\n${after.slice(to)}`;
  }
  if (after === before) continue;
  if (check) stale.push(path.relative(repo, full));
  else writeFileSync(full, after);
}
if (stale.length) {
  console.error(`generated pages differ from their source: ${stale.join(', ')} - run 'task site:reference' and commit`);
  process.exit(1);
}
console.log(check ? 'reference pages agree with the tools' : 'reference pages written');

const unknown = await named();
if (unknown.length) {
  console.error(`the skills and the scaffold's docs name ${unknown.length} thing(s) the tools do not have:`);
  for (const line of unknown) console.error(`  ${line}`);
  process.exit(1);
}
console.log("the skills and the scaffold's docs name only what the tools have");

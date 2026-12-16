#!/usr/bin/env node
// The reference pages say what the tools say. This writes the parts of
// the docs a command already knows - the CLI's usage and flags, the MCP
// tools and their descriptions, the tasks of a scaffolded suite - between
// markers in the pages that show them. `--check` writes nothing and fails
// when a page differs, so a reference page cannot disagree with the tool.
//   task site:reference         write
//   task check:reference        check (part of ci:docs)
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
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

const signature = (tool) => {
  const required = new Set(tool.inputSchema?.required ?? []);
  const args = Object.keys(tool.inputSchema?.properties ?? {}).map((a) => (required.has(a) ? a : `${a}?`));
  return `${tool.name}(${args.join(', ')})`;
};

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
  const descriptions = tools.map((t) => `### ${t.name}\n\n${fence(t.description.trim())}`);

  const taskfile = parse(readFileSync(path.join(repo, 'cli', 'templates', 'init', 'Taskfile.yml'), 'utf8'));
  const tasks = [
    '| Task | What it does |',
    '| --- | --- |',
    ...Object.entries(taskfile.tasks)
      .filter(([, t]) => t && t.desc)
      .map(([name, t]) => `| \`task ${name}\` | ${cell(t.desc)} |`),
  ];

  return {
    'cli.md': { 'cli-usage': fence(usage), 'cli-flags': flags.join('\n\n') },
    'mcp.mdx': { 'mcp-tools': table.join('\n'), 'mcp-descriptions': descriptions.join('\n\n') },
    'gates-and-ci.md': { 'scaffold-tasks': tasks.join('\n') },
  };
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
  if (check) stale.push(file);
  else writeFileSync(full, after);
}
if (stale.length) {
  console.error(`reference pages differ from the tools: ${stale.join(', ')} - run 'task site:reference' and commit`);
  process.exit(1);
}
console.log(check ? 'reference pages agree with the tools' : 'reference pages written');

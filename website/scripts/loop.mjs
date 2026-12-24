#!/usr/bin/env node
// The landing page's loop - change a spec, a gate goes red, state the
// behaviour, green - run for real: a suite is scaffolded in a temporary
// directory with this repository's CLI, the change is made, and what each
// command printed is written to src/data/loop.json for the page to show.
//
//   node website/scripts/loop.mjs           write the file (task site:loop)
//   node website/scripts/loop.mjs --check   fail if it is not what a run prints
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.resolve(here, '..', '..', 'cli', 'dist', 'cli.mjs');
const out = path.resolve(here, '..', 'src', 'data', 'loop.json');
const tmp = mkdtempSync(path.join(tmpdir(), 'sysspec-loop-'));
const dir = path.join(tmp, 'my-specs');

const sh = (cmd, args, cwd = dir) => {
  // What a person reads at a terminal: in GitHub Actions a gate also
  // prints the marks it puts on a pull request, which are not the loop's.
  const env = { ...process.env, SYSSPEC_BASE: 'main', GITHUB_ACTIONS: '', GITHUB_STEP_SUMMARY: '' };
  const res = spawnSync(cmd, args, { cwd, encoding: 'utf8', env });
  return { exit: res.status ?? 1, output: `${res.stdout}${res.stderr}`.trim() };
};
const must = (...args) => {
  const res = sh(...args);
  if (res.exit !== 0) throw new Error(`${args[0]} ${args[1].join(' ')} failed:\n${res.output}`);
  return res;
};
const git = (...args) => must('git', ['-c', 'user.email=loop@example.com', '-c', 'user.name=loop', ...args]);
const sysspec = (...args) => sh(process.execPath, [cli, ...args, '--base', 'main']);
const edit = (rel, change) => {
  const file = path.join(dir, rel);
  const before = readFileSync(file, 'utf8');
  const after = change(before);
  if (after === before) throw new Error(`the scaffold's ${rel} is not what this script expects - nothing changed`);
  writeFileSync(file, after);
};

try {
  must(process.execPath, [cli, 'init', 'my-specs', '--org', 'com.acme'], tmp);
  if (!existsSync(path.join(dir, '.git'))) git('init', '-q', '-b', 'main', '.');
  git('add', '-A');
  git('commit', '-qm', 'chore: scaffold specs', '--allow-empty');
  git('branch', '-M', 'main');
  git('checkout', '-qb', 'claude/greeting-language');

  const contract = 'specs/greeter/contracts/asyncapi.v1.yaml';
  const feature = 'specs/greeter/features/greet.feature';
  const field = '              language: { type: string }';
  const scenario = [
    '',
    '  @operation:publish_greeter_greeted_v1',
    '  Scenario: A greeting may say which language it was given in',
    '    When the name "Ada" is greeted in "cy"',
    '    Then the data of the "greeter_greeted_v1" event carries language "cy"',
    '',
  ].join('\n');

  const steps = [];
  edit(contract, (text) => text.replace(/^( +greeted_at: \{ type: string, format: date-time \})$/m, `$1\n${field}`));
  steps.push({
    title: 'Change a contract',
    note: 'A field is added to an event. Nothing says yet what it is for.',
    file: contract,
    lang: 'yaml',
    shown: `  greeted_at: { type: string, format: date-time }\n+ ${field.trim()}`,
  });
  const red = sysspec('check', 'intent');
  steps.push({ title: 'The gate goes red', note: 'Shape has arrived without behaviour, so the change cannot merge.', command: 'task check:intent', ...red });

  edit(feature, (text) => `${text.replace(/\n*$/, '\n')}${scenario}`);
  steps.push({
    title: 'State the behaviour',
    note: 'A scenario says when the field appears. Now it has a reason.',
    file: feature,
    lang: 'gherkin',
    shown: scenario.trim().split('\n').map((l) => `+ ${l.replace(/^  /, '')}`).join('\n'),
  });
  const bump = sysspec('bump');
  const green = [sysspec('check', 'intent'), sysspec('check', 'version'), sysspec('check', 'compat')];
  steps.push({
    title: 'Green, and versioned',
    note: 'The versions the change owes are written for you, and every gate agrees.',
    command: 'task bump && task check',
    exit: Math.max(bump.exit, ...green.map((g) => g.exit)),
    output: [bump.output, ...green.map((g) => g.output)].join('\n'),
  });
  if (steps[1].exit === 0) throw new Error('check:intent did not go red on an unexplained field');
  if (steps[3].exit !== 0) throw new Error(`the loop did not end green:\n${steps[3].output}`);

  const text = JSON.stringify({ steps }, null, 2).replaceAll(dir, '.') + '\n';
  if (process.argv.includes('--check')) {
    if (!existsSync(out) || readFileSync(out, 'utf8') !== text) {
      console.error("website/src/data/loop.json is not what the loop prints today - run 'task site:loop' and commit it");
      process.exit(1);
    }
    console.log('loop ok: the landing page shows what the gates print');
  } else {
    writeFileSync(out, text);
    console.log(`wrote ${path.relative(process.cwd(), out)}`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

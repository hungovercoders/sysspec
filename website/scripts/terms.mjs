#!/usr/bin/env node
// One word for one thing: the names the glossary retired must not come
// back, in a page, a message, a task or a skill.
//
//   node website/scripts/terms.mjs      check (task check:terms, part of ci:docs)
//
// The glossary (website/src/content/docs/glossary.md) says what each was
// replaced by. A term is matched as words, whatever its case.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Retired name -> what to say. */
const RETIRED = {
  'spec suite': 'suite',
  'spec tree': 'suite',
  'spec repository': 'spec repo',
  'specs repository': 'spec repo',
  'docs site': 'catalog',
  'generated docs': 'catalog',
  'generated site': 'catalog',
  'spec catalog': 'catalog',
  'falsifiability gate': 'null service',
  'negative control': 'null service',
  'mock stack': 'Microcks stack',
  'mock cycle': 'mock checks',
  toolkit: 'sysspec, or the part meant',
  machinery: 'sysspec, or the part meant',
  'client repo': 'consumer repo',
  'consuming repo': 'consumer repo',
};

/** Where the names are explained, quoted or somebody else's. */
const SKIP = [
  /^website\/src\/content\/docs\/glossary\.md$/, // says what was retired
  /^website\/scripts\/terms\.mjs$/,
  /^docs\/proposals\//, // dated documents, kept as written
  /^specs\//, // the demo suite's words are its owner's
  /^CHANGELOG/,
  /(^|\/)dist\//,
  /(^|\/)fixtures\//,
  /package-lock\.json$/,
  /\/generated\//,
  /spec-tools\.mjs$/,
  /\/odcs\//,
  /THIRD_PARTY|NOTICES/,
];
const TEXT = /\.(md|mdx|astro|ts|mjs|js|yml|yaml|json|txt|sh)$/;

const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf-8' })
  .split('\n')
  .filter((f) => f && TEXT.test(f) && !SKIP.some((re) => re.test(f)));

const found = [];
for (const file of files) {
  const text = readFileSync(path.join(root, file), 'utf-8');
  for (const [term, say] of Object.entries(RETIRED)) {
    // Across a line break too: prose wraps. "sysspec repository" is the
    // repository of sysspec, not the retired name; a comment marker or a
    // quote's ">" may sit between the words of a wrapped line.
    const re = new RegExp(`(?<![A-Za-z])${term.replace(/ /g, '(?:\\s|[>*#/|])+')}(?![A-Za-z])`, 'gi');
    for (const m of text.matchAll(re)) {
      found.push(`${file}:${text.slice(0, m.index).split('\n').length}: '${term}' - say ${say}`);
    }
  }
}

if (found.length) {
  console.error(found.join('\n'));
  console.error(`\n${found.length} retired name(s). The glossary (website/src/content/docs/glossary.md) has the word for each.`);
  process.exit(1);
}
console.log(`no retired names in ${files.length} files`);

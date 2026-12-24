#!/usr/bin/env node
// The landing page's pictures of the catalog, taken from the catalog
// itself: `task site:shots` builds the demo catalog into ../site and runs
// this. Run it when the catalog's look changes, and commit the result.
// Take them of the trunk (on main, or with SYSSPEC_BASE=HEAD): a catalog
// built from a branch that changes the specs has a "This change" page in
// its sidebar, which the published demo does not.
// Playwright is not a dependency of the website: it is resolved from
// NODE_PATH, as `sysspec site check` resolves it.
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..', 'site');
const out = path.resolve(here, '..', 'public');
if (!existsSync(path.join(root, 'index.html'))) {
  console.error(`no built catalog at ${root} - run 'task catalog:build' first`);
  process.exit(1);
}
let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright'));
} catch {
  console.error("playwright did not resolve - put it on NODE_PATH (the same install 'sysspec site check' uses)");
  process.exit(1);
}

const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
  let file = path.join(root, decodeURIComponent(req.url.split('?')[0]));
  if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!file.startsWith(root) || !existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
try {
  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme, reducedMotion: 'reduce' });
    const page = await context.newPage();

    // The system graph, with a service selected so the panel says something.
    await page.goto(`${origin}/?node=orders`, { waitUntil: 'networkidle' });
    await page.locator('.sc-graph .react-flow__node').first().waitFor();
    await page.evaluate(() => window.scrollTo(0, document.querySelector('#message-flow').getBoundingClientRect().top + window.scrollY - 84));
    await page.waitForTimeout(1200);
    await page.screenshot({ path: path.join(out, `catalog-${theme}.png`) });

    // The Ask page, after the explorer has answered.
    await page.goto(`${origin}/ask/`, { waitUntil: 'networkidle' });
    const explorer = page.locator('[data-explorer]').first();
    await explorer.locator('button[type=submit]').click();
    await explorer.locator('[data-out]:not([hidden])').waitFor();
    await page.evaluate(() => window.scrollTo(0, document.querySelector('#try-the-tools').getBoundingClientRect().top + window.scrollY - 84));
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(out, `ask-${theme}.png`) });
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}
console.log(`wrote catalog-{light,dark}.png and ask-{light,dark}.png to ${out}`);

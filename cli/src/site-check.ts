/** `sysspec site check` - the quality gate for a built site (the catalog,
 * or any static site): what a build cannot tell you.
 *
 * Two halves. The static half reads the built HTML: every internal link
 * and anchor resolves. The browser half loads every page in Chromium:
 * no sideways scroll at phone, tablet and desktop widths, no console
 * error, no request to a host other than the site's own, and no serious
 * accessibility violation (axe, WCAG 2 A and AA) in either theme.
 *
 * Playwright and axe-core are not bundled. They are used where they
 * already resolve; otherwise the command runs itself again under npx at
 * the pinned versions, as the other gates run their tools.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { AXE_CORE, PLAYWRIGHT } from "./pins.js";
import { Exit, run, Usage } from "./util.js";
import { handedOver, isJson, pass, refuse } from "./findings.js";

export const WIDTHS = [390, 768, 1440];
const THEMES = ["light", "dark"] as const;
const CHILD = "SYSSPEC_SITE_CHECK_CHILD";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".xml": "application/xml",
  ".txt": "text/plain; charset=utf-8",
  ".yaml": "text/yaml; charset=utf-8",
  ".yml": "text/yaml; charset=utf-8",
  ".wasm": "application/wasm",
};

/** `/docs/` for any spelling of a base path; `/` for none. */
export function normalBase(base: string | undefined): string {
  const trimmed = (base ?? "/").replace(/^\/+|\/+$/g, "");
  return trimmed ? `/${trimmed}/` : "/";
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** Every page of a built site as its URL path under `base`. */
export function sitePages(dir: string, base = "/"): string[] {
  return walk(dir)
    .filter((f) => f.endsWith(".html") && path.basename(f) !== "404.html")
    .map((f) => {
      const rel = path.relative(dir, f).split(path.sep).join("/");
      return base + (rel.endsWith("index.html") ? rel.slice(0, -"index.html".length) : rel);
    });
}

/** More pages of one kind than this, and `--sample` loads one of them. */
export const SAMPLE_OVER = 8;

/** What kind of page this is: the elements and the classes it is made
 * of, whatever it says. Two pages one template made differ in their
 * words and their rows, and not in this; a page written by hand, or a
 * template given a section the others lack, is a kind of its own. */
export function pageKind(html: string): string {
  const tags = new Set([...html.matchAll(/<([a-z][a-z0-9-]*)/g)].map((m) => m[1]));
  const classes = new Set(
    [...html.matchAll(/\sclass\s*=\s*["']([^"']*)["']/g)].flatMap((m) => m[1].split(/\s+/).filter(Boolean)),
  );
  return createHash("sha256")
    .update([...tags].sort().join(" "))
    .update("|")
    .update([...classes].sort().join(" "))
    .digest("hex")
    .slice(0, 16);
}

/** The pages `--sample` loads in a browser. A site of hundreds of pages
 * is a handful of templates, and loading each page six times takes
 * hours. Of every kind with more than SAMPLE_OVER pages it takes the
 * largest, where a long name or a wide table is likeliest. A kind of
 * fewer pages is loaded whole, so a small site is checked as it always
 * was. */
export function samplePages(dir: string, base = "/"): string[] {
  const kinds = new Map<string, { page: string; size: number }[]>();
  for (const page of sitePages(dir, base)) {
    const html = readFileSync(resolveFile(dir, base, page)!, "utf-8");
    const kind = pageKind(html);
    if (!kinds.has(kind)) kinds.set(kind, []);
    kinds.get(kind)!.push({ page, size: html.length });
  }
  const chosen = new Set<string>();
  for (const pages of kinds.values()) {
    if (pages.length <= SAMPLE_OVER) {
      for (const p of pages) chosen.add(p.page);
      continue;
    }
    // The first of the largest, so the choice does not move between runs.
    chosen.add(pages.reduce((a, b) => (b.size > a.size ? b : a)).page);
  }
  // In the site's own order, so a run reads as the full one does.
  return sitePages(dir, base).filter((p) => chosen.has(p));
}

/** The file a URL path of the site is served from, or null. */
export function resolveFile(dir: string, base: string, urlPath: string): string | null {
  let p: string;
  try {
    p = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (!p.startsWith(base)) {
    if (`${p}/` !== base) return null;
    p = base;
  }
  const rel = p.slice(base.length);
  const full = path.join(dir, rel);
  if (!full.startsWith(dir)) return null;
  const candidates = rel === "" || rel.endsWith("/") ? [path.join(full, "index.html")] : [full, path.join(full, "index.html")];
  for (const c of candidates) {
    if (existsSync(c) && statSync(c).isFile()) return c;
  }
  return null;
}

const idsOf = (html: string): Set<string> =>
  new Set([...html.matchAll(/\s(?:id|name)\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]));

/** Internal links and anchors that lead nowhere, as `page: problem`. */
export function brokenLinks(dir: string, base = "/"): string[] {
  const problems: string[] = [];
  const ids = new Map<string, Set<string>>();
  const idsFor = (file: string) => {
    if (!ids.has(file)) ids.set(file, idsOf(readFileSync(file, "utf-8")));
    return ids.get(file)!;
  };
  for (const page of sitePages(dir, base)) {
    const file = resolveFile(dir, base, page)!;
    const html = readFileSync(file, "utf-8");
    const seen = new Set<string>();
    for (const m of html.matchAll(/<a\b[^>]*?\shref\s*=\s*["']([^"']*)["']/g)) {
      const href = m[1].replace(/&amp;/g, "&");
      if (seen.has(href)) continue;
      seen.add(href);
      if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) continue;
      const url = new URL(href, `http://site${page}`);
      const target = resolveFile(dir, base, url.pathname);
      if (!target) {
        problems.push(`${page}: link to ${href} - no such page`);
        continue;
      }
      const hash = decodeURIComponent(url.hash.slice(1));
      if (hash && target.endsWith(".html") && !idsFor(target).has(hash)) {
        problems.push(`${page}: link to ${href} - no element with id "${hash}"`);
      }
    }
  }
  return problems;
}

function serve(dir: string, base: string): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    const file = resolveFile(dir, base, new URL(req.url ?? "/", "http://site").pathname);
    if (!file) {
      res.writeHead(404, { "content-type": "text/plain" }).end("not found");
      return;
    }
    const body = readFileSync(file);
    res.writeHead(200, {
      "content-type": MIME[path.extname(file)] ?? "application/octet-stream",
      // Stated, so a page's weight can be added up from what it fetched.
      "content-length": body.length,
    });
    res.end(body);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

/** Where a module might already be installed: here, NODE_PATH, and
 * beside any `playwright` on PATH (how npx -p makes it available). */
function moduleRoots(): string[] {
  const roots = [path.join(process.cwd(), "noop.js")];
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    const bin = path.join(dir, "playwright");
    if (existsSync(bin)) roots.push(realpathSync(bin));
  }
  return roots;
}

function resolveModule(id: string): string | null {
  for (const root of moduleRoots()) {
    try {
      return createRequire(root).resolve(id);
    } catch {
      /* next root */
    }
  }
  return null;
}

interface Tools {
  chromium: any;
  axeSource: string;
}

function loadTools(): Tools | null {
  const pw = resolveModule("playwright");
  const axe = resolveModule("axe-core/axe.min.js");
  if (!pw || !axe) return null;
  return { chromium: createRequire(pw)(pw).chromium, axeSource: readFileSync(axe, "utf-8") };
}

/** What a page may weigh, in KB as served, before the gate objects. The
 * figure is everything the page fetches from its own site without being
 * asked: its HTML, styles, scripts, fonts and pictures. */
export const DEFAULT_BUDGET_KB = 1500;

/** How many passes run at once: $SYSSPEC_SITE_CHECK_JOBS, else 3. A
 * page is judged once it is idle, so more passes than the machine has
 * cores to spare make a page look slow that is not. */
export function siteCheckJobs(): number {
  const n = Number(process.env.SYSSPEC_SITE_CHECK_JOBS);
  return Number.isInteger(n) && n >= 1 ? n : 3;
}

async function browserProblems(
  tools: Tools,
  origin: string,
  pages: string[],
  budgetKb: number,
  weights: Map<string, number>,
): Promise<string[]> {
  let browser: any;
  try {
    browser = await tools.chromium.launch();
  } catch (e) {
    throw new Usage(
      `site check: Chromium did not start - run 'npx -y ${PLAYWRIGHT} install chromium' and retry\n${String(e).split("\n")[0]}`,
    );
  }
  // One pass a theme and width, every page in each. The passes are
  // independent, so they run side by side; what they find is reported in
  // the order they are listed, whichever finishes first.
  const passes = THEMES.flatMap((theme) => WIDTHS.map((width) => ({ theme, width })));
  const found: string[][] = passes.map(() => []);
  const pass = async (index: number): Promise<void> => {
    const { theme, width } = passes[index];
    const problems = found[index];
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      colorScheme: theme,
      reducedMotion: "reduce",
    });
    // One pass carries the checks that do not depend on width.
    const full = width === WIDTHS[WIDTHS.length - 1];
    for (const pagePath of pages) {
      const where = `${pagePath} (${width}px, ${theme})`;
      const page = await context.newPage();
      const outside = new Set<string>();
      const errors: string[] = [];
      page.on("request", (r: any) => {
        const u = new URL(r.url());
        if (/^https?:$/.test(u.protocol) && u.origin !== origin) outside.add(u.host);
      });
      let bytes = 0;
      page.on("response", (r: any) => {
        if (new URL(r.url()).origin === origin) bytes += Number(r.headers()["content-length"] ?? 0);
      });
      page.on("pageerror", (e: any) => errors.push(String(e).split("\n")[0]));
      page.on("console", (m: any) => {
        if (m.type() === "error") errors.push(m.text().split("\n")[0]);
      });
      // Outside requests are counted, never made: the gate gives the
      // same answer with or without a network.
      await context.route(
        (u: URL) => /^https?:$/.test(u.protocol) && u.origin !== origin,
        (route: any) => route.abort(),
      );
      await page.goto(origin + pagePath, { waitUntil: "load" });
      await page.waitForLoadState("networkidle").catch(() => {});
      // Pages finish their own work when the browser is idle - a code
      // block gains keyboard access to its scrolling then - so the page
      // is judged as a reader gets it, after that has run.
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            // A page that animates is never idle: the wait is capped.
            const idle = (fn: () => void) =>
              (window as any).requestIdleCallback
                ? (window as any).requestIdleCallback(fn, { timeout: 500 })
                : setTimeout(fn, 1);
            idle(() => idle(() => resolve()));
            setTimeout(resolve, 1500);
          }),
      );
      const overflow: number = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      if (overflow > 1) problems.push(`${where}: scrolls sideways by ${overflow}px`);
      if (full && theme === THEMES[0]) {
        const kb = Math.round(bytes / 1024);
        weights.set(pagePath, kb);
        if (budgetKb > 0 && kb > budgetKb) {
          problems.push(
            `${pagePath}: weighs ${kb} KB as served, over the budget of ${budgetKb} KB - load less up front, or raise --budget-kb on purpose`,
          );
        }
        for (const host of [...outside].sort()) {
          problems.push(`${pagePath}: requests ${host} - a site calls no host but its own`);
        }
        for (const e of [...new Set(errors)].filter((e) => !/net::ERR_FAILED/.test(e))) {
          problems.push(`${pagePath}: console error - ${e}`);
        }
      }
      if (full) {
        // Work a page puts off is often put off twice: a code block
        // hears of its size on a rendered frame, waits a quarter second,
        // then waits for an idle moment before it takes keyboard focus.
        // So the page is walked through the same steps before it is
        // judged: frames, the pause, then an idle callback of our own,
        // which is queued behind the page's and so runs after it.
        await page.evaluate(
          () =>
            new Promise<void>((resolve) => {
              const frame = (fn: () => void) => requestAnimationFrame(() => fn());
              const idle = (fn: () => void) =>
                (window as any).requestIdleCallback
                  ? (window as any).requestIdleCallback(fn, { timeout: 3000 })
                  : setTimeout(fn, 1);
              frame(() => frame(() => setTimeout(() => idle(() => frame(resolve)), 350)));
              // A page that never settles is judged as it is.
              setTimeout(resolve, 5000);
            }),
        );
        await page.addScriptTag({ content: tools.axeSource });
        const violations: any[] = await page.evaluate(async () => {
          const result = await (window as any).axe.run(document, {
            runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] },
          });
          return result.violations
            .filter((v: any) => v.impact === "serious" || v.impact === "critical")
            .map((v: any) => ({
              id: v.id,
              help: v.help,
              count: v.nodes.length,
              first: v.nodes[0]?.target?.join(" ") ?? "",
            }));
        });
        for (const v of violations) {
          problems.push(
            `${pagePath} (${theme}): accessibility - ${v.id}: ${v.help} (${v.count} element(s), first: ${v.first})`,
          );
        }
      }
      await page.close();
    }
    await context.close();
  };
  try {
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < passes.length) await pass(next++);
    };
    await Promise.all(Array.from({ length: Math.min(siteCheckJobs(), passes.length) }, worker));
  } finally {
    await browser.close();
  }
  return found.flat();
}

export async function runSiteCheck(
  dirArg: string,
  baseArg: string | undefined,
  linksOnly: boolean,
  budgetKb = DEFAULT_BUDGET_KB,
  /** Load one page of each kind in the browser, not every page. */
  sample = false,
): Promise<number> {
  const weights = new Map<string, number>();
  const dir = path.resolve(dirArg);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    throw new Usage(`site check: ${dirArg} is not a built site - build it first`);
  }
  const base = normalBase(baseArg);
  const pages = sitePages(dir, base);
  if (!pages.length) throw new Usage(`site check: no pages under ${dirArg}`);

  const problems = brokenLinks(dir, base);
  const loaded = sample && !linksOnly ? samplePages(dir, base) : pages;
  if (!linksOnly) {
    const tools = loadTools();
    if (!tools) {
      if (process.env[CHILD]) {
        throw new Usage("site check: playwright and axe-core did not resolve under npx");
      }
      // Run again where the pinned tools resolve, as the other gates
      // run theirs: nothing to install by hand.
      const install = run(["npx", "-y", PLAYWRIGHT, "install", "chromium"], { inherit: isJson() ? "stderr" : true });
      if (install.status !== 0) throw new Usage("site check: could not install Chromium for Playwright");
      const again = run(
        ["npx", "-y", "-p", PLAYWRIGHT, "-p", AXE_CORE, "node", process.argv[1], ...process.argv.slice(2)],
        { inherit: true, env: { ...process.env, [CHILD]: "1" } },
      );
      // The run that has the tools gave the verdict, in whatever format was asked for.
      handedOver();
      return again.status;
    }
    const server = await serve(dir, base);
    try {
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      problems.push(...(await browserProblems(tools, origin, loaded, budgetKb, weights)));
    } finally {
      server.close();
    }
  }

  if (problems.length) {
    // A problem is about a page of the built site, not a file of the repository.
    return refuse(GATE, problems.map((message) => ({ message, rule: ruleOf(message) })));
  }
  const browser = `sideways scroll at ${WIDTHS.join("/")}px, console errors, outside requests, page weight and accessibility in both themes`;
  const what = linksOnly
    ? "every internal link resolves"
    : loaded.length < pages.length
      ? `every link; ${loaded.length} of them in a browser, the largest of each kind of page, for ${browser}`
      : `links, ${browser}`;
  const heaviest = [...weights].sort((a, b) => b[1] - a[1])[0];
  if (heaviest) {
    console.log(`site check: heaviest page ${heaviest[0]} at ${heaviest[1]} KB as served (budget ${budgetKb || "off"})`);
  }
  return pass(GATE, `${pages.length} page(s) in ${dirArg} - ${what}`);
}

const GATE = "site check";

/** What kind of problem a line is, from how it is said. */
function ruleOf(message: string): string {
  if (message.includes(": accessibility - ")) return `accessibility-${/accessibility - ([\w-]+):/.exec(message)?.[1] ?? "violation"}`;
  if (message.includes("scrolls sideways")) return "sideways-scroll";
  if (message.includes("KB as served")) return "page-weight";
  if (message.includes(": requests ")) return "outside-request";
  if (message.includes(": console error - ")) return "console-error";
  if (message.includes("no element with id")) return "broken-anchor";
  return "broken-link";
}

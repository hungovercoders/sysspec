/** The static half of `sysspec site check`: pages, base paths and the
 * links between them. The browser half is exercised by `task site:check`
 * against both built sites. */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { brokenLinks, normalBase, pageKind, resolveFile, runSiteCheck, SAMPLE_OVER, samplePages, sitePages } from "../src/site-check.js";

let dir: string;
const page = (rel: string, body: string) => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  writeFileSync(path.join(dir, rel), `<html><body>${body}</body></html>`);
};

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "sysspec-site-"));
  page("index.html", '<a href="/guide/">g</a> <a href="/guide/#setup">s</a> <a href="https://example.com/x">out</a>');
  page("guide/index.html", '<h2 id="setup">Setup</h2> <a href="../">home</a> <a href="#setup">here</a>');
  page("404.html", '<a href="/nowhere/">not checked</a>');
  writeFileSync(path.join(dir, "spec.yaml"), "a: 1\n");
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("a base path is normalised to one leading and one trailing slash", () => {
  expect(normalBase(undefined)).toBe("/");
  expect(normalBase("/")).toBe("/");
  expect(normalBase("docs")).toBe("/docs/");
  expect(normalBase("/docs/")).toBe("/docs/");
});

test("every page but the 404 is listed, under the base", () => {
  expect(sitePages(dir)).toEqual(["/guide/", "/"]);
  expect(sitePages(dir, "/docs/")).toEqual(["/docs/guide/", "/docs/"]);
});

test("a URL resolves to its file, a directory to its index, and nothing outside the base", () => {
  expect(resolveFile(dir, "/", "/guide/")).toBe(path.join(dir, "guide", "index.html"));
  expect(resolveFile(dir, "/", "/guide")).toBe(path.join(dir, "guide", "index.html"));
  expect(resolveFile(dir, "/", "/spec.yaml")).toBe(path.join(dir, "spec.yaml"));
  expect(resolveFile(dir, "/docs/", "/guide/")).toBeNull();
  expect(resolveFile(dir, "/docs/", "/docs")).toBe(path.join(dir, "index.html"));
  expect(resolveFile(dir, "/", "/../etc/passwd")).toBeNull();
});

test("a site whose links all resolve has no broken links", () => {
  expect(brokenLinks(dir)).toEqual([]);
});

test("a link to a missing page and a link to a missing anchor are both named", async () => {
  page("broken/index.html", '<a href="/gone/">x</a> <a href="/guide/#teardown">y</a> <a href="mailto:a@example.com">m</a>');
  expect(brokenLinks(dir)).toEqual([
    "/broken/: link to /gone/ - no such page",
    '/broken/: link to /guide/#teardown - no element with id "teardown"',
  ]);
  expect(await runSiteCheck(dir, undefined, true)).toBe(1);
  rmSync(path.join(dir, "broken"), { recursive: true });
  expect(await runSiteCheck(dir, undefined, true)).toBe(0);
});

test("a directory that is not a built site is refused", async () => {
  await expect(runSiteCheck(path.join(dir, "absent"), undefined, true)).rejects.toThrow(/not a built site/);
});

// -- the sample -------------------------------------------------------------

test("a page's kind is what it is made of, not what it says", () => {
  const service = (name: string, rows: number) =>
    `<main class="page"><h1>${name}</h1><table class="sc-table">${"<tr><td>x</td></tr>".repeat(rows)}</table></main>`;
  expect(pageKind(service("Orders", 3))).toBe(pageKind(service("A much longer name than that", 40)));
  // Another element, or another class, is another kind.
  expect(pageKind(service("Orders", 3))).not.toBe(pageKind(service("Orders", 3).replace("</main>", "<pre>x</pre></main>")));
  expect(pageKind(service("Orders", 3))).not.toBe(pageKind(service("Orders", 3).replace("sc-table", "sc-table sc-wide")));
  // The order classes are written in is not a difference.
  expect(pageKind('<p class="a b">x</p>')).toBe(pageKind('<p class="b  a">y</p>'));
});

test("the sample is the largest page of a kind of many, and every page of a kind of few", () => {
  const site = mkdtempSync(path.join(tmpdir(), "sysspec-sample-"));
  const put = (rel: string, body: string) => {
    mkdirSync(path.dirname(path.join(site, rel)), { recursive: true });
    writeFileSync(path.join(site, rel), `<html><body>${body}</body></html>`);
  };
  try {
    put("index.html", '<h1 class="home">Home</h1>');
    put("about/index.html", "<h1>About</h1><p>words</p>");
    // Twelve service pages of one template; svc07 has the most in it.
    for (let i = 0; i < 12; i++) {
      const name = `svc${String(i).padStart(2, "0")}`;
      put(`services/${name}/index.html`, `<h1 class="svc">${name}</h1><ul class="ops">${"<li>op</li>".repeat(i === 7 ? 30 : 2)}</ul>`);
    }
    // Eight team pages of one template: few enough to load them all.
    for (let i = 0; i < SAMPLE_OVER; i++) put(`teams/t${i}/index.html`, `<h1 class="team">t${i}</h1>`);
    // One service page with a section the others lack is its own kind.
    put("services/svc99/index.html", '<h1 class="svc">svc99</h1><ul class="ops"><li>op</li></ul><table class="slo"></table>');

    const sample = samplePages(site);
    expect(sample.filter((p) => p.startsWith("/services/"))).toEqual(["/services/svc07/", "/services/svc99/"]);
    expect(sample.filter((p) => p.startsWith("/teams/"))).toHaveLength(SAMPLE_OVER);
    expect(sample).toContain("/");
    expect(sample).toContain("/about/");
    expect(sample).toHaveLength(2 + SAMPLE_OVER + 2);
    // Its order is the site's, and it is the same every time.
    expect(sample).toEqual(sitePages(site).filter((p) => sample.includes(p)));
    expect(samplePages(site)).toEqual(sample);
    // Under a base path too.
    expect(samplePages(site, "/docs/")).toEqual(sample.map((p) => `/docs${p}`));
  } finally {
    rmSync(site, { recursive: true, force: true });
  }
});

test("a small site's sample is the whole site", () => {
  expect(samplePages(dir)).toEqual(sitePages(dir));
});

test("the sample checks every link of every page all the same", async () => {
  // A broken link on a page the sample does not load is still found:
  // the link check reads every page.
  const site = mkdtempSync(path.join(tmpdir(), "sysspec-sample-links-"));
  try {
    for (let i = 0; i < 12; i++) {
      mkdirSync(path.join(site, `s${i}`), { recursive: true });
      writeFileSync(path.join(site, `s${i}`, "index.html"), `<html><body><h1>s${i}</h1>${i === 11 ? '<a href="/gone/">x</a>' : ""}</body></html>`);
    }
    expect(samplePages(site)).toHaveLength(2); // the kind with the link, and the kind without
    expect(brokenLinks(site)).toEqual(["/s11/: link to /gone/ - no such page"]);
  } finally {
    rmSync(site, { recursive: true, force: true });
  }
});

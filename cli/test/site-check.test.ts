/** The static half of `sysspec site check`: pages, base paths and the
 * links between them. The browser half is exercised by `task site:check`
 * against both built sites. */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { brokenLinks, normalBase, resolveFile, runSiteCheck, sitePages } from "../src/site-check.js";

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

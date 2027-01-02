/** The implement and consume journeys are said once, in journeys.json:
 * the catalog's two pages read it, and what it says `verify` checks is
 * what `verify` prints. */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.join(here, "..", "templates", "init", "docs-site", "src");
const read = (...rel: string[]) => readFileSync(path.join(...rel), "utf-8");

interface Check {
  label: string;
  title: string;
  page?: string;
  text: string;
}
interface Journey {
  skill: string;
  steps: { title: string; command?: string; text: string; checks?: boolean }[];
  checks: Check[];
}
const journeys: Record<"implement" | "consume", Journey> = JSON.parse(read(site, "lib", "journeys.json"));

test("each check a journey lists is one verify prints, under the name verify gives it", () => {
  const source = read(here, "..", "src", "contracts.ts");
  for (const name of ["implement", "consume"] as const) {
    for (const check of journeys[name].checks) {
      // The consumer's first check is named for where the mocks came from.
      const label = check.label.replace("pinned mocks", '${opts.serviceDir ? "service\'s" : "pinned"} mocks');
      expect(source, `${name}: '${check.label}' is not a check verify runs`).toContain(label);
    }
  }
  // In the order the table prints them.
  expect(journeys.implement.checks.map((c) => c.title)).toEqual([
    "Contract tests",
    "The bound feature suite, through the recording proxy",
    "Evidence",
    "Data contract rows",
    "The null service",
    "Schema fuzz",
  ]);
  expect(journeys.consume.checks.map((c) => c.title)).toEqual(["The suite against the pinned mocks", "The null service"]);
});

test("a check's page is a gate page of the site, and each journey has one step that lists the checks", () => {
  const gates = path.join(here, "..", "..", "website", "src", "content", "docs", "gates");
  for (const journey of Object.values(journeys).filter((j) => typeof j === "object")) {
    for (const check of journey.checks) if (check.page) expect(() => read(gates, `${check.page}.md`)).not.toThrow();
    expect(journey.steps.filter((s) => s.checks)).toHaveLength(1);
    expect(read(here, "..", "..", "plugin", "skills", journey.skill, "SKILL.md")).toContain(`name: ${journey.skill}`);
  }
});

test("the catalog's two pages show the journeys from the file, and write no step of their own", () => {
  for (const [page, name] of [["implementing", "implement"], ["consuming", "consume"]] as const) {
    const text = read(site, "pages", `${page}.astro`);
    expect(text).toContain(`journey('${name}')`);
    expect(text).toContain("<Journey journey=");
    // A heading on the page would be a step said a second time.
    expect(text).not.toMatch(/<h2|<ol/);
  }
});

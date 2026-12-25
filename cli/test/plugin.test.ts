/** The Claude Code plugin is skills only. It used to carry an MCP server
 * pointed at this repository's example suite, so every project it was
 * installed in was answered about orders and payments; these tests keep a
 * server, or the suite, from coming back into what is installed. */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const plugin = path.join(root, "plugin");
const json = (file: string) => JSON.parse(readFileSync(file, "utf-8"));

test("the marketplace installs the plugin directory, not the repository", () => {
  const market = json(path.join(root, ".claude-plugin/marketplace.json"));
  expect(market.plugins).toHaveLength(1);
  expect(market.plugins[0]).toMatchObject({ name: "sysspec", source: "./plugin" });
});

test("the plugin holds a manifest and skills, and no MCP server or suite", () => {
  expect(readdirSync(plugin).sort()).toEqual([".claude-plugin", "skills"]);
  expect(readdirSync(path.join(plugin, ".claude-plugin"))).toEqual(["plugin.json"]);
  const manifest = json(path.join(plugin, ".claude-plugin/plugin.json"));
  expect(manifest.name).toBe("sysspec");
  expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
  expect(manifest).not.toHaveProperty("mcpServers");
  expect(existsSync(path.join(plugin, ".mcp.json"))).toBe(false);
});

const SKILLS = ["author-service", "consume-service", "implement-service", "shape-suite", "sysspec"];
const skillText = (skill: string) => readFileSync(path.join(plugin, "skills", skill, "SKILL.md"), "utf-8");
const descriptionOf = (skill: string) => /^---\nname: .+\ndescription: (.+)\n---\n/.exec(skillText(skill))![1];

test("each skill is a directory named as its SKILL.md names it", () => {
  const skills = readdirSync(path.join(plugin, "skills")).sort();
  expect(skills).toEqual(SKILLS);
  for (const skill of skills) {
    expect(skillText(skill)).toMatch(new RegExp(`^---\\nname: ${skill}\\ndescription: .+\\n---\\n`));
  }
});

/** One shape, so that reading one skill teaches how to read the rest. */
const SHAPE = ["When to use it", "Ground rules", "Steps", "Done when", "Hand over"];

test("every skill has the one shape: when, ground rules, steps, done when, hand over", () => {
  for (const skill of SKILLS) {
    const text = skillText(skill);
    const h2 = [...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    // The five, in order. A skill may add named routes, between its
    // steps and its done-when and nowhere else.
    expect(h2.filter((h) => SHAPE.includes(h)), skill).toEqual(SHAPE);
    expect(h2.slice(0, 3), skill).toEqual(SHAPE.slice(0, 3));
    expect(h2.slice(-2), skill).toEqual(SHAPE.slice(-2));

    const section = (name: string) => text.split(`\n## ${name}\n`)[1].split(/\n## /)[0];
    const steps = [...section("Steps").matchAll(/^### (\d+)\. /gm)].map((m) => Number(m[1]));
    expect(steps.length, `${skill}: numbered steps`).toBeGreaterThan(2);
    expect(steps, skill).toEqual(steps.map((_, i) => i + 1));
    expect(section("Done when"), skill).toMatch(/^- \[ \] /m);
  }
});

test("every skill says which skill takes over, and names only skills there are", () => {
  for (const skill of SKILLS) {
    const text = skillText(skill);
    const handOver = text.split("\n## Hand over\n")[1];
    const named = new Set([...handOver.matchAll(/`([a-z]+(?:-[a-z]+)?)`/g)].map((m) => m[1]));
    const others = [...named].filter((name) => SKILLS.includes(name) && name !== skill);
    expect(others.length, `${skill} hands over to another skill`).toBeGreaterThan(0);
    // Anywhere in the skill: a name shaped like a skill's is a skill's.
    for (const m of text.matchAll(/`([a-z]+-(?:service|suite))`/g)) {
      expect(SKILLS, `${skill} names ${m[1]}`).toContain(m[1]);
    }
  }
});

test("the conventions and the pin are each written once, beside the sysspec skill", () => {
  const beside = path.join(plugin, "skills", "sysspec");
  for (const file of ["conventions.md", "pinning.md"]) expect(existsSync(path.join(beside, file)), file).toBe(true);
  // A sentence of each, as a marker: in its file and in no skill.
  const markers = ["Money is an integer in minor units", "is cut for each changed service on every merge"];
  const once = [readFileSync(path.join(beside, "conventions.md"), "utf-8"), readFileSync(path.join(beside, "pinning.md"), "utf-8")];
  markers.forEach((marker, i) => expect(once[i]).toContain(marker));
  for (const skill of SKILLS) {
    for (const marker of markers) expect(skillText(skill), `${skill} repeats it`).not.toContain(marker);
  }
  // Every skill that needs one says where it is.
  for (const skill of ["author-service", "shape-suite", "sysspec"]) expect(skillText(skill)).toContain("`conventions.md`");
  for (const skill of ["implement-service", "consume-service", "sysspec"]) expect(skillText(skill)).toContain("`pinning.md`");
  expect(existsSync(path.join(plugin, "skills", "implement-service", "templates", "renovate.json"))).toBe(true);
  expect(existsSync(path.join(plugin, "skills", "implement-service", "templates", "renovate.pins.json"))).toBe(true);
});

/** What a request and a description have in common: their words, less
 * the ones every sentence has, each counted for less the more of the
 * descriptions use it. The words a question is asked with (what, who,
 * which) are kept: a question is the reading skill's. It is not how a model chooses a skill. It is a
 * check that the words people ask with are in one description more than
 * in the others, which is the part of that choice a description decides. */
const STOP = new Set(
  ("a an and are as at be been before by can do does for from had has have in into is it its of on one or our " +
    "should so than that the their them there these this to up use used using we when will with " +
    "without would you your not new also any all each every such called named").split(" "),
);
const words = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((word) => word.length > 2 && !STOP.has(word))
      .map((word) => word.replace(/(?:ing|ed|es|s)$/, (end) => (word.length - end.length > 3 ? "" : end))),
  );

function chosen(request: string): { skill: string; scores: Record<string, number> } {
  const vocab = Object.fromEntries(SKILLS.map((skill) => [skill, words(descriptionOf(skill))]));
  const scores: Record<string, number> = {};
  for (const skill of SKILLS) {
    scores[skill] = 0;
    for (const word of words(request)) {
      if (!vocab[skill].has(word)) continue;
      scores[skill] += 1 / SKILLS.filter((other) => vocab[other].has(word)).length;
    }
  }
  const ranked = [...SKILLS].sort((a, b) => scores[b] - scores[a]);
  // A tie is no choice.
  return { skill: scores[ranked[0]] > scores[ranked[1]] ? ranked[0] : `${ranked[0]} or ${ranked[1]}`, scores };
}

const REQUESTS: [request: string, skill: string][] = [
  ["what does the order_placed event contain?", "sysspec"],
  ["who consumes the payments.settled channel?", "sysspec"],
  ["which team owns fulfilment?", "sysspec"],
  ["what does the word settled mean here?", "sysspec"],
  ["is this payload valid against the contract?", "sysspec"],
  ["who would a change to this column reach?", "sysspec"],

  ["set up a spec repo for our system", "shape-suite"],
  ["add a new service called returns to the suite", "shape-suite"],
  ["we are sunsetting notifications: deprecate it", "shape-suite"],
  ["split orders into two services", "shape-suite"],
  ["move fulfilment to the logistics team", "shape-suite"],
  ["declare a team and the domain it owns", "shape-suite"],
  ["replace the starter with our first real service", "shape-suite"],
  ["rename the payments service", "shape-suite"],
  ["retire the old invoicing service", "shape-suite"],

  ["orders should let a customer add a gift message", "author-service"],
  ["add an endpoint to cancel an order", "author-service"],
  ["specify the behaviour of refunds", "author-service"],
  ["there is a bug: a paid order can still be cancelled", "author-service"],
  ["we need a breaking change to the order_placed event", "author-service"],
  ["declare the storefront as a client of orders", "author-service"],
  ["review this change to the payments contract", "author-service"],
  ["define shipment as a concept, with its rules", "author-service"],
  ["write the journey for checking out", "author-service"],
  ["add a field to the settled message", "author-service"],

  ["implement the orders service", "implement-service"],
  ["build the payments API for real, in Go", "implement-service"],
  ["start the implementation from our stack template", "implement-service"],
  ["verification is failing, make it pass", "implement-service"],
  ["take the fulfilment contracts to production", "implement-service"],

  ["build a frontend against the orders API", "consume-service"],
  ["build a UI on payments with mock data", "consume-service"],
  ["generate typed client code from the contracts", "consume-service"],
  ["subscribe to the order events from our reporting job", "consume-service"],
  ["integrate our partner app with orders", "consume-service"],
];

test("the descriptions do not overlap: each request has one skill whose description it matches best", () => {
  const wrong = REQUESTS.map(([request, skill]) => ({ request, skill, got: chosen(request) }))
    .filter(({ skill, got }) => got.skill !== skill)
    .map(({ request, skill, got }) => `"${request}" -> ${got.skill}, not ${skill} ${JSON.stringify(got.scores)}`);
  expect(wrong).toEqual([]);
});

test("a description says when to use its skill, and stays short enough to be read whole", () => {
  for (const skill of SKILLS) {
    const description = descriptionOf(skill);
    expect(description, skill).toMatch(/\bUse (when|to)\b/);
    // Claude Code's own limit for a description.
    expect(description.length, skill).toBeLessThanOrEqual(1024);
  }
});

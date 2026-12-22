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

test("the plugin holds a manifest and skills, and no MCP server or spec tree", () => {
  expect(readdirSync(plugin).sort()).toEqual([".claude-plugin", "skills"]);
  expect(readdirSync(path.join(plugin, ".claude-plugin"))).toEqual(["plugin.json"]);
  const manifest = json(path.join(plugin, ".claude-plugin/plugin.json"));
  expect(manifest.name).toBe("sysspec");
  expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
  expect(manifest).not.toHaveProperty("mcpServers");
  expect(existsSync(path.join(plugin, ".mcp.json"))).toBe(false);
});

test("each skill is a directory named as its SKILL.md names it", () => {
  const skills = readdirSync(path.join(plugin, "skills")).sort();
  expect(skills).toEqual(["author-service", "consume-service", "implement-service", "sysspec"]);
  for (const skill of skills) {
    const text = readFileSync(path.join(plugin, "skills", skill, "SKILL.md"), "utf-8");
    expect(text).toMatch(new RegExp(`^---\\nname: ${skill}\\ndescription: .+\\n---\\n`));
  }
});

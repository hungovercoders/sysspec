/** One grammar for the tools' arguments: an argument is named for the
 * thing it names, described, and refused the same way whether the tool
 * is called through the MCP server or in a page.
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTools, TOOLS as PAGE_TOOLS } from "../src/browser.js";
import { createServer } from "../src/server.js";
import { SpecsBundle } from "../src/source/bundle.js";
import { FsSpecSource } from "../src/source/fs.js";
import { normalise, tool, TOOLS } from "../src/tools.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const specs = path.resolve(here, "..", "..", "specs");

let tmp: string;
let client: Client;
let page: ReturnType<typeof createTools>;

beforeAll(async () => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-grammar-"));
  const out = path.join(tmp, "bundle.json");
  execFileSync(process.execPath, [path.join(here, "..", "scripts", "bundle-specs.mjs")], {
    env: { ...process.env, SPECS_DIR: specs, SPECS_BUNDLE_OUT: out },
  });
  page = createTools(JSON.parse(readFileSync(out, "utf-8")) as SpecsBundle);
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test", version: "0.0.0" });
  await Promise.all([createServer(new FsSpecSource(specs)).connect(a), client.connect(b)]);
});
afterAll(async () => {
  await client.close();
  rmSync(tmp, { recursive: true, force: true });
});

/** A call through the server: the answer, or the refusal's text. */
async function served(name: string, args: Record<string, unknown> = {}): Promise<{ ok: boolean; value: any }> {
  const res: any = await client.callTool({ name, arguments: args });
  const text = res.content[0].text as string;
  return res.isError ? { ok: false, value: text } : { ok: true, value: JSON.parse(text) };
}

/** The same call in a page. */
async function paged(name: string, args: Record<string, unknown> = {}): Promise<{ ok: boolean; value: any }> {
  const out = await page.call(name, args);
  return out.ok ? { ok: true, value: out.result } : { ok: false, value: out.error };
}

describe("what a client is told", () => {
  test("every argument of every tool is described, and says when it is required", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name));
    for (const t of tools) {
      const spec = tool(t.name)!;
      const properties = (t.inputSchema.properties ?? {}) as Record<string, { description?: string }>;
      for (const arg of spec.args) {
        expect(properties[arg.name]?.description, `${t.name}.${arg.name}`).toContain(arg.description);
        expect(properties[arg.name]!.description!.startsWith("Required. "), `${t.name}.${arg.name}`).toBe(
          Boolean(arg.required),
        );
        for (const old of arg.was ?? []) {
          expect(properties[old]?.description, `${t.name}.${old}`).toBe(`Deprecated: use ${arg.name}.`);
        }
      }
    }
  });

  test("an argument with a fixed set of values names them", async () => {
    const { tools } = await client.listTools();
    const schema = (name: string, arg: string) =>
      JSON.stringify((tools.find((t) => t.name === name)!.inputSchema.properties as any)[arg]);
    expect(schema("list_services", "status")).toContain('"enum":["draft","published","deprecated"]');
    expect(schema("list_operations", "kind")).toContain('"enum":["http","event"]');
    expect(schema("search_specs", "kind")).toContain('"data-contract"');
  });

  test("the server says where to start", () => {
    const instructions = client.getInstructions() ?? "";
    expect(instructions).toContain("Start with get_system");
    expect(instructions).toContain("operation_id");
  });

  test("the page is handed the same table", () => {
    expect(PAGE_TOOLS).toBe(TOOLS);
    expect(page.names).toEqual(TOOLS.map((t) => t.name));
  });
});

describe("one name for one thing", () => {
  test("no tool calls a service, an operation or an artifact's path anything else", () => {
    for (const t of TOOLS) {
      const names = t.args.map((a) => a.name);
      expect(names, t.name).not.toContain("name");
      expect(names, t.name).not.toContain("operation");
    }
    // path is an artifact's path wherever it is an argument.
    for (const t of TOOLS.filter((x) => x.args.some((a) => a.name === "path"))) {
      expect(t.args.find((a) => a.name === "path")!.description, t.name).toMatch(/path|contract|file/i);
      expect(t.args.find((a) => a.name === "path")!.description, t.name).not.toMatch(/HTTP/);
    }
  });

  test.each([
    ["get_service", { service: "orders" }, { name: "orders" }],
    ["get_client", { client: "storefront" }, { name: "storefront" }],
    ["get_domain", { domain: "commerce" }, { name: "commerce" }],
    ["get_team", { team: "team-commerce" }, { name: "team-commerce" }],
    [
      "get_acceptance_criteria",
      { service: "orders", operation_id: "place_order_v5", names_only: true },
      { service: "orders", operation: "place_order_v5", names_only: true },
    ],
    ["impact", { service: "orders", operation_id: "place_order_v5" }, { service: "orders", operation: "place_order_v5" }],
    [
      "get_operation",
      { service: "orders", method: "POST", route: "/v5/orders" },
      { service: "orders", method: "POST", path: "/v5/orders" },
    ],
  ])("%s takes the name an argument has now, and the one it had", async (name, now, before) => {
    const a = await served(name, now);
    const b = await served(name, before);
    expect(a.ok, JSON.stringify(a.value).slice(0, 200)).toBe(true);
    expect(b).toEqual(a);
    expect(await paged(name, now)).toEqual(a);
    expect(await paged(name, before)).toEqual(a);
  });

  test("where a call passes both names, the one it has now is read", async () => {
    const out = await served("get_service", { service: "orders", name: "payments" });
    expect(out.value.name).toBe("orders");
  });
});

describe("refused the same way, served or in a page", () => {
  test.each([
    ["an argument the tool does not take", "get_service", { service: "orders", nmae: "orders" }, /get_service takes no argument 'nmae'\. Its arguments: \['service'\]/],
    ["an argument it needs and was not passed", "get_service", {}, /get_service needs service: The service's name, as list_services gives it\./],
    ["a required argument left empty", "trace_channel", { address: "" }, /trace_channel needs address/],
    ["a value outside the ones it may take", "list_services", { status: "live" }, /list_services: status must be one of \['draft', 'published', 'deprecated'\], and "live" is not/],
    ["a number that is not one", "search_specs", { query: "order", limit: "many" }, /search_specs: limit must be a whole number, and "many" is not/],
    ["a size out of range", "get_artifact", { service: "orders", path: "contracts/openapi.v5.yaml", max_bytes: 0 }, /max_bytes must be 1 or more/],
    ["a flag that is neither true nor false", "get_acceptance_criteria", { service: "orders", names_only: "yes" }, /names_only must be true or false/],
  ])("%s", async (_what, name, args, message) => {
    const a = await served(name, args);
    expect(a.ok).toBe(false);
    expect(a.value).toMatch(message);
    expect(await paged(name, args)).toEqual(a);
  });

  test("a tool that does not exist is named with the ones that do", async () => {
    const out = await paged("get_everything");
    expect(out.ok).toBe(false);
    expect(out.value).toMatch(/No tool 'get_everything'\. Tools: \['get_system', 'list_services'/);
  });
});

describe("read the same way, served or in a page", () => {
  test("an argument left empty is an argument not passed", async () => {
    const whole = await served("list_services");
    for (const empty of ["", null]) {
      expect(await served("list_services", { domain: empty, team: empty, status: empty })).toEqual(whole);
      expect(await paged("list_services", { domain: empty, team: empty, status: empty })).toEqual(whole);
    }
    const listed = await served("get_message_schema", { service: "orders" });
    expect(await served("get_message_schema", { service: "orders", message: "", path: null })).toEqual(listed);
    expect(await paged("get_message_schema", { service: "orders", message: "", path: null })).toEqual(listed);
  });

  test("a number or a flag sent as text is read as one", async () => {
    const two = await served("search_specs", { query: "order", limit: 2 });
    expect(two.value.returned).toBe(2);
    expect(await served("search_specs", { query: "order", limit: "2" })).toEqual(two);
    expect(await paged("search_specs", { query: "order", limit: "2" })).toEqual(two);
    const names = await served("get_acceptance_criteria", { service: "orders", names_only: true });
    expect(await served("get_acceptance_criteria", { service: "orders", names_only: "true" })).toEqual(names);
  });

  test("what is not passed takes the value the table gives it", () => {
    expect(normalise(tool("search_specs")!, { query: "x" })).toEqual({ query: "x", limit: 20, offset: 0 });
    expect(normalise(tool("get_acceptance_criteria")!, { service: "orders" })).toEqual({
      service: "orders",
      names_only: false,
      max_bytes: 50_000,
    });
  });

  test("a payload may be null, and a response's status a number", async () => {
    const out = await served("validate_payload", { service: "orders", message: "PlaceOrderRequest", payload: null });
    expect(out.ok).toBe(true);
    expect(out.value.valid).toBe(false);
    const response = await served("validate_payload", {
      service: "orders",
      operation_id: "place_order_v5",
      response: 201,
      payload: {},
    });
    expect(response.value.checked).toBe("response 201");
    expect(await paged("validate_payload", { service: "orders", operation_id: "place_order_v5", response: 201, payload: {} })).toEqual(response);
  });
});

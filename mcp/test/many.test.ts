/** The tools on a suite of many services: an answer is a page and says
 * where the rest is, a miss names the nearest, a search parses a file
 * once, and a call scans the tree once. */

import { promises as fsp, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { createTools } from "../src/browser.js";
import { getDomain, getService, getTeam, listServices, nearest, noSuch, pointerAt, searchSpecs } from "../src/core.js";
import { createServer } from "../src/server.js";
import { FsSpecSource } from "../src/source/fs.js";

const COUNT = 120;
const DOMAINS = ["billing", "catalogue", "shipping"];
const name = (i: number) => `svc-${String(i).padStart(3, "0")}`;

function openapi(n: string): string {
  return [
    "openapi: 3.1.0",
    "info:",
    `  title: ${n} API`,
    "  version: 1.0.0",
    "paths:",
    `  /${n}/parcels:`,
    "    get:",
    `      operationId: list_${n.replace("-", "_")}_parcels`,
    "      summary: List the parcels this service holds",
    "      responses:",
    "        200:",
    "          description: The parcels, newest first",
    "components:",
    "  schemas:",
    "    Parcel:",
    "      type: object",
    "      properties:",
    "        parcel_id:",
    "          type: string",
    "          description: Identifies one parcel",
    "",
  ].join("\n");
}

function writeSuite(dir: string): void {
  writeFileSync(
    path.join(dir, "teams.yaml"),
    "teams:\n" + [0, 1, 2, 3].map((t) => `  - name: team-${t}\n    title: Team ${t}\n`).join(""),
  );
  writeFileSync(
    path.join(dir, "domains.yaml"),
    "domains:\n" + DOMAINS.map((d, i) => `  - name: ${d}\n    title: ${d}\n    owner: team-${i}\n`).join(""),
  );
  for (let i = 0; i < COUNT; i++) {
    const n = name(i);
    mkdirSync(path.join(dir, n));
    writeFileSync(
      path.join(dir, n, "service.yaml"),
      [
        `name: ${n}`,
        `title: Service ${i}`,
        `domain: ${DOMAINS[i % DOMAINS.length]}`,
        `owner: team-${i % 4}`,
        "version: 1.0.0",
        ...(i % 10 === 0 ? ["status: draft"] : []),
        `summary: Holds the parcels of depot ${i}.`,
        "artifacts:",
        "  - kind: openapi",
        "    path: openapi.yaml",
        "    version: 1.0.0",
        "",
      ].join("\n"),
    );
    writeFileSync(path.join(dir, n, "openapi.yaml"), openapi(n));
  }
}

let dir: string;
let source: FsSpecSource;

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "sysspec-many-"));
  writeSuite(dir);
  source = new FsSpecSource(dir);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => vi.restoreAllMocks());

describe("list_services on many services", () => {
  test("returns a page, with how many there are and where the next starts", async () => {
    const first: any = await listServices(source);
    expect(first.services).toHaveLength(100);
    expect(first).toMatchObject({ total: COUNT, returned: 100, truncated: true, next_offset: 100 });
    expect(first.note).toContain("offset=100");
    const second: any = await listServices(source, { offset: 100 });
    expect(second.services).toHaveLength(20);
    expect(second).toMatchObject({ total: COUNT, offset: 100, returned: 20, truncated: false });
    expect(second).not.toHaveProperty("next_offset");
    expect([...first.services, ...second.services].map((s: any) => s.name)).toEqual(
      Array.from({ length: COUNT }, (_, i) => name(i)),
    );
  });

  test("a list that is whole says so the same way", async () => {
    const all: any = await listServices(source, { limit: 500 });
    expect(all.services).toHaveLength(COUNT);
    expect(all).toMatchObject({ total: COUNT, returned: COUNT, truncated: false });
    expect(all).not.toHaveProperty("note");
  });

  test("narrows by domain, by owner and by status, together", async () => {
    const list = async (args: object): Promise<any[]> => ((await listServices(source, args)) as any).services;
    const shipping = await list({ domain: "shipping" });
    expect(shipping).toHaveLength(40);
    expect(new Set(shipping.map((s) => s.domain))).toEqual(new Set(["shipping"]));
    const mine = await list({ team: "team-3" });
    expect(mine).toHaveLength(30);
    expect(new Set(mine.map((s) => s.owner))).toEqual(new Set(["team-3"]));
    const drafts = await list({ status: "draft" });
    expect(drafts.map((s) => s.name)).toEqual(Array.from({ length: 12 }, (_, i) => name(i * 10)));
    const both = await list({ domain: "billing", team: "team-0", status: "published" });
    // Every twelfth service is in billing and team-0's; those that are a
    // multiple of ten as well (0 and 60) are drafts.
    expect(both.map((s) => s.name)).toEqual([12, 24, 36, 48, 72, 84, 96, 108].map(name));
  });

  test("a filter that names nothing in use is refused with what is", async () => {
    await expect(listServices(source, { domain: "shiping" })).rejects.toThrow(
      "No service with the domain 'shiping'. In use: ['billing', 'catalogue', 'shipping']",
    );
    await expect(listServices(source, { team: "team-9" })).rejects.toThrow(/No service with the owner 'team-9'\. In use: \['team-0'/);
    await expect(listServices(source, { status: "live" })).rejects.toThrow("Unknown status 'live'");
  });

  test("the limit is held between 1 and 500", async () => {
    const count = async (args: object) => ((await listServices(source, args)) as any).returned;
    expect(await count({ limit: 0 })).toBe(1);
    expect(await count({ limit: 100000 })).toBe(COUNT);
    expect(await count({ offset: -5, limit: 2 })).toBe(2);
    expect(await count({ offset: 5000 })).toBe(0);
  });
});

describe("a name that is not there", () => {
  test("of a few names, all are listed", () => {
    expect(noSuch("team", "x", ["b", "a"], "Teams", "list_teams")).toBe("No team 'x'. Teams: ['a', 'b']");
  });

  test("of many, the nearest are named, and the tool that lists them all", async () => {
    const miss = await getService(source, "svc-07").catch((e) => e.message);
    expect(miss).toBe(
      `No service 'svc-07'. Nearest of ${COUNT}: ['svc-070', 'svc-071', 'svc-072', 'svc-073', 'svc-074']. ` +
        "list_services names them all.",
    );
    expect(miss.length).toBeLessThan(200);
  });

  test("a name inside the one asked for, or around it, comes before one that is merely close", () => {
    expect(nearest("orders-api", ["borders", "orders", "order-api-v2", "payments"], 2)).toEqual(["orders", "order-api-v2"]);
    expect(nearest("ordrs", ["orders", "offers", "payments"], 1)).toEqual(["orders"]);
  });

  test("teams and domains that are few are still listed in full", async () => {
    await expect(getTeam(source, "nope")).rejects.toThrow("No team 'nope'. Teams: ['team-0', 'team-1', 'team-2', 'team-3']");
    await expect(getDomain(source, "nope")).rejects.toThrow("No domain 'nope'. Domains: ['billing', 'catalogue', 'shipping']");
  });
});

describe("search_specs on many services", () => {
  test("pages: offsets walk the same ranking a larger limit returns, with no hit twice or missing", async () => {
    const whole: any = await searchSpecs(source, { query: "newest", limit: 100 });
    expect(whole.total_matches).toBe(COUNT);
    expect(whole).toMatchObject({ returned: 100, truncated: true, next_offset: 100 });
    expect(whole).not.toHaveProperty("offset");
    const pages: any[] = [];
    for (let offset = 0; offset < COUNT; offset += 30) pages.push(await searchSpecs(source, { query: "newest", limit: 30, offset }));
    expect(pages.map((p) => p.returned)).toEqual([30, 30, 30, 30]);
    expect(pages.map((p) => p.truncated)).toEqual([true, true, true, false]);
    expect(pages.map((p) => p.next_offset)).toEqual([30, 60, 90, undefined]);
    expect(pages[1].offset).toBe(30);
    const walked = pages.flatMap((p) => p.hits);
    expect(walked.slice(0, 100)).toEqual(whole.hits);
    expect(new Set(walked.map((h: any) => h.service)).size).toBe(COUNT);
  });

  test("a returned hit's pointer is the one its file gives for that line", async () => {
    const out: any = await searchSpecs(source, { query: "newest first", limit: 100, offset: 15 });
    expect(out.returned).toBe(100);
    for (const hit of out.hits.slice(0, 10)) {
      const text = await fsp.readFile(path.join(dir, hit.service, hit.path), "utf-8");
      const lines = text.split("\n");
      const before = lines.slice(0, hit.line - 1).join("\n").length + 1;
      const indent = lines[hit.line - 1].length - lines[hit.line - 1].trimStart().length;
      expect(hit.pointer).toBe(pointerAt(text, before + indent));
      expect(hit.pointer).toBe(`/paths/~1${hit.service}~1parcels/get/responses/200/description`);
    }
  });

  test("a limit outside 1 to 100 is read as the nearest inside it, and the answer says so", async () => {
    const big: any = await searchSpecs(source, { query: "newest", limit: 1000 });
    expect(big.returned).toBe(100);
    expect(big.limit_note).toBe("limit is 1 to 100: 1000 was read as 100.");
    const none: any = await searchSpecs(source, { query: "newest", limit: 0 });
    expect(none.returned).toBe(1);
    expect(none.limit_note).toBe("limit is 1 to 100: 0 was read as 1.");
    expect(await searchSpecs(source, { query: "newest", limit: 5 })).not.toHaveProperty("limit_note");
  });

  test("an offset past the end returns nothing and is not truncated", async () => {
    const out: any = await searchSpecs(source, { query: "newest", offset: 500 });
    expect(out).toMatchObject({ returned: 0, truncated: false, total_matches: COUNT, offset: 500 });
  });
});

describe("the server on many services", () => {
  let client: Client;
  let served: FsSpecSource;
  const call = async (tool: string, args: Record<string, unknown> = {}) => {
    const res: any = await client.callTool({ name: tool, arguments: args });
    return { isError: Boolean(res.isError), texts: res.content.map((c: any) => c.text as string) };
  };

  beforeAll(async () => {
    const [a, b] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "test", version: "0.0.0" });
    served = new FsSpecSource(dir);
    await Promise.all([createServer(served).connect(a), client.connect(b)]);
  });
  afterAll(() => client.close());

  test("list_services answers in one block: the page, that it was cut, and how to go on", async () => {
    const { texts } = await call("list_services");
    expect(texts).toHaveLength(1);
    const page = JSON.parse(texts[0]);
    expect(page.services).toHaveLength(100);
    expect(page).toMatchObject({ total: COUNT, returned: 100, truncated: true, next_offset: 100 });
    expect(page.note).toContain("offset=100");
    expect(page.note).toContain("domain=");
    const next = await call("list_services", { offset: page.next_offset });
    expect(next.texts).toHaveLength(1);
    expect(JSON.parse(next.texts[0])).toMatchObject({ returned: 20, truncated: false });
  });

  test("every answer is one block holding one object", async () => {
    for (const [tool, args] of [
      ["list_services", { domain: "billing" }],
      ["list_channels", {}],
      ["list_operations", {}],
      ["list_domains", {}],
      ["get_system", {}],
    ] as [string, Record<string, unknown>][]) {
      const { texts } = await call(tool, args);
      expect(texts, tool).toHaveLength(1);
      const answer = JSON.parse(texts[0]);
      expect(Array.isArray(answer), tool).toBe(false);
      expect(typeof answer, tool).toBe("object");
    }
  });

  test("an answer is JSON on one line", async () => {
    const { texts } = await call("get_service", { name: name(3) });
    expect(texts[0]).not.toContain("\n");
    expect(JSON.parse(texts[0]).name).toBe(name(3));
  });

  test("no answer of the listing tools is over 50,000 bytes", async () => {
    for (const [tool, args] of [
      ["list_services", {}],
      ["list_teams", {}],
      ["list_domains", {}],
      ["get_system", {}],
      ["search_specs", { query: "parcel", limit: 100 }],
      ["get_service", { name: "nope" }],
      ["list_channels", {}],
      ["list_operations", {}],
      ["list_operations", { limit: 500 }],
    ] as const) {
      const { texts } = await call(tool, args);
      expect(Buffer.byteLength(texts.join("")), tool).toBeLessThan(50_000);
    }
  });

  test("list_operations walks every contract in pages, with no operation twice or missing", async () => {
    const seen: string[] = [];
    let offset = 0;
    for (;;) {
      const { texts } = await call("list_operations", { offset });
      const page = JSON.parse(texts[0]);
      seen.push(...page.operations.map((o: any) => `${o.service} ${o.operation_id}`));
      expect(page.total).toBeGreaterThanOrEqual(COUNT);
      if (!page.truncated) break;
      expect(page.operations).toHaveLength(100);
      offset = page.next_offset;
    }
    expect(new Set(seen).size).toBe(seen.length);
    expect(new Set(seen.map((s) => s.split(" ")[0])).size).toBe(COUNT);
    const one = JSON.parse((await call("list_operations", { service: name(7) })).texts[0]);
    expect(one.operations.every((o: any) => o.service === name(7))).toBe(true);
    expect(one.truncated).toBe(false);
  });

  test("one call scans the tree once, however many times the tool asks for the services", async () => {
    const readdir = vi.spyOn(fsp, "readdir");
    await call("list_teams");
    // Once for the services; the teams file is read, not listed.
    expect(readdir.mock.calls.filter(([p]) => p === dir)).toHaveLength(1);
    readdir.mockClear();
    await call("get_team", { name: "team-1" });
    // The services, and the client directories.
    expect(readdir.mock.calls.filter(([p]) => p === dir).length).toBeLessThanOrEqual(2);
  });

  test("the next call reads the tree again: an edit shows without a restart", async () => {
    const manifest = path.join(dir, name(5), "service.yaml");
    const was = await fsp.readFile(manifest, "utf-8");
    try {
      expect(JSON.parse((await call("get_service", { name: name(5) })).texts[0]).title).toBe("Service 5");
      writeFileSync(manifest, was.replace("title: Service 5", "title: Renamed, and longer"));
      expect(JSON.parse((await call("get_service", { name: name(5) })).texts[0]).title).toBe("Renamed, and longer");
    } finally {
      writeFileSync(manifest, was);
    }
  });

  test("an artifact's text is read again once the file changes, and not before", async () => {
    const file = path.join(dir, name(7), "openapi.yaml");
    const was = await fsp.readFile(file, "utf-8");
    const args = { service: name(7), path: "openapi.yaml", section: "/info/title" };
    const title = async () => JSON.parse((await call("get_artifact", args)).texts[0]).content;
    try {
      expect(await title()).toBe(`${name(7)} API`);
      const readFile = vi.spyOn(fsp, "readFile");
      expect(await title()).toBe(`${name(7)} API`);
      expect(readFile.mock.calls.filter(([p]) => p === file)).toHaveLength(0);
      writeFileSync(file, was.replace(`title: ${name(7)} API`, "title: The parcels API"));
      expect(await title()).toBe("The parcels API");
      // The same size and a new time is still a change.
      writeFileSync(file, was.replace(`title: ${name(7)} API`, "title: THE PARCELS api"));
      utimesSync(file, new Date(), new Date(Date.now() + 5000));
      expect(await title()).toBe("THE PARCELS api");
    } finally {
      writeFileSync(file, was);
    }
  });

  test("outside a call, the source reads afresh every time", async () => {
    const readdir = vi.spyOn(fsp, "readdir");
    await served.loadServices();
    await served.loadServices();
    expect(readdir.mock.calls.filter(([p]) => p === dir)).toHaveLength(2);
  });
});

describe("the tools in a browser", () => {
  test("a list cut short says what it left out, in the answer", async () => {
    const bundle = {
      services: await Promise.all(
        Array.from({ length: COUNT }, async (_, i) => ({
          dir: name(i),
          manifestYaml: await fsp.readFile(path.join(dir, name(i), "service.yaml"), "utf-8"),
          files: {},
        })),
      ),
    };
    const tools = createTools(bundle);
    const cut: any = await tools.call("list_services");
    expect(cut.ok).toBe(true);
    expect(cut.result.services).toHaveLength(100);
    expect(cut.result).toMatchObject({ total: COUNT, next_offset: 100 });
    expect(cut).not.toHaveProperty("rest");
    const whole: any = await tools.call("list_services", { status: "draft" });
    expect(whole.result.services).toHaveLength(12);
    expect(whole).not.toHaveProperty("rest");
  });
});

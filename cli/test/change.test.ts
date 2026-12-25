/** `sysspec change`: what a change does, whether the gates allow it and
 * who it reaches, in a scratch git repo. */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { buildChange, MARKER, renderMarkdown } from "../src/change.js";
import { main } from "../src/cli.js";
import { runData } from "../src/docs-data.js";

const openapi = (version: string, extra = "", total = true) =>
  `openapi: 3.0.3
info: { title: Shop, version: ${version} }
paths:
  /v1/orders/{order_id}:
    get:
      operationId: get_order_v1
      parameters:
        - { name: order_id, in: path, required: true, schema: { type: string } }
      responses:
        '200':
          description: The order.
          content:
            application/json:
              schema:
                type: object
                required: [order_id${total ? ", total_pence" : ""}]
                properties:
                  order_id: { type: string }
${total ? "                  total_pence: { type: integer }\n" : ""}${extra}`;

const asyncapi = `asyncapi: 3.0.0
info: { title: Shop events, version: 1.0.0 }
channels:
  placed:
    address: shop.placed.v1
    messages:
      OrderPlaced: { $ref: '#/components/messages/OrderPlaced' }
operations:
  publish_order_placed_v1:
    action: send
    channel: { $ref: '#/channels/placed' }
components:
  messages:
    OrderPlaced:
      payload:
        type: object
        properties:
          order_id: { type: string }
`;

const feature = (then = "Then the order_id and total_pence are returned") =>
  `Feature: Orders

  @operation:get_order_v1 @rule:sales.order.has-a-total
  Scenario: An order can be fetched
    When the order is fetched
    ${then}

  @operation:publish_order_placed_v1
  Scenario: A placed order is announced
    When an order is placed
    Then a "shop.placed.v1" event carries the order_id
`;

const manifest = (service: string, openapiVersion: string, featureVersion: string, more = "") =>
  `name: shop
title: Shop
summary: Takes orders.
owner: team-shop
version: ${service}
artifacts:
  - { kind: openapi, path: contracts/openapi.v1.yaml, version: ${openapiVersion} }
  - { kind: asyncapi, path: contracts/asyncapi.v1.yaml, version: 1.0.0 }
  - { kind: feature, path: features/orders.feature, version: ${featureVersion} }
${more}produces:
  - shop.placed.v1
`;

describe("sysspec change", () => {
  let repo: string;
  const g = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf-8" });
  const put = (rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    writeFileSync(path.join(repo, rel), text);
  };

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), "sysspec-change-"));
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    process.chdir(repo);
    g("init", "-q", "-b", "main", ".");
    put("specs/shop/service.yaml", manifest("1.0.0", "1.0.0", "1.0.0"));
    put("specs/shop/contracts/openapi.v1.yaml", openapi("1.0.0"));
    put("specs/shop/contracts/asyncapi.v1.yaml", asyncapi);
    put("specs/shop/features/orders.feature", feature());
    // A service that listens, and one that uses nothing that will change.
    put(
      "specs/mail/service.yaml",
      "name: mail\ntitle: Mail\nsummary: Sends mail.\nowner: team-mail\nversion: 1.0.0\nartifacts: []\nconsumes:\n  - shop.placed.v1\n",
    );
    put(
      "specs/web/client.yaml",
      [
        "apiVersion: sysspec/v1",
        "kind: Client",
        "name: web",
        "title: Web shop",
        "type: ui",
        "owner: team-web",
        "calls:",
        "  - { service: shop, operation: get_order_v1 }",
        "journeys:",
        "  - { path: features/follow.feature, version: 1.0.0, summary: A customer follows an order. }",
        "",
      ].join("\n"),
    );
    put(
      "specs/web/features/follow.feature",
      "Feature: Follow\n\n  @operation:get_order_v1\n  Scenario: A customer sees their order\n    When they open it\n    Then it is shown\n\n  Scenario: A customer signs in\n    When they sign in\n    Then they are in\n",
    );
    put(
      "specs/teams.yaml",
      [
        "teams:",
        "  - name: team-shop",
        "    title: Shop team",
        "    contacts: [{ kind: slack, address: '#shop' }]",
        "  - name: team-web",
        "    title: Web team",
        "    contacts: [{ kind: email, address: web@example.com }]",
        "  - name: team-mail",
        "    title: Mail team",
        "    contacts: [{ kind: slack, address: '#mail' }]",
        "",
      ].join("\n"),
    );
    put(
      "specs/concepts/sales.yaml",
      "concepts:\n  - name: order\n    definition: What a customer asked for.\n    rules:\n      - id: has-a-total\n        statement: An order has a total.\n",
    );
    g("add", "-A");
    g("-c", "user.email=t@e.c", "-c", "user.name=t", "commit", "-qm", "base");
  });

  afterEach(() => {
    process.chdir(path.dirname(repo));
    rmSync(repo, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  const shop = (report: ReturnType<typeof buildChange>) => report.services!.find((s) => s.name === "shop")!;
  const user = (report: ReturnType<typeof buildChange>, name: string) => shop(report).reaches.find((u) => u.name === name)!;

  describe("the gates' verdicts, kept", () => {
    const kept = (gate: string) => path.join(repo, ".git", "sysspec", `${gate}.json`);
    const breaking = () => put("specs/shop/contracts/openapi.v1.yaml", openapi("1.0.0", "", false));
    const runGates = async () => {
      for (const gate of ["version", "compat", "intent"]) await main(["check", gate, "--base", "main"]);
    };
    /** Mark each kept verdict, so a report that used it says so. */
    const mark = () => {
      for (const gate of ["check-version", "check-compat", "check-intent"]) {
        const verdict = JSON.parse(readFileSync(kept(gate), "utf-8"));
        writeFileSync(kept(gate), JSON.stringify({ ...verdict, ok: false, lines: [`kept by ${gate}`] }));
      }
    };
    const said = (report: ReturnType<typeof buildChange>) => report.gates!.map((x) => x.lines.join(" "));

    test("the report shows the verdict a gate just left, and is the report it would have made", async () => {
      breaking();
      const fresh = buildChange("main", "specs");
      expect(fresh.allowed).toBe(false);
      await runGates();
      expect(buildChange("main", "specs")).toEqual(fresh);

      mark();
      expect(said(buildChange("main", "specs"))).toEqual(["kept by check-version", "kept by check-compat", "kept by check-intent"]);
      // The contract's own verdict comes with it.
      expect(shop(buildChange("main", "specs")).artifacts.find((x) => x.kind === "openapi")!.compat).toBe(
        shop(fresh).artifacts.find((x) => x.kind === "openapi")!.compat,
      );
    });

    test("a change to the specs since - tracked, or a file git does not know - runs the gates again", async () => {
      breaking();
      await runGates();
      mark();
      put("specs/shop/features/orders.feature", feature("Then the order_id is returned"));
      expect(said(buildChange("main", "specs")).join(" ")).not.toContain("kept by");

      await runGates();
      mark();
      expect(said(buildChange("main", "specs")).join(" ")).toContain("kept by");
      put("specs/shop/notes.md", "A note.\n");
      expect(said(buildChange("main", "specs")).join(" ")).not.toContain("kept by");
      await runGates();
      mark();
      put("specs/shop/notes.md", "Another note.\n");
      expect(said(buildChange("main", "specs")).join(" ")).not.toContain("kept by");

      // A file outside the specs is not the gates' business.
      await runGates();
      mark();
      put("README.md", "Hello.\n");
      expect(said(buildChange("main", "specs")).join(" ")).toContain("kept by");
    });

    test("a base that has moved runs the gates again; one service's verdict is not the suite's", async () => {
      g("checkout", "-q", "-b", "work");
      breaking();
      await main(["check", "compat", "--base", "main", "--service", "shop"]);
      await main(["check", "intent", "--base", "main", "--service", "shop"]);
      expect(existsSync(kept("check-compat"))).toBe(false);
      expect(existsSync(kept("check-intent"))).toBe(false);

      await runGates();
      mark();
      // A commit of the branch's own, outside the specs: the same change against the same base.
      put("README.md", "On the branch.\n");
      g("add", "README.md");
      g("-c", "user.email=t@e.c", "-c", "user.name=t", "commit", "-qm", "a readme");
      expect(said(buildChange("main", "specs")).join(" ")).toContain("kept by");
      // The base catches up: the change is now against another commit.
      g("branch", "-f", "main", "HEAD");
      expect(said(buildChange("main", "specs")).join(" ")).not.toContain("kept by");
    });
  });

  test("nothing changed: there is no report, and that is not an error", () => {
    const report = buildChange("main", "specs");
    expect(report.present).toBe(false);
    expect(renderMarkdown(report)).toContain(MARKER.none);
    expect(renderMarkdown(report)).toContain("No change to the specs against `main`");
  });

  test("a compatible change, bumped: allowed, and its users have nothing to do", () => {
    put("specs/shop/contracts/openapi.v1.yaml", openapi("1.1.0", "                  note: { type: string }\n"));
    put("specs/shop/features/orders.feature", feature("Then the order_id, total_pence and note are returned"));
    put("specs/shop/service.yaml", manifest("1.1.0", "1.1.0", "1.1.0"));

    const report = buildChange("main", "specs");
    expect(report.gates!.map((x) => [x.gate, x.ok])).toEqual([
      ["check:version", true],
      ["check:compat", true],
      ["check:intent", true],
    ]);
    expect(report.allowed).toBe(true);
    const s = shop(report);
    expect([s.version_before, s.version_now, s.declared]).toEqual(["1.0.0", "1.1.0", "additive"]);
    const contract = s.artifacts.find((a) => a.kind === "openapi")!;
    expect(contract.compat).toBe("additive");
    expect(contract.diff.added).toEqual(["get_order_v1 200 note"]);
    expect(s.talk_to).toEqual({ team: "team-shop", title: "Shop team", contacts: [{ kind: "slack", address: "#shop" }] });

    // The client calls the operation; the listener's channel is untouched.
    const web = user(report, "web");
    expect(web.affected).toBe(true);
    expect(web.talk_to?.team).toBe("team-web");
    expect(web.touched.map((t) => t.name)).toEqual(["get_order_v1"]);
    expect(user(report, "mail").affected).toBe(false);

    const md = renderMarkdown(report);
    expect(md.startsWith(MARKER.present)).toBe(true);
    expect(md).toContain("✔ Allowed");
    expect(md).toContain("#### Shop `1.0.0 → 1.1.0` (minor)");
    expect(md).toContain("+ `get_order_v1 200 note`");
    expect(md).toContain("not touched: mail (team-mail · #mail)");
  });

  test("only additions to a contract: nothing to do for who uses it", () => {
    put("specs/shop/contracts/openapi.v1.yaml", openapi("1.1.0", "                  note: { type: string }\n"));
    put("specs/shop/service.yaml", manifest("1.1.0", "1.1.0", "1.0.0"));
    const report = buildChange("main", "specs", { gates: false });
    expect(report.allowed).toBeNull();
    expect(user(report, "web").additions_only).toBe(true);
    expect(renderMarkdown(report)).toContain("**web** (client) (team-web · web@example.com) — nothing to do");
  });

  test("a breaking change, unbumped: refused, with what the gates said and who must change", () => {
    put("specs/shop/contracts/openapi.v1.yaml", openapi("1.0.0", "", false));

    const report = buildChange("main", "specs");
    expect(report.allowed).toBe(false);
    const failed = report.gates!.filter((x) => x.ok === false).map((x) => x.gate);
    expect(failed).toEqual(["check:version", "check:compat"]);
    expect(report.gates!.find((x) => x.gate === "check:compat")!.lines.join("\n")).toMatch(/breaking change requires a major bump/);
    const contract = shop(report).artifacts[0];
    expect(contract.compat).toBe("breaking");
    expect(contract.diff.removed).toEqual(["get_order_v1 200 total_pence"]);

    const web = user(report, "web");
    expect(web.additions_only).toBe(false);
    // The journey that takes the operation, and not the one that does not.
    expect(web.journeys).toEqual([{ path: "features/follow.feature", scenarios: ["A customer sees their order"] }]);

    const md = renderMarkdown(report);
    expect(md).toContain("✖ Refused by `check:version`, `check:compat`");
    expect(md).toContain("— breaking");
    expect(md).toContain("to change: something it uses was removed: `get_order_v1`");
    expect(md).toContain("journey `features/follow.feature`: “A customer sees their order”");
  });

  test("a new artifact is new, not a change to anything anyone uses", () => {
    put("specs/shop/contracts/openapi.v2.yaml", openapi("2.0.0").replaceAll("v1", "v2"));
    put(
      "specs/shop/service.yaml",
      manifest("2.0.0", "1.0.0", "1.0.0", "  - { kind: openapi, path: contracts/openapi.v2.yaml, version: 2.0.0 }\n"),
    );
    const report = buildChange("main", "specs", { gates: false });
    const added = shop(report).artifacts.find((a) => a.path === "contracts/openapi.v2.yaml")!;
    expect([added.state, added.version_before, added.version_now, added.declared]).toEqual(["new", null, "2.0.0", "first"]);
    expect(added.diff.added).toContain("get_order_v2");
    expect(user(report, "web").affected).toBe(false);
  });

  test("a changed scenario reaches the channel it is tagged with, and names its rule", () => {
    put(
      "specs/shop/features/orders.feature",
      feature("Then the order_id and total_pence are returned, in pence").replace(
        'Then a "shop.placed.v1" event carries the order_id',
        'Then a "shop.placed.v1" event carries the order_id, once',
      ),
    );
    put("specs/shop/service.yaml", manifest("1.1.0", "1.0.0", "1.1.0"));
    const report = buildChange("main", "specs", { gates: false });
    expect(user(report, "mail").touched.map((t) => [t.kind, t.name])).toEqual([["channel", "shop.placed.v1"]]);
    expect(report.rules).toEqual([
      {
        id: "sales.order.has-a-total",
        statement: "An order has a total.",
        scenarios: [{ path: "specs/shop/features/orders.feature", scenario: "An order can be fetched", what: "changed" }],
      },
    ]);
    expect(renderMarkdown(report)).toContain("`sales.order.has-a-total`: An order has a total.");
  });

  test("a client's journey is reported with its client", () => {
    put(
      "specs/web/features/follow.feature",
      readFileSync(path.join(repo, "specs/web/features/follow.feature"), "utf-8").replace("Then they are in", "Then they see their orders"),
    );
    put("specs/web/client.yaml", readFileSync(path.join(repo, "specs/web/client.yaml"), "utf-8").replace("version: 1.0.0", "version: 1.1.0"));
    const report = buildChange("main", "specs");
    expect(report.allowed).toBe(true);
    expect(report.services).toEqual([]);
    expect(report.journeys).toMatchObject([
      { client: "web", path: "features/follow.feature", version_before: "1.0.0", version_now: "1.1.0", diff: { changed: ["A customer signs in"] } },
    ]);
    expect(report.also_changed).toEqual([]);
  });

  test("a client's own release is reported: a first version, and what it stopped using", () => {
    const manifest = () => readFileSync(path.join(repo, "specs/web/client.yaml"), "utf-8");
    // Without a version it is released by nobody, and a change to it is the linter's.
    put("specs/web/client.yaml", manifest().replace("type: ui", "type: ui\nsummary: The shop."));
    expect(buildChange("main", "specs")).toMatchObject({ clients: [], also_changed: ["specs/web/client.yaml"] });
    // Its first version: its first release.
    put("specs/web/client.yaml", manifest().replace("title: Web shop", "title: Web shop\nversion: 1.0.0"));
    let report = buildChange("main", "specs");
    expect(report.allowed).toBe(true);
    expect(report.clients).toMatchObject([{ client: "web", version_before: null, version_now: "1.0.0", uses: { added: [], removed: [] } }]);
    expect(report.also_changed).toEqual([]);
    expect(renderMarkdown(report)).toContain("#### Web shop `new → 1.0.0` (client)");
    expect(renderMarkdown(report)).toContain("Released as `web/v1.0.0` when this merges: what its own repository pins.");
    expect(renderMarkdown(report)).not.toContain("No gated artifact changed");

    g("add", "-A");
    g("-c", "user.email=t@e.c", "-c", "user.name=t", "commit", "-qm", "feat: web 1.0.0");
    // It starts to listen, with no bump: the gate refuses, and the report says what moved.
    put("specs/web/client.yaml", manifest().replace("calls:", "consumes:\n  - shop.placed.v1\ncalls:"));
    report = buildChange("main", "specs");
    expect(report.allowed).toBe(false);
    expect(report.clients).toMatchObject([
      { client: "web", version_before: "1.0.0", version_now: "1.0.0", uses: { added: ["consumes shop.placed.v1"], removed: [] } },
    ]);
    expect(renderMarkdown(report)).toContain("- + consumes shop.placed.v1");
    put("specs/web/client.yaml", manifest().replace("version: 1.0.0\n", "version: 1.1.0\n"));
    report = buildChange("main", "specs");
    expect(report.allowed).toBe(true);
    expect(renderMarkdown(report)).toContain("#### Web shop `1.0.0 → 1.1.0` (client)");
  });

  test("no gated artifact in the change: it says so, allowed", () => {
    put("specs/teams.yaml", readFileSync(path.join(repo, "specs/teams.yaml"), "utf-8").replace("#mail", "#post"));
    const report = buildChange("main", "specs");
    expect(report.present).toBe(true);
    expect(report.allowed).toBe(true);
    expect(report.services).toEqual([]);
    expect(report.also_changed).toEqual(["specs/teams.yaml"]);
    const md = renderMarkdown(report);
    expect(md).toContain("No gated artifact changed");
    expect(md).toContain("- `specs/teams.yaml`");
  });

  test("docs data carries the change when given a base, and not otherwise", () => {
    put("specs/shop/contracts/openapi.v1.yaml", openapi("1.0.0", "", false));
    const data = () => JSON.parse(readFileSync(path.join(repo, "site-src/src/data/specs.json"), "utf-8"));
    runData("specs", "site-src", "mocks");
    expect(data().change).toBeUndefined();
    runData("specs", "site-src", "mocks", "main");
    expect(data().change.allowed).toBe(false);
    expect(data().change.services[0].reaches.find((u: { name: string }) => u.name === "web").affected).toBe(true);
    // Back at the base there is nothing to carry.
    put("specs/shop/contracts/openapi.v1.yaml", openapi("1.0.0"));
    runData("specs", "site-src", "mocks", "main");
    expect(data().change).toBeUndefined();
  });
});

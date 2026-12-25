/** sysspec bump: the arithmetic, the in-place edit, and a scratch spec
 * repo where a compatible and a breaking change get the bumps the
 * version gate then accepts.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { increment, levelOf, runBump, setScalar } from "../src/bump.js";
import { runGate as compatGate } from "../src/compat.js";
import { behaviourChanges } from "../src/features.js";
import { runGate as versionGate } from "../src/versioning.js";

test("increment and levelOf", () => {
  expect(increment("1.2.3", "patch")).toBe("1.2.4");
  expect(increment("1.2.3", "minor")).toBe("1.3.0");
  expect(increment("1.2.3", "major")).toBe("2.0.0");
  expect(() => increment("dev", "minor")).toThrow(/by hand/);
  expect(() => increment("1.0.0-rc.1", "minor")).toThrow(/by hand/);
  expect(levelOf("1.2.3", "2.0.0")).toBe("major");
  expect(levelOf("1.2.3", "1.3.0")).toBe("minor");
  expect(levelOf("1.2.3", "1.2.4")).toBe("patch");
});

test("setScalar changes one value and nothing else, keeping its quotes", () => {
  const text = "# top\nversion: '1.0.0'   # pinned\nsummary: >\n  folded\n  text\nartifacts:\n  - path: a.yaml\n    version: 2.0.0\n";
  expect(setScalar(text, ["version"], "1.1.0")).toBe(text.replace("'1.0.0'", "'1.1.0'"));
  expect(setScalar(text, ["artifacts", 0, "version"], "3.0.0")).toBe(text.replace("2.0.0", "3.0.0"));
  expect(setScalar(text, ["missing"], "x")).toBeNull();
});

let tmp: string;
let cwd: string;
let logs: string[];

const openapi = (extra = "", required = "[id, total]") => `openapi: 3.0.3
info:
  title: Orders API
  version: 1.0.0
paths:
  /v1/orders/{id}:
    get:
      operationId: get_order_v1
      parameters:
        - { name: id, in: path, required: true, schema: { type: string } }
      responses:
        "200":
          description: ok
          content:
            application/json:
              schema:
                type: object
                required: ${required}
                properties:
                  id: { type: string }
                  total: { type: integer }
${extra}`;

const rules = (limit = "10", extra = "") => `Feature: Rules

  @operation:get_order_v1
  Scenario: An order holds at most a number of lines
    When an order of more than ${limit} lines is placed
    Then it is rejected

  Scenario: An order is fetched
    When the order is fetched
    Then it is returned
${extra}`;

const git = (...args: string[]) =>
  execFileSync("git", args, {
    cwd: tmp,
    encoding: "utf-8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com",
      GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com",
    },
  });
const file = (rel: string) => path.join(tmp, rel);
const read = (rel: string) => readFileSync(file(rel), "utf-8");

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-bump-"));
  cwd = process.cwd();
  mkdirSync(file("specs/orders/contracts"), { recursive: true });
  mkdirSync(file("specs/orders/features"));
  mkdirSync(file("mocks"));
  writeFileSync(
    file("specs/orders/service.yaml"),
    `name: orders
version: 2.1.0   # the surface consumers pin
summary: >
  Orders,
  folded.
artifacts:
  - kind: openapi
    path: contracts/openapi.v1.yaml
    version: 1.0.0
  - kind: feature
    path: features/place.feature
    version: "1.4.2"
  - kind: feature
    path: features/rules.feature
    version: 3.0.0
`,
  );
  writeFileSync(file("specs/orders/features/rules.feature"), rules());
  writeFileSync(file("specs/orders/contracts/openapi.v1.yaml"), openapi());
  writeFileSync(file("specs/orders/features/place.feature"), "Feature: place\n");
  writeFileSync(file("mocks/orders.rest.examples.yaml"), "metadata:\n  name: Orders API\n  version: 1.0.0\n");
  writeFileSync(file("mocks/orders.events.examples.yaml"), "metadata:\n  name: Orders\n  version: 1.0.0\n");
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  git("branch", "base");
  process.chdir(tmp);
  logs = [];
  vi.spyOn(console, "log").mockImplementation((m) => logs.push(String(m)));
});

afterEach(() => {
  process.chdir(cwd);
  rmSync(tmp, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const bump = (level = "minor") => runBump("base", null, "specs", "mocks", level);

test("nothing changed, nothing bumped", () => {
  expect(bump()).toBe(0);
  expect(git("status", "--porcelain")).toBe("");
});

test("a feature change takes --level, the service follows, and only the numbers move", () => {
  writeFileSync(file("specs/orders/features/place.feature"), "Feature: place an order\n");
  const before = read("specs/orders/service.yaml");
  expect(bump("patch")).toBe(0);
  expect(read("specs/orders/service.yaml")).toBe(
    before.replace('"1.4.2"', '"1.4.3"').replace("version: 2.1.0 ", "version: 2.1.1 "),
  );
  expect(versionGate("base", "specs")).toBe(0);
  bump("patch");
  expect(logs.at(-1)).toMatch(/nothing to bump/);
});

test("a compatible contract change is a minor in the manifest, the contract and its examples", () => {
  writeFileSync(file("specs/orders/contracts/openapi.v1.yaml"), openapi("                  note: { type: string }\n"));
  expect(bump()).toBe(0);
  expect(read("specs/orders/service.yaml")).toMatch(/version: 2\.2\.0[\s\S]*version: 1\.1\.0[\s\S]*"1\.4\.2"/);
  expect(read("specs/orders/contracts/openapi.v1.yaml")).toContain("  version: 1.1.0\n");
  expect(read("mocks/orders.rest.examples.yaml")).toContain("version: 1.1.0");
  expect(read("mocks/orders.events.examples.yaml")).toContain("version: 1.0.0");
  expect(versionGate("base", "specs")).toBe(0);
});

test("a breaking change to a contract file is refused: it is the next major's file to make", () => {
  const f = "specs/orders/contracts/openapi.v1.yaml";
  writeFileSync(file(f), read(f).replace("[id, total]", "[id]"));
  const before = read("specs/orders/service.yaml");
  expect(() => bump()).toThrow(/breaking, and a file holds one major - make it in specs\/orders\/contracts\/openapi\.v2\.yaml/);
  expect(read("specs/orders/service.yaml")).toBe(before);
});

test("a changed scenario is existing behaviour changed: at least a minor, and compat says which operation", () => {
  const f = "specs/orders/features/rules.feature";
  writeFileSync(file(f), rules("20"));
  const errs: string[] = [];
  vi.spyOn(console, "error").mockImplementation((m) => errs.push(String(m)));
  // A patch by hand is refused by the compat gate...
  const manifest = read("specs/orders/service.yaml");
  writeFileSync(file("specs/orders/service.yaml"), manifest.replace("version: 3.0.0", "version: 3.0.1").replace("version: 2.1.0 ", "version: 2.1.1 "));
  expect(compatGate("base", null, "specs")).toBe(1);
  expect(errs.join("\n")).toMatch(
    /existing behaviour changed, which needs at least a minor bump \(version 3\.0\.0 -> 3\.0\.1\)[\s\S]*changed: An order holds at most a number of lines \(get_order_v1\)/,
  );
  // ...and bump writes the minor, even when asked for a patch.
  writeFileSync(file("specs/orders/service.yaml"), manifest);
  expect(bump("patch")).toBe(0);
  expect(read("specs/orders/service.yaml")).toMatch(/version: 2\.2\.0[\s\S]*version: 3\.1\.0/);
  expect(compatGate("base", null, "specs")).toBe(0);
  expect(logs.join("\n")).toMatch(/existing behaviour changed \(3\.0\.0 -> 3\.1\.0\)/);
});

test("an added scenario, a new tag and reflowed text are not changed behaviour", () => {
  const f = "specs/orders/features/rules.feature";
  writeFileSync(
    file(f),
    rules("10", "\n  Scenario: A new rule\n    Then something new holds\n")
      .replace("  Scenario: An order is fetched", "  # a note\n  @operation:get_order_v1 @rule:commerce.order.is-fetched\n  Scenario: An order is fetched")
      .replace("    Then it is returned", "      Then  it is returned"),
  );
  expect(bump("patch")).toBe(0);
  expect(read("specs/orders/service.yaml")).toMatch(/version: 3\.0\.1/);
  expect(compatGate("base", null, "specs")).toBe(0);
  expect(logs.join("\n")).toMatch(/no existing scenario changed/);
});

test("behaviourChanges: a removed and a renamed scenario read as removed; a Background is behaviour too", () => {
  const before = "Feature: f\n  Background:\n    Given a\n  Scenario: one\n    Then x\n  Scenario: two\n    Then y\n";
  const now = "Feature: f\n  Background:\n    Given b\n  Scenario: uno\n    Then x\n";
  expect(behaviourChanges(before, now)).toEqual([
    { name: "Background", what: "changed", operations: [] },
    { name: "one", what: "removed", operations: [] },
    { name: "two", what: "removed", operations: [] },
  ]);
  expect(behaviourChanges(before, before)).toEqual([]);
});

test("--level must be a level", () => {
  expect(() => bump("huge")).toThrow(/patch, minor or major/);
});

const setStatus = (status: string | null) => {
  const f = "specs/orders/service.yaml";
  const text = read(f).replace(/^status: .*\n/m, "");
  writeFileSync(file(f), status ? text.replace("summary: >", `status: ${status}\nsummary: >`) : text);
};

test("a draft changes without the version gates or a bump, until it is published", () => {
  setStatus("draft");
  git("add", "-A");
  git("commit", "-q", "-m", "draft");
  git("branch", "-f", "base");
  // Breaking and unbumped: nothing is published, so nothing is broken.
  const f = "specs/orders/contracts/openapi.v1.yaml";
  writeFileSync(file(f), read(f).replace("[id, total]", "[id]"));
  expect(versionGate("base", "specs")).toBe(0);
  expect(compatGate("base", null, "specs")).toBe(0);
  const before = read("specs/orders/service.yaml");
  expect(bump()).toBe(0);
  expect(read("specs/orders/service.yaml")).toBe(before);
  expect(logs.join("\n")).toMatch(/draft, not versioned yet: orders[\s\S]*draft, nothing to bump: orders/);

  // Leaving draft is the first publication; the next change pays in full.
  setStatus(null);
  expect(versionGate("base", "specs")).toBe(0);
  expect(logs.join("\n")).toMatch(/published for the first time: orders @ 2\.1\.0/);
  git("add", "-A");
  git("commit", "-q", "-m", "publish");
  git("branch", "-f", "base");
  writeFileSync(file(f), read(f).replace("description: ok", "description: fine"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(versionGate("base", "specs")).toBe(1);
});

test("a published service cannot return to draft", () => {
  setStatus("draft");
  const errs: string[] = [];
  vi.spyOn(console, "error").mockImplementation((m) => errs.push(String(m)));
  expect(versionGate("base", "specs")).toBe(1);
  expect(errs.join("\n")).toMatch(/orders: a published service cannot return to draft - its releases are pinned/);
});

// --- client journeys ---------------------------------------------------------

const withJourney = () => {
  mkdirSync(file("specs/storefront/features"), { recursive: true });
  writeFileSync(
    file("specs/storefront/client.yaml"),
    "kind: Client\nname: storefront\njourneys:\n  - path: features/buy.feature\n    version: 1.0.0   # gated\n    summary: Buying.\n",
  );
  writeFileSync(file("specs/storefront/features/buy.feature"), rules());
  git("add", "-A");
  git("commit", "-q", "-m", "journey");
  git("branch", "-f", "base");
};

test("a changed journey must move its version in client.yaml, and bump writes it", () => {
  withJourney();
  expect(versionGate("base", "specs")).toBe(0);
  writeFileSync(file("specs/storefront/features/buy.feature"), rules("10", "\n  Scenario: More\n    Then more\n"));
  const errs: string[] = [];
  vi.spyOn(console, "error").mockImplementation((m) => errs.push(String(m)));
  expect(versionGate("base", "specs")).toBe(1);
  expect(errs.join("\n")).toContain("(journey) changed but version stayed at 1.0.0  [changed-without-bump]");
  const before = read("specs/storefront/client.yaml");
  expect(bump("patch")).toBe(0);
  expect(read("specs/storefront/client.yaml")).toBe(before.replace("version: 1.0.0 ", "version: 1.0.1 "));
  expect(read("specs/orders/service.yaml")).toContain("version: 2.1.0 ");
  expect(versionGate("base", "specs")).toBe(0);
});

test("a journey whose existing scenario changed takes at least a minor, and never goes backwards", () => {
  withJourney();
  writeFileSync(file("specs/storefront/features/buy.feature"), rules("20"));
  expect(bump("patch")).toBe(0);
  expect(read("specs/storefront/client.yaml")).toContain("version: 1.1.0 ");
  writeFileSync(file("specs/storefront/client.yaml"), read("specs/storefront/client.yaml").replace("1.1.0", "0.9.0"));
  const errs: string[] = [];
  vi.spyOn(console, "error").mockImplementation((m) => errs.push(String(m)));
  expect(versionGate("base", "specs")).toBe(1);
  expect(errs.join("\n")).toContain("(journey) version moved backwards 1.0.0 -> 0.9.0");
});

// --- a client's own version --------------------------------------------------

const CALLS = "calls:\n  - service: orders\n    operation: get_order_v1\n  - service: orders\n    operation: place_order_v1\n";
const withVersionedClient = () => {
  mkdirSync(file("specs/storefront/features"), { recursive: true });
  writeFileSync(
    file("specs/storefront/client.yaml"),
    "kind: Client\nname: storefront\nversion: 3.0.0   # released\n" +
      CALLS +
      "journeys:\n  - path: features/buy.feature\n    version: 1.0.0   # gated\n    summary: Buying.\n",
  );
  writeFileSync(file("specs/storefront/features/buy.feature"), rules());
  git("add", "-A");
  git("commit", "-q", "-m", "a released client");
  git("branch", "-f", "base");
};
const refused = () => {
  const errs: string[] = [];
  vi.spyOn(console, "error").mockImplementation((m) => errs.push(String(m)));
  expect(versionGate("base", "specs")).toBe(1);
  vi.mocked(console.error).mockRestore();
  return errs.join("\n");
};
const client = () => read("specs/storefront/client.yaml");

test("a client that has a version moves it with a journey: the gate asks, and bump writes both", () => {
  withVersionedClient();
  expect(versionGate("base", "specs")).toBe(0);
  writeFileSync(file("specs/storefront/features/buy.feature"), rules("10", "\n  Scenario: More\n    Then more\n"));
  // The journey moved by hand and the client did not: the gate says which.
  const before = client();
  writeFileSync(file("specs/storefront/client.yaml"), before.replace("version: 1.0.0 ", "version: 1.0.1 "));
  expect(refused()).toContain(
    "storefront: journey features/buy.feature moved to 1.0.1, but the client's version stayed at 3.0.0 - " +
      "bump the top-level version, so its repository has a release to pin  [client-version]",
  );
  // From nothing bumped, bump writes the journey and the client with it.
  writeFileSync(file("specs/storefront/client.yaml"), before);
  expect(bump("patch")).toBe(0);
  expect(client()).toBe(before.replace("version: 1.0.0 ", "version: 1.0.1 ").replace("version: 3.0.0 ", "version: 3.0.1 "));
  expect(logs.join("\n")).toContain("bump: storefront 3.0.0 -> 3.0.1 (patch)");
  expect(versionGate("base", "specs")).toBe(0);
  expect(logs.join("\n")).toContain("ok: storefront client version 3.0.0 -> 3.0.1");
  // A second run has nothing left to write.
  expect(bump("patch")).toBe(0);
  expect(client()).toContain("version: 3.0.1 ");
});

test("what a client uses moves its version; the same list in another order does not", () => {
  withVersionedClient();
  const before = client();
  // Reordered: it uses what it used.
  const [first, second] = [CALLS.split("  - ")[1], CALLS.split("  - ")[2]];
  writeFileSync(file("specs/storefront/client.yaml"), before.replace(CALLS, `calls:\n  - ${second}  - ${first}`));
  expect(versionGate("base", "specs")).toBe(0);
  expect(bump()).toBe(0);
  expect(client()).toContain("version: 3.0.0 ");
  // One call fewer: its repository must hear of it.
  writeFileSync(file("specs/storefront/client.yaml"), before.replace("  - service: orders\n    operation: place_order_v1\n", ""));
  expect(refused()).toContain("storefront: what it calls, consumes or reads changed, but the client's version stayed at 3.0.0");
  expect(bump()).toBe(0);
  expect(client()).toContain("version: 3.1.0 ");
  expect(versionGate("base", "specs")).toBe(0);
});

test("a withdrawn journey and a new one each move the client's version", () => {
  withVersionedClient();
  const before = client();
  writeFileSync(file("specs/storefront/features/follow.feature"), rules());
  writeFileSync(
    file("specs/storefront/client.yaml"),
    before + "  - path: features/follow.feature\n    version: 1.0.0\n    summary: Following.\n",
  );
  git("add", "-A");
  expect(refused()).toContain("storefront: journey features/follow.feature is new, but the client's version stayed at 3.0.0");
  expect(bump()).toBe(0);
  expect(client()).toContain("version: 3.1.0 ");
  git("add", "-A");
  git("commit", "-q", "-m", "a second journey");
  git("branch", "-f", "base");
  rmSync(file("specs/storefront/features/follow.feature"));
  writeFileSync(file("specs/storefront/client.yaml"), client().replace(/  - path: features\/follow\.feature\n.*\n.*\n/, ""));
  expect(refused()).toContain("storefront: journey features/follow.feature was withdrawn, but the client's version stayed at 3.1.0");
  expect(bump("patch")).toBe(0);
  expect(client()).toContain("version: 3.1.1 ");
  expect(versionGate("base", "specs")).toBe(0);
});

test("a client's version only goes up and is never dropped; a client without one owes nothing", () => {
  withVersionedClient();
  const before = client();
  writeFileSync(file("specs/storefront/client.yaml"), before.replace("version: 3.0.0 ", "version: 2.9.0 "));
  expect(refused()).toContain("storefront: client version moved backwards 3.0.0 -> 2.9.0 - versions only go up - its repository pins it");
  writeFileSync(file("specs/storefront/client.yaml"), before.replace("version: 3.0.0   # released\n", ""));
  expect(refused()).toContain("storefront: client lost its version (was 3.0.0) - its repository pins it");
  // Without a version at the base, it is released by nobody: a change to
  // what it uses moves nothing, and giving it a version is its first release.
  git("add", "-A");
  git("commit", "-q", "-m", "no version");
  git("branch", "-f", "base");
  writeFileSync(file("specs/storefront/client.yaml"), client().replace("  - service: orders\n    operation: place_order_v1\n", ""));
  expect(versionGate("base", "specs")).toBe(0);
  expect(bump()).toBe(0);
  expect(client()).not.toContain("version: 3");
  writeFileSync(file("specs/storefront/client.yaml"), client().replace("name: storefront\n", "name: storefront\nversion: 1.0.0\n"));
  expect(versionGate("base", "specs")).toBe(0);
  expect(logs.join("\n")).toContain("new client version: storefront @ 1.0.0");
});

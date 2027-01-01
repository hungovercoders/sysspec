/** A lock of several pins: a client's own release and one release of
 * each service it uses, each fetched from its own commit, and the pins
 * held to each other. A lock with one pin is covered by contracts.test.
 */

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { main } from "../src/cli.js";
import { checkPin, clientPin, contractDir, fetch, pin, pinSystem, PINS_RECORD, readLock, servicePins, verify } from "../src/contracts.js";

let tmp: string;
let repo: string;
let work: string;
let lock: string;
let logs: string[];
let errs: string[];
const shas: Record<string, string> = {};

function git(dir: string, ...args: string[]): string {
  return execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf-8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com",
      GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com",
    },
  }).trim();
}
const put = (rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  writeFileSync(path.join(repo, rel), text);
};
const read = (rel: string) => readFileSync(path.join(work, rel), "utf-8");

const service = (name: string, version: string, ops: string[], produces: string[] = []) => {
  put(
    `specs/${name}/service.yaml`,
    `name: ${name}\nversion: ${version}\nartifacts:\n  - kind: openapi\n    path: contracts/openapi.v1.yaml\n    version: ${version}\n` +
      (produces.length ? `produces:\n${produces.map((a) => `  - ${a}\n`).join("")}` : ""),
  );
  put(
    `specs/${name}/contracts/openapi.v1.yaml`,
    `openapi: 3.0.3\ninfo: { title: ${name}, version: ${version} }\npaths:\n` +
      ops.map((id) => `  /v1/${id}:\n    get:\n      operationId: ${id}\n      responses: { "200": { description: ok } }\n`).join(""),
  );
  put(`mocks/${name}.rest.examples.yaml`, `# ${name} ${version}\n`);
};
const client = (version: string | null, calls: [string, string][], consumes: string[] = []) => {
  put(
    "specs/storefront/client.yaml",
    "kind: Client\nname: storefront\n" +
      (version ? `version: ${version}\n` : "") +
      `calls:\n${calls.map(([s, o]) => `  - service: ${s}\n    operation: ${o}\n`).join("")}` +
      (consumes.length ? `consumes:\n${consumes.map((a) => `  - ${a}\n`).join("")}` : "") +
      "journeys:\n  - path: features/buy.feature\n    version: 1.0.0\n    summary: Buying.\n",
  );
  put("specs/storefront/features/buy.feature", `Feature: Buying, as of storefront ${version}\n`);
};
const commit = (message: string, ...tags: string[]) => {
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", message);
  for (const tag of tags) {
    git(repo, "tag", tag);
    shas[tag] = git(repo, "rev-parse", "HEAD");
  }
};

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-pins-"));
  repo = path.join(tmp, "specs-repo");
  work = path.join(tmp, "storefront");
  lock = path.join(work, "contracts.lock");
  mkdirSync(repo);
  mkdirSync(work);
  git(repo, "init", "-q", "-b", "main");
  // Two services, released together.
  service("orders", "1.0.0", ["place_order_v1"], ["orders.placed.v1"]);
  service("fulfilment", "1.0.0", ["get_shipment_v1"]);
  // A service the storefront does not use, and no lock here pins.
  service("payments", "1.0.0", ["get_payment_v1"]);
  put("mocks/docker-compose.yml", "services: {}\n");
  commit("services", "orders/v1.0.0", "fulfilment/v1.0.0");
  // A client declared after them: no service has a reason to release.
  client("1.0.0", [["orders", "place_order_v1"], ["fulfilment", "get_shipment_v1"]], ["orders.placed.v1"]);
  commit("the storefront", "storefront/v1.0.0");
  // Orders grows an operation...
  service("orders", "1.1.0", ["place_order_v1", "get_order_v1"], ["orders.placed.v1"]);
  commit("orders 1.1.0", "orders/v1.1.0");
  // ...and the storefront starts to call it.
  client("1.1.0", [["orders", "place_order_v1"], ["orders", "get_order_v1"], ["fulfilment", "get_shipment_v1"]], ["orders.placed.v1"]);
  commit("the storefront follows an order", "storefront/v1.1.0");
  logs = [];
  errs = [];
  vi.spyOn(console, "log").mockImplementation((m) => logs.push(String(m)));
  vi.spyOn(console, "error").mockImplementation((m) => errs.push(String(m)));
});

afterEach(() => {
  execFileSync("chmod", ["-R", "u+w", tmp]);
  rmSync(tmp, { recursive: true, force: true });
  vi.restoreAllMocks();
});

test("pin --client writes the client's release and the newest release of each service it uses", () => {
  expect(pin(undefined, repo, lock, "storefront")).toBe(0);
  expect(readFileSync(lock, "utf-8")).toBe(
    "# contract pins - each version is a release tag of the spec repo, sha its commit\n" +
      `repo: ${repo}\n` +
      "client: storefront\n" +
      "pins:\n" +
      `  - version: storefront/v1.1.0\n    sha: ${shas["storefront/v1.1.0"]}\n` +
      `  - version: fulfilment/v1.0.0\n    sha: ${shas["fulfilment/v1.0.0"]}\n` +
      `  - version: orders/v1.1.0\n    sha: ${shas["orders/v1.1.0"]}\n`,
  );
  expect(logs).toEqual([
    `pinned storefront/v1.1.0 at ${shas["storefront/v1.1.0"]} in ${lock}`,
    `  with fulfilment/v1.0.0 at ${shas["fulfilment/v1.0.0"]}`,
    `  with orders/v1.1.0 at ${shas["orders/v1.1.0"]}`,
  ]);
  const read = readLock(lock);
  expect(read.several).toBe(true);
  expect(clientPin(read)).toEqual({ name: "storefront", version: "1.1.0", sha: shas["storefront/v1.1.0"] });
  expect(servicePins(read).map((p) => p.name)).toEqual(["fulfilment", "orders"]);
  expect(checkPin(null, lock)).toBe(0);
  expect(logs.at(-1)).toBe(
    "sysspec pin --check: ok - 3 pins, each at the commit its tag names: storefront/v1.1.0, fulfilment/v1.0.0, orders/v1.1.0",
  );
});

test("the Renovate rule for a lock of several finds every pin the lock holds, and the one in a lock of one", () => {
  const template = JSON.parse(
    readFileSync(path.resolve(__dirname, "../../plugin/skills/implement-service/templates/renovate.pins.json"), "utf-8"),
  );
  const [manager] = template.customManagers;
  expect(new RegExp(manager.managerFilePatterns[0].slice(1, -1)).test("contracts.lock")).toBe(true);
  const found = (text: string) =>
    [...text.matchAll(new RegExp(manager.matchStrings[0], "g"))].map((m) => `${m.groups!.pinned}/v${m.groups!.currentValue} ${m.groups!.currentDigest}`);
  pin(undefined, repo, lock, "storefront");
  expect(found(readFileSync(lock, "utf-8"))).toEqual(readLock(lock).pins.map((p) => `${p.name}/v${p.version} ${p.sha}`));
  // Each pin is its own dependency, with its own tags: the name is in both templates.
  expect(manager.depNameTemplate).toBe("sysspec/{{{pinned}}}");
  expect(manager.extractVersionTemplate).toBe("^{{{pinned}}}/v(?<version>.+)$");
  const single = path.join(work, "one.lock");
  pin("orders", repo, single);
  expect(found(readFileSync(single, "utf-8"))).toEqual([`orders/v1.1.0 ${shas["orders/v1.1.0"]}`]);
});

test("fetch lays each pin out from its own commit, read-only, with a record of what came from where", () => {
  pin(undefined, repo, lock, "storefront");
  logs.length = 0;
  expect(fetch(null, lock, path.join(work, ".contracts"))).toBe(0);
  // The client's directory is the client's release...
  expect(read(".contracts/specs/storefront/client.yaml")).toContain("version: 1.1.0");
  expect(read(".contracts/specs/storefront/features/buy.feature")).toContain("as of storefront 1.1.0");
  // ...and each service's contracts and examples are that service's.
  expect(read(".contracts/specs/orders/service.yaml")).toContain("version: 1.1.0");
  expect(read(".contracts/specs/fulfilment/service.yaml")).toContain("version: 1.0.0");
  expect(read(".contracts/mocks/orders.rest.examples.yaml")).toBe("# orders 1.1.0\n");
  expect(read(".contracts/mocks/fulfilment.rest.examples.yaml")).toBe("# fulfilment 1.0.0\n");
  expect(existsSync(path.join(work, ".contracts/mocks/docker-compose.yml"))).toBe(true);
  // The examples of a service that is not pinned are not there to be built against.
  expect(existsSync(path.join(work, ".contracts/mocks/payments.rest.examples.yaml"))).toBe(false);
  expect(existsSync(path.join(work, ".contracts/specs/payments"))).toBe(false);
  for (const rel of ["specs/orders/service.yaml", "specs/storefront/client.yaml"]) {
    expect(statSync(path.join(work, ".contracts", rel)).mode & 0o222, rel).toBe(0);
  }
  expect(JSON.parse(read(`.contracts/${PINS_RECORD}`)).pins).toEqual([
    { name: "storefront", version: "1.1.0", sha: shas["storefront/v1.1.0"], paths: ["specs/storefront/"] },
    { name: "fulfilment", version: "1.0.0", sha: shas["fulfilment/v1.0.0"], paths: ["specs/fulfilment/", "mocks/fulfilment.rest.examples.yaml"] },
    { name: "orders", version: "1.1.0", sha: shas["orders/v1.1.0"], paths: ["specs/orders/", "mocks/orders.rest.examples.yaml"] },
  ]);
  expect(logs).toEqual([
    `fetched storefront/v1.1.0 (${shas["storefront/v1.1.0"].slice(0, 12)}) into ${path.join(work, ".contracts")}/, read-only`,
    `fetched fulfilment/v1.0.0 (${shas["fulfilment/v1.0.0"].slice(0, 12)}) into ${path.join(work, ".contracts")}/, read-only`,
    `fetched orders/v1.1.0 (${shas["orders/v1.1.0"].slice(0, 12)}) into ${path.join(work, ".contracts")}/, read-only`,
  ]);
  // Read-only specs are no obstacle to fetching again.
  expect(fetch(null, lock, path.join(work, ".contracts"))).toBe(0);
});

test("a client declared after its services' last release is pinned by its own name, and fetched", () => {
  // storefront 1.0.0 was tagged at a commit no service was released at.
  expect(pin("storefront@1.0.0", repo, lock)).toBe(0);
  const read = readLock(lock);
  expect(read.client).toBe("storefront");
  expect(read.pins.map((p) => `${p.name}/v${p.version}`)).toEqual(["storefront/v1.0.0", "fulfilment/v1.0.0", "orders/v1.1.0"]);
  expect(fetch(null, lock, path.join(work, ".contracts"))).toBe(0);
  expect(readFileSync(path.join(work, ".contracts/specs/storefront/features/buy.feature"), "utf-8")).toContain("as of storefront 1.0.0");
});

test("pinning one of several moves that pin and leaves the rest, and pins that disagree are refused by name", () => {
  pin(undefined, repo, lock, "storefront");
  expect(pin("orders@1.0.0", null, lock)).toBe(0);
  expect(logs.slice(-2)).toEqual([
    `pinned orders/v1.0.0 at ${shas["orders/v1.0.0"]} in ${lock}`,
    `${lock} holds 3 pins: storefront/v1.1.0, fulfilment/v1.0.0, orders/v1.0.0`,
  ]);
  const dir = path.join(work, ".contracts");
  expect(() => fetch(null, lock, dir)).toThrow(
    `${lock} pins releases that do not fit together:\n` +
      "  storefront/v1.1.0 calls orders get_order_v1, which orders/v1.0.0 does not have - the two pins disagree: move one (sysspec pin orders[@version])\n" +
      `${dir}/ is not to be built against until they do.`,
  );
  // Nothing says the fetch is the pin, so nothing runs against it.
  expect(existsSync(path.join(dir, PINS_RECORD))).toBe(false);
  // The client's pin moved back fits: its service pins stay where they are.
  expect(pin("storefront@1.0.0", null, lock)).toBe(0);
  expect(logs.slice(-3)).toEqual([
    `pinned storefront/v1.0.0 at ${shas["storefront/v1.0.0"]} in ${lock}`,
    `  with fulfilment/v1.0.0 at ${shas["fulfilment/v1.0.0"]} (as it was pinned)`,
    `  with orders/v1.0.0 at ${shas["orders/v1.0.0"]} (as it was pinned)`,
  ]);
  expect(fetch(null, lock, dir)).toBe(0);
  expect(readFileSync(path.join(dir, "mocks/orders.rest.examples.yaml"), "utf-8")).toBe("# orders 1.0.0\n");
});

test("a service the client uses and the lock does not pin is said, with the command that adds it", () => {
  pin(undefined, repo, lock, "storefront");
  const text = readFileSync(lock, "utf-8");
  writeFileSync(lock, text.replace(/  - version: fulfilment\/v1\.0\.0\n    sha: [a-f0-9]+\n/, ""));
  expect(() => fetch(null, lock, path.join(work, ".contracts"))).toThrow(
    "storefront/v1.1.0 calls fulfilment get_shipment_v1, and fulfilment is not pinned - add it: sysspec pin fulfilment --add",
  );
  expect(() => pin("fulfilment", null, lock)).toThrow(/holds several pins .* and fulfilment is not one of them - add it beside them with 'sysspec pin fulfilment --add'/);
  expect(pin("fulfilment", null, lock, null, false, true)).toBe(0);
  expect(fetch(null, lock, path.join(work, ".contracts"))).toBe(0);
});

test("a consumer of two services that is no declared client pins both with --add", () => {
  expect(pin("orders", repo, lock)).toBe(0);
  const one = readFileSync(lock, "utf-8");
  expect(one).toBe(
    "# contract pin - version is the spec repo's release tag, sha its commit\n" +
      `repo: ${repo}\nversion: orders/v1.1.0\nsha: ${shas["orders/v1.1.0"]}\n`,
  );
  // Without --add a pin of another service replaces the lock's one pin, as it always has.
  expect(pin("fulfilment", null, lock)).toBe(0);
  expect(readLock(lock)).toMatchObject({ several: false, service: "fulfilment" });
  expect(pin("orders", null, lock, null, false, true)).toBe(0);
  const both = readLock(lock);
  expect(both.several).toBe(true);
  expect(both.client ?? null).toBeNull();
  expect(both.pins.map((p) => p.name)).toEqual(["fulfilment", "orders"]);
  const dir = path.join(work, ".contracts");
  expect(fetch(null, lock, dir)).toBe(0);
  expect(existsSync(path.join(dir, "specs/orders/service.yaml"))).toBe(true);
  expect(existsSync(path.join(dir, "specs/fulfilment/service.yaml"))).toBe(true);
  expect(existsSync(path.join(dir, "specs/storefront"))).toBe(false);
});

test("pin --check holds every pin, and names the one whose sha is not its tag's", () => {
  pin(undefined, repo, lock, "storefront");
  writeFileSync(lock, readFileSync(lock, "utf-8").replace(shas["orders/v1.1.0"], shas["orders/v1.0.0"]));
  expect(checkPin(null, lock)).toBe(1);
  const out = errs.join("\n");
  expect(out).toContain(`has sha ${shas["orders/v1.0.0"]}, but orders/v1.1.0 names ${shas["orders/v1.1.0"]}  [sha-is-not-the-tag]`);
  expect(out).toContain("Run 'sysspec pin orders@1.1.0' to write the commit the tag names");
  expect(errs.at(-1)).toBe("\nsysspec pin --check: REFUSED - 1 finding");
});

test("a client with no release cannot be pinned by itself, and the message says what can", () => {
  client(null, [["orders", "place_order_v1"]]);
  put("specs/kiosk/client.yaml", "kind: Client\nname: kiosk\ncalls:\n  - service: orders\n    operation: place_order_v1\n");
  commit("a client with no version");
  expect(() => pin(undefined, repo, lock, "kiosk")).toThrow(
    /no kiosk\/v<x\.y\.z> release tag in .* - a client is released when its client\.yaml carries a version\. Until kiosk has one, pin a service and name the client: sysspec pin <service> --client kiosk/,
  );
  expect(() => pin(undefined, repo, lock)).toThrow(/a service is required/);
  expect(existsSync(lock)).toBe(false);
});

const verifyOptions = (dir: string) => ({
  lockFile: lock, dir, serviceDir: null, mocksDir: null, againstMocks: true, microcks: false, baseUrl: null,
  restEndpoint: null, asyncEndpoint: null, eventsUrl: null, proxyPort: 0, record: path.join(work, "r.json"),
  results: path.join(work, "n.json"), nullPort: 9195, timeout: 30,
  // A stack address nothing listens on: the served path must not touch it.
  microcksUrl: "http://127.0.0.1:1", minionUrl: "http://127.0.0.1:1", composeFile: null, suite: ["true"],
});

test("a lock of several is a list of pins or nothing else, and a command for one service asks which", async () => {
  pin(undefined, repo, lock, "storefront");
  const dir = path.join(work, ".contracts");
  // Not fetched: nothing to build against.
  expect(() => contractDir(null, lock, dir)).toThrow(/holds several pins \(fulfilment\/v1\.0\.0, orders\/v1\.1\.0\) - say which service: --service-dir/);
  // An implementation is one service's: several pins do not say which.
  await expect(verify({ ...verifyOptions(dir), againstMocks: false, baseUrl: "http://127.0.0.1:1" })).rejects.toThrow(
    /holds several pins .* an implementation is held to one service's contract, so say which: --service-dir .*specs\/<service>\. A consumer of them all runs --against-mocks/,
  );
  await expect(verify(verifyOptions(dir))).rejects.toThrow(
    /is not the pinned storefront\/v1\.1\.0, fulfilment\/v1\.0\.0, orders\/v1\.1\.0 - run 'sysspec fetch' first/,
  );
  const text = readFileSync(lock, "utf-8");
  writeFileSync(lock, text + `version: orders/v1.1.0\nsha: ${shas["orders/v1.1.0"]}\n`);
  expect(() => readLock(lock)).toThrow(/has both pins and a version/);
  writeFileSync(lock, text + `  - version: orders/v1.0.0\n    sha: ${shas["orders/v1.0.0"]}\n`);
  expect(() => readLock(lock)).toThrow(/orders is pinned more than once/);
  writeFileSync(lock, "pins: []\n");
  expect(() => readLock(lock)).toThrow(/pins must be a list, each a version and its sha/);
});

test("verify --against-mocks serves every pinned service and hands the suite an address for each", { timeout: 90_000 }, async () => {
  // The demo suite, released as it stands: a storefront that calls orders and fulfilment.
  const demo = path.join(tmp, "demo");
  const root = path.resolve(__dirname, "../..");
  cpSync(path.join(root, "specs"), path.join(demo, "specs"), { recursive: true });
  cpSync(path.join(root, "mocks"), path.join(demo, "mocks"), { recursive: true });
  git(demo, "init", "-q", "-b", "main");
  git(demo, "add", "-A");
  git(demo, "commit", "-q", "-m", "the demo");
  const tags: Record<string, string> = {};
  for (const [name, file] of [["orders", "service.yaml"], ["fulfilment", "service.yaml"], ["storefront", "client.yaml"]]) {
    const version = /^version: (\S+)$/m.exec(readFileSync(path.join(demo, "specs", name, file), "utf-8"))![1];
    tags[name] = `${name}/v${version}`;
    git(demo, "tag", tags[name]);
  }
  const dir = path.join(work, ".contracts");
  expect(pin(undefined, demo, lock, "storefront")).toBe(0);
  expect(fetch(null, lock, dir)).toBe(0);
  const subject = `${tags.storefront} with ${tags.fulfilment}, ${tags.orders}`;

  // What a client's suite does: call each service at the address it was
  // handed for it, and check what came back. The one address a consumer
  // of one service reads must not be there to be read by mistake.
  const suite = (check: string) => [
    process.execPath,
    "-e",
    `const id = "11111111-1111-1111-1111-111111111111";
     const get = (url) => fetch(url).then((r) => r.json());
     if (process.env.BASE_URL !== undefined || process.env.SYSSPEC_REST_URL !== undefined) process.exit(3);
     Promise.all([
       get(process.env.SYSSPEC_REST_URL_ORDERS + "/v5/orders/" + id),
       get(process.env.SYSSPEC_REST_URL_FULFILMENT + "/v1/shipments/" + id),
     ]).then(([order, shipment]) => process.exit(${check} ? 0 : 1), () => process.exit(1))`,
  ];
  const before = { ...process.env };
  process.env.BASE_URL = "http://127.0.0.1:1";
  process.env.SYSSPEC_REST_URL = "http://127.0.0.1:1";
  try {
    logs.length = 0;
    expect(await verify({ ...verifyOptions(dir), suite: suite('order.order_id === id && shipment.carrier === "Royal Mail"') })).toBe(0);
    expect(logs.some((l) => /^mocks: served from the pins at http:\/\/127\.0\.0\.1:\d+ \(no Docker/.test(l))).toBe(true);
    expect(logs.filter((l) => /^ {4}SYSSPEC_/.test(l)).map((l) => l.trim().split("=")[0])).toEqual([
      "SYSSPEC_REST_URL_FULFILMENT",
      "SYSSPEC_EVENTS_URL_FULFILMENT",
      "SYSSPEC_REST_URL_ORDERS",
      "SYSSPEC_EVENTS_URL_ORDERS",
    ]);
    expect(logs).toContain(`\nverify: ${subject}`);
    expect(logs.at(-1)).toBe(`sysspec verify: ok - this repository satisfies ${subject}`);

    // A suite that checks nothing is caught by the null service, as with one pin.
    expect(await verify({ ...verifyOptions(dir), suite: suite("true") })).toBe(1);
    expect(errs.at(-1)).toBe(`\nsysspec verify: REFUSED - 1 of 2 checks failed against ${subject}`);
  } finally {
    process.env = before;
  }
});

test("the command line: --client alone, --add, and a note where a client named beside a service has a release", async () => {
  expect(await main(["pin", "--client", "storefront", "--repo", repo, "--lock", lock, "--no-mcp"])).toBe(0);
  expect(readLock(lock).pins).toHaveLength(3);
  expect(await main(["pin", "--check", "--lock", lock])).toBe(0);
  expect(await main(["fetch", "--lock", lock, "--dir", path.join(work, ".contracts")])).toBe(0);
  // One service and the client's name: the journeys ride on that service's commit, as before.
  const other = path.join(work, "one.lock");
  expect(await main(["pin", "orders", "--client", "storefront", "--repo", repo, "--lock", other, "--no-mcp"])).toBe(0);
  expect(readLock(other)).toMatchObject({ several: false, service: "orders", client: "storefront" });
  expect(logs.at(-1)).toBe(
    "note: storefront has releases of its own - 'sysspec pin --client storefront' pins its journeys at one, with every service it uses",
  );
  expect(await main(["pin", "fulfilment", "--add", "--lock", other, "--no-mcp"])).toBe(0);
  expect(readLock(other).pins.map((p) => p.name)).toEqual(["orders", "fulfilment"]);
  await expect(main(["pin", "--lock", path.join(work, "none.lock"), "--repo", repo])).rejects.toThrow(/a service is required/);
});

// ---- the whole system --------------------------------------------------

const asyncapi = (name: string, action: "send" | "receive", address: string, message: string, required: string[], properties: string[]) =>
  put(
    `specs/${name}/contracts/asyncapi.v1.yaml`,
    `asyncapi: 3.0.0\ninfo: { title: ${name}, version: 1.0.0 }\n` +
      `channels:\n  c:\n    address: ${address}\n    messages:\n      ${message}: { $ref: '#/components/messages/${message}' }\n` +
      `operations:\n  ${action}_${message}:\n    action: ${action}\n    channel: { $ref: '#/channels/c' }\n    messages:\n      - $ref: '#/channels/c/messages/${message}'\n` +
      `components:\n  messages:\n    ${message}:\n      payload:\n        type: object\n        required: [${required.join(", ")}]\n` +
      `        properties:\n${properties.map((p) => `          ${p}: { type: string }\n`).join("")}`,
  );
const extend = (name: string, text: string) => put(`specs/${name}/service.yaml`, readFileSync(path.join(repo, `specs/${name}/service.yaml`), "utf-8") + text);
const withEvents = (name: string) =>
  put(
    `specs/${name}/service.yaml`,
    readFileSync(path.join(repo, `specs/${name}/service.yaml`), "utf-8").replace(
      "artifacts:\n",
      "artifacts:\n  - kind: asyncapi\n    path: contracts/asyncapi.v1.yaml\n    version: 1.0.0\n",
    ),
  );

test("pin --all writes every released service the suite still has, and fetch lays them out", async () => {
  // payments is in the suite and was never tagged; drafts and retired services are not the system's.
  service("ideas", "0.1.0", []);
  extend("ideas", "status: draft\n");
  service("old", "1.0.0", []);
  commit("an old service", "old/v1.0.0");
  rmSync(path.join(repo, "specs/old"), { recursive: true });
  commit("retired");
  expect(await main(["pin", "--all", "--repo", repo, "--lock", lock, "--no-mcp"])).toBe(0);
  expect(readFileSync(lock, "utf-8")).toBe(
    "# contract pins - each version is a release tag of the spec repo, sha its commit\n" +
      `repo: ${repo}\n` +
      "system: true\n" +
      "pins:\n" +
      `  - version: fulfilment/v1.0.0\n    sha: ${shas["fulfilment/v1.0.0"]}\n` +
      `  - version: orders/v1.1.0\n    sha: ${shas["orders/v1.1.0"]}\n`,
  );
  expect(logs).toEqual([
    `pinned the system in ${lock}: 2 services, at releases that fit together`,
    `  fulfilment/v1.0.0 at ${shas["fulfilment/v1.0.0"]}`,
    `  orders/v1.1.0 at ${shas["orders/v1.1.0"]}`,
    "note: ideas is a draft, so it has no release to pin",
    "note: payments has no release tag yet, so it is not pinned",
  ]);
  expect(checkPin(null, lock)).toBe(0);
  const dir = path.join(work, ".contracts");
  expect(fetch(null, lock, dir)).toBe(0);
  expect(read(".contracts/specs/orders/service.yaml")).toContain("version: 1.1.0");
  // One service's directory is what an implementation in this repository is held to.
  expect(contractDir(path.join(dir, "specs/orders"), lock, dir)).toBe(path.join(dir, "specs/orders"));
  // A pin moved stays one of the system's, and a service released since is added by pinning all again.
  expect(pin("orders@1.0.0", null, lock)).toBe(0);
  expect(readLock(lock)).toMatchObject({ system: true, several: true });
  git(repo, "tag", "payments/v1.0.0");
  expect(await main(["pin", "--all", "--lock", lock, "--no-mcp"])).toBe(0);
  expect(readLock(lock).pins.map((p) => `${p.name}/v${p.version}`)).toEqual(["fulfilment/v1.0.0", "orders/v1.1.0", "payments/v1.0.0"]);
});

test("pin --all refuses releases that do not fit together, by name, and writes no lock", () => {
  // fulfilment calls an operation orders has on main and has not released.
  service("fulfilment", "1.1.0", ["get_shipment_v1"]);
  extend("fulfilment", "calls:\n  - service: orders\n    operation: cancel_order_v1\n  - service: payments\n    operation: get_payment_v1\nconsumes:\n  - payments.settled.v1\n  - carrier.scanned.v1\n");
  put("specs/carrier/external.yaml", "kind: External\nname: carrier\nchannels:\n  - address: carrier.scanned.v1\n    summary: A parcel was scanned.\n");
  commit("fulfilment ahead of orders", "fulfilment/v1.1.0");
  service("orders", "1.2.0", ["place_order_v1", "get_order_v1", "cancel_order_v1"], ["orders.placed.v1"]);
  commit("orders 1.2.0, and no tag");
  expect(() => pinSystem(repo, lock)).toThrow(
    `the newest releases of ${repo} do not fit together, so ${lock} is not written:\n` +
      "  fulfilment/v1.1.0 calls orders cancel_order_v1, which orders/v1.1.0 does not have\n" +
      "  fulfilment/v1.1.0 calls payments get_payment_v1, and no release of payments is pinned\n" +
      // What an external system sends is no pin's to have.
      "  fulfilment/v1.1.0 consumes payments.settled.v1, which no pinned release produces\n" +
      "The spec repo is where that is fixed",
  );
  expect(logs).toContain("note: orders is at 1.2.0 on the default branch, which has no release tag yet");
  expect(existsSync(lock)).toBe(false);
});

test("a system's pins moved apart are refused by fetch, a drifted copy of a message included", () => {
  withEvents("orders");
  asyncapi("orders", "send", "orders.placed.v1", "order_placed_v1", ["order_id"], ["order_id"]);
  commit("orders says what it sends", "orders/v1.1.1");
  service("orders", "1.2.0", ["place_order_v1", "get_order_v1"], ["orders.placed.v1"]);
  withEvents("orders");
  asyncapi("orders", "send", "orders.placed.v1", "order_placed_v1", ["order_id", "postcode"], ["order_id", "postcode"]);
  service("fulfilment", "1.1.0", ["get_shipment_v1"]);
  withEvents("fulfilment");
  extend("fulfilment", "consumes:\n  - orders.placed.v1\n");
  asyncapi("fulfilment", "receive", "orders.placed.v1", "order_placed_v1", ["postcode"], ["postcode"]);
  commit("fulfilment reads the postcode", "orders/v1.2.0", "fulfilment/v1.1.0");
  expect(pinSystem(repo, lock)).toBe(0);
  expect(pin("orders@1.1.1", null, lock)).toBe(0);
  const dir = path.join(work, ".contracts");
  expect(() => fetch(null, lock, dir)).toThrow(/do not fit together:\n  fulfilment: asyncapi\.v1\.yaml receive_order_placed_v1 .* has drifted from orders's .*postcode is required by the copy, and not in the producer's contract\nMove one .* or pin them all again \(sysspec pin --all\)\./);
  expect(existsSync(path.join(dir, PINS_RECORD))).toBe(false);
});

test("a system's lock names no client, and --all takes nothing else", async () => {
  expect(pinSystem(repo, lock)).toBe(0);
  const text = readFileSync(lock, "utf-8");
  expect(() => pin("storefront", null, lock)).toThrow(/pins the whole system, its services and no client - .*sysspec pin --client storefront --lock <file>/);
  expect(() => pin("orders", null, lock, "storefront")).toThrow(/pins the whole system/);
  expect(readFileSync(lock, "utf-8")).toBe(text);
  writeFileSync(lock, text.replace("system: true", "system: true\nclient: storefront"));
  expect(() => readLock(lock)).toThrow(/names both system and client/);
  for (const extra of [["orders"], ["--client", "storefront"], ["--add"]]) {
    await expect(main(["pin", ...extra, "--all", "--repo", repo, "--lock", lock])).rejects.toThrow(/--all: takes no service, --client or --add/);
  }
  await expect(main(["pin", "--check", "--all", "--lock", lock])).rejects.toThrow(/takes no --all/);
});

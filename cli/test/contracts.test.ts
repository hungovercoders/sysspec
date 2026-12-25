/** pin, fetch and verify against a local spec repo: the lock names the
 * newest release and its commit, the fetch is that commit and nothing
 * else, read-only, and verify refuses anything that is not the pin.
 */

import { execFileSync, spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { main } from "../src/cli.js";
import { checkPin, fetch, lockText, pin, readLock, releaseTags, verify } from "../src/contracts.js";
import { againstNull } from "../src/nullsvc.js";
import { ownVersion } from "../src/scaffold.js";

let tmp: string;
let repo: string;
let work: string;
let lock: string;
let logs: string[];
/** What went to stderr: a refusal's findings and its verdict. */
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

function release(tag: string, summary: string, annotated = false): void {
  writeFileSync(path.join(repo, "specs/orders/service.yaml"), `name: orders\nsummary: ${summary}\n`);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", tag);
  if (annotated) git(repo, "tag", "-a", tag, "-m", tag);
  else git(repo, "tag", tag);
  shas[tag] = git(repo, "rev-parse", "HEAD");
}

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-contracts-"));
  repo = path.join(tmp, "specs-repo");
  work = path.join(tmp, "impl");
  lock = path.join(work, "contracts.lock");
  for (const d of ["specs/orders/features", "specs/payments", "mocks", "cli"]) {
    mkdirSync(path.join(repo, d), { recursive: true });
  }
  mkdirSync(work);
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(path.join(repo, "specs/orders/features/place.feature"), "Feature: place\n");
  writeFileSync(path.join(repo, "specs/payments/service.yaml"), "name: payments\n");
  writeFileSync(path.join(repo, "mocks/orders.examples.yaml"), "examples: {}\n");
  writeFileSync(path.join(repo, "cli/unused.txt"), "not part of the surface\n");
  release("orders/v1.0.0", "first");
  release("orders/v1.2.0", "second", true);
  release("orders/v2.0.0-rc.1", "candidate");
  release("payments/v9.0.0", "another service");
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

test("releaseTags lists one service's tags; an annotated tag names its commit", () => {
  const tags = releaseTags(repo, "orders");
  expect([...tags.keys()].sort()).toEqual(["1.0.0", "1.2.0", "2.0.0-rc.1"]);
  expect(tags.get("1.2.0")).toBe(shas["orders/v1.2.0"]);
});

test("pin writes the newest stable release, version and sha on adjacent lines", () => {
  expect(pin("orders", repo, lock)).toBe(0);
  // One pin: the lock is about that service, and is not a list.
  expect(readLock(lock)).toEqual({
    repo,
    service: "orders",
    version: "1.2.0",
    sha: shas["orders/v1.2.0"],
    pins: [{ name: "orders", version: "1.2.0", sha: shas["orders/v1.2.0"] }],
    several: false,
  });
  expect(readFileSync(lock, "utf-8")).toMatch(
    new RegExp(`version: orders/v1\\.2\\.0\\nsha: ${shas["orders/v1.2.0"]}\\n`),
  );
  expect(readFileSync(path.join(work, ".gitignore"), "utf-8")).toBe(
    ".contracts/\n.null-results.json\n.sysspec/\n",
  );
});

test("pin takes a version, reuses the lock's repo, and leaves .gitignore alone the second time", () => {
  pin("orders", repo, lock);
  expect(pin("orders@2.0.0-rc.1", null, lock)).toBe(0);
  expect(readLock(lock).sha).toBe(shas["orders/v2.0.0-rc.1"]);
  expect(readFileSync(path.join(work, ".gitignore"), "utf-8").match(/\.contracts\//g)).toHaveLength(1);
});

test("pin writes the .mcp.json that asks the pinned release, beside the lock", () => {
  expect(pin("orders", repo, lock, null, true)).toBe(0);
  const file = path.join(work, ".mcp.json");
  expect(JSON.parse(readFileSync(file, "utf-8"))).toEqual({
    mcpServers: {
      sysspec: { command: "npx", args: ["-y", `sysspec@${ownVersion()}`, "mcp"], env: { SPECS_DIR: ".contracts/specs" } },
    },
  });
  expect(logs.join("\n")).toContain(".mcp.json: the sysspec MCP tools answer from the pinned release");
  // A second pin leaves the file as the repository has it.
  const was = readFileSync(file, "utf-8").replace("npx", "node");
  writeFileSync(file, was);
  pin("orders@1.0.0", null, lock, null, true);
  expect(readFileSync(file, "utf-8")).toBe(was);
});

test("pin adds the server to a .mcp.json that has others, and leaves alone one it cannot read", () => {
  const file = path.join(work, ".mcp.json");
  writeFileSync(file, JSON.stringify({ mcpServers: { linear: { command: "linear-mcp" } }, other: 1 }));
  pin("orders", repo, lock, null, true);
  const doc = JSON.parse(readFileSync(file, "utf-8"));
  expect(doc.other).toBe(1);
  expect(doc.mcpServers.linear).toEqual({ command: "linear-mcp" });
  expect(doc.mcpServers.sysspec.env).toEqual({ SPECS_DIR: ".contracts/specs" });
  expect(logs.join("\n")).toContain("added the sysspec server to");

  writeFileSync(file, "{ not json");
  logs = [];
  pin("orders", null, lock, null, true);
  expect(readFileSync(file, "utf-8")).toBe("{ not json");
  expect(logs.join("\n")).toContain("is not a JSON object, so it is left as it is");
  expect(logs.join("\n")).toContain('"SPECS_DIR": ".contracts/specs"');
});

test("a lock under another name is named to the server, and --no-mcp writes nothing", async () => {
  const other = path.join(work, "orders.lock");
  pin("orders", repo, other, null, true);
  expect(JSON.parse(readFileSync(path.join(work, ".mcp.json"), "utf-8")).mcpServers.sysspec.env).toEqual({
    SPECS_DIR: ".contracts/specs",
    SYSSPEC_LOCK: "orders.lock",
  });
  rmSync(path.join(work, ".mcp.json"));
  const cwd = process.cwd();
  process.chdir(work);
  try {
    expect(await main(["pin", "orders", "--repo", repo, "--no-mcp"])).toBe(0);
    expect(existsSync(".mcp.json")).toBe(false);
    expect(await main(["pin", "orders", "--repo", repo])).toBe(0);
    expect(existsSync(".mcp.json")).toBe(true);
  } finally {
    process.chdir(cwd);
  }
});

test("pin refuses a version that was never released, a service with no tag, and a missing repo", () => {
  expect(() => pin("orders@7.0.0", repo, lock)).toThrow(/not a release tag.*1\.0\.0, 1\.2\.0/);
  expect(() => pin("shipping", repo, lock)).toThrow(/no shipping\/v<x\.y\.z> release tag/);
  expect(() => pin("orders", null, lock)).toThrow(/--repo <owner\/repo> is required/);
  expect(existsSync(lock)).toBe(false);
});

test("pin --check is red when the sha is not the commit the tag names", () => {
  pin("orders", repo, lock);
  expect(checkPin(null, lock)).toBe(0);
  writeFileSync(
    lock,
    lockText({ repo, service: "orders", version: "1.2.0", sha: shas["orders/v1.0.0"] }),
  );
  expect(checkPin(null, lock)).toBe(1);
  expect(errs.join("\n")).toMatch(/but orders\/v1\.2\.0 names .*\[sha-is-not-the-tag\]/);
  expect(errs.at(-1)).toBe("\nsysspec pin --check: REFUSED - 1 finding");
});

test("readLock names what is wrong with a lock", () => {
  expect(() => readLock(lock)).toThrow(/sysspec pin/);
  writeFileSync(lock, "version: orders\nsha: abc\n");
  expect(() => readLock(lock)).toThrow(/release tag/);
  writeFileSync(lock, "version: orders/v1.0.0\nsha: abc\n");
  expect(() => readLock(lock)).toThrow(/40-character/);
});

test("fetch checks out the pinned commit's service and mocks only, specs read-only, and again", () => {
  pin("orders@1.0.0", repo, lock);
  const dir = path.join(work, ".contracts");
  expect(fetch(null, lock, dir)).toBe(0);
  const manifest = path.join(dir, "specs/orders/service.yaml");
  expect(readFileSync(manifest, "utf-8")).toContain("summary: first");
  expect(existsSync(path.join(dir, "mocks/orders.examples.yaml"))).toBe(true);
  expect(existsSync(path.join(dir, "specs/payments"))).toBe(false);
  expect(existsSync(path.join(dir, "cli"))).toBe(false);
  if (process.getuid?.() !== 0) {
    expect(() => accessSync(manifest, constants.W_OK)).toThrow();
  }
  expect(readFileSync(manifest, "utf-8")).toBeTruthy();

  pin("orders", null, lock);
  expect(fetch(null, lock, dir)).toBe(0);
  expect(readFileSync(manifest, "utf-8")).toContain("summary: second");
});

const opts = () => ({
  lockFile: lock,
  dir: path.join(work, ".contracts"),
  againstMocks: false,
  baseUrl: "http://localhost:3000",
  restEndpoint: null,
  asyncEndpoint: null,
  results: path.join(work, ".null-results.json"),
  nullPort: 9197,
  timeout: 30,
  microcksUrl: "http://localhost:8585",
  minionUrl: "http://localhost:8081",
  composeFile: null,
  suite: ["true"],
});

test("a spec repo named by a relative path is fetched from where the lock is, not from inside .contracts/", () => {
  const was = process.cwd();
  process.chdir(work);
  try {
    pin("orders@1.0.0", "../specs-repo", "contracts.lock");
    expect(readFileSync(lock, "utf-8")).toContain("repo: ../specs-repo\n");
    expect(fetch(null, "contracts.lock", ".contracts")).toBe(0);
    expect(existsSync(path.join(work, ".contracts/specs/orders/service.yaml"))).toBe(true);
  } finally {
    process.chdir(was);
  }
});

test("verify refuses a .contracts/ that is not the pin, and a run with nothing to hold", async () => {
  pin("orders@1.0.0", repo, lock);
  await expect(verify(opts())).rejects.toThrow(/run 'sysspec fetch' first/);
  fetch(null, lock, opts().dir);
  pin("orders", null, lock);
  await expect(verify(opts())).rejects.toThrow(/not the pinned orders\/v1\.2\.0/);
  fetch(null, lock, opts().dir);
  await expect(verify({ ...opts(), suite: [] })).rejects.toThrow(/suite command is required/);
  await expect(verify({ ...opts(), baseUrl: null })).rejects.toThrow(/--base-url is required/);
  await expect(verify({ ...opts(), againstMocks: true })).rejects.toThrow(/takes no --base-url/);
});

/** A spec repo with real contracts and examples, released and pinned. */
function pinnedFixture(): { suiteRepo: string; consumer: string; lockFile: string; dir: string } {
  const suiteRepo = path.join(tmp, "suite");
  const consumer = path.join(tmp, "consumer");
  mkdirSync(consumer);
  cpSync(path.join(__dirname, "fixtures/tree-specs"), path.join(suiteRepo, "specs"), { recursive: true });
  cpSync(path.join(__dirname, "fixtures/tree-mocks"), path.join(suiteRepo, "mocks"), { recursive: true });
  git(suiteRepo, "init", "-q", "-b", "main");
  git(suiteRepo, "add", "-A");
  git(suiteRepo, "commit", "-q", "-m", "orders/v3.3.0");
  git(suiteRepo, "tag", "orders/v3.3.0");
  const lockFile = path.join(consumer, "contracts.lock");
  const dir = path.join(consumer, ".contracts");
  pin("orders", suiteRepo, lockFile);
  fetch(null, lockFile, dir);
  return { suiteRepo, consumer, lockFile, dir };
}

// What a consumer's suite does: read the addresses it was handed, call
// the service, and check what came back.
const consumerSuite = (check: string) => [
  process.execPath,
  "-e",
  `fetch(process.env.BASE_URL + "/v3/orders/11111111-1111-1111-1111-111111111111")
     .then((r) => r.json())
     .then((order) => process.exit(${check} ? 0 : 1), () => process.exit(1))`,
];

test("verify --against-mocks serves the pinned mocks itself, with no stack to start", { timeout: 60_000 }, async () => {
  const { lockFile, dir, consumer } = pinnedFixture();
  const base = {
    ...opts(),
    lockFile,
    dir,
    againstMocks: true,
    baseUrl: null,
    results: path.join(consumer, ".null-results.json"),
    nullPort: 9196,
    // A stack address nothing listens on: the served path must not touch it.
    microcksUrl: "http://127.0.0.1:1",
    minionUrl: "http://127.0.0.1:1",
  };
  expect(await verify({ ...base, suite: consumerSuite('order.status === "placed"') })).toBe(0);
  expect(logs.some((l) => /mocks: served from the pin at http:\/\/127\.0\.0\.1:\d+ \(no Docker/.test(l))).toBe(true);
  expect(logs.at(-1)).toBe("sysspec verify: ok - this repository satisfies orders/v3.3.0");

  // A suite that checks nothing passes against the mocks and against the
  // null service alike, and that is what the null service is for.
  logs.length = 0;
  expect(await verify({ ...base, suite: [process.execPath, "-e", "0"] })).toBe(1);
  expect(errs.some((l) => /it checks nothing {2}\[suite-passed\]/.test(l))).toBe(true);
  // verify's table is its list of findings: it is not printed a second time.
  expect(logs.some((l) => /^ {2}FAIL {4}null service/.test(l))).toBe(true);
  expect(errs.some((l) => /check-failed/.test(l))).toBe(false);
  expect(errs.at(-1)).toBe("\nsysspec verify: REFUSED - 1 of 2 checks failed against orders/v3.3.0");
});

test("verify --against-mocks says so when the served mocks cannot be built, and names --microcks", { timeout: 60_000 }, async () => {
  const { suiteRepo, consumer } = pinnedFixture();
  const file = path.join(suiteRepo, "mocks/orders.rest.examples.yaml");
  writeFileSync(file, readFileSync(file, "utf-8").replace('"order_id": "11111111-1111-1111-1111-111111111111",', '"order_id": "{{uuid()}}",'));
  git(suiteRepo, "commit", "-qam", "orders/v3.3.1");
  git(suiteRepo, "tag", "orders/v3.3.1");
  const lockFile = path.join(consumer, "contracts.lock");
  const dir = path.join(consumer, ".contracts");
  pin("orders@3.3.1", null, lockFile);
  fetch(null, lockFile, dir);
  logs.length = 0;
  const rc = await verify({
    ...opts(), lockFile, dir, againstMocks: true, baseUrl: null,
    results: path.join(consumer, ".null-results.json"), nullPort: 9195,
    suite: consumerSuite("true"),
  });
  expect(rc).toBe(1);
  expect(logs.join("\n")).toMatch(/templating is not supported[\s\S]*--microcks runs the suite against the Microcks stack/);
});

test("verify keeps the stack's flags for the stack", async () => {
  await expect(
    main(["verify", "--against-mocks", "--compose-file", "x.yml", "--lock", lock, "--", "true"]),
  ).rejects.toThrow(/--compose-file is for the Microcks stack - add --microcks/);
  pin("orders@1.0.0", repo, lock);
  fetch(null, lock, opts().dir);
  await expect(verify({ ...opts(), microcks: true })).rejects.toThrow(/--microcks goes with --against-mocks/);
});

test("the commands take their flags and reject stray words", async () => {
  expect(await main(["pin", "orders", "--repo", repo, "--lock", lock])).toBe(0);
  expect(await main(["pin", "--check", "--lock", lock])).toBe(0);
  // The flag the help names: the lock then says whose journeys to fetch.
  expect(await main(["pin", "orders", "--repo", repo, "--lock", lock, "--client", "storefront"])).toBe(0);
  expect(readLock(lock).client).toBe("storefront");
  await expect(main(["pin", "orders", "--lock", lock, "--client", "Not A Name"])).rejects.toThrow(/is not a client name/);
  await expect(main(["fetch", "orders", "--lock", lock])).rejects.toThrow(/unexpected argument 'orders'/);
  await expect(main(["pin", "orders", "--rpeo", repo])).rejects.toThrow(/unknown flag --rpeo/);
});

test("againstNull hands the suite its environment and returns its exit code", async () => {
  const script = `process.exit(process.env.BASE_URL === "http://127.0.0.1:9198" ? 7 : 0)`;
  expect(
    await againstNull(9198, 30, [process.execPath, "-e", script], { BASE_URL: "http://127.0.0.1:9198" }),
  ).toBe(7);
});

test("pinning and fetching a deprecated service warn with what its consumers should do", () => {
  writeFileSync(
    path.join(repo, "specs/orders/service.yaml"),
    "name: orders\nsummary: last\nstatus: deprecated\ndeprecation: >\n  Use checkout instead;\n  orders is switched off in June.\n",
  );
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "deprecate");
  git(repo, "tag", "orders/v1.3.0");
  expect(pin("orders", repo, lock)).toBe(0);
  const warning = "warning: orders is deprecated - Use checkout instead; orders is switched off in June.";
  expect(logs).toContain(warning);
  logs.length = 0;
  expect(fetch(null, lock, path.join(work, ".contracts"))).toBe(0);
  expect(logs).toContain(warning);
  // A release that is not deprecated says nothing.
  logs.length = 0;
  pin("orders@1.2.0", null, lock);
  expect(logs.join("\n")).not.toMatch(/deprecated/);
});

test("a lock that names a client fetches its journeys with the pin, and a later pin keeps it", () => {
  mkdirSync(path.join(repo, "specs/storefront/features"), { recursive: true });
  writeFileSync(path.join(repo, "specs/storefront/client.yaml"), "kind: Client\nname: storefront\n");
  writeFileSync(path.join(repo, "specs/storefront/features/buy.feature"), "Feature: buy\n");
  release("orders/v1.3.0", "with a client");
  expect(pin("orders", repo, lock, "storefront")).toBe(0);
  expect(readLock(lock).client).toBe("storefront");
  const dir = path.join(work, ".contracts");
  expect(fetch(null, lock, dir)).toBe(0);
  expect(existsSync(path.join(dir, "specs/storefront/features/buy.feature"))).toBe(true);
  expect(existsSync(path.join(dir, "specs/payments"))).toBe(false);
  expect(pin("orders@1.3.0", null, lock)).toBe(0);
  expect(readFileSync(lock, "utf-8")).toContain("client: storefront\n");
  expect(() => pin("orders", repo, lock, "Not A Name")).toThrow(/not a client name/);
  // The release before the client existed has nothing of it to fetch.
  pin("orders@1.2.0", null, lock);
  expect(() => fetch(null, lock, dir)).toThrow(/has no specs\/storefront\/client.yaml/);
});

test("verify and pin --check as a document: one gate each, the suite's own output on stderr", { timeout: 60_000 }, () => {
  const { lockFile, dir, consumer } = pinnedFixture();
  vi.restoreAllMocks();
  const cli = path.join(__dirname, "..", "dist", "cli.mjs");
  const sysspec = (...args: string[]) =>
    spawnSync(process.execPath, [cli, ...args], {
      cwd: consumer,
      encoding: "utf-8",
      env: { ...process.env, GITHUB_ACTIONS: "", GITHUB_STEP_SUMMARY: "" },
    });
  // A suite that says something on stdout, and checks what it read.
  const suite = [
    process.execPath,
    "-e",
    `console.log("the suite ran");
     fetch(process.env.BASE_URL + "/v3/orders/11111111-1111-1111-1111-111111111111")
       .then((r) => r.json())
       .then((order) => process.exit(order.status === "placed" ? 0 : 1), () => process.exit(1))`,
  ];
  const flags = ["--against-mocks", "--lock", lockFile, "--dir", dir, "--null-port", "9197", "--results", path.join(consumer, ".null-results.json")];

  const ok = sysspec("verify", ...flags, "--format", "json", "--", ...suite);
  expect(ok.status).toBe(0);
  const doc = JSON.parse(ok.stdout);
  expect(doc.verdict).toBe("ok");
  expect(doc.gates.map((g: { gate: string }) => g.gate)).toEqual(["null run", "verify"]);
  expect(doc.gates.at(-1)).toMatchObject({ verdict: "ok", summary: "this repository satisfies orders/v3.3.0", link: "https://sysspec.dev/gates/verify/" });
  expect(ok.stderr).toContain("the suite ran");

  // A suite that checks nothing: the null run refuses, and so does verify.
  const hollow = sysspec("verify", ...flags, "--format", "json", "--", process.execPath, "-e", "0");
  expect(hollow.status).toBe(1);
  const refused = JSON.parse(hollow.stdout);
  expect(refused.verdict).toBe("refused");
  expect(refused.gates[0]).toMatchObject({ gate: "null run", verdict: "refused", findings: [{ rule: "suite-passed" }] });
  expect(refused.gates[1]).toMatchObject({
    gate: "verify",
    verdict: "refused",
    summary: "1 of 2 checks failed against orders/v3.3.0",
    findings: [{ rule: "check-failed", service: "orders", message: "failed: null service - the suite against a service that answers 200 {}" }],
  });

  const pinned = sysspec("pin", "--check", "--lock", lockFile, "--format", "json");
  expect(pinned.status).toBe(0);
  expect(JSON.parse(pinned.stdout).gates[0]).toMatchObject({ gate: "pin --check", verdict: "ok", link: "https://sysspec.dev/gates/pin-check/" });
  // --format is the verdict's: a pin that writes has none.
  expect(sysspec("pin", "orders", "--lock", lockFile, "--format", "json").status).toBe(2);
});

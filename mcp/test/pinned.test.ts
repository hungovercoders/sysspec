/** What is being served, and the pinned view.
 *
 * A repository that builds against a release points the server at its
 * fetch (`.contracts/specs`): one service at one commit. The tools answer
 * for that service at that release, say so on every answer, and do not
 * read "nothing else is here" as "nothing else uses this".
 */

import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { getSystem } from "../src/core.js";
import { createServer } from "../src/server.js";
import { BundledSpecSource, SpecsBundle } from "../src/source/bundle.js";
import { FsSpecSource } from "../src/source/fs.js";
import { withoutCredentials } from "../src/source/types.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const demo = path.resolve(here, "..", "..", "specs");
// The release the demo's orders is at: read, so a bump of the demo is not a change here.
const VERSION = /^version: (\S+)$/m.exec(readFileSync(path.join(demo, "orders", "service.yaml"), "utf-8"))![1];
const RELEASE = `orders/v${VERSION}`;

let tmp: string;
let repo: string;
let work: string;
let sha: string;
const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, "-c", "user.email=t@e.c", "-c", "user.name=t", ...args], { encoding: "utf-8" }).trim();

/** What `sysspec fetch` does: the pinned commit's one service, checked out by sha. */
function fetchInto(dir: string, commit: string): void {
  rmSync(dir, { recursive: true, force: true });
  execFileSync("git", ["init", "-q", dir]);
  git(dir, "remote", "add", "origin", repo);
  git(dir, "sparse-checkout", "set", "--no-cone", "/specs/orders/", "/mocks/");
  git(dir, "fetch", "-q", "--depth", "1", "origin", commit);
  git(dir, "-c", "advice.detachedHead=false", "checkout", "-q", "FETCH_HEAD");
}

async function served(source: FsSpecSource) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0.0.0" });
  await Promise.all([createServer(source).connect(a), client.connect(b)]);
  return {
    close: () => client.close(),
    call: async (tool: string, args: Record<string, unknown> = {}) => {
      const res: any = await client.callTool({ name: tool, arguments: args });
      return { isError: Boolean(res.isError), texts: res.content.map((c: any) => c.text as string) };
    },
  };
}

beforeAll(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "sysspec-pinned-"));
  repo = path.join(tmp, "spec-repo");
  work = path.join(tmp, "orders-service");
  mkdirSync(repo);
  mkdirSync(work);
  cpSync(demo, path.join(repo, "specs"), { recursive: true });
  mkdirSync(path.join(repo, "mocks"));
  writeFileSync(path.join(repo, "mocks", "orders.examples.yaml"), "examples: {}\n");
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "the suite");
  git(repo, "tag", RELEASE);
  sha = git(repo, "rev-parse", "HEAD");
  // The suite moves on after the release.
  writeFileSync(path.join(repo, "specs", "orders", "NOTES.md"), "Later.\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "later");
  fetchInto(path.join(work, ".contracts"), sha);
  writeFileSync(
    path.join(work, "contracts.lock"),
    `repo: https://x-access-token:secret@example.com/acme/specs\nversion: ${RELEASE}\nsha: ${sha}\n`,
  );
});

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("a suite says what it is serving", () => {
  test("get_system names the directory, the commit and the branch", async () => {
    const out = (await getSystem(new FsSpecSource(path.join(repo, "specs")))) as any;
    expect(out.serving).toEqual({
      view: "suite",
      specs_dir: path.join(repo, "specs"),
      commit: git(repo, "rev-parse", "HEAD"),
      ref: "main",
      note: "The files under specs_dir as they are now: an edit shows on the next call.",
    });
  });

  test("an edit that is not committed is said, and a remote is named without its token", async () => {
    const copy = path.join(tmp, "copy");
    execFileSync("git", ["clone", "-q", repo, copy]);
    git(copy, "remote", "set-url", "origin", "https://x-access-token:secret@example.com/acme/specs.git");
    writeFileSync(path.join(copy, "specs", "orders", "NOTES.md"), "Edited.\n");
    const { serving } = (await getSystem(new FsSpecSource(path.join(copy, "specs")))) as any;
    expect(serving.uncommitted_changes).toBe(true);
    expect(serving.repository).toBe("https://example.com/acme/specs.git");
    expect(JSON.stringify(serving)).not.toContain("secret");
  });

  test("specs that are not in a repository say so, and still answer", async () => {
    const bare = path.join(tmp, "bare", "specs");
    cpSync(demo, bare, { recursive: true });
    const { serving } = (await getSystem(new FsSpecSource(bare))) as any;
    expect(serving).toMatchObject({ view: "suite", specs_dir: bare });
    expect(serving.commit).toBeUndefined();
    expect(serving.note).toContain("not in a git repository");
  });

  test("a bundle says the commit it was built from, where the build knew it", async () => {
    const bundle: SpecsBundle = { services: [], builtFrom: { repository: "https://example.com/acme/specs", commit: sha, ref: "main" } };
    expect(((await getSystem(new BundledSpecSource(bundle))) as any).serving).toEqual({
      view: "suite",
      repository: "https://example.com/acme/specs",
      commit: sha,
      ref: "main",
      note: "A bundle of the specs at that commit, built when this server was deployed: a later change shows after the next deploy.",
    });
    expect(((await getSystem(new BundledSpecSource({ services: [] }))) as any).serving).toEqual({
      view: "suite",
      note: "A bundle of the specs, built when this server was deployed. It does not record which commit it was built from.",
    });
  });

  test("a token or a password in a remote is dropped; an ssh remote is as it is", () => {
    expect(withoutCredentials("https://user:pass@github.com/acme/specs.git")).toBe("https://github.com/acme/specs.git");
    expect(withoutCredentials("https://ghp_token@github.com/acme/specs")).toBe("https://github.com/acme/specs");
    expect(withoutCredentials("git@github.com:acme/specs.git")).toBe("git@github.com:acme/specs.git");
    expect(withoutCredentials("https://github.com/acme/specs")).toBe("https://github.com/acme/specs");
    expect(withoutCredentials("../specs")).toBe("../specs");
  });
});

describe("the pinned view", () => {
  let mcp: Awaited<ReturnType<typeof served>>;
  const view = `${RELEASE} @ `;
  beforeAll(async () => {
    mcp = await served(new FsSpecSource(path.join(work, ".contracts", "specs")));
  });
  afterAll(() => mcp.close());

  test("get_system says it is a fetch of one release, with the commit and the repository", async () => {
    const { texts } = await mcp.call("get_system");
    expect(texts).toHaveLength(1);
    const out = JSON.parse(texts[0]);
    expect(out.serving).toMatchObject({
      view: "pin",
      service: "orders",
      version: VERSION,
      release: RELEASE,
      commit: sha,
      repository: "https://example.com/acme/specs",
    });
    expect(out.serving.note).toContain(`${view}${sha.slice(0, 12)} only`);
    expect(out.serving.note).toContain("not the suite");
    expect(out.serving.stale).toBeUndefined();
    // A fetch has no system.yaml, and that is not a suite without one.
    expect(out.present).toBe(false);
    expect(out.note).toBe(`This is the fetch of ${RELEASE}, which holds that service and not the suite's system.yaml.`);
    expect(out.service_count).toBe(1);
  });

  test("the service it implements is answered at the pinned release, and every answer says so first", async () => {
    const { texts, isError } = await mcp.call("get_service", { name: "orders" });
    expect(isError).toBe(false);
    expect(texts).toHaveLength(1);
    const out = JSON.parse(texts[0]);
    expect(Object.keys(out)[0]).toBe("pinned_view");
    expect(out.pinned_view).toContain(`${view}${sha.slice(0, 12)} only`);
    expect(out).toMatchObject({ name: "orders", version: VERSION });
    // The suite's later commit is not what is read.
    const later = await mcp.call("get_artifact", { service: "orders", path: "NOTES.md" });
    expect(later.isError).toBe(true);
  });

  test("a list leads with the same line", async () => {
    const { texts } = await mcp.call("list_services");
    expect(texts).toHaveLength(1);
    const out = JSON.parse(texts[0]);
    expect(Object.keys(out)[0]).toBe("pinned_view");
    expect(out.pinned_view).toContain("not the suite");
    expect(out.services.map((s: any) => s.name)).toEqual(["orders"]);
  });

  test("who uses a channel is not answered from one service's fetch", async () => {
    const out = JSON.parse((await mcp.call("trace_channel", { address: "orders.placed.v2" })).texts[0]);
    expect(out.produced_by).toEqual(["orders"]);
    expect(out.consumed_by).toEqual([]);
    expect(out.note).toBe(
      "Only orders is visible here, so this is not who produces and consumes the channel: " +
        "ask the suite itself (its hosted endpoint, or its repository) before changing the payload.",
    );
    expect(out.note).not.toContain("breaks the consumers listed above");
    const reach = JSON.parse((await mcp.call("impact", { service: "orders", message: "order_placed_v2" })).texts[0]);
    expect(reach.consumers).toEqual([]);
    expect(reach.note).toContain("Only this service is visible here, so who consumes this message's channels cannot be said");
    expect(reach.note).not.toContain("No service or declared client consumes");
  });

  test("a miss says what is being asked: the other services are not here to be found", async () => {
    const { texts, isError } = await mcp.call("get_service", { name: "payments" });
    expect(isError).toBe(true);
    expect(texts[0]).toContain("No service 'payments'");
    expect(JSON.parse(texts[1]).pinned_view).toContain("It holds one service, not the suite");
    const teams = await mcp.call("list_teams");
    expect(JSON.parse(teams.texts[0]).pinned_view).toContain("teams and domains are not visible here");
  });
});

describe("a pin that is not what is fetched", () => {
  test("a fetch at another commit is said on every answer, with what to run", async () => {
    const stale = path.join(tmp, "stale");
    mkdirSync(stale);
    fetchInto(path.join(stale, ".contracts"), git(repo, "rev-parse", "HEAD"));
    writeFileSync(path.join(stale, "contracts.lock"), `repo: ${repo}\nversion: ${RELEASE}\nsha: ${sha}\n`);
    const mcp = await served(new FsSpecSource(path.join(stale, ".contracts", "specs")));
    const out = JSON.parse((await mcp.call("get_service", { name: "orders" })).texts[0]);
    expect(out.pinned_view).toMatch(/What is fetched is commit [a-f0-9]{12}, not the pinned one: run `sysspec fetch`\./);
    const system = JSON.parse((await mcp.call("get_system")).texts[0]);
    expect(system.serving.stale).toContain("run `sysspec fetch`");
    await mcp.close();
  });

  test("a pin that was never fetched says what makes the directory", async () => {
    const fresh = path.join(tmp, "fresh");
    mkdirSync(fresh);
    writeFileSync(path.join(fresh, "contracts.lock"), `repo: ${repo}\nversion: ${RELEASE}\nsha: ${sha}\n`);
    const mcp = await served(new FsSpecSource(path.join(fresh, ".contracts", "specs")));
    const { texts, isError } = await mcp.call("get_service", { name: "orders" });
    expect(isError).toBe(true);
    expect(texts[0]).toContain(`this repository is pinned to ${RELEASE}; run \`sysspec fetch\` to check that release out there`);
    await mcp.close();
  });

  test("a lock kept somewhere else is named, and a tree with no lock is a suite", async () => {
    const elsewhere = path.join(tmp, "elsewhere");
    mkdirSync(path.join(elsewhere, "locks"), { recursive: true });
    fetchInto(path.join(elsewhere, "fetched"), sha);
    writeFileSync(path.join(elsewhere, "locks", "orders.lock"), `repo: ${repo}\nversion: ${RELEASE}\nsha: ${sha}\n`);
    const specs = path.join(elsewhere, "fetched", "specs");
    const named = new FsSpecSource(specs, path.join(elsewhere, "locks", "orders.lock"));
    expect(await named.pinned()).toMatchObject({ release: RELEASE, commit: sha });
    expect(await new FsSpecSource(specs).pinned()).toBeNull();
    expect(await new FsSpecSource(path.join(repo, "specs")).pinned()).toBeNull();
    // A lock that is not one is no pin: `sysspec pin --check` reports it.
    writeFileSync(path.join(elsewhere, "locks", "orders.lock"), "version: orders\nsha: nope\n");
    expect(await named.pinned()).toBeNull();
    expect(readFileSync(path.join(elsewhere, "locks", "orders.lock"), "utf-8")).toContain("nope");
  });
});

describe("a lock of several pins", () => {
  // What `sysspec fetch` lays out for a client: its own release and each
  // service it uses, every one from its own commit, and a record of them.
  const other = "b".repeat(40);
  let dir: string;
  let lock: string;
  let mcp: Awaited<ReturnType<typeof served>>;
  const pins = () => [
    { name: "storefront", version: "1.0.0", sha: other },
    { name: "fulfilment", version: "1.3.0", sha },
    { name: "orders", version: VERSION, sha },
  ];
  beforeAll(async () => {
    const root = path.join(tmp, "storefront-app");
    dir = path.join(root, ".contracts");
    for (const name of ["storefront", "fulfilment", "orders"]) {
      cpSync(path.join(demo, name), path.join(dir, "specs", name), { recursive: true });
    }
    writeFileSync(path.join(dir, "pins.json"), JSON.stringify({ repo, pins: pins() }));
    lock = path.join(root, "contracts.lock");
    writeFileSync(
      lock,
      "repo: https://example.com/acme/specs\nclient: storefront\npins:\n" +
        pins().map((p) => `  - version: ${p.name}/v${p.version}\n    sha: ${p.sha}\n`).join(""),
    );
    mcp = await served(new FsSpecSource(path.join(dir, "specs")));
  });
  afterAll(() => mcp.close());

  test("get_system names every pin and its commit, and whose they are", async () => {
    const out = JSON.parse((await mcp.call("get_system")).texts[0]);
    const releases = `storefront/v1.0.0 with fulfilment/v1.3.0, ${RELEASE}`;
    expect(out.serving).toEqual({
      view: "pin",
      repository: "https://example.com/acme/specs",
      client: "storefront",
      pins: [
        { name: "storefront", version: "1.0.0", release: "storefront/v1.0.0", commit: other },
        { name: "fulfilment", version: "1.3.0", release: "fulfilment/v1.3.0", commit: sha },
        { name: "orders", version: VERSION, release: RELEASE, commit: sha },
      ],
      note:
        `${releases} only - the fetch of the releases this repository is pinned to, each at its own commit. ` +
        "It holds the client storefront and the services it uses, not the suite: " +
        "other services, who else consumes what, teams and domains are not visible here.",
    });
    expect(out.note).toBe(
      `This is the fetch of storefront/v1.0.0, fulfilment/v1.3.0, ${RELEASE}, which holds those and not the suite's system.yaml.`,
    );
    expect(out.service_count).toBe(2);
  });

  test("the client and both services answer, and every answer says what the view is first", async () => {
    const client = JSON.parse((await mcp.call("get_client", { client: "storefront" })).texts[0]);
    expect(Object.keys(client)[0]).toBe("pinned_view");
    expect(client.pinned_view).toContain("It holds the client storefront and the services it uses, not the suite");
    expect(client.name).toBe("storefront");
    const services = JSON.parse((await mcp.call("list_services")).texts[0]);
    expect(services.services.map((s: { name: string }) => s.name)).toEqual(["fulfilment", "orders"]);
  });

  test("a fetch that is not what the lock pins now is said", async () => {
    const moved = pins().map((p) => (p.name === "orders" ? { ...p, sha: other } : p));
    writeFileSync(lock, readFileSync(lock, "utf-8").replace(`${RELEASE}\n    sha: ${sha}`, `${RELEASE}\n    sha: ${other}`));
    expect(moved).toHaveLength(3);
    const out = JSON.parse((await mcp.call("get_system")).texts[0]);
    expect(out.serving.stale).toBe("What is fetched is not what the lock pins now: run `sysspec fetch`.");
    rmSync(path.join(dir, "pins.json"));
    const unknown = JSON.parse((await mcp.call("get_system")).texts[0]);
    expect(unknown.serving.stale).toBe("What is fetched could not be checked against the pins: run `sysspec fetch`.");
  });
});

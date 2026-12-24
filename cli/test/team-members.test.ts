/** check teams: declared members against a GitHub team, over a fake API. */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { main } from "../src/cli.js";
import { readTeams } from "../src/teams.js";
import { runTeamsCheck } from "../src/team-members.js";

let dir: string;
let server: Server;
let apiUrl: string;
let asked: { url: string; auth: string | undefined }[];
/** GitHub's side: team "org/slug" -> logins, or a status to refuse with. */
let github: Record<string, string[] | number>;
let out: string[];
let errs: string[];

const head = "apiVersion: sysspec/v1\nkind: Teams\nteams:\n";
const team = (name: string, extra: string) =>
  `  - name: ${name}\n    title: ${name}\n    contacts:\n      - kind: email\n        address: ${name}@example.com\n${extra}`;
const write = (...teams: string[]) => writeFileSync(path.join(dir, "teams.yaml"), head + teams.join(""));
const check = (token: string | null = "t0ken", only: string | null = null) =>
  runTeamsCheck(dir, { team: only, apiUrl, token });

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "sysspec-teams-"));
  asked = [];
  github = {};
  out = [];
  errs = [];
  vi.spyOn(console, "log").mockImplementation((...a) => void out.push(a.join(" ")));
  vi.spyOn(console, "error").mockImplementation((...a) => void errs.push(a.join(" ")));
  server = createServer((req, res) => {
    const url = new URL(req.url!, "http://x");
    asked.push({ url: req.url!, auth: req.headers.authorization });
    const m = /^\/orgs\/([^/]+)\/teams\/([^/]+)\/members$/.exec(url.pathname);
    const known = m ? github[`${m[1]}/${m[2]}`] : undefined;
    if (known === undefined || typeof known === "number") {
      res.writeHead(known ?? 404, { "content-type": "application/json" }).end('{"message":"no"}');
      return;
    }
    const per = Number(url.searchParams.get("per_page"));
    const page = Number(url.searchParams.get("page"));
    const slice = known.slice((page - 1) * per, page * per).map((login) => ({ login }));
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(slice));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise((done) => server.close(done));
  rmSync(dir, { recursive: true, force: true });
});

test("members that match the GitHub team pass, whatever the case, and the token is sent", async () => {
  write(team("team-a", "    github: acme/a-team\n    members: [Octocat, hubot]\n"));
  github["acme/a-team"] = ["octocat", "Hubot"];
  expect(await check()).toBe(0);
  expect(out.join("\n")).toContain("team-a: 2 member(s), as on GitHub team acme/a-team.");
  expect(asked[0].auth).toBe("Bearer t0ken");
});

test("drift names who is missing on each side, and fails", async () => {
  write(team("team-a", "    github: acme/a-team\n    members: [octocat, leaver]\n"));
  github["acme/a-team"] = ["octocat", "joiner"];
  expect(await check()).toBe(1);
  const text = errs.join("\n");
  expect(text).toContain("team-a: members have drifted from GitHub team acme/a-team");
  expect(text).toContain("leaver: declared in teams.yaml, not on the GitHub team");
  expect(text).toContain("joiner: on the GitHub team, not declared in teams.yaml");
});

test("an empty declared list is held too: the GitHub team must be empty", async () => {
  write(team("team-a", "    github: acme/a-team\n    members: []\n"));
  github["acme/a-team"] = ["octocat"];
  expect(await check()).toBe(1);
  expect(errs.join("\n")).toContain("octocat: on the GitHub team, not declared");
});

test("a team larger than one page is read whole", async () => {
  const logins = Array.from({ length: 230 }, (_, i) => `user-${i}`);
  write(team("team-a", `    github: acme/a-team\n    members: [${logins.join(", ")}]\n`));
  github["acme/a-team"] = logins;
  expect(await check()).toBe(0);
  expect(asked.map((a) => new URL(a.url, "http://x").searchParams.get("page"))).toEqual(["1", "2", "3"]);
});

test("no token is a failure, never a skip - but only when there is something to ask", async () => {
  write(team("team-a", "    github: acme/a-team\n    members: [octocat]\n"));
  // It could not ask, so it has not checked: could not run, never a pass.
  expect(await check(null)).toBe(2);
  expect(errs.join("\n")).toContain("no token: set GH_TOKEN or GITHUB_TOKEN");
  expect(asked).toEqual([]);

  write(team("team-a", ""));
  expect(await check(null)).toBe(0);
});

test("a team GitHub does not show, or refuses, fails with the reason", async () => {
  write(
    team("team-a", "    github: acme/gone\n    members: [octocat]\n"),
    team("team-b", "    github: acme/locked\n    members: [octocat]\n"),
    team("team-c", "    github: acme/fine\n    members: [octocat]\n"),
  );
  github["acme/locked"] = 403;
  github["acme/fine"] = ["octocat"];
  expect(await check()).toBe(1);
  const text = errs.join("\n");
  expect(text).toContain("team-a: GitHub has no team acme/gone that this token can see");
  expect(text).toContain("team-b: GitHub refused the token for acme/locked (403)");
  expect(text).toContain("2 of 3 team(s) failed");
  expect(out.join("\n")).toContain("team-c: 1 member(s)");
});

test("half-declared teams are said, not checked; --team narrows; an unknown team fails", async () => {
  write(
    team("team-a", "    github: acme/a-team\n"),
    team("team-b", "    members: [octocat]\n"),
    team("team-c", "    github: acme/c-team\n    members: [octocat]\n"),
  );
  github["acme/c-team"] = ["someone-else"];
  expect(await check("t", "team-a")).toBe(0);
  expect(out.join("\n")).toContain("team-a: names GitHub team acme/a-team but declares no members - not checked.");
  expect(await check("t", "team-b")).toBe(0);
  expect(out.join("\n")).toContain("team-b: declares members but no github team to hold them to - not checked.");
  expect(asked).toEqual([]);
  expect(await check("t", "team-c")).toBe(1);
  expect(await check("t", "team-z")).toBe(2);
  expect(errs.join("\n")).toContain("no team 'team-z'");
});

test("no teams.yaml passes; an invalid one fails before GitHub is asked", async () => {
  expect(await check()).toBe(0);
  write(team("team-a", "    github: acme/a-team\n    members: ['@octocat']\n"));
  expect(await check()).toBe(1);
  expect(asked).toEqual([]);
});

test("the lint holds the shape of github and members", () => {
  write(
    team("team-a", "    github: https://github.com/orgs/acme/teams/a\n    members: ['@octocat', octocat, Octocat, a b, 7]\n"),
    team("team-b", "    github: acme/b-team\n    members: octocat\n"),
    team("team-c", "    github: acme/c-team\n    members: [octocat, hub-ot]\n"),
  );
  const text = readTeams(dir).problems.join("\n");
  expect(text).toContain("team 'team-a' github must be <org>/<team-slug>");
  expect(text).toContain("team 'team-a' members[0] must be a GitHub login (no @, no name, no email), got '@octocat'");
  expect(text).toContain("team 'team-a' lists member 'Octocat' more than once");
  expect(text).toContain("team 'team-a' members[3] must be a GitHub login");
  expect(text).toContain("team 'team-a' members[4] must be a GitHub login");
  expect(text).toContain("team 'team-b' members must be a list of GitHub logins");
  expect(text).not.toContain("team-c");
});

test("the command line reaches it: sysspec check teams", async () => {
  write(team("team-a", "    github: acme/a-team\n    members: [octocat]\n"));
  github["acme/a-team"] = ["octocat"];
  vi.stubEnv("GH_TOKEN", "from-env");
  expect(await main(["check", "teams", "--specs-dir", dir, "--api-url", apiUrl])).toBe(0);
  expect(asked[0].auth).toBe("Bearer from-env");
  vi.unstubAllEnvs();
});

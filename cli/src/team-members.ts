/** `check teams`: the members a team declares are the members of the
 * GitHub team it names.
 *
 * `teams.yaml` says who should be on a team; GitHub says who is, and
 * decides what they can do. The two drift without a commit - someone is
 * added in GitHub's settings, someone leaves - so this is not a diff
 * gate: it asks GitHub, and is run on a schedule as well as on a change.
 * It reads, and never changes, either side.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { readTeams, TEAMS_FILE } from "./teams.js";
import { explain } from "./util.js";

type Dict = Record<string, any>;

export interface TeamsCheckOptions {
  team: string | null;
  apiUrl: string;
  token: string | null;
}

class ApiError extends Error {}

/** Every login on a GitHub team, lower-cased. GitHub counts members of
 * its child teams as members, and so does this. */
async function githubMembers(apiUrl: string, token: string, team: string): Promise<Map<string, string>> {
  const [org, slug] = team.split("/");
  const logins = new Map<string, string>();
  for (let page = 1; ; page++) {
    const url = `${apiUrl.replace(/\/+$/, "")}/orgs/${org}/teams/${slug}/members?per_page=100&page=${page}`;
    let res: Response;
    try {
      res = await fetch(url, {
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          "user-agent": "sysspec",
        },
      });
    } catch (err) {
      throw new ApiError(`could not reach ${apiUrl} (${(err as Error).message})`);
    }
    if (res.status === 404) {
      throw new ApiError(
        `GitHub has no team ${team} that this token can see - check the name, ` +
          `and that the token may read the organisation's teams`,
      );
    }
    if (res.status === 401 || res.status === 403) {
      throw new ApiError(`GitHub refused the token for ${team} (${res.status}) - it must be able to read the organisation's teams`);
    }
    if (!res.ok) throw new ApiError(`GitHub answered ${res.status} for ${team}`);
    const body = (await res.json()) as unknown;
    if (!Array.isArray(body)) throw new ApiError(`GitHub's answer for ${team} was not a list of members`);
    for (const m of body) if (typeof m?.login === "string") logins.set(m.login.toLowerCase(), m.login);
    if (body.length < 100) return logins;
  }
}

export async function runTeamsCheck(specsDir: string, opts: TeamsCheckOptions): Promise<number> {
  const where = path.join(specsDir, TEAMS_FILE);
  const read = readTeams(specsDir);
  if (read.names === null) {
    console.log(`no ${where} - no teams to check.`);
    return 0;
  }
  if (read.problems.length) {
    for (const p of read.problems) console.error(p);
    console.error(`\n${where} is not valid - fix it (sysspec lint manifest) before checking it against GitHub.`);
    return 1;
  }
  const doc = parse(readFileSync(where, "utf-8")) as Dict;
  let teams: Dict[] = doc.teams;
  if (opts.team !== null) {
    teams = teams.filter((t) => t.name === opts.team);
    if (!teams.length) {
      console.error(`${where}: no team '${opts.team}' (${[...read.names].sort().join(", ")})`);
      return 1;
    }
  }

  const held = teams.filter((t) => t.github !== undefined && t.members !== undefined);
  for (const t of teams) {
    if (t.github !== undefined && t.members === undefined) {
      console.log(`${t.name}: names GitHub team ${t.github} but declares no members - not checked.`);
    } else if (t.members !== undefined && t.github === undefined) {
      console.log(`${t.name}: declares members but no github team to hold them to - not checked.`);
    }
  }
  if (!held.length) {
    console.log("no team declares both members and a github team - nothing to check.");
    return 0;
  }
  if (!opts.token) {
    // Never a silent pass: a check that could not ask has not checked.
    console.error(
      `${held.length} team(s) to check against GitHub, and no token: set GH_TOKEN or GITHUB_TOKEN ` +
        `to one that can read the organisation's teams.`,
    );
    explain("check-teams");
    return 1;
  }

  let failed = 0;
  for (const t of held) {
    const declared = new Map<string, string>((t.members as string[]).map((m) => [m.toLowerCase(), m]));
    let actual: Map<string, string>;
    try {
      actual = await githubMembers(opts.apiUrl, opts.token, t.github);
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      console.error(`${t.name}: ${err.message}`);
      failed++;
      continue;
    }
    const absent = [...declared].filter(([k]) => !actual.has(k)).map(([, v]) => v).sort();
    const undeclared = [...actual].filter(([k]) => !declared.has(k)).map(([, v]) => v).sort();
    if (!absent.length && !undeclared.length) {
      console.log(`${t.name}: ${declared.size} member(s), as on GitHub team ${t.github}.`);
      continue;
    }
    failed++;
    console.error(`${t.name}: members have drifted from GitHub team ${t.github}`);
    for (const m of absent) console.error(`  ${m}: declared in ${TEAMS_FILE}, not on the GitHub team`);
    for (const m of undeclared) console.error(`  ${m}: on the GitHub team, not declared in ${TEAMS_FILE}`);
  }
  if (!failed) return 0;
  console.error(
    `\n${failed} of ${held.length} team(s) failed. ${TEAMS_FILE} says who should be on a team: ` +
      `change it there (reviewed, versioned) or put GitHub back - whichever is wrong.`,
  );
  explain("check-teams");
  return 1;
}

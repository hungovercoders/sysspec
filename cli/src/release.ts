/** `sysspec release`: the release tags a commit owes.
 *
 * A service's release is the lightweight git tag `<service>/v<version>`,
 * which is what `sysspec pin` resolves and what a contracts.lock names.
 * A commit owes one for every service whose manifest, as that commit has
 * it, carries a version no tag yet names. A draft is released by nobody.
 *
 * A client that carries a version is released the same way, as
 * `<client>/v<version>`: its own repository pins its journeys by it. A
 * client without one is released by nobody, and that is not a problem.
 *
 * The manifests are read at the commit, not from the working tree: a tag
 * names a commit, so it says what that commit holds.
 */

import { parse as parseYaml } from "yaml";
import { blob, Exit, parseSemver, run, splitLines } from "./util.js";

export interface ReleaseOptions {
  /** The commit to release; a tag names it. */
  ref: string;
  /** Create nothing: say what is owed. */
  dryRun: boolean;
  /** Push each tag created to the remote. */
  push: boolean;
  /** The remote whose tags count as released; null for this clone's. */
  remote: string | null;
  format: "text" | "json";
}

type State = "owed" | "created" | "exists";
interface Tag {
  /** The name of what is released: a service, or a client. */
  service: string;
  /** Present on a client's tag; a service's has none. */
  kind?: "client";
  version: string;
  tag: string;
  state: State;
}
interface Problem {
  service: string;
  message: string;
}

const USAGE = "sysspec release";

function gitOrExit(args: string[], what: string): string {
  const res = run(["git", ...args]);
  if (res.status !== 0) throw new Exit(`${USAGE}: ${what}: ${res.stderr.trim() || `git ${args[0]} failed`}`, 2);
  return res.stdout;
}

/** tag name -> the commit it names, from `git ls-remote` or
 * `git show-ref`: both print "<sha> refs/tags/<name>", and an annotated
 * tag a second, peeled line that is the commit. */
function tagsIn(listing: string): Map<string, string> {
  const tags = new Map<string, string>();
  const peeled = new Map<string, string>();
  for (const line of splitLines(listing)) {
    const [sha, ref] = line.trim().split(/\s+/);
    if (!sha || !ref?.startsWith("refs/tags/")) continue;
    const name = ref.slice("refs/tags/".length);
    if (name.endsWith("^{}")) peeled.set(name.slice(0, -3), sha);
    else tags.set(name, sha);
  }
  for (const [name, sha] of peeled) tags.set(name, sha);
  return tags;
}

export function runRelease(specsDir: string, opts: ReleaseOptions): number {
  const sha = gitOrExit(["rev-parse", "--verify", "--quiet", `${opts.ref}^{commit}`], `'${opts.ref}' is not a commit here`).trim();
  const dir = specsDir.replace(/\/+$/, "");
  const manifests = splitLines(gitOrExit(["ls-tree", "-r", "--name-only", sha, "--", `${dir}/`], `cannot read ${dir}/ at ${opts.ref}`))
    .filter((file) => file.startsWith(`${dir}/`) && /^[^/]+\/(service|client)\.yaml$/.test(file.slice(dir.length + 1)))
    .sort();
  if (!manifests.some((file) => file.endsWith("/service.yaml"))) {
    throw new Exit(`${USAGE}: no service manifests found under ${dir}/*/service.yaml at ${opts.ref}`, 2);
  }

  const local = tagsIn(run(["git", "show-ref", "--tags", "-d"]).stdout);
  // With a remote named, released means released there: a tag that only
  // this clone has is nobody's dependency yet.
  const remote = opts.remote ?? (opts.push ? "origin" : null);
  const released =
    remote === null ? local : tagsIn(gitOrExit(["ls-remote", "--tags", remote], `cannot list the tags of '${remote}'`));

  const tags: Tag[] = [];
  const drafts: string[] = [];
  const problems: Problem[] = [];
  for (const file of manifests) {
    const service = file.slice(dir.length + 1).split("/")[0];
    let doc: any;
    try {
      doc = parseYaml(blob(sha, file) ?? "");
    } catch (err) {
      problems.push({ service, message: `${file} is not readable YAML: ${String((err as Error).message).split("\n")[0]}` });
      continue;
    }
    const isClient = file.endsWith("/client.yaml");
    // A client without a version is not released, and owes nothing.
    if (isClient && (doc?.version === undefined || doc?.version === null)) continue;
    if (!isClient && doc?.status === "draft") {
      drafts.push(service);
      continue;
    }
    const kind = isClient ? { kind: "client" as const } : {};
    const version = doc?.version;
    if (typeof version !== "string" || !parseSemver(version) || version.startsWith("v")) {
      problems.push({
        service,
        message:
          version === undefined || version === null
            ? `${file} has no version`
            : `${file}: version ${JSON.stringify(version)} is not a semantic version (1.2.3)`,
      });
      continue;
    }
    const tag = `${service}/v${version}`;
    if (released.has(tag)) {
      tags.push({ service, ...kind, version, tag, state: "exists" });
      continue;
    }
    if (opts.dryRun) {
      tags.push({ service, ...kind, version, tag, state: "owed" });
      continue;
    }
    // A tag this clone has and the remote has not: it is pushed as it is
    // when it names this commit, and never moved when it names another.
    const here = local.get(tag);
    if (here !== undefined && here !== sha) {
      problems.push({
        service,
        message: `a tag ${tag} in this clone names ${here.slice(0, 7)}, not ${sha.slice(0, 7)}, and '${remote}' has none - delete it, or release from that commit`,
      });
      continue;
    }
    if (here === undefined) gitOrExit(["tag", tag, sha], `cannot create the tag ${tag}`);
    if (opts.push) gitOrExit(["push", "--quiet", remote!, `refs/tags/${tag}`], `cannot push the tag ${tag} to '${remote}'`);
    tags.push({ service, ...kind, version, tag, state: "created" });
  }

  const count = (state: State) => tags.filter((t) => t.state === state).length;
  if (opts.format === "json") {
    console.log(JSON.stringify({ ref: opts.ref, sha, remote, dry_run: opts.dryRun, pushed: opts.push && !opts.dryRun, tags, drafts, problems }, null, 2));
  } else {
    const at = sha.slice(0, 7);
    for (const t of tags) {
      if (t.state === "exists") console.log(`already released: ${t.tag}`);
      else if (t.state === "owed") console.log(`would release: ${t.tag} at ${at}`);
      else console.log(`released: ${t.tag} at ${at}${opts.push ? `, pushed to ${remote}` : " (in this clone; --push sends it)"}`);
    }
    for (const service of drafts) console.log(`draft, not released: ${service}`);
    for (const p of problems) console.error(`not released: ${p.service}: ${p.message}`);
    const made = opts.dryRun ? `${count("owed")} to release` : `${count("created")} released`;
    const rest = [`${count("exists")} already released`, ...(drafts.length ? [`${drafts.length} draft`] : []), ...(problems.length ? [`${problems.length} could not be`] : [])];
    console.log(`${USAGE}: ${made}, ${rest.join(", ")}`);
  }
  return problems.length ? 1 : 0;
}

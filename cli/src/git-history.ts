/** A suite's release history, read from git in a handful of calls
 * however many services and releases it has.
 *
 * The catalog shows, for every release tag of every service, its date,
 * its commits and what each artifact changed. Asking git one question
 * at a time costs several processes per tag: tens of thousands for a
 * few hundred services. Here the tags, the commit graph and the commits
 * that touch the specs are each read once, and the files as they stood
 * at a tag come from `git cat-file --batch`, many to a process.
 *
 * Every read degrades to "no history" in a checkout without tags or
 * without git, as the catalog must still build there. */

import { spawnSync } from "node:child_process";
import path from "node:path";

export interface Release {
  version: string;
  tag: string;
  /** The commit the tag names; null when it names something else. */
  sha: string | null;
  /** The commit's date, YYYY-MM-DD. */
  date: string | null;
  /** Subjects of the commits under the service's specs since the release before, newest first. */
  commits: string[];
}

export interface ServiceHistory {
  /** Oldest first. */
  releases: Release[];
  /** Subjects of the commits since the newest release. */
  unreleased: string[];
}

const BIG = 1 << 30;

function git(args: string[], input?: string): Buffer | null {
  const res = spawnSync("git", ["-c", "core.quotePath=false", ...args], { input, maxBuffer: BIG });
  return res.error || res.status !== 0 ? null : res.stdout;
}

/** Version order: numeric part by numeric part, the shorter first. */
function byVersion(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

/** `git cat-file --batch` output for the names asked, in order: the
 * text of each, or null where the name is not a file at that ref. */
export function parseBatch(out: Buffer, count: number): (string | null)[] {
  const texts: (string | null)[] = [];
  let at = 0;
  while (texts.length < count && at < out.length) {
    const end = out.indexOf(10, at);
    if (end < 0) break;
    const header = out.toString("utf-8", at, end);
    at = end + 1;
    const found = /^[0-9a-f]{40,64} (\w+) (\d+)$/.exec(header);
    if (!found) {
      // "<name> missing", or ambiguous: not there.
      texts.push(null);
      continue;
    }
    const size = Number(found[2]);
    texts.push(found[1] === "blob" ? out.toString("utf-8", at, at + size) : null);
    at += size + 1;
  }
  while (texts.length < count) texts.push(null);
  return texts;
}

export class GitHistory {
  /** The working directory below the top of the repository, "" at the top. */
  private prefix = "";
  /** The specs directory from the top of the repository, with its slash. */
  private root: string;
  private usable = true;

  private tags: Map<string, { version: string; tag: string; sha: string | null; date: string | null }[]> | null = null;

  // The commit graph, a commit an index.
  private index: Map<string, number> | null = null;
  private parents: number[][] = [];
  private when: number[] = [];
  /** For a commit that touches the specs and is not a merge: its subject and the services it touches. */
  private touch = new Map<number, { subject: string; services: Set<string> }>();
  private head = -1;

  // Scratch for the walks: which commits are behind the release before.
  private behind: Int32Array = new Int32Array(0);
  private seen: Int32Array = new Int32Array(0);
  private stamp = 0;
  private walkId = 0;

  private texts = new Map<string, string | null>();
  private histories = new Map<string, ServiceHistory>();

  constructor(private specsDir: string) {
    const prefix = git(["rev-parse", "--show-prefix"]);
    if (prefix === null) this.usable = false;
    else this.prefix = prefix.toString("utf-8").trim();
    this.root = this.fromTop(specsDir) + "/";
    // Specs outside the repository have no history in it.
    if (this.root.startsWith("../")) this.usable = false;
  }

  /** A path from the working directory, as it is from the top of the repository. */
  fromTop(p: string): string {
    const here = path.isAbsolute(p) ? path.relative(process.cwd(), p).split(path.sep).join("/") : p;
    return path.posix.normalize(this.prefix + here).replace(/\/$/, "");
  }

  private loadTags(): void {
    this.tags = new Map();
    if (!this.usable) return;
    const out = git([
      "for-each-ref",
      "--format=%(refname)%00%(objecttype)%00%(objectname)%00%(committerdate:short)%00%(*objecttype)%00%(*objectname)%00%(*committerdate:short)",
      "refs/tags",
    ]);
    if (out === null) return;
    const found: { name: string; parts: number[]; version: string; tag: string; sha: string | null; date: string | null }[] = [];
    for (const line of out.toString("utf-8").split("\n")) {
      if (!line) continue;
      const [ref, type, sha, date, peeledType, peeled, peeledDate] = line.split("\0");
      const tag = ref.slice("refs/tags/".length);
      const cut = tag.lastIndexOf("/v");
      if (cut <= 0) continue;
      const version = tag.slice(cut + 2);
      const parts = version.split(".");
      if (!parts.every((p) => /^\d+$/.test(p))) continue;
      const commit = type === "commit" ? [sha, date] : peeledType === "commit" ? [peeled, peeledDate] : [null, null];
      found.push({ name: tag.slice(0, cut), parts: parts.map(Number), version, tag, sha: commit[0], date: commit[1] || null });
    }
    found.sort((a, b) => byVersion(a.parts, b.parts));
    for (const { name, version, tag, sha, date } of found) {
      if (!this.tags.has(name)) this.tags.set(name, []);
      this.tags.get(name)!.push({ version, tag, sha, date });
    }
  }

  /** [version, tag] of a service's release tags, oldest first. */
  releaseTags(name: string): [string, string][] {
    if (!this.tags) this.loadTags();
    return (this.tags!.get(name) ?? []).map((r) => [r.version, r.tag]);
  }

  private loadGraph(): void {
    this.index = new Map();
    if (!this.usable) return;
    const tips = ["HEAD", "--tags"];
    const graph = git(["log", "--format=%H %ct %P", ...tips]);
    if (graph === null) return;
    const lines = graph.toString("utf-8").split("\n").filter(Boolean);
    lines.forEach((line, i) => this.index!.set(line.slice(0, line.indexOf(" ")), i));
    for (const line of lines) {
      const [, when, ...parents] = line.split(" ");
      this.when.push(Number(when));
      // A shallow clone names parents it does not hold.
      this.parents.push(parents.map((p) => this.index!.get(p)).filter((p): p is number => p !== undefined));
    }
    const head = git(["rev-parse", "--verify", "-q", "HEAD^{commit}"]);
    this.head = head === null ? -1 : this.index.get(head.toString("utf-8").trim()) ?? -1;
    this.behind = new Int32Array(lines.length);
    this.seen = new Int32Array(lines.length);

    const touched = git(["log", "--no-merges", "--full-history", "--format=%x01%H%x00%s", "--name-only", ...tips, "--", this.specsDir]);
    if (touched === null) return;
    for (const block of touched.toString("utf-8").split("\x01")) {
      if (!block) continue;
      const [first, ...names] = block.split("\n");
      const [sha, subject] = first.split("\0");
      const at = this.index.get(sha);
      if (at === undefined) continue;
      const services = new Set<string>();
      for (const name of names) {
        if (!name.startsWith(this.root)) continue;
        const rest = name.slice(this.root.length);
        const slash = rest.indexOf("/");
        if (slash > 0) services.add(rest.slice(0, slash));
      }
      if (services.size) this.touch.set(at, { subject, services });
    }
  }

  /** The commits reachable from `tip` and not behind the release
   * before, in the order `git log` gives them (newest first by commit
   * date, as met). Returns the subjects of those that touch the
   * service, and whether `older` was met on the way: if it was, every
   * commit walked joins the ones behind, ready for the next release. */
  private walk(tip: number, older: number, name: string): { subjects: string[]; ancestral: boolean } {
    const { behind, seen, parents, when } = this;
    const id = ++this.walkId;
    const stamp = this.stamp;
    const subjects: string[] = [];
    const walked: number[] = [];
    let ancestral = older < 0 || tip === older;
    // A heap on (date, newest first; then first met).
    const heap: number[] = [];
    const order: number[] = [];
    let counter = 0;
    const before = (a: number, b: number): boolean => when[heap[a]] > when[heap[b]] || (when[heap[a]] === when[heap[b]] && order[a] < order[b]);
    const swap = (a: number, b: number): void => {
      [heap[a], heap[b]] = [heap[b], heap[a]];
      [order[a], order[b]] = [order[b], order[a]];
    };
    const push = (commit: number): void => {
      seen[commit] = id;
      heap.push(commit);
      order.push(counter++);
      let i = heap.length - 1;
      while (i > 0) {
        const up = (i - 1) >> 1;
        if (!before(i, up)) break;
        swap(i, up);
        i = up;
      }
    };
    const pop = (): number => {
      const top = heap[0];
      const last = heap.length - 1;
      swap(0, last);
      heap.pop();
      order.pop();
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let best = i;
        if (l < heap.length && before(l, best)) best = l;
        if (r < heap.length && before(r, best)) best = r;
        if (best === i) break;
        swap(i, best);
        i = best;
      }
      return top;
    };
    if (behind[tip] !== stamp) push(tip);
    while (heap.length) {
      const commit = pop();
      walked.push(commit);
      const touched = this.touch.get(commit);
      if (touched?.services.has(name)) subjects.push(touched.subject);
      for (const p of parents[commit]) {
        if (p === older) ancestral = true;
        if (behind[p] !== stamp && seen[p] !== id) push(p);
      }
    }
    if (ancestral) for (const c of walked) behind[c] = stamp;
    return { subjects, ancestral };
  }

  /** Everything `tip` reaches becomes what is behind, afresh. */
  private markBehind(tip: number): void {
    const stamp = ++this.stamp;
    const stack = [tip];
    this.behind[tip] = stamp;
    while (stack.length) {
      for (const p of this.parents[stack.pop()!]) {
        if (this.behind[p] !== stamp) {
          this.behind[p] = stamp;
          stack.push(p);
        }
      }
    }
  }

  /** A service's releases with their commits, and what is unreleased. */
  service(name: string): ServiceHistory {
    const known = this.histories.get(name);
    if (known) return known;
    if (!this.tags) this.loadTags();
    const tags = this.tags!.get(name) ?? [];
    const out: ServiceHistory = { releases: [], unreleased: [] };
    if (tags.length) {
      if (!this.index) this.loadGraph();
      this.stamp += 1;
      let older = -1;
      for (const r of tags) {
        const tip = r.sha === null ? undefined : this.index!.get(r.sha);
        let commits: string[] = [];
        if (tip !== undefined) {
          const { subjects, ancestral } = this.walk(tip, older, name);
          commits = subjects;
          if (!ancestral) this.markBehind(tip);
          older = tip;
        }
        out.releases.push({ ...r, commits });
      }
      if (this.head >= 0 && older >= 0) out.unreleased = this.walk(this.head, older, name).subjects;
    }
    this.histories.set(name, out);
    return out;
  }

  /** Read these `<ref>:<path from the top>` names now, in as few
   * processes as it takes, so that `text` has them. */
  prefetch(names: string[]): void {
    const wanted = [...new Set(names)].filter((n) => !this.texts.has(n));
    if (!this.usable) {
      for (const n of wanted) this.texts.set(n, null);
      return;
    }
    const CHUNK = 4000;
    for (let i = 0; i < wanted.length; i += CHUNK) {
      const chunk = wanted.slice(i, i + CHUNK);
      const out = git(["cat-file", "--batch"], chunk.map((n) => n + "\n").join(""));
      const texts = out === null ? chunk.map(() => null) : parseBatch(out, chunk.length);
      chunk.forEach((n, k) => this.texts.set(n, texts[k]));
    }
  }

  /** A file as a ref held it, null where it did not. `file` is from the working directory. */
  text(ref: string, file: string): string | null {
    const name = this.name(ref, file);
    if (!this.texts.has(name)) this.prefetch([name]);
    return this.texts.get(name) ?? null;
  }

  /** The name `prefetch` takes for a file at a ref. */
  name(ref: string, file: string): string {
    return `${ref}:${this.fromTop(file)}`;
  }

  /** Let go of the file texts read so far. */
  forget(): void {
    this.texts.clear();
  }
}

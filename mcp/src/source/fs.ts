import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { reasonOf, UnreadableLog } from "../unreadable.js";
import {
  ArtifactMissingError,
  Manifest,
  Pin,
  PinnedRelease,
  pinnedNote,
  pinnedReleases,
  ServiceEntry,
  Serving,
  SpecSource,
  withoutCredentials,
} from "./types.js";

/** One git command's output, or null where git, the repository or the
 * answer is missing: what is served is still said, with less. */
function git(dir: string, ...args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile("git", ["-C", dir, ...args], { timeout: 5000, windowsHide: true }, (err, stdout) => {
      resolve(err ? null : String(stdout).trim() || null);
    });
  });
}

export class FsSpecSource implements SpecSource {
  /** Parsed manifests keyed by path, reused while the file's mtime and
   * size are unchanged: edits still show up on the next call, but an
   * untouched suite is not re-parsed on every tool call. */
  private readonly manifestCache = new Map<string, { mtimeMs: number; size: number; manifest: Manifest }>();

  /** File text keyed by path, reused the same way. */
  private readonly textCache = new Map<string, { mtimeMs: number; size: number; text: string }>();

  /** What the loaders returned in this tool call: a tool asks for the
   * services several times over, and the tree is scanned once. Kept
   * only while a call is running, and never for long. */
  private readonly call = new Map<string, { at: number; got: Promise<unknown> }>();
  private running = 0;

  readonly unreadable = new UnreadableLog();

  constructor(
    private readonly rawSpecsDir: string | undefined,
    /** The lock a fetch was made from, where it is not beside `.contracts/`. */
    private readonly lockFile?: string,
  ) {}

  begin(): void {
    if (this.running === 0) this.call.clear();
    this.running += 1;
  }

  end(): void {
    this.running = Math.max(0, this.running - 1);
    if (this.running === 0) this.call.clear();
  }

  private once<T>(what: string, load: () => Promise<T>): Promise<T> {
    if (this.running === 0) return load();
    const kept = this.call.get(what);
    if (kept && Date.now() - kept.at < 2000) return kept.got as Promise<T>;
    const got = load();
    // A failure is not kept: the next ask tries again.
    got.catch(() => this.call.delete(what));
    this.call.set(what, { at: Date.now(), got });
    return got;
  }

  private async specsDir(): Promise<string> {
    if (!this.rawSpecsDir) {
      throw new Error(
        "SPECS_DIR is not set. Set it to the suite to serve: a " +
          "repository's .mcp.json does, as `specs` in a spec repo.",
      );
    }
    const root = path.resolve(this.rawSpecsDir);
    const stat = await fs.stat(root).catch(() => null);
    if (!stat?.isDirectory()) {
      // A pin that has not been fetched: say what makes the directory.
      const lock = await this.lock(root);
      if (lock) {
        throw new Error(
          `SPECS_DIR does not exist: ${root} - this repository is pinned to ${pinnedReleases(lock)}; ` +
            `run \`sysspec fetch\` to check ${lock.several ? "those releases" : "that release"} out there`,
        );
      }
      throw new Error(`SPECS_DIR does not exist: ${root}`);
    }
    return root;
  }

  /** The lock this tree is the fetch of: the one named, or the
   * `contracts.lock` beside a `.contracts/` directory the specs are in. */
  private async lock(root: string): Promise<Pin | null> {
    const fetched = path.dirname(root);
    const file = this.lockFile
      ? path.resolve(this.lockFile)
      : path.basename(fetched) === ".contracts"
        ? path.join(path.dirname(fetched), "contracts.lock")
        : null;
    if (file === null) return null;
    let doc: Record<string, unknown>;
    try {
      doc = (parse(await fs.readFile(file, "utf-8")) ?? {}) as Record<string, unknown>;
    } catch {
      return null; // no lock, or not YAML: `sysspec pin --check` says so
    }
    const release = (entry: unknown): PinnedRelease | null => {
      const of = (entry ?? {}) as Record<string, unknown>;
      const m = /^([a-z0-9][a-z0-9-]*)\/v(.+)$/.exec(String(of.version ?? ""));
      const commit = String(of.sha ?? "");
      if (!m || !/^[a-f0-9]{40}$/.test(commit)) return null;
      return { name: m[1], version: m[2], release: `${m[1]}/v${m[2]}`, commit };
    };
    const client = typeof doc.client === "string" && doc.client ? doc.client : null;
    // One pin, or a list of them: a client's own and each service it uses.
    const several = Array.isArray(doc.pins) ? doc.pins.map(release) : null;
    if (several?.some((p) => p === null)) return null;
    const first = several ? several.find((p) => p!.name !== client) : release(doc);
    if (!first) return null;
    return {
      service: first.name,
      version: first.version,
      release: first.release,
      commit: first.commit,
      ...(typeof doc.repo === "string" && doc.repo ? { repository: withoutCredentials(doc.repo) } : {}),
      ...(client ? { client } : {}),
      ...(several ? { several: several as PinnedRelease[] } : {}),
    };
  }

  pinned(): Promise<Pin | null> {
    return this.once("pinned", async () => {
      if (!this.rawSpecsDir) return null;
      const root = path.resolve(this.rawSpecsDir);
      const pin = await this.lock(root);
      if (!pin) return null;
      if (pin.several) {
        // Several commits make no one checkout: the fetch records what it laid out.
        const record = await fs.readFile(path.join(path.dirname(root), "pins.json"), "utf-8").then(
          (t) => JSON.parse(t) as { pins?: { name?: unknown; version?: unknown; sha?: unknown }[] },
          () => null,
        );
        const key = (rows: { name: unknown; version: unknown; sha: unknown }[]) =>
          rows.map((r) => `${r.name}/v${r.version}@${r.sha}`).sort().join(" ");
        const pinned = key(pin.several.map((p) => ({ name: p.name, version: p.version, sha: p.commit })));
        const fetched = Array.isArray(record?.pins) ? key(record.pins.map((p) => ({ name: p.name, version: p.version, sha: p.sha }))) : null;
        if (fetched === pinned) return pin;
        return {
          ...pin,
          stale:
            fetched === null
              ? "What is fetched could not be checked against the pins: run `sysspec fetch`."
              : "What is fetched is not what the lock pins now: run `sysspec fetch`.",
        };
      }
      // A fetch is a checkout of the pinned commit, detached: HEAD is the sha.
      const head = await fs.readFile(path.join(path.dirname(root), ".git", "HEAD"), "utf-8").then(
        (t) => t.trim(),
        () => null,
      );
      if (head === pin.commit) return pin;
      return {
        ...pin,
        stale:
          head && /^[a-f0-9]{40}$/.test(head)
            ? `What is fetched is commit ${head.slice(0, 12)}, not the pinned one: run \`sysspec fetch\`.`
            : "What is fetched could not be checked against the pin: run `sysspec fetch`.",
      };
    });
  }

  async serving(): Promise<Serving> {
    const pin = await this.pinned();
    if (pin?.several) {
      return {
        view: "pin",
        ...(pin.repository ? { repository: pin.repository } : {}),
        ...(pin.client ? { client: pin.client } : {}),
        pins: pin.several,
        ...(pin.stale ? { stale: pin.stale } : {}),
        note: pinnedNote(pin),
      };
    }
    if (pin) return { view: "pin", ...pin, note: pinnedNote(pin) };
    const root = await this.specsDir();
    const [commit, branch, tag, remote, changed] = await Promise.all([
      git(root, "rev-parse", "HEAD"),
      git(root, "symbolic-ref", "--short", "-q", "HEAD"),
      git(root, "describe", "--tags", "--exact-match", "HEAD"),
      git(root, "remote", "get-url", "origin"),
      git(root, "status", "--porcelain", "--", "."),
    ]);
    return {
      view: "suite",
      specs_dir: root,
      ...(remote ? { repository: withoutCredentials(remote) } : {}),
      ...(commit ? { commit } : {}),
      ...((branch ?? tag) ? { ref: (branch ?? tag)! } : {}),
      ...(commit && changed ? { uncommitted_changes: true as const } : {}),
      note: commit
        ? "The files under specs_dir as they are now: an edit shows on the next call."
        : "The files under specs_dir as they are now. They are not in a git repository, so there is no commit to name.",
    };
  }

  /** The directories under the specs root, sorted: a service, a client
   * or an external system each. Listed once for a call, whichever of
   * them the tool asks for. */
  private directories(): Promise<string[]> {
    return this.once("directories", async () =>
      (await fs.readdir(await this.specsDir(), { withFileTypes: true }))
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort(),
    );
  }

  loadServices(): Promise<Map<string, ServiceEntry>> {
    return this.once("services", () => this.scanServices());
  }

  private async scanServices(): Promise<Map<string, ServiceEntry>> {
    const root = await this.specsDir();
    const services = new Map<string, ServiceEntry>();
    const entries = await this.directories();
    this.unreadable.clear((p) => p.endsWith("/service.yaml"));
    for (const dir of entries) {
      const manifestPath = path.join(root, dir, "service.yaml");
      const stat = await fs.stat(manifestPath).catch(() => null);
      if (!stat?.isFile()) continue;
      let manifest: Manifest;
      const cached = this.manifestCache.get(manifestPath);
      if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
        manifest = cached.manifest;
      } else {
        let text: string;
        try {
          text = await fs.readFile(manifestPath, "utf-8");
        } catch {
          continue;
        }
        // A manifest that is not YAML is left out and named: the other
        // services still answer.
        try {
          manifest = (parse(text) ?? {}) as Manifest;
        } catch (err) {
          this.unreadable.set(`${dir}/service.yaml`, reasonOf(err));
          continue;
        }
        if (typeof manifest !== "object" || Array.isArray(manifest)) {
          this.unreadable.set(`${dir}/service.yaml`, "not a YAML mapping");
          continue;
        }
        this.manifestCache.set(manifestPath, { mtimeMs: stat.mtimeMs, size: stat.size, manifest });
      }
      const name = manifest.name || dir;
      // Two directories with one name: the tools could answer for only
      // one of them, and would not say which. The first keeps the name
      // and the second is named as left out.
      const taken = services.get(name);
      if (taken) {
        this.unreadable.set(
          `${dir}/service.yaml`,
          `declares the name ${JSON.stringify(name)}, which ${taken.dir}/service.yaml already has - a service's name is its own`,
        );
        continue;
      }
      services.set(name, { name, dir, manifest });
    }
    // A directory that holds no service is nearly always the wrong
    // directory, and an empty answer would read as an empty system.
    if (services.size === 0 && this.unreadable.list().length === 0) {
      const nested = await fs.stat(path.join(root, "specs")).catch(() => null);
      throw new Error(
        `No service found in ${root}: SPECS_DIR names the directory that holds one folder per service, ` +
          "each with a service.yaml" +
          (nested?.isDirectory() ? ` - here that looks like ${path.join(root, "specs")}.` : "."),
      );
    }
    return services;
  }

  loadSystem(): Promise<Record<string, unknown> | null> {
    return this.once("system", () => this.suiteFile("system.yaml"));
  }

  loadTeams(): Promise<Record<string, unknown> | null> {
    return this.once("teams", () => this.suiteFile("teams.yaml"));
  }

  loadDomains(): Promise<Record<string, unknown> | null> {
    return this.once("domains", () => this.suiteFile("domains.yaml"));
  }

  loadConcepts(): Promise<Map<string, Record<string, unknown>>> {
    return this.once("concepts", () => this.scanConcepts());
  }

  private async scanConcepts(): Promise<Map<string, Record<string, unknown>>> {
    const dir = path.join(await this.specsDir(), "concepts");
    const out = new Map<string, Record<string, unknown>>();
    let names: string[];
    try {
      names = (await fs.readdir(dir)).filter((n) => /\.ya?ml$/.test(n)).sort();
    } catch {
      return out; // no concepts directory
    }
    this.unreadable.clear((p) => p.startsWith("concepts/"));
    for (const name of names) {
      try {
        const doc = parse(await fs.readFile(path.join(dir, name), "utf-8"));
        if (doc && typeof doc === "object") out.set(name.replace(/\.ya?ml$/, ""), doc as Record<string, unknown>);
      } catch (err) {
        // The tools answer without it, and say so.
        this.unreadable.set(`concepts/${name}`, reasonOf(err));
      }
    }
    return out;
  }

  loadClients(): Promise<Record<string, unknown>[]> {
    return this.once("clients", () => this.scanClients());
  }

  private async scanClients(): Promise<Record<string, unknown>[]> {
    const root = await this.specsDir();
    const out: Record<string, unknown>[] = [];
    const dirs = await this.directories();
    this.unreadable.clear((p) => p.endsWith("/client.yaml"));
    for (const dir of dirs) {
      let text: string;
      try {
        text = await fs.readFile(path.join(root, dir, "client.yaml"), "utf-8");
      } catch {
        continue;
      }
      let doc: unknown;
      try {
        doc = parse(text);
      } catch (err) {
        this.unreadable.set(`${dir}/client.yaml`, reasonOf(err));
        continue;
      }
      if (!doc || typeof doc !== "object") continue;
      // Its journeys' feature files, by the path the manifest lists them at.
      const files: Record<string, string> = {};
      const journeys = (doc as Record<string, unknown>).journeys;
      for (const j of Array.isArray(journeys) ? journeys : []) {
        const rel = j && typeof j === "object" ? (j as Record<string, unknown>).path : null;
        if (typeof rel !== "string" || !/^features\/[^/]+\.feature$/.test(rel)) continue;
        try {
          files[rel] = await fs.readFile(path.join(root, dir, rel), "utf-8");
        } catch {
          // Listed but missing: lint manifest says so.
        }
      }
      out.push({ name: dir, ...(doc as Record<string, unknown>), journey_files: files });
    }
    return out;
  }

  loadExternals(): Promise<Record<string, unknown>[]> {
    return this.once("externals", () => this.scanExternals());
  }

  private async scanExternals(): Promise<Record<string, unknown>[]> {
    const root = await this.specsDir();
    const out: Record<string, unknown>[] = [];
    const dirs = await this.directories();
    this.unreadable.clear((p) => p.endsWith("/external.yaml"));
    for (const dir of dirs) {
      let text: string;
      try {
        text = await fs.readFile(path.join(root, dir, "external.yaml"), "utf-8");
      } catch {
        continue;
      }
      try {
        const doc = parse(text);
        if (doc && typeof doc === "object") out.push({ name: dir, ...(doc as Record<string, unknown>) });
      } catch (err) {
        this.unreadable.set(`${dir}/external.yaml`, reasonOf(err));
      }
    }
    return out;
  }

  /** A suite-level YAML file beside the services, or null without one. */
  private async suiteFile(name: string): Promise<Record<string, unknown> | null> {
    const root = await this.specsDir();
    let text: string;
    try {
      text = await fs.readFile(path.join(root, name), "utf-8");
    } catch {
      return null;
    }
    // A suite file that is not YAML reads as absent, and is named: a
    // broken teams.yaml must not stop get_service answering.
    try {
      const doc = (parse(text) ?? null) as Record<string, unknown> | null;
      this.unreadable.set(name, null);
      return doc;
    } catch (err) {
      this.unreadable.set(name, reasonOf(err));
      return null;
    }
  }

  async readFile(service: ServiceEntry, relPath: string): Promise<string> {
    const root = await this.specsDir();
    const serviceRoot = path.join(root, service.dir);
    const candidate = path.resolve(serviceRoot, relPath);
    const rel = path.relative(path.resolve(serviceRoot), candidate);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new Error(`Refusing to read outside ${service.name}: ${relPath}`);
    }
    try {
      // Read again only when the file has changed: an edit shows up on
      // the next call, and a search does not read the whole suite twice.
      const stat = await fs.stat(candidate);
      const cached = this.textCache.get(candidate);
      if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.text;
      const text = await fs.readFile(candidate, "utf-8");
      if (this.textCache.size >= 20_000) this.textCache.clear();
      this.textCache.set(candidate, { mtimeMs: stat.mtimeMs, size: stat.size, text });
      return text;
    } catch {
      throw new ArtifactMissingError(`Declared but missing: ${relPath}`);
    }
  }
}

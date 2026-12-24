import { parse } from "yaml";
import { UnreadableLog } from "../unreadable.js";
import { ArtifactMissingError, Manifest, ServiceEntry, Serving, SpecSource } from "./types.js";

/** The JSON written by scripts/bundle-specs.mjs: raw file text keyed by
 * declared artifact path, per service, in sorted-directory order. Raw YAML
 * (not pre-parsed) so both sources go through the identical parse path.
 */
export interface SpecsBundle {
  services: {
    dir: string;
    manifestYaml: string;
    /** The service's declared artifacts, by path. Absent from a bundle
     * written in parts, where `part` says which part holds them. */
    files?: Record<string, string>;
    /** The part that holds this service's files (see BundlePart). */
    part?: number;
  }[];
  /** Raw text of the suite's system.yaml; absent in older bundles. */
  systemYaml?: string | null;
  /** Raw text of the suite's teams.yaml; absent in older bundles. */
  teamsYaml?: string | null;
  /** Raw text of the suite's domains.yaml; absent in older bundles. */
  domainsYaml?: string | null;
  /** Raw text of each `concepts/<domain>.yaml`, by domain; absent when
   * the suite has none, and in older bundles. */
  conceptsYaml?: Record<string, string>;
  /** Each client directory's client.yaml, and its journeys' feature
   * files by path; absent in older bundles. */
  clients?: { dir: string; manifestYaml: string; files?: Record<string, string> }[];
  /** Each external system's external.yaml, by directory; absent when
   * the suite declares none, and in older bundles. */
  externals?: { dir: string; manifestYaml: string }[];
  /** What the bundle was built from, where the build knew: absent in
   * older bundles, and where the specs were not in a git repository. */
  builtFrom?: { repository?: string; commit?: string; ref?: string; at?: string };
}

/** One part of a bundle written in parts: the files of some of its
 * services, by service directory. A large suite's bundle is megabytes,
 * and a question about one service needs one service's files: the index
 * (the bundle without its files) answers what the manifests answer, and
 * a part is read when a file in it is. */
export type BundlePart = Record<string, Record<string, string>>;

/** A bundle as an index and its parts, `size` services to a part. */
export function splitBundle(bundle: SpecsBundle, size = 20): { index: SpecsBundle; parts: BundlePart[] } {
  const parts: BundlePart[] = [];
  const services = bundle.services.map((svc, i) => {
    const part = Math.floor(i / size);
    (parts[part] ??= {})[svc.dir] = svc.files ?? {};
    return { dir: svc.dir, manifestYaml: svc.manifestYaml, part };
  });
  return { index: { ...bundle, services }, parts };
}

export class BundledSpecSource implements SpecSource {
  private readonly services = new Map<string, ServiceEntry>();
  private readonly files = new Map<string, Record<string, string>>();
  /** Where each service's files are, for those not in the bundle itself. */
  private readonly partOf = new Map<string, { part: number; dir: string; manifestYaml: string }>();
  private readonly loading = new Map<number, Promise<BundlePart>>();
  private readonly system: Record<string, unknown> | null;
  private readonly teams: Record<string, unknown> | null;
  private readonly domains: Record<string, unknown> | null;
  private readonly clients: Record<string, unknown>[];
  private readonly externals: Record<string, unknown>[];
  private readonly builtFrom: SpecsBundle["builtFrom"];
  private readonly concepts = new Map<string, Record<string, unknown>>();
  readonly unreadable = new UnreadableLog();

  constructor(
    bundle: SpecsBundle,
    /** Reads a part of a bundle written in parts. */
    private readonly loadPart?: (part: number) => Promise<BundlePart>,
  ) {
    for (const svc of bundle.services) {
      const manifest = (parse(svc.manifestYaml) ?? {}) as Manifest;
      const name = manifest.name || svc.dir;
      this.services.set(name, { name, dir: svc.dir, manifest });
      if (svc.files === undefined && svc.part !== undefined && loadPart) {
        this.partOf.set(name, { part: svc.part, dir: svc.dir, manifestYaml: svc.manifestYaml });
      } else {
        this.files.set(name, { ...svc.files, "service.yaml": svc.manifestYaml });
      }
    }
    this.system = bundle.systemYaml
      ? ((parse(bundle.systemYaml) ?? null) as Record<string, unknown> | null)
      : null;
    this.teams = bundle.teamsYaml
      ? ((parse(bundle.teamsYaml) ?? null) as Record<string, unknown> | null)
      : null;
    this.clients = (bundle.clients ?? []).flatMap((c) => {
      const doc = parse(c.manifestYaml);
      return doc && typeof doc === "object"
        ? [{ name: c.dir, ...(doc as Record<string, unknown>), journey_files: c.files ?? {} }]
        : [];
    });
    this.builtFrom = bundle.builtFrom;
    this.externals = (bundle.externals ?? []).flatMap((e) => {
      try {
        const doc = parse(e.manifestYaml);
        return doc && typeof doc === "object" ? [{ name: e.dir, ...(doc as Record<string, unknown>) }] : [];
      } catch {
        return []; // Unreadable: the lint reports it; the tools answer without it.
      }
    });
    for (const domain of Object.keys(bundle.conceptsYaml ?? {}).sort()) {
      try {
        const doc = parse(bundle.conceptsYaml![domain]);
        if (doc && typeof doc === "object") this.concepts.set(domain, doc as Record<string, unknown>);
      } catch {
        // Unreadable: the lint reports it; the tools answer without it.
      }
    }
    this.domains = bundle.domainsYaml
      ? ((parse(bundle.domainsYaml) ?? null) as Record<string, unknown> | null)
      : null;
  }

  async loadDomains(): Promise<Record<string, unknown> | null> {
    return this.domains;
  }

  async loadConcepts(): Promise<Map<string, Record<string, unknown>>> {
    return this.concepts;
  }

  async loadClients(): Promise<Record<string, unknown>[]> {
    return this.clients;
  }

  async loadExternals(): Promise<Record<string, unknown>[]> {
    return this.externals;
  }

  /** A bundle is built from a suite, never from a fetch. */
  async pinned(): Promise<null> {
    return null;
  }

  async serving(): Promise<Serving> {
    const from = this.builtFrom;
    if (!from || (!from.commit && !from.repository)) {
      return {
        view: "suite",
        note: "A bundle of the specs, built when this server was deployed. It does not record which commit it was built from.",
      };
    }
    return {
      view: "suite",
      ...(from.repository ? { repository: from.repository } : {}),
      ...(from.commit ? { commit: from.commit } : {}),
      ...(from.ref ? { ref: from.ref } : {}),
      ...(from.at ? { built_at: from.at } : {}),
      note: "A bundle of the specs at that commit, built when this server was deployed: a later change shows after the next deploy.",
    };
  }

  async loadSystem(): Promise<Record<string, unknown> | null> {
    return this.system;
  }

  async loadTeams(): Promise<Record<string, unknown> | null> {
    return this.teams;
  }

  async loadServices(): Promise<Map<string, ServiceEntry>> {
    return new Map(this.services);
  }

  /** A service's files: in the bundle, or in a part read once. A part
   * that cannot be read is asked for again by the next call. */
  private async filesOf(name: string): Promise<Record<string, string> | undefined> {
    const held = this.files.get(name);
    const where = this.partOf.get(name);
    if (held || !where) return held;
    let pending = this.loading.get(where.part);
    if (!pending) {
      pending = this.loadPart!(where.part);
      this.loading.set(where.part, pending);
      pending.catch(() => this.loading.delete(where.part));
    }
    const part = await pending;
    const files = { ...(part[where.dir] ?? {}), "service.yaml": where.manifestYaml };
    this.files.set(name, files);
    return files;
  }

  async readFile(service: ServiceEntry, relPath: string): Promise<string> {
    const text = (await this.filesOf(service.name))?.[relPath];
    if (text === undefined) {
      throw new ArtifactMissingError(`Declared but missing: ${relPath}`);
    }
    return text;
  }
}

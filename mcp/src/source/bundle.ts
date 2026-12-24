import { parse } from "yaml";
import { UnreadableLog } from "../unreadable.js";
import { ArtifactMissingError, Manifest, ServiceEntry, SpecSource } from "./types.js";

/** The JSON written by scripts/bundle-specs.mjs: raw file text keyed by
 * declared artifact path, per service, in sorted-directory order. Raw YAML
 * (not pre-parsed) so both sources go through the identical parse path.
 */
export interface SpecsBundle {
  services: {
    dir: string;
    manifestYaml: string;
    files: Record<string, string>;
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
}

export class BundledSpecSource implements SpecSource {
  private readonly services = new Map<string, ServiceEntry>();
  private readonly files = new Map<string, Record<string, string>>();
  private readonly system: Record<string, unknown> | null;
  private readonly teams: Record<string, unknown> | null;
  private readonly domains: Record<string, unknown> | null;
  private readonly clients: Record<string, unknown>[];
  private readonly concepts = new Map<string, Record<string, unknown>>();
  readonly unreadable = new UnreadableLog();

  constructor(bundle: SpecsBundle) {
    for (const svc of bundle.services) {
      const manifest = (parse(svc.manifestYaml) ?? {}) as Manifest;
      const name = manifest.name || svc.dir;
      this.services.set(name, { name, dir: svc.dir, manifest });
      this.files.set(name, { ...svc.files, "service.yaml": svc.manifestYaml });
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

  async loadSystem(): Promise<Record<string, unknown> | null> {
    return this.system;
  }

  async loadTeams(): Promise<Record<string, unknown> | null> {
    return this.teams;
  }

  async loadServices(): Promise<Map<string, ServiceEntry>> {
    return new Map(this.services);
  }

  async readFile(service: ServiceEntry, relPath: string): Promise<string> {
    const text = this.files.get(service.name)?.[relPath];
    if (text === undefined) {
      throw new ArtifactMissingError(`Declared but missing: ${relPath}`);
    }
    return text;
  }
}

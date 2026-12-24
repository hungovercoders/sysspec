/** Where the specs come from. Everything the tools read goes through this
 * interface: a filesystem tree locally (stdio / node HTTP), or a bundle
 * baked at build time (the Cloudflare Worker adapter, or anywhere else a
 * filesystem is awkward). The declared-artifact check — the primary
 * confinement guard — lives in core, which owns its error wording; a
 * source only enforces "stay inside the service directory" and "the file
 * actually exists".
 */

import { UnreadableLog } from "../unreadable.js";

export interface ArtifactMeta {
  kind: string;
  path: string;
  version?: string;
  gated?: boolean;
  summary?: string;
  [key: string]: unknown;
}

export interface Manifest {
  name?: string;
  version?: string;
  title?: string;
  domain?: string;
  owner?: string;
  summary?: string;
  produces?: string[];
  consumes?: string[];
  artifacts?: ArtifactMeta[];
  [key: string]: unknown;
}

export interface ServiceEntry {
  /** manifest.name, falling back to the directory name. */
  name: string;
  /** The directory name under the specs root. */
  dir: string;
  manifest: Manifest;
}

/** A declared artifact whose file is absent — search skips these. */
export class ArtifactMissingError extends Error {}

export interface SpecSource {
  /** The files this source could not read as YAML and answered without:
   * a malformed manifest, suite file or artifact. A tool's result names
   * them, so a reader knows the answer is short of them. */
  readonly unreadable: UnreadableLog;
  /** A tool call starts, and ends. Between the two each of the loaders
   * reads once, however many times it is asked; outside a call every
   * ask reads afresh. */
  begin?(): void;
  end?(): void;
  /** All services keyed by name, in sorted-directory order. Filesystem
   * sources re-read on every call so spec edits show up without a server
   * restart. */
  loadServices(): Promise<Map<string, ServiceEntry>>;
  /** Raw text of a file under a service's directory. `service.yaml`
   * (the manifest itself) is always readable. */
  readFile(service: ServiceEntry, relPath: string): Promise<string>;
  /** The parsed suite-level `system.yaml`, or null when there is none. */
  loadSystem(): Promise<Record<string, unknown> | null>;
  /** The parsed suite-level `teams.yaml`, or null when there is none. */
  loadTeams(): Promise<Record<string, unknown> | null>;
  /** The parsed suite-level `domains.yaml`, or null when there is none. */
  loadDomains(): Promise<Record<string, unknown> | null>;
  /** The parsed `concepts/<domain>.yaml` of every domain that has one,
   * by domain, in sorted order; empty when the suite has none. */
  loadConcepts(): Promise<Map<string, Record<string, unknown>>>;
  /** The parsed `client.yaml` of every client directory, in sorted
   * order, each with `name` falling back to its directory. */
  loadClients(): Promise<Record<string, unknown>[]>;
  /** The parsed `external.yaml` of every external system's directory,
   * in sorted order, each with `name` falling back to its directory;
   * empty when the suite declares none. */
  loadExternals(): Promise<Record<string, unknown>[]>;
}

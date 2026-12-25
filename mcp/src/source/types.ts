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
  /** The release this source is a fetch of, where it is one: a
   * repository that builds against a pin serves `.contracts/specs`,
   * which holds one service and not the suite. null for a suite. Cheap:
   * it is asked on every call. */
  pinned(): Promise<Pin | null>;
  /** What is being served, for get_system: where the specs are, and the
   * commit or release they are at. */
  serving(): Promise<Serving>;
}

/** A fetch of one service's release (`sysspec pin`, `sysspec fetch`). */
/** One release a lock pins: a service's, or a client's own. */
export interface PinnedRelease {
  name: string;
  version: string;
  /** The release tag: `<name>/v<version>`. */
  release: string;
  /** The commit the lock names for it. */
  commit: string;
}

/** What a lock pins. `service`, `version`, `release` and `commit` are
 * its one pin, or the first service's in a lock of several. */
export interface Pin {
  service: string;
  version: string;
  /** The release tag: `<service>/v<version>`. */
  release: string;
  /** The commit the lock names. */
  commit: string;
  repository?: string;
  /** The client whose journeys the fetch brings, where the lock names one. */
  client?: string;
  /** Every pin of a lock that holds several, a client's own among them. */
  several?: PinnedRelease[];
  /** Set when what is under .contracts/ is not the pinned commit. */
  stale?: string;
}

export type Serving =
  | {
      view: "suite";
      /** Where the specs are read from, for a server reading files. */
      specs_dir?: string;
      repository?: string;
      commit?: string;
      /** The branch, or the tag the commit is exactly at. */
      ref?: string;
      /** Files under the specs root differ from that commit. */
      uncommitted_changes?: true;
      /** For a bundle: when it was built. */
      built_at?: string;
      note?: string;
    }
  | ({ view: "pin"; note: string } & Pin)
  | {
      /** A lock of several pins: each release and its commit, under `pins`. */
      view: "pin";
      note: string;
      repository?: string;
      client?: string;
      pins: PinnedRelease[];
      stale?: string;
    };

/** A remote's address without anything secret: a token or a password in
 * an https URL is dropped. */
export function withoutCredentials(remote: string): string {
  return remote.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, "$1");
}

/** What a pinned view says of itself on every answer. */
export function pinnedNote(pin: Pin): string {
  if (pin.several) {
    const own = pin.several.find((p) => p.name === pin.client);
    return (
      `${pinnedReleases(pin)} only - the fetch of the releases this repository is pinned to, each at its own commit. ` +
      `It holds ${own ? `the client ${own.name} and the services it uses` : "those services"}, not the suite: ` +
      "other services, who else consumes what, teams and domains are not visible here." +
      (pin.stale ? ` ${pin.stale}` : "")
    );
  }
  return (
    `${pin.release} @ ${pin.commit.slice(0, 12)} only - the fetch of the release this repository is pinned to. ` +
    "It holds one service, not the suite: other services, who consumes what, teams and domains are not visible here." +
    (pin.stale ? ` ${pin.stale}` : "")
  );
}

/** The releases a lock pins, as a sentence names them: the one, or a
 * client's own with the services pinned beside it. */
export function pinnedReleases(pin: Pin): string {
  if (!pin.several) return pin.release;
  const own = pin.several.find((p) => p.name === pin.client);
  const services = pin.several.filter((p) => p !== own).map((p) => p.release);
  return (own ? `${own.release} with ` : "") + services.join(", ");
}

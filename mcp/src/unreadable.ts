/** Files the tools could not read as YAML. One malformed file must not
 * take down the answers about every other service, and when it does stop
 * an answer the error has to say which file: "line 1, column 7" of one of
 * fifteen hundred is no help. */

import { parse } from "yaml";

/** A file that is there and is not YAML, named. */
export class UnreadableError extends Error {
  constructor(
    readonly path: string,
    readonly reason: string,
  ) {
    super(`${path} is not readable YAML: ${reason}`);
  }
}

/** What a YAML error says, on one line, without the excerpt. */
export function reasonOf(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return text.split("\n")[0].replace(/:$/, "");
}

/** parse(), with the file named when it fails. */
export function parseNamed(text: string, path: string): unknown {
  try {
    return parse(text);
  } catch (err) {
    throw new UnreadableError(path, reasonOf(err));
  }
}

export interface Unreadable {
  path: string;
  error: string;
}

/** What a source keeps of the files it had to leave out. Manifests and
 * suite files are re-read on every call, so their entries are set and
 * cleared as they are read; an artifact's entry lasts for the call that
 * met it. */
export class UnreadableLog {
  private readonly standing = new Map<string, string>();
  private readonly passing = new Map<string, string>();

  /** A manifest or suite file: unreadable until it next reads cleanly. */
  set(path: string, error: string | null): void {
    if (error === null) this.standing.delete(path);
    else this.standing.set(path, error);
  }

  /** Forget the standing entries under a prefix, before re-reading them. */
  clear(match: (path: string) => boolean): void {
    for (const p of [...this.standing.keys()]) if (match(p)) this.standing.delete(p);
  }

  /** An artifact met while answering one call. */
  note(path: string, error: string): void {
    this.passing.set(path, error);
  }

  /** A new call: what an earlier one met is not this one's to report. */
  begin(): void {
    this.passing.clear();
  }

  list(): Unreadable[] {
    return [...this.standing, ...this.passing]
      .map(([path, error]) => ({ path, error }))
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }
}

/** A tiny hand-rolled flag parser keeps behavior (including the `--` tail
 * split done before parsing) predictable.
 */

import { deprecated, Usage } from "./util.js";

/** Flags that never take a value: they must not swallow the word after
 * them (`--allow-missing-base version` is a flag and a subcommand). */
export const PRESENCE_FLAGS = new Set([
  "allow-missing-base",
  "links-only",
  "check",
  "against-mocks",
  "microcks",
  "no-change",
  "changed",
  "sample",
  "no-mcp",
  "all",
  "protocol",
  "require-record",
  "http",
  "events",
  "data",
  "published",
  "external",
  "dry-run",
  "push",
  "all-pages",
  "keep-existing",
]);

export class Args {
  private flags = new Map<string, string | true>();
  positional: string[] = [];

  constructor(
    argv: string[],
    public usage: string,
    presence: ReadonlySet<string> = PRESENCE_FLAGS,
  ) {
    for (let i = 0; i < argv.length; i++) {
      const arg = argv[i];
      if (arg.startsWith("--")) {
        const eq = arg.indexOf("=");
        if (eq !== -1) {
          this.flags.set(arg.slice(2, eq), arg.slice(eq + 1));
        } else if (presence.has(arg.slice(2))) {
          // A presence flag takes a value only when it is spelled out as a
          // boolean (`--flag false`); any other next word is not its value.
          const next = argv[i + 1];
          if (next === "true" || next === "false") this.flags.set(arg.slice(2), argv[++i]);
          else this.flags.set(arg.slice(2), true);
        } else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
          this.flags.set(arg.slice(2), argv[++i]);
        } else {
          this.flags.set(arg.slice(2), true);
        }
      } else {
        this.positional.push(arg);
      }
    }
  }

  get(name: string, fallback: string | null = null): string | null {
    const v = this.flags.get(name);
    if (v === undefined) return fallback;
    if (v === true) throw new Usage(`${this.usage}: --${name} needs a value`);
    return v;
  }

  /** A presence flag: `--name` alone is true, as is `--name=true`. */
  bool(name: string): boolean {
    const v = this.flags.get(name);
    if (v === undefined) return false;
    if (v === true || v === "true") return true;
    if (v === "false") return false;
    throw new Usage(`${this.usage}: --${name} takes no value, got '${v}'`);
  }

  require(name: string): string {
    const v = this.get(name);
    if (v === null) throw new Usage(`${this.usage}: --${name} is required`);
    return v;
  }

  int(name: string, fallback: number): number {
    const v = this.get(name);
    if (v === null) return fallback;
    const n = parseInt(v, 10);
    if (Number.isNaN(n)) throw new Usage(`${this.usage}: --${name} needs an integer, got '${v}'`);
    return n;
  }

  /** A bare `--flag`, carrying no value. */
  has(name: string): boolean {
    const v = this.flags.get(name);
    if (v === undefined) return false;
    if (v !== true) throw new Usage(`${this.usage}: --${name} takes no value`);
    return true;
  }

  /** Whether the flag was given at all, with a value or without. */
  given(name: string): boolean {
    return this.flags.has(name);
  }

  /** A flag that has a new name: the old spelling is read as the new
   * one, with a warning, so a script written against it still runs. */
  renamed(old: string, now: string): void {
    const value = this.flags.get(old);
    if (value === undefined) return;
    if (this.flags.has(now)) throw new Usage(`${this.usage}: --${old} is the old spelling of --${now} - pass --${now} alone`);
    deprecated(`--${old}`, `--${now}`, this.usage);
    this.flags.set(now, value);
    this.flags.delete(old);
  }

  /** A typo'd flag must not silently fall back to a default. */
  only(...names: string[]): void {
    for (const name of this.flags.keys()) {
      if (!names.includes(name)) throw new Usage(`${this.usage}: unknown flag --${name}`);
    }
  }
}

/** What one call may ask of the server, whoever makes it.
 *
 * The tools only read, so an open endpoint cannot be made to change
 * anything. It can be made to work: a body of megabytes, a query of
 * twenty thousand words, an answer that echoes them. Each of these is
 * bounded here, in the server, so that the bound holds wherever it is
 * hosted and whatever is in front of it.
 */
export const LIMITS = {
  /** An HTTP request body, in bytes. */
  bodyBytes: 1024 * 1024,
  /** JSON-RPC messages in one HTTP request. */
  batch: 16,
  /** A string argument, in characters: a name, a path, an address, a
   * query. An argument that is refused is often said back, so this is
   * also the most of a caller's own words an answer repeats. */
  argumentChars: 500,
  /** The different words of search_specs' query. */
  queryTerms: 32,
  /** validate_payload's payload, as JSON, in bytes. */
  payloadBytes: 256 * 1024,
  /** One answer, in bytes. */
  answerBytes: 1024 * 1024,
  /** One call, in milliseconds, where a call can be stopped part way. */
  callMs: 5_000,
} as const;

/** How long a call has left. It is checked between steps - a file, a
 * service - and so stops a call that is taking long, not a single step
 * of one. */
export class Budget {
  private readonly started = Date.now();
  constructor(
    private readonly tool: string,
    private readonly ms: number = LIMITS.callMs,
  ) {}

  /** Throws when the call has taken longer than it may. */
  check(): void {
    if (Date.now() - this.started > this.ms) {
      throw new Error(
        `${this.tool} was stopped after ${this.ms / 1000} seconds, the most one call may take. ` +
          "Ask for less: narrow it to a service or a kind, or use a shorter query.",
      );
    }
  }
}

const encoder = new TextEncoder();

/** The size of a string as it is sent. */
export function bytes(text: string): number {
  // UTF-8 is at most three bytes a UTF-16 unit: most answers need no count.
  return text.length * 3 <= LIMITS.answerBytes ? text.length : encoder.encode(text).length;
}

/** What a request that is over a limit is told, on either transport. */
export const REFUSALS = {
  body: (most: number) => `The request body is more than ${most} bytes, the most this server reads.`,
  batch: (held: number) =>
    `The request holds ${held} messages, and the most one request may hold is ${LIMITS.batch}.`,
  /** perMinute is null where the host counts and does not say its limit. */
  rate: (perMinute: number | null, wait: number) =>
    `Too many requests${perMinute ? `: ${perMinute} a minute is the limit` : ""}. Try again in ${wait} seconds.`,
  notJson: "The request body is not JSON.",
};

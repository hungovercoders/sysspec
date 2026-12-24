/**
 * The tools with no server: the same functions the MCP server registers,
 * over a bundled spec tree, as one call(name, args). It has no Node
 * dependency, so a page can run it - the catalog's "Ask these specs"
 * explorer does, which is why what a reader sees there is exactly what
 * an agent is served.
 */
import { getConcept, listConcepts } from "./concepts.js";
import { getDataContract, getOperation, impact, validatePayload } from "./contracts.js";
import { listChannels, listOperations } from "./indexes.js";
import {
  getAcceptanceCriteria,
  getArtifact,
  getMessageSchema,
  getService,
  getSystem,
  getTeam,
  listServices,
  restOf,
  listClients,
  getClient,
  listDomains,
  getDomain,
  listTeams,
  searchSpecs,
  traceChannel,
} from "./core.js";
import { BundledSpecSource, splitBundle, type BundlePart, type SpecsBundle } from "./source/bundle.js";

export { splitBundle };
export type { BundlePart, SpecsBundle };

type Args = Record<string, any>;

/** What a call came to: the tool's result, or the message it refused with
 * - the two shapes an MCP client is handed. */
export type ToolOutcome =
  | { ok: true; result: unknown; /** What a list cut short left out, and how to get it. */ rest?: Record<string, unknown> }
  | { ok: false; error: string };

export const TOOL_NAMES = [
  "get_system",
  "list_services",
  "get_service",
  "list_clients",
  "get_client",
  "list_domains",
  "get_domain",
  "list_concepts",
  "get_concept",
  "list_channels",
  "list_operations",
  "list_teams",
  "get_team",
  "get_artifact",
  "get_message_schema",
  "get_acceptance_criteria",
  "trace_channel",
  "search_specs",
  "get_operation",
  "get_data_contract",
  "impact",
  "validate_payload",
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

/** An argument left empty in a form is an argument not passed. */
function given(args: Args): Args {
  const out: Args = {};
  for (const [k, v] of Object.entries(args ?? {})) {
    if (v !== undefined && v !== null && v !== "") out[k] = v;
  }
  return out;
}

/** The tools over a bundle: whole, or its index with `loadPart` to read
 * a part when a call needs a file in it (see splitBundle). */
export function createTools(
  bundle: SpecsBundle,
  loadPart?: (part: number) => Promise<BundlePart>,
): {
  names: readonly ToolName[];
  call: (name: string, args?: Args) => Promise<ToolOutcome>;
} {
  const source = new BundledSpecSource(bundle, loadPart);
  const table: Record<ToolName, (a: Args) => Promise<unknown>> = {
    get_system: () => getSystem(source),
    list_services: (a) => listServices(source, a as any),
    get_service: (a) => getService(source, a.name),
    list_clients: () => listClients(source),
    get_client: (a) => getClient(source, a.name, a.journey ?? null),
    list_domains: () => listDomains(source),
    get_domain: (a) => getDomain(source, a.name),
    list_concepts: (a) => listConcepts(source, a.domain ?? null),
    get_concept: (a) => getConcept(source, a.concept),
    list_channels: (a) => listChannels(source, a as any),
    list_operations: (a) => listOperations(source, a as any),
    list_teams: () => listTeams(source),
    get_team: (a) => getTeam(source, a.name),
    get_artifact: (a) => getArtifact(source, a as any),
    get_message_schema: (a) => getMessageSchema(source, a.service, a.message, a.path),
    get_acceptance_criteria: (a) => getAcceptanceCriteria(source, a as any),
    trace_channel: (a) => traceChannel(source, a.address),
    search_specs: (a) => searchSpecs(source, a as any),
    get_operation: (a) => getOperation(source, a as any),
    get_data_contract: (a) => getDataContract(source, a as any),
    impact: (a) => impact(source, a as any),
    validate_payload: (a) => validatePayload(source, a as any),
  };
  return {
    names: TOOL_NAMES,
    async call(name, args = {}) {
      const fn = table[name as ToolName];
      if (!fn) return { ok: false, error: `No tool ${name}. Known: ${TOOL_NAMES.join(", ")}` };
      try {
        const result = await fn(given(args));
        const rest = restOf(result);
        return rest ? { ok: true, result, rest } : { ok: true, result };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  };
}

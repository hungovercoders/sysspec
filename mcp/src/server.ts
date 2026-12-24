import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import pkg from "../package.json" with { type: "json" };
import { getConcept, listConcepts } from "./concepts.js";
import { getDataContract, getOperation, impact, validatePayload } from "./contracts.js";
import { listChannels, listOperations } from "./indexes.js";
import {
  DEFAULT_MAX_BYTES,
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
  SEARCH_KINDS,
  traceChannel,
} from "./core.js";
import { Pin, pinnedNote, SpecSource } from "./source/types.js";
import { Unreadable } from "./unreadable.js";

type ToolResult = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
};

/** The result, and with it the files that could not be read as YAML and
 * were answered without: one malformed file is named, it does not take
 * the other services' answers down with it. */
// Answers are JSON on one line: a model reads it as well, and the
// indentation was a sixth of a large answer.
function ok(result: unknown, unreadable: Unreadable[]): ToolResult {
  // A list that was cut short says so in a block of its own, after it.
  const rest = restOf(result);
  const after = rest ? [{ type: "text" as const, text: JSON.stringify(rest) }] : [];
  if (unreadable.length === 0) return { content: [{ type: "text", text: JSON.stringify(result) }, ...after] };
  const note =
    "These files could not be read or used, so this answer is without them. " +
    "Fix them, or run `sysspec lint manifest`, which reports each.";
  if (result !== null && typeof result === "object" && !Array.isArray(result)) {
    return { content: [{ type: "text", text: JSON.stringify({ ...result, unreadable, unreadable_note: note }) }] };
  }
  return {
    content: [
      { type: "text", text: JSON.stringify(result) },
      ...after,
      { type: "text", text: JSON.stringify({ unreadable, unreadable_note: note }) },
    ],
  };
}

function fail(err: unknown): ToolResult {
  const text = err instanceof Error ? err.message : String(err);
  return { content: [{ type: "text", text }], isError: true };
}

async function run(source: SpecSource, fn: () => Promise<unknown>): Promise<ToolResult> {
  source.begin?.();
  // A fetch of one service's release says so on every answer: what it
  // does not hold reads otherwise as "there is none".
  let pin: Pin | null = null;
  try {
    pin = await source.pinned();
  } catch {
    // Said by the call itself.
  }
  try {
    source.unreadable.begin();
    const result = await fn();
    const plain = result !== null && typeof result === "object" && !Array.isArray(result);
    // get_system says it in full, under `serving`.
    if (!pin || (plain && "serving" in (result as object))) return ok(result, source.unreadable.list());
    // An object leads with it, so that it is read before a long answer
    // is; a list keeps its shape and is followed by it.
    if (plain) return ok({ pinned_view: pinnedNote(pin), ...(result as object) }, source.unreadable.list());
    const answer = ok(result, source.unreadable.list());
    answer.content.push({ type: "text", text: JSON.stringify({ pinned_view: pinnedNote(pin) }) });
    return answer;
  } catch (err) {
    const failed = fail(err);
    if (pin) failed.content.push({ type: "text", text: JSON.stringify({ pinned_view: pinnedNote(pin) }) });
    return failed;
  } finally {
    source.end?.();
  }
}

// Every tool only reads a closed set of spec files: safe to call, safe to
// repeat, and never reaching outside the suite.
const READ_ONLY = { readOnlyHint: true, idempotentHint: true, openWorldHint: false } as const;

const MAX_BYTES = z.number().int().min(1).max(1_000_000).default(DEFAULT_MAX_BYTES);

/** Build the sysspec MCP server over a spec source. Tool names, shapes,
 * descriptions and error messages are the served contract — see core.ts
 * and contracts.ts.
 */
export function createServer(source: SpecSource): McpServer {
  const server = new McpServer({ name: "sysspec", version: pkg.version });
  const registerTool: typeof server.registerTool = (name, config, cb) =>
    server.registerTool(name, { ...config, annotations: { ...READ_ONLY, ...config.annotations } }, cb);

  registerTool(
    "get_system",
    {
      description:
        "Describe the system these specs specify: its name, title, business\n" +
        "domain, event namespace (org), summary and hosted MCP endpoint, and\n" +
        "(externals) the systems outside it that its services depend on: what\n" +
        "each sends and offers, which services use it, and the team to ask.\n\n" +
        "Also says what is being served (serving): where the specs are read\n" +
        "from and the commit they are at - or, in a repository that builds\n" +
        "against a pinned release, that this is the fetch of that one\n" +
        "service's release and not the suite.\n\n" +
        "A good first call for a plain-language question about the system as a\n" +
        "whole; list_services then names its parts.",
      inputSchema: {},
    },
    async () => run(source, () => getSystem(source)),
  );

  registerTool(
    "list_services",
    {
      description:
        "List every service in the specs with its domain, owner, version and\n" +
        "summary. The version is the one consumers pin (<service>/v<version>).\n" +
        "status is draft (not released, cannot be pinned), published, or\n" +
        "deprecated (deprecation says what its consumers should do).\n\n" +
        "Start here. Returns no artifact contents — use get_service next.\n\n" +
        "Narrow with domain=, team= (the owner) or status=. A call returns at\n" +
        "most 100 services (limit, up to 500); when there are more, a second\n" +
        "block gives total and next_offset - pass it as offset= for the rest.\n" +
        "In a large suite, get_system and list_domains describe the whole in\n" +
        "less.",
      inputSchema: {
        domain: z.string().nullable().optional(),
        team: z.string().nullable().optional(),
        status: z.string().nullable().optional(),
        limit: z.number().int().default(100),
        offset: z.number().int().default(0),
      },
    },
    async (args) => run(source, () => listServices(source, args)),
  );

  registerTool(
    "get_service",
    {
      description:
        "Describe one service: its artifact index, event dependencies, what\n" +
        "it uses of systems outside the suite (uses_external), where its code\n" +
        "is when the manifest says (implementation_repo),\n" +
        "service level objectives (how available and how quick it must be)\n" +
        "and, when the suite declares its teams, the owning team and how it\n" +
        "is reached.\n\n" +
        "Returns an index only, not file contents. Then fetch narrowly:\n" +
        "get_message_schema for one payload, get_acceptance_criteria with\n" +
        "names_only/scenario/path filters, or get_artifact with section=,\n" +
        "before pulling any whole file.",
      inputSchema: { name: z.string() },
    },
    async ({ name }) => run(source, () => getService(source, name)),
  );

  registerTool(
    "list_clients",
    {
      description:
        "List the clients of the system: what uses its contracts and publishes\n" +
        "none of its own - a UI, a partner's integration, a report, a job. Each\n" +
        "has its type, owner, domain and the services it uses; external marks\n" +
        "one nobody here can change.\n\n" +
        "Use for 'what is built on this' and 'who outside depends on us'.\n" +
        "present is false when the suite declares no clients.",
      inputSchema: {},
    },
    async () => run(source, () => listClients(source)),
  );

  registerTool(
    "get_client",
    {
      description:
        "Describe one client: what it is, the team that answers for it, and\n" +
        "everything it uses - the HTTP operations it calls, the channels it\n" +
        "consumes and the data contracts it reads - with the teams behind those\n" +
        "services (talk_to) - and its journeys: the gated feature files that say\n" +
        "what its users do across those services, by scenario.\n\n" +
        "Use before building or changing a client: it may use only what it\n" +
        "declares. name is as list_clients gives it. Pass journey (a path from\n" +
        "journeys) for that journey's Gherkin in full.",
      inputSchema: { name: z.string(), journey: z.string().optional() },
    },
    async ({ name, journey }) => run(source, () => getClient(source, name, journey ?? null)),
  );

  registerTool(
    "list_domains",
    {
      description:
        "List the business domains the system is divided into: each domain's\n" +
        "title, the business problem it is (summary), the team that owns it and\n" +
        "the services in it.\n\n" +
        "Use for 'what are the parts of this business' and 'which team owns\n" +
        "this area'. present is false when the suite declares no domains; a\n" +
        "service's domain is then a bare label.",
      inputSchema: {},
    },
    async () => run(source, () => listDomains(source)),
  );

  registerTool(
    "get_domain",
    {
      description:
        "Describe one business domain: the problem it is, the team that owns it\n" +
        "and how that team is reached, the services in it (each with its own\n" +
        "owner, which may be another team), the channels those produce and\n" +
        "consume, and the other domains on the far end of them\n" +
        "(consumed_by_domains read what this domain publishes;\n" +
        "depends_on_domains publish what it reads).\n\n" +
        "Where the domain declares its business concepts they are listed by\n" +
        "name; get_concept gives one in full.\n\n" +
        "name is the domain's name as a service's domain gives it (list_domains\n" +
        "lists them).",
      inputSchema: { name: z.string() },
    },
    async ({ name }) => run(source, () => getDomain(source, name)),
  );

  registerTool(
    "list_concepts",
    {
      description:
        "List the business concepts the suite declares: for each, the domain\n" +
        "that defines it, what it is in a sentence, the service that is its\n" +
        "source of truth (or that it is external), the field that identifies it\n" +
        "and how many rules it has.\n\n" +
        "Use for 'what does this business talk about'. Narrow with domain=.\n" +
        "present is false when the suite declares none; get_concept gives one\n" +
        "in full.",
      inputSchema: { domain: z.string().nullable().optional() },
    },
    async ({ domain }) => run(source, () => listConcepts(source, domain ?? null)),
  );

  registerTool(
    "get_concept",
    {
      description:
        "Describe one business concept: its definition, the service that owns\n" +
        "it and that service's team, the field that identifies it, how it\n" +
        "relates to other concepts, its terms, its rules, and the contracts\n" +
        "that represent it.\n\n" +
        "The answer to 'what is a Customer?'. concept is '<domain>/<name>' as\n" +
        "list_concepts gives it; a name or title alone works where one domain\n" +
        "declares it, and where two do the error names both. impact(concept=)\n" +
        "then lists every contract property that means it.",
      inputSchema: { concept: z.string() },
    },
    async ({ concept }) => run(source, () => getConcept(source, concept)),
  );

  registerTool(
    "list_channels",
    {
      description:
        "List every channel in the system: its address, the services that\n" +
        "produce and consume it, the clients that consume it, and the external\n" +
        "system that sends it where no service does.\n\n" +
        "Use for 'what events does this system have' and to find a channel\n" +
        "by what is on it; trace_channel then says who to talk to. Narrow with\n" +
        "service= (channels it produces or consumes) or domain=. A call returns\n" +
        "at most 100 (limit, up to 500); when truncated, pass next_offset as\n" +
        "offset=.",
      inputSchema: {
        service: z.string().nullable().optional(),
        domain: z.string().nullable().optional(),
        limit: z.number().int().default(100),
        offset: z.number().int().default(0),
      },
    },
    async (args) => run(source, () => listChannels(source, args)),
  );

  registerTool(
    "list_operations",
    {
      description:
        "List the operations of the system, or of one service or domain: each\n" +
        "HTTP operation (operation_id, method, path) and each event operation\n" +
        "(operation_id, action send or receive, channel), with a one-line\n" +
        "summary.\n\n" +
        "Use for 'what can this system do' and to find an operation's id;\n" +
        "get_operation then gives one in full. Narrow with service=, domain=\n" +
        "or kind= (http, event). A call returns at most 100 (limit, up to\n" +
        "500); when truncated, pass next_offset as offset=. Across a large\n" +
        "suite this reads every contract: narrow it where you can.",
      inputSchema: {
        service: z.string().nullable().optional(),
        domain: z.string().nullable().optional(),
        kind: z.enum(["http", "event"]).nullable().optional(),
        limit: z.number().int().default(100),
        offset: z.number().int().default(0),
      },
    },
    async (args) => run(source, () => listOperations(source, args)),
  );

  registerTool(
    "list_teams",
    {
      description:
        "List the teams that own the system's services: each team's title,\n" +
        "how it is reached (contacts: slack, email, ...) and the services it\n" +
        "owns.\n\n" +
        "Use for 'who owns what' and 'who do I talk to'. present is false when\n" +
        "the suite declares no teams; a service's owner is then a bare name.",
      inputSchema: {},
    },
    async () => run(source, () => listTeams(source)),
  );

  registerTool(
    "get_team",
    {
      description:
        "Describe one team: how it is reached, its links, the services it\n" +
        "owns, the channels those produce and consume, and the other teams on\n" +
        "the far end of them (consumed_by_teams read what this team publishes;\n" +
        "depends_on_teams publish what it reads).\n\n" +
        "name is the team's name as a service's owner gives it (list_teams\n" +
        "lists them). Teams, not people: membership is behind a team's links.",
      inputSchema: { name: z.string() },
    },
    async ({ name }) => run(source, () => getTeam(source, name)),
  );

  registerTool(
    "get_artifact",
    {
      description:
        "Fetch one declared artifact, or one section of it.\n\n" +
        "Prefer the narrowest call that answers the question: get_message_schema\n" +
        "for a single payload, or section= (an RFC 6901 JSON pointer such as\n" +
        "'/components/schemas/Order' or '/paths/~1orders/post' — '~1' escapes\n" +
        "'/') for one part of a YAML spec. Omit section only when you genuinely\n" +
        "need the whole document. Responses are capped at max_bytes and say so\n" +
        "via the truncated flag — never silently cut.\n\n" +
        "Gated artifacts (asyncapi, openapi, data-contract, feature, slo) are the\n" +
        "record. If the implementation disagrees with a gated artifact, the\n" +
        "implementation is wrong — do not edit the artifact to make it pass.",
      inputSchema: {
        service: z.string(),
        path: z.string(),
        section: z.string().nullable().optional(),
        max_bytes: MAX_BYTES,
      },
    },
    async (args) => run(source, () => getArtifact(source, args)),
  );

  registerTool(
    "get_message_schema",
    {
      description:
        "Return one named payload schema — an AsyncAPI message or, failing\n" +
        "that, an OpenAPI component schema.\n\n" +
        "A service with two live majors can declare the same name in both\n" +
        "files. Without path the newest major answers, and also_in names the\n" +
        "other files; pass path (as the listing gives it) to choose. The\n" +
        "answer always says which file it came from.\n\n" +
        "Call with no message first to list the names available on a service —\n" +
        "the response carries names only, no schema bodies. This is the\n" +
        "cheapest schema accessor for the caller; prefer it over get_artifact\n" +
        "whenever you only need a shape.\n\n" +
        "Where the suite declares business concepts, concepts lists the fields\n" +
        "of the payload that mean one (pointer into payload, the concept as\n" +
        "<domain>/<name>, and how: its own domain, a copy of the producer's\n" +
        "message, or a reference to another domain's concept).",
      inputSchema: {
        service: z.string(),
        message: z.string().nullable().optional(),
        path: z.string().nullable().optional(),
      },
    },
    async ({ service, message, path }) => run(source, () => getMessageSchema(source, service, message, path)),
  );

  registerTool(
    "get_acceptance_criteria",
    {
      description:
        "Return Gherkin acceptance criteria for a service — narrowly.\n\n" +
        'Start with names_only=true to see the scenario index, then fetch one\n' +
        'scenario (scenario="substring of its title"), one file (path=...) or\n' +
        'the scenarios of one operation (operation="place_order_v5": exactly\n' +
        "those tagged @operation:<it>; get_operation lists the ids).\n" +
        "Only omit all filters when you are about to implement the whole service.\n\n" +
        "A scenario= match comes back in matched[] as {name, gherkin}. A\n" +
        "scenario inside a Rule also has rule_index: rules[rule_index] is that\n" +
        "Rule's block (Rule line, description, Background). A scenario stands\n" +
        "alone only as header + rules[rule_index] + gherkin; the header holds\n" +
        "the Feature and its Background, never a Rule.\n\n" +
        "Nothing is sent past max_bytes. With truncated=true, what did not\n" +
        "fit is flagged instead: header_omitted, gherkin_omitted (name only),\n" +
        "names_omitted (scenario_count only), unlisted_matches (a count of\n" +
        "matches not even named). Narrow the call or raise max_bytes.\n\n" +
        "These are binding acceptance criteria. Implement toward them. If a\n" +
        "scenario looks wrong, say so and stop rather than adjusting it.",
      inputSchema: {
        service: z.string(),
        path: z.string().nullable().optional(),
        scenario: z.string().nullable().optional(),
        operation: z.string().nullable().optional(),
        names_only: z.boolean().default(false),
        max_bytes: MAX_BYTES,
      },
    },
    async (args) => run(source, () => getAcceptanceCriteria(source, args)),
  );

  registerTool(
    "trace_channel",
    {
      description:
        "Find which services produce and consume a channel address, and\n" +
        "(talk_to) the team that owns each and how it is reached. A channel\n" +
        "that comes from outside the suite names the external system that\n" +
        "sends it (sent_by_external).\n\n" +
        "Use before changing a message shape: the consumers listed are what\n" +
        "you will break.",
      inputSchema: { address: z.string() },
    },
    async ({ address }) => run(source, () => traceChannel(source, address)),
  );

  registerTool(
    "search_specs",
    {
      description:
        "Search the specs: artifact contents, service manifests and clients'\n" +
        "journeys, line by line, and the clients, teams, domains and external\n" +
        "systems the query names.\n\n" +
        "Ranked: every word of the query counts, camelCase and snake_case are\n" +
        "split, so 'order placed' finds order_placed_v2 and orders.placed.v2, and\n" +
        "exact matches lead. A word matches where a word of the line starts\n" +
        "with it; the words a question is asked with (what, is, the, ...) are\n" +
        "left out and named in ignored_words. Returns matching lines only (each\n" +
        "capped at 200 chars) with a score and, in a YAML artifact, the JSON\n" +
        "pointer of the line — pass it to get_artifact(section=...). A hit in\n" +
        "a file that is not a declared artifact says which tool reads it (see):\n" +
        "a manifest is get_service's, a journey get_client's. Narrow with kind=\n" +
        "(asyncapi, openapi, data-contract, feature, slo, doc, manifest) and\n" +
        "service=. When truncated is true, next_offset is where the rest\n" +
        "starts: pass it as offset=, or raise limit (1 to 100).\n\n" +
        "A client, team, domain or external system the query names comes back\n" +
        "under entities, each with the tool that describes it (see); kind=\n" +
        "client, team, domain or external returns those only.\n\n" +
        "Where a domain declares its business concepts, a query that names one\n" +
        "(its name, title, identifier or one of its terms) also returns it under\n" +
        "concepts, ahead of the hits: what it is, the service that owns it (or\n" +
        "that it is external) and that service's team, the field that identifies\n" +
        "it, its terms and its rules. That is the answer to 'what is a\n" +
        "Customer?'; a word two domains define returns both, each with its\n" +
        "domain. kind='concept' returns concepts only.",
      inputSchema: {
        query: z.string(),
        kind: z.enum([...SEARCH_KINDS] as [string, ...string[]]).nullable().optional(),
        service: z.string().nullable().optional(),
        limit: z.number().int().default(20),
        offset: z.number().int().default(0),
      },
    },
    async (args) => run(source, () => searchSpecs(source, args)),
  );

  registerTool(
    "get_operation",
    {
      description:
        "Return one operation with its $refs resolved. An HTTP operation\n" +
        "(kind http, from the OpenAPI contract): parameters (path-level\n" +
        "included), request body and every response, inline. An event\n" +
        "operation (kind event, from the AsyncAPI contract): whether the\n" +
        "service sends or receives, the channel, each message it carries with\n" +
        "its payload, and who is on the other end of the channel.\n\n" +
        "Address it by operation_id, or an HTTP one by method + path ('POST',\n" +
        "'/orders'). Call with neither to list the service's operations of\n" +
        "both kinds. Cheaper and more complete than get_artifact on the paths\n" +
        "section.\n\n" +
        "Where the suite declares business concepts, concepts lists the\n" +
        "parameters and fields that mean one (pointer into operation).",
      inputSchema: {
        service: z.string(),
        operation_id: z.string().nullable().optional(),
        method: z.string().nullable().optional(),
        path: z.string().nullable().optional(),
        max_bytes: MAX_BYTES,
      },
    },
    async (args) => run(source, () => getOperation(source, args)),
  );

  registerTool(
    "get_data_contract",
    {
      description:
        "Read an ODCS data contract as tables and columns rather than YAML.\n\n" +
        "No path: an index of the service's contracts and their tables. With\n" +
        "path: that contract's purpose, reader context (instructions, verified\n" +
        "question/answer pairs, constraints) and tables. With table: one table's\n" +
        "columns (types, required, enum values, synonyms, quality rules) and\n" +
        "relationships. The context is gated contract text — follow it when\n" +
        "answering questions about the data. Where the suite declares business\n" +
        "concepts, a column that means one carries concept: <domain>/<name>.",
      inputSchema: {
        service: z.string(),
        path: z.string().nullable().optional(),
        table: z.string().nullable().optional(),
      },
    },
    async (args) => run(source, () => getDataContract(source, args)),
  );

  registerTool(
    "impact",
    {
      description:
        "Who and what a change would reach. Pass exactly one of:\n" +
        "- message= an AsyncAPI message: its channels, their producers and\n" +
        "  consumers (talk_to: the team behind each consumer and how it is\n" +
        "  reached), the operations that carry it and the scenarios tagged\n" +
        "  with them (scenarios), every scenario in any service naming it or\n" +
        "  its channel (features), and the data contracts that record the\n" +
        "  stream. Asked of a service that only receives the message, the\n" +
        "  answer says whose it is (copy_of) and to ask there;\n" +
        "- operation= an operationId or AsyncAPI operation: where it is\n" +
        "  declared, exactly the scenarios tagged @operation:<it> (scenarios),\n" +
        "  for an HTTP operation its callers and the client journeys that take\n" +
        "  it (journeys), for an event operation who produces the channel and\n" +
        "  who listens, and in each case who to talk to;\n" +
        "- column= '<table>.<column>' in one of the service's data contracts:\n" +
        "  every ODCS relationship pointing at it, the clients that declare\n" +
        "  they read the contract (read_by_clients), and the scenarios that\n" +
        "  name it (features): the service's own naming the column, and any\n" +
        "  other naming it with its table;\n" +
        "- concept= '<domain>/<name>', a business concept a domain declares:\n" +
        "  what represents it, every contract property that means it\n" +
        "  (carried_by: in its own domain, in consumers' copies of its\n" +
        "  messages, and in domains that refer to it), its rules with the\n" +
        "  scenarios holding each, and the teams to talk to;\n" +
        "- rule= '<domain>.<concept>.<rule>', one of a concept's rules: the\n" +
        "  scenarios tagged @rule:<it>, the operations they are about, and who\n" +
        "  consumes or calls those.\n\n" +
        "service= is required with message, operation and column, and not used\n" +
        "with concept and rule (search_specs finds a concept by name).\n\n" +
        "Everywhere, scenarios are the ones tagged with an operation and\n" +
        "features are scenarios whose text names the thing. The answer is\n" +
        "kept to max_bytes: lists cut short are named in truncated, each with\n" +
        "how many of how many it kept.\n\n" +
        "Use before changing a contract: what is listed is what you break.",
      inputSchema: {
        service: z.string().nullable().optional(),
        message: z.string().nullable().optional(),
        column: z.string().nullable().optional(),
        operation: z.string().nullable().optional(),
        concept: z.string().nullable().optional(),
        rule: z.string().nullable().optional(),
        max_bytes: MAX_BYTES,
      },
    },
    async (args) => run(source, () => impact(source, args)),
  );

  registerTool(
    "validate_payload",
    {
      description:
        "Validate a JSON payload against the contract, with $refs resolved.\n" +
        "Name what it should meet one of two ways:\n" +
        "- message= a named schema: an AsyncAPI message's payload or, failing\n" +
        "  that, an OpenAPI component schema;\n" +
        "- operation_id= an operation: the request body of an HTTP operation,\n" +
        "  or with response=<status> ('201', 'default') that response's body,\n" +
        "  or the message an event operation carries. checked says which.\n\n" +
        "Returns valid plus leaf errors (instance path and message), at most\n" +
        "50 of them: error_count and errors_truncated say when there were\n" +
        "more. Use it to check an example, a fixture, a request or a captured\n" +
        "event against the contract of record; a failure is a finding about\n" +
        "the payload, not the schema.\n\n" +
        "Where two live majors declare the name, the newest answers unless\n" +
        "path names the contract; the result says which file it validated\n" +
        "against and, in also_in, which others declare the name.",
      inputSchema: {
        service: z.string(),
        message: z.string().nullable().optional(),
        operation_id: z.string().nullable().optional(),
        response: z.union([z.string(), z.number()]).nullable().optional(),
        payload: z.unknown(),
        path: z.string().nullable().optional(),
      },
    },
    async (args) => run(source, () => validatePayload(source, args)),
  );

  return server;
}

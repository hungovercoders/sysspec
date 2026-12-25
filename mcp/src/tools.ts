/** The tools, once: each one's name, description, arguments and the
 * function that answers it. The MCP server registers them from this
 * table and the page's build of them (browser.ts) calls through it, so
 * an argument is named, described, defaulted and refused the same way
 * wherever a tool is called.
 *
 * An argument is named for the thing it names: `service` is a service
 * wherever it appears, `path` is always an artifact's path, and
 * `operation_id` an operation's id. `was` lists the names an argument
 * had before, which are still accepted.
 */

import { Budget, LIMITS } from "./limits.js";
import { getConcept, listConcepts } from "./concepts.js";
import { getDataContract, getOperation, impact, validatePayload } from "./contracts.js";
import {
  DEFAULT_MAX_BYTES,
  getAcceptanceCriteria,
  getArtifact,
  getClient,
  getDomain,
  getMessageSchema,
  getService,
  getSystem,
  getTeam,
  listClients,
  listDomains,
  listServices,
  listTeams,
  searchSpecs,
  SEARCH_KINDS,
  traceChannel,
} from "./core.js";
import { listChannels, listOperations } from "./indexes.js";
import { pyList, pyRepr } from "./pyformat.js";
import { SpecSource } from "./source/types.js";

export interface ArgSpec {
  name: string;
  /** json is any JSON value, or a string of JSON. */
  type: "string" | "integer" | "boolean" | "json";
  description: string;
  required?: boolean;
  /** The values it may take. */
  choices?: readonly string[];
  /** The value it has when it is not passed. */
  fallback?: string | number | boolean;
  min?: number;
  max?: number;
  /** A string that may also be given as a number, such as a status. */
  number?: boolean;
  /** Names it had before, still accepted. */
  was?: readonly string[];
}

export interface ToolSpec {
  name: string;
  description: string;
  args: ArgSpec[];
  // The arguments as normalise leaves them: named as `args` names them.
  // The budget is how long the call has left, for a tool that can stop.
  call: (source: SpecSource, args: any, budget: Budget) => Promise<unknown>;
}

/** Where a client that knows nothing of the suite starts. */
export const INSTRUCTIONS =
  "Read-only access to the specifications of a system: its services, the contracts each publishes " +
  "(OpenAPI, AsyncAPI, data contracts), the behaviour each guarantees (Gherkin scenarios), and who owns what. " +
  "Start with get_system for what the system is and what is being served, then list_services (or list_domains " +
  "in a large suite) and get_service for one service's index. Fetch narrowly after that: get_message_schema, " +
  "get_operation, get_acceptance_criteria and get_data_contract each return one thing. Before changing a " +
  "contract ask impact or trace_channel who it reaches. An argument has one meaning everywhere: service is a " +
  "service's name, path an artifact's path within its service, operation_id an operation's id. Every answer " +
  "is one JSON object: a list is under a key of it with total, returned and truncated, and a key an answer can " +
  "carry is always there, empty when there is nothing. A name that is not found is an error that names the " +
  "nearest that are, or says what kind of thing the name is; one that differs only in case is the name meant. " +
  "An event is found by any of its names - message, channel address, operation id, CloudEvents type - and an " +
  "answer about one lists them (identifiers). Gated artifacts are the record: where an " +
  "implementation disagrees with one, the implementation is wrong.";

export const TOOLS: ToolSpec[] = [
  {
    name: "get_system",
    description:
      "Describe the system these specs specify: its name, title, event\n" +
      "namespace (org), summary and hosted MCP endpoint, and\n" +
      "(externals) the systems outside it that its services depend on: what\n" +
      "each sends and offers, which services use it, and the team to ask.\n\n" +
      "Also says what is being served (serving): where the specs are read\n" +
      "from and the commit they are at - or, in a repository that builds\n" +
      "against a pinned release, that this is the fetch of that one\n" +
      "service's release and not the suite.\n\n" +
      "A good first call for a plain-language question about the system as a\n" +
      "whole; list_services then names its parts.",
    args: [],
    call: (source) => getSystem(source),
  },
  {
    name: "list_services",
    description:
      "List every service in the specs with its domain, owner, version and\n" +
      "summary. The version is the one consumers pin (<service>/v<version>).\n" +
      "status is draft (not released, cannot be pinned), published, or\n" +
      "deprecated (deprecation says what its consumers should do).\n\n" +
      "Start here. Returns no artifact contents — use get_service next.\n\n" +
      "Narrow with domain=, team= (the owner) or status=. A call returns at\n" +
      "most 100 services (limit, up to 500) under services, with total; when\n" +
      "truncated, pass next_offset as offset= for the rest.\n" +
      "In a large suite, get_system and list_domains describe the whole in\n" +
      "less.",
    args: [
      { name: "domain", type: "string", description: "Only the services of this domain, by its name as list_domains gives it." },
      { name: "team", type: "string", description: "Only the services this team owns, by its name as list_teams gives it." },
      { name: "status", type: "string", description: "Only services at this point in their life.", choices: ["draft", "published", "deprecated"] },
      { name: "limit", type: "integer", description: "How many to return: 1 to 500.", fallback: 100 },
      { name: "offset", type: "integer", description: "Where to start, for the page after a truncated one: its next_offset.", fallback: 0 },
    ],
    call: (source, a) => listServices(source, a),
  },
  {
    name: "get_service",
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
    args: [
      { name: "service", type: "string", description: "The service's name, as list_services gives it.", required: true, was: ["name"] },
    ],
    call: (source, a) => getService(source, a.service),
  },
  {
    name: "list_clients",
    description:
      "List the clients of the system: what uses its contracts and publishes\n" +
      "none of its own - a UI, a partner's integration, a report, a job. Each\n" +
      "has its type, owner, domain and the services it uses; external marks\n" +
      "one nobody here can change, and version is its release (null when it\n" +
      "is not released).\n\n" +
      "Use for 'what is built on this' and 'who outside depends on us'.\n" +
      "present is false when the suite declares no clients.",
    args: [],
    call: (source) => listClients(source),
  },
  {
    name: "get_client",
    description:
      "Describe one client: what it is, the team that answers for it, and\n" +
      "everything it uses - the HTTP operations it calls, the channels it\n" +
      "consumes and the data contracts it reads - with the teams behind those\n" +
      "services (talk_to) - and its journeys: the gated feature files that say\n" +
      "what its users do across those services, by scenario. version is the\n" +
      "client's own: it is released as <client>/v<version>, which its\n" +
      "repository pins.\n\n" +
      "Use before building or changing a client: it may use only what it\n" +
      "declares. Pass journey (a path from journeys) for that journey's\n" +
      "Gherkin in full.",
    args: [
      { name: "client", type: "string", description: "The client's name, as list_clients gives it.", required: true, was: ["name"] },
      { name: "journey", type: "string", description: "The path of one of its journeys, for that feature file in full." },
    ],
    call: (source, a) => getClient(source, a.client, a.journey ?? null),
  },
  {
    name: "list_domains",
    description:
      "List the business domains the system is divided into: each domain's\n" +
      "title, the business problem it is (summary), the team that owns it and\n" +
      "the services in it.\n\n" +
      "Use for 'what are the parts of this business' and 'which team owns\n" +
      "this area'. present is false when the suite declares no domains; a\n" +
      "service's domain is then a bare label.",
    args: [],
    call: (source) => listDomains(source),
  },
  {
    name: "get_domain",
    description:
      "Describe one business domain: the problem it is, the team that owns it\n" +
      "and how that team is reached, the services in it (each with its own\n" +
      "owner, which may be another team), the channels those produce and\n" +
      "consume, and the other domains on the far end of them\n" +
      "(consumed_by_domains read what this domain publishes;\n" +
      "depends_on_domains publish what it reads).\n\n" +
      "Where the domain declares its business concepts they are listed by\n" +
      "name; get_concept gives one in full.\n\n" +
      "domain is the name a service's domain gives (list_domains lists them).",
    args: [
      { name: "domain", type: "string", description: "The domain's name, as list_domains gives it.", required: true, was: ["name"] },
    ],
    call: (source, a) => getDomain(source, a.domain),
  },
  {
    name: "list_concepts",
    description:
      "List the business concepts the suite declares: for each, the domain\n" +
      "that defines it, what it is in a sentence, the service that is its\n" +
      "source of truth (or that it is external), the field that identifies it\n" +
      "and how many rules it has.\n\n" +
      "Use for 'what does this business talk about'. Narrow with domain=.\n" +
      "present is false when the suite declares none; get_concept gives one\n" +
      "in full.",
    args: [
      { name: "domain", type: "string", description: "Only the concepts this domain declares." },
    ],
    call: (source, a) => listConcepts(source, a.domain ?? null),
  },
  {
    name: "get_concept",
    description:
      "Describe one business concept: its definition, the service that owns\n" +
      "it and that service's team, the field that identifies it, how it\n" +
      "relates to other concepts, its terms, its rules, and the contracts\n" +
      "that represent it.\n\n" +
      "The answer to 'what is a Customer?'. concept is '<domain>/<name>' as\n" +
      "list_concepts gives it; a name or title alone works where one domain\n" +
      "declares it, and where two do the error names both. impact(concept=)\n" +
      "then lists every contract property that means it.",
    args: [
      { name: "concept", type: "string", description: "The concept as '<domain>/<name>'; or its name or title alone where one domain declares it.", required: true },
    ],
    call: (source, a) => getConcept(source, a.concept),
  },
  {
    name: "list_channels",
    description:
      "List every channel in the system: its address, the services that\n" +
      "produce and consume it, the clients that consume it, and the external\n" +
      "system that sends it where no service does.\n\n" +
      "Use for 'what events does this system have' and to find a channel\n" +
      "by what is on it; trace_channel then says who to talk to. Narrow with\n" +
      "service= (channels it produces or consumes) or domain=. A call returns\n" +
      "at most 100 (limit, up to 500); when truncated, pass next_offset as\n" +
      "offset=.",
    args: [
      { name: "service", type: "string", description: "Only the channels this service produces or consumes." },
      { name: "domain", type: "string", description: "Only the channels a service of this domain is on." },
      { name: "limit", type: "integer", description: "How many to return: 1 to 500.", fallback: 100 },
      { name: "offset", type: "integer", description: "Where to start, for the page after a truncated one: its next_offset.", fallback: 0 },
    ],
    call: (source, a) => listChannels(source, a),
  },
  {
    name: "list_operations",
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
    args: [
      { name: "service", type: "string", description: "Only this service's operations." },
      { name: "domain", type: "string", description: "Only the operations of this domain's services." },
      { name: "kind", type: "string", description: "Only HTTP operations, or only event operations.", choices: ["http", "event"] },
      { name: "limit", type: "integer", description: "How many to return: 1 to 500.", fallback: 100 },
      { name: "offset", type: "integer", description: "Where to start, for the page after a truncated one: its next_offset.", fallback: 0 },
    ],
    call: (source, a) => listOperations(source, a),
  },
  {
    name: "list_teams",
    description:
      "List the teams that own the system's services: each team's title,\n" +
      "how it is reached (contacts: slack, email, ...) and the services it\n" +
      "owns.\n\n" +
      "Use for 'who owns what' and 'who do I talk to'. present is false when\n" +
      "the suite declares no teams; a service's owner is then a bare name.",
    args: [],
    call: (source) => listTeams(source),
  },
  {
    name: "get_team",
    description:
      "Describe one team: how it is reached, its links, the services it\n" +
      "owns, the channels those produce and consume, and the other teams on\n" +
      "the far end of them (consumed_by_teams read what this team publishes;\n" +
      "depends_on_teams publish what it reads).\n\n" +
      "team is the name a service's owner gives (list_teams lists them).\n" +
      "Teams, not people: membership is behind a team's links.",
    args: [
      { name: "team", type: "string", description: "The team's name, as list_teams gives it.", required: true, was: ["name"] },
    ],
    call: (source, a) => getTeam(source, a.team),
  },
  {
    name: "get_artifact",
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
    args: [
      { name: "service", type: "string", description: "The service that declares the artifact.", required: true },
      { name: "path", type: "string", description: "The artifact's path within the service, as get_service lists it.", required: true },
      { name: "section", type: "string", description: "An RFC 6901 JSON pointer to one part of a YAML artifact, such as '/components/schemas/Order'." },
      { name: "max_bytes", type: "integer", description: "The most content to return, in bytes.", fallback: DEFAULT_MAX_BYTES, min: 1, max: 1000000 },
    ],
    call: (source, a) => getArtifact(source, a),
  },
  {
    name: "get_message_schema",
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
    args: [
      { name: "service", type: "string", description: "The service that declares the message or schema.", required: true },
      { name: "message", type: "string", description: "The name of an AsyncAPI message or an OpenAPI component schema. Leave out to list the names. An event may be named by any of its names: its message, its channel's address, its operation's id or its CloudEvents type." },
      { name: "path", type: "string", description: "The contract to read it from, where two live majors declare the name." },
    ],
    call: (source, a) => getMessageSchema(source, a.service, a.message, a.path),
  },
  {
    name: "get_acceptance_criteria",
    description:
      "Return Gherkin acceptance criteria for a service — narrowly.\n\n" +
        'Start with names_only=true to see the scenario index, then fetch one\n' +
        'scenario (scenario="substring of its title"), one file (path=...) or\n' +
        'the scenarios of one operation (operation_id="place_order_v5": exactly\n' +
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
    args: [
      { name: "service", type: "string", description: "The service whose feature files to read.", required: true },
      { name: "path", type: "string", description: "Only this feature file, by its path as get_service lists it." },
      { name: "scenario", type: "string", description: "Only scenarios whose title contains this, ignoring case." },
      { name: "operation_id", type: "string", description: "Only the scenarios tagged @operation:<this id>.", was: ["operation"] },
      { name: "names_only", type: "boolean", description: "Scenario titles only, with no Gherkin.", fallback: false },
      { name: "max_bytes", type: "integer", description: "The most to return, in bytes.", fallback: DEFAULT_MAX_BYTES, min: 1, max: 1000000 },
    ],
    call: (source, a) => getAcceptanceCriteria(source, { ...a, operation: a.operation_id }),
  },
  {
    name: "trace_channel",
    description:
      "Find which services produce and consume a channel address, and\n" +
      "(talk_to) the team that owns each and how it is reached. A channel\n" +
      "that comes from outside the suite names the external system that\n" +
      "sends it (sent_by_external). identifiers is what the event is called\n" +
      "where it is declared: its message, operation and CloudEvents type.\n\n" +
      "An address no service, client or external system names is an error\n" +
      "that lists the nearest that are.\n\n" +
      "Use before changing a message shape: the consumers listed are what\n" +
      "you will break.",
    args: [
      {
        name: "address",
        type: "string",
        description:
          "The channel's address, such as 'orders.placed.v2'. A message's name, an operation's id or a CloudEvents type finds the channel it is on.",
        required: true,
      },
    ],
    call: (source, a) => traceChannel(source, a.address),
  },
  {
    name: "search_specs",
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
    args: [
      { name: "query", type: "string", description: "What to look for: a name, a field, a channel or a phrase.", required: true },
      { name: "kind", type: "string", description: "Only files, or only things, of this kind.", choices: [...SEARCH_KINDS] },
      { name: "service", type: "string", description: "Only this service's files." },
      { name: "limit", type: "integer", description: "How many hits to return: 1 to 100.", fallback: 20 },
      { name: "offset", type: "integer", description: "Where to start, for the page after a truncated one: its next_offset.", fallback: 0 },
    ],
    call: (source, a, budget) => searchSpecs(source, a, budget),
  },
  {
    name: "get_operation",
    description:
      "Return one operation with its $refs resolved. An HTTP operation\n" +
      "(kind http, from the OpenAPI contract): parameters (path-level\n" +
      "included), request body and every response, inline. An event\n" +
      "operation (kind event, from the AsyncAPI contract): whether the\n" +
      "service sends or receives, the channel, each message it carries with\n" +
      "its payload, and who is on the other end of the channel.\n\n" +
      "Address it by operation_id, or an HTTP one by method + route ('POST',\n" +
      "'/orders'). Call with neither to list the service's operations of\n" +
      "both kinds. Cheaper and more complete than get_artifact on the paths\n" +
      "section.\n\n" +
      "Where the suite declares business concepts, concepts lists the\n" +
      "parameters and fields that mean one (pointer into operation).",
    args: [
      { name: "service", type: "string", description: "The service that declares the operation.", required: true },
      { name: "operation_id", type: "string", description: "The operation's id: an OpenAPI operationId or an AsyncAPI operation. Leave out, with method and route, to list them. An event operation may be named by its message, its channel's address or its CloudEvents type." },
      { name: "method", type: "string", description: "With route: the HTTP method, such as 'POST'." },
      { name: "route", type: "string", description: "With method: the HTTP path as the contract writes it, such as '/v5/orders/{order_id}'.", was: ["path"] },
      { name: "max_bytes", type: "integer", description: "The most to return, in bytes. Past it, $refs are left as pointers.", fallback: DEFAULT_MAX_BYTES, min: 1, max: 1000000 },
    ],
    call: (source, a) => getOperation(source, { ...a, path: a.route }),
  },
  {
    name: "get_data_contract",
    description:
      "Read an ODCS data contract as tables and columns rather than YAML.\n\n" +
      "No path: an index of the service's contracts and their tables. With\n" +
      "path: that contract's purpose, reader context (instructions, verified\n" +
      "question/answer pairs, constraints) and tables. With table: one table's\n" +
      "columns (types, required, enum values, synonyms, quality rules) and\n" +
      "relationships. The context is gated contract text — follow it when\n" +
      "answering questions about the data. Where the suite declares business\n" +
      "concepts, a column that means one carries concept: <domain>/<name>.",
    args: [
      { name: "service", type: "string", description: "The service that declares the data contract.", required: true },
      { name: "path", type: "string", description: "One contract, by its path as the index gives it." },
      { name: "table", type: "string", description: "One table of it, by name." },
    ],
    call: (source, a) => getDataContract(source, a),
  },
  {
    name: "impact",
    description:
      "Who and what a change would reach. Pass exactly one of:\n" +
      "- message= an AsyncAPI message: its channels, their producers and\n" +
      "  consumers (talk_to: the team behind each consumer and how it is\n" +
      "  reached), the operations that carry it and the scenarios tagged\n" +
      "  with them (scenarios), every scenario in any service naming it or\n" +
      "  its channel (features), and the data contracts that record the\n" +
      "  stream. Asked of a service that only receives the message, the\n" +
      "  answer says whose it is (copy_of) and to ask there;\n" +
      "- operation_id= an operationId or AsyncAPI operation: where it is\n" +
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
      "service= is required with message, operation_id and column, and not\n" +
      "used with concept and rule (list_concepts names the concepts).\n\n" +
      "Everywhere, scenarios are the ones tagged with an operation and\n" +
      "features are scenarios whose text names the thing. The answer is\n" +
      "kept to max_bytes: lists cut short are named in truncated, each with\n" +
      "how many of how many it kept.\n\n" +
      "Use before changing a contract: what is listed is what you break.",
    args: [
      { name: "service", type: "string", description: "The service that declares the thing. Needed with message, operation_id and column." },
      { name: "message", type: "string", description: "An AsyncAPI message of that service. An event may be named by any of its names: its message, its channel's address, its operation's id or its CloudEvents type." },
      { name: "column", type: "string", description: "A column of one of its data contracts, as '<table>.<column>'." },
      { name: "operation_id", type: "string", description: "An HTTP or event operation of that service.", was: ["operation"] },
      { name: "concept", type: "string", description: "A business concept, as '<domain>/<name>'." },
      { name: "rule", type: "string", description: "One of a concept's rules, as '<domain>.<concept>.<rule>'." },
      { name: "max_bytes", type: "integer", description: "The most to return, in bytes. Lists cut to fit are named in truncated.", fallback: DEFAULT_MAX_BYTES, min: 1, max: 1000000 },
    ],
    call: (source, a) => impact(source, { ...a, operation: a.operation_id }),
  },
  {
    name: "validate_payload",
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
    args: [
      { name: "service", type: "string", description: "The service whose contract the payload should meet.", required: true },
      { name: "message", type: "string", description: "A named AsyncAPI message or OpenAPI component schema. Give this or operation_id. An event may be named by any of its names: its message, its channel's address, its operation's id or its CloudEvents type." },
      { name: "operation_id", type: "string", description: "An operation: its request body, the response named by response, or the message an event operation carries." },
      { name: "response", type: "string", description: "With operation_id: the status of the response to check against, such as '201' or 'default'.", number: true },
      { name: "payload", type: "json", description: "The JSON value to validate, as a value or as a JSON string.", required: true },
      { name: "path", type: "string", description: "The contract to validate against, where two live majors declare the name." },
    ],
    call: (source, a) => validatePayload(source, a),
  },
];

export const TOOL_NAMES = TOOLS.map((t) => t.name);

const byName = new Map(TOOLS.map((t) => [t.name, t]));

export function tool(name: string): ToolSpec | undefined {
  return byName.get(name);
}

function usage(spec: ToolSpec): string {
  return spec.args.length ? pyList(spec.args.map((a) => a.name)) : "none";
}

function typed(spec: ToolSpec, arg: ArgSpec, value: unknown): unknown {
  const wrong = (wanted: string) =>
    new Error(`${spec.name}: ${arg.name} must be ${wanted}, and ${JSON.stringify(value)} is not.`);
  if (arg.type === "json") {
    // As JSON, however it was passed: a value, or a string of one.
    const size = typeof value === "string" ? value.length : JSON.stringify(value)?.length ?? 0;
    if (size > LIMITS.payloadBytes) {
      throw new Error(
        `${spec.name}: ${arg.name} is ${size} bytes of JSON, and the most it may be is ${LIMITS.payloadBytes}.`,
      );
    }
    return value;
  }
  if (arg.type === "boolean") {
    if (typeof value === "boolean") return value;
    if (value === "true" || value === "false") return value === "true";
    throw wrong("true or false");
  }
  if (arg.type === "integer") {
    const n = typeof value === "string" && /^-?\d+$/.test(value.trim()) ? Number(value) : value;
    if (typeof n !== "number" || !Number.isInteger(n)) throw wrong("a whole number");
    if (arg.min !== undefined && n < arg.min) throw wrong(`${arg.min} or more`);
    if (arg.max !== undefined && n > arg.max) throw wrong(`${arg.max} or less`);
    return n;
  }
  if (typeof value === "number" && arg.number) return String(value);
  if (typeof value !== "string") throw wrong("a string");
  // Said without the value: what is too long is not sent back.
  if (value.length > LIMITS.argumentChars) {
    throw new Error(
      `${spec.name}: ${arg.name} is ${value.length} characters, and the most it may be is ${LIMITS.argumentChars}.`,
    );
  }
  if (arg.choices && !arg.choices.includes(value)) throw wrong(`one of ${pyList([...arg.choices])}`);
  return value;
}

/** The arguments a call passed, as the tool takes them: an argument left
 * empty is one not passed, a name an argument used to have is read as
 * the one it has now, what is not passed takes its fallback, and what
 * the tool does not take, needs and lacks, or cannot read is refused
 * with what it does take. */
export function normalise(spec: ToolSpec, raw: Record<string, unknown> | undefined | null): Record<string, any> {
  const out: Record<string, unknown> = {};
  const named = new Map<string, ArgSpec>();
  for (const arg of spec.args) for (const name of arg.was ?? []) named.set(name, arg);
  // Its own name wins where a call passes both.
  for (const arg of spec.args) named.set(arg.name, arg);
  const passed = Object.entries(raw ?? {}).filter(([, v]) => v !== undefined && v !== "" && v !== null);
  for (const own of [false, true]) {
    for (const [key, value] of passed) {
      const arg = named.get(key);
      if (!arg) throw new Error(`${spec.name} takes no argument ${pyRepr(key)}. Its arguments: ${usage(spec)}`);
      if ((key === arg.name) === own) out[arg.name] = typed(spec, arg, value);
    }
  }
  for (const arg of spec.args) {
    if (arg.name in out) continue;
    // null is a JSON value: a payload may be it.
    if (arg.type === "json" && raw && raw[arg.name] === null) out[arg.name] = null;
    else if (arg.fallback !== undefined) out[arg.name] = arg.fallback;
    else if (arg.required) {
      throw new Error(`${spec.name} needs ${arg.name}: ${arg.description} Its arguments: ${usage(spec)}`);
    }
  }
  return out;
}

/** Call a tool by name with the arguments as they were passed. */
export async function callTool(source: SpecSource, name: string, raw?: Record<string, unknown> | null): Promise<unknown> {
  const spec = byName.get(name);
  if (!spec) throw new Error(`No tool ${pyRepr(name)}. Tools: ${pyList(TOOL_NAMES)}`);
  const answer = await spec.call(source, normalise(spec, raw), new Budget(name));
  return name.startsWith("list_") ? counted(answer, name.slice("list_".length)) : answer;
}

/** Every list says how many there are, how many of them are here and
 * whether it was cut: a caller reads any list the same way. A list that
 * pages carries the counts already; one that answers whole gets them here. */
function counted(answer: unknown, key: string): unknown {
  if (answer === null || typeof answer !== "object" || "total" in answer) return answer;
  const items = (answer as Record<string, unknown>)[key];
  if (!Array.isArray(items)) return answer;
  return { ...answer, total: items.length, returned: items.length, truncated: false };
}

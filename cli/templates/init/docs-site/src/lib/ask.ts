// What the "Ask these specs" page is built from: the MCP tools themselves,
// run over this suite at build time. The worked answers and the form's
// choices come out of real tool calls, so they cannot describe a suite
// that is not this one.
import bundle from '../data/specs-bundle.json';
import { createTools, TOOLS as TOOL_SPECS, type SpecsBundle, type ToolOutcome } from './spec-tools.mjs';
import { services, system } from './specs';

export const tools = createTools(bundle as SpecsBundle);

/** One argument of a tool, as the form asks for it. `from` names a list
 * of this suite's own values to choose from (or the argument's own
 * choices); without it the reader types. */
export interface ArgSpec {
  name: string;
  from?:
    | 'service'
    | 'message'
    | 'operation'
    | 'channel'
    | 'artifact'
    | 'contract'
    | 'kind'
    | 'client'
    | 'domain'
    | 'team'
    | 'concept'
    | 'choices';
  choices?: string[];
  input?: 'text' | 'json' | 'bool';
  optional?: boolean;
  hint?: string;
}

export interface ToolSpec {
  name: string;
  asks: string;
  args: ArgSpec[];
}

// The question each tool answers, in the order the form offers them.
const ASKS: [string, string][] = [
  ['trace_channel', 'Who publishes and who listens on this channel?'],
  ['impact', 'Who do I break if I change this?'],
  ['get_message_schema', 'What is on this event?'],
  ['validate_payload', 'Does this event or request meet the contract?'],
  ['get_system', 'What is this system, and what domain is it in?'],
  ['list_services', 'What is in this system?'],
  ['get_service', 'What does one service own, publish and depend on?'],
  ['list_clients', 'What is built on this system - which UIs, partners, reports and jobs use it?'],
  ['get_client', 'What does one client use, and who is behind it?'],
  ['list_domains', 'What business domains is this system divided into, and who owns each?'],
  ['get_domain', 'What is in one domain, and which domains does it depend on?'],
  ['list_concepts', 'What does this business talk about?'],
  ['get_concept', 'What is this thing, and who owns it?'],
  ['list_channels', 'What events does this system have?'],
  ['list_operations', 'What can this system do?'],
  ['list_teams', 'Who owns what, and how do I reach them?'],
  ['get_team', 'What does one team own, and who does it work with?'],
  ['get_operation', 'What does this API call take and return?'],
  ['get_data_contract', 'What is in this table, and how should I read it?'],
  ['get_acceptance_criteria', 'How is it supposed to behave?'],
  ['get_artifact', 'Show me the contract itself.'],
  ['search_specs', 'Where is this idea defined?'],
];

// Where this suite has a list to choose an argument's value from.
const LISTS: Record<string, ArgSpec['from']> = {
  service: 'service',
  message: 'message',
  operation_id: 'operation',
  address: 'channel',
  client: 'client',
  domain: 'domain',
  team: 'team',
  concept: 'concept',
  'get_artifact path': 'artifact',
  'get_data_contract path': 'contract',
  'search_specs kind': 'kind',
};
// How much to return is the caller's to tune, not the form's.
const NOT_ASKED = new Set(['limit', 'offset', 'max_bytes']);

/** The form for each tool, from the tools' own table of arguments: the
 * names, what is required and what each is for are the server's. */
export const TOOLS: ToolSpec[] = ASKS.flatMap(([name, asks]) => {
  const spec = TOOL_SPECS.find((t) => t.name === name);
  if (!spec) return [];
  return [
    {
      name,
      asks,
      args: spec.args
        .filter((a) => !NOT_ASKED.has(a.name))
        .map((a) => {
          const from = LISTS[`${name} ${a.name}`] ?? LISTS[a.name] ?? (a.choices ? 'choices' : undefined);
          return {
            name: a.name,
            ...(from ? { from } : {}),
            ...(from === 'choices' ? { choices: [...(a.choices ?? [])] } : {}),
            ...(from ? {} : { input: a.type === 'json' ? ('json' as const) : a.type === 'boolean' ? ('bool' as const) : ('text' as const) }),
            ...(a.required ? {} : { optional: true }),
            hint: a.description,
          };
        }),
    },
  ];
});

/** A value that meets a JSON schema, for a payload a reader can start
 * from. Only ever offered once validate_payload has accepted it. */
function sample(schema: any): unknown {
  if (!schema || typeof schema !== 'object') return null;
  if ('const' in schema) return schema.const;
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
  if (Array.isArray(schema.examples) && schema.examples.length) return schema.examples[0];
  if ('example' in schema) return schema.example;
  const type = Array.isArray(schema.type) ? schema.type.find((t: string) => t !== 'null') : schema.type;
  if (type === 'object' || schema.properties) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(schema.properties ?? {})) {
      if ((schema.required ?? []).includes(k)) out[k] = sample(v);
    }
    return out;
  }
  if (type === 'array') return Array.from({ length: Math.max(1, schema.minItems ?? 1) }, () => sample(schema.items));
  if (type === 'integer' || type === 'number') return Math.max(schema.minimum ?? 1, 1);
  if (type === 'boolean') return true;
  if (schema.format === 'uuid') return '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b';
  if (schema.format === 'date-time') return '2026-01-15T09:30:00Z';
  if (schema.format === 'date') return '2026-01-15';
  if (schema.format === 'uri') return 'https://example.com/';
  if (schema.format === 'email') return 'someone@example.com';
  return 'x'.repeat(Math.max(1, schema.minLength ?? 1)).replace(/^x$/, 'text');
}

async function result(name: string, args: Record<string, unknown> = {}): Promise<any | null> {
  const out = await tools.call(name, args);
  return out.ok ? out.result : null;
}

/** The suite's own values for the form's lists, asked of the tools. */
export async function choices() {
  const perService: Record<string, {
    title: string;
    messages: string[];
    operations: string[];
    artifacts: string[];
    contracts: string[];
    samples: Record<string, string>;
  }> = {};
  for (const s of services) {
    const names = await result('get_message_schema', { service: s.name });
    const messages: string[] = [...(names?.messages ?? []), ...(names?.schemas ?? [])].map((m: any) => m.name);
    const samples: Record<string, string> = {};
    for (const message of messages) {
      const schema = await result('get_message_schema', { service: s.name, message });
      const payload = sample(schema?.payload ?? schema?.schema);
      const check = await result('validate_payload', { service: s.name, message, payload });
      if (check?.valid) samples[message] = JSON.stringify(payload, null, 2);
    }
    perService[s.name] = {
      title: s.title,
      messages,
      operations: [
        ...s.operations.map((o) => o.op_id),
        ...s.channels.map((c) => c.operation_id).filter((x): x is string => Boolean(x)),
      ],
      artifacts: s.artifacts.map((a) => a.path),
      contracts: s.artifacts.filter((a) => a.kind === 'data-contract').map((a) => a.path),
      samples,
    };
  }
  const channels = [...new Set(services.flatMap((s) => [...s.channels.map((c) => c.address), ...s.consumes]))].sort();
  const kinds = [...new Set(services.flatMap((s) => s.artifacts.map((a) => a.kind)))].sort();
  // Concepts are searched by kind too, where the suite declares any.
  if (Object.keys((bundle as { conceptsYaml?: Record<string, string> }).conceptsYaml ?? {}).length) kinds.push('concept');
  // What the suite names beyond its services, where it declares any.
  const named = async (tool: string, key: string, of: (x: any) => string): Promise<string[]> =>
    (((await result(tool))?.[key] ?? []) as any[]).map(of);
  return {
    services: perService,
    channels,
    kinds,
    clients: await named('list_clients', 'clients', (c) => c.name),
    domains: await named('list_domains', 'domains', (d) => d.name),
    teams: await named('list_teams', 'teams', (t) => t.name),
    concepts: await named('list_concepts', 'concepts', (c) => c.concept),
  };
}

/** More services than this and the worked answer lists the first of them. */
const WORKED_SERVICES = 12;

export interface Worked {
  question: string;
  /** The answer in a sentence or two, composed from the results. */
  answer: string[];
  calls: { tool: string; args: Record<string, unknown>; outcome: ToolOutcome }[];
}

const list = (items: string[]): string =>
  items.length === 0 ? 'nobody' : items.length === 1 ? items[0] : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

const callText = (tool: string, args: Record<string, unknown>): string =>
  `${tool}(${Object.entries(args).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ')})`;

export { callText };

/** Starter questions answered at build time by the calls an agent would
 * make. A question whose call fails, or that this suite has nothing to
 * ask about, is left out rather than answered from thin air. */
export async function workedAnswers(): Promise<Worked[]> {
  const out: Worked[] = [];
  const add = async (
    question: string,
    plan: [string, Record<string, unknown>][],
    say: (results: any[]) => string[],
  ) => {
    const calls = [];
    for (const [tool, args] of plan) calls.push({ tool, args, outcome: await tools.call(tool, args) });
    if (calls.some((c) => !c.outcome.ok)) return;
    const answer = say(calls.map((c) => (c.outcome as { ok: true; result: any }).result)).filter(Boolean);
    if (answer.length) out.push({ question, answer, calls });
  };

  const channel = services.flatMap((s) => s.channels).find((c) => c.consumers.length > 0)
    ?? services.flatMap((s) => s.channels)[0];
  const message = channel?.messages[0]?.name;
  const operation = services.flatMap((s) => s.operations.map((o) => ({ service: s.name, id: o.op_id })))[0];

  if (channel) {
    await add(`Who consumes ${channel.address}?`, [['trace_channel', { address: channel.address }]], ([r]) => [
      `${list(r.consumed_by)} ${r.consumed_by.length === 1 ? 'consumes' : 'consume'} ${r.address}; ${list(r.produced_by)} ${r.produced_by.length === 1 ? 'publishes' : 'publish'} it.`,
      r.note,
    ]);
  }
  // A suite of many services is answered by its first few: the answer
  // an agent gets is a page too, and says where the next one starts.
  const many = services.length > WORKED_SERVICES;
  await add(
    `Which services make up ${system.name ? system.title : 'this system'}, and who owns each one?`,
    [['list_services', { limit: many ? WORKED_SERVICES : 500 }]],
    ([r]) => [
      ...r.services.map((s: any) => `${s.title} (v${s.version}) is owned by ${s.owner ?? 'nobody named'}: ${s.summary ?? ''}`),
      many ? `And ${r.total - r.returned} more: list_services returns them a page at a time, or one domain's or one team's alone.` : '',
    ],
  );
  if (channel && message) {
    await add(
      `What information does ${message} carry, and which parts are required?`,
      [['get_message_schema', { service: channel.producer, message }]],
      ([r]) => {
        const data = r.payload?.properties?.data ?? r.payload ?? {};
        const fields = Object.keys(data.properties ?? {});
        const required: string[] = data.required ?? [];
        if (!fields.length) return [];
        return [
          `It carries ${list(fields)}.`,
          required.length === fields.length
            ? 'Every one of them is required.'
            : `Required: ${list(required)}.`,
          `From the ${r.source} contract at v${r.version}.`,
        ];
      },
    );
    await add(
      `If we dropped a field from ${message}, who would break and would it need a major version?`,
      [['impact', { service: channel.producer, message }]],
      ([r]) => [
        `${list(r.consumers)} ${r.consumers.length === 1 ? 'reads' : 'read'} it, and ${r.features.reduce((n: number, f: any) => n + f.scenarios.length, 0)} scenario(s) across ${list([...new Set<string>(r.features.map((f: any) => f.service))])} name it.`,
        r.note,
      ],
    );
  }
  if (operation) {
    await add(
      `What can ${operation.id} return, and what does each response mean?`,
      [['get_operation', { service: operation.service, operation_id: operation.id }]],
      ([r]) =>
        Object.entries(r.operation?.responses ?? {}).map(
          ([status, body]: [string, any]) => `${status}: ${String(body?.description ?? '').trim() || 'no description'}`,
        ),
    );
    await add(
      `How is ${operation.id} supposed to behave?`,
      [['get_acceptance_criteria', { service: operation.service, operation_id: operation.id, names_only: true }]],
      ([r]) => {
        const names: string[] = (r.features ?? []).flatMap((f: any) => f.scenarios ?? []);
        return names.length ? [`${names.length} scenario(s) are tagged with it:`, ...names.map((n) => `- ${n}`)] : [];
      },
    );
  }
  // Where a domain declares its concepts: what one of them is.
  const domains = await tools.call('list_domains', {});
  for (const d of domains.ok ? ((domains.result as any).domains ?? []) : []) {
    const domain = await tools.call('get_domain', { domain: d.name });
    const concept = domain.ok ? (domain.result as any).concepts?.[0] : undefined;
    if (!concept) continue;
    await add(
      `What is ${/^[aeiou]/i.test(concept.title) ? 'an' : 'a'} ${concept.title}, and who owns it?`,
      [['get_concept', { concept: `${d.name}/${concept.name}` }]],
      ([c]) => {
        if (!c) return [];
        return [
          c.definition,
          c.external
            ? 'No service in this system owns it: it comes from outside.'
            : `${c.owner} is its source of truth${c.team ? `, owned by ${c.team.title}` : ''}.`,
          c.identified_by ? `In the ${d.title ?? d.name} domain's contracts it is identified by ${c.identified_by}.` : '',
          ...(c.rules ?? []).map((rule: any) => `- ${rule.statement}`),
        ];
      },
    );
    break;
  }
  return out;
}

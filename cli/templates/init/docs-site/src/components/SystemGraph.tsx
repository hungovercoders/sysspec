import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  MarkerType,
  ReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeChange,
  type ReactFlowInstance,
} from '@xyflow/react';
import dagre from '@dagrejs/dagre';
import '@xyflow/react/dist/style.css';
import { BUSY, startsFolded, trace } from '../lib/graph';

interface GraphService {
  name: string;
  title: string;
  domain: string;
  version: string | null;
  owner?: string | null;
  summary?: string;
  operations: { op_id: string; method?: string; path?: string }[];
  data_products: { stem: string; title: string }[];
}

interface GraphClient {
  name: string;
  title: string;
  type: string;
  external: boolean;
  owner?: string;
  summary?: string;
  uses: { service: string; operations: string[]; reads: string[] }[];
  consumes: string[];
}

/** A system outside the suite: what it sends to which services, and
 * which of its operations they call. */
interface GraphExternal {
  name: string;
  title: string;
  owner?: string;
  summary?: string;
  sends: { channel: string; to: string[] }[];
  called: { operation: string; by: string[] }[];
}

interface Props {
  services: GraphService[];
  /** The external systems the suite declares and a service uses. */
  externals?: GraphExternal[];
  /** The clients the suite declares; without any, one "Clients" node
   * stands for whoever calls the HTTP APIs. */
  clients?: GraphClient[];
  /** One service calling another's HTTP operations. */
  calls?: { from: string; to: string; operations: string[] }[];
  channels?: { address: string; messages: string[] }[];
  edges: { from: string; channel: string; to: string }[];
  unconsumed: { channel: string; producer: string }[];
  base: string;
  focus?: string;
  height?: number;
  /** Every domain of the system, where `services` is only part of it:
   * a domain keeps its colour on every graph of the site. */
  domains?: string[];
  /** Titles of services named here and not among `services`. */
  titles?: Record<string, string>;
  /** Whether the suite declares clients at all, where `clients` is only
   * those in view: without any, one "Clients" node stands for callers. */
  declaresClients?: boolean;
}

/** What a reader has chosen to see. It lives in the address, so a view of
 * the graph can be sent to somebody. */
interface View {
  hidden: Set<string>;
  folded: Set<string>;
}

/** What the panel says about a node. */
interface Info {
  kind: string;
  title: string;
  facts: [string, string][];
  text?: string;
  href?: string;
  hrefText?: string;
  lists: { title: string; items: { text: string; href?: string; note?: string }[] }[];
}

const NODE = { width: 176, height: 56 };
/** The smallest the graph is drawn to fit: below it the names cannot be
 * read, so a large graph opens on its middle at this size and is panned,
 * folded or filtered from there. Zooming out further by hand still works. */
const READABLE = 0.55;
const KINDS: [string, string][] = [
  ['channel', 'Channels'],
  ['data', 'Data products'],
  ['clients', 'Clients'],
  ['external', 'External systems'],
];

// Theme tokens, not literals: the graph has to read in both themes, and
// the same six carry the artifact kinds elsewhere on the site.
const DOMAIN_COLORS = [
  'var(--ss-accent, #2456e6)',
  'var(--ss-kind-data, #0f766e)',
  'var(--ss-kind-asyncapi, #b45309)',
  'var(--ss-kind-feature, #6d28d9)',
  'var(--ss-kind-openapi, #2456e6)',
  'var(--ss-kind-doc, #6b768c)',
];

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** A node wide enough for its own label, within sane bounds. */
const widthFor = (label: string) =>
  Math.max(NODE.width, Math.min(260, Math.round(label.length * 7.6) + 40));

const nodeStyle = (kind: string, accent: string, focused = false): React.CSSProperties => {
  const common: React.CSSProperties = {
    fontSize: 13,
    fontFamily: 'var(--ss-font-sans, inherit)',
    borderRadius: 8,
    boxShadow: 'var(--ss-shadow-sm)',
    padding: '8px 10px',
    border: '1px solid var(--ss-hairline-strong, #888)',
    background: 'var(--ss-surface, #fff)',
    color: 'var(--ss-text, #222)',
    textAlign: 'left',
  };
  if (kind === 'service')
    return {
      ...common,
      borderColor: accent,
      borderWidth: focused ? 2 : 1,
      // The domain's colour as a spine, so services group by eye even
      // when the layout cannot put them side by side.
      borderLeft: `5px solid ${accent}`,
    };
  if (kind === 'domain')
    return {
      ...common,
      borderColor: accent,
      borderWidth: 2,
      borderStyle: 'double',
      background: 'var(--ss-surface-2, #f1f3f7)',
    };
  if (kind === 'data')
    return {
      ...common,
      borderRadius: 18,
      borderColor: 'var(--ss-kind-data, #0f766e)',
      borderStyle: 'dashed',
    };
  if (kind === 'channel')
    return {
      ...common,
      borderRadius: 999,
      borderColor: accent,
      background: 'var(--ss-surface-2, #f1f3f7)',
      fontFamily: 'var(--ss-font-mono, monospace)',
      fontSize: 11.5,
      padding: '7px 12px',
      textAlign: 'center',
    };
  if (kind === 'client')
    return {
      ...common,
      borderRadius: 24,
      textAlign: 'center',
      background: 'var(--ss-surface-2, #f1f3f7)',
      // One nobody here can change is drawn as outside the system.
      borderStyle: accent === 'external' ? 'dashed' : 'solid',
    };
  if (kind === 'clients')
    return { ...common, borderRadius: 24, textAlign: 'center', background: 'var(--ss-surface-2, #f1f3f7)' };
  // Outside the system, and not ours to change: a dashed box.
  if (kind === 'external') return { ...common, borderStyle: 'dashed', background: 'var(--ss-surface-2, #f1f3f7)' };
  return { ...common, borderStyle: 'dashed', opacity: 0.75, textAlign: 'center' };
};

const arrow = (color: string) => ({
  type: MarkerType.ArrowClosed,
  width: 16,
  height: 16,
  color,
});

type Point = { x: number; y: number };

/** The layout's own route for an edge, corners rounded. The layout keeps
 * room for every edge, including one that runs back up the page, so a
 * line drawn through its points goes round nodes and not through them. */
function routed(points: Point[]): string {
  if (points.length < 2) return '';
  const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const m = mid(points[i], points[i + 1]);
    d += ` Q ${points[i].x} ${points[i].y} ${m.x} ${m.y}`;
  }
  const last = points[points.length - 1];
  return `${d} L ${last.x} ${last.y}`;
}

function RoutedEdge({ id, data, style, markerEnd, label }: EdgeProps) {
  const points = ((data as { points?: Point[] })?.points ?? []) as Point[];
  const at = (data as { labelAt?: Point })?.labelAt ?? points[Math.floor(points.length / 2)];
  return (
    <>
      <BaseEdge id={id} path={routed(points)} style={style} markerEnd={markerEnd} />
      {label && at && (
        <EdgeLabelRenderer>
          <div
            className="sc-graph-edge-label"
            style={{
              transform: `translate(-50%, -50%) translate(${at.x}px, ${at.y}px)`,
              opacity: (style?.opacity as number) ?? 1,
            }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const edgeTypes = { routed: RoutedEdge };

function buildGraph(props: Props, view: View) {
  const nodes: Node[] = [];
  const edges: Edge[] = [];
  const info = new Map<string, Info>();
  const names = new Map<string, string>();
  const animate =
    typeof window === 'undefined' ||
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const shows = (kind: string) => !view.hidden.has(kind);
  const messagesOn = new Map((props.channels ?? []).map((c) => [c.address, c.messages]));
  const byName = new Map(props.services.map((s) => [s.name, s]));
  const titleOf = (name: string) => byName.get(name)?.title ?? props.titles?.[name] ?? name;

  // Domains keep a stable colour across every graph on the site: sorted,
  // then cycled - not hashed, so neighbours never collide by accident.
  const domains = props.domains ?? [...new Set(props.services.map((s) => s.domain).filter(Boolean))].sort();
  const colorOf = (domain: string) =>
    DOMAIN_COLORS[Math.max(0, domains.indexOf(domain)) % DOMAIN_COLORS.length];

  // With a focus, only that service's edges appear; neighbours stay as
  // plain nodes and the surface (ops, data products) is the focus's own.
  const inFocus = (name: string) =>
    !props.focus ||
    name === props.focus ||
    props.edges.some(
      (e) =>
        (e.from === name && e.to === props.focus) ||
        (e.to === name && e.from === props.focus),
    ) ||
    (props.calls ?? []).some(
      (c) => (c.from === name && c.to === props.focus) || (c.to === name && c.from === props.focus),
    );
  const services = props.services.filter((s) => inFocus(s.name));
  const channelEdges = props.edges.filter(
    (e) => !props.focus || e.from === props.focus || e.to === props.focus,
  );
  const unconsumed = props.unconsumed.filter(
    (u) => !props.focus || u.producer === props.focus,
  );
  const owns = (name: string) => !props.focus || name === props.focus;

  // A folded domain stands for its services: one node, their arrows.
  const folded = (s?: GraphService) => Boolean(s && view.folded.has(s.domain) && s.name !== props.focus);
  const rep = (name: string) => {
    const s = byName.get(name);
    return folded(s) ? `domain-${slug(s!.domain)}` : name;
  };

  const add = (id: string, kind: string, label: React.ReactNode, text: string, accent: string, about: Info) => {
    if (nodes.some((n) => n.id === id)) return;
    const width = widthFor(text);
    // The layout is told each node's real size, so an arrow ends on the
    // node's edge and not on the edge of a box that is not there.
    const height = kind === 'service' || kind === 'domain' || kind === 'client' || kind === 'external' ? NODE.height : 34;
    nodes.push({
      id,
      type: 'default',
      data: { label, kind },
      position: { x: 0, y: 0 },
      style: { ...nodeStyle(kind, accent, id === props.focus), width, height, boxSizing: 'border-box' },
      width,
      height,
      // The size again, as measured: without it the library forgets where
      // a node's arrows attach each time the graph is drawn again, and a
      // redraw at the wrong moment left every arrow out.
      measured: { width, height },
      ariaLabel: `${about.kind}: ${about.title}`,
    });
    info.set(id, about);
    names.set(id, text);
  };

  const serviceLink = (s: GraphService) => ({ text: s.title, href: `${props.base}/services/${s.name}/` });
  const channelLink = (address: string) => ({ text: address, href: `${props.base}/channels/${slug(address)}/` });

  // Who is at the other end of a channel, for the panel: a service is
  // changed for whoever listens, and the channel's name does not say who.
  const listenersOf = (address: string) => [
    ...new Set([
      ...props.edges.filter((e) => e.channel === address).map((e) => titleOf(e.to)),
      ...(props.clients ?? []).filter((c) => c.consumes.includes(address)).map((c) => c.title),
    ]),
  ];
  const publisherOf = (address: string) =>
    (props.edges.find((e) => e.channel === address)?.from ?? props.unconsumed.find((u) => u.channel === address)?.producer);
  const publishedTo = (address: string) => ({
    ...channelLink(address),
    note: `to ${listenersOf(address).join(', ') || 'nobody yet'}`,
  });
  const heardFrom = (address: string) => {
    const from = publisherOf(address);
    return { ...channelLink(address), note: from && `from ${titleOf(from)}` };
  };

  for (const s of services) {
    const accent = colorOf(s.domain);
    if (folded(s)) {
      const members = services.filter((m) => m.domain === s.domain && folded(m));
      add(
        rep(s.name),
        'domain',
        <div>
          <strong>{s.domain}</strong>
          <div style={{ fontSize: 11, opacity: 0.75 }}>{members.length} service(s), folded</div>
        </div>,
        s.domain,
        accent,
        {
          kind: 'Domain',
          title: s.domain,
          facts: [['Services', String(members.length)]],
          text: 'Folded to one node. Unfold it above to see its services and the channels between them.',
          lists: [{ title: 'Services', items: members.map(serviceLink) }],
        },
      );
      continue;
    }
    const publishes = [...new Set([...props.edges.filter((e) => e.from === s.name).map((e) => e.channel), ...props.unconsumed.filter((u) => u.producer === s.name).map((u) => u.channel)])];
    const listens = [...new Set(props.edges.filter((e) => e.to === s.name).map((e) => e.channel))];
    add(
      s.name,
      'service',
      <div>
        <strong>{s.title}</strong>
        <div style={{ fontSize: 11, opacity: 0.75 }}>
          {s.domain} · v{s.version ?? '—'}
        </div>
      </div>,
      s.title,
      accent,
      {
        kind: 'Service',
        title: s.title,
        facts: [
          ['Version', s.version ? `v${s.version}` : 'not versioned'],
          ['Owner', s.owner ?? 'not named'],
          ['Domain', s.domain || 'none'],
        ],
        text: s.summary,
        href: `${props.base}/services/${s.name}/`,
        hrefText: `Open ${s.title}`,
        lists: [
          { title: 'Publishes', items: publishes.map(publishedTo) },
          { title: 'Listens to', items: listens.map(heardFrom) },
          {
            title: 'HTTP operations',
            items: s.operations.map((o) => ({ text: `${o.method ?? ''} ${o.path ?? ''} (${o.op_id})`.trim() })),
          },
          { title: 'Data products', items: s.data_products.map((d) => ({ text: d.title })) },
        ],
      },
    );
  }

  // One synchronous edge per service, not one per operation: a dozen
  // parallel arrows from Clients said nothing a count does not. Which
  // operations they are is in the panel.
  const declared = (props.clients ?? []).filter(
    (c) => !props.focus || c.uses.some((u) => u.service === props.focus),
  );
  const grey = 'var(--ss-text-3, #5c677b)';
  if (shows('clients') && declared.length) {
    for (const c of declared) {
      const id = `client-${c.name}`;
      const uses = c.uses.filter((u) => byName.has(u.service) && owns(u.service));
      add(
        id,
        'client',
        <div>
          <strong>{c.title}</strong>
          <div style={{ fontSize: 11, opacity: 0.75 }}>{c.external ? `external ${c.type.toLowerCase()}` : c.type}</div>
        </div>,
        c.title,
        c.external ? 'external' : '',
        {
          kind: c.external ? 'External client' : 'Client',
          title: c.title,
          facts: [
            ['Type', c.type],
            ['Owner', c.owner || 'not named'],
          ],
          text: c.summary,
          href: `${props.base}/clients/${c.name}/`,
          hrefText: `Open ${c.title}`,
          lists: [
            ...c.uses.map((u) => ({
              title: `Uses ${titleOf(u.service)}`,
              items: [...u.operations, ...u.reads].map((text) => ({ text })),
            })),
            { title: 'Listens to', items: c.consumes.map(heardFrom) },
          ],
        },
      );
      // One arrow per service used, labelled with how much.
      const byTarget = new Map<string, string[]>();
      for (const u of uses) byTarget.set(rep(u.service), [...(byTarget.get(rep(u.service)) ?? []), ...u.operations, ...u.reads]);
      for (const [target, what] of byTarget) {
        edges.push({
          id: `use-${c.name}-${target}`,
          source: id,
          target,
          style: { strokeDasharray: '2 3', stroke: grey },
          markerEnd: arrow(grey),
          label: what.length === 1 ? what[0] : `${what.length} uses`,
        });
      }
    }
  }
  // Systems outside the suite: an arrow to each service that takes
  // what one sends, and from each that calls it.
  if (shows('external')) {
    for (const e of props.externals ?? []) {
      const takes = e.sends.map((s) => ({ ...s, to: s.to.filter((n) => byName.has(n) && owns(n)) })).filter((s) => s.to.length);
      const callers = e.called.map((c) => ({ ...c, by: c.by.filter((n) => byName.has(n) && owns(n)) })).filter((c) => c.by.length);
      if (!takes.length && !callers.length) continue;
      const id = `external-${e.name}`;
      add(
        id,
        'external',
        <div>
          <strong>{e.title}</strong>
          <div style={{ fontSize: 11, opacity: 0.75 }}>external system</div>
        </div>,
        e.title,
        '',
        {
          kind: 'External system',
          title: e.title,
          facts: [['Managed by', e.owner || 'not named']],
          text: e.summary,
          href: `${props.base}/externals/#${e.name}`,
          hrefText: `Open ${e.title}`,
          lists: [
            { title: 'Sends', items: e.sends.map((s) => ({ text: `${s.channel} to ${s.to.map(titleOf).join(', ')}` })) },
            { title: 'Called for', items: e.called.map((c) => ({ text: `${c.operation} by ${c.by.map(titleOf).join(', ')}` })) },
          ],
        },
      );
      const into = new Map<string, string[]>();
      for (const s of takes) for (const n of s.to) into.set(rep(n), [...(into.get(rep(n)) ?? []), s.channel]);
      for (const [target, what] of into) {
        edges.push({
          id: `sends-${e.name}-${target}`,
          source: id,
          target,
          style: { stroke: grey },
          markerEnd: arrow(grey),
          label: what.length === 1 ? what[0] : `${what.length} channels`,
        });
      }
      const out = new Map<string, string[]>();
      for (const c of callers) for (const n of c.by) out.set(rep(n), [...(out.get(rep(n)) ?? []), c.operation]);
      for (const [source, what] of out) {
        edges.push({
          id: `calls-out-${source}-${e.name}`,
          source,
          target: id,
          style: { strokeDasharray: '2 3', stroke: grey },
          markerEnd: arrow(grey),
          label: what.length === 1 ? what[0] : `calls ${what.length} operations`,
        });
      }
    }
  }
  // A service that calls another: synchronous, so drawn like a client's call.
  for (const call of props.calls ?? []) {
    if (!byName.has(call.from) || !byName.has(call.to)) continue;
    if (props.focus && call.from !== props.focus && call.to !== props.focus) continue;
    const [from, to] = [rep(call.from), rep(call.to)];
    if (from === to || !nodes.some((n) => n.id === from) || !nodes.some((n) => n.id === to)) continue;
    edges.push({
      id: `call-${call.from}-${call.to}`,
      source: from,
      target: to,
      style: { strokeDasharray: '2 3', stroke: grey },
      markerEnd: arrow(grey),
      label: call.operations.length === 1 ? call.operations[0] : `calls ${call.operations.length} operations`,
    });
  }
  if (shows('clients') && !(props.declaresClients ?? (props.clients ?? []).length > 0)) {
    const calls = new Map<string, GraphService['operations']>();
    for (const s of services) {
      if (!owns(s.name) || !s.operations.length) continue;
      calls.set(rep(s.name), [...(calls.get(rep(s.name)) ?? []), ...s.operations]);
    }
    if (calls.size) {
      add('clients', 'clients', 'Clients', 'Clients', '', {
        kind: 'Clients',
        title: 'Clients',
        facts: [],
        text: 'Whoever calls the HTTP APIs: a front end, another system, a person with curl.',
        lists: services
          .filter((s) => owns(s.name) && s.operations.length)
          .map((s) => ({
            title: `Calls ${s.title}`,
            items: s.operations.map((o) => ({ text: `${o.method ?? ''} ${o.path ?? ''} (${o.op_id})`.trim() })),
          })),
      });
    }
    for (const [target, ops] of calls) {
      edges.push({
        id: `op-${target}`,
        source: 'clients',
        target,
        style: { strokeDasharray: '2 3', stroke: 'var(--ss-text-3, #5c677b)' },
        markerEnd: arrow('var(--ss-text-3, #5c677b)'),
        label: ops.length === 1 ? ops[0].op_id : `${ops.length} operations`,
      });
    }
  }

  if (shows('data')) {
    for (const s of services) {
      if (!owns(s.name) || folded(s)) continue;
      for (const d of s.data_products) {
        const id = `dp-${s.name}-${d.stem}`;
        add(id, 'data', d.title, d.title, colorOf(s.domain), {
          kind: 'Data product',
          title: d.title,
          facts: [['Kept by', s.title]],
          href: `${props.base}/services/${s.name}/${d.stem}/`,
          hrefText: 'Open the data contract',
          lists: [],
        });
        edges.push({
          id: `e-${id}`,
          source: s.name,
          target: id,
          style: { stroke: 'var(--ss-kind-data, #0f766e)' },
          markerEnd: arrow('var(--ss-kind-data, #0f766e)'),
        });
      }
    }
  }

  // Every channel: who publishes, who listens.
  const flows = new Map<string, { producer: string; consumers: string[] }>();
  for (const e of channelEdges) {
    const f = flows.get(e.channel) ?? { producer: e.from, consumers: [] };
    f.consumers.push(e.to);
    flows.set(e.channel, f);
  }
  for (const u of unconsumed) if (!flows.has(u.channel)) flows.set(u.channel, { producer: u.producer, consumers: [] });

  const direct = new Map<string, string[]>();
  for (const [address, f] of flows) {
    const color = colorOf(byName.get(f.producer)?.domain ?? '');
    const from = rep(f.producer);
    const to = [...new Set(f.consumers.map(rep))];
    // A channel that never leaves a folded domain is inside its node.
    if (from.startsWith('domain-') && to.every((t) => t === from)) continue;
    const carried = messagesOn.get(address) ?? [];
    if (!shows('channel')) {
      // Without channel nodes the arrow goes service to service and is
      // named for what it carries.
      for (const t of to) direct.set(`${from}|${t}`, [...(direct.get(`${from}|${t}`) ?? []), address]);
      continue;
    }
    // Channels are nodes, not edge labels. They are things the specs name
    // and version, a fan-out can have several consumers, and two services
    // that both produce to each other would otherwise stack two labels on
    // one line. One pill per address, wired producer -> channel ->
    // consumer.
    const id = `chan-${address}`;
    add(id, 'channel', address, address, color, {
      kind: 'Channel',
      title: address,
      facts: [
        ['Carries', carried.join(', ') || 'not declared'],
        ['Published by', titleOf(f.producer)],
        ['Consumed by', f.consumers.map(titleOf).join(', ') || 'nobody yet'],
      ],
      href: `${props.base}/channels/${slug(address)}/`,
      hrefText: 'Open the channel',
      lists: [],
    });
    edges.push({
      id: `pub-${address}`,
      source: from,
      target: id,
      animated: animate,
      style: { stroke: color, strokeWidth: 1.5 },
      markerEnd: arrow(color),
      data: { carries: carried.join(', ') },
    });
    for (const t of to) {
      edges.push({
        id: `sub-${address}-${t}`,
        source: id,
        target: t,
        animated: animate,
        style: { stroke: color, strokeWidth: 1.5 },
        markerEnd: arrow(color),
      });
    }
    if (f.consumers.length === 0) {
      const sink = `sink-${address}`;
      add(sink, 'sink', 'no consumer yet', 'no consumer yet', '', {
        kind: 'Nobody yet',
        title: 'No consumer yet',
        facts: [['Channel', address]],
        text: 'No service in these specs declares that it listens here.',
        lists: [],
      });
      edges.push({
        id: `sub-${address}`,
        source: id,
        target: sink,
        style: { strokeDasharray: '5 4', stroke: 'var(--ss-text-3, #5c677b)' },
        markerEnd: arrow('var(--ss-text-3, #5c677b)'),
      });
    }
  }
  // A client that listens: from the channel when it is drawn.
  if (shows('clients') && shows('channel')) {
    for (const c of declared) {
      for (const address of c.consumes) {
        if (!nodes.some((n) => n.id === `chan-${address}`)) continue;
        edges.push({
          id: `sub-${address}-client-${c.name}`,
          source: `chan-${address}`,
          target: `client-${c.name}`,
          animated: animate,
          style: { stroke: grey, strokeWidth: 1.5 },
          markerEnd: arrow(grey),
        });
      }
    }
  }
  for (const [pair, addresses] of direct) {
    const [from, to] = pair.split('|');
    if (from === to) continue;
    const color = colorOf(byName.get(from)?.domain ?? '');
    edges.push({
      id: `flow-${pair}`,
      source: from,
      target: to,
      animated: animate,
      style: { stroke: color, strokeWidth: 1.5 },
      markerEnd: arrow(color),
      label: addresses.length === 1 ? addresses[0] : `${addresses.length} channels`,
    });
  }

  // multigraph: two services can share more than one channel, and each
  // of those edges needs its own lane rather than being merged away.
  const g = new dagre.graphlib.Graph({ multigraph: true });
  g.setGraph({ rankdir: 'TB', nodesep: 56, ranksep: 64, edgesep: 24, marginx: 16, marginy: 16 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of nodes) g.setNode(n.id, { width: n.width as number, height: n.height as number });
  for (const e of edges) {
    // Room for the label, so the layout routes round it and not under it.
    const label = typeof e.label === 'string' ? e.label : '';
    g.setEdge(e.source, e.target, { width: label.length * 6.8 + (label ? 12 : 0), height: label ? 20 : 0, labelpos: 'c' }, e.id);
  }
  dagre.layout(g);
  for (const n of nodes) {
    const pos = g.node(n.id);
    n.position = { x: pos.x - (n.width as number) / 2, y: pos.y - (n.height as number) / 2 };
  }
  for (const e of edges) {
    const laid = g.edge({ v: e.source, w: e.target, name: e.id }) as { points: Point[]; x?: number; y?: number };
    e.type = 'routed';
    e.data = { ...e.data, points: laid.points, labelAt: laid.x !== undefined ? { x: laid.x, y: laid.y } : undefined };
  }
  const size = g.graph() as { width?: number; height?: number };
  return { nodes, edges, info, names, domains, height: size.height ?? 400, width: size.width ?? 600 };
}

const domainsOf = (services: GraphService[]) => [...new Set(services.map((s) => s.domain).filter(Boolean))].sort();

/** The domain that a node is inside of while that domain is folded. */
function domainHolding(props: Props, id: string): string | undefined {
  const channel = id.startsWith('chan-') ? id.slice('chan-'.length) : null;
  const producer =
    channel &&
    (props.edges.find((e) => e.channel === channel)?.from ?? props.unconsumed.find((u) => u.channel === channel)?.producer);
  return props.services.find(
    (s) => s.name === id || s.name === producer || s.data_products.some((d) => id === `dp-${s.name}-${d.stem}`),
  )?.domain;
}

/** The view a link asked for. */
function readView(props: Props): { view: View; selected: string | null } {
  const services = props.focus ? 0 : props.services.length;
  const domains = domainsOf(props.services);
  // Past a dozen services a pill per channel is more ink than a reader can
  // follow, so the arrows go service to service until channels are asked for.
  const crowded = () => new Set<string>(services > BUSY ? ['channel'] : []);
  const packed = () => new Set<string>(startsFolded(services, domains.length) ? domains : []);
  if (typeof window === 'undefined') return { view: { hidden: crowded(), folded: packed() }, selected: null };
  const q = new URLSearchParams(window.location.search);
  const set = (key: string) => new Set((q.get(key) ?? '').split(',').filter((v) => v && v !== 'none'));
  const selected = q.get('node');
  const folded = q.has('fold') ? set('fold') : packed();
  // A link to a node opens the domain it is in: the node is what was sent.
  const holding = selected && domainHolding(props, selected);
  if (holding) folded.delete(holding);
  return { view: { hidden: q.has('hide') ? set('hide') : crowded(), folded }, selected };
}

type GraphData = Pick<Props, 'services' | 'clients' | 'calls' | 'channels' | 'edges' | 'unconsumed'>;

/** The graph, with its data in the page or, where the page names an
 * address for it, fetched: a large system's graph is most of its
 * overview's weight, and is not needed to read the page. */
export default function SystemGraph(props: Omit<Props, keyof GraphData> & Partial<GraphData> & { src?: string }) {
  const [data, setData] = useState<GraphData | null>(props.src ? null : (props as GraphData));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!props.src) return;
    let live = true;
    fetch(props.src)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((loaded) => live && setData(loaded as GraphData))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [props.src]);
  if (failed) {
    return (
      <p className="sc-graph-wait" role="status">
        The graph could not be loaded. Every arrow it draws is in the table.
      </p>
    );
  }
  if (!data) {
    return (
      <p className="sc-graph-wait" role="status">
        Loading the graph…
      </p>
    );
  }
  return <Graph {...props} {...data} />;
}

function Graph(props: Props) {
  const initial = useMemo(() => readView(props), []);
  const [view, setView] = useState<View>(initial.view);
  const [selected, setSelected] = useState<string | null>(initial.selected);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [find, setFind] = useState('');
  const [ready, setReady] = useState(false);
  // A finger that drags the canvas cannot also scroll the page, so on a
  // touch screen one finger belongs to the page and two to the graph.
  const [touch] = useState(() => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches);
  const flow = useRef<ReactFlowInstance | null>(null);
  const canvas = useRef<HTMLDivElement | null>(null);
  const graph = useMemo(() => buildGraph(props, view), [props, view]);
  const { nodes, edges, info, names } = graph;

  useEffect(() => {
    const root = document.documentElement;
    const read = () => setTheme(root.dataset.theme === 'dark' ? 'dark' : 'light');
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);

  // The view goes into the address as it changes, so the link in the
  // bar is always a link to what is on the screen.
  useEffect(() => {
    const url = new URL(window.location.href);
    const put = (key: string, value: string) => (value ? url.searchParams.set(key, value) : url.searchParams.delete(key));
    put('node', selected && info.has(selected) ? selected : '');
    const crowded = !props.focus && props.services.length > BUSY;
    const hide = [...view.hidden].sort().join(',');
    put('hide', crowded ? (hide === 'channel' ? '' : hide || 'none') : hide);
    // A packed graph opens folded, so the address says only what differs.
    const packed = !props.focus && startsFolded(props.services.length, domainsOf(props.services).length);
    const fold = [...view.folded].sort().join(',');
    put('fold', packed ? (fold === domainsOf(props.services).join(',') ? '' : fold || 'none') : fold);
    if (url.href !== window.location.href) window.history.replaceState(null, '', url);
  }, [selected, view, info]);

  useEffect(() => {
    const fit = () => flow.current?.fitView({ padding: 0.08, minZoom: READABLE, maxZoom: 1.1, duration: 200 });
    const timer = window.setTimeout(fit, 30);
    return () => window.clearTimeout(timer);
  }, [view]);

  const chosen = selected && info.has(selected) ? selected : null;

  const traced = useMemo(
    () => (chosen ? trace(chosen, edges, (id) => id.startsWith('chan-')) : null),
    [chosen, edges],
  );
  const connected = traced?.nodes ?? null;

  // On a graph too big to read whole, choosing a node brings it and its
  // neighbours up to a size that can be read.
  useEffect(() => {
    if (!connected || !ready || !flow.current) return;
    const timer = window.setTimeout(() => {
      const el = canvas.current;
      if (!flow.current || !el || flow.current.getZoom() >= 0.7) return;
      const lit = nodes.filter((n) => connected.has(n.id));
      const box = flow.current.getNodesBounds(lit);
      const zoom = Math.min(el.clientWidth / box.width, el.clientHeight / box.height) / 1.2;
      const node = nodes.find((n) => n.id === chosen);
      // Too spread out to be read together: the chosen node, in the middle.
      if (zoom < READABLE && node) {
        const { x, y } = node.position;
        flow.current.setCenter(x + (node.width ?? 0) / 2, y + (node.height ?? 0) / 2, { zoom: READABLE, duration: 250 });
        return;
      }
      flow.current.fitView({ nodes: lit.map(({ id }) => ({ id })), padding: 0.2, maxZoom: 1.1, duration: 250 });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [connected, ready]);

  const shownNodes = nodes.map((n) => {
    const dimmed = connected && !connected.has(n.id);
    const isSelected = n.id === chosen;
    return {
      ...n,
      selected: isSelected,
      style: {
        ...n.style,
        opacity: dimmed ? 0.2 : (n.style?.opacity as number) ?? 1,
        // The selection reads as a ring rather than a thicker border, so
        // nothing shifts by a pixel when it is picked.
        boxShadow: isSelected
          ? '0 0 0 3px var(--ss-accent-soft, #e8eefc), 0 0 0 4px var(--ss-accent, #2456e6)'
          : (n.style?.boxShadow as string),
      },
    };
  });
  const shownEdges = edges.map((e) => {
    const touches = e.source === chosen || e.target === chosen;
    const active = !traced || traced.arrows.has(e.id);
    // An arrow says what it carries once somebody asks about its end.
    const carries = (e.data as { carries?: string })?.carries;
    return {
      ...e,
      label: e.label ?? (touches && carries ? carries : undefined),
      animated: e.animated && active,
      style: { ...e.style, opacity: active ? 1 : 0.12 },
    };
  });

  // Selection comes from the graph itself, so a click and Enter on a
  // focused node are the same act.
  const onNodesChange = useCallback((changes: NodeChange[]) => {
    const picked = changes.find((c) => c.type === 'select' && c.selected);
    if (picked && picked.type === 'select') return setSelected(picked.id);
    if (changes.some((c) => c.type === 'select' && !c.selected)) setSelected(null);
  }, []);

  const toggle = (key: 'hidden' | 'folded', value: string) =>
    setView((v) => {
      const next = new Set(v[key]);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return { ...v, [key]: next };
    });

  const go = (text: string) => {
    const wanted = text.trim().toLowerCase();
    if (!wanted) return;
    const all = [...names.entries()];
    const hit =
      all.find(([id, label]) => label.toLowerCase() === wanted || id.toLowerCase() === wanted) ??
      all.find(([, label]) => label.toLowerCase().includes(wanted));
    if (hit) return setSelected(hit[0]);
    // Not drawn, because its domain is folded: open that, and choose it.
    const inside =
      props.services.find((s) => s.title.toLowerCase() === wanted || s.name.toLowerCase() === wanted) ??
      props.services.find((s) => s.title.toLowerCase().includes(wanted));
    if (!inside || !view.folded.has(inside.domain)) return;
    toggle('folded', inside.domain);
    setSelected(inside.name);
  };

  // Two fingers on a touch screen: pinch zooms about the point between
  // them and moving both pans. The library's own touch handling is off
  // there (panOnDrag), because it would also take the one finger that
  // scrolls the page.
  useEffect(() => {
    const el = canvas.current;
    if (!touch || !el) return;
    let from: { x: number; y: number; zoom: number; cx: number; cy: number; span: number } | null = null;
    const read = (e: TouchEvent) => {
      const box = el.getBoundingClientRect();
      const [a, b] = [e.touches[0], e.touches[1]];
      return {
        cx: (a.clientX + b.clientX) / 2 - box.left,
        cy: (a.clientY + b.clientY) / 2 - box.top,
        span: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1,
      };
    };
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !flow.current) return void (from = null);
      from = { ...flow.current.getViewport(), ...read(e) };
    };
    const move = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !from || !flow.current) return;
      e.preventDefault();
      const now = read(e);
      const zoom = Math.min(2, Math.max(0.15, (from.zoom * now.span) / from.span));
      // The graph point that was between the fingers stays between them.
      const gx = (from.cx - from.x) / from.zoom;
      const gy = (from.cy - from.y) / from.zoom;
      flow.current.setViewport({ x: now.cx - gx * zoom, y: now.cy - gy * zoom, zoom });
    };
    const end = () => void (from = null);
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, [touch, ready]);

  const about = chosen ? info.get(chosen) : null;
  const height = Math.round(Math.max(320, Math.min(props.height ?? 640, graph.height + 48)));
  const foldable = graph.domains.length > 1 || view.folded.size > 0;
  const listId = `sc-graph-names-${props.focus ?? 'all'}`;

  return (
    <div className="sc-graph-wrap">
      <div className="sc-graph-bar">
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            go(find);
          }}
        >
          <label>
            <span>Find</span>
            <input
              type="search"
              list={listId}
              value={find}
              placeholder="a service or a channel"
              onChange={(e) => setFind(e.target.value)}
            />
          </label>
          <datalist id={listId}>
            {[...new Set([...names.values(), ...(props.focus ? [] : props.services.map((s) => s.title))])].sort().map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          <button type="submit">Go</button>
        </form>
        <fieldset>
          <legend>Show</legend>
          {KINDS.map(([kind, label]) => (
            <label key={kind}>
              <input type="checkbox" checked={!view.hidden.has(kind)} onChange={() => toggle('hidden', kind)} />
              {label}
            </label>
          ))}
        </fieldset>
        {foldable && (
          <fieldset>
            <legend>Fold a domain</legend>
            {graph.domains.map((d) => (
              <label key={d}>
                <input type="checkbox" checked={view.folded.has(d)} onChange={() => toggle('folded', d)} />
                {d}
              </label>
            ))}
          </fieldset>
        )}
      </div>
      <p className="sc-graph-how">
        {touch
          ? 'Pinch to zoom and move the graph. One finger scrolls the page.'
          : 'Drag to move the graph. Zoom with the buttons, or hold Ctrl (⌘ on a Mac) and scroll.'}
      </p>
      <div className="sc-graph-body">
        <div
          ref={canvas}
          className={`sc-graph-canvas${touch ? ' sc-graph-touch' : ''}`}
          style={{ height: `min(${height}px, 60vh)` }}
          role="group"
          aria-label="System graph: services, the channels between them, and their data products. The same arrows are listed in the table below."
        >
          <ReactFlow
            nodes={shownNodes}
            edges={shownEdges}
            edgeTypes={edgeTypes}
            colorMode={theme}
            fitView
            fitViewOptions={{ padding: 0.08, minZoom: READABLE, maxZoom: 1.1 }}
            minZoom={0.15}
            // The wheel belongs to the page: a graph that zooms under the
            // cursor traps a reader who is only scrolling past it.
            zoomOnScroll={false}
            preventScrolling={false}
            panOnDrag={!touch}
            zoomOnPinch={!touch}
            nodesConnectable={false}
            nodesDraggable={false}
            edgesFocusable={false}
            onInit={(instance) => {
              flow.current = instance;
              setReady(true);
            }}
            onNodesChange={onNodesChange}
            onNodeDoubleClick={(_evt, node) => {
              const href = info.get(node.id)?.href;
              if (href && node.id !== props.focus) window.location.assign(href);
            }}
            onPaneClick={() => setSelected(null)}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={18} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
        <aside className="sc-graph-panel" aria-live="polite" aria-label="About the selected node">
          {about ? (
            <>
              <p className="sc-graph-panel-kind">{about.kind}</p>
              <p className="sc-graph-panel-title">{about.title}</p>
              {about.text && <p>{about.text}</p>}
              {about.facts.length > 0 && (
                <dl>
                  {about.facts.map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {about.lists
                .filter((l) => l.items.length > 0)
                .map((l) => (
                  <div key={l.title}>
                    <p className="sc-graph-panel-kind">{l.title}</p>
                    <ul>
                      {l.items.map((i) => (
                        <li key={i.text}>
                          {i.href ? <a href={i.href}>{i.text}</a> : i.text}
                          {i.note && <> {i.note}</>}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              {about.href && chosen !== props.focus && (
                <p>
                  <a className="sc-graph-panel-open" href={about.href}>
                    {about.hrefText} →
                  </a>
                </p>
              )}
            </>
          ) : (
            <>
              <p className="sc-graph-panel-kind">Nothing selected</p>
              <p>
                Select a node to see what it is, who owns it and what it carries; what it
                reaches stays lit, through its channels to who listens, and the rest fades. Tab reaches every node and Enter selects it.
              </p>
              <p>The address of this page keeps the selection and the filters, so a view can be shared.</p>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}

// What the system graph decides without drawing anything: how it opens,
// and what a selection lights. Kept apart from the component so that both
// can be tested, and so that a page can say how its graph will open.

/** More services than this and the graph starts out simplified: its
 * arrows go service to service, and its domains are folded. */
export const BUSY = 12;
/** More than this and it starts folded even where there is one domain. */
export const PACKED = 30;

/** Whether the graph opens with each domain folded to one node: the
 * system's shape first, a domain's services when it is unfolded. One
 * domain folded is one node, which says nothing until there is no
 * reading the services either. */
export const startsFolded = (services: number, domains: number) =>
  services > PACKED || (services > BUSY && domains > 1);

export interface Arrow {
  id: string;
  source: string;
  target: string;
}

/** What a selected node is connected to. A channel is what carries a
 * message and not who it reaches, so the trace goes on through one: to
 * who listens where the node publishes, and to who publishes where it
 * listens. Not to the others who listen to the same channel: they are
 * nothing to the selected node. */
export function trace(
  chosen: string,
  arrows: Arrow[],
  isChannel: (id: string) => boolean,
): { nodes: Set<string>; arrows: Set<string> } {
  const nodes = new Set([chosen]);
  const lit = new Set<string>();
  const light = (a: Arrow) => {
    lit.add(a.id);
    nodes.add(a.source);
    nodes.add(a.target);
  };
  for (const a of arrows) {
    if (a.source === chosen) {
      light(a);
      if (isChannel(a.target)) arrows.filter((b) => b.source === a.target).forEach(light);
    } else if (a.target === chosen) {
      light(a);
      if (isChannel(a.source)) arrows.filter((b) => b.target === a.source).forEach(light);
    }
  }
  return { nodes, arrows: lit };
}

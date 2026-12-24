// The sidebar, built from specs.json. Plain JavaScript: astro.config.mjs
// reads it for the pages that belong to no service, and a service's own
// pages read it for theirs.
//
// A small suite lists every service with its pages, as a map of the
// system. That does not scale: the sidebar is in every page, so a list
// of every page makes the site grow with the square of the suite. Past
// COMPACT services it lists the domains, and a service's pages appear
// only on that service's pages, under its domain.

/** Past a handful of services every group open is a wall: they start
 * closed, and the one holding the current page opens itself. */
export const MANY = 8;

/** Past this many services the sidebar lists domains, not services. */
export const COMPACT = 30;

const statusBadge = {
  draft: { text: 'draft', variant: 'note' },
  deprecated: { text: 'deprecated', variant: 'caution' },
};

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';

/** Where a domain's services are listed: its own page when the suite
 * declares the domain, the services index at its heading otherwise. */
export const domainLink = (label, name) => (name ? `/domains/${name}/` : `/services/#${slug(label)}`);
export const domainAnchor = slug;

// Reading order: contract → events → data → acceptance criteria → service levels → context → changelog.
export function servicePages(s) {
  const byKind = (kind) => s.artifacts.filter((a) => a.kind === kind);
  const pages = [{ label: 'Overview', link: `/services/${s.name}/` }];
  for (const a of byKind('openapi'))
    pages.push({ label: 'API Contract (OpenAPI)', link: `/services/${s.name}/${a.stem}/` });
  for (const a of byKind('asyncapi'))
    pages.push({ label: 'Events (AsyncAPI)', link: `/services/${s.name}/${a.stem}/` });
  const contracts = byKind('data-contract');
  for (const a of contracts)
    pages.push({
      label: contracts.length > 1 ? `Data: ${a.odcs?.name ?? a.stem}` : 'Data (Data Contracts)',
      link: `/services/${s.name}/${a.stem}/`,
    });
  if (byKind('feature').length)
    pages.push({ label: 'Acceptance criteria', link: `/services/${s.name}/features/` });
  if (byKind('slo').length)
    pages.push({ label: 'Service levels', link: `/services/${s.name}/slos/` });
  for (const a of byKind('doc'))
    pages.push({ label: a.label ?? a.summary ?? a.stem, link: `/services/${s.name}/${a.stem}/` });
  if (s.changelog.length)
    pages.push({ label: 'Changelog', link: `/services/${s.name}/changelog/` });
  return pages;
}

/** The links every page has, above the services. */
function topLinks(specs) {
  const services = specs.services ?? [];
  return [
    { label: 'Overview', link: '/' },
    // Only on a build whose specs differ from their base: a pull
    // request's preview. What the change does and who it reaches.
    ...(specs.change
      ? [{
          label: 'This change',
          link: '/change/',
          badge:
            specs.change.allowed === false
              ? { text: 'refused', variant: 'danger' }
              : specs.change.allowed === true
                ? { text: 'allowed', variant: 'success' }
                : { text: 'preview', variant: 'note' },
        }]
      : []),
    // Asking comes before building: the specs answer questions for
    // anyone, agents included, and that is the cheapest way in.
    { label: 'Ask these specs', link: '/ask/' },
    { label: 'Drive an implementation', link: '/implementing/' },
    { label: 'Build a consumer', link: '/consuming/' },
    // The system by element, not by file: every channel and every
    // field, wherever it is declared.
    ...(services.some((s) => (s.channels ?? []).length) ? [{ label: 'Channels', link: '/channels/' }] : []),
    { label: 'Fields', link: '/fields/' },
    // What is built on the system, once the suite declares any.
    ...((specs.clients ?? []).length ? [{ label: 'Clients', link: '/clients/' }] : []),
    // What the system depends on and does not specify, once it declares any.
    ...((specs.externals ?? []).length ? [{ label: 'External systems', link: '/externals/' }] : []),
    // The business problem areas, once the suite declares them.
    ...((specs.domains ?? []).length ? [{ label: 'Domains', link: '/domains/' }] : []),
    // Who owns what, once the suite declares its teams.
    ...((specs.teams ?? []).length ? [{ label: 'Teams', link: '/teams/' }] : []),
    { label: "What's new", link: '/whats-new/' },
  ];
}

/** Every service with its pages, grouped by domain once a system spans
 * more than one - the sidebar then reads as the system's map. */
function everyService(specs) {
  const services = specs.services ?? [];
  const entry = (s) => ({
    label: s.title,
    items: servicePages(s),
    collapsed: services.length > MANY,
    ...(statusBadge[s.status] ? { badge: statusBadge[s.status] } : {}),
  });
  const domains = [...new Set(services.map((s) => s.domain).filter(Boolean))].sort();
  return domains.length > 1
    ? domains.map((domain) => ({ label: domain, items: services.filter((s) => s.domain === domain).map(entry) }))
    : services.map(entry);
}

/** The domains, each a link to where its services are listed. On a
 * service's pages its own domain is open: the service with its pages,
 * and its neighbours in the domain as links. */
function byDomain(specs, current) {
  const services = specs.services ?? [];
  const here = current ? services.find((s) => s.name === current) : null;
  const domains = new Map();
  for (const s of services) {
    const label = s.domain || 'No domain';
    if (!domains.has(label)) domains.set(label, { label, name: s.domain_name ?? null, services: [] });
    domains.get(label).services.push(s);
  }
  const items = [{ label: 'All services', link: '/services/' }];
  for (const d of [...domains.values()].sort((a, b) => (a.label < b.label ? -1 : 1))) {
    const link = domainLink(d.label, d.name);
    if (!here || (here.domain || 'No domain') !== d.label) {
      items.push({ label: d.label, link, badge: { text: String(d.services.length), variant: 'default' } });
      continue;
    }
    // A domain of very many services lists the one being read alone.
    const listed = d.services.length > COMPACT ? [here] : d.services;
    items.push({
      label: d.label,
      collapsed: false,
      items: [
        { label: `All of ${d.label}`, link },
        ...listed.map((s) =>
          s.name === here.name
            ? { label: s.title, items: servicePages(s), collapsed: false, ...(statusBadge[s.status] ? { badge: statusBadge[s.status] } : {}) }
            : { label: s.title, link: `/services/${s.name}/`, ...(statusBadge[s.status] ? { badge: statusBadge[s.status] } : {}) },
        ),
      ],
    });
  }
  return [{ label: 'Services', items }];
}

/** Whether this suite's sidebar lists domains rather than every service. */
export const compact = (specs) => (specs.services ?? []).length > COMPACT;

/** The sidebar of a page: `current` names the service the page belongs
 * to, where it belongs to one. */
export function sidebarFor(specs, current = null) {
  return [...topLinks(specs), ...(compact(specs) ? byDomain(specs, current) : everyService(specs))];
}

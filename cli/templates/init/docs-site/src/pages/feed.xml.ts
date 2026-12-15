// The system's release history as an Atom feed: one entry per release
// of a service, newest first.
import type { APIRoute } from 'astro';
import { LEVEL_LABELS, allReleases, releaseHref, system } from '../lib/specs';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const GET: APIRoute = ({ site, url }) => {
  const origin = (site ?? url).origin;
  const abs = (path: string) => `${origin}${path}`;
  const self = abs(`${import.meta.env.BASE_URL.replace(/\/$/, '')}/feed.xml`);
  const entries = allReleases.slice(0, 50).map(({ service, release }) => {
    const href = abs(releaseHref(service.name, release.version));
    const lines = (release.changes ?? []).flatMap((c) => [
      `${c.path.split('/').pop()} ${c.from ?? 'new'} -> ${c.to ?? 'retired'} (${LEVEL_LABELS[c.level]})`,
      ...c.added.map((e) => `  added ${e}`),
      ...c.changed.map((e) => `  changed ${e}`),
      ...c.removed.map((e) => `  removed ${e}`),
    ]);
    const summary = lines.length ? lines.join('\n') : release.commits.join('\n');
    const level = release.level && release.level !== 'none' ? ` (${LEVEL_LABELS[release.level]})` : '';
    return [
      '  <entry>',
      `    <title>${esc(`${service.title} v${release.version}${level}`)}</title>`,
      `    <id>${esc(href)}</id>`,
      `    <link href="${esc(href)}"/>`,
      `    <updated>${release.date ?? '1970-01-01'}T00:00:00Z</updated>`,
      `    <summary>${esc(summary)}</summary>`,
      '  </entry>',
    ].join('\n');
  });
  const updated = allReleases[0]?.release.date ?? '1970-01-01';
  const body = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    `  <title>${esc(`${system.title}: what's new`)}</title>`,
    `  <id>${esc(self)}</id>`,
    `  <link rel="self" href="${esc(self)}"/>`,
    `  <updated>${updated}T00:00:00Z</updated>`,
    `  <author><name>${esc(system.title)}</name></author>`,
    ...entries,
    '</feed>',
    '',
  ].join('\n');
  return new Response(body, { headers: { 'Content-Type': 'application/atom+xml; charset=utf-8' } });
};

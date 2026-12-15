// The demo suite as the landing page shows it, read from the specs of
// record at build time. Nothing about the suite is typed into the page,
// so the page cannot disagree with it.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

const KINDS: Record<string, { kind: string; label: string }> = {
  openapi: { kind: 'openapi', label: 'OpenAPI' },
  asyncapi: { kind: 'asyncapi', label: 'AsyncAPI' },
  'data-contract': { kind: 'data', label: 'ODCS' },
  feature: { kind: 'feature', label: 'Gherkin' },
};

export interface DemoService {
  name: string;
  version: string;
  artifacts: { kind: string; label: string; file: string; v: string }[];
  produces: string[];
}

/** One service of the suite in ../specs, the website's sibling. */
export function demoService(name: string): DemoService {
  const file = path.resolve(process.cwd(), '..', 'specs', name, 'service.yaml');
  const m = parse(readFileSync(file, 'utf8'));
  return {
    name: m.name,
    version: String(m.version),
    artifacts: (m.artifacts ?? [])
      .filter((a: any) => a.kind in KINDS)
      .map((a: any) => ({ ...KINDS[a.kind], file: path.basename(a.path), v: String(a.version) })),
    produces: m.produces ?? [],
  };
}

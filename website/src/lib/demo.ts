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

/** The demo suite as the MCP tools read it: declared artifacts as text. */
function demoBundle() {
  const specs = path.resolve(process.cwd(), '..', 'specs');
  const read = (file: string) => {
    try {
      return readFileSync(file, 'utf8');
    } catch {
      return null;
    }
  };
  const services = ['orders', 'payments'].flatMap((dir) => {
    const manifestYaml = read(path.join(specs, dir, 'service.yaml'));
    if (manifestYaml === null) return [];
    const files: Record<string, string> = {};
    for (const a of parse(manifestYaml).artifacts ?? []) {
      const body = read(path.join(specs, dir, a.path));
      if (body !== null) files[a.path] = body;
    }
    return [{ dir, manifestYaml, files }];
  });
  return { services, systemYaml: read(path.join(specs, 'system.yaml')) };
}

/** A tool call as the page prints it. */
export const callText = (tool: string, args: Record<string, unknown>) =>
  `${tool}(${Object.entries(args).map(([k, v]) => (typeof v === 'string' ? JSON.stringify(v) : `${k}=${v}`)).join(', ')})`;

/** Run one of the MCP tools over the demo suite, as the server would.
 * The page shows what comes back, so an example cannot outlive the specs:
 * a call that fails fails the build. */
export async function ask(tool: string, args: Record<string, unknown>): Promise<any> {
  // The tools built for a page: sysspec-mcp's browser build, this repo's own.
  const { createTools } = await import('../../../mcp/dist/browser.mjs');
  const out = await createTools(demoBundle()).call(tool, args);
  if (!out.ok) throw new Error(`landing page: ${callText(tool, args)} failed: ${out.error}`);
  return out.result;
}

// The system graph's data, for the overview of a suite of many services:
// the page names this address and the graph fetches it, so the overview
// is not most of a megabyte before anything is drawn. A small suite
// carries the data in the page, and has no such file.
import type { APIRoute } from 'astro';
import { graphData, manyServices } from '../lib/specs';

export function getStaticPaths() {
  return manyServices ? [{ params: { graph: 'graph' } }] : [];
}

export const GET: APIRoute = () =>
  new Response(JSON.stringify(graphData()), { headers: { 'content-type': 'application/json' } });

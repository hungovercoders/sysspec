// The lists the Ask page's forms choose from - every service's messages,
// operations, artifacts and a sample payload for each message - for a
// suite of many services: the page fetches this once for both its forms
// rather than carrying it twice. A small suite carries its lists in the
// page, and has no such file.
import type { APIRoute } from 'astro';
import { choices } from '../lib/ask';
import { manyServices } from '../lib/specs';

export function getStaticPaths() {
  return manyServices ? [{ params: { choices: 'ask-choices' } }] : [];
}

export const GET: APIRoute = async () =>
  new Response(JSON.stringify(await choices()), { headers: { 'content-type': 'application/json' } });

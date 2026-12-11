// Record or undo a sale by hand. Nothing is charged here; this is his own tally.
import { bad, json, locked, kvGet, kvPut, randHex } from '../_lib.js';

const SALE_PRODUCTS = ['basic', 'sukhvaan'];

export async function onRequestPost({ request, env }) {
  const gate = await locked(request, env);
  if (gate) return gate;
  const body = await request.json().catch(() => null);
  const product = String(body?.product || '');
  if (!SALE_PRODUCTS.includes(product)) return bad('unknown product');

  const log = (await kvGet(env, 'sales:log', [])) || [];
  const entry = { id: randHex(6), product, ts: new Date().toISOString() };
  log.push(entry);
  while (log.length > 1000) log.shift();
  await kvPut(env, 'sales:log', log);
  return json({ ok: true, entry });
}

export async function onRequestDelete({ request, env }) {
  const gate = await locked(request, env);
  if (gate) return gate;
  const id = new URL(request.url).searchParams.get('id') || '';
  const log = (await kvGet(env, 'sales:log', [])) || [];
  const next = log.filter((s) => s.id !== id);
  if (next.length === log.length) return bad('no such entry', 404);
  await kvPut(env, 'sales:log', next);
  return json({ ok: true, removed: id });
}

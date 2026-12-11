import { bad, json, locked, kvGet, kvPut } from '../_lib.js';

export async function onRequestPost({ request, env }) {
  const gate = await locked(request, env);
  if (gate) return gate;
  const body = await request.json().catch(() => null);
  if (!body) return bad('bad json');
  const current = (await kvGet(env, 'prices', null)) || { free: 0, sukhvaan: 499 };
  const next = { ...current };
  if (body.sukhvaan !== undefined) {
    const n = Number(body.sukhvaan);
    if (!Number.isInteger(n) || n < 1 || n > 100000) return bad('price must be a whole number of rupees');
    next.sukhvaan = n;
  }
  next.updated = new Date().toISOString();
  await kvPut(env, 'prices', next);
  return json({ ok: true, prices: next });
}

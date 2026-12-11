import { json, locked, kvGet, readFiles, PRODUCTS } from '../_lib.js';

export async function onRequestGet({ request, env }) {
  const gate = await locked(request, env);
  if (gate) return gate;
  const pin = await kvGet(env, 'pin', null);
  const prices = (await kvGet(env, 'prices', null)) || { free: 0, sukhvaan: 499 };
  const files = await readFiles(env);
  const key = await env.STORE.get('key');
  const counts = {};
  for (const p of PRODUCTS) counts[p] = Number((await env.STORE.get(`count:${p}`)) || 0);
  return json({
    ok: true, pinSet: Boolean(pin), prices,
    files: Object.fromEntries(PRODUCTS.map((p) => [p, files[p] || null])),
    counts, keySaved: Boolean(key), storage: 'github', repo: env.GITHUB_REPO,
  });
}

// Public state the site reads: prices and what is downloadable. No secrets.
import { json, kvGet, readFiles, PRODUCTS } from './_lib.js';

export async function onRequestGet({ env }) {
  const prices = (await kvGet(env, 'prices', null)) || { free: 0, sukhvaan: 499 };
  const files = await readFiles(env);
  const out = {};
  for (const p of PRODUCTS) {
    const f = files[p];
    out[p] = f ? { name: f.name, size: f.size, url: `/api/download/${p}`, updated: f.updated } : null;
  }
  const key = await env.STORE.get('key');
  return json({ ok: true, prices, files: out, chatReady: Boolean(key) });
}

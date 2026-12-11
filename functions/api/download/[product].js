// The public download: count the hit, then hand the file over.
import { bad, readFiles, PRODUCTS } from '../_lib.js';

export async function onRequestGet({ env, params }) {
  const product = params.product;
  if (!PRODUCTS.includes(product)) return bad('unknown product', 404);
  const files = await readFiles(env);
  const file = files[product];
  if (!file?.url) return bad('nothing uploaded for that product yet', 404);
  try {
    const total = Number((await env.STORE.get(`count:${product}`)) || 0) + 1;
    await env.STORE.put(`count:${product}`, String(total));
    const dkey = `count:${product}:${new Date().toISOString().slice(0, 10)}`;
    await env.STORE.put(dkey, String(Number((await env.STORE.get(dkey)) || 0) + 1), { expirationTtl: 7776000 });
  } catch {}
  return new Response(null, { status: 302, headers: { location: file.url, 'cache-control': 'no-store' } });
}

// The public download: count the hit, then hand the file over.
import { bad, readFiles, release, PRODUCTS, locked } from '../_lib.js';

export async function onRequestGet({ request, env, params }) {
  const product = params.product;
  if (!PRODUCTS.includes(product)) return bad('unknown product', 404);

  /* Only the free build is public. A paid build that is uploaded here must not be
     downloadable by anyone who guesses the URL, so it needs his session. */
  if (product !== 'free') {
    const gate = await locked(request, env);
    if (gate) return bad('not found', 404);
  }
  const files = await readFiles(env);
  let file = files[product];

  // Before he uploads anything through the panel, fall back to the APK that is
  // already on the release, so the free button never breaks.
  if (!file?.url && product === 'free') {
    try {
      const rel = await release(env);
      const asset = (rel.assets || []).find((a) => /^maria.*\.apk$/i.test(a.name));
      if (asset) file = { name: asset.name, size: asset.size, assetId: asset.id, url: asset.browser_download_url };
    } catch {}
  }

  if (!file?.url) return bad('nothing uploaded for that product yet', 404);
  try {
    const total = Number((await env.STORE.get(`count:${product}`)) || 0) + 1;
    await env.STORE.put(`count:${product}`, String(total));
    const dkey = `count:${product}:${new Date().toISOString().slice(0, 10)}`;
    await env.STORE.put(dkey, String(Number((await env.STORE.get(dkey)) || 0) + 1), { expirationTtl: 7776000 });
  } catch {}
  return new Response(null, { status: 302, headers: { location: file.url, 'cache-control': 'no-store' } });
}

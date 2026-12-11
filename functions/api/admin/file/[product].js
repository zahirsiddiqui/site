// Upload, replace and delete the file for one product.
// The file itself goes to a GitHub Release: free, no card, no storage bill.
import { bad, json, locked, readFiles, kvPut, release, gh, PRODUCTS } from '../../_lib.js';

const MAX = 60 * 1024 * 1024;
const TYPES = { apk: 'application/vnd.android.package-archive', zip: 'application/zip', pdf: 'application/pdf' };
const cleanName = (name) =>
  String(name || 'file').replace(/[^\w.\-]+/g, '-').replace(/^-+/, '').slice(0, 80) || 'file';

export async function onRequestPost({ request, env, params }) {
  const gate = await locked(request, env);
  if (gate) return gate;
  const product = params.product;
  if (!PRODUCTS.includes(product)) return bad('unknown product', 404);

  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!file || typeof file === 'string') return bad('no file in the request');
  if (file.size > MAX) return bad(`that file is ${(file.size / 1048576).toFixed(1)} MB, the limit is 60 MB`, 413);

  const name = cleanName(file.name);
  const ext = (name.split('.').pop() || '').toLowerCase();
  const bytes = await file.arrayBuffer();
  const rel = await release(env);
  const files = await readFiles(env);
  const previous = files[product];

  if (previous?.assetId) {
    await gh(env, `/repos/${env.GITHUB_REPO}/releases/assets/${previous.assetId}`, { method: 'DELETE' });
  }

  const upload = await fetch(
    `https://uploads.github.com/repos/${env.GITHUB_REPO}/releases/${rel.id}/assets?name=${encodeURIComponent(name)}`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.GITHUB_TOKEN}`,
        'content-type': TYPES[ext] || 'application/octet-stream',
        'content-length': String(bytes.byteLength),
        'user-agent': 'maira-admin',
        accept: 'application/vnd.github+json',
      },
      body: bytes,
    }
  );

  const asset = await upload.json().catch(() => null);
  if (!upload.ok || !asset?.id) return bad(`GitHub refused the upload (${upload.status})`, 502);

  files[product] = {
    name: asset.name, size: asset.size, assetId: asset.id, url: asset.browser_download_url,
    type: TYPES[ext] || 'application/octet-stream', updated: new Date().toISOString(),
  };
  await kvPut(env, 'files', files);
  return json({ ok: true, file: files[product] });
}

export async function onRequestDelete({ request, env, params }) {
  const gate = await locked(request, env);
  if (gate) return gate;
  const product = params.product;
  if (!PRODUCTS.includes(product)) return bad('unknown product', 404);
  const files = await readFiles(env);
  const current = files[product];
  if (!current) return json({ ok: true, file: null });
  if (current.assetId) {
    await gh(env, `/repos/${env.GITHUB_REPO}/releases/assets/${current.assetId}`, { method: 'DELETE' });
  }
  delete files[product];
  await kvPut(env, 'files', files);
  return json({ ok: true, file: null });
}

// The Gemini key. Written once by him, stored server side, never read back out.
import { bad, json, locked } from '../_lib.js';

export async function onRequestPost({ request, env }) {
  const gate = await locked(request, env);
  if (gate) return gate;
  const body = await request.json().catch(() => null);
  const key = String(body?.key || '').trim();
  if (!/^[A-Za-z0-9._-]{20,200}$/.test(key)) return bad('that does not look like a key');
  const probe = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`, { headers: { accept: 'application/json' } });
  if (!probe.ok) {
    // Say what Google actually said, so a bad key is diagnosable from the panel.
    let why = '';
    try {
      const body = await probe.json();
      why = body?.error?.message || '';
    } catch {}
    return bad('Google rejected that key' + (why ? ': ' + why.slice(0, 160) : ' (' + probe.status + ')'), 400);
  }
  await env.STORE.put('key', key);
  return json({ ok: true, keySaved: true });
}

export async function onRequestDelete({ request, env }) {
  const gate = await locked(request, env);
  if (gate) return gate;
  await env.STORE.delete('key');
  return json({ ok: true, keySaved: false });
}

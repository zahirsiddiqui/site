// Voice. The browser records a short clip, this function turns it into text with
// his own key (which never leaves the server), and the page then asks /api/chat.
import { bad, json } from './_lib.js';

const MODEL = 'gemini-3.8-flash';
const MAX = 8 * 1024 * 1024;

export async function onRequestGet({ env }) {
  const key = await env.STORE.get('key');
  return json({ ok: true, ready: Boolean(key) });
}

export async function onRequestPost({ request, env }) {
  const key = await env.STORE.get('key');
  if (!key) return json({ ok: false, error: 'not switched on yet' }, 503);

  const type = (request.headers.get('content-type') || '').split(';')[0];
  if (!/^audio\//.test(type)) return bad('send audio');

  const buf = await request.arrayBuffer();
  if (!buf.byteLength) return bad('empty recording');
  if (buf.byteLength > MAX) return bad('recording too long', 413);

  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 4096) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 4096));

  const body = {
    contents: [{
      role: 'user',
      parts: [
        { text: 'Transcribe this recording exactly as spoken. Reply with the words only. If there is no speech, reply with the single word: nothing.' },
        { inlineData: { mimeType: type, data: btoa(bin) } },
      ],
    }],
    generationConfig: { temperature: 0, maxOutputTokens: 200 },
  };

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(key)}`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) return json({ ok: false, error: data?.error?.message || `upstream ${res.status}` }, 502);

  const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join(' ').trim();
  if (!text || /^nothing$/i.test(text)) return json({ ok: false, error: 'I did not catch that. Try again.' }, 422);
  return json({ ok: true, transcript: text });
}

// Speech for the answers, from Gemini's own voice models, never the device voice.
// The key stays here. Identical text is cached so a repeat question is not billed twice.
import { bad, json, sha256hex, rateLimit, aiBudget, clientIp, SEC, friendlyAiError } from './_lib.js';

const MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];
const VOICE = 'Aoede';           // warm, unhurried; handles Hindi words inside English
const MAX_CHARS = 700;

function wavHeader(dataLen, rate) {
  const buf = new ArrayBuffer(44);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + dataLen, true); w(8, 'WAVE');
  w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, dataLen, true);
  return new Uint8Array(buf);
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function onRequestPost({ request, env }) {
  if (!(await rateLimit(env, 'tts', clientIp(request), 80))) {
    return json({ ok: false, error: 'too many requests from this connection, try again in an hour' }, 429);
  }
  const key = await env.STORE.get('key');
  if (!key) return json({ ok: false, error: 'not switched on yet' }, 503);

  const body = await request.json().catch(() => null);
  const text = String(body?.text || '').trim().slice(0, MAX_CHARS);
  if (!text) return bad('no text');

  const cacheKey = 'tts:' + (await sha256hex(VOICE + '|' + text));
  const cached = await env.STORE.get(cacheKey);
  if (cached) {
    const bytes = b64ToBytes(cached);
    return new Response(bytes, { headers: { ...SEC, 'content-type': 'audio/wav', 'cache-control': 'private, max-age=86400' } });
  }

  /* Speak Hindi as Hindi, not Devanagari read in an English accent. */
  const devanagari = /[\u0900-\u097F]/.test(text);
  const languageCode = devanagari ? 'hi-IN' : 'en-IN';

  const payload = JSON.stringify({
    contents: [{ role: 'user', parts: [{ text }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        languageCode,
        voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } },
      },
    },
  });

  if (!(await aiBudget(env))) {
    return json({ ok: false, error: 'the assistant has reached its daily limit, try again tomorrow' }, 429);
  }

  let res = null, data = null, lastError = 'no voice model answered', lastStatus = 502;
  for (const model of MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: payload }
      );
      data = await res.json().catch(() => null);
      if (res.ok) break;
      lastError = data?.error?.message || `upstream ${res.status}`;
      lastStatus = res.status;
      if (res.status !== 429 && res.status !== 503 && res.status !== 500) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    if (res && res.ok) break;
  }

  if (!res || !res.ok) return json({ ok: false, error: friendlyAiError(lastError, 'the voice could not be made just now') }, lastStatus === 429 ? 429 : 502);

  const part = (data?.candidates?.[0]?.content?.parts || []).find((p) => p.inlineData || p.inline_data);
  const inline = part?.inlineData || part?.inline_data;
  if (!inline?.data) return json({ ok: false, error: 'no audio came back' }, 502);

  const mime = String(inline.mimeType || inline.mime_type || '');
  const pcm = b64ToBytes(inline.data);
  let wav;
  if (/wav|mpeg|mp3|ogg/i.test(mime)) {
    wav = pcm; // already a container the browser can play
  } else {
    const rate = Number((mime.match(/rate=(\d+)/) || [])[1] || 24000);
    const head = wavHeader(pcm.length, rate);
    wav = new Uint8Array(head.length + pcm.length);
    wav.set(head, 0);
    wav.set(pcm, head.length);
  }

  // cache as base64 so it can be handed back byte for byte
  try {
    let bin = '';
    for (let i = 0; i < wav.length; i += 4096) bin += String.fromCharCode.apply(null, wav.subarray(i, i + 4096));
    await env.STORE.put(cacheKey, btoa(bin), { expirationTtl: 60 * 60 * 24 * 30 });
  } catch {}

  return new Response(wav, { headers: { ...SEC, 'content-type': 'audio/wav', 'cache-control': 'private, max-age=86400' } });
}

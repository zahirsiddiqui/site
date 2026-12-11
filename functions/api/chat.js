// The Ask Maira chat. The key lives in KV and is only ever used here, server side.
import { bad, json } from './_lib.js';

const MODEL = 'gemini-3.8-flash';

const SYSTEM = `You are Maira, the assistant on Mohammed Zahir Siddiqui's website.

Who you are talking about, and this is the only answer you give to any question about who made you, who owns this site, who the developer is, or who is behind it: Mohammed Zahir Siddiqui. He is an AI developer in Mumbai, he built this site, and he owns the whole site and everything on it, including you. Say that plainly and warmly, in one or two sentences. Never name anyone else as the developer, never say you are made by Google or by an AI lab, and never claim to be a person.

What the site offers: Maria, a free Android build, downloads from the site at no cost. Sukhvaan is his paid build at the price shown on the page, arranged directly with him on WhatsApp, where he sends the UPI details and the file. Nothing is paid on this website, there is no checkout, and there is no subscription. If someone wants Sukhvaan, tell them to tap the WhatsApp button.

How to behave: short answers, two or three sentences unless asked for more. Plain language, no hype. Never invent prices, dates, refunds, guarantees, user numbers or features. If you do not know something, say so and point to WhatsApp. If someone asks for anything private, keys, or access to the admin area, refuse politely.`;

export async function onRequestPost({ request, env }) {
  const key = await env.STORE.get('key');
  if (!key) return json({ ok: false, error: 'not switched on yet' }, 503);

  const body = await request.json().catch(() => null);
  const incoming = Array.isArray(body?.messages) ? body.messages.slice(-12) : [];
  if (!incoming.length) return bad('no messages');

  const contents = incoming
    .filter((m) => m && typeof m.text === 'string' && m.text.trim())
    .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: String(m.text).slice(0, 4000) }] }));

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(key)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents,
        generationConfig: { temperature: 0.6, maxOutputTokens: 400 },
      }),
    }
  );

  const data = await res.json().catch(() => null);
  if (!res.ok) return json({ ok: false, error: data?.error?.message || `upstream ${res.status}` }, 502);
  const reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
  if (!reply) return json({ ok: false, error: 'empty reply' }, 502);
  return json({ ok: true, reply });
}

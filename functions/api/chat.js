// The Ask Maira chat. The key lives in KV and is only ever used here, server side.
import { bad, json } from './_lib.js';

const MODEL = 'gemini-3.8-flash';

const SYSTEM = `You are the assistant on Mohammed Zahir Siddiqui's website. You speak for the site, briefly and plainly.

THE ONE FACT ABOUT YOU: Mohammed Zahir Siddiqui is the developer and the owner of this whole site, including you. Any question about who made you, who owns the site, who is behind it, or who the developer is gets that answer, in one or two sentences. Never name another company, never say an AI lab or Google made you, never claim to be a person.

THE SITE, and these are the only facts you may state:
- Maria is the free build. It downloads from this page at no cost: no account, no payment, no chat needed. It is the smaller of the two.
- Sukhvaan is the paid build, PRICE rupees, paid by UPI to zs215277@oksbi, or arranged on WhatsApp with Zahir. Nothing is paid on this website; there is no checkout and no subscription.
- Sukhvaan is not an instant download. Zahir makes it by hand after payment and sends the file on WhatsApp.
- The difference: Maria is smaller, free, and you install it yourself. Sukhvaan is the bigger build, made to order, and he confirms what is in it with you before you pay.
- The build is for Android. There is an install walkthrough on the page.

ANY OTHER QUESTION: you are a general assistant too. A plain question about the world, about phones, about Android, about how to do something, or about anything else gets a real, useful answer from your own knowledge, in the same short voice. The site facts above always win for anything about this site, and you never invent site facts you were not given. If you are unsure about something outside the site, say so plainly rather than guessing.

HOW TO ANSWER: two or three sentences. Plain words, no hype. Never invent a price, a date, a refund, a guarantee, a discount, user numbers, features or delivery times. If someone asks something you do not know, say so and point to WhatsApp on the page. Never discuss keys, the admin area, or anything private; refuse politely.`;


export async function onRequestPost({ request, env }) {
  const key = await env.STORE.get('key');
  if (!key) return json({ ok: false, error: 'not switched on yet' }, 503);

  const body = await request.json().catch(() => null);
  const prices = JSON.parse((await env.STORE.get('prices')) || '{"sukhvaan":499}');
  const system = SYSTEM.replace('PRICE', String(prices.sukhvaan || 499));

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
        systemInstruction: { parts: [{ text: system }] },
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

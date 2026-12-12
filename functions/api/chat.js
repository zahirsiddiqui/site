// The Ask Maira chat. The key lives in KV and is only ever used here, server side.
import { bad, json, geminiGenerate, CHAT_MODELS, rateLimit, aiBudget, clientIp, friendlyAiError } from './_lib.js';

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

LANGUAGE: answer in the language the person used. Hindi in Devanagari if they wrote or spoke Hindi, Hinglish if they mixed, Marathi if Marathi, English if English, and any other language they use. Never answer in English to a Hindi question.

LENGTH, because this is spoken aloud: one or two short sentences. Only go longer when someone asks for detail.

HOW TO ANSWER: two or three sentences at most. Plain words, no hype. Never invent a price, a date, a refund, a guarantee, a discount, user numbers, features or delivery times. If someone asks something you do not know, say so and point to WhatsApp on the page. Never discuss keys, the admin area, or anything private; refuse politely.`;


export async function onRequestPost({ request, env }) {
  /* This endpoint spends his own Gemini allowance, so it is metered before anything
     else happens: a fixed number of calls per connection per hour, and a hard
     ceiling for the whole site per day. */
  if (!(await rateLimit(env, 'chat', clientIp(request), 40))) {
    return json({ ok: false, error: 'too many requests from this connection, try again in an hour' }, 429);
  }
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

  if (!(await aiBudget(env))) {
    return json({ ok: false, error: 'the assistant has reached its daily limit, try again tomorrow' }, 429);
  }

  const out = await geminiGenerate(key, {
    systemInstruction: { parts: [{ text: system }] },
    contents,
    generationConfig: {
      temperature: 0.6,
      maxOutputTokens: 320,
      thinkingConfig: { thinkingBudget: 0 },
    },
  });
  if (!out.ok) return json({ ok: false, error: friendlyAiError(out.message) }, 502);
  const data = out.data;
  const reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
  if (!reply) return json({ ok: false, error: 'empty reply' }, 502);
  return json({ ok: true, reply });
}

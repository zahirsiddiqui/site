import { bad, json, kvGet, hashPin, sameHash, newSession, sessionCookie, allowAttempt, clientIp } from '../_lib.js';

export async function onRequestPost({ request, env }) {
  if (!(await allowAttempt(env, clientIp(request)))) return bad('too many attempts, wait an hour', 429);
  const body = await request.json().catch(() => null);
  const pin = String(body?.pin || '').trim();
  const stored = await kvGet(env, 'pin', null);
  if (!stored) return bad('no PIN set yet', 409);
  if (!pin || !(await sameHash(await hashPin(pin, stored.salt), stored.hash))) return bad('wrong PIN', 403);
  return json({ ok: true }, 200, { 'set-cookie': sessionCookie(await newSession(env)) });
}

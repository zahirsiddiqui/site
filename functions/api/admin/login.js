import {
  bad, json, kvGet, hashPin, sameHash, newSession, sessionCookie,
  allowAttempt, clientIp, serverReady,
} from '../_lib.js';

export async function onRequestPost({ request, env }) {
  if (!serverReady(env)) return bad('server is not configured: SESSION_SECRET is missing', 500);
  if (!(await allowAttempt(env, clientIp(request)))) return bad('too many attempts, wait an hour', 429);
  const body = await request.json().catch(() => null);
  const pin = String(body?.pin == null ? '' : body.pin).trim();
  const stored = await kvGet(env, 'pin', null);
  if (!stored) return bad('no passphrase set yet', 409);
  if (!pin || !(await sameHash(await hashPin(pin, stored.salt), stored.hash))) return bad('wrong passphrase', 403);
  return json({ ok: true }, 200, { 'set-cookie': sessionCookie(await newSession(env)) });
}

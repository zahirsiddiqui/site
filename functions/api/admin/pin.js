// Set the PIN on first run, change it after. Only a salted hash is stored.
import { bad, json, locked, kvGet, kvPut, hashPin, randHex, sameHash, newSession, sessionCookie, allowAttempt, clientIp } from '../_lib.js';

export async function onRequestPost({ request, env }) {
  const body = await request.json().catch(() => null);
  if (!body) return bad('bad json');
  const pin = String(body.pin || '').trim();
  const confirm = String(body.confirm || '').trim();
  if (!/^\d{4,8}$/.test(pin)) return bad('PIN must be 4 to 8 digits');
  if (pin !== confirm) return bad('The two PINs do not match');
  const existing = await kvGet(env, 'pin', null);
  if (existing && !(await locked(request, env))) {
    if (!(await allowAttempt(env, clientIp(request)))) return bad('too many attempts, wait an hour', 429);
    if (!(await sameHash(await hashPin(String(body.current || ''), existing.salt), existing.hash))) {
      return bad('wrong current PIN', 403);
    }
  }
  const salt = randHex(16);
  await kvPut(env, 'pin', { salt, hash: await hashPin(pin, salt), updated: new Date().toISOString() });
  return json({ ok: true, pinSet: true }, 200, { 'set-cookie': sessionCookie(await newSession(env)) });
}

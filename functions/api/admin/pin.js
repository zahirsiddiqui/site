// Set the passphrase on first run, change it after. Only a salted hash is stored.
import {
  bad, json, kvGet, kvPut, hashPin, randHex, sameHash,
  newSession, sessionCookie, allowAttempt, clientIp, serverReady, passphraseProblem,
} from '../_lib.js';

export async function onRequestPost({ request, env }) {
  if (!serverReady(env)) return bad('server is not configured: SESSION_SECRET is missing', 500);
  const body = await request.json().catch(() => null);
  if (!body) return bad('bad json');

  const next = String(body.pin == null ? '' : body.pin).trim();
  const confirm = String(body.confirm == null ? '' : body.confirm).trim();

  const problem = passphraseProblem(next);
  if (problem) return bad(problem);
  if (next !== confirm) return bad('The two passphrases do not match');

  const existing = await kvGet(env, 'pin', null);
  /* A passphrase is already set, so the current one is required. Session or no
     session: a valid cookie must never be enough to replace the passphrase, and an
     anonymous request must never be able to set it. (The first version tested the
     lock the wrong way round here, which let anyone reset the PIN with a plain
     POST. This is the fix.) */
  if (existing) {
    if (!(await allowAttempt(env, clientIp(request)))) return bad('too many attempts, wait an hour', 429);
    const current = String(body.current == null ? '' : body.current).trim();
    if (!(await sameHash(await hashPin(current, existing.salt), existing.hash))) {
      return bad('wrong current passphrase', 403);
    }
  }

  const salt = randHex(16);
  await kvPut(env, 'pin', { salt, hash: await hashPin(next, salt), updated: new Date().toISOString() });
  return json({ ok: true, pinSet: true }, 200, { 'set-cookie': sessionCookie(await newSession(env)) });
}

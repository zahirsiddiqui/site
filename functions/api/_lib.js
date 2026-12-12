// Shared helpers for the Maira admin API (Cloudflare Pages Functions).
// Option B: no card anywhere. Files live on GitHub Releases, state lives in KV.

const enc = new TextEncoder();

/* Headers every JSON response carries. The _headers file covers the static pages,
   not the functions, so the same hardening is added here. */
export const SEC = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'SAMEORIGIN',
  'strict-transport-security': 'max-age=31536000',
};

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...SEC, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

export const bad = (error, status = 400) => json({ ok: false, error }, status);

export const b64u = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function randHex(bytes = 16) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256hex(text) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function hmac(secret, msg) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}

export function getCookie(req, name) {
  for (const part of (req.headers.get('cookie') || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

const SESSION_DAYS = 30;

/* The session secret comes from the environment and nowhere else. This file is in a
   public repository, so a hardcoded fallback would be a published signing key: with
   it anyone could mint an admin session and skip the passphrase. If the secret is
   missing we refuse to issue or accept sessions and say so, instead of quietly
   falling back to something an attacker already knows. */
function sessionSecret(env) {
  const s = env && env.SESSION_SECRET;
  return typeof s === 'string' && s.length > 0 ? s : null;
}

export function serverReady(env) {
  return sessionSecret(env) !== null;
}

const NOT_READY = 'server is not configured: SESSION_SECRET is missing';

export async function newSession(env) {
  const secret = sessionSecret(env);
  if (!secret) throw new Error(NOT_READY);
  const exp = Date.now() + SESSION_DAYS * 864e5;
  const sig = await hmac(secret, String(exp));
  return `${exp}.${sig}`;
}

export async function hasSession(req, env) {
  const secret = sessionSecret(env);
  if (!secret) return false;
  const raw = getCookie(req, 'mai_session');
  if (!raw) return false;
  const [exp, sig] = raw.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  return (await hmac(secret, exp)) === sig;
}

// Returns a Response when locked, or null when the caller may continue.
export async function locked(req, env) {
  if (!serverReady(env)) return bad(NOT_READY, 500);
  return (await hasSession(req, env)) ? null : bad('locked', 401);
}

export const sessionCookie = (token) =>
  `mai_session=${token}; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`;

export const clearSessionCookie = () =>
  'mai_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax';

export async function kvGet(env, key, fallback = null) {
  const v = await env.STORE.get(key);
  if (v == null) return fallback;
  try { return JSON.parse(v); } catch { return fallback; }
}

export const kvPut = (env, key, obj) => env.STORE.put(key, JSON.stringify(obj));

/* The passphrase. The free Workers plan allows 10ms of CPU per request, which rules
   out a slow key-derivation function: PBKDF2 at a useful iteration count blows the
   limit and the login fails. So: salted SHA-256, compared in constant time, and a
   hard rate limit on attempts. The rate limit is the real defence, not the hash.
   The salt+digest shape is unchanged from the first version, so a passphrase saved
   before this change still verifies exactly as it did. */
export async function hashPin(pin, salt) {
  return sha256hex(`${salt}:${pin}`);
}

export async function sameHash(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function allowAttempt(env, ip, limit = 8) {
  const bucket = Math.floor(Date.now() / 36e5);
  const key = `rl:${ip}:${bucket}`;
  const n = Number((await env.STORE.get(key)) || 0) + 1;
  await env.STORE.put(key, String(n), { expirationTtl: 3700 });
  return n <= limit;
}

export const clientIp = (req) => req.headers.get('cf-connecting-ip') || 'unknown';

/* A named fixed-window counter. Used to keep the public AI endpoints from being
   turned into somebody else's free API.

   Two counters, because one was not enough. KV is the durable global one, but a KV
   write can take up to a minute to be visible to the next read, so a burst of calls
   all read the same old number and sail past the limit. Measured: 44 calls in 29
   seconds all got through a 40/hour limit. So each call first bumps a counter in the
   data centre's own cache, which is immediately consistent for the next request that
   lands there, and only then the KV one. Either saying stop means stop. If both
   mechanisms fail, the call is allowed: a broken counter must not take the site down. */
async function bumpInDataCentre(key, windowSeconds) {
  try {
    if (typeof caches === 'undefined' || !caches.default) return null;
    const cache = caches.default;
    const cacheKey = new Request(`https://rate-limit.internal/${encodeURIComponent(key)}`);
    const hit = await cache.match(cacheKey);
    const n = hit ? Number(await hit.text()) || 0 : 0;
    const next = n + 1;
    await cache.put(cacheKey, new Response(String(next), {
      headers: { 'cache-control': `max-age=${windowSeconds}` },
    }));
    return next;
  } catch {
    return null;
  }
}

export async function rateLimit(env, name, id, limit, windowSeconds = 3600) {
  const bucket = Math.floor(Date.now() / (windowSeconds * 1000));
  const key = `rl:${name}:${id}:${bucket}`;

  const local = await bumpInDataCentre(key, windowSeconds);
  if (local !== null && local > limit) return false;

  try {
    const n = Number((await env.STORE.get(key)) || 0) + 1;
    await env.STORE.put(key, String(n), { expirationTtl: windowSeconds + 300 });
    if (n > limit) return false;
  } catch {
    // KV unavailable: the data-centre counter above already did its job.
  }
  return local === null ? true : local <= limit;
}

/* A ceiling on AI calls per day for the whole site, so even a patient abuser cannot
   drain the free Gemini allowance and leave the real visitors with nothing. */
export async function aiBudget(env) {
  const limit = Number(env.AI_DAILY_CAP || 1000);
  const day = new Date().toISOString().slice(0, 10);
  const key = `ai:day:${day}`;
  try {
    const n = Number((await env.STORE.get(key)) || 0);
    if (n >= limit) return false;
    await env.STORE.put(key, String(n + 1), { expirationTtl: 60 * 60 * 48 });
    return true;
  } catch {
    return true;
  }
}

/* Upstream errors stay in the log. A visitor gets a plain sentence instead of
   Google's internal wording, which used to be handed straight to the browser. */
export function friendlyAiError(upstream, fallback = 'the assistant could not answer just now') {
  const m = String(upstream || '');
  if (/quota|exceeded|rate limit|resource_exhausted/i.test(m)) {
    return 'the assistant has used up its free allowance for today, it comes back tomorrow';
  }
  return fallback;
}

/* The passphrase rules, in one place so the panel and the API agree.
   At least ten characters, letters and numbers both required, symbols welcome,
   digits alone not enough. */
export const MIN_PASSPHRASE = 10;
export const MAX_PASSPHRASE = 64;

export function passphraseProblem(value) {
  const s = String(value == null ? '' : value);
  if (s.length < MIN_PASSPHRASE) return `Use at least ${MIN_PASSPHRASE} characters.`;
  if (s.length > MAX_PASSPHRASE) return `Keep it to ${MAX_PASSPHRASE} characters or fewer.`;
  if (!/[A-Za-z]/.test(s)) return 'Include at least one letter, not just digits.';
  if (!/[0-9]/.test(s)) return 'Include at least one number.';
  if (/^\s|\s$/.test(s)) return 'Do not start or end with a space.';
  return null;
}

// ---- GitHub Releases (the file host). No card, no storage bill. ----

export async function gh(env, path, init = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'maira-admin',
      'x-github-api-version': '2022-11-28',
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  return { ok: res.ok, status: res.status, data, text };
}

export async function release(env) {
  const r = await gh(env, `/repos/${env.GITHUB_REPO}/releases/tags/${env.GITHUB_TAG}`);
  if (!r.ok) throw new Error(`release ${r.status}: ${r.text.slice(0, 160)}`);
  return r.data;
}

export async function listAssets(env) {
  const rel = await release(env);
  const r = await gh(env, `/repos/${env.GITHUB_REPO}/releases/${rel.id}/assets?per_page=100`);
  return r.ok ? r.data : [];
}

export const filesKey = 'files';

export async function readFiles(env) {
  return (await kvGet(env, filesKey, {})) || {};
}

export const PRODUCTS = ['free', 'sukhvaan'];

// One Gemini call, trying a few models in order so a busy model does not break the chat.
export const CHAT_MODELS = ['gemini-3.1-flash-lite', 'gemini-3.8-flash'];

export async function geminiGenerate(key, body, models = CHAT_MODELS) {
  let last = { ok: false, status: 0, message: 'no model answered' };
  for (const model of models) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
    );
    const data = await res.json().catch(() => null);
    if (res.ok) return { ok: true, data, model };
    last = { ok: false, status: res.status, message: data?.error?.message || `upstream ${res.status}` };
    if (res.status !== 429 && res.status !== 503 && res.status !== 500) break;
  }
  return last;
}

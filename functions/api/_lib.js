// Shared helpers for the Maira admin API (Cloudflare Pages Functions).
// Option B: no card anywhere. Files live on GitHub Releases, state lives in KV.

const enc = new TextEncoder();

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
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

export async function newSession(env) {
  const exp = Date.now() + SESSION_DAYS * 864e5;
  const sig = await hmac(env.SESSION_SECRET || 'dev-only', String(exp));
  return `${exp}.${sig}`;
}

export async function hasSession(req, env) {
  const raw = getCookie(req, 'mai_session');
  if (!raw) return false;
  const [exp, sig] = raw.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  return (await hmac(env.SESSION_SECRET || 'dev-only', exp)) === sig;
}

// Returns a Response when locked, or null when the caller may continue.
export async function locked(req, env) {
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

/* The PIN. The free Workers plan allows 10ms of CPU per request, which rules out a
   slow key-derivation function: PBKDF2 at a useful iteration count blows the limit
   and the login fails. So: salted SHA-256, compared in constant time, and a hard
   rate limit on attempts. A 6-digit PIN is brute-forceable offline whatever we do
   here, so the rate limit is the real defence, not the hash. */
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
export const CHAT_MODELS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.1-flash-lite'];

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

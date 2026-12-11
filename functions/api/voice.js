// Voice: the browser opens a socket here, this function opens the real one to
// Gemini Live with the key and pipes audio both ways. The key never reaches the page.
import { bad, json } from './_lib.js';

const LIVE_MODEL = 'gemini-4-live';

export async function onRequestGet({ request, env }) {
  const key = await env.STORE.get('key');
  if (request.headers.get('Upgrade') !== 'websocket') return json({ ok: true, ready: Boolean(key) });
  if (!key) return bad('not switched on yet', 503);

  const url = `https://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(key)}`;
  const upstream = await fetch(url, { headers: { Upgrade: 'websocket' } });
  const up = upstream.webSocket;
  if (!up) return bad('the voice service refused the connection', 502);
  up.accept();

  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  server.accept();

  up.addEventListener('message', (e) => { try { server.send(e.data); } catch {} });
  up.addEventListener('close', () => { try { server.close(); } catch {} });
  server.addEventListener('message', (e) => { try { up.send(e.data); } catch {} });
  server.addEventListener('close', () => { try { up.close(); } catch {} });

  return new Response(null, { status: 101, webSocket: client });
}

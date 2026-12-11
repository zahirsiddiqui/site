// The numbers, behind the PIN. Nothing here is public.
import { json, locked, kvGet } from '../_lib.js';

export const SALE_PRODUCTS = ['basic', 'sukhvaan'];

function dayKey(d) { return d.toISOString().slice(0, 10); }

export async function onRequestGet({ request, env }) {
  const gate = await locked(request, env);
  if (gate) return gate;

  const prices = (await kvGet(env, 'prices', null)) || { free: 0, sukhvaan: 499 };
  const log = (await kvGet(env, 'sales:log', [])) || [];

  const totals = { free: Number((await env.STORE.get('count:free')) || 0), basic: 0, sukhvaan: 0 };
  const byDay = {};
  const today = new Date();
  for (let i = 29; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 864e5);
    byDay[dayKey(d)] = { free: 0, basic: 0, sukhvaan: 0 };
  }

  for (const s of log) {
    if (totals[s.product] === undefined) continue;
    totals[s.product] += 1;
    const k = String(s.ts).slice(0, 10);
    if (byDay[k]) byDay[k][s.product] += 1;
  }

  for (const k of Object.keys(byDay)) {
    byDay[k].free = Number((await env.STORE.get('count:free:' + k)) || 0);
  }

  const days = Object.keys(byDay).sort().map((date) => ({ date, ...byDay[date] }));
  const priceBasic = 199;
  const price499 = Number(prices.sukhvaan || 499);

  return json({
    ok: true,
    totals,
    revenue: { basic: totals.basic * priceBasic, sukhvaan: totals.sukhvaan * price499 },
    prices: { basic: priceBasic, sukhvaan: price499 },
    days,
    recent: log.slice(-6).reverse(),
  });
}

import { getStore } from "@netlify/blobs";

import { SYMBOLS, START } from "./config";
export { SYMBOLS, START };
const FEE = 0.0006, SLIP = 0.0002;
export type Candle = { t: number; o: number; h: number; l: number; c: number };
export type Ctl = { running: boolean; symbols: string[]; risk: number; lev: number; reset: number };
export type Pos = { dir: 1 | -1; qty: number; entry: number; sl: number; tp: number; t: number };
export type Trade = { sym: string; dir: number; entry: number; exit: number; pnl: number; t: number; why: string };
export type Acct = { bal: number; reset: number; beat: number; day: string; dayStart: number;
  pos: Record<string, Pos>; seen: Record<string, number>; px: Record<string, number[]>;
  trades: Trade[]; curve: number[]; curveT: number; error: string };

export const defaultCtl: Ctl = { running: false, symbols: ["XAUUSDT"], risk: 0.5, lev: 3, reset: 0 };
export const newAcct = (reset = 0): Acct => ({ bal: START, reset, beat: 0, day: "", dayStart: START,
  pos: {}, seen: {}, px: {}, trades: [], curve: [START], curveT: 0, error: "" });
export const db = () => getStore({ name: "goldbot", consistency: "strong" });

export async function candles(sym: string, limit = 200): Promise<Candle[]> {
  const res = await fetch(`https://api.bitget.com/api/v2/mix/market/candles?symbol=${sym}&productType=usdt-futures&granularity=15m&limit=${limit}`, { signal: AbortSignal.timeout(8000) });
  const json: any = await res.json();
  if (!res.ok || !json.data?.length) throw new Error(`No price data for ${sym}`);
  return json.data.map((k: string[]) => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4] }))
    .sort((a: Candle, b: Candle) => a.t - b.t);
}

const ema = (v: number[], n: number) => v.reduce<number[]>((o, x, i) => (o.push(i ? o[i - 1] + (x - o[i - 1]) * 2 / (n + 1) : x), o), []);

/* Trend pullback: trade with the EMA50 trend when price reclaims EMA20. Stop 1.5 ATR, target 2R. */
function signal(k: Candle[]) {
  const c = k.map(x => x.c), f = ema(c, 20), s = ema(c, 50), n = c.length - 1;
  const atr = k.slice(-14).reduce((sum, x, i) => { const p = c[n - 14 + i];
    return sum + Math.max(x.h - x.l, Math.abs(x.h - p), Math.abs(x.l - p)); }, 0) / 14;
  const up = f[n] > s[n] && c[n - 1] <= f[n - 1] && c[n] > f[n];
  const down = f[n] < s[n] && c[n - 1] >= f[n - 1] && c[n] < f[n];
  return { dir: up ? 1 as const : down ? -1 as const : 0 as const, dist: atr * 1.5 };
}

export function step(a: Acct, ctl: Ctl, sym: string, closed: Candle[], price: number, now: number) {
  const p = a.pos[sym];
  if (p) {
    const why = !ctl.running ? "Stopped" : (price - p.sl) * p.dir <= 0 ? "Stop loss" : (price - p.tp) * p.dir >= 0 ? "Target" : "";
    if (!why) return;
    const exit = price * (1 - p.dir * SLIP);
    const pnl = (exit - p.entry) * p.qty * p.dir - (exit + p.entry) * p.qty * FEE;
    a.bal += pnl;
    a.trades.unshift({ sym, dir: p.dir, entry: p.entry, exit, pnl, t: now, why });
    a.trades = a.trades.slice(0, 100);
    delete a.pos[sym];
    return;
  }
  const bar = closed[closed.length - 1].t;
  if (!ctl.running || !ctl.symbols.includes(sym) || a.seen[sym] === bar) return;
  a.seen[sym] = bar;
  if (a.bal <= a.dayStart * 0.97) return; // 3% daily loss limit
  const { dir, dist } = signal(closed);
  if (!dir || !dist) return;
  const entry = price * (1 + dir * SLIP);
  const qty = Math.min(a.bal * ctl.risk / 100 / dist, a.bal * ctl.lev / SYMBOLS.length / entry);
  a.pos[sym] = { dir, qty, entry, sl: entry - dir * dist, tp: entry + dir * dist * 2, t: now };
}

import { createHmac, timingSafeEqual } from "node:crypto";
import { Ctl, SYMBOLS, START, candles, db, defaultCtl, newAcct, step } from "../lib/engine";

const env = (k: string) => process.env[k] ?? "";
const sign = (v: string) => createHmac("sha256", env("AUTH_SECRET")).update(v).digest("hex");
const same = (a: string, b: string) => timingSafeEqual(Buffer.from(sign(a)), Buffer.from(sign(b)));
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const clamp = (v: unknown, lo: number, hi: number, d: number) => Number.isFinite(v) ? Math.min(hi, Math.max(lo, v as number)) : d;

export default async (req: Request) => {
  if (!env("AUTH_SECRET")) return reply({ error: "Set AUTH_SECRET in Netlify, then redeploy." }, 500);
  const url = new URL(req.url), route = url.pathname.split("/").pop();
  const body: any = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  if (route === "login") {
    const id = [1, 2].find(i => env(`USER${i}_PASS`) && same(String(body.name), env(`USER${i}_NAME`)) && same(String(body.pass), env(`USER${i}_PASS`)));
    if (!id) return reply({ error: "Wrong name or password." }, 401);
    const v = `${id}.${Date.now() + 30 * 864e5}`;
    return reply({ token: `${v}.${sign(v)}` });
  }
  const [id, exp, mac] = (req.headers.get("authorization") ?? "").replace("Bearer ", "").split(".");
  if (!mac || !same(mac, sign(`${id}.${exp}`)) || +exp < Date.now()) return reply({ error: "Sign in again." }, 401);
  const store = db();
  if (route === "backtest") {
    const sym = SYMBOLS.find(s => s === url.searchParams.get("symbol")) ?? SYMBOLS[0];
    const ctl: Ctl = { ...((await store.get(`ctl-${id}`, { type: "json" })) ?? defaultCtl), running: true, symbols: [sym] };
    const k = await candles(sym, 1000), a = newAcct();
    for (let i = 100; i < k.length; i++) {
      const day = new Date(k[i].t).toISOString().slice(0, 10);
      if (a.day !== day) { a.day = day; a.dayStart = a.bal; }
      a.trades.length = Math.min(a.trades.length, 99);
      const before = a.trades[0];
      step(a, ctl, sym, k.slice(i - 100, i), k[i].c, k[i].t);
      if (a.trades[0] !== before) { a.curveT++; if (a.trades[0].pnl > 0) a.curve.push(1); }
    }
    return reply({ sym, net: a.bal - START, trades: a.curveT, wins: a.curve.length - 1, days: Math.round((k.length - 100) / 96) });
  }
  if (route === "candles") return reply(await candles(SYMBOLS.find(s => s === url.searchParams.get("symbol")) ?? SYMBOLS[0], 80));
  let ctl: Ctl = (await store.get(`ctl-${id}`, { type: "json" })) ?? defaultCtl;
  if (route === "ctl") {
    ctl = {
      running: typeof body.running === "boolean" ? body.running : ctl.running,
      symbols: Array.isArray(body.symbols) ? SYMBOLS.filter(s => body.symbols.includes(s)) : ctl.symbols,
      risk: clamp(body.risk, 0.1, 2, ctl.risk), lev: clamp(body.lev, 1, 10, ctl.lev),
      reset: body.reset ? Date.now() : ctl.reset,
    };
    await store.setJSON(`ctl-${id}`, ctl);
  }
  return reply({ ctl, acct: (await store.get(`acct-${id}`, { type: "json" })) ?? newAcct() });
};
export const config = { path: "/api/*" };

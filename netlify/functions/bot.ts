import { Acct, Ctl, SYMBOLS, candles, db, defaultCtl, newAcct, step } from "../lib/engine";

export default async () => {
  const store = db(), now = Date.now();
  const data = await Promise.allSettled(SYMBOLS.map(s => candles(s)));
  for (const id of [1, 2]) {
    const ctl: Ctl = (await store.get(`ctl-${id}`, { type: "json" })) ?? defaultCtl;
    let a: Acct = (await store.get(`acct-${id}`, { type: "json" })) ?? newAcct();
    if (ctl.reset > a.reset) a = newAcct(ctl.reset);
    const day = new Date(now).toISOString().slice(0, 10);
    if (a.day !== day) { a.day = day; a.dayStart = a.bal; }
    a.error = "";
    SYMBOLS.forEach((sym, i) => {
      const r = data[i];
      if (r.status === "rejected") { a.error = `No price data for ${sym}. Retrying next minute.`; return; }
      const price = r.value[r.value.length - 1].c;
      a.px[sym] = r.value.slice(-60).map(k => k.c);
      step(a, ctl, sym, r.value.slice(0, -1), price, now);
    });
    if (now - a.curveT >= 15 * 60000) {
      const open = Object.entries(a.pos).reduce((s, [sym, p]) => s + ((a.px[sym]?.at(-1) ?? p.entry) - p.entry) * p.qty * p.dir, 0);
      a.curve = [...a.curve, a.bal + open].slice(-500); a.curveT = now;
    }
    a.beat = now;
    await store.setJSON(`acct-${id}`, a);
  }
  return new Response("ok");
};
export const config = { schedule: "* * * * *" };

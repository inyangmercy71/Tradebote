import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { SYMBOLS, START } from "../netlify/lib/config";
import type { Acct, Ctl, Candle, Pos } from "../netlify/lib/engine";
import "./style.css";

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const Line = ({ v }: { v: number[] }) => {
  if (v.length < 2) return <p className="dim">The chart appears after a few checks.</p>;
  const lo = Math.min(...v), span = Math.max(...v) - lo || 1;
  return <svg viewBox="0 0 100 30" preserveAspectRatio="none"><polyline points={v.map((y, i) => `${i / (v.length - 1) * 100},${29 - (y - lo) / span * 28}`).join(" ")} /></svg>;
};

const px = (n: number) => n.toLocaleString("en-US", { maximumSignificantDigits: n < 100 ? 5 : 7 });

function LiveChart({ sym, call, pos }: { sym: string; call: (r: string) => Promise<Candle[]>; pos?: Pos }) {
  const [k, setK] = useState<Candle[]>([]);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true; setK([]);
    const load = () => { if (!document.hidden) call(`candles?symbol=${sym}`).then(d => { if (live) { setK(d); setErr(""); } }).catch(() => live && setErr("Price feed unavailable. Retrying.")); };
    load(); const t = setInterval(load, 5000);
    return () => { live = false; clearInterval(t); };
  }, [sym, call]);
  if (!k.length) return <p className="dim">{err || `Loading ${sym}…`}</p>;
  const marks = pos ? [["Entry", pos.entry], ["Stop", pos.sl], ["Target", pos.tp]] as const : [];
  const all = [...k.flatMap(c => [c.h, c.l]), ...marks.map(m => m[1])];
  const hi = Math.max(...all), span = hi - Math.min(...all) || 1;
  const y = (v: number) => 4 + (hi - v) / span * 232, last = k[k.length - 1].c;
  return <figure>
    <figcaption><b>{sym}</b> <strong>{px(last)}</strong> <span className="dim">{err || "15 minute candles, updates every 5s"}</span></figcaption>
    <svg className="chart" viewBox="0 0 640 240" preserveAspectRatio="none" role="img" aria-label={`${sym} price chart`}>
      {k.map((c, i) => <g key={c.t} className={c.c >= c.o ? "win" : "loss"} stroke="currentColor" fill="currentColor">
        <line x1={i * 8 + 4} x2={i * 8 + 4} y1={y(c.h)} y2={y(c.l)} />
        <rect x={i * 8 + 1.5} width="5" y={y(Math.max(c.o, c.c))} height={Math.max(1, Math.abs(y(c.o) - y(c.c)))} /></g>)}
      <line className="mark" x1="0" x2="640" y1={y(last)} y2={y(last)} />
      {marks.map(([n, v]) => <line key={n} className={`mark ${n}`} x1="0" x2="640" y1={y(v)} y2={y(v)} />)}
    </svg>
    {pos && <p>{marks.map(([n, v]) => `${n} ${px(v)}`).join(", ")}</p>}
  </figure>;
}

function App() {
  const [view, setView] = useState("XAUUSDT");
  const [token, setToken] = useState(localStorage.getItem("token"));
  const [data, setData] = useState<{ ctl: Ctl; acct: Acct }>();
  const [msg, setMsg] = useState("");
  const logout = () => { localStorage.removeItem("token"); setToken(null); setData(undefined); };
  const call = useCallback(async (route: string, body?: object) => {
    const r = await fetch(`/api/${route}`, { method: body ? "POST" : "GET", body: body && JSON.stringify(body), headers: { authorization: `Bearer ${token}` } });
    const j = await r.json();
    if (r.status === 401 && route !== "login") logout();
    if (!r.ok) throw new Error(j.error);
    return j;
  }, [token]);
  const run = (p: Promise<any>, done: (j: any) => void) => p.then(done).catch(e => setMsg(e.message));
  useEffect(() => {
    if (!token) return;
    const load = () => run(call("state"), setData);
    load(); const t = setInterval(load, 10000);
    window.addEventListener("focus", load);
    return () => { clearInterval(t); window.removeEventListener("focus", load); };
  }, [token, call]);

  if (!token) return <form className="login" onSubmit={e => { e.preventDefault(); const f = new FormData(e.currentTarget);
    run(call("login", Object.fromEntries(f)), j => { localStorage.setItem("token", j.token); setMsg(""); setToken(j.token); }); }}>
    <h1>Goldbot</h1><input name="name" placeholder="Name" required /><input name="pass" type="password" placeholder="Password" required />
    <button>Sign in</button><p role="alert">{msg}</p></form>;
  if (!data) return <p className="login">{msg || "Loading your account…"}</p>;

  const { ctl, acct } = data;
  const save = (patch: object) => run(call("ctl", patch), j => { setData(j); setMsg("Saved. The bot applies it within a minute."); });
  const open = Object.entries(acct.pos).map(([sym, p]) => ({ sym, ...p, pnl: ((acct.px[sym]?.at(-1) ?? p.entry) - p.entry) * p.qty * p.dir }));
  const equity = acct.bal + open.reduce((s, p) => s + p.pnl, 0);
  const age = acct.beat ? Math.round((Date.now() - acct.beat) / 1000) : null;

  return <main>
    <header className={ctl.running ? "ingot on" : "ingot"}>
      <div><p>Paper equity, USDT</p><h1>{money(equity)}</h1>
        <p>{money(equity - START)} since start. {age === null ? "Waiting for first server check." : `Server checked ${age}s ago.`}</p></div>
      <button onClick={() => save({ running: !ctl.running })}>{ctl.running ? "Stop bot" : "Start bot"}</button>
    </header>
    <p role="status">{acct.error || msg || (ctl.running ? "Running on the server. You can close this window." : "Stopped. Stopping also closes open positions.")}</p>
    <section><div className="actions">{SYMBOLS.map(s => <button key={s} aria-pressed={view === s} onClick={() => setView(s)}>{s.replace("USDT", "")}</button>)}</div>
      <LiveChart sym={view} call={call} pos={acct.pos[view]} /></section>
    <h2>Pairs the bot trades</h2><section className="grid">{SYMBOLS.map(s => <button key={s} className="market" aria-pressed={ctl.symbols.includes(s)}
      onClick={() => save({ symbols: ctl.symbols.includes(s) ? ctl.symbols.filter(x => x !== s) : [...ctl.symbols, s] })}>
      <b>{s}</b><span>{acct.px[s] ? px(acct.px[s].at(-1)!) : "–"}</span><Line v={acct.px[s] ?? []} />
      <small>{ctl.symbols.includes(s) ? "Trading on" : "Trading off"}</small></button>)}</section>
    <section>{([["risk", "Risk per trade (%)", 0.1, 2, 0.1], ["lev", "Maximum leverage (×)", 1, 10, 1]] as const).map(([k, label, min, max, st]) =>
      <label key={k + ctl[k]}>{label} <output>{ctl[k]}</output><input type="range" min={min} max={max} step={st} defaultValue={ctl[k]}
        onPointerUp={e => save({ [k]: +e.currentTarget.value })} onKeyUp={e => save({ [k]: +e.currentTarget.value })} /></label>)}</section>
    <section><h2>Equity</h2><Line v={acct.curve} /></section>
    <section><h2>Open positions</h2>{open.length ? open.map(p => <p className="row" key={p.sym}><b>{p.sym} {p.dir > 0 ? "long" : "short"}</b>
      <span>Entry {px(p.entry)}, stop {px(p.sl)}, target {px(p.tp)}</span><em className={p.pnl < 0 ? "loss" : "win"}>{money(p.pnl)}</em></p>) : <p className="dim">None. The bot waits for a setup.</p>}</section>
    <section><h2>Closed trades</h2>{acct.trades.length ? acct.trades.slice(0, 20).map(t => <p className="row" key={t.t + t.sym}><b>{t.sym} {t.dir > 0 ? "long" : "short"}</b>
      <span>{t.why}, {new Date(t.t).toLocaleString()}</span><em className={t.pnl < 0 ? "loss" : "win"}>{money(t.pnl)}</em></p>) : <p className="dim">No trades yet.</p>}</section>
    <section><h2>Test the strategy on recent prices</h2><div className="actions">{[view].map(s => <button key={s} onClick={() => { setMsg(`Testing ${s}…`);
      run(call(`backtest?symbol=${s}`), r => setMsg(`${r.sym}, about ${r.days} days: ${money(r.net)} USDT from ${r.trades} trades, ${r.wins} winners.`)); }}>Test {s}</button>)}</div></section>
    <div className="actions"><button onClick={() => confirm("Reset paper balance to 200 USDT and clear history?") && save({ reset: true })}>Reset account</button><button onClick={logout}>Sign out</button></div>
  </main>;
}
createRoot(document.getElementById("root")!).render(<App />);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");

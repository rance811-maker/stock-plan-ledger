// 每日任务：抓行情 → 记账（只追加）→ 对账 → 回测 → 生成网站数据。
// 用法：node scripts/daily.mjs            正常运行
//       MOCK=1 node scripts/daily.mjs     用随机走势代替真实行情（只用于本地测试，不写账本）
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../site/lib/engine.mjs';
import { STOCKS, BENCH, WATCHLIST, MARKET_NAME, fileId } from './universe.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'site/data');
const RUNS = path.join(ROOT, 'ledger', E.RULES_VERSION, 'runs');
const MOCK = !!process.env.MOCK;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const SRC_LABEL = { yahoo: 'Yahoo Finance', tencent: '腾讯证券', eastmoney: '东方财富', mock: '模拟数据' };

// ---------- 行情 ----------
async function getJSON(url, headers = {}) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
const num = x => (x == null || x === '' ? NaN : +x);

async function yahoo(s) {
  const sym = s.market === 'US' ? s.code : s.market === 'HK' ? s.code.slice(1) + '.HK' : s.code + (/^[569]/.test(s.code) ? '.SS' : '.SZ');
  const j = await getJSON(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=6y&interval=1d`);
  const r = j?.chart?.result?.[0]; if (!r?.timestamp) throw new Error('empty');
  const q = r.indicators.quote[0], fmt = new Intl.DateTimeFormat('en-CA', { timeZone: r.meta.exchangeTimezoneName, year: 'numeric', month: '2-digit', day: '2-digit' });
  const bars = r.timestamp.map((t, i) => ({ d: fmt.format(t * 1000), o: num(q.open[i]), h: num(q.high[i]), l: num(q.low[i]), c: num(q.close[i]), v: num(q.volume[i]) || 0 }));
  // Yahoo 收盘后几个小时内，最新一根日线的 close 常常还是空的，但 meta 里已有正式收盘价。
  // 只在“这根就是刚结束的那个交易时段、且行情时间已到收盘”时补上，否则这一天会被当成无效数据丢掉、晚一天才记账。
  const n = bars.length - 1, reg = r.meta.currentTradingPeriod?.regular;
  if (n >= 0 && !Number.isFinite(bars[n].c) && reg && r.timestamp[n] >= reg.start && r.meta.regularMarketTime >= reg.end - 60 && Number.isFinite(num(r.meta.regularMarketPrice))) bars[n].c = num(r.meta.regularMarketPrice);
  return bars;
}
async function tencent(s) {
  const code = s.market === 'US' ? `us${s.code.replace('-', '.')}.${s.x}` : s.market === 'HK' ? 'hk' + s.code : (/^[569]/.test(s.code) ? 'sh' : 'sz') + s.code;
  const ep = s.market === 'US' ? 'usfqkline' : s.market === 'HK' ? 'hkfqkline' : 'fqkline';
  let rows = null;
  for (const n of [1600, 800]) {
    const j = await getJSON(`https://web.ifzq.gtimg.cn/appstock/app/${ep}/get?param=${code},day,,,${n},qfq`);
    const d = j?.data?.[code]; rows = d?.qfqday || d?.day;
    if (rows?.length) break;
  }
  if (!rows?.length) throw new Error('empty');
  // 腾讯单次最多给约 800 根。不够长时，再往前要一段（结束日 = 已有数据第一天的前一天），拼起来让回测覆盖更久。
  for (let k = 0; k < 2 && rows.length < 1500; k++) {
    try {
      const end = new Date(Date.parse(rows[0][0]) - 864e5).toISOString().slice(0, 10);
      const j = await getJSON(`https://web.ifzq.gtimg.cn/appstock/app/${ep}/get?param=${code},day,,${end},800,qfq`);
      const d = j?.data?.[code], older = (d?.qfqday || d?.day || []).filter(r => r[0] < rows[0][0]);
      if (!older.length) break;
      rows = older.concat(rows);
    } catch { break; }
  }
  return rows.map(r => ({ d: r[0], o: num(r[1]), c: num(r[2]), h: num(r[3]), l: num(r[4]), v: num(r[5]) || 0 }));
}
async function eastmoney(s) {
  const secid = s.market === 'US' ? `${{ OQ: 105, N: 106, AM: 107 }[s.x]}.${s.code.replace('-', '_')}` : s.market === 'HK' ? '116.' + s.code : (/^[569]/.test(s.code) ? '1.' : '0.') + s.code;
  const j = await getJSON(`https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${secid}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57&klt=101&fqt=1&end=20500101&lmt=1600`, { Referer: 'https://quote.eastmoney.com/' });
  const ks = j?.data?.klines; if (!ks?.length) throw new Error('empty');
  return ks.map(k => { const r = k.split(','); return { d: r[0], o: num(r[1]), c: num(r[2]), h: num(r[3]), l: num(r[4]), v: num(r[5]) || 0 }; });
}
// 本地测试用：确定性的随机走势
function mock(s) {
  let seed = [...s.id].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296, g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const out = []; let c = 50 + rnd() * 200; const end = Date.now() - 864e5;
  for (let t = end - 2100 * 864e5; t <= end; t += 864e5) {
    const dt = new Date(t); if (dt.getUTCDay() % 6 === 0) continue;
    const o = c * (1 + g() * 0.006), cl = o * (1 + 0.0003 + g() * 0.02);
    out.push({ d: dt.toISOString().slice(0, 10), o, h: Math.max(o, cl) * (1 + Math.abs(g()) * 0.008), l: Math.min(o, cl) * (1 - Math.abs(g()) * 0.008), c: cl, v: 1e6 * (0.5 + rnd()) }); c = cl;
  }
  return out;
}

const CLOSE = { CN: ['Asia/Shanghai', 15 * 60], HK: ['Asia/Hong_Kong', 16 * 60 + 10], US: ['America/New_York', 16 * 60] };
function marketNow(market) {
  const [tz] = CLOSE[market];
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: +p.hour * 60 + +p.minute };
}
// 校验 + 只保留已收盘的完整交易日
function clean(raw, market) {
  let bars = raw.filter(b => /^\d{4}-\d{2}-\d{2}$/.test(b.d) && [b.o, b.h, b.l, b.c].every(x => Number.isFinite(x) && x > 0));
  bars.sort((a, b) => (a.d < b.d ? -1 : 1));
  bars = bars.filter((b, i) => i === 0 || b.d !== bars[i - 1].d);
  const now = marketNow(market), last = bars[bars.length - 1];
  if (last && (last.d > now.date || (last.d === now.date && now.minutes < CLOSE[market][1] + 30))) bars.pop(); // 今天还没收盘满 30 分钟：丢掉今天这根
  if (bars.length < 300) throw new Error('不足 300 根日线');
  if ((Date.parse(now.date) - Date.parse(bars[bars.length - 1].d)) / 864e5 > 10) throw new Error('最后一根日线超过 10 天');
  bars.forEach((b, i) => {
    const hi = Math.max(b.o, b.c), lo = Math.min(b.o, b.c), bad = b.h < hi * (1 - 1e-4) || b.l > lo * (1 + 1e-4);
    if (bad && i >= bars.length - 300) throw new Error(`${b.d} 高低价与开收盘矛盾`);
    b.h = Math.max(b.h, hi); b.l = Math.min(b.l, lo);
  });
  return bars;
}
const ORDER = { US: [yahoo, tencent, eastmoney], HK: [yahoo, tencent, eastmoney], CN: [tencent, eastmoney, yahoo] };
async function getBars(s) {
  if (MOCK) return { bars: mock(s), source: 'mock', errors: [] };
  const errors = [];
  for (const fn of ORDER[s.market]) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try { return { bars: clean(await fn(s), s.market).slice(-1500), source: fn.name, errors }; } // 统一最多用最近 1500 根（约 6 年），三个市场回测区间可比
      catch (e) { errors.push(`${fn.name}: ${e.message}`); await new Promise(r => setTimeout(r, 800)); }
    }
  }
  return { bars: null, source: null, errors };
}
async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

// ---------- 小工具 ----------
const writeJSON = async (p, obj) => { await fs.mkdir(path.dirname(p), { recursive: true }); await fs.writeFile(p, JSON.stringify(obj)); };
const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const addBizDays = (d, n) => { const t = new Date(d + 'T00:00:00Z'); while (n > 0) { t.setUTCDate(t.getUTCDate() + 1); if (t.getUTCDay() % 6) n--; } return t.toISOString().slice(0, 10); };
const range = recs => { const ds = recs.map(r => r.date).sort(); return ds.length ? { from: ds[0], to: ds[ds.length - 1] } : null; };
const slim = a => ({ n: a.n, spanDays: a.spanDays, fillRate: a.fillRate, winRate: a.winRate, stopRate: a.stopRate, targetRate: a.targetRate, stratMean: a.stratMean, bhMean: a.bhMean, diffA: a.diffA, tA: a.tA, stocksA: a.stocksA, shareBeatBH: a.shareBeatBH, buckets: a.buckets, diffB: a.diffB, tB: a.tB, stocksB: a.stocksB, passA: a.passA, passB: a.passB, enough: a.enough, verdict: a.verdict });

// ---------- 主流程 ----------
const startedAt = new Date().toISOString();
const benches = Object.values(BENCH).flat();
const tracked = STOCKS; // WATCHLIST 里的 id 必须已在 STOCKS 中
const all = [...tracked, ...benches];
const fetched = await pool(all, 6, async s => ({ s, ...(await getBars(s)) }));
const B = new Map(fetched.filter(f => f.bars).map(f => [f.s.id, f.bars]));
const failed = fetched.filter(f => !f.bars).map(f => ({ id: f.s.id, name: f.s.name, errors: f.errors }));
const sources = Object.fromEntries(fetched.filter(f => f.bars).map(f => [f.s.id, { source: f.source, label: SRC_LABEL[f.source], bars: f.bars.length, first: f.bars[0].d, last: f.bars[f.bars.length - 1].d, fallbackFrom: f.errors }]));
console.log(`抓取完成：${B.size}/${all.length}，失败 ${failed.length}`); failed.forEach(f => console.log('  失败', f.id, f.errors.join(' | ')));
const okStocks = tracked.filter(s => B.has(s.id));
if (okStocks.length < tracked.length * 0.8) { console.error('超过 20% 的股票没有行情，中止（不更新网站、不写账本）'); process.exit(1); }
const benchOf = s => BENCH[s.market].map(b => b.id).find(id => B.has(id));
const IND = new Map(okStocks.concat(benches.filter(b => B.has(b.id))).map(s => [s.id, E.computeIndicators(B.get(s.id))]));

// 1) 记账：每只股票在“最后一个完整交易日”出一份计划；(信号日, 股票) 已有记录就不再写。文件只新增、从不改写。
await fs.mkdir(RUNS, { recursive: true });
const runFiles = (await fs.readdir(RUNS)).filter(f => f.endsWith('.json')).sort();
const entries = [];
for (const f of runFiles) { const j = JSON.parse(await fs.readFile(path.join(RUNS, f), 'utf8')); for (const e of j.entries) entries.push({ ...e, writtenAt: j.writtenAt, file: `ledger/${E.RULES_VERSION}/runs/${f}` }); }
const have = new Set(entries.map(e => `${e.signalDate}|${e.id}`));
const fresh = [];
for (const s of okStocks) {
  const bars = B.get(s.id), i = bars.length - 1; if (bars.length < E.PARAMS.warmup + 1) continue;
  const key = `${bars[i].d}|${s.id}`; if (have.has(key)) continue;
  const ind = IND.get(s.id), sc = E.scoreAt(ind, i), p = E.planAt(ind, i);
  fresh.push({ id: s.id, name: s.name, market: s.market, signalDate: bars[i].d, close: bars[i].c, score: sc.score, bucket: sc.bucket, plan: { b1: p.b1, b2: p.b2, stop: p.stop, s1: p.s1, s2: p.s2, atr: p.atr, rr1: p.rr1, rr2: p.rr2 }, source: sources[s.id].source });
}
if (fresh.length && !MOCK) {
  const name = startedAt.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z') + '.json';
  await fs.writeFile(path.join(RUNS, name), JSON.stringify({ rulesVersion: E.RULES_VERSION, writtenAt: startedAt, entries: fresh }, null, 1), { flag: 'wx' }); // wx：文件已存在就报错，绝不覆盖
  for (const e of fresh) entries.push({ ...e, writtenAt: startedAt, file: `ledger/${E.RULES_VERSION}/runs/${name}` });
}
console.log(`账本：原有 ${entries.length - (MOCK ? 0 : fresh.length)} 条，本次新增 ${MOCK ? 0 : fresh.length} 条`);

// 2) 对账
const evald = entries.map(e => {
  const bars = B.get(e.id), s = STOCKS.find(x => x.id === e.id);
  const r = bars ? E.evaluateEntry(bars, e, s && benchOf(s) ? B.get(benchOf(s)) : null) : { status: 'nodata' };
  return { e, r };
});
const done = evald.filter(x => x.r.status === 'done').map(({ e, r }) => ({ symbol: e.id, market: e.market, date: e.signalDate, bucket: e.bucket, ret: r.ret, bh: r.bh, filled: r.filled, exit: r.exit, fwd60: r.fwd60, excess60: r.excess60 }));
const pendingDates = evald.filter(x => x.r.status !== 'done').map(x => x.e.signalDate).sort();
const ledger = {
  rulesVersion: E.RULES_VERSION, generatedAt: startedAt,
  counts: { total: entries.length, done: done.length, open: evald.filter(x => x.r.status === 'open').length, waiting: evald.filter(x => x.r.status === 'waiting' || x.r.status === 'nodata').length },
  firstSignalDate: entries.map(e => e.signalDate).sort()[0] || null,
  estEarliestMaturity: pendingDates.length ? addBizDays(pendingDates[0], E.PARAMS.horizon) : null,
  overall: slim(E.aggregate(done)),
  perMarket: Object.fromEntries(Object.keys(MARKET_NAME).map(m => [m, slim(E.aggregate(done.filter(r => r.market === m)))])),
  entries: evald.map(({ e, r }) => ({ id: e.id, name: e.name, market: e.market, signalDate: e.signalDate, close: e.close, score: e.score, bucket: e.bucket, plan: e.plan, writtenAt: e.writtenAt, file: e.file, status: r.status, exit: r.exit ?? null, ret: r.ret ?? null, bh: r.bh ?? null, daysElapsed: r.daysElapsed ?? 0, firstFillDate: r.firstFillDate ?? null, exitDate: r.exitDate ?? null }))
    .sort((a, b) => (a.signalDate < b.signalDate ? 1 : a.signalDate > b.signalDate ? -1 : a.id < b.id ? -1 : 1)),
};

// 3) 历史回测（同一套规则回放，逐日只用当时已知的数据）
const recsBy = new Map(); let recs = [];
for (const s of okStocks) { const r = E.backtestStock(B.get(s.id), benchOf(s) ? B.get(benchOf(s)) : null, s.id).map(x => ({ ...x, market: s.market })); recsBy.set(s.id, r); recs = recs.concat(r); }
const regime = rs => ({ up: slim(E.aggregate(rs.filter(r => r.idx60 != null && r.idx60 >= 0))), down: slim(E.aggregate(rs.filter(r => r.idx60 != null && r.idx60 < 0))) });
const years = [...new Set(recs.map(r => r.date.slice(0, 4)))].sort();
const backtest = {
  rulesVersion: E.RULES_VERSION, generatedAt: startedAt, stocks: okStocks.length, signalRange: range(recs),
  overall: slim(E.aggregate(recs)), regimes: regime(recs),
  perMarket: Object.fromEntries(Object.keys(MARKET_NAME).map(m => { const rs = recs.filter(r => r.market === m); return [m, { ...slim(E.aggregate(rs)), signalRange: range(rs), stocks: okStocks.filter(s => s.market === m).length, regimes: regime(rs) }]; })),
  perYear: years.map(y => { const rs = recs.filter(r => r.date.startsWith(y)); const st = mean(rs.map(r => r.ret)), bh = mean(rs.map(r => r.bh).filter(x => x != null)); return { year: y, n: rs.length, stratMean: st, bhMean: bh, diffA: st - bh }; }),
  perSymbol: okStocks.map(s => { const a = E.aggregate(recsBy.get(s.id)); return { id: s.id, name: s.name, market: s.market, sector: s.sector, n: a.n, stratMean: a.stratMean, bhMean: a.bhMean, diffA: a.diffA, fillRate: a.fillRate, winRate: a.winRate, stopRate: a.stopRate }; }),
};

// 4) 每只股票一个数据文件：K线 + 同业 + 对冲 + 本股回测
const lite = id => { const bars = B.get(id), ind = IND.get(id), i = bars.length - 1, sc = E.scoreAt(ind, i), lo = ind.low250[i], hi = ind.high250[i]; return { ret60: bars[i].c / bars[i - 60].c - 1, pos52w: hi > lo ? (bars[i].c - lo) / (hi - lo) : null, score: sc.score, label: sc.label }; };
const pack = bars => bars.slice(-520).map(b => [b.d, +b.o.toFixed(4), +b.h.toFixed(4), +b.l.toFixed(4), +b.c.toFixed(4), Math.round(b.v)]);
for (const s of okStocks) {
  const bars = B.get(s.id);
  const others = [...BENCH[s.market].filter(b => B.has(b.id)).map(b => ({ ...b, role: 'bench' })), ...okStocks.filter(o => o.market === s.market && o.sector === s.sector && o.id !== s.id).map(o => ({ ...o, role: 'peer' }))];
  const rel = others.map(o => { const h = E.hedgeStats(bars, B.get(o.id)); return { id: o.id, name: o.name, role: o.role, ...lite(o.id), corr: h?.corr ?? null, beta: h?.beta ?? null, r2: h?.r2 ?? null, rating: h?.rating ?? null }; });
  const a = E.aggregate(recsBy.get(s.id));
  const ind = IND.get(s.id), i = bars.length - 1, me = lite(s.id);
  await writeJSON(path.join(DATA, 'stock', fileId(s.id) + '.json'), { id: s.id, code: s.code, name: s.name, market: s.market, sector: s.sector, lot: s.lot, source: sources[s.id].label, asOf: bars[i].d, close: bars[i].c, chgPct: bars[i].c / bars[i - 1].c - 1, pos52w: me.pos52w, ret60: me.ret60,
    signal: E.scoreAt(ind, i), plan: E.planAt(ind, i), bars: pack(bars), related: rel,
    history: { range: range(recsBy.get(s.id)), n: a.n, fillRate: a.fillRate, winRate: a.winRate, stopRate: a.stopRate, stratMean: a.stratMean, bhMean: a.bhMean, diffA: a.diffA } });
}
for (const b of benches.filter(b => B.has(b.id))) await writeJSON(path.join(DATA, 'stock', fileId(b.id) + '.json'), { id: b.id, code: b.code, name: b.name, market: b.market, bench: true, asOf: B.get(b.id).at(-1).d, bars: pack(B.get(b.id)) });

// 5) 汇总文件
const asOf = Object.fromEntries(Object.keys(MARKET_NAME).map(m => { const ss = okStocks.filter(s => s.market === m); const cnt = {}; ss.forEach(s => { const l = sources[s.id].label; cnt[l] = (cnt[l] || 0) + 1; }); return [m, { asOf: ss.map(s => sources[s.id].last).sort().at(-1) || null, sources: cnt }]; }));
await writeJSON(path.join(DATA, 'universe.json'), { stocks: tracked.map(({ id, code, name, market, sector, lot }) => ({ id, code, name, market, sector, lot, ok: B.has(id) })), watchlist: WATCHLIST, marketName: MARKET_NAME });
await writeJSON(path.join(DATA, 'ledger.json'), ledger);
await writeJSON(path.join(DATA, 'backtest.json'), backtest);
await writeJSON(path.join(DATA, 'meta.json'), { rulesVersion: E.RULES_VERSION, generatedAt: startedAt, finishedAt: new Date().toISOString(), mock: MOCK, markets: asOf, failed, repo: process.env.GITHUB_REPOSITORY || 'rance811-maker/stock-plan-ledger' });
console.log(`回测：${backtest.overall.n} 份计划，${backtest.signalRange?.from} ~ ${backtest.signalRange?.to}，判定 ${backtest.overall.verdict}`);
console.log(`  A: 计划 ${(backtest.overall.stratMean * 100).toFixed(2)}% vs 持有 ${(backtest.overall.bhMean * 100).toFixed(2)}%  t=${backtest.overall.tA?.toFixed(2)}；跌市 计划 ${(backtest.regimes.down.stratMean * 100).toFixed(2)}% vs 持有 ${(backtest.regimes.down.bhMean * 100).toFixed(2)}%（${backtest.regimes.down.n} 份）`);
for (const m of Object.keys(MARKET_NAME)) { const ns = okStocks.filter(s => s.market === m).map(s => sources[s.id].bars); console.log(`  ${MARKET_NAME[m]} 行情截至 ${asOf[m].asOf}，来源 ${JSON.stringify(asOf[m].sources)}，日线根数 ${Math.min(...ns)}~${Math.max(...ns)}，回测 ${backtest.perMarket[m].signalRange?.from} ~ ${backtest.perMarket[m].signalRange?.to}，${backtest.perMarket[m].n} 份`); }

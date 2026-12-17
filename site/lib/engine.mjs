// 分析引擎：纯函数、无依赖。前端展示、每日记账、对账、回测全部调用这一份，保证口径一致。
// bars: [{ d:'YYYY-MM-DD', o, h, l, c, v }]，按日期升序，必须只含已收盘的完整交易日。
// 规则一旦上线即冻结；任何改动必须改 RULES_VERSION，账本按版本分开统计。

export const RULES_VERSION = 'v1.0';

export const PARAMS = {
  horizon: 60,          // 每份计划的有效期（交易日）
  costPerSide: 0.001,   // 单边交易成本 0.1%
  zoneHalfAtr: 0.25,    // 区间半宽 = 0.25 × ATR
  w1: 0.6, w2: 0.4,     // 两档买入的股数比例
  backtestStep: 5,      // 回测每 5 个交易日出一份计划
  warmup: 250,          // 至少 250 根日线后才出计划
  minPlans: 200,        // 判定所需最少已到期计划数
  minT: 2,              // 差值须达到的显著性（按股票分组的 t 值）
  minSpanDays: 84,      // 判定所需首末信号日最少相隔自然日（约 60 个交易日）
};

export const PROFILES = {
  steady:     { label: '稳健', risk: 0.01, cap: 0.20 },
  balanced:   { label: '平衡', risk: 0.02, cap: 0.30 },
  aggressive: { label: '进取', risk: 0.03, cap: 0.40 },
};

// ---------- 指标 ----------
export function sma(a, n) {
  const out = new Array(a.length).fill(null); let s = 0;
  for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; if (i >= n - 1) out[i] = s / n; }
  return out;
}
export function ema(a, n) {
  const out = new Array(a.length).fill(null); const k = 2 / (n + 1); let e = a[0];
  for (let i = 0; i < a.length; i++) { e = i === 0 ? a[0] : a[i] * k + e * (1 - k); out[i] = e; }
  return out;
}
function rollStd(a, n, mean) {
  const out = new Array(a.length).fill(null);
  for (let i = n - 1; i < a.length; i++) { let s = 0; for (let j = i - n + 1; j <= i; j++) s += (a[j] - mean[i]) ** 2; out[i] = Math.sqrt(s / n); }
  return out;
}
function rollExt(a, n, fn) {
  const out = new Array(a.length).fill(null);
  for (let i = 0; i < a.length; i++) { const from = Math.max(0, i - n + 1); let m = a[from]; for (let j = from + 1; j <= i; j++) m = fn(m, a[j]); if (i >= n - 1) out[i] = m; }
  return out;
}
export function rsi(c, n = 14) {
  const out = new Array(c.length).fill(null); let g = 0, l = 0;
  for (let i = 1; i < c.length; i++) {
    const ch = c[i] - c[i - 1], up = Math.max(ch, 0), dn = Math.max(-ch, 0);
    if (i <= n) { g += up / n; l += dn / n; } else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; }
    if (i >= n) out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}
export function atr(bars, n = 14) {
  const out = new Array(bars.length).fill(null); let a = 0;
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i], pc = bars[i - 1].c, tr = Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
    if (i <= n) a += tr / n; else a = (a * (n - 1) + tr) / n;
    if (i >= n) out[i] = a;
  }
  return out;
}

export function computeIndicators(bars) {
  const c = bars.map(b => b.c), h = bars.map(b => b.h), l = bars.map(b => b.l);
  const ma5 = sma(c, 5), ma10 = sma(c, 10), ma20 = sma(c, 20), ma60 = sma(c, 60), ma120 = sma(c, 120);
  const sd = rollStd(c, 20, ma20);
  const bbUp = ma20.map((m, i) => m == null ? null : m + 2 * sd[i]);
  const bbLo = ma20.map((m, i) => m == null ? null : m - 2 * sd[i]);
  const pctB = c.map((x, i) => bbUp[i] == null || bbUp[i] === bbLo[i] ? null : (x - bbLo[i]) / (bbUp[i] - bbLo[i]));
  const e12 = ema(c, 12), e26 = ema(c, 26);
  const dif = e12.map((x, i) => x - e26[i]);
  const dea = ema(dif, 9);
  const hist = dif.map((x, i) => 2 * (x - dea[i]));
  return {
    c, ma5, ma10, ma20, ma60, ma120, bbUp, bbMid: ma20, bbLo, pctB, dif, dea, hist,
    rsi: rsi(c, 14), atr: atr(bars, 14),
    low20: rollExt(l, 20, Math.min), low60: rollExt(l, 60, Math.min), low120: rollExt(l, 120, Math.min), low250: rollExt(l, 250, Math.min),
    high20: rollExt(h, 20, Math.max), high60: rollExt(h, 60, Math.max), high120: rollExt(h, 120, Math.max), high250: rollExt(h, 250, Math.max),
  };
}

// ---------- 综合信号（-6 … +6）----------
export function scoreAt(ind, i) {
  const c = ind.c[i];
  const parts = [
    { key: 'ma20',  name: '收盘价 vs 20日线',  v: c > ind.ma20[i] ? 1 : -1 },
    { key: 'trend', name: '20日线 vs 60日线',  v: ind.ma20[i] > ind.ma60[i] ? 1 : -1 },
    { key: 'ma120', name: '收盘价 vs 120日线', v: c > ind.ma120[i] ? 1 : -1 },
    { key: 'macd',  name: 'MACD 柱',           v: ind.hist[i] > 0 ? 1 : -1 },
    { key: 'rsi',   name: 'RSI(14) 超买超卖',  v: ind.rsi[i] < 30 ? 1 : ind.rsi[i] > 70 ? -1 : 0 },
    { key: 'boll',  name: '布林线位置',        v: ind.pctB[i] < 0 ? 1 : ind.pctB[i] > 1 ? -1 : 0 },
  ];
  const score = parts.reduce((s, p) => s + p.v, 0);
  return { score, label: scoreLabel(score), bucket: scoreBucket(score), parts };
}
export const scoreLabel = s => s >= 3 ? '偏多' : s >= 1 ? '中性偏多' : s === 0 ? '中性' : s >= -2 ? '中性偏空' : '偏空';
export const scoreBucket = s => s >= 3 ? 'bull' : s <= -3 ? 'bear' : 'neutral';

// ---------- 买卖区间 ----------
const r4 = x => Math.round(x * 10000) / 10000;
export function planAt(ind, i) {
  const c = ind.c[i], a = ind.atr[i], hw = PARAMS.zoneHalfAtr * a;
  const ok = v => v != null && isFinite(v);
  // 第一买点：现价下方 3×ATR 以内最近的支撑；没有就取现价下方 0.25×ATR
  const sup1 = [ind.bbLo[i], ind.ma20[i], ind.ma60[i], ind.ma120[i], ind.low20[i], ind.low60[i]].filter(v => ok(v) && v <= c && v >= c - 3 * a);
  const b1c = sup1.length ? Math.max(...sup1) : c - hw;
  // 第二买点：比第一买点低至少 1.5×ATR 的最近支撑；没有就取第一买点下方 2×ATR
  const sup2 = [ind.bbLo[i], ind.ma60[i], ind.ma120[i], ind.low60[i], ind.low120[i], ind.low250[i]].filter(v => ok(v) && v <= b1c - 1.5 * a && v >= b1c - 5 * a);
  const b2c = sup2.length ? Math.max(...sup2) : b1c - 2 * a;
  const stop = b2c - 1.5 * a;
  // 第一卖点：现价与第一买点两者较高者上方至少 1×ATR 的最近阻力；没有就 +2×ATR
  const base = Math.max(c, b1c);
  const res1 = [ind.ma20[i], ind.ma60[i], ind.ma120[i], ind.bbUp[i], ind.high20[i]].filter(v => ok(v) && v >= base + a && v <= base + 6 * a);
  const s1c = res1.length ? Math.min(...res1) : base + 2 * a;
  // 第二卖点：比第一卖点高至少 2×ATR 的最近阻力；没有就 +3×ATR
  const res2 = [ind.bbUp[i], ind.ma60[i], ind.ma120[i], ind.high60[i], ind.high120[i], ind.high250[i]].filter(v => ok(v) && v >= s1c + 2 * a && v <= s1c + 10 * a);
  const s2c = res2.length ? Math.min(...res2) : s1c + 3 * a;
  const zone = m => ({ lo: r4(m - hw), hi: r4(m + hw) });
  const b1 = zone(b1c), b2 = zone(b2c), s1 = zone(s1c), s2 = zone(s2c);
  const risk = b1.hi - stop;
  return { close: c, atr: r4(a), b1, b2, stop: r4(stop), s1, s2, rr1: r4((s1.lo - b1.hi) / risk), rr2: r4((s2.lo - b1.hi) / risk) };
}

// ---------- 仓位 ----------
export function sizing(plan, capital, profileKey = 'steady', lot = 1) {
  const p = PROFILES[profileKey] || PROFILES.steady;
  const avgEntry = PARAMS.w1 * plan.b1.hi + PARAMS.w2 * plan.b2.hi;
  const perShareRisk = avgEntry - plan.stop;
  let n = Math.min(p.risk * capital / perShareRisk, p.cap * capital / avgEntry);
  n = Math.floor(n / lot) * lot;
  const n1 = Math.round(n * PARAMS.w1 / lot) * lot, n2 = n - n1;
  const cost = n1 * plan.b1.hi + n2 * plan.b2.hi;
  const maxLoss = n1 * (plan.b1.hi - plan.stop) + n2 * (plan.b2.hi - plan.stop);
  const sellHalf = Math.round(n / 2 / lot) * lot;
  return { profile: p.label, shares: n, n1, n2, sell1: sellHalf, sell2: n - sellHalf, cost: r4(cost), pctOfCapital: r4(cost / capital), maxLoss: r4(maxLoss), riskBudget: r4(p.risk * capital) };
}

// ---------- 机械执行模拟 ----------
// 计划在第 i 根K线收盘后生成，从第 i+1 根开始执行。plan 的价位必须与 bars 同一复权口径。
export function simulate(bars, i, plan, horizon = PARAMS.horizon, cost = PARAMS.costPerSide) {
  const end = Math.min(i + horizon, bars.length - 1);
  const K = PARAMS.w1 * plan.b1.hi + PARAMS.w2 * plan.b2.hi; // 计划占用资金（每 1 股计划仓位）
  let q = 0, pnl = 0, t1 = false, t2 = false, s1done = false, exit = null, exitDay = null, firstFill = null;
  const buy = (qty, px) => { q += qty; pnl -= qty * px * (1 + cost); };
  const sell = (qty, px) => { q -= qty; pnl += qty * px * (1 - cost); };
  for (let j = i + 1; j <= end && !exit; j++) {
    const b = bars[j];
    if (q > 0) { // 只卖昨天及以前持有的
      if (!s1done && b.h >= plan.s1.lo) { sell(q / 2, Math.max(b.o, plan.s1.lo)); s1done = true; }
      if (q > 0 && b.h >= plan.s2.lo) { sell(q, Math.max(b.o, plan.s2.lo)); exit = 'target'; exitDay = j; break; }
    }
    if (!t1 && b.l <= plan.b1.hi) { buy(PARAMS.w1, Math.min(b.o, plan.b1.hi)); t1 = true; firstFill ??= j; }
    if (!t2 && b.l <= plan.b2.hi) { buy(PARAMS.w2, Math.min(b.o, plan.b2.hi)); t2 = true; firstFill ??= j; }
    if (q > 0 && b.c < plan.stop) { sell(q, b.c); exit = 'stop'; exitDay = j; }
  }
  const complete = !!exit || end - i >= horizon;
  if (q > 0) { pnl += q * bars[end].c * (1 - cost); q = 0; if (!exit) exit = complete ? 'expire' : 'open'; }
  if (!exit) exit = (t1 || t2) ? (s1done ? 'target' : (complete ? 'expire' : 'open')) : (complete ? 'nofill' : 'waiting');
  const o1 = bars[i + 1]?.o, cEnd = bars[end].c;
  const bh = o1 ? (cEnd * (1 - cost) - o1 * (1 + cost)) / o1 : null; // 同期“次日开盘买入持有”
  return { ret: pnl / K, bh, filled: t1 || t2, t1, t2, s1done, exit, complete, daysElapsed: end - i, endDate: bars[end].d, firstFillDate: firstFill != null ? bars[firstFill].d : null, exitDate: exitDay != null ? bars[exitDay].d : null };
}

// 指数同期收益（按日期对齐）
function windowReturn(idxBars, d0, d1) {
  if (!idxBars) return null;
  let a = null, b = null;
  for (const x of idxBars) { if (x.d <= d0) a = x; if (x.d <= d1) b = x; else break; }
  return a && b && a !== b ? b.c / a.c - 1 : (a && b ? 0 : null);
}

// ---------- 单只股票历史回测（逐日只用当时已知的数据）----------
export function backtestStock(bars, indexBars = null, symbol = '_') {
  const ind = computeIndicators(bars), out = [];
  for (let i = PARAMS.warmup; i + PARAMS.horizon < bars.length; i += PARAMS.backtestStep) {
    const sc = scoreAt(ind, i), plan = planAt(ind, i), sim = simulate(bars, i, plan);
    const fwd = n => i + n < bars.length ? bars[i + n].c / bars[i].c - 1 : null;
    const idx60 = windowReturn(indexBars, bars[i].d, bars[i + PARAMS.horizon].d);
    out.push({ symbol, date: bars[i].d, score: sc.score, bucket: sc.bucket, ret: sim.ret, bh: sim.bh, filled: sim.filled, exit: sim.exit, fwd20: fwd(20), fwd60: fwd(60), idx60, excess60: idx60 == null ? null : fwd(60) - idx60 });
  }
  return out;
}

// ---------- 账本对账：把当天记下的计划拿到今天的行情里执行 ----------
// entry: { signalDate, close, plan:{b1,b2,stop,s1,s2}, score, bucket }。行情复权口径可能变过，按信号日收盘价比例缩放。
export function evaluateEntry(bars, entry, indexBars = null) {
  const i = bars.findIndex(b => b.d === entry.signalDate);
  if (i < 0 || i + 1 >= bars.length) return { status: 'waiting', daysElapsed: 0 };
  const k = bars[i].c / entry.close, sc = z => ({ lo: z.lo * k, hi: z.hi * k });
  const p = entry.plan, plan = { b1: sc(p.b1), b2: sc(p.b2), s1: sc(p.s1), s2: sc(p.s2), stop: p.stop * k };
  const sim = simulate(bars, i, plan);
  const fwd = n => i + n < bars.length ? bars[i + n].c / bars[i].c - 1 : null;
  const idx60 = sim.complete && i + PARAMS.horizon < bars.length ? windowReturn(indexBars, bars[i].d, bars[i + PARAMS.horizon].d) : null;
  return { status: sim.complete ? 'done' : 'open', ...sim, fwd20: fwd(20), fwd60: fwd(60), idx60, excess60: idx60 == null || fwd(60) == null ? null : fwd(60) - idx60, lastClose: bars[bars.length - 1].c / k };
}

// ---------- 汇总与判定（标准事先写死）----------
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
export function aggregate(records) {
  // records: 已到期的计划 [{date, bucket, ret, bh, filled, exit, fwd60, excess60}]
  const n = records.length, filled = records.filter(r => r.filled);
  const ds = records.map(r => r.date).sort(); const days = n ? Math.round((Date.parse(ds[n - 1]) - Date.parse(ds[0])) / 864e5) : 0; // 首末信号日相隔的自然日
  const by = b => { const rs = records.filter(r => r.bucket === b); const ex = rs.map(r => r.excess60).filter(x => x != null); return { n: rs.length, fwd60: mean(rs.map(r => r.fwd60).filter(x => x != null)), excess60: mean(ex) }; };
  const strat = mean(records.map(r => r.ret)), bh = mean(records.map(r => r.bh).filter(x => x != null));
  const buckets = { bull: by('bull'), neutral: by('neutral'), bear: by('bear') };
  const diffA = strat != null && bh != null ? strat - bh : null;
  const diffB = buckets.bull.excess60 != null && buckets.bear.excess60 != null ? buckets.bull.excess60 - buckets.bear.excess60 : null;
  // 显著性：按股票分组（同一只股票的计划高度重叠，不能当独立样本），看“各股票差值的均值 ÷ 标准误”是否 ≥ 2
  const groups = new Map(); for (const r of records) { const k = r.symbol ?? '_'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  const tstat = xs => { if (xs.length < 8) return null; const m = mean(xs), sd = Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1)); return sd ? m / (sd / Math.sqrt(xs.length)) : null; };
  const perA = [], perB = [];
  for (const rs of groups.values()) {
    const b = rs.filter(r => r.bh != null); if (b.length) perA.push(mean(b.map(r => r.ret)) - mean(b.map(r => r.bh)));
    const up = rs.filter(r => r.bucket === 'bull' && r.excess60 != null), dn = rs.filter(r => r.bucket === 'bear' && r.excess60 != null);
    if (up.length && dn.length) perB.push(mean(up.map(r => r.excess60)) - mean(dn.map(r => r.excess60)));
  }
  const tA = tstat(perA), tB = tstat(perB);
  const enough = n >= PARAMS.minPlans && days >= PARAMS.minSpanDays && tA != null && tB != null;
  const passA = diffA != null && diffA > 0 && tA != null && tA >= PARAMS.minT, passB = diffB != null && diffB > 0 && tB != null && tB >= PARAMS.minT;
  const verdict = !enough ? '样本不足' : passA && passB ? '有效' : passA || passB ? '部分有效' : '无效';
  return {
    n, spanDays: days, fillRate: n ? filled.length / n : null,
    winRate: filled.length ? filled.filter(r => r.ret > 0).length / filled.length : null,
    stopRate: filled.length ? filled.filter(r => r.exit === 'stop').length / filled.length : null,
    targetRate: filled.length ? filled.filter(r => r.exit === 'target').length / filled.length : null,
    stratMean: strat, stratMeanFilled: mean(filled.map(r => r.ret)), bhMean: bh, diffA, tA, stocksA: perA.length, shareBeatBH: perA.length ? perA.filter(x => x > 0).length / perA.length : null,
    buckets, diffB, tB, stocksB: perB.length, passA, passB, enough, verdict,
  };
}

// ---------- 对冲：β 与 R²（近 250 个共同交易日的日收益）----------
export function hedgeStats(bars, other, n = 250) {
  const m = new Map(other.map(b => [b.d, b.c])); const xs = [], ys = [];
  let px = null, py = null;
  for (const b of bars) { const o = m.get(b.d); if (o == null) continue; if (px != null) { ys.push(b.c / px - 1); xs.push(o / py - 1); } px = b.c; py = o; }
  const X = xs.slice(-n), Y = ys.slice(-n), k = X.length; if (k < 60) return null;
  const mx = mean(X), my = mean(Y); let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < k; i++) { sxy += (X[i] - mx) * (Y[i] - my); sxx += (X[i] - mx) ** 2; syy += (Y[i] - my) ** 2; }
  if (!sxx || !syy) return null;
  const corr = sxy / Math.sqrt(sxx * syy), r2 = corr * corr;
  return { beta: r4(sxy / sxx), corr: r4(corr), r2: r4(r2), n: k, rating: r2 >= 0.7 ? '较好' : r2 >= 0.4 ? '一般' : '基本无效' };
}

// ---------- 单只股票完整分析（给页面用）----------
export function analyze(bars, { capital = 100000, profile = 'steady', lot = 1 } = {}) {
  if (bars.length < PARAMS.warmup + 1) throw new Error('历史数据不足 251 个交易日');
  const ind = computeIndicators(bars), i = bars.length - 1;
  const sc = scoreAt(ind, i), plan = planAt(ind, i), c = bars[i].c;
  const lo = ind.low250[i], hi = ind.high250[i];
  return {
    rulesVersion: RULES_VERSION, asOf: bars[i].d, close: c, chgPct: c / bars[i - 1].c - 1,
    pos52w: hi > lo ? (c - lo) / (hi - lo) : null, ret60: c / bars[i - 60].c - 1,
    signal: sc, plan, sizing: sizing(plan, capital, profile, lot),
    advice: plan.rr1 < 1 ? '第一卖点盈亏比 < 1：现价追入不划算，等回落到买入区再建仓' : null,
    indicators: ind,
  };
}

// 页面只负责展示。所有数字来自 data/*.json（每日任务用 lib/engine.mjs 算好），仓位用同一份 engine 现算。
import * as E from './lib/engine.mjs';

const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const UP = '#dc3c3d', DOWN = '#0aac23', C = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#6a4ce2'], INK = '#191919', INK2 = '#666', GRID = '#e7e7e7', AXIS = '#c2c2c2';
const MN = { US: '美股', HK: '港股', CN: 'A股' }, CUR = { US: '美元', HK: '港元', CN: '人民币' }, MK = ['US', 'CN', 'HK'];
const pct = (x, d = 1) => (x == null ? '—' : (x > 0 ? '+' : '') + (x * 100).toFixed(d) + '%');
const pct0 = x => (x == null ? '—' : Math.round(x * 100) + '%');
const px = x => (x == null ? '—' : x.toFixed(2));
const int = x => Math.round(x).toLocaleString('en-US');
const tv = x => (x == null ? '—' : x.toFixed(2));
const fid = id => id.replace(':', '-');
const cls = x => (x > 0 ? 'up' : x < 0 ? 'down' : '');
const J = async p => { const r = await fetch(p, { cache: 'no-cache' }); if (!r.ok) throw new Error(`读取 ${p} 失败（${r.status}）`); return r.json(); };
const showErr = m => { const e = $('#err'); e.hidden = false; e.textContent = '出错了：' + m; };
window.addEventListener('error', e => showErr(e.message));
window.addEventListener('unhandledrejection', e => showErr(e.reason?.message || String(e.reason)));

const q = new URLSearchParams(location.search);
const S = { tab: q.get('tab') === 'ledger' ? 'ledger' : 'stock', symbol: q.get('symbol'), cm: 'US', vm: 'US', capital: 100000, profile: 'steady', open: {}, sub: 'k', showAll: false, nEntries: 5 };
let D = {}, charts = [], hooks = {}, ran = new Set(), token = 0;

// ---------- 通用部件 ----------
function sec(id, title, k, body, { open = false, lock = false } = {}) {
  const isOpen = lock || (S.open[id] ?? open);
  return `<section class="card acc ${isOpen ? 'open' : ''}" id="${id}" data-title="${title}"><button class="acc-h" ${lock ? 'data-lock' : ''} aria-expanded="${isOpen}"><span class="t">${title}</span><span class="k">${k || ''}</span>${lock ? '' : '<span class="chev">›</span>'}</button><div class="acc-b">${body}</div></section>`;
}
const seg = (key, cur) => `<div class="seg" data-seg="${key}">${MK.map(m => `<button data-v="${m}" class="${m === cur ? 'on' : ''}">${MN[m]}</button>`).join('')}</div>`;
const badge = v => `<span class="badge ${v === '有效' ? 'good' : v === '部分有效' ? 'mid' : v === '无效' ? 'bad' : ''}">${v}</span>`;
function mk(el, opt) { if (!el || !window.echarts) return; const c = echarts.init(el); c.setOption(opt); charts.push(c); return c; }
function runHook(id) { if (hooks[id] && !ran.has(id)) { ran.add(id); hooks[id](); } }
function openSec(id) { const el = document.getElementById(id), h = el?.querySelector('.acc-h'); if (!h) return; el.classList.add('open'); S.open[id] = true; h.setAttribute('aria-expanded', 'true'); runHook(id); charts.forEach(c => c.resize()); }
function mount(html) {
  charts.forEach(c => c.dispose()); charts = []; ran = new Set(); hooks = {};
  $('#main').innerHTML = html;
  const secs = $$('#main section.card');
  $('#secnav').innerHTML = secs.map(s => `<button data-go="${s.id}">${s.dataset.title}</button>`).join('');
  secs.forEach(s => { if (s.classList.contains('open')) runHook(s.id); });
  onScroll();
}
function onScroll() {
  const secs = $$('#main section.card'); let cur = secs[0]?.id;
  for (const s of secs) if (s.getBoundingClientRect().top <= 120) cur = s.id;
  $$('#secnav button').forEach(b => { const on = b.dataset.go === cur; if (on !== b.classList.contains('on')) { b.classList.toggle('on', on); if (on) b.scrollIntoView({ block: 'nearest', inline: 'center' }); } });
}
window.addEventListener('scroll', onScroll, { passive: true });
window.addEventListener('resize', () => charts.forEach(c => c.resize()));
function setURL() { const u = new URLSearchParams(); if (S.tab === 'ledger') u.set('tab', 'ledger'); if (S.symbol) u.set('symbol', S.symbol); history.replaceState(null, '', '?' + u); }

// ---------- 事件 ----------
document.addEventListener('click', e => {
  const t = e.target.closest('button,a'); if (!t) return;
  if (t.dataset.tab) { S.tab = t.dataset.tab; setURL(); render(); scrollTo(0, 0); }
  else if (t.dataset.go) { $('#err').hidden = true; openSec(t.dataset.go); document.getElementById(t.dataset.go)?.scrollIntoView(); }
  else if (t.classList.contains('acc-h')) { if (t.hasAttribute('data-lock')) return; const s = t.parentElement, on = !s.classList.contains('open'); s.classList.toggle('open', on); S.open[s.id] = on; t.setAttribute('aria-expanded', on); if (on) { runHook(s.id); charts.forEach(c => c.resize()); } }
  else if (t.parentElement?.dataset.seg) { S[t.parentElement.dataset.seg] = t.dataset.v; S.showAll = false; S.nEntries = 5; render(true); }
  else if (t.dataset.sym) { S.symbol = t.dataset.sym; S.tab = 'stock'; setURL(); render(); scrollTo(0, 0); }
  else if (t.dataset.profile) { S.profile = t.dataset.profile; render(true); }
  else if (t.dataset.sub) { S.sub = t.dataset.sub; ran.delete('s-charts'); drawSub(); }
  else if (t.dataset.act === 'all') { S.showAll = !S.showAll; render(true); }
  else if (t.dataset.act === 'more') { S.nEntries += 10; render(true); }
  else if (t.dataset.act === 'parts') { const p = $('#parts'); p.hidden = !p.hidden; }
});
document.addEventListener('change', e => { if (e.target.id === 'capital') { const v = +e.target.value; if (v > 0) { S.capital = v; render(true); } } });

// ---------- 个股分析 ----------
let stockCache = {}, drawSub = () => {};
const loadStock = id => (stockCache[id] ??= J(`data/stock/${fid(id)}.json`));
const toBars = d => d.bars.map(([d0, o, h, l, c, v]) => ({ d: d0, o, h, l, c, v }));

async function renderStock(keep) {
  const my = ++token, uni = D.uni, st = uni.stocks.find(s => s.id === S.symbol && s.ok) || uni.stocks.find(s => s.id === (uni.watchlist[0] || 'US:NVDA') && s.ok) || uni.stocks.find(s => s.ok);
  S.symbol = st.id; if (!keep) S.cm = st.market;
  const picker = () => {
    const wl = uni.stocks.filter(s => uni.watchlist.includes(s.id) && s.ok);
    const chip = s => `<button data-sym="${s.id}" class="${s.id === S.symbol ? 'on' : ''}">${s.name}</button>`;
    return `<section class="card pad" id="s-pick" data-title="选股票">${wl.length ? `<div class="sub">我的关注</div><div class="chips" style="margin-bottom:8px">${wl.map(chip).join('')}</div>` : ''}${seg('cm', S.cm)}<div class="chips">${uni.stocks.filter(s => s.market === S.cm && s.ok).map(chip).join('')}</div></section>`;
  };
  if (!keep) mount(picker() + '<p class="loading">正在加载行情…</p>');
  const d = await loadStock(st.id); if (my !== token) return;
  const bars = toBars(d), ind = E.computeIndicators(bars), p = d.plan, sg = d.signal, cur = CUR[d.market], bt = D.bt.overall, h = d.history;
  const sz = Object.fromEntries(Object.keys(E.PROFILES).map(k => [k, E.sizing(p, S.capital, k, d.lot)])), z = sz[S.profile], zr = z2 => `${px(z2.lo)} – ${px(z2.hi)}`;
  const i = bars.length - 1, part = k => sg.parts.find(x => x.key === k).v;
  const rel = d.related, peers = rel.filter(r => r.role === 'peer'), best = [...rel].filter(r => r.r2 != null).sort((a, b) => b.r2 - a.r2)[0];
  const rank = 1 + peers.filter(r => r.ret60 > d.ret60).length;
  const bad = bt.verdict === '无效';
  // 文案
  const trend = `收盘价在 20 日线${part('ma20') > 0 ? '上方' : '下方'}、120 日线${part('ma120') > 0 ? '上方' : '下方'}，20 日线在 60 日线${part('trend') > 0 ? '上方' : '下方'}`;
  const trendTo = part('ma20') + part('trend') + part('ma120');
  const pb = ind.pctB[i], rsi = ind.rsi[i];
  const nowK = `${trend} → ${trendTo >= 2 ? '趋势向上' : trendTo <= -2 ? '趋势向下' : '方向不明'}`;
  const nowB = pb < 0 ? '收盘价跌破下轨（短期跌得急）' : pb > 1 ? '收盘价突破上轨（短期涨得急）' : `收盘价在轨道内，位置 ${pct0(pb)}（0% = 下轨，100% = 上轨）`;
  const nowM = `MACD 柱为${part('macd') > 0 ? '正（动能向上）' : '负（动能向下）'}；RSI ${rsi.toFixed(0)}，${rsi < 30 ? '低于 30，算超卖' : rsi > 70 ? '高于 70，算超买' : '在 30–70 之间，不算超买超卖'}`;
  const cred = `<div class="strip ${bad ? 'warn' : 'info'}"><b>这套规则可信吗？历史回测判定：${bt.verdict}。</b>${D.bt.stocks} 只股票 ${int(bt.n)} 份计划平均 ${pct(bt.stratMean, 2)}，${bt.diffA < 0 ? '输给' : '好于'}买了不动的 ${pct(bt.bhMean, 2)}。这只股票上：计划 ${pct(h.stratMean)}，持有 ${pct(h.bhMean)}。<button class="link" data-tab="ledger">看验证账本 ›</button></div>`;
  const hedgeLine = !best ? '没有可用的对冲数据' : best.r2 < 0.4 ? `没有好用的对冲工具（最高 R² 只有 ${best.r2.toFixed(2)}）` : `首选 ${best.name}，最多抵消约 ${pct0(best.r2)} 波动`;
  let sum = `${d.name}${d.asOf}收盘${px(d.close)}，综合信号${sg.label}（${sg.score > 0 ? '+' : ''}${sg.score}分）。计划：${zr(p.b1).replace(/ /g, '')}买${z.n1}股，${zr(p.b2).replace(/ /g, '')}再买${z.n2}股；收盘跌破${px(p.stop)}全部止损，最坏亏约${int(z.maxLoss)}${cur}。${px(p.s1.lo)}起减仓，${px(p.s2.lo)}起清仓，盈亏比${p.rr1.toFixed(2)}/${p.rr2.toFixed(2)}${p.rr1 < 1 ? '，第一档不足1，别追高' : ''}。${best && best.r2 >= 0.4 ? `对冲首选${best.name}（β${best.beta.toFixed(2)}）。` : ''}这套规则历史回测${bt.verdict}。（仅供参考，非投资建议）`;
  const body = picker()
    + sec('s-sum', '结论', '', `<h2>${d.name}</h2><div class="sub">${MN[d.market]} ${d.code} · ${d.sector} · 规则 ${D.meta.rulesVersion}</div>
      <div class="tiles"><div class="tile"><div class="l">收盘 · ${d.asOf}</div><div class="v">${px(d.close)}</div><div class="s ${cls(d.chgPct)}">${pct(d.chgPct, 2)} 单日</div></div>
      <div class="tile"><div class="l">52周位置</div><div class="v">${pct0(d.pos52w)}</div><div class="s">0%=一年最低</div></div>
      <div class="tile"><div class="l">综合信号</div><div class="v">${sg.label}</div><div class="s"><button class="link" data-act="parts" style="font-size:12px">${sg.score > 0 ? '+' : ''}${sg.score} 分 · 看构成</button></div></div></div>
      <div id="parts" hidden><table>${sg.parts.map(x => `<tr><td>${x.name}</td><td>${x.v > 0 ? '+1 偏多' : x.v < 0 ? '−1 偏空' : '0 中性'}</td></tr>`).join('')}</table><p class="note">六项相加，≥+3 记「偏多」，≤−3 记「偏空」，其余算中性。</p></div>
      <p>按规则，计划是：跌到 <b>${zr(p.b1)}</b> 买第一档，再跌到 <b>${zr(p.b2)}</b> 买第二档；收盘跌破 <b>${px(p.stop)}</b> 全部卖出；涨到 <b>${px(p.s1.lo)}</b> 卖一半，涨到 <b>${px(p.s2.lo)}</b> 卖完。</p>${cred}`, { lock: true })
    + sec('s-plan', '交易计划', `买 ${zr(p.b1)}，止损 ${px(p.stop)}`, `${p.rr1 < 1 ? '<div class="strip warn">第一卖点盈亏比 &lt; 1：现价追进去不划算，按规则应等回落到买入区再买。</div>' : ''}
      <div class="tw"><table><tr><th>动作</th><th>价格区间</th><th>股数</th></tr>
      <tr><td><span class="tag b">买入①</span>第一买点</td><td>${zr(p.b1)}</td><td>${z.n1}</td></tr><tr><td><span class="tag b">买入②</span>第二买点</td><td>${zr(p.b2)}</td><td>${z.n2}</td></tr>
      <tr><td><span class="tag r">止损</span>收盘跌破</td><td>${px(p.stop)}</td><td>全部</td></tr>
      <tr><td><span class="tag o">卖出①</span>减仓</td><td>${zr(p.s1)}</td><td>${z.sell1}</td></tr><tr><td><span class="tag o">卖出②</span>清仓</td><td>${zr(p.s2)}</td><td>${z.sell2}</td></tr></table></div>
      <div class="tiles"><div class="tile"><div class="l">盈亏比 ①</div><div class="v">${p.rr1.toFixed(2)}</div><div class="s">${p.rr1 < 1 ? '小于 1，不划算' : '赚的空间 ÷ 亏的空间'}</div></div><div class="tile"><div class="l">盈亏比 ②</div><div class="v">${p.rr2.toFixed(2)}</div><div class="s">涨到第二卖点</div></div><div class="tile"><div class="l">波动 ATR(14)</div><div class="v">${px(p.atr)}</div><div class="s">近 14 天日均振幅</div></div></div>
      <p class="note">股数按「买多少」里选的 ${z.profile} 档计算。价位按 ${d.source} 的日线计算${d.lot > 1 ? `，A 股按 ${d.lot} 股一手取整` : ''}。</p>`, { open: true })
    + sec('s-size', '买多少', `${z.profile}档 ${z.shares} 股，最坏亏 ${int(z.maxLoss)} ${cur}`, `<p>这一步<b>只决定买多少股，不改变买卖价位</b>。你选的是：万一两档都买了又跌破止损，最多愿意亏掉总资金的百分之几。</p>
      <div class="field"><label for="capital">总资金</label><input id="capital" type="number" inputmode="numeric" min="1000" step="1000" value="${S.capital}"><span class="sub">${cur}</span></div>
      <div class="tw"><table class="cmp"><tr><th></th>${Object.entries(E.PROFILES).map(([k, v]) => `<th class="${k === S.profile ? 'sel' : ''}"><button class="link" style="text-decoration:none;font-weight:700;color:inherit" data-profile="${k}">${v.label}</button></th>`).join('')}</tr>
      ${[['最多亏总资金的', k => pct0(E.PROFILES[k].risk)], ['单只股票最多占', k => pct0(E.PROFILES[k].cap)], ['总共买', k => sz[k].shares + ' 股'], ['第一档 / 第二档', k => `${sz[k].n1} / ${sz[k].n2}`], ['占用资金', k => `${int(sz[k].cost)}<small>${pct(sz[k].pctOfCapital).slice(1)}</small>`], ['最坏情况亏', k => int(sz[k].maxLoss)]]
        .map(([l, f]) => `<tr><td>${l}</td>${Object.keys(E.PROFILES).map(k => `<td class="${k === S.profile ? 'sel' : ''}">${f(k)}</td>`).join('')}</tr>`).join('')}</table></div>
      <p class="note">点列名切换档位，「交易计划」里的股数会跟着变。最坏情况 = 两档都按区间上沿买入后，跌破止损全部卖出。${bad ? '规则本身回测无效，这里选哪档都不改变这个结论。' : ''}</p>`)
    + sec('s-trust', '这套规则靠谱吗', `${h.n} 份计划 ${pct(h.stratMean)}，${h.diffA < 0 ? '输给' : '好于'}拿着不动 ${pct(h.bhMean)}`, `<p class="sub">这只股票：${h.range?.from} 至 ${h.range?.to}，每 5 个交易日出一份计划，每份执行 60 个交易日</p>
      <div class="kv"><div>计划份数<b>${h.n}</b>成交率 ${pct0(h.fillRate)}</div><div>胜率<b>${pct0(h.winRate)}</b>止损率 ${pct0(h.stopRate)}</div><div>计划平均<b>${pct(h.stratMean)}</b>持有 ${pct(h.bhMean)}</div></div>
      <p>过去 ${h.n} 份计划平均 ${pct(h.stratMean)}，同期买入持有 ${pct(h.bhMean)}：这套规则在这只股票上${h.diffA < 0 ? '没有跑赢' : '跑赢了'}拿着不动。单只股票样本少，只作参考，整体结论看「验证账本」。</p>
      <div class="strip info">K线、均线、布林线、MACD、RSI 都是<b>同一份价格数据的不同画法</b>，不是几份独立的证据；它们不包含公司赚不赚钱、贵不贵、有没有新消息。图看起来专业不等于有用，有没有用只能拿结果对答案——这就是「验证账本」在做的事。</div>`)
    + sec('s-charts', '三张图', nowK.split(' → ')[1] + '：' + trend.split('，')[0], `<div class="subtabs"><button data-sub="k">K线与均线</button><button data-sub="b">布林线</button><button data-sub="m">MACD 与 RSI</button></div><div id="c-main" class="chart"></div><div id="c-now" class="now"></div><div id="c-pro" class="note"></div>`)
    + sec('s-peer', '同业对比', peers.length ? `近60日 ${pct(d.ret60, 0)}，${peers.length + 1} 只同业里排第 ${rank}` : `近60日 ${pct(d.ret60, 0)}`, `<div class="tw"><table><tr><th>名称</th><th>近60日</th><th>相关</th><th>52周位置</th><th>信号</th></tr>
      <tr><td><b>${d.name}</b><small>本股</small></td><td class="${cls(d.ret60)}">${pct(d.ret60)}</td><td>—</td><td>${pct0(d.pos52w)}</td><td>${sg.label}</td></tr>
      ${rel.map(r => `<tr><td>${r.role === 'peer' ? `<button class="link" data-sym="${r.id}">${r.name}</button>` : r.name}<small>${r.role === 'bench' ? '基准' : '同业'}</small></td><td class="${cls(r.ret60)}">${pct(r.ret60)}</td><td>${r.corr == null ? '—' : r.corr.toFixed(2)}</td><td>${pct0(r.pos52w)}</td><td>${r.label}</td></tr>`).join('')}</table></div>
      <p class="note">相关 = 近一年日涨跌的相关系数（1 = 完全同涨同跌）。下图：近一年走势，起点统一为 100。</p><div id="c-peer" class="chart" style="height:300px"></div>`)
    + sec('s-hedge', '对冲', hedgeLine, `<div class="tw"><table><tr><th>候选</th><th>β</th><th>R²</th><th>评价</th></tr>${[...rel].filter(r => r.r2 != null).sort((a, b) => b.r2 - a.r2).map((r, k) => `<tr><td>${r.name}${k === 0 && r.r2 >= 0.4 ? ' <span class="tag b">首选</span>' : ''}<small>${r.role === 'bench' ? '基准 ETF' : '同业'}</small></td><td>${r.beta.toFixed(2)}</td><td>${r.r2.toFixed(2)}</td><td>${r.rating}</td></tr>`).join('')}</table></div>
      <p>${!best ? '' : best.r2 < 0.4 ? `相关性最高的 ${best.name} 也只能解释约 ${pct0(best.r2)} 的日波动，对冲基本无效，不如直接少买。` : `首选 ${best.name}：每持有 1 元这只股票，约需反向 ${best.beta.toFixed(2)} 元；理论上最多抵消约 ${pct0(best.r2)} 的日波动，剩下约 ${pct0(1 - best.r2)} 是这只股票自己的波动，对冲不掉。`}</p><p class="note">β、R² 用近 250 个共同交易日的日涨跌计算；R² ≥ 0.7 较好，0.4–0.7 一般，&lt; 0.4 基本无效。</p>`)
    + sec('s-text', '总结', `${[...sum].length} 字`, `<p>${sum}</p><p class="note">共 ${[...sum].length} 字，全部由上面的计算结果自动拼出。</p>`);
  mount(body);
  // 图
  const N = 250, from = bars.length - N, x = bars.slice(from).map(b => b.d), sl = a => a.slice(from).map(v => (v == null ? null : +v.toFixed(3)));
  const base = (grids, extra = {}) => ({ animation: false, textStyle: { color: INK2 }, legend: { type: 'scroll', top: 0, itemWidth: 14, textStyle: { color: INK2 } }, tooltip: { trigger: 'axis', confine: true, axisPointer: { type: 'cross' } }, axisPointer: { link: [{ xAxisIndex: 'all' }] }, grid: grids,
    xAxis: grids.map((g, k) => ({ type: 'category', data: x, gridIndex: k, boundaryGap: true, axisTick: { show: false }, axisLine: { lineStyle: { color: AXIS } }, axisLabel: { show: k === grids.length - 1, color: INK2, fontSize: 10, alignMinLabel: 'left', alignMaxLabel: 'right' } })), ...extra });
  const yA = (k, o = {}) => ({ gridIndex: k, scale: true, position: 'right', splitLine: { lineStyle: { color: GRID } }, axisLabel: { color: INK2, fontSize: 10 }, ...o });
  const line = (name, data, color, o = {}) => ({ name, type: 'line', data, showSymbol: false, lineStyle: { width: 1.5, color, ...(o.dash ? { type: 'dashed' } : {}) }, itemStyle: { color }, ...o.s });
  const g2 = [{ left: 8, right: 46, top: 34, height: '54%' }, { left: 8, right: 46, top: '72%', height: '20%' }];
  const nice = (v, f) => { const u = v >= 200 ? 10 : v >= 20 ? 1 : v >= 2 ? 0.1 : 0.01; return +(f(v / u) * u).toFixed(2); };
  const opts = {
    k: () => { const lo = Math.min(...bars.slice(from).map(b => b.l), p.stop), hi = Math.max(...bars.slice(from).map(b => b.h), p.s2.hi), zn = (z2, n, c) => [{ name: n, yAxis: z2.lo, itemStyle: { color: c } }, { yAxis: z2.hi }];
      return { ...base(g2), yAxis: [yA(0, { min: nice(lo * 0.97, Math.floor), max: nice(hi * 1.02, Math.ceil) }), yA(1, { scale: false, splitNumber: 2, splitLine: { show: false }, axisLabel: { color: INK2, fontSize: 10, formatter: v => (v >= 1e8 ? (v / 1e8).toFixed(1) + '亿' : v >= 1e4 ? (v / 1e4).toFixed(0) + '万' : v) } })],
        series: [{ name: 'K线', type: 'candlestick', data: bars.slice(from).map(b => [b.o, b.c, b.l, b.h]), itemStyle: { color: UP, color0: DOWN, borderColor: UP, borderColor0: DOWN },
          markArea: { silent: true, label: { position: 'insideLeft', color: INK, fontSize: 10 }, data: [zn(p.b1, '买①', 'rgba(37,125,224,.18)'), zn(p.b2, '买②', 'rgba(37,125,224,.18)'), zn(p.s1, '卖①', 'rgba(244,114,48,.2)'), zn(p.s2, '卖②', 'rgba(244,114,48,.2)')] },
          markLine: { silent: true, symbol: 'none', lineStyle: { color: UP, type: 'dashed' }, label: { formatter: '止损 ' + px(p.stop), position: 'insideStartTop', color: UP, fontSize: 10 }, data: [{ yAxis: p.stop }] } },
        ...['ma5', 'ma10', 'ma20', 'ma60', 'ma120'].map((key, k) => line(key.toUpperCase(), sl(ind[key]), C[k])),
        { name: '成交量', type: 'bar', xAxisIndex: 1, yAxisIndex: 1, data: bars.slice(from).map(b => ({ value: b.v, itemStyle: { color: b.c >= b.o ? UP : DOWN } })) }] }; },
    b: () => ({ ...base(g2), yAxis: [yA(0), yA(1, { splitNumber: 2 })], series: [line('收盘价', sl(ind.c), INK), line('上轨', sl(ind.bbUp), C[0]), line('中轨', sl(ind.bbMid), '#999', { dash: 1 }), line('下轨', sl(ind.bbLo), C[0]),
      { ...line('%B', sl(ind.pctB), C[5]), xAxisIndex: 1, yAxisIndex: 1, markLine: { silent: true, symbol: 'none', lineStyle: { color: AXIS, type: 'dashed' }, label: { color: INK2, fontSize: 10 }, data: [{ yAxis: 0 }, { yAxis: 1 }] } }] }),
    m: () => ({ ...base([{ left: 8, right: 46, top: 34, height: '40%' }, { left: 8, right: 46, top: '60%', height: '32%' }]), yAxis: [yA(0), yA(1, { scale: false, min: 0, max: 100, interval: 25 })],
      series: [line('DIF', sl(ind.dif), C[0]), line('DEA', sl(ind.dea), C[1]), { name: 'MACD柱', type: 'bar', data: sl(ind.hist).map(v => ({ value: v, itemStyle: { color: v >= 0 ? UP : DOWN } })) },
        { ...line('RSI(14)', sl(ind.rsi), C[5]), xAxisIndex: 1, yAxisIndex: 1, markArea: { silent: true, data: [[{ yAxis: 70, itemStyle: { color: 'rgba(244,114,48,.12)' } }, { yAxis: 100 }], [{ yAxis: 0, itemStyle: { color: 'rgba(37,125,224,.12)' } }, { yAxis: 30 }]] }, markLine: { silent: true, symbol: 'none', lineStyle: { color: AXIS, type: 'dashed' }, label: { color: INK2, fontSize: 10 }, data: [{ yAxis: 30 }, { yAxis: 70 }] } }] }),
  };
  const txt = { k: [nowK, '优势：直观看趋势和量价。劣势：均线滞后，震荡市容易失效。蓝色带 = 买入区，橙色带 = 卖出区，红色虚线 = 止损。'], b: [nowB, '优势：轨道宽窄随波动自动调整。劣势：趋势行情里价格会沿着轨道一直走，碰轨不等于反转。'], m: [nowM, '优势：拐点看起来清晰。劣势：横盘时来回给假信号。'] };
  let subChart = null;
  drawSub = () => { $$('.subtabs button').forEach(b => b.classList.toggle('on', b.dataset.sub === S.sub)); if (subChart) { subChart.dispose(); charts = charts.filter(c => c !== subChart); } subChart = mk($('#c-main'), opts[S.sub]()); $('#c-now').innerHTML = '<b>现在：</b>' + txt[S.sub][0]; $('#c-pro').textContent = txt[S.sub][1]; };
  hooks = { 's-charts': drawSub,
    's-peer': async () => { const others = await Promise.all(rel.map(r => loadStock(r.id).catch(() => null))); if (my !== token) return;
      const norm = bs => { const m = new Map(bs.map(b => [b[0], b[4]])); let b0 = null; return x.map(dt => { const v = m.get(dt); if (v == null) return null; b0 ??= v; return +(v / b0 * 100).toFixed(1); }); };
      let pc = 0; const ser = [line(d.name, norm(d.bars), INK, { s: { lineStyle: { width: 2.5, color: INK }, z: 5 } })];
      rel.forEach((r, k) => { if (!others[k]) return; ser.push(r.role === 'bench' ? line(r.name, norm(others[k].bars), '#999', { dash: 1 }) : line(r.name, norm(others[k].bars), C[pc++ % 6])); });
      mk($('#c-peer'), { ...base([{ left: 8, right: 40, top: 52, bottom: 24 }]), yAxis: [yA(0)], series: ser.map(s2 => ({ ...s2, connectNulls: true })) }); } };
  ['s-sum', 's-plan', 's-size', 's-trust', 's-charts', 's-peer', 's-hedge', 's-text'].forEach(id => { if (document.getElementById(id)?.classList.contains('open')) runHook(id); });
}

// ---------- 验证账本 ----------
function renderLedger() {
  const bt = D.bt, o = bt.overall, L = D.ledger, repo = `https://github.com/${D.meta.repo}`, m = S.vm, pm = bt.perMarket;
  const A = a => `<div class="kv"><div>计划平均收益<b>${pct(a.stratMean, 2)}</b>每份计划</div><div>买入持有平均<b>${pct(a.bhMean, 2)}</b>同期</div><div>差值<b class="${cls(a.diffA)}">${pct(a.diffA, 2)}</b>t = ${tv(a.tA)}</div></div><p class="note">${a.stocksA} 只股票里，${pct0(a.shareBeatBH)} 的股票计划跑赢了持有。t 值按股票分组计算，≥ 2 才算统计上站得住。</p>`;
  const Bk = a => `<div class="kv"><div>偏多之后 · ${a.buckets.bull.n} 份<b>${pct(a.buckets.bull.excess60, 2)}</b>60 日超额</div><div>中性 · ${a.buckets.neutral.n} 份<b>${pct(a.buckets.neutral.excess60, 2)}</b>60 日超额</div><div>偏空之后 · ${a.buckets.bear.n} 份<b>${pct(a.buckets.bear.excess60, 2)}</b>60 日超额</div></div>
    <p class="note">偏多 − 偏空 = ${pct(a.diffB, 2)}，t = ${tv(a.tB)}。超额 = 股票 60 日涨跌 − 同期该市场基准 ETF 涨跌。${a.diffB > 0 && a.tB < 0 ? '合起来看偏多略好，但逐只股票看多数是反的，所以不算数。' : ''}</p>`;
  const ok = (pass, a) => `<span class="tag ${pass ? 'b' : 'r'}">${pass ? '成立' : '不成立'}</span>`;
  const reg = bt.regimes, rrow = (n, a) => `<tr><td>${n}</td><td>${int(a.n)}</td><td>${pct(a.stratMean)}</td><td>${pct(a.bhMean)}</td><td class="${cls(a.diffA)}">${pct(a.diffA)}<small>t ${tv(a.tA)}</small></td><td>${pct0(a.shareBeatBH)}</td></tr>`;
  const dn = reg.down, regLine = dn.n === 0 ? '回测区间里没有基准下跌的窗口。' : dn.diffA > 0 && dn.tA >= 2 ? `基准下跌的窗口里，计划比拿着不动好 ${pct(dn.diffA).slice(1)}，统计上站得住。` : dn.diffA > 0 ? `基准下跌的窗口里，计划比拿着不动好 ${pct(dn.diffA).slice(1)}，但统计上站不住（t = ${tv(dn.tA)}）。` : `即使在基准下跌的窗口里，计划也没有跑赢拿着不动（差 ${pct(dn.diffA)}）。`;
  const ps = bt.perSymbol.filter(s => s.market === m).sort((a, b) => b.diffA - a.diffA), win = ps.filter(s => s.diffA > 0).length;
  const prow = s => `<div class="row"><div><button class="link" data-sym="${s.id}">${s.name}</button><small>计划 ${pct(s.stratMean)} · 持有 ${pct(s.bhMean)}</small></div><div class="r ${cls(s.diffA)}">${pct(s.diffA)}</div></div>`;
  const ents = L.entries.filter(e => e.market === m);
  const stt = e => (e.status === 'done' ? { stop: '已止损', target: '已止盈', expire: '到期', nofill: '未成交' }[e.exit] : e.status === 'open' ? (e.exit === 'open' ? '持仓中' : '等待成交') : '刚记下');
  const erow = e => `<div class="row"><div><b>${e.name}</b> <span class="sub">${e.id.split(':')[1]}</span><small>信号日 ${e.signalDate} · 综合信号 ${e.score > 0 ? '+' : ''}${e.score} · 买 ${px(e.plan.b1.lo)}–${px(e.plan.b1.hi)} · 止损 ${px(e.plan.stop)}</small><small><a href="${repo}/blob/main/${e.file}" target="_blank" rel="noopener">原始记录 ↗</a></small></div><div class="r"><span class="tag g">${stt(e)}</span><small>${e.ret == null ? '尚无行情' : `计划 ${pct(e.ret)} · 持有 ${pct(e.bh)}`}</small></div></div>`;
  const rng = r => (r ? `${r.from} 至 ${r.to}` : '—');
  const html =
    sec('v-sum', '结论', '', `<h2>这套买卖规则有没有用？</h2><p class="sub">规则版本 ${bt.rulesVersion} · 标准事先写死，见最下面「怎样算有效」</p><p>${badge(o.verdict)}</p>
      <p>历史回测：${bt.stocks} 只股票、${int(o.n)} 份计划，平均每份 <b>${pct(o.stratMean, 2)}</b>；同期「买了不动」<b>${pct(o.bhMean, 2)}</b>。${o.passB ? '信号「偏多」之后确实比「偏空」之后更好。' : '信号「偏多」之后也没有比「偏空」之后明显更好。'}</p>
      <h3>三种验证方式</h3><ul class="ways"><li><span class="n">1</span><div><b>历史回测 — 已完成，结论：${o.verdict}</b><span class="sub">把同一套规则放回过去逐日回放，今天就有答案</span></div></li>
      <li><span class="n">2</span><div><b>模拟账本 — 进行中，已记 ${L.counts.total} 份${L.estEarliestMaturity ? `，最早约 ${L.estEarliestMaturity} 出结果` : ''}</b><span class="sub">只记账、不下单，不花一分钱；用来证明规则没有事后改过</span></div></li>
      <li><span class="n">3</span><div><b>真金白银 — 不需要</b><span class="sub">前两种就够回答「有没有用」</span></div></li></ul>`, { lock: true })
    + sec('v-bt', '历史回测', `${int(o.n)} 份计划，${rng(bt.signalRange)}`, `<p class="sub">用同一套规则回放过去，逐日只用当时已知的数据；每 5 个交易日出一份计划，每份执行 60 个交易日，单边成本 0.1%</p>
      <h3>标准 A：计划 vs 买了不动 ${ok(o.passA)}</h3>${A(o)}<h3>标准 B：「偏多」之后 vs「偏空」之后 ${ok(o.passB)}</h3>${Bk(o)}<div id="c-bucket" class="chart s" style="height:150px"></div>
      <div class="kv"><div>成交率<b>${pct0(o.fillRate)}</b>跌进过买入区</div><div>胜率<b>${pct0(o.winRate)}</b>成交后赚钱的</div><div>止损率<b>${pct0(o.stopRate)}</b>成交后被止损</div></div>
      <h3>分市场</h3><div class="tw"><table><tr><th>市场</th><th>样本</th><th>计划</th><th>持有</th><th>差值</th><th>判定</th></tr>${MK.map(k => `<tr><td>${MN[k]}<small>${rng(pm[k].signalRange)}</small></td><td>${int(pm[k].n)}</td><td>${pct(pm[k].stratMean)}</td><td>${pct(pm[k].bhMean)}</td><td class="${cls(pm[k].diffA)}">${pct(pm[k].diffA)}<small>t ${tv(pm[k].tA)}</small></td><td>${pm[k].verdict}</td></tr>`).join('')}</table></div>
      <h3>分年份</h3><div class="tw"><table><tr><th>信号年份</th><th>样本</th><th>计划</th><th>持有</th><th>差值</th></tr>${bt.perYear.map(y => `<tr><td>${y.year}</td><td>${int(y.n)}</td><td>${pct(y.stratMean)}</td><td>${pct(y.bhMean)}</td><td class="${cls(y.diffA)}">${pct(y.diffA)}</td></tr>`).join('')}</table></div>`, { open: true })
    + sec('v-reg', '涨市跌市分开看', dn.n ? `跌市里计划 ${pct(dn.stratMean)}，持有 ${pct(dn.bhMean)}` : '', `<p class="sub">按每份计划执行的那 60 天里，该市场基准 ETF 是涨还是跌来分</p><div class="tw"><table><tr><th>窗口</th><th>样本</th><th>计划</th><th>持有</th><th>差值</th><th>跑赢占比</th></tr>${rrow('基准上涨', reg.up)}${rrow('基准下跌', dn)}</table></div>
      <p><b>${regLine}</b></p><p class="note">跌市里少亏一点不等于规则有效：它大部分时间没满仓，跌的时候自然亏得少。真正要看的是涨跌合在一起的总账，也就是上面的标准 A。</p>`)
    + sec('v-stock', '逐只股票', `${MN[m]} ${ps.length} 只，${win} 只跑赢持有`, `${seg('vm', m)}<p><b>${MN[m]} ${ps.length} 只里，${win} 只的计划跑赢了拿着不动，${ps.length - win} 只跑输。</b></p><p class="note">条形 = 计划平均收益 − 买入持有平均收益。蓝色 = 跑赢，灰色 = 跑输。</p><div id="c-stock" class="chart" style="height:${ps.length * 24 + 30}px"></div>
      <h3>跑赢最多</h3><div class="rows">${ps.slice(0, 3).map(prow).join('')}</div><h3>跑输最多</h3><div class="rows">${ps.slice(-3).reverse().map(prow).join('')}</div>
      <button class="more" data-act="all">${S.showAll ? '收起明细' : '查看全部明细'}</button>${S.showAll ? `<div class="tw"><table><tr><th>股票</th><th>计划</th><th>持有</th><th>差值</th><th>成交率</th><th>胜率</th></tr>${ps.map(s => `<tr><td><button class="link" data-sym="${s.id}">${s.name}</button><small>${s.n} 份</small></td><td>${pct(s.stratMean)}</td><td>${pct(s.bhMean)}</td><td class="${cls(s.diffA)}">${pct(s.diffA)}</td><td>${pct0(s.fillRate)}</td><td>${pct0(s.winRate)}</td></tr>`).join('')}</table></div>` : ''}`)
    + sec('v-led', '模拟账本', `已记 ${L.counts.total} 份，到期 ${L.counts.done} 份`, `<p class="sub">只记账、不下单，不花一分钱</p><p>系统每个交易日把计划写下来，之后拿真实行情对答案。<b>你不需要买卖任何股票。</b>每次记账都是一次公开的 <a href="${repo}/commits/main/ledger" target="_blank" rel="noopener">git 提交</a>，带时间戳，改过会留痕。</p>
      <p>${badge(L.overall.verdict)}</p><p><b>已记录 ${L.counts.total} 份 · 已到期 ${L.counts.done} 份${L.estEarliestMaturity ? ` · 最早约 ${L.estEarliestMaturity} 到期` : ''}</b></p>
      <div class="kv"><div>刚记下<b>${L.counts.waiting}</b>等下一个交易日</div><div>执行中<b>${L.counts.open}</b>60 个交易日内</div><div>已到期<b>${L.counts.done}</b>计入判定</div></div>
      ${L.counts.done ? `<h3>标准 A ${ok(L.overall.passA)}</h3>${A(L.overall)}<h3>标准 B ${ok(L.overall.passB)}</h3>${Bk(L.overall)}` : '<p class="note">到期计划满 200 份、时间跨度满 84 天之后，这里会给出和回测同样口径的判定。</p>'}
      <h3>最近的计划</h3>${seg('vm', m)}<div class="rows">${ents.slice(0, S.nEntries).map(erow).join('') || '<p class="note">这个市场还没有记录。</p>'}</div>${ents.length > S.nEntries ? `<button class="more" data-act="more">再显示 10 条（共 ${ents.length} 条）</button>` : ''}`)
    + sec('v-rule', '怎样算有效', '五条规则，上线前写死', `<ol class="rules"><li>每个交易日收盘后，系统自动为股票池里每只股票记下一份计划（买卖区间、止损），带时间戳，写入后不能修改。</li><li>每份计划从下一个交易日开始机械执行 60 个交易日：跌进买入区就买，涨到卖出区就卖，收盘跌破止损就全卖，单边成本 0.1%。</li><li>标准 A：计划的平均收益 &gt; 同期「次日开盘买入、拿着不动」的平均收益。</li><li>标准 B：综合信号「偏多」之后 60 日的超额收益 &gt; 「偏空」之后的。</li><li>两条都成立且统计上站得住（按股票分组 t 值 ≥ 2）才算「有效」；只成立一条是「部分有效」；否则「无效」。到期计划不足 200 份或时间跨度不足 84 天，显示「样本不足」。</li></ol><p class="note">规则代码：<a href="${repo}/blob/main/site/lib/engine.mjs" target="_blank" rel="noopener">engine.mjs</a>。任何改动都必须换版本号，账本按版本分开统计。</p>`)
    + sec('v-note', '说明', '回测和模拟账本各自的局限', `<p>回测能马上给出答案，但规则是看过历史之后才定的；模拟账本从上线那天起记录，规则不能再改，所以更可信。两者结论一致才算数。</p><p>同一时期股票齐涨齐跌，样本并不完全独立，结论要打折看。</p><p>这套规则只看价格，不看公司基本面、估值和消息。它无效，不代表所有投资方法都无效。</p>`);
  mount(html);
  hooks = {
    'v-bt': () => mk($('#c-bucket'), { animation: false, grid: { left: 64, right: 56, top: 6, bottom: 22 }, tooltip: { trigger: 'axis', confine: true, valueFormatter: v => v.toFixed(2) + '%' }, xAxis: { type: 'value', axisLabel: { color: INK2, fontSize: 10, formatter: '{value}%' }, splitLine: { lineStyle: { color: GRID } } }, yAxis: { type: 'category', inverse: true, data: ['偏多之后', '中性', '偏空之后'], axisLine: { lineStyle: { color: AXIS } }, axisTick: { show: false }, axisLabel: { color: INK } },
      series: [{ name: '60 日平均超额收益', type: 'bar', barWidth: 16, itemStyle: { color: C[0], borderRadius: 3 }, label: { show: true, position: 'right', color: INK, formatter: x2 => (x2.value > 0 ? '+' : '') + x2.value.toFixed(2) + '%' }, data: ['bull', 'neutral', 'bear'].map(k => +((o.buckets[k].excess60 ?? 0) * 100).toFixed(2)) }] }),
    'v-stock': () => mk($('#c-stock'), { animation: false, grid: { left: 92, right: 52, top: 4, bottom: 22 }, tooltip: { trigger: 'axis', confine: true, axisPointer: { type: 'shadow' }, formatter: a => { const s = ps[a[0].dataIndex]; return `${s.name}<br>计划 ${pct(s.stratMean)} · 持有 ${pct(s.bhMean)}<br>差值 ${pct(s.diffA)} · 成交率 ${pct0(s.fillRate)}`; } },
      xAxis: { type: 'value', min: v => Math.floor(Math.min(v.min, 0) * 1.3 - 0.5), max: v => Math.ceil(Math.max(v.max, 0) * 1.3 + 0.5), axisLabel: { color: INK2, fontSize: 10, formatter: '{value}%' }, splitLine: { lineStyle: { color: GRID } } }, yAxis: { type: 'category', inverse: true, data: ps.map(s => s.name), axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: INK, fontSize: 12 } },
      series: [{ type: 'bar', barWidth: 14, data: ps.map(s => ({ value: +(s.diffA * 100).toFixed(1), itemStyle: { color: s.diffA > 0 ? C[0] : '#9aa0a6', borderRadius: 3 }, label: { position: s.diffA > 0 ? 'right' : 'left' } })), label: { show: true, color: INK, fontSize: 11, formatter: x2 => (x2.value > 0 ? '+' : '') + x2.value.toFixed(1) + '%' }, markLine: { silent: true, symbol: 'none', lineStyle: { color: AXIS }, label: { show: false }, data: [{ xAxis: 0 }] } }] }),
  };
  ['v-bt', 'v-stock'].forEach(id => { if (document.getElementById(id).classList.contains('open')) runHook(id); });
}

// ---------- 启动 ----------
function render(keep = false) {
  const y = keep ? scrollY : 0;
  $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
  const done = () => { if (keep) scrollTo(0, y); };
  if (S.tab === 'stock') renderStock(keep).then(done).catch(e => showErr(e.message)); else { renderLedger(); done(); }
  const mm = D.meta, t = new Date(mm.generatedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
  $('#foot').innerHTML = `${mm.mock ? '<b>当前是测试用的模拟数据，不是真实行情。</b><br>' : ''}数据来源：${MK.map(k => `${MN[k]} ${Object.keys(mm.markets[k].sources).join('/') || '—'}（截至 ${mm.markets[k].asOf || '—'}）`).join('；')} · 最近一次更新 ${t}（北京时间）${mm.failed.length ? ` · 本次没取到行情：${mm.failed.map(f => f.name).join('、')}` : ''}<br>仅供研究学习，不构成投资建议 · <a href="https://github.com/${mm.repo}" target="_blank" rel="noopener">代码与账本全部公开</a>`;
}
(async () => {
  try { const [uni, bt, ledger, meta] = await Promise.all(['universe', 'backtest', 'ledger', 'meta'].map(n => J(`data/${n}.json`))); D = { uni, bt, ledger, meta }; render(); }
  catch (e) { $('#main').innerHTML = '<p class="loading">数据还没准备好，请稍后刷新。</p>'; showErr(e.message); }
})();

// 一次性研究脚本：用行业 ETF 的价格，看哪些产业“在向上”。只读行情、只打印结果，不写账本、不改网站。
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const J = async (u, h = {}) => { const r = await fetch(u, { headers: { 'User-Agent': UA, ...h }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
async function yahoo(sym) {
  const j = await J(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=6y&interval=1d`);
  const r = j.chart.result[0], q = r.indicators.quote[0], adj = r.indicators.adjclose?.[0]?.adjclose || q.close;
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: r.meta.exchangeTimezoneName, year: 'numeric', month: '2-digit', day: '2-digit' });
  const out = r.timestamp.map((t, i) => ({ d: fmt.format(t * 1000), c: adj[i] })).filter(b => Number.isFinite(b.c) && b.c > 0);
  const reg = r.meta.currentTradingPeriod?.regular, n = r.timestamp.length - 1;
  if (!Number.isFinite(adj[n]) && reg && r.timestamp[n] >= reg.start && r.meta.regularMarketTime >= reg.end - 60) out.push({ d: fmt.format(r.timestamp[n] * 1000), c: r.meta.regularMarketPrice });
  return out;
}
async function tencent(code) {
  let rows = [];
  const get = async (end = '') => { const j = await J(`https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${code},day,,${end},800,qfq`); const d = j?.data?.[code]; return d?.qfqday || d?.day || []; };
  rows = await get();
  for (let k = 0; k < 2 && rows.length && rows.length < 1500; k++) { const end = new Date(Date.parse(rows[0][0]) - 864e5).toISOString().slice(0, 10); const older = (await get(end)).filter(r => r[0] < rows[0][0]); if (!older.length) break; rows = older.concat(rows); }
  return rows.map(r => ({ d: r[0], c: +r[2] })).filter(b => b.c > 0);
}
// [代码, 产业, 基准, 来源]
const LIST = [
  ['SPY', '【基准】标普500', 'SPY', 'y'], ['QQQ', '【基准】纳指100', 'SPY', 'y'],
  ['SMH', '半导体 / AI 算力', 'SPY', 'y'], ['IGV', '软件', 'SPY', 'y'], ['CIBR', '网络安全', 'SPY', 'y'], ['XLC', '通信与互联网平台', 'SPY', 'y'],
  ['GRID', '电网与电力设备', 'SPY', 'y'], ['XLU', '公用事业（电力）', 'SPY', 'y'], ['URA', '核电 / 铀', 'SPY', 'y'],
  ['BOTZ', '机器人与自动化', 'SPY', 'y'], ['ITA', '航空航天与国防', 'SPY', 'y'], ['XLI', '工业', 'SPY', 'y'],
  ['XBI', '生物科技', 'SPY', 'y'], ['XLV', '医疗保健（含大药企）', 'SPY', 'y'], ['IHI', '医疗器械', 'SPY', 'y'],
  ['XLF', '金融', 'SPY', 'y'], ['XLE', '传统能源', 'SPY', 'y'], ['XLP', '必需消费', 'SPY', 'y'], ['XLY', '可选消费', 'SPY', 'y'],
  ['LIT', '锂电与电池', 'SPY', 'y'], ['ICLN', '清洁能源', 'SPY', 'y'], ['GDX', '金矿', 'SPY', 'y'], ['COPX', '铜矿', 'SPY', 'y'],
  ['KWEB', '中概互联网', 'SPY', 'y'], ['3033.HK', '恒生科技', '2800.HK', 'y'], ['2800.HK', '【基准】恒生指数', '2800.HK', 'y'],
  ['sh510300', '【基准】沪深300', 'sh510300', 't'], ['sh512480', 'A股 半导体', 'sh510300', 't'], ['sh588000', 'A股 科创50', 'sh510300', 't'], ['sz159992', 'A股 创新药', 'sh510300', 't'],
  ['sh515030', 'A股 新能源车', 'sh510300', 't'], ['sh512690', 'A股 白酒', 'sh510300', 't'], ['sh512660', 'A股 军工', 'sh510300', 't'], ['sh512800', 'A股 银行', 'sh510300', 't'], ['sh562500', 'A股 机器人', 'sh510300', 't'],
];
const data = {};
for (const [code, , , src] of LIST) { try { data[code] = src === 'y' ? await yahoo(code) : await tencent(code); } catch (e) { console.log('取数失败', code, e.message); } await new Promise(r => setTimeout(r, 250)); }
const ret = (b, n) => (b.length > n ? b.at(-1).c / b.at(-1 - n).c - 1 : null);
const pct = x => (x == null ? '   —  ' : ((x > 0 ? '+' : '') + (x * 100).toFixed(0) + '%').padStart(6));
console.log('代码 | 产业 | 截至 | 近6月 | 近1年 | 近3年 | 1年超额 | 3年超额 | 距52周高点 | 在200日线上方 | 3年里最大回撤');
for (const [code, name, bench] of LIST) {
  const b = data[code], m = data[bench]; if (!b) continue;
  const r1 = ret(b, 250), r3 = ret(b, 750), e1 = m && r1 != null ? r1 - ret(m, 250) : null, e3 = m && r3 != null && ret(m, 750) != null ? r3 - ret(m, 750) : null;
  const hi = Math.max(...b.slice(-250).map(x => x.c)), ma200 = b.slice(-200).reduce((s, x) => s + x.c, 0) / Math.min(200, b.length);
  let peak = 0, mdd = 0; for (const x of b.slice(-750)) { peak = Math.max(peak, x.c); mdd = Math.min(mdd, x.c / peak - 1); }
  console.log([code.padEnd(9), name, b.at(-1).d, pct(ret(b, 125)), pct(r1), pct(r3), pct(e1), pct(e3), pct(b.at(-1).c / hi - 1), b.at(-1).c > ma200 ? '是' : '否', pct(mdd)].join(' | '));
}

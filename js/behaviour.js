// FlowFin · Behaviour: where the money goes against your ranges, a collectibles cap that moves with how you behave,
// wealth by risk, the safety net and 3a. Approved 20.11.2026 (mockup "FlowFin Behaviour Tab", version 3).
// Shared settings and state (DATA, UI, _cache, CATEGORIES …) are globals from js/config.js.
import { saveSetting } from './settings.js';
import { $, addDays, chf0, ownShare as acctShare, daysBetween, esc, inPeriod, isInfra, isSalary, monthlyAverages, pd, periodAt, periodFor, periodLabel, roles, today, txs, ymd } from './core.js';
import { topbar } from './nav.js';
import { saveMany, setting, tagsOf } from './transactions.js';
import { normDesc, recurringItems } from './recurring.js';
import { accounts, acctType, isLiab, mkey, monthDate, monthSnaps, snapsByEntry, wealthOn } from './wealth.js';
import { holdingsValue } from './holdings.js';
import { limits as wiLimits, whatIfHTML } from './whatif.js';
import { burnHTML } from './burnup.js';

// ─── the rules (from the 20.11.2026 conversation) ─────────────────────────
var CAP = { start:'2026-11-10', pct:9, min:5, max:12, step:0.5, maxBuys:8 };   // % of take-home; at most 8 purchases a period
var FEE_RE = /credit|top.?up|guthaben|import|customs|zoll|shipping|versand|porto|grading|psa fee|cgc fee/i;   // costs around the cards
var WAIT_H = 48;   // want list: hours before "still want it?"
var WEALTH_CAP = 10;                 // collectibles: long-term line, % of counted wealth
var SAFETY = [3, 6];                 // months of outflows in cash
var THREEA_MAX = 7258;               // per year (2025–2027)
var RANGES = { personal:10, saved:10 };
var ETF_AIM = [20, 40];               // ETFs as a share of counted wealth, over the next years
var ETF_SPLIT = [50, 75, 90, 100];    // share of what you save that goes to ETFs (the rest stays as cash)   // personal ≤ 10% of take-home, saved ≥ 10%

// Spending labels: household, personal, spec (collectibles & other speculative), growth, stable (3a)
var FLOW = [['household', 'Household'], ['personal', 'Personal'], ['gifts', 'Gifts'], ['spec', 'Collectibles & speculative'], ['growth', 'Investing (growth)'], ['stable', '3a & stable']];
// Wealth labels: safe, stable, idle, growth, spec, out (not counted)
var RISK = [['safe', 'Safe · cash'], ['stable', 'Stable · 3a'], ['idle', 'Idle · pensions'], ['growth', 'Growth · ETFs, funds'], ['spec', 'Speculative · cards, forex'], ['out', 'Not counted']];

function overrides() { try { var v = setting('behaviour_labels', ''); return v ? JSON.parse(v) : {}; } catch (e) { return {}; } }
// A tag wins over a subcategory, a subcategory over a category, a category over the built-in default
function flowLabel(tx, ov, r) {
  ov = ov || overrides(); r = r || roles();
  var tags = tagsOf(tx);
  for (var i = 0; i < tags.length; i++) if (ov['t:' + tags[i].toLowerCase()]) return ov['t:' + tags[i].toLowerCase()];
  if (tx.subcategory && ov['s:' + tx.category + '›' + tx.subcategory]) return ov['s:' + tx.category + '›' + tx.subcategory];
  if (ov['c:' + tx.category]) return ov['c:' + tx.category];
  return defaultFlow(tx, r);
}
function defaultFlow(tx, r) {
  if (tx.category === 'Collectibles') return 'spec';
  if (YEARLY_CATS[tx.category]) return 'gifts';   // gifts have their yearly pot, not your personal limit (23.12.2026)
  if (tx.category === 'Financial Investing' && /^kids/i.test(tx.subcategory || '')) return 'household';   // money for the children: not your growth money
  if (tx.category === 'Financial Investing') return /forex|crypto|carry/i.test(tx.subcategory || '') ? 'spec' : 'growth';
  if (tx.category === 'Retirement 3a') return 'stable';
  if (isInfra(Object.assign({}, tx, { type:'expense' }), r)) return 'household';
  return 'personal';
}
function riskLabel(e, ov) {
  ov = ov || overrides();
  if (ov['a:' + e.id]) return ov['a:' + e.id];
  var t = e.account_type, kind = acctType(t)[1];
  if (/\bkids?\b|\bchild|\bjunior\b|\b(for|pentru|für|pour)\s+\p{Lu}/u.test(e.name || '')) return 'out';   // a portfolio held for a child is theirs (no names in code, 23.12.2026)
  if (kind === 'liab' || kind === 'physical') return 'out';  // home, mortgage, car: not counted
  if (kind === 'cash') return 'safe';
  if (t === 'third_pillar') return 'stable';
  if (t === 'private_pension') return 'idle';
  if (t === 'tcg_investments' || /forex|crypto|tcg|card/i.test(e.name || '')) return 'spec';
  return 'growth';
}

// ─── one period ───────────────────────────────────────────────────────────
function shop(d) { var s = String(d || ''), m = s.split(/\s+[-–]\s+/); return (m.length > 1 ? m[m.length - 1] : s.split(/\s+/)[0]).trim().slice(0, 18) || '—'; }
function flowsFor(p, cutoff, ov, r, avgIncome, avgHousehold) {
  var f = { p:p, income:0, salary:0, household:0, personal:0, gifts:0, spec:0, growth:0, stable:0, back:0, refunds:0, buys:[], byLabel:{}, expected:false };
  txs().forEach(function (tx) {
    if (!inPeriod(tx, p) || pd(tx.date) > cutoff) return;
    var a = +tx.amount || 0, lab = flowLabel(tx, ov, r);
    if (tx.type === 'income' || tx.type === 'refund') {
      if (lab === 'spec') { f.back += a; return; }               // a card sold or returned
      if (tx.type === 'income') { f.income += a; if (isSalary(tx, r)) f.salary += a; }
      else { f.refunds += a; if (f[lab] !== undefined) f[lab] -= a; }
      return;
    }
    if (f[lab] === undefined) lab = 'personal';
    f[lab] += a;
    var k = lab + '|' + tx.category + (tx.subcategory ? '›' + tx.subcategory : '');
    f.byLabel[k] = (f.byLabel[k] || 0) + a;
    if (lab === 'spec') f.buys.push(tx);
  });
  // take-home: before this period's salary arrives, use your average so the cap doesn't jump on payday
  f.takeHome = f.salary > 0 ? f.income : Math.max(f.income, avgIncome || 0);
  f.expected = !(f.salary > 0);
  // likewise the household transfer: until it goes out, count your usual one
  if (avgHousehold && f.household <= 0 && cutoff < p.end) { f.household = avgHousehold; f.householdExpected = true; }
  f.specNet = Math.max(0, f.spec - f.back);
  f.left = f.takeHome - f.household - f.personal - f.gifts - f.specNet - f.growth - f.stable;
  var days = {}; f.buys.forEach(function (tx) { days[tx.date] = (days[tx.date] || 0) + 1; });
  f.busyDays = Object.keys(days).filter(function (d) { return days[d] >= 2; }).length;
  // purchases for "fewer, better buys": everything tagged #show on one day counts once (a card show)
  var shows = {}; f.buyCount = 0;
  f.buys.forEach(function (tx) { if (tagsOf(tx).some(function (t) { return t.toLowerCase() === 'show'; })) { if (!shows[tx.date]) { shows[tx.date] = 1; f.buyCount++; } } else f.buyCount++; });
  f.fees = f.buys.filter(function (tx) { return FEE_RE.test(tx.description || ''); }).reduce(function (a, tx) { return a + (+tx.amount || 0); }, 0);
  f.feeCount = f.buys.filter(function (tx) { return FEE_RE.test(tx.description || ''); }).length;
  return f;
}

// wealth by risk on a date (from the Wealth page's month-end values)
function riskOn(date, ov) {
  var w = wealthOn(date, snapsByEntry()), r = { safe:0, stable:0, idle:0, growth:0, spec:0, out:0, total:0 };
  accounts().forEach(function (e) {
    var lab = riskLabel(e, ov), v = w.per[e.id] || 0;
    if (isLiab(e)) { r.out += -v; return; }
    r[lab] = (r[lab] || 0) + v; if (lab !== 'out') r.total += v;
  });
  r.specShare = r.total ? r.spec / r.total * 100 : 0;
  var reach = r.safe + r.growth + r.spec; r.reachShare = reach ? r.spec / reach * 100 : 0;
  return r;
}
function riskNow(ov) {
  var r = { safe:0, stable:0, idle:0, growth:0, spec:0, out:0, total:0, cost:0, list:[] };
  accounts().forEach(function (e) {
    var lab = riskLabel(e, ov), rate = ((e.currency && e.currency !== 'CHF') ? (+e.exchange_rate || 1) : 1) * acctShare(e), v = (+e.current_value || 0) * rate;
    r.list.push({ e:e, lab:lab, v:v });
    if (isLiab(e)) return;
    r[lab] = (r[lab] || 0) + v; if (lab !== 'out') r.total += v;
    if (lab === 'spec') r.cost += (+e.total_invested || 0) * rate;
  });
  // holdings recorded on the Ideas tab count as growth, unless a Wealth account already holds the broker
  var hv = 0; try { hv = holdingsValue(); } catch (e) {}
  if (hv > 0 && !accounts().some(function (e) { return /interactive|ibkr|holdings|depot|broker/i.test(e.name || ''); })) { r.growth += hv; r.total += hv; r.holdings = hv; r.list.push({ e:{ name:'Holdings (Ideas tab)' }, lab:'growth', v:hv }); }
  r.specShare = r.total ? r.spec / r.total * 100 : 0;
  var reach = r.safe + r.growth + r.spec; r.reachShare = reach ? r.spec / reach * 100 : 0;
  r.overCap = Math.max(0, r.spec - r.total * WEALTH_CAP / 100);
  return r;
}

// ─── the cap, period by period ────────────────────────────────────────────
// Each finished period is judged on six checks; each 👍 adds 0.5% to the next period's share, each 👎 takes 0.5% off.
// Cards sold add 1:1 to that period's cap; going over is borrowed from the next period.
function judge(f, cap, ov, live, r) {
  var startD = ymd(addDays(f.p.start, -1)), endD = ymd(live ? today() : f.p.end);
  var endDay = live ? today() : f.p.end, first = firstTxDay(), mp = spendByDay(ov, r, addDays(endDay, -89), endDay);
  var s30 = movingAvg(mp, 'spec', endDay, 30, first), s90 = movingAvg(mp, 'spec', endDay, 90, first), enough = daysBetween(first, endDay) >= 89;
  var a = riskOn(startD, ov), b = riskOn(endD, ov), known = b.total > 0 && a.total > 0 && (a.safe !== b.safe || a.spec !== b.spec);
  var checks = [
    { k:'cap', t:'Within the cap', s:f.specNet <= cap ? 'ok' : 'bad', d:chf0(f.specNet) + ' of ' + chf0(cap) },
    { k:'cash', t:'Safety net: cash went up', s:!known ? 'wait' : b.safe > a.safe ? 'ok' : 'bad', d:known ? sg(b.safe - a.safe) : 'needs a Wealth update' },
    { k:'few', t:'Fewer, better buys: at most ' + CAP.maxBuys + ' purchases', s:f.buyCount <= CAP.maxBuys ? 'ok' : 'bad', d:f.buyCount + (live ? ' so far' : '') },
    { k:'share', t:'Collection share didn’t grow', s:f.back >= f.spec && f.spec > 0 ? 'ok' : !known ? 'wait' : b.specShare <= a.specShare ? 'ok' : 'bad',
      d:known ? a.specShare.toFixed(1) + '% → ' + b.specShare.toFixed(1) + '%' : (f.back ? 'sold ' + chf0(f.back) : 'needs a Wealth update') },
    { k:'trend', t:'Collectibles pace: 30-day average at or below the 90-day', s:!enough ? 'wait' : s30 <= s90 + 0.05 ? 'ok' : 'bad',
      d:enough ? s30.toFixed(1) + ' vs ' + s90.toFixed(1) + ' a day' + (live ? ' so far' : '') : 'needs 90 days of history' },
    { k:'saved', t:'Saved something', s:live ? 'wait' : f.left > 0 ? 'ok' : 'bad', d:live ? 'decided on the ' + f.p.end.getDate() + 'th' : sg(f.left) }
  ];
  // while the period runs, "within the cap" and "fewer buys" can still change: show them as on track / not
  if (live && checks[0].s === 'ok') checks[0].d += ' · on track';
  var good = checks.filter(function (c) { return c.s === 'ok'; }).length, bad = checks.filter(function (c) { return c.s === 'bad'; }).length;
  return { checks:checks, good:good, bad:bad, delta:(good - bad) * CAP.step };
}
// ─── moving averages: CHF per calendar day, days without spending count as 0 ──
function firstTxDay() {
  if (_ffFirst && _ffFirst.n === txs().length) return _ffFirst.d;
  var m = ''; txs().forEach(function (tx) { var d = String(tx.date || '').slice(0, 10); if (/^\d{4}-\d\d-\d\d$/.test(d) && (!m || d < m)) m = d; });
  _ffFirst = { n:txs().length, d:m ? pd(m) : today() }; return _ffFirst.d;
}
var _ffFirst = null;
function spendByDay(ov, r, from, to) {   // { 'YYYY-MM-DD': { personal, spec } }
  var out = {}, a = ymd(from), b = ymd(to);
  txs().forEach(function (tx) {
    var k = String(tx.date).slice(0, 10); if (k < a || k > b || tx.type === 'income') return;
    var bk = dayBucket(flowLabel(tx, ov, r)); if (bk !== 'personal' && bk !== 'spec') return;
    var v = +tx.amount || 0; if (tx.type === 'refund') v = -v;
    (out[k] = out[k] || { personal:0, spec:0 })[bk] += v;
  });
  return out;
}
// average over the last n days up to `end` (fewer if your history starts later); null before the first transaction
function movingAvg(map, k, end, n, first) {
  var len = Math.min(n, daysBetween(first, end) + 1), s = 0; if (len < 1) return null;
  for (var i = 0; i < len; i++) { var x = map[ymd(addDays(end, -i))]; if (x) s += x[k]; }
  return Math.max(0, s / len);
}
function sg(v) { return (v >= 0 ? '+ ' : '− ') + chf0(Math.abs(v)); }
function clampPct(x) { return Math.max(CAP.min, Math.min(CAP.max, Math.round(x * 2) / 2)); }

function capHistory() {
  var ov = overrides(), r = roles(), av = monthlyAverages(), avg = av.avgIncome, t = today();
  var first = periodFor(pd(CAP.start)), cur = periodFor(t), out = [], pct = CAP.pct, owed = 0;
  for (var s = first.start; s <= cur.start; s = new Date(s.getFullYear(), s.getMonth() + 1, s.getDate())) {
    var p = periodFor(s), live = p.start.getTime() === cur.start.getTime();
    var f = flowsFor(p, live ? t : p.end, ov, r, avg, av.avgInfra);
    var base = f.takeHome * pct / 100, cap = Math.max(0, base + f.back - owed);
    var j = judge(f, cap, ov, live, r);
    out.push({ p:p, f:f, pct:pct, base:base, borrowed:owed, cap:cap, judge:j, live:live });
    owed = Math.max(0, f.specNet - (base - owed));   // over the cap (sales already netted in specNet)
    pct = clampPct(pct + j.delta);
  }
  return out;
}

// ─── 3a per calendar year: "Retirement 3a" transactions + what you marked as paid elsewhere ──
function threeA(year) {
  var inTx = txs().filter(function (tx) { return tx.category === 'Retirement 3a' && String(tx.date).slice(0, 4) === String(year) && tx.type !== 'refund' && tx.type !== 'income'; })
    .reduce(function (s, tx) { return s + (+tx.amount || 0); }, 0);
  var marked = parseFloat(setting('threea_paid_' + year, 0)) || 0;
  return { year:year, paid:Math.min(THREEA_MAX, inTx + marked), inTx:inTx, marked:marked, max:THREEA_MAX };
}


// ─── 4 · safety net: a real scale, what counts, how it moved ─────────────
function safetyHTML(m) {
  var out = m.outflow, safe = m.risk.safe, mo = m.months, prevEnd = periodAt(-1).end, prevSafe = null;
  try { prevSafe = riskOn(prevEnd, m.ov).safe || null; } catch (e) {}   // nothing on Wealth back then → no comparison
  var prevMo = prevSafe !== null && out > 0 ? prevSafe / out : null, d = prevMo !== null ? mo - prevMo : null;
  var top = Math.max(8, Math.ceil(mo + 0.5)), W = 640, x = function (v) { return Math.max(0, Math.min(W, v / top * W)); };
  var ticks = ''; for (var i = 0; i <= top; i++) ticks += '<line x1="' + x(i) + '" x2="' + x(i) + '" y1="48" y2="' + (i === SAFETY[0] || i === SAFETY[1] ? 58 : 54) + '"/>';
  var labels = ''; for (var j = 0; j <= top; j++) labels += '<text x="' + x(j) + '" y="68" text-anchor="' + (j === 0 ? 'start' : j === top ? 'end' : 'middle') + '"' + (j === SAFETY[0] || j === SAFETY[1] ? ' fill="var(--ink)"' : '') + '>' + j + (j === top ? ' mo' : '') + '</text>';
  var svg = '<svg class="sf-scale" viewBox="0 0 ' + W + ' 98" role="img" aria-label="' + mo.toFixed(1) + ' months of outflows in cash, on a scale of 0 to ' + top + ' months; target ' + SAFETY[0] + ' to ' + SAFETY[1] + '">' +
    '<g font-family="IBM Plex Mono,monospace" font-size="11" fill="var(--muted)">' +
    '<rect x="' + x(SAFETY[0]) + '" y="18" width="' + (x(SAFETY[1]) - x(SAFETY[0])) + '" height="30" class="sf-zone"/>' +
    '<text x="' + ((x(SAFETY[0]) + x(SAFETY[1])) / 2) + '" y="12" text-anchor="middle" class="sf-zt">target ' + SAFETY[0] + '–' + SAFETY[1] + ' months</text>' +
    '<rect x="0" y="26" width="' + x(mo) + '" height="14" fill="var(--ink)"/>' +
    '<line x1="0" x2="' + W + '" y1="48" y2="48" stroke="var(--ink)" stroke-width="1.5"/><g stroke="var(--ink)">' + ticks + '</g>' + labels +
    (out > 0 ? '<text x="' + x(SAFETY[0]) + '" y="84" text-anchor="middle">' + chf0(SAFETY[0] * out) + '</text><text x="' + x(SAFETY[1]) + '" y="84" text-anchor="middle">' + chf0(SAFETY[1] * out) + '</text>' : '') +
    (prevMo !== null && Math.abs(x(prevMo) - x(mo)) > 3 ? '<line x1="' + x(prevMo) + '" x2="' + x(prevMo) + '" y1="20" y2="46" stroke="var(--muted)" stroke-dasharray="2 2"/><text x="' + x(prevMo) + '" y="97" text-anchor="' + (x(prevMo) > W - 60 ? 'end' : x(prevMo) < 60 ? 'start' : 'middle') + '" font-size="10">last period ' + prevMo.toFixed(1) + '</text>' : '') +
    '<line x1="' + x(mo) + '" x2="' + x(mo) + '" y1="16" y2="48" stroke="var(--signal)" stroke-width="2"/><text x="' + Math.min(W - 24, x(mo) + 4) + '" y="14" fill="var(--ink)" font-weight="500">' + mo.toFixed(1) + '</text></g></svg>';
  var floor = SAFETY[0] * out, full = SAFETY[1] * out, pace = m.mean && m.mean.left > 0 ? m.mean.left : 0;
  var f1 = safe >= floor ? '<div><b class="num">' + chf0(safe - floor) + '</b><span>above the ' + SAFETY[0] + '-month floor: what you could use and still be safe</span></div>'
    : '<div><b class="num neg">' + chf0(floor - safe) + '</b><span>still to save to reach the ' + SAFETY[0] + '-month floor</span></div>';
  var f2 = safe >= full ? '<div><b class="num pos">' + chf0(safe - full) + '</b><span>above the full ' + SAFETY[1] + ' months: room for investing</span></div>'
    : '<div><b class="num">' + chf0(full - safe) + '</b><span>to the full ' + SAFETY[1] + ' months' + (pace ? ' · about ' + Math.max(1, Math.ceil((full - safe) / pace)) + ' period' + (Math.ceil((full - safe) / pace) > 1 ? 's' : '') + ' at your pace' : '') + '</span></div>';
  var f3 = prevMo !== null ? '<div><b class="num">' + prevMo.toFixed(1) + ' → ' + mo.toFixed(1) + '</b><span>since ' + periodDay(prevEnd) + ' · cash ' + (safe >= prevSafe ? '+' : '−') + chf0(Math.abs(safe - prevSafe)) + '</span></div>'
    : '<div><b class="num">–</b><span>needs a Wealth update for last period to compare</span></div>';
  var cash = m.risk.list.filter(function (x) { return x.lab === 'safe' && x.v; }).sort(function (a, b) { return b.v - a.v; });
  var rows = cash.map(function (x) {
    var sh = x.e.id ? acctShare(x.e) : 1;
    return '<tr><td>' + esc(x.e.name || '') + (sh < 1 ? '<small>your ' + +(sh * 100).toFixed(2) + '% of ' + chf0((+x.e.current_value || 0) * ((x.e.currency && x.e.currency !== 'CHF') ? (+x.e.exchange_rate || 1) : 1)) + '</small>' : '') + '</td><td>' + esc(acctTypeLabel(x.e)) + '</td><td class="r num">' + chf0(x.v) + '</td></tr>';
  }).join('');
  return '<section class="card bh-card sf-card"><h3>Emergency cash<span class="r">months you could cover</span></h3>' +
    '<div class="sf-hero"><div class="sf-big num">' + mo.toFixed(1) + '<small>months</small></div><div class="sf-side"><b class="num">' + chf0(safe) + '</b> in cash ÷ <b class="num">' + chf0(out) + '</b> a month' +
      (d !== null && Math.abs(d) >= 0.05 ? '<br><span class="' + (d > 0 ? 'pos' : 'neg') + '">' + (d > 0 ? '▲ ' : '▼ ') + Math.abs(d).toFixed(1) + '</span> since the last period' : '') +
      ' · target ' + SAFETY[0] + '–' + SAFETY[1] + (mo >= SAFETY[0] ? ' ✓' : '') + '</div></div>' + svg +
    '<div class="sf-facts">' + f1 + f2 + f3 + '</div>' +
    '<details class="sf-what" data-act="sfwhat"' + (UI.sfOpen ? ' open' : '') + '><summary>What counts</summary>' + (cash.length ?
      '<div class="tblwrap"><table class="tbl"><thead><tr><th>Account</th><th>Kind</th><th class="r">Counts</th></tr></thead><tbody>' + rows +
      '<tr class="sub"><td>Cash you can reach in days</td><td></td><td class="r num">' + chf0(safe) + '</td></tr></tbody></table></div>' : '<p class="soon">No cash accounts on Wealth yet.</p>') +
    '<p class="soon">Not counted: 3a, pensions, investments, collectibles (they take time to sell or can lose value in a hurry). Outflows: your monthly average, household and your own spending, refunds netted; investing and 3a payments left out.</p></details></section>';
}
function acctTypeLabel(e) { var t = acctType(e.account_type); return (t && t[0]) || 'Cash'; }
function periodDay(d) { return d.getDate() + '.' + (d.getMonth() + 1) + '.'; }

// ─── 4b · 3a as a year: payments on a timeline, next year as twelve months ─
function threeAPays(year) {
  return txs().filter(function (tx) { return tx.category === 'Retirement 3a' && String(tx.date).slice(0, 4) === String(year) && tx.type !== 'refund' && tx.type !== 'income'; })
    .map(function (tx) { return { d:pd(tx.date), a:+tx.amount || 0 }; }).sort(function (a, b) { return a.d - b.d; });
}
function lastSafeDay(year) {   // about five working days before 31 December, skipping weekends and Christmas
  var d = new Date(year, 11, 31), n = 0;
  while (n < 5) { d = addDays(d, -1); var w = d.getDay(), hol = d.getMonth() === 11 && (d.getDate() === 25 || d.getDate() === 26); if (w !== 0 && w !== 6 && !hol) n++; }
  return d;
}
function threeAHTML(m) {
  var t = today(), ta = m.threeA, full = ta.paid >= ta.max, pays = threeAPays(ta.year), W = 640, monthly = ta.max / 12;
  var X = function (d) { return (d.getMonth() + (d.getDate() - 1) / 31) / 12 * W; }, Y = function (v) { return 52 - Math.min(1, v / ta.max) * 44; };
  var cum = 0, path = 'M0 52', dots = '', lbl = '';
  pays.forEach(function (p, i) {
    var x = X(p.d); path += ' L' + x.toFixed(1) + ' ' + Y(cum).toFixed(1); cum += p.a; path += ' L' + x.toFixed(1) + ' ' + Y(cum).toFixed(1);
    dots += '<circle cx="' + x.toFixed(1) + '" cy="' + Y(cum).toFixed(1) + '" r="3.5" fill="var(--ink)"/>';
    lbl += '<text x="' + x.toFixed(1) + '" y="' + (Y(cum) - 6).toFixed(1) + '" text-anchor="' + (x > W - 50 ? 'end' : 'middle') + '">' + chf0(p.a) + '</text>';
  });
  var endX = ta.year === t.getFullYear() ? X(t) : W; path += ' L' + endX.toFixed(1) + ' ' + Y(cum).toFixed(1);
  if (ta.marked) { cum += ta.marked; path += ' L' + endX.toFixed(1) + ' ' + Y(cum).toFixed(1); }
  var mon = 'JFMAMJJASOND'.split(''), ml = mon.map(function (c, i) { return '<text x="' + (i / 12 * W) + '" y="68">' + c + '</text>'; }).join('');
  var svg = '<svg class="sf-scale" viewBox="0 0 ' + W + ' 74" role="img" aria-label="3a payments in ' + ta.year + ': ' + chf0(ta.paid) + ' of ' + chf0(ta.max) + '"><g font-family="IBM Plex Mono,monospace" font-size="10.5" fill="var(--muted)">' +
    '<line x1="0" x2="' + W + '" y1="52" y2="52" stroke="var(--ink)" stroke-width="1.5"/><line x1="0" x2="' + W + '" y1="8" y2="8" class="sf-max"/><text x="' + W + '" y="6" text-anchor="end" class="sf-zt">max ' + chf0(ta.max) + '</text>' +
    '<path d="' + path + '" fill="none" stroke="var(--ink)" stroke-width="2"/>' + dots + lbl + ml + '</g></svg>';
  // the year to plan: this one until it's maxed, then the next
  var py = full ? ta.year + 1 : ta.year, P = full ? threeA(py) : ta, cells = '';
  for (var i = 0; i < 12; i++) {
    var need = (i + 1) * monthly, isNow = py === t.getFullYear() && i === t.getMonth(), past = py < t.getFullYear() || (py === t.getFullYear() && i < t.getMonth());
    var cls = P.paid >= need - 0.5 ? 'paid' : past ? 'late' : isNow ? 'now' : '';
    cells += '<div><i class="' + cls + '"></i>' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][i] + '</div>';
  }
  var expect = py === t.getFullYear() ? (t.getMonth() + 1) * monthly : 0, behind = Math.max(0, expect - P.paid);
  var lsd = lastSafeDay(py), rate = parseFloat(setting('marginal_tax', '')) || 0;
  var f1 = '<div><b class="num' + (P.paid >= P.max ? ' pos' : '') + '">' + chf0(P.paid) + ' / ' + chf0(P.max) + '</b><span>paid for ' + py + (P.paid >= P.max ? ' · maxed ✓' : behind > 1 ? ' · ' + chf0(behind) + ' behind a monthly pace' : py > t.getFullYear() ? ' · on track from 1 January' : ' · on track') + '</span></div>';
  var f2 = '<div><b class="num">' + ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][lsd.getDay()] + ' ' + lsd.getDate() + ' Dec</b><span>last safe day for a ' + py + ' payment to land by 31 December (banks need a few working days)</span></div>';
  var f3 = rate > 0 ? '<div><b class="num">≈ ' + chf0(P.max * rate / 100) + '</b><span>less tax for a full year, at the ' + +rate.toFixed(1) + '% marginal rate you set (estimate) · <button type="button" class="linkbtn" data-act="taxrate">change</button></span></div>'
    : '<div><b class="num">–</b><span>tax saving: <button type="button" class="linkbtn" data-act="taxrate">set your marginal rate</button> (about 25–30% for a family income in Zürich; your tax assessment shows it)</span></div>';
  return '<section class="card bh-card sf-card"><h3>Pillar 3a<span class="r">' + chf0(P.max) + ' a year · ' + chf0(monthly) + ' a month</span></h3>' +
    '<div class="sf-hero"><div class="sf-big num">' + chf0(ta.paid) + '<small>/ ' + chf0(ta.max) + '</small></div><div class="sf-side"><b>' + ta.year + (full ? ' maxed ✓' : '') + '</b> · ' + pays.length + ' payment' + (pays.length === 1 ? '' : 's') + (ta.marked ? ' + ' + chf0(ta.marked) + ' paid outside FlowFin' : '') +
      '<br>' + (full ? 'deductible on your ' + ta.year + ' tax return' : chf0(ta.max - ta.paid) + ' still fits in ' + ta.year) + '</div></div>' + svg +
    '<div class="sf-plan"><span class="lbl">' + py + ' · ' + chf0(monthly) + ' a month gets you to the maximum</span><div class="sf-months" role="img" aria-label="' + py + ': ' + chf0(P.paid) + ' paid of ' + chf0(P.max) + '">' + cells + '</div>' +
      '<p class="soon">Each month fills green as payments to 3a land in your transactions (category Retirement 3a); a month that’s behind shows hatched red. Paying it all in one go fills them all. A lump sum in January is invested for the whole year; the tax saving is the same either way.</p></div>' +
    '<div class="sf-facts">' + f1 + f2 + f3 + '</div>' +
    (UI.taxEdit ? '<div class="bh-3a"><label for="taxIn">Your marginal tax rate (%)</label><div class="bh-btns"><input id="taxIn" inputmode="decimal" value="' + (rate || '') + '" placeholder="e.g. 27"><button class="btn primary" data-act="taxsave">Save</button><button class="btn" data-act="taxrate">Cancel</button></div></div>' : '') +
    '<p class="soon">' + (UI.bh3aEdit ? '' : '<button type="button" class="linkbtn" data-act="bh3a">' + (ta.marked ? 'Change what was paid outside FlowFin in ' + ta.year : 'Paid into 3a outside FlowFin?') + '</button>') + '</p>' +
    (UI.bh3aEdit ? '<div class="bh-3a"><label for="bh3aIn">Paid into 3a outside FlowFin in ' + ta.year + '</label><div class="bh-btns"><input id="bh3aIn" inputmode="decimal" value="' + (ta.marked || '') + '" placeholder="' + ta.max + '">' +
      '<button class="btn primary" data-act="bh3asave" data-y="' + ta.year + '">Save</button><button class="btn" data-act="bh3afull" data-y="' + ta.year + '">Maxed</button><button class="btn" data-act="bh3a">Cancel</button></div></div>' : '') + '</section>';
}

// ─── whole page model ─────────────────────────────────────────────────────
function behaviourModel() {
  var ov = overrides(), r = roles(), avg = monthlyAverages(), hist = capHistory(), now = hist[hist.length - 1];
  var past = [];
  for (var i = 1; i <= HIST_MONTHS; i++) { var p = periodAt(-i); past.push(flowsFor(p, p.end, ov, r, avg.avgIncome)); }
  var withIncome = past.filter(function (f) { return f.salary > 0; });
  var n = withIncome.length || 1;
  var mean = {}; ['takeHome', 'household', 'personal', 'gifts', 'specNet', 'growth', 'stable', 'left', 'spec', 'back'].forEach(function (k) {
    mean[k] = withIncome.reduce(function (s, f) { return s + f[k]; }, 0) / n;
  });
  var risk = riskNow(ov);
  var outflow = mean.household + mean.personal;
  var months = outflow > 0 ? risk.safe / outflow : 0;
  var year = today().getFullYear();
  var nextPct = clampPct(now.pct + now.judge.delta);
  var usual = past.slice(0, 6).reduce(function (s, f) { return s + f.specNet; }, 0) / Math.max(1, Math.min(6, past.length));
  var ta = threeA(year);
  var redirectTo = ta.paid < ta.max ? '3a' : months < SAFETY[0] ? 'safety' : 'growth';   // 3a first, then the safety net, then ETFs
  var sold = { n:0, sum:0 }, yr = String(today().getFullYear());
  txs().forEach(function (tx) { if ((tx.type === 'refund' || tx.type === 'income') && flowLabel(tx, ov, r) === 'spec' && String(tx.date).slice(0, 4) === yr) { sold.n++; sold.sum += +tx.amount || 0; } });
  var room = Math.max(0, (mean.takeHome - mean.household) / 30);
  var pot = potModel(now, room, past, ov, r);
  // what each period made available to invest and what went in, for the Ideas page (16.12.2026): saved = take-home − household
  // − personal − collectibles; available = saved × your investing share; carried = available not invested yet, added up
  // the last 12 finished periods: a rolling year. Going further back (old statements reach Dec 2024) would count
  // 2025 savings as still waiting to be invested, which they aren't (checked 16.12.2026)
  var ah = [], fst = firstTxDay();
  for (var j = 12; j >= 1; j--) {
    var pj = periodAt(-j); if (pj.end < fst) continue;
    var fj = j <= past.length ? past[j - 1] : flowsFor(pj, pj.end, ov, r, avg.avgIncome);
    var sv = fj.takeHome - fj.household - fj.personal - (fj.gifts || 0) - fj.specNet;   // gifts are spending too (25.12.2026)
    ah.push({ p:pj, saved:sv, share:pot.share, avail:Math.max(0, sv) * pot.share / 100, back:Math.max(0, -sv) * pot.share / 100, inv:fj.growth || 0 });
  }
  ah.push({ p:now.p, saved:pot.pot, share:pot.share, avail:pot.avail, back:Math.max(0, -pot.pot) * pot.share / 100, inv:pot.etfPeriod || 0, now:true });
  // a period in the red takes your share of the shortfall back out, and Carried can go below 0: that is how far behind you
  // are, and later savings fill that gap before anything is free for ideas (25.12.2026, your reality check)
  var carry = 0; ah.forEach(function (x) { x.before = carry; carry = carry + x.avail - x.back - x.inv; x.carried = carry; });
  return { availHist:ah, pot:pot, daily:dailyModel(ov, r, room, UI.bhRange || 30), sold:sold, pattern:patternModel(ov, r), want:wantList(), money:moneyModel(ov, r, risk), lastUpdate:lastUpdateDays(),
    ov:ov, hist:hist, now:now, past:past, mean:mean, n:withIncome.length, risk:risk, outflow:outflow, months:months,
    threeA:ta, threeANext:threeA(year + 1), nextPct:nextPct, usual:usual, redirect:Math.max(0, Math.round(usual - now.cap)), redirectTo:redirectTo };
}

// ─── page ─────────────────────────────────────────────────────────────────
function pct0(x) { return Math.round(x) + '%'; }
function bar(parts) { var tot = parts.reduce(function (s, x) { return s + Math.max(0, x[1]); }, 0) || 1;
  return parts.filter(function (x) { return x[1] > 0; }).map(function (x) { return '<i class="' + x[0] + '" style="flex:' + (x[1] / tot * 1000).toFixed(0) + '"></i>'; }).join(''); }

function behaviourHTML() {
  var m = behaviourModel(), now = m.now, f = now.f, avgView = UI.bhView === 'avg', src = avgView ? m.mean : f;
  var take = src.takeHome || 0, cap = now.cap;
  var h = topbar('Behaviour', false);
  h += '<p class="soon" style="margin:-4px 0 18px">' + esc(periodLabel(now.p)) + ' · day ' + (daysBetween(now.p.start, today()) + 1) + ' of ' + (daysBetween(now.p.start, now.p.end) + 1) + '</p>';
  h += '<div class="bh">';

  // 1 · where it went
  var rows = [
    ['household', 'Household', src.household, 'fixed', ''],
    ['personal', 'Personal', src.personal, '≤ ' + RANGES.personal + '%', take && src.personal / take * 100 > RANGES.personal ? 'neg' : ''],
    ['gifts', 'Gifts', src.gifts || 0, 'yearly pot', ''],
    ['spec', 'Collectibles & speculative', avgView ? src.specNet : f.specNet, avgView ? '≤ ' + now.pct + '%' : '≤ ' + chf0(cap), (avgView ? src.specNet > take * now.pct / 100 : f.specNet > cap) ? 'neg' : ''],
    ['invest', 'Invested · 3a', (src.growth || 0) + (src.stable || 0), '', ''],
    ['saved', avgView ? 'Left over' : 'Not spent yet', src.left, '≥ ' + RANGES.saved + '%', avgView && take && src.left / take * 100 < RANGES.saved ? 'neg' : avgView ? 'pos' : '']
  ];
  var mixView = UI.bhChart === 'mix';
  // answer first, one burn-up chart per category (bookmarked 16.12., built 17.12.2026); the detailed chart folds under it
  var nowDay = Math.min(daysBetween(now.p.start, today()) + 1, daysBetween(now.p.start, now.p.end) + 1);
  h += '<section class="card bh-card"><h3>Where it went <span class="r">this period · ' + periodDay(now.p.start) + '–' + periodDay(now.p.end) + ' · day ' + nowDay + ' of ' + (daysBetween(now.p.start, now.p.end) + 1) + '</span></h3>' +
    '<div class="bu-more bu-days"><h4 class="bu-dh">Day by day: every purchase, the 30/90-day averages and the totals</h4>' +   // always open, first (23.12.2026)
    '<div class="bu-moreh"><span class="seg2" role="radiogroup" aria-label="Chart"><button role="radio" aria-checked="' + !mixView + '" class="' + (mixView ? '' : 'on') + '" data-act="bhchart" data-v="days">Day by day</button>' +
    '<button role="radio" aria-checked="' + mixView + '" class="' + (mixView ? 'on' : '') + '" data-act="bhchart" data-v="mix">Mix by week</button></span></div>' +
    (mixView ? mixHTML(m.daily) : daysHTML(m.daily, m)) +
    '<div class="bh-sub2"><span class="lbl">' + (avgView ? 'Average period' : 'This period so far') + '</span>' +
    '<span class="seg2" role="radiogroup" aria-label="Totals"><button role="radio" aria-checked="' + !avgView + '" class="' + (avgView ? '' : 'on') + '" data-act="bhview" data-v="now">This period</button>' +
    '<button role="radio" aria-checked="' + avgView + '" class="' + (avgView ? 'on' : '') + '" data-act="bhview" data-v="avg">6-month average</button></span></div>' +
    '<div class="bh-legend">' + rows.map(function (x) {
      var detail = avgView || x[0] === 'saved' ? '' : flowDetail(f, x[0]);
      var line = '<span class="sw ' + x[0] + '"></span><span>' + x[1] + '</span><span class="rng">' + x[3] + '</span><span class="v num ' + x[4] + '">' + (x[2] < 0 ? '−' : '') + chf0(Math.abs(x[2])) + '</span>';
      return detail ? '<details class="bh-row"><summary>' + line + '</summary>' + detail + '</details>' : '<div class="bh-row"><div class="bh-line">' + line + '</div></div>';
    }).join('') + '</div>' +
    '<p class="soon">Take-home ' + chf0(take) + (f.expected && !avgView ? ' (your average until this period’s salary arrives)' : '') + (f.householdExpected && !avgView ? '; household is your usual transfer until it goes out' : '') + '. After the household, ' + chf0(take - src.household) + ' is yours to steer' +
    (take - src.household > 0 ? '; collectibles take ' + pct0((avgView ? src.specNet : f.specNet) / (take - src.household) * 100) + ' of it.' : '.') +
    (avgView ? ' Average of the last ' + m.n + ' periods with a salary.' : '') + '</p></div>' +
    burnHTML(m, wiLimits(m), { spendByDay:spendByDay, movingAvg:movingAvg, flowLabel:flowLabel, first:firstTxDay(), ov:m.ov, r:roles() }) + '</section>';

  h += whatIfHTML(m, { spendByDay:spendByDay, movingAvg:movingAvg, first:firstTxDay(), ov:m.ov, r:roles() });   // what if I buy… (16.12.2026)
  // 2 · collectibles cap
  var used = f.specNet, dayN = daysBetween(now.p.start, today()) + 1, len = daysBetween(now.p.start, now.p.end) + 1, pace = cap * dayN / len;
  var shops = {}, tags = {}; f.buys.forEach(function (tx) { var s = shop(tx.description); shops[s] = (shops[s] || 0) + 1; tagsOf(tx).forEach(function (t) { tags[t] = (tags[t] || 0) + 1; }); });
  var allBuys = txs().filter(function (tx) { return flowLabel(tx, m.ov) === 'spec' && tx.type !== 'income' && tx.type !== 'refund' && pd(tx.date) <= today(); }).map(function (tx) { return tx.date; }).sort();
  var last = allBuys.length ? daysBetween(pd(allBuys[allBuys.length - 1]), today()) : null, gap = 0, yr = String(today().getFullYear());
  allBuys.filter(function (d) { return d.slice(0, 4) === yr; }).forEach(function (d, i, a) { if (i) gap = Math.max(gap, daysBetween(pd(a[i - 1]), pd(d)) - 1); });
  var trend = m.past.slice(0, 6).reverse(), tmax = Math.max.apply(null, trend.map(function (x) { return x.specNet; }).concat([cap, 1]));
  h += '<section class="card bh-card"><h3>Collectibles this period <span class="r">cap ' + now.pct + '% · ' + chf0(cap) + '</span></h3>' +
    '<div class="bh-big"><b class="num' + (used > cap ? ' neg' : '') + '">' + chf0(used) + '</b><span>of ' + chf0(cap) + ' · by day ' + dayN + ' the pace line is at ' + chf0(pace) + '</span></div>' +
    '<div class="bh-meter" role="img" aria-label="' + chf0(used) + ' of ' + chf0(cap) + ' used"><span class="fill' + (used > cap ? ' over' : '') + '" style="width:' + Math.min(100, cap ? used / cap * 100 : 0).toFixed(1) + '%"></span><span class="pace" style="left:' + Math.min(100, dayN / len * 100).toFixed(1) + '%"></span></div>' +
    '<div class="bh-scale"><span>0</span><span>pace</span><span>' + chf0(cap) + '</span></div>' +
    '<div class="bh-stats"><div><b class="num">' + f.buys.length + '</b><span>purchases</span></div><div><b class="num">' + (f.buys.length ? chf0(f.spec / f.buys.length) : '—') + '</b><span>average buy</span></div>' +
    '<div><b class="num' + (f.buyCount > CAP.maxBuys ? ' neg' : '') + '">' + f.buyCount + '</b><span>of ' + CAP.maxBuys + ' buys (#show = 1)</span></div></div>' +
    '<div class="bh-stats"><div><b class="num">' + m.sold.n + '</b><span>sold in ' + today().getFullYear() + (m.sold.sum ? ' · ' + chf0(m.sold.sum) : '') + '</span></div>' +
    '<div><b class="num' + (f.feeCount ? ' neg' : '') + '">' + f.feeCount + '</b><span>top-ups / fees' + (f.fees ? ' · ' + chf0(f.fees) : '') + '</span></div>' +
    '<div><b class="num">' + f.busyDays + '</b><span>days with 2+ buys</span></div></div>' +
    '<div class="bh-btns"><button class="btn primary" data-act="bhsale">+ Log a sale</button><button class="btn" data-act="bhwant">+ Want list</button></div>' +
    (UI.bhForm === 'sale' ? formHTML('sale') : UI.bhForm === 'want' ? formHTML('want') : '') +
    (Object.keys(shops).length || Object.keys(tags).length ? '<div class="bh-chips">' + Object.keys(shops).sort(function (a, b) { return shops[b] - shops[a]; }).slice(0, 5).map(function (s) { return '<span class="chip">' + esc(s) + ' ' + shops[s] + '</span>'; }).join('') +
      Object.keys(tags).sort(function (a, b) { return tags[b] - tags[a]; }).slice(0, 4).map(function (t) { return '<span class="chip">#' + esc(t) + ' ' + tags[t] + '</span>'; }).join('') + '</div>' : '') +
    '<div class="lbl">Last 6 periods</div><div class="bh-trend" role="img" aria-label="Collectibles per period">' +
      trend.map(function (x) { return '<div><i class="' + (x.specNet > x.takeHome * now.pct / 100 ? 'hot' : '') + '" style="height:' + Math.round(70 * x.specNet / tmax) + 'px" title="' + chf0(x.specNet) + '"></i><span>' + x.p.start.toLocaleDateString('en-GB', { month:'short' }) + '</span></div>'; }).join('') +
      '<span class="capline" style="bottom:' + (19 + Math.round(70 * cap / tmax)) + 'px"><span>cap ' + chf0(cap) + '</span></span></div>' +
    '<p class="soon">' + (last === null ? 'No purchases yet.' : 'Last buy: ' + (last === 0 ? 'today' : last === 1 ? 'yesterday' : last + ' days ago') + '. Longest gap without a buy this year: ' + gap + ' days.') + '</p>' +
    patternHTML(m.pattern) +
    '<details class="bh-how"' + (UI.bhHow ? ' open' : '') + ' data-act="bhhow"><summary>How this cap was set</summary>' +
      '<dl class="bh-calc"><dt>Your share</dt><dd>' + now.pct + '% of take-home ' + chf0(f.takeHome) + '</dd><dd class="num">' + chf0(now.base) + '</dd>' +
      '<dt>Cards sold</dt><dd>adds 1:1</dd><dd class="num">+ ' + chf0(f.back) + '</dd>' +
      '<dt>Over last time</dt><dd>borrowed back</dd><dd class="num">− ' + chf0(now.borrowed) + '</dd>' +
      '<dt>This period</dt><dd><b>cap</b></dd><dd class="num"><b>' + chf0(cap) + '</b></dd></dl>' +
      '<div class="lbl">Next period’s share · ' + CAP.min + '–' + CAP.max + '%</div><ul class="bh-checks">' +
      now.judge.checks.map(function (c) { return '<li class="' + c.s + '">' + esc(c.t) + ' <span>' + esc(c.d) + '</span></li>'; }).join('') + '</ul>' +
      '<p class="soon">Each + adds ' + CAP.step + '%, each − takes ' + CAP.step + '% off. Right now: <b>' + now.pct + '% → ' + m.nextPct + '%</b> next period (≈ ' + chf0(f.takeHome * m.nextPct / 100) + ').</p>' +
      (m.hist.length > 1 ? '<div class="lbl">Earlier periods</div><ul class="bh-hist">' + m.hist.slice(0, -1).reverse().map(function (x) { return '<li><span>' + esc(periodLabel(x.p)) + '</span><span class="num">' + x.pct + '% · ' + chf0(x.f.specNet) + ' of ' + chf0(x.cap) + '</span><span class="num">' + (x.judge.delta >= 0 ? '+' : '') + x.judge.delta + '%</span></li>'; }).join('') + '</ul>' : '') +
    '</details></section>';

  // 3 · wealth by risk
  var rk = m.risk, cnt = RISK.filter(function (x) { return x[0] !== 'out'; });
  h += '<section class="card bh-card"><h3>Your wealth by risk <span class="r">home not counted</span></h3>' +
    (rk.total ? '<div class="bh-ladder" role="img" aria-label="Wealth by risk">' + bar(cnt.map(function (x) { return ['r-' + x[0], rk[x[0]]]; })) +
      '<span class="cap" style="left:' + (100 - WEALTH_CAP) + '%"><span>' + WEALTH_CAP + '% line</span></span></div>' +
    '<div class="bh-legend">' + cnt.map(function (x) { return '<div class="bh-row"><div class="bh-line"><span class="sw r-' + x[0] + '"></span><span>' + x[1] + '</span><span class="rng' + (x[0] === 'spec' && rk.specShare > WEALTH_CAP ? ' neg' : '') + '">' + pct0(rk[x[0]] / rk.total * 100) + '</span><span class="v num">' + chf0(rk[x[0]]) + '</span></div></div>'; }).join('') + '</div>' +
    '<div class="bh-two"><div class="bh-kpi"><span>Invested (growth), of all wealth' + (rk.holdings ? ' · incl. holdings ' + chf0(rk.holdings) : '') + '</span><b class="num">' + pct0(rk.total ? rk.growth / rk.total * 100 : 0) + '</b><span>aim ' + ETF_AIM[0] + '–' + ETF_AIM[1] + '% over the next years</span></div>' +
    '<div class="bh-kpi"><span>Collectibles, of all wealth</span><b class="num' + (rk.specShare > WEALTH_CAP ? ' neg' : ' pos') + '">' + pct0(rk.specShare) + '</b><span>line ' + WEALTH_CAP + '%' + (rk.overCap ? ' · ≈ ' + chf0(rk.overCap) + ' over' : ' · within') + '</span></div>' +
      '<div class="bh-kpi"><span>Of what you can reach now</span><b class="num' + (rk.reachShare > 50 ? ' neg' : '') + '">' + pct0(rk.reachShare) + '</b><span>cash, investments, cards; pensions idle</span></div></div>' +
    (rk.cost ? '<p class="soon">Card values are your latest Wealth figures (cost ' + chf0(rk.cost) + '), not sale prices.</p>' : '')
    : '<p class="soon">Add your accounts on Wealth & Assets to see this.</p>') + '</section>';

  h += wantHTML(m.want);
  h += moneyHTML(m);
  h += quickHTML(m);

  // 4 · safety net and 3a (precise version approved 2.12.2026, mockup "FlowFin Safety Net")
  h += safetyHTML(m) + threeAHTML(m);

  // 5 · investing: the pot fills with every day under your room, and is split between ETFs and cash
  h += investHTML(m);

  // labels
  h += '</div>';
  return h;
}

function flowDetail(f, lab) {
  var rows = Object.keys(f.byLabel).filter(function (k) { return k.split('|')[0] === (lab === 'invest' ? 'growth' : lab) || (lab === 'invest' && k.split('|')[0] === 'stable'); })
    .map(function (k) { return [k.split('|')[1], f.byLabel[k]]; }).sort(function (a, b) { return b[1] - a[1]; });
  if (!rows.length) return '';
  var tags = {}; txs().forEach(function (tx) { if (!inPeriod(tx, f.p) || tx.type === 'income' || tx.type === 'refund' || pd(tx.date) > today()) return; var l = flowLabel(tx); if (l === lab || (lab === 'invest' && (l === 'growth' || l === 'stable'))) tagsOf(tx).forEach(function (t) { tags[t] = (tags[t] || 0) + (+tx.amount || 0); }); });
  var tk = Object.keys(tags).sort(function (a, b) { return tags[b] - tags[a]; }).slice(0, 6);
  return '<ul class="bh-sub">' + rows.slice(0, 8).map(function (r) { return '<li><span>' + esc(r[0].replace('›', ' › ')) + '</span><span class="num">' + chf0(r[1]) + '</span></li>'; }).join('') + '</ul>' +
    (tk.length ? '<div class="bh-chips">' + tk.map(function (t) { return '<span class="chip">#' + esc(t) + ' ' + chf0(tags[t]) + '</span>'; }).join('') + '</div>' : '');
}

// ─── investing: no fixed target — what goes to ETFs follows what you actually saved ───
// Each day of the period: your room (take-home minus household, per day) minus what you spent yourself (personal and
// collectibles). The sum so far is the pot; the pace of the days so far projects it to the end of the period.
// The pot is split: your ETF share (50/75/90/100%) to ETFs, the rest stays as cash. ETF buys don't count as spending.
function etfShare() { var v = parseFloat(setting('etf_share', '')); return ETF_SPLIT.indexOf(v) > -1 ? v : 75; }   // your usual share (the advice starts here)
function ownShare(p) { var v = parseFloat(setting('invest_share_' + ymd(p.start), '')); return v >= 50 && v <= 100 ? v : 0; }        // a share you picked for this period, overriding the advice (next period starts from the advice again)
// The advised share of what you save that goes to investing, with its reasons. Approved 25.11.2026 (mockup "FlowFin Available to Invest").
function adviseShare(P, ov, r) {
  var base = etfShare(), why = [{ t:'Starting point', s:'your usual share', v:base, base:true }], adj = 0, t = today();
  // 1 · this period's pace against the last 6 periods
  var lefts = P.hist.map(function (x) { return x.left; }), avgL = lefts.length ? lefts.reduce(function (a, b) { return a + b; }, 0) / lefts.length : 0;
  if (lefts.length >= 2 && avgL > 0 && P.el >= 5) {
    var ratio = P.projected / avgL;
    if (ratio >= 1.15) { adj += 10; why.push({ t:'You’re saving faster than usual', s:'this period’s pace is ' + Math.round((ratio - 1) * 100) + '% above your ' + lefts.length + '-period average', v:10 }); }
    else if (ratio <= 0.85) { adj -= 10; why.push({ t:'You’re saving slower than usual', s:'this period’s pace is ' + Math.round((1 - ratio) * 100) + '% below your ' + lefts.length + '-period average', v:-10 }); }
  }
  // 2 · a large payment due in the next 30 days (scheduled entries and expected recurring ones; household doesn't count, it's already in your room)
  var end = addDays(t, 30), big = [];
  txs().forEach(function (tx) { var d = pd(tx.date); if (d > t && d <= end && tx.type !== 'income' && tx.type !== 'refund' && +tx.amount >= 500 && flowLabel(tx, ov, r) !== 'household') big.push({ n:tx.description || tx.category, a:+tx.amount, d:d }); });
  try { recurringItems().forEach(function (it) {
    if ((it.status && it.status !== 'active') || it.refunded || it.type === 'income' || it.type === 'refund' || !it.next || it.next <= t || it.next > end || +it.amount < 500) return;
    if (flowLabel({ category:it.category, subcategory:it.subcategory, tags:'' }, ov, r) === 'household') return;
    if (big.some(function (b) { return normDesc(b.n) === normDesc(it.name); })) return;
    big.push({ n:it.name, a:+it.amount, d:it.next });
  }); } catch (e) {}
  if (big.length) {
    var sum = big.reduce(function (a, b) { return a + b.a; }, 0), hard = sum >= Math.max(1, P.projected) * 0.5, b0 = big.sort(function (x, y) { return y.a - x.a; })[0];
    adj += hard ? -20 : -10;
    why.push({ t:big.length > 1 ? big.length + ' big payments are coming' : 'A big payment is coming', s:esc(b0.n) + ', ' + chf0(b0.a) + ' on ' + b0.d.getDate() + '.' + (b0.d.getMonth() + 1) + '.' + (big.length > 1 ? ' · ' + chf0(sum) + ' in all' : ''), v:hard ? -20 : -10 });
  }
  // 3 · personal spending against your room so far
  if (P.el >= 5 && P.perDay > 0) {
    var pace = P.el ? (P.el * P.perDay - P.pot) / P.el : 0;
    if (pace <= P.perDay) { adj += 5; why.push({ t:'Personal spending within your room', s:'about ' + chf0(pace) + ' a day against ' + chf0(P.perDay), v:5 }); }
    else if (pace > P.perDay * 1.1) { adj -= 10; why.push({ t:'Personal spending over your room', s:'about ' + chf0(pace) + ' a day against ' + chf0(P.perDay), v:-10 }); }
  }
  var adv = Math.max(50, Math.min(100, Math.round((base + adj) / 5) * 5));
  return { adv:adv, why:why, base:base };
}

function potModel(now, room, past, ov, r) {
  var p = now.p, t = today(), len = daysBetween(p.start, p.end) + 1, el = Math.min(len, daysBetween(p.start, t) + 1);
  var perDay = room * 30 / len, spent = 0, days = [];
  for (var i = 0; i < len; i++) days.push({ d:addDays(p.start, i), spent:0, future:i >= el });
  txs().forEach(function (tx) {
    if (!inPeriod(tx, p) || tx.type === 'income' || pd(tx.date) > t) return;
    var lab = flowLabel(tx, ov, r); if (lab !== 'personal' && lab !== 'spec') return;
    var a = (+tx.amount || 0) * (tx.type === 'refund' ? -1 : 1), i = daysBetween(p.start, pd(tx.date));
    if (days[i]) { days[i].spent += a; spent += a; }
  });
  days.forEach(function (x) { x.net = x.future ? 0 : perDay - x.spent; });
  var pot = el * perDay - spent, pace = el ? spent / el : 0, projected = pot + (len - el) * (perDay - pace);
  var P0 = { el:el, perDay:perDay, pot:pot, projected:projected, hist:past.slice(0, 6).map(function (f) { return { left:f.left }; }) }, A = adviseShare(P0, ov, r);
  var share = ownShare(p) || A.adv, base = Math.max(0, projected);
  // ETFs logged (Financial Investing › ETF…) this period and this year
  var etfIn = function (from, to) { return txs().filter(function (tx) { var d = pd(tx.date); return d >= from && d <= to && d <= t && flowLabel(tx, ov, r) === 'growth' && tx.type !== 'income' && tx.type !== 'refund'; }).reduce(function (a, tx) { return a + (+tx.amount || 0); }, 0); };
  var yr = new Date(t.getFullYear(), 0, 1);
  // what earlier periods would have given (left over × your share), for the trend
  var hist = past.slice(0, 6).reverse().map(function (f) { return { p:f.p, left:f.left, etf:Math.max(0, f.left) * share / 100 }; });
  return { perDay:perDay, days:days, el:el, len:len, pot:pot, projected:projected, share:share, adv:A.adv, why:A.why, own:!!ownShare(p), avail:Math.max(0, pot) * share / 100, etf:base * share / 100, cash:base * (100 - share) / 100,
    etfPeriod:etfIn(p.start, p.end), etfYear:etfIn(yr, t), hist:hist, takeHome:now.f.takeHome };
}
function investHTML(m) {
  var P = m.pot, mx = Math.max.apply(null, P.days.map(function (x) { return Math.abs(x.net); }).concat([P.perDay, 1]));
  var bars = P.days.map(function (x) {
    if (x.future) return '<i class="fut" style="height:' + Math.round(34 * P.perDay / mx) + 'px"></i>';
    return '<i class="' + (x.net < 0 ? 'neg' : '') + '" style="height:' + Math.max(1, Math.round(34 * Math.abs(x.net) / mx)) + 'px" title="' + x.d.getDate() + '.' + (x.d.getMonth() + 1) + '.: ' + (x.net < 0 ? '−' : '+') + chf0(Math.abs(x.net)) + '"></i>';
  }).join('');
  var doneKey = 'bh_invest_' + ymd(m.now.p.start), doneV = setting(doneKey, ''), pctTake = P.takeHome ? P.etf / P.takeHome * 100 : 0;
  var hmax = Math.max.apply(null, P.hist.map(function (x) { return Math.abs(x.left); }).concat([1]));
  var saved = Math.max(0, P.pot), avail = Math.round(P.avail), endD = m.now.p.end;
  var chips = ETF_SPLIT.concat(ETF_SPLIT.indexOf(P.adv) < 0 ? [P.adv] : []).concat(P.own && ETF_SPLIT.indexOf(P.share) < 0 && P.share !== P.adv ? [P.share] : []).sort(function (x, y) { return x - y; });
  var adj = P.why.filter(function (w) { return !w.base; });
  return '<section class="card bh-card bh-inv"><h3>Investing this period <span class="r">follows what you save</span></h3>' +
    '<div class="bh-hero"><div><span class="lbl">Available to invest now</span><b class="num">' + chf0(avail) + '<small> CHF</small></b><p>' +
      (P.pot > 0 ? P.share + '% of the ' + chf0(saved) + ' you’ve saved so far this period. Safe to move today.' : 'Nothing saved yet this period: every day under your room adds to it.') + '</p></div>' +
    '<div><span class="lbl">By the end of the period, ' + endD.getDate() + '.' + (endD.getMonth() + 1) + '.</span><b class="num mid">≈ ' + chf0(Math.max(0, P.etf)) + '</b><p>' +
      (P.projected > 0 ? 'If you keep today’s pace: ' + P.share + '% of about ' + chf0(P.projected) + ' saved.' : 'On this pace nothing is left for investing this period.') + '</p></div></div>' +
    '<p class="bh-sum">saved so far <b>' + chf0(saved) + '</b> × ' + (P.own ? 'your' : 'advised') + ' <b>' + P.share + '%</b> = <b>' + chf0(avail) + '</b> · the other <b>' + chf0(Math.max(0, Math.round(saved) - avail)) + '</b> stays as cash</p>' +
    '<div class="bh-pot" role="img" aria-label="Each day: your room minus what you spent">' + bars + '</div>' +
    '<p class="soon">Each day your room (' + chf0(P.perDay) + ') minus what you spent yourself: green adds, red takes away. Household and investing don’t count.</p>' +
    '<div class="lbl">Share of what you save that goes to investing</div>' +
    '<span class="seg2 bh-share" role="radiogroup" aria-label="Share to investing">' + chips.map(function (v) {
      return '<button role="radio" aria-checked="' + (P.share === v) + '" class="' + (P.share === v ? 'on' : '') + (v === P.adv ? ' adv' : '') + '" data-act="bhshare" data-v="' + (v === P.adv ? '' : v) + '">' + v + '%' + (v === P.adv ? ' · advised' : '') + '</button>'; }).join('') + '</span>' +
    '<div class="bh-why">' + P.why.map(function (w) { return '<div><span>' + w.t + '<small>' + w.s + '</small></span><span class="num' + (w.base ? '' : w.v > 0 ? ' pos' : ' neg') + '">' + (w.base ? w.v + '%' : (w.v > 0 ? '+' : '−') + Math.abs(w.v)) + '</span></div>'; }).join('') +
      (adj.length ? '' : '<div><span>Nothing changes it this period<small>pace, payments and spending are all as usual</small></span><span class="num">±0</span></div>') +
      '<div class="tot"><span>Advised this period</span><span class="num">' + P.adv + '%</span></div></div>' +
    '<p class="soon">' + (P.own ? 'You picked ' + P.share + '% for this period; tap “' + P.adv + '% · advised” to follow the advice again. ' : '') + 'The advice starts from your usual share, stays between 50% and 100% and is worked out again every day. Collectibles don’t change it: the cap handles those.</p>' +
    '<dl class="bh-money"><dt>To invest now</dt><dd class="num"><b>' + chf0(avail) + '</b></dd><dt>Stays as cash</dt><dd class="num">' + chf0(Math.max(0, Math.round(saved) - avail)) + '</dd>' +
      '<dt>End-of-period estimate, of take-home</dt><dd class="num">' + pctTake.toFixed(1) + '%</dd>' +
      '<dt>Invested this period · ' + today().getFullYear() + '</dt><dd class="num">' + chf0(P.etfPeriod) + ' · ' + chf0(P.etfYear) + '</dd></dl>' +
    (doneV ? '<p class="pos">Moved ' + chf0(+doneV) + ' to investing ✓</p>' : avail >= 1 ? '<div class="bh-btns"><button class="btn primary" data-act="bhinvest" data-v="' + avail + '">I moved ' + chf0(avail) + ' to investing</button></div>' : '') +
    (P.hist.length ? '<div class="lbl">Earlier periods · what ' + P.share + '% of what was left would have been</div><div class="bh-hbars">' + P.hist.map(function (x) {
      return '<div><i class="' + (x.left < 0 ? 'neg' : '') + '" style="height:' + Math.max(1, Math.round(40 * Math.abs(x.left) / hmax)) + 'px"></i><b class="num">' + (x.left < 0 ? '0' : chf0(x.left * P.share / 100)) + '</b><span>' + x.p.start.toLocaleDateString('en-GB', { month:'short' }) + '</span></div>';
    }).join('') + '</div>' : '') + '</section>';
}

// ─── day by day: the last 30 days, and the next 7 days of scheduled payments ─────
var DAY_KEYS = ['personal', 'gifts', 'spec', 'invest', 'household'];
function dayBucket(lab) { return lab === 'growth' || lab === 'stable' ? 'invest' : lab; }
var BH_RANGES = [[30, '30d'], [90, '90d'], [182, '6m'], [365, '1y'], [730, '2y'], ['all', 'All'], ['custom', 'Custom…']];   // the window of the day-by-day chart; 30 days by default
// 16.12.2026 (mockup "Custom periods"): 2y, All, a calendar year ('y2025') or your own from–to; past windows end on their last day
function bhWindow(first) {
  var t = today(), R = UI.bhRange || 30, from, to;
  if (typeof R === 'number') { from = addDays(t, -(R - 1)); to = t; if (R > 30 && from < first) from = first < addDays(t, -29) ? first : addDays(t, -29); }
  else if (R === 'all') { from = first; to = t; }
  else if (/^y\d{4}$/.test(R)) { var y = +R.slice(1); from = new Date(y, 0, 1); to = new Date(y, 11, 31); }
  else { from = UI.bhFrom ? pd(UI.bhFrom) : addDays(t, -89); to = UI.bhTo ? pd(UI.bhTo) : t; }
  if (to > t) to = t; if (from > to) from = addDays(to, -29);
  return { from:from, to:to, live:ymd(to) === ymd(t) };
}
function dailyModel(ov, r, room, n) {
  var first = firstTxDay(), win = bhWindow(first), t = win.live ? today() : win.to, from = win.from, to = win.live ? addDays(t, 7) : t, days = [], idx = {};
  for (var d = from; d <= to; d = addDays(d, 1)) { var k = ymd(d); idx[k] = days.length; days.push({ d:d, key:k, future:d > t, personal:0, gifts:0, spec:0, invest:0, household:0, back:{ personal:0, gifts:0, spec:0, invest:0, household:0 }, items:[] }); }
  txs().forEach(function (tx) {
    var i = idx[String(tx.date).slice(0, 10)]; if (i === undefined || tx.type === 'income') return;
    var day = days[i], b = dayBucket(flowLabel(tx, ov, r)), a = +tx.amount || 0;
    // refunds (and cards sold) are kept apart on the day the money came back, so none of it gets lost under zero
    if (tx.type === 'refund') { day.back[b] += a; day.items.push({ name:tx.description || tx.category, amount:-a, b:b, sched:day.future }); return; }
    day[b] += a; day.items.push({ name:tx.description || tx.category, amount:a, b:b, sched:day.future });
  });
  // expected recurring payments in the next 7 days (subscriptions, the household transfer…)
  try {
    recurringItems().forEach(function (it) {
      if ((it.status && it.status !== 'active') || it.refunded || it.type === 'income' || it.type === 'refund' || !it.next) return;
      var k = ymd(it.next), i = idx[k]; if (i === undefined || !days[i].future) return;
      if (days[i].items.some(function (x) { return normDesc(x.name) === normDesc(it.name); })) return;
      var b = dayBucket(flowLabel({ category:it.category, subcategory:it.subcategory, tags:'' }, ov, r));
      days[i][b] += +it.amount || 0; days[i].items.push({ name:it.name, amount:+it.amount || 0, b:b, sched:true, approx:true });
    });
  } catch (e) {}
  days.forEach(function (x) { DAY_KEYS.forEach(function (k) { if (x[k] < 0) x[k] = 0; }); x.total = DAY_KEYS.reduce(function (s, k) { return s + x[k]; }, 0); x.free = x.personal + x.spec + x.invest; });
  var past = days.filter(function (x) { return !x.future; });
  days.forEach(function (x) { x.backTotal = DAY_KEYS.reduce(function (s, k) { return s + x.back[k]; }, 0); });
  var sum = { back:{} }; DAY_KEYS.forEach(function (k) { sum.back[k] = past.reduce(function (s, x) { return s + x.back[k]; }, 0); sum[k] = past.reduce(function (s, x) { return s + x[k]; }, 0) - sum.back[k]; });
  var first = firstTxDay(), mp = spendByDay(ov, r, addDays(from, -89), t);
  // an average needs some days behind it: the 30-day line starts after 14 days of history, the 90-day one after 30
  past.forEach(function (x) { var age = daysBetween(first, x.d) + 1; ['personal', 'spec'].forEach(function (k) { x[k + '30'] = age >= 14 ? movingAvg(mp, k, x.d, 30, first) : null; x[k + '90'] = age >= 30 ? movingAvg(mp, k, x.d, 90, first) : null; }); });
  // the days ahead (8.12.2026): where the averages go if you spend nothing beyond what's scheduled or expected
  days.forEach(function (x) { if (!x.future) return; var c = mp[x.key] = { personal:0, spec:0 }; ['personal', 'spec'].forEach(function (k) { c[k] = Math.max(0, x[k] - x.back[k]); }); });
  days.forEach(function (x) { if (!x.future) return; var age = daysBetween(first, x.d) + 1; ['personal', 'spec'].forEach(function (k) { x[k + '30'] = age >= 14 ? movingAvg(mp, k, x.d, 30, first) : null; x[k + '90'] = age >= 30 ? movingAvg(mp, k, x.d, 90, first) : null; }); });
  var out = { days:days, past:past, sum:sum, room:room, first:first, full90:daysBetween(first, t) >= 89, spendDays:past.filter(function (x) { return x.free > 0.5; }).length, nDays:past.length, win:win };
  return days.length > 400 ? weekly(out) : out;
}
// long windows: a bar per week (sums), the averages as they stood on the week's last day
function weekly(M) {
  var W = [];
  M.days.forEach(function (x, i) {
    var w = W[W.length - 1];
    if (!w || i % 7 === 0 || x.future !== w.future) { w = { d:x.d, key:x.key, future:x.future, back:{}, items:[] }; DAY_KEYS.forEach(function (k) { w[k] = 0; w.back[k] = 0; }); W.push(w); }
    DAY_KEYS.forEach(function (k) { w[k] += x[k]; w.back[k] += x.back[k]; });
    w.items = w.items.concat(x.items); ['personal30', 'personal90', 'spec30', 'spec90'].forEach(function (k) { if (x[k] !== undefined) w[k] = x[k]; });
  });
  W.forEach(function (w) { w.total = DAY_KEYS.reduce(function (a, k) { return a + w[k]; }, 0); w.free = w.personal + w.spec + w.invest; w.backTotal = DAY_KEYS.reduce(function (a, k) { return a + w.back[k]; }, 0); });
  M.days = W; M.past = W.filter(function (w) { return !w.future; }); M.weekly = true; M.room = M.room * 7;
  return M;
}
// Two panes, like a price chart: top = what went out each day (stacked), bottom = 30- and 90-day averages per day
// for personal (all cards and cash) and collectibles, with the collectibles cap spread per day. Approved 24.11.2026 (mockup "FlowFin Trend Lines").
// this period's collectibles against the cap, and where the cap comes from (approved 29.11.2026, mockup "FlowFin Day-by-Day Clarity")
function capPeriod(m) {
  var now = m.now; if (!now || !now.p) return '';
  var used = now.f.specNet, cap = now.cap, dayN = Math.min(daysBetween(now.p.start, today()) + 1, daysBetween(now.p.start, now.p.end) + 1), len = daysBetween(now.p.start, now.p.end) + 1, pace = cap * dayN / len;
  var nx = addDays(now.p.end, 1), dm = function (d) { return d.getDate() + '.' + (d.getMonth() + 1) + '.'; };
  var extra = (now.f.back >= 1 ? ' + ' + chf0(now.f.back) + ' sold' : '') + (now.borrowed >= 1 ? ' − ' + chf0(now.borrowed) + ' borrowed last period' : '');
  return '<div class="bh-cp"><span class="soon"><b>This period: ' + chf0(used) + ' of ' + chf0(cap) + '</b> · day ' + dayN + ' of ' + len + ' · resets ' + dm(nx) + '</span>' +
    '<div class="bh-meter" role="img" aria-label="' + chf0(used) + ' of ' + chf0(cap) + ' used this period"><span class="fill' + (used > cap ? ' over' : '') + '" style="width:' + Math.min(100, cap ? used / cap * 100 : 0).toFixed(1) + '%"></span><span class="pace" style="left:' + Math.min(100, dayN / len * 100).toFixed(1) + '%"></span></div>' +
    '<div class="bh-scale"><span>0</span><span>pace line ' + chf0(pace) + '</span><span>' + chf0(cap) + '</span></div>' +
    '<div class="bh-capwhy"><span><b>Cap ' + chf0(cap) + '</b> = ' + now.pct + '% of take-home' + extra + ' · set on ' + dm(now.p.start) + '</span><span>On ' + dm(nx) + ' six checks move the ' + now.pct + '% by ±' + CAP.step + ' each (' + CAP.min + '–' + CAP.max + '%) · now heading to ' + m.nextPct + '%</span></div></div>';
}
function niceStep(v, steps) { for (var i = 0; i < steps.length; i++) if (steps[i] * 4 >= v) return steps[i]; return Math.ceil(v / 4 / 100) * 100; }
function daysHTML(M, m) {
  var nd = M.nDays || M.days.filter(function (x) { return !x.future; }).length, rangeN = UI.bhRange || 30, wk = !!M.weekly;
  var W = 760, R = 170, PW = W - R, n = M.days.length, bw = PW / n;
  var T1 = 26, B1 = 190, T2 = 226, B2 = 352, H = B2 + 24;
  var X = function (i) { return i * bw + bw / 2; };
  var mode = UI.bhMa || 'both', capDay = (m.now.cap || 0) / 30;
  var COL = { personal:'var(--s4)', gifts:'var(--s1)', spec:'var(--signal)', invest:'var(--s2)', household:'var(--s3)' };
  // top scale follows ordinary days; anything far above is cut and labelled
  var vals = M.days.map(function (x) { return x.total; }).sort(function (a, b) { return a - b; });
  var p90 = vals[Math.floor(vals.length * 0.9)] || 0, st1 = niceStep(Math.max(M.room * 2.5, p90 * 1.3, 40), [10, 20, 25, 50, 75, 100, 150, 200, 250]), max1 = st1 * 4;
  var y1 = function (v) { return B1 - Math.min(v, max1) / max1 * (B1 - T1); };
  // bottom scale: the averages shown, and the cap per day
  var lines = [];
  if (mode !== 'spec') lines.push({ k:'personal30', c:'var(--ink)', w:2, n:'personal 30d' }, { k:'personal90', c:'var(--ink)', w:1.6, dash:'5 3', n:'personal 90d' });
  if (mode !== 'personal') lines.push({ k:'spec30', c:'var(--signal)', w:2, n:'collect. 30d' }, { k:'spec90', c:'var(--signal)', w:1.6, dash:'5 3', n:'collect. 90d' });
  var mx = mode === 'personal' ? 1 : capDay;
  M.past.forEach(function (x) { lines.forEach(function (l) { if (x[l.k] > mx) mx = x[l.k]; }); });
  var st2 = niceStep(mx * 1.12, [2, 5, 10, 15, 20, 25, 50, 75, 100]), max2 = st2 * 4, y2 = function (v) { return B2 - Math.min(v, max2) / max2 * (B2 - T2); };
  var g = '', todayI = M.past.length - 1, tx = (todayI + 1) * bw, v, selI = -1;
  // grid and right-hand scale
  for (v = 0; v <= max1; v += st1) g += '<line x1="0" x2="' + PW + '" y1="' + y1(v).toFixed(1) + '" y2="' + y1(v).toFixed(1) + '" stroke="var(--rule)"/><text x="' + (PW + 6) + '" y="' + (y1(v) + 3.5).toFixed(1) + '" class="t">' + chf0(v) + '</text>';
  for (v = 0; v <= max2; v += st2) g += '<line x1="0" x2="' + PW + '" y1="' + y2(v).toFixed(1) + '" y2="' + y2(v).toFixed(1) + '" stroke="var(--rule)"/>';
  g += '<text x="0" y="' + (T1 - 8) + '" class="t">CHF a ' + (wk ? 'week' : 'day') + '</text><text x="0" y="' + (T2 - 8) + '" class="t">average a day · 30 d solid · 90 d dashed</text>' + (M.days.length > M.past.length ? '<text x="' + ((todayI + 1) * bw + 4).toFixed(1) + '" y="' + (T2 - 8) + '" class="t">if nothing else is spent</text>' : '');
  // bars
  var LAB = null;
  M.days.forEach(function (x, i) {
    var gap = bw > 8 ? 3 : bw > 3 ? 1 : 0, xx = i * bw + gap / 2, w = Math.max(0.8, bw - gap), cur = B1, tot = x.total, over = tot > max1, sc = over ? (B1 - T1 - 12) / tot : (B1 - T1) / max1, bars = '';
    DAY_KEYS.forEach(function (k) {
      if (!(x[k] > 0)) return; var hh = x[k] * sc; cur -= hh;
      bars += '<rect x="' + xx.toFixed(1) + '" y="' + cur.toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + hh.toFixed(1) + '" fill="' + (x.future ? 'url(#bhHatch)' : COL[k]) + '"/>';
    });
    if (x.backTotal > 0) { var dn = B1 + 1;   // money back: hollow bars under the line, at most 22px deep
      DAY_KEYS.forEach(function (k) { if (!(x.back[k] > 0)) return; var hb = Math.max(1.5, Math.min(22, x.back[k] * (B1 - T1) / max1)); bars += '<rect class="bh-back" x="' + (xx + 0.5).toFixed(1) + '" y="' + dn.toFixed(1) + '" width="' + Math.max(0.6, w - 1).toFixed(1) + '" height="' + hb.toFixed(1) + '" fill="var(--paper)" stroke="' + COL[k] + '" stroke-width="1"/>'; dn += hb; }); }
    if (over && nd <= 31) {   // cut bars carry their total; neighbours' labels step up instead of overlapping (8.12.2026)
      var lt = chf0(tot), lw = lt.length * 6.6 + 4, lx = xx + w / 2, ly = cur - 4;
      if (LAB && lx - LAB.x < (lw + LAB.w) / 2 && LAB.y >= ly - 1) ly = LAB.y - 12;
      LAB = { x:lx, w:lw, y:ly };
      bars += '<rect x="' + xx.toFixed(1) + '" y="' + (T1 + 22) + '" width="' + w.toFixed(1) + '" height="4" fill="var(--paper)"/><text x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '" text-anchor="middle" class="t bh-halo">' + lt + '</text>';
    }
    if (UI.bhDay === x.key) selI = i;
    g += '<g class="bh-dayhit" data-act="bhday" data-d="' + x.key + '" role="button" tabindex="0" aria-label="' + x.d.toLocaleDateString('en-GB', { weekday:'long', day:'numeric', month:'long' }) + ': ' + chf0(tot) + (x.future ? ' scheduled' : '') + '">' +
      '<rect x="' + (i * bw).toFixed(1) + '" y="0" width="' + bw.toFixed(1) + '" height="' + H + '" fill="transparent"/>' + bars + '</g>';
    var newM = i > 0 && x.d.getMonth() !== M.days[i - 1].d.getMonth();
    var tick = wk ? newM && (nd <= 800 ? x.d.getMonth() % 2 === 0 : x.d.getMonth() % 3 === 0) : nd <= 31 ? x.d.getDay() === 1 : nd <= 91 ? x.d.getDay() === 1 && (Math.floor((x.d - M.days[0].d) / 864e5 / 7) % 2 === 0) : x.d.getDate() === 1;
    var firstOk = i === 0 && nd <= 31 && (8 - x.d.getDay()) % 7 >= 4;
    if (firstOk || tick) g += '<line x1="' + X(i).toFixed(1) + '" x2="' + X(i).toFixed(1) + '" y1="' + B2 + '" y2="' + (B2 + 4) + '" stroke="var(--ink)"/><text x="' + (i === 0 ? 0 : X(i)).toFixed(1) + '" y="' + (B2 + 17) + '" text-anchor="' + (i === 0 ? 'start' : 'middle') + '" class="t">' + (nd > 91 ? x.d.toLocaleDateString('en-GB', { month:'short' }) + (x.d.getMonth() === 0 ? ' ' + String(x.d.getFullYear()).slice(2) : '') : x.d.getDate() + '.' + (x.d.getMonth() + 1) + '.') + '</text>';
  });
  // room, today, baselines
  var ry = y1(M.room);
  g += '<line x1="0" x2="' + tx.toFixed(1) + '" y1="' + ry.toFixed(1) + '" y2="' + ry.toFixed(1) + '" stroke="var(--ink)" stroke-dasharray="4 3" stroke-width="1.2"/>' +
    '<text x="' + (tx - 6).toFixed(1) + '" y="' + (ry - 5).toFixed(1) + '" text-anchor="end" class="t bh-halo">room ' + chf0(M.room) + ' a ' + (wk ? 'week' : 'day') + '</text>' +
    '<line x1="' + tx.toFixed(1) + '" x2="' + tx.toFixed(1) + '" y1="' + (T1 - 18) + '" y2="' + B2 + '" stroke="var(--ink)" stroke-width="1.5"/><text x="' + (tx + 4).toFixed(1) + '" y="' + (T1 - 8) + '" class="t">today</text>' +
    '<line x1="0" x2="' + PW + '" y1="' + B1 + '" y2="' + B1 + '" stroke="var(--ink)"/><line x1="0" x2="' + PW + '" y1="' + B2 + '" y2="' + B2 + '" stroke="var(--ink)"/>';
  // collectibles: shade where the 30-day pace runs above the 90-day one; cap per day
  if (mode !== 'personal') {
    var top = [], bot = [];
    M.past.forEach(function (x, i) { if (x.spec30 === null || x.spec90 === null) return; top.push(X(i).toFixed(1) + ',' + y2(Math.max(x.spec30, x.spec90)).toFixed(1)); bot.unshift(X(i).toFixed(1) + ',' + y2(x.spec90).toFixed(1)); });
    if (top.length > 1) g += '<polygon points="' + top.concat(bot).join(' ') + '" fill="var(--signal)" opacity=".12"/>';
    if (capDay > 0) g += '<line x1="0" x2="' + tx.toFixed(1) + '" y1="' + y2(capDay).toFixed(1) + '" y2="' + y2(capDay).toFixed(1) + '" stroke="var(--signal)" stroke-dasharray="1.5 3" stroke-width="1.5"/>';
  }
  var tags = [], last = M.past[todayI];
  lines.forEach(function (l) {
    var pts = []; M.past.forEach(function (x, i) { if (x[l.k] !== null && x[l.k] !== undefined) pts.push(X(i).toFixed(1) + ',' + y2(x[l.k]).toFixed(1)); });
    if (pts.length > 1) g += '<polyline points="' + pts.join(' ') + '" fill="none" stroke="' + l.c + '" stroke-width="' + l.w + '"' + (l.dash ? ' stroke-dasharray="' + l.dash + '"' : '') + ' stroke-linejoin="round"/>';
    // projection: from today on, nothing spent beyond what's scheduled (lighter, same line style)
    var fp = []; M.days.forEach(function (x, i) { if (i >= todayI && x[l.k] !== null && x[l.k] !== undefined) fp.push(X(i).toFixed(1) + ',' + y2(x[l.k]).toFixed(1)); });
    if (fp.length > 1) g += '<polyline class="bh-proj" points="' + fp.join(' ') + '" fill="none" stroke="' + l.c + '" stroke-width="' + l.w + '" opacity=".4"' + (l.dash ? ' stroke-dasharray="' + l.dash + '"' : '') + ' stroke-linejoin="round"/>';
    if (last && last[l.k] !== null) tags.push({ y:y2(last[l.k]), t:last[l.k].toFixed(1), n:l.n, c:l.c, solid:!l.dash });
  });
  if (mode !== 'personal' && capDay > 0) tags.push({ y:y2(capDay), t:capDay.toFixed(1), n:'cap a day', c:'var(--signal)', cap:true });
  tags.sort(function (a, b) { return a.y - b.y; });
  for (var q = 1; q < tags.length; q++) if (tags[q].y - tags[q - 1].y < 22) tags[q].y = tags[q - 1].y + 22;
  for (q = tags.length - 1; q >= 0; q--) { var lim = q === tags.length - 1 ? B2 - 10 : tags[q + 1].y - 22; if (tags[q].y > lim) tags[q].y = lim; }
  tags.forEach(function (t) {
    g += '<rect x="' + (PW + 1.5) + '" y="' + (t.y - 10).toFixed(1) + '" width="' + (R - 2) + '" height="20" ' + (t.solid ? 'fill="' + t.c + '"' : 'fill="var(--paper)" stroke="' + t.c + '" stroke-dasharray="' + (t.cap ? '1.5 2' : '3 2') + '"') + '/>' +
      '<text x="' + (PW + 6) + '" y="' + (t.y + 4).toFixed(1) + '" class="tg" style="fill:' + (t.solid ? 'var(--paper)' : t.c) + '"><tspan font-weight="600">' + t.t + '</tspan><tspan class="tgn"> ' + t.n + '</tspan></text>';
  });
  // crosshair on the day you tapped
  if (selI > -1) { var sx = X(selI).toFixed(1); g += '<line x1="' + sx + '" x2="' + sx + '" y1="' + (T1 - 18) + '" y2="' + B2 + '" stroke="var(--muted)" stroke-dasharray="2 2" pointer-events="none"/>'; }
  var svg = '<div class="bh-chart"><svg viewBox="0 -4 ' + W + ' ' + H + '" role="img" aria-label="Spending per day for the last ' + nd + ' days and the next 7 scheduled, with 30- and 90-day averages">' +
    '<defs><pattern id="bhHatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="var(--paper)"/><line x1="0" y1="0" x2="0" y2="6" stroke="var(--s3)" stroke-width="3"/></pattern></defs>' + g + '</svg></div>';
  var rseg = '<span class="seg2 bh-rseg" role="radiogroup" aria-label="How far back">' + BH_RANGES.map(function (o) { return '<button role="radio" aria-checked="' + (rangeN === o[0]) + '" class="' + (rangeN === o[0] ? 'on' : '') + '" data-act="bhrange" data-v="' + o[0] + '">' + o[1] + '</button>'; }).join('') + '</span>';
  var y0 = M.first ? M.first.getFullYear() : today().getFullYear(), yl = []; for (var yy = y0; yy <= today().getFullYear(); yy++) yl.push(yy);
  rseg += '<span class="seg2 bh-yseg" role="radiogroup" aria-label="Year">' + yl.map(function (y) { var on = rangeN === 'y' + y; return '<button role="radio" aria-checked="' + on + '" class="' + (on ? 'on' : '') + '" data-act="bhrange" data-v="y' + y + '">' + y + '</button>'; }).join('') + '</span>';
  if (rangeN === 'custom') rseg += '<span class="bh-cust"><label class="bh-inp"><span>From</span><input id="bhF" type="date" value="' + ymd(M.win ? M.win.from : addDays(today(), -89)) + '"></label><label class="bh-inp"><span>To</span><input id="bhT" type="date" value="' + ymd(M.win ? M.win.to : today()) + '"></label><button class="btn" data-act="bhcust">Show</button></span>';
  if (M.win && !(typeof rangeN === 'number')) rseg += '<span class="soon bh-wintxt">' + M.win.from.toLocaleDateString('de-CH') + ' – ' + M.win.to.toLocaleDateString('de-CH') + (wk ? ' · a bar per week' : '') + '</span>';
  var seg = '<span class="seg2 bh-maseg" role="radiogroup" aria-label="Average lines">' + [['both', 'Both'], ['personal', 'Personal'], ['spec', 'Collectibles']].map(function (o) {
    return '<button role="radio" aria-checked="' + (mode === o[0]) + '" class="' + (mode === o[0] ? 'on' : '') + '" data-act="bhma" data-v="' + o[0] + '">' + o[1] + '</button>'; }).join('') + '</span>';
  var keys = '<div class="bh-keys"><span><i class="sw personal"></i>Personal</span><span><i class="sw gifts"></i>Gifts</span><span><i class="sw spec"></i>Collectibles</span><span><i class="sw invest"></i>Invested · 3a</span><span><i class="sw household"></i>Household</span><span><i class="sw sched"></i>Scheduled</span><span><i class="sw back"></i>Money back</span>' +
    '<span><svg width="22" height="10" aria-hidden="true"><line x1="0" x2="22" y1="5" y2="5" stroke="var(--ink)" stroke-width="2"/></svg>30-day avg</span>' +
    '<span><svg width="22" height="10" aria-hidden="true"><line x1="0" x2="22" y1="5" y2="5" stroke="var(--ink)" stroke-width="1.6" stroke-dasharray="5 3"/></svg>90-day avg</span>' +
    '<span><svg width="22" height="10" aria-hidden="true"><line x1="0" x2="22" y1="5" y2="5" stroke="var(--signal)" stroke-width="1.6" stroke-dasharray="1.5 3"/></svg>Cap a day</span></div>';
  var capNow = m.now.cap, sum = M.sum;
  function backNote(k) { return sum.back && sum.back[k] >= 1 ? ' · ' + chf0(sum.back[k]) + ' back' : ''; }
  var tiles = '<div class="bh-tiles"><div><b class="num">' + chf0(sum.household) + '</b><span>household · last ' + nd + ' days' + backNote('household') + '</span></div><div><b class="num">' + chf0(sum.personal) + '</b><span>personal · last ' + nd + ' days' + backNote('personal') + '</span></div>' +
    '<div><b class="num' + (sum.spec > capNow * nd / 30 ? ' neg' : '') + '">' + chf0(sum.spec) + '</b><span>collectibles · last ' + nd + ' days' + (M.past.length && M.past[0].d < m.now.p.start ? ' (' + (nd > 31 ? 'several periods' : 'two periods') + ')' : '') + backNote('spec') + '</span></div><div><b class="num">' + chf0(sum.invest) + '</b><span>invested · 3a</span></div>' +
    '<div><b class="num">' + M.spendDays + '</b><span>days with spending · ' + (M.past.length - M.spendDays) + ' without</span></div></div>';
  function sig(name, k, red, extra) {
    if (!last || last[k + '30'] === null || last[k + '90'] === null) return '<div><span class="lbl">' + name + '</span><span class="soon">Not enough history yet.</span></div>';
    var a = last[k + '30'], b = last[k + '90'], d = b ? (a / b - 1) * 100 : a > 0 ? 100 : 0, up = d > 0.5, dn = d < -0.5, isSpec = k === 'spec';
    var capTag = isSpec && capDay > 0 ? (a > capDay ? ' <i class="tag neg">▲ ' + Math.round((a / capDay - 1) * 100) + '% over cap pace</i>' : ' <i class="tag pos">within cap pace</i>') : '';
    return '<div><span class="lbl">' + name + ' <i class="tag ' + (up && red ? 'neg' : dn ? 'pos' : '') + '">' + (up ? '▲ faster +' : dn ? '▼ slower −' : '= steady ') + Math.abs(d).toFixed(0) + '%' + (isSpec ? ' vs usual' : '') + '</i>' + capTag + '</span>' +
      '<b class="num' + (up && red ? ' neg' : '') + '">' + a.toFixed(1) + ' <small>a day, last 30 days · usual ' + b.toFixed(1) + (isSpec && capDay > 0 ? ' · cap ' + capDay.toFixed(1) : '') + '</small></b>' + extra(a) + '</div>';
  }
  var sigs = '<div class="bh-sig">' +
    sig('Personal · all cards & cash', 'personal', false, function (a) { return '<span class="soon">30-day pace ≈ ' + chf0(a * 30) + ' a month</span>'; }) +
    sig('Collectibles', 'spec', true, function () { return capPeriod(m); }) + '</div>';
  var sel = selI > -1 ? M.days[selI] : null, box = '';
  if (sel) {
    box = '<div class="bh-daybox"><div class="bh-dayhead"><b>' + sel.d.toLocaleDateString('en-GB', { weekday:'short', day:'numeric', month:'short' }) + (sel.future ? ' · scheduled' : '') + '</b><button class="iconbtn" data-act="bhday" data-d="" aria-label="Close">×</button></div>' +
      (sel.items.length ? sel.items.map(function (it) { return '<div><span>' + esc(it.name) + (it.approx ? ' <small>expected</small>' : '') + '</span><span class="num">' + (it.amount < 0 ? '−' : '') + chf0(Math.abs(it.amount)) + '</span></div>'; }).join('') : '<p class="soon">Nothing ' + (sel.future ? 'scheduled' : 'spent') + '.</p>') +
      (!sel.future && sel.free > M.room ? '<div class="soon"><span>Over your room by</span><span class="num neg">' + chf0(sel.free - M.room) + '</span></div>' : '') +
      (sel.future && sel.personal30 !== null && sel.personal30 !== undefined ? '<div class="soon"><span>Averages if nothing else is spent · personal ' + sel.personal30.toFixed(1) + ' / ' + (sel.personal90 === null ? '–' : sel.personal90.toFixed(1)) + ' · collectibles ' + (sel.spec30 === null ? '–' : sel.spec30.toFixed(1)) + ' / ' + (sel.spec90 === null ? '–' : sel.spec90.toFixed(1)) + '</span></div>' : '') +
      (!sel.future && sel.personal30 !== null ? '<div class="soon"><span>Personal average · 30 / 90 days</span><span class="num">' + sel.personal30.toFixed(1) + ' / ' + sel.personal90.toFixed(1) + '</span></div>' +
        '<div class="soon"><span>Collectibles average · 30 / 90 days</span><span class="num">' + sel.spec30.toFixed(1) + ' / ' + sel.spec90.toFixed(1) + '</span></div>' : '') + '</div>';
  }
  return '<div class="bh-mahead">' + keys + '<span class="bh-segs">' + rseg + seg + '</span></div>' + svg + sigs + tiles + box +
    '<p class="soon">Bottom pane: what you spend on an average day, over the last 30 days (solid) and 90 days (dashed); days without spending count as 0. When the solid line runs above the dashed one you are spending faster than usual. The dotted red line is your collectibles cap spread over 30 days.' +
    (M.full90 ? '' : ' Your history starts ' + M.first.toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric' }) + ', so early averages use fewer days.') +
    ' Tap a day to see what it was; very tall days are cut, with their amount on top.</p>';
}
function mixHTML(M) {
  // one bar per week (Monday to Sunday), each at 100%: how the mix of your own spending shifts
  var weeks = [], t = today();
  M.past.forEach(function (x) { var mon = addDays(x.d, -((x.d.getDay() + 6) % 7)), k = ymd(mon); var w = weeks.filter(function (q) { return q.k === k; })[0]; if (!w) { w = { k:k, d:mon, personal:0, spec:0, invest:0 }; weeks.push(w); } w.personal += x.personal; w.spec += x.spec; w.invest += x.invest; });
  var W = 740, base = 196, top = 26, bw = W / Math.max(1, weeks.length), g = '';
  weeks.forEach(function (w, i) {
    var tot = w.personal + w.spec + w.invest, x = i * bw + 10, ww = bw - 20, cur = base;
    if (tot <= 0) { g += '<text x="' + (x + ww / 2).toFixed(1) + '" y="' + (base - 6) + '" text-anchor="middle" class="t">no spending</text>'; }
    [['personal', 'var(--s4)'], ['spec', 'var(--signal)'], ['invest', 'var(--s2)']].forEach(function (c) {
      if (!(tot > 0) || !(w[c[0]] > 0)) return; var hh = w[c[0]] / tot * (base - top); cur -= hh;
      g += '<rect x="' + x.toFixed(1) + '" y="' + cur.toFixed(1) + '" width="' + ww.toFixed(1) + '" height="' + hh.toFixed(1) + '" fill="' + c[1] + '"/>';
    });
    g += '<text x="' + (x + ww / 2).toFixed(1) + '" y="' + (top - 8) + '" text-anchor="middle" class="t">' + (tot > 0 ? Math.round(w.spec / tot * 100) + '% cards · ' + chf0(tot) : '') + '</text>' +
      '<text x="' + (x + ww / 2).toFixed(1) + '" y="' + (base + 14) + '" text-anchor="middle" class="t">week of ' + w.d.getDate() + '.' + (w.d.getMonth() + 1) + '.' + (addDays(w.d, 6) > t ? ' (so far)' : '') + '</text>';
  });
  return '<div class="bh-keys"><span><i class="sw personal"></i>Personal</span><span><i class="sw spec"></i>Collectibles</span><span><i class="sw invest"></i>Invested · 3a</span></div>' +
    '<div class="bh-chart"><svg viewBox="0 0 ' + W + ' 214" role="img" aria-label="Share of each week’s own spending by kind">' + g + '</svg></div>' +
    '<p class="soon">Each week at 100%: how the mix of your own spending shifts (household left out). The total is on top, since a quiet week and a big one look alike here.</p>';
}

// ─── purchase sizes and weekdays (all your card buys) ──────────────────────
var BRACKETS = [[0, 25, '< 25'], [25, 50, '25–50'], [50, 100, '50–100'], [100, 200, '100–200'], [200, 1e12, '200 +']];
function patternModel(ov, r) {
  var b = BRACKETS.map(function (x) { return { label:x[2], lo:x[0], hi:x[1], n:0, sum:0 }; }), wd = [0, 0, 0, 0, 0, 0, 0], wn = [0, 0, 0, 0, 0, 0, 0], total = 0, n = 0;
  txs().forEach(function (tx) {
    if (tx.type === 'income' || tx.type === 'refund' || pd(tx.date) > today() || flowLabel(tx, ov, r) !== 'spec') return;
    var a = +tx.amount || 0; total += a; n++;
    b.forEach(function (x) { if (a >= x.lo && a < x.hi) { x.n++; x.sum += a; } });
    var d = (pd(tx.date).getDay() + 6) % 7; wd[d] += a; wn[d]++;
  });
  return { b:b, wd:wd, wn:wn, total:total, n:n };
}
function patternHTML(P) {
  if (P.n < 5) return '';
  var maxN = Math.max.apply(null, P.b.map(function (x) { return x.n; }).concat([1])), maxW = Math.max.apply(null, P.wd.concat([1]));
  var small = P.b[0], big = P.b[4], top2 = P.wd.map(function (v, i) { return [v, i]; }).sort(function (a, b) { return b[0] - a[0]; }).slice(0, 2);
  var DN = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'], DS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
  return '<details class="bh-how bh-pattern"' + (UI.bhPattern ? ' open' : '') + ' data-act="bhpattern"><summary>Your buying pattern · ' + P.n + ' purchases</summary>' +
    '<div class="lbl">Size of each buy</div><div class="bh-brk" role="img" aria-label="Purchases by size">' + P.b.map(function (x, i) {
      return '<div><span>' + x.label + '</span><i class="' + (i === 0 && x.n / P.n > .25 ? 'hot' : '') + '" style="width:' + Math.round(x.n / maxN * 100) + '%"></i><span class="num">' + x.n + ' · ' + chf0(x.sum) + '</span></div>'; }).join('') + '</div>' +
    (small.n ? '<p class="soon">Buys under 25 are ' + Math.round(small.n / P.n * 100) + '% of your purchases but ' + Math.round(small.sum / P.total * 100) + '% of the money' + (big.n ? '; the ' + big.n + ' above 200 are ' + Math.round(big.sum / P.total * 100) + '%.' : '.') + '</p>' : '') +
    '<div class="lbl">Day of the week</div><div class="bh-week" role="img" aria-label="Spend by weekday">' + P.wd.map(function (v, i) {
      var hot = i === top2[0][1] || i === top2[1][1];
      return '<div><i class="' + (hot ? 'hot' : '') + '" style="height:' + Math.round(44 * v / maxW) + 'px" title="' + chf0(v) + ' · ' + P.wn[i] + '"></i><span>' + DS[i] + '</span></div>'; }).join('') + '</div>' +
    '<p class="soon">' + DN[top2[0][1]] + ' and ' + DN[top2[1][1]] + ' are your big days (' + Math.round((top2[0][0] + top2[1][0]) / P.total * 100) + '% of the money).</p></details>';
}

// ─── want list: park a card for 48 hours before buying ──────────────────────
function wantList() { try { var v = setting('want_list', ''); return v ? JSON.parse(v) : []; } catch (e) { return []; } }
function saveWant(list) { return saveSetting('want_list', JSON.stringify(list)); }
function wantHTML(list) {
  var open = list.filter(function (w) { return !w.done; }), yr = String(today().getFullYear());
  var kept = list.filter(function (w) { return w.done === 'skipped' && String(w.doneAt || '').slice(0, 4) === yr; }).reduce(function (a, w) { return a + (+w.price || 0); }, 0);
  if (!open.length && !kept && UI.bhForm !== 'want') return '';
  var now = Date.now();
  return '<section class="card bh-card"><h3>Want list <span class="r">' + WAIT_H + ' hours before you buy</span></h3>' +
    (open.length ? '<div class="bh-want">' + open.map(function (w) {
      var ready = now - new Date(w.at).getTime() >= WAIT_H * 3600e3, when = new Date(new Date(w.at).getTime() + WAIT_H * 3600e3);
      return '<div class="bh-wi' + (ready ? ' ready' : '') + '"><div><b>' + esc(w.name) + '</b><small>' + (w.shop ? esc(w.shop) + ' · ' : '') + (ready ? 'parked ' + Math.floor((now - new Date(w.at).getTime()) / 864e5) + ' days ago' :
        'ready ' + when.toLocaleDateString('en-GB', { weekday:'short' }) + ' ' + String(when.getHours()).padStart(2, '0') + ':' + String(when.getMinutes()).padStart(2, '0')) + '</small></div><span class="num">' + chf0(w.price) + '</span>' +
        '<div class="bh-btns">' + (ready ? '<button class="btn primary" data-act="bhwbuy" data-id="' + esc(w.id) + '">Still want it → add</button><button class="btn" data-act="bhwskip" data-id="' + esc(w.id) + '">Skip · keep ' + chf0(w.price) + '</button>'
          : '<button class="btn" data-act="bhwskip" data-id="' + esc(w.id) + '">Changed my mind</button>') + '</div></div>';
    }).join('') + '</div>' : '<p class="soon">Nothing parked. Before your next buy, put it here first.</p>') +
    '<p class="soon">Skipped in ' + yr + ': <b class="pos num">' + chf0(kept) + '</b> kept. “Still want it” opens the add form already filled in.</p></section>';
}

// ─── money in vs value ──────────────────────────────────────────────────────
function moneyModel(ov, r, risk) {
  var spent = 0, fees = 0, back = 0, first = '';
  txs().forEach(function (tx) {
    if (pd(tx.date) > today() || flowLabel(tx, ov, r) !== 'spec') return;
    var a = +tx.amount || 0;
    if (tx.type === 'income' || tx.type === 'refund') { back += a; return; }
    spent += a; if (FEE_RE.test(tx.description || '')) fees += a; if (!first || tx.date < first) first = tx.date;
  });
  return { spent:spent, fees:fees, back:back, first:first, cost:risk.cost, value:risk.spec };
}
function moneyHTML(m) {
  var x = m.money; if (!x.spent && !x.value) return '';
  function row(a, b) { return '<dt>' + a + '</dt><dd class="num">' + b + '</dd>'; }
  var gain = x.value - x.cost;
  return '<section class="card bh-card"><h3>Money in vs value</h3><dl class="bh-money">' +
    row('Spent on collectibles' + (x.first ? ' since ' + pd(x.first).toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric' }) + ' (your first transaction)' : ''), chf0(x.spent)) +
    row('… of which fees, import, top-ups', chf0(x.fees)) + (x.back ? row('Sold or refunded', '− ' + chf0(x.back)) : '') +
    (x.value ? row('Cost on Wealth (whole collection)', chf0(x.cost)) + row('Value on Wealth', chf0(x.value)) : '') + '</dl>' +
    (x.value ? '<p class="soon">On paper <b class="' + (gain >= 0 ? 'pos' : 'neg') + '">' + (gain >= 0 ? '+' : '−') + chf0(Math.abs(gain)) + '</b>. Selling means platform fees and real sale prices, so expect less.' +
      ' Cost and value on Wealth are the cards themselves, as you enter them; spending above includes shipping, fees and top-ups, so the two aren’t compared.</p>' : '') + '</section>';   // no spend-vs-cost check (16.12.2026: Wealth stays the card values Alex gives)
}

// ─── quick update: cash and collection value, straight into Wealth ───────────
function lastUpdateDays() { var d = ''; (DATA.AssetSnapshot || []).forEach(function (s) { if (String(s.date) > d) d = String(s.date).slice(0, 10); }); return d ? daysBetween(pd(d), today()) : null; }
function quickHTML(m) {
  var cash = accounts().filter(function (e) { return riskLabel(e, m.ov) === 'safe' && !isLiab(e); }), spec = accounts().filter(function (e) { return riskLabel(e, m.ov) === 'spec' && !isLiab(e) && !/forex|crypto/i.test(e.name || ''); });
  if (!cash.length && !spec.length) return '';
  var main = cash.slice().sort(function (a, b) { return (+b.current_value || 0) - (+a.current_value || 0); })[0];
  var specTot = spec.reduce(function (a, e) { return a + (+e.current_value || 0) * ((e.currency && e.currency !== 'CHF') ? (+e.exchange_rate || 1) : 1) * acctShare(e); }, 0);
  var stale = m.lastUpdate === null || m.lastUpdate > 20;
  return '<details class="card bh-card bh-quick"' + (UI.bhQuick || stale ? ' open' : '') + ' data-act="bhquick"><summary><h3 style="display:inline">Update cash and cards</h3> <span class="soon">' +
    (m.lastUpdate === null ? 'never updated' : m.lastUpdate === 0 ? 'updated today' : 'last update ' + m.lastUpdate + ' days ago') + '</span></summary>' +
    (main ? '<label class="bh-inp"><span>' + esc(main.name) + ' today</span><input id="bhqCash" inputmode="decimal" placeholder="' + chf0(+main.current_value || 0) + '" data-id="' + esc(main.id) + '"></label>' : '') +
    (spec.length ? '<label class="bh-inp"><span>Collection value' + (spec.length > 1 ? ' (all ' + spec.length + ' accounts)' : '') + '</span><input id="bhqSpec" inputmode="decimal" placeholder="' + chf0(specTot) + '"></label>' : '') +
    '<div class="bh-btns"><button class="btn primary" data-act="bhqsave">Save · goes to Wealth too</button></div>' +
    '<p class="soon">The safety-net and collection-share checks use these. ' + (spec.length > 1 ? 'A new collection total is shared across your card accounts in their current proportions.' : '') + '</p></details>';
}
function quickSave() {
  var ov = overrides(), k = mkey(ymd(today())), d = monthDate(k), have = monthSnaps(k), snaps = [], ents = [];
  function put(e, v) {
    var p = have[e.id], rate = (e.currency && e.currency !== 'CHF') ? (+e.exchange_rate || 1) : 1;
    snaps.push(Object.assign({ entry_id:e.id, date:d, value:v, total_invested:e.total_invested == null ? '' : e.total_invested, exchange_rate:rate }, p ? { id:p.id, created_date:p.created_date } : {}));
    ents.push(Object.assign({}, e, { current_value:v, last_updated:d }));
  }
  var cEl = $('bhqCash'), sEl = $('bhqSpec');
  var cv = cEl && cEl.value.trim() !== '' ? parseFloat(cEl.value.replace(/[' ]/g, '').replace(',', '.')) : null;
  var sv = sEl && sEl.value.trim() !== '' ? parseFloat(sEl.value.replace(/[' ]/g, '').replace(',', '.')) : null;
  if (cv !== null && cv >= 0) { var ce = accounts().filter(function (e) { return e.id === cEl.getAttribute('data-id'); })[0]; if (ce) put(ce, cv); }
  if (sv !== null && sv >= 0) {
    var spec = accounts().filter(function (e) { return riskLabel(e, ov) === 'spec' && !isLiab(e) && !/forex|crypto/i.test(e.name || ''); });   // cards only
    var tot = spec.reduce(function (a, e) { return a + (+e.current_value || 0); }, 0);
    spec.forEach(function (e, i) { put(e, Math.round((tot ? (+e.current_value || 0) / tot * sv : (i ? 0 : sv)) * 100) / 100); });
  }
  if (!snaps.length) return Promise.resolve(false);
  return saveMany('AssetSnapshot', snaps).then(function () { return saveMany('NetWorthEntry', ents); }).then(function () { return true; });
}

// ─── the two small forms: log a sale, park a card ───────────────────────────
function formHTML(kind) {
  var sale = kind === 'sale';
  return '<div class="bh-form"><b>' + (sale ? 'Log a sale' : 'Park a card on the want list') + '</b>' +
    '<label class="bh-inp"><span>' + (sale ? 'What you sold' : 'Card or product') + '</span><input id="bhfName" autocomplete="off"></label>' +
    '<label class="bh-inp"><span>' + (sale ? 'Money received (CHF)' : 'Price (CHF)') + '</span><input id="bhfAmt" inputmode="decimal"></label>' +
    '<label class="bh-inp"><span>' + (sale ? 'Where' : 'Shop') + '</span><input id="bhfShop" autocomplete="off" placeholder="' + (sale ? 'Ricardo' : 'Cardmarket') + '"></label>' +
    '<div class="bh-btns"><button class="btn primary" data-act="' + (sale ? 'bhsalesave' : 'bhwantsave') + '">' + (sale ? 'Save sale' : 'Park it') + '</button><button class="btn" data-act="bhformx">Cancel</button></div>' +
    (UI.bhErr ? '<p class="neg">' + esc(UI.bhErr) + '</p>' : '') + '</div>';
}
function readForm() {
  var name = String(($('bhfName') || {}).value || '').trim(), amt = parseFloat(String(($('bhfAmt') || {}).value || '').replace(/[' ]/g, '').replace(',', '.')), shop = String(($('bhfShop') || {}).value || '').trim();
  return { name:name, amt:amt, shop:shop, ok:!!name && amt > 0 };
}
function saleRow(x) {
  return { date:ymd(today()), description:'Sold: ' + x.name + (x.shop ? ' - ' + x.shop : ''), category:'Collectibles', subcategory:'TCG Investing', amount:x.amt, type:'refund', account:'debit_card', tags:'sold' };
}
function wantPark(x) { var l = wantList(); l.push({ id:'w' + Date.now().toString(36), name:x.name, price:x.amt, shop:x.shop, at:new Date().toISOString() }); return saveWant(l); }
function wantDone(id, how) {
  var l = wantList(), w = l.filter(function (x) { return x.id === id; })[0]; if (!w) return Promise.resolve(null);
  w.done = how; w.doneAt = new Date().toISOString();
  // keep the list short: finished items older than a year go
  var cut = Date.now() - 365 * 864e5; l = l.filter(function (x) { return !x.done || new Date(x.doneAt).getTime() > cut; });
  return saveWant(l).then(function () { return w; });
}

// Labels: every category, subcategory and tag you used, and every Wealth account, with the label it counts under
function labelsHTML(ov) {
  var seen = {}, tags = {}, r = roles();
  txs().forEach(function (tx) {
    if (tx.type === 'income') return;
    seen['c:' + tx.category] = 1; if (tx.subcategory) seen['s:' + tx.category + '›' + tx.subcategory] = 1;
    tagsOf(tx).forEach(function (t) { tags['t:' + t.toLowerCase()] = 1; });
  });
  function sel(key, list, cur, def) {
    return '<select data-bhlabel="' + esc(key) + '" aria-label="Label">' + (def ? '<option value="">' + esc(def) + '</option>' : '') +
      list.map(function (x) { return '<option value="' + x[0] + '"' + (cur === x[0] ? ' selected' : '') + '>' + esc(x[1]) + '</option>'; }).join('') + '</select>';
  }
  var flowNames = {}; FLOW.forEach(function (x) { flowNames[x[0]] = x[1]; });
  var keys = Object.keys(seen).sort(function (a, b) { return a.slice(2).localeCompare(b.slice(2)); });
  var h = '<details class="card bh-card bh-labels"' + (UI.bhLabels ? ' open' : '') + ' data-act="bhlabels"><summary><h3 style="display:inline">Labels</h3> <span class="soon">what counts where</span></summary>' +
    '<p class="soon">A tag wins over a subcategory, a subcategory over its category. Changes count straight away.</p><div class="bh-lab">';
  keys.forEach(function (k) {
    var isSub = k.indexOf('s:') === 0, cat = k.slice(2).split('›')[0], sub = isSub ? k.slice(2).split('›')[1] : '';
    var def = isSub ? (ov['c:' + cat] || defaultFlow({ category:cat, subcategory:sub, type:'expense' }, r)) : defaultFlow({ category:cat, subcategory:'', type:'expense' }, r);
    h += '<label class="' + (isSub ? 'sub' : '') + '"><span>' + esc(isSub ? sub : cat) + '</span>' + sel(k, FLOW, ov[k] || '', 'as ' + (isSub ? 'category' : 'usual') + ' (' + flowNames[def] + ')') + '</label>';
  });
  var tk = Object.keys(tags).sort();
  if (tk.length) { h += '<div class="lbl">Tags</div>'; tk.forEach(function (k) { h += '<label><span>#' + esc(k.slice(2)) + '</span>' + sel(k, FLOW, ov[k] || '', 'follow the category') + '</label>'; }); }
  h += '<div class="lbl">Wealth accounts</div>';
  accounts().forEach(function (e) { var d = riskLabel(e, {}); h += '<label><span>' + esc(e.name) + '</span>' + sel('a:' + e.id, RISK, ov['a:' + e.id] || '', 'usual (' + RISK.filter(function (x) { return x[0] === d; })[0][1] + ')') + '</label>'; });
  return h + '</div></details>';
}
function saveLabel(key, value) {
  var ov = overrides(); if (value) ov[key] = value; else delete ov[key];
  return saveSetting('behaviour_labels', JSON.stringify(ov));
}

// one line for the Dashboard link
function behaviourLine() {
  try { var h = capHistory(), n = h[h.length - 1]; return 'collectibles ' + chf0(n.f.specNet) + ' of ' + chf0(n.cap) + ' · ' + n.pct + '%'; } catch (e) { return 'where your money goes'; }
}
function labelsCardHTML() { return labelsHTML(overrides()); }   // Settings › Labels (moved from Behaviour, 26.12.2026)
export { overrides as bhOverrides, labelsCardHTML, dailyModel, etfShare, quickSave, readForm as readBhForm, saleRow, wantPark, wantDone, wantList, behaviourLine, CAP, WEALTH_CAP, THREEA_MAX, flowLabel, defaultFlow, riskLabel, flowsFor, riskNow, capHistory, threeA, behaviourModel, behaviourHTML, saveLabel };

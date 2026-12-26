// FlowFin · Charts (Chart.js), drawn after fonts load.
// Shared settings and state (DATA, UI, _cache, CATEGORIES …) are globals from js/config.js.
import { $, calcTotals, daysBetween, inPeriod, isInfra, isSalary, lsGet, lsSet, pd, periodAt, periodLabel, roles, today, txs, ymd } from './core.js';
import { sumBy, sw0 } from './dashboard.js';
import { behaviourModel } from './behaviour.js';

// ─── Charts (drawn after fonts load, so axis labels are measured correctly) ─
function chartColors() {
  var css = getComputedStyle(document.documentElement);
  var g = function (n) { return css.getPropertyValue(n).trim(); };
  return { ink:g('--ink'), muted:g('--muted'), faint:g('--faint'), rule:g('--rule'), signal:g('--signal'), good:g('--good'), paper:g('--paper') };
}
// ─── one range for the period charts (Saved per period, Trends, Per period): 1y · 2y · All (16.12.2026) ─
var HIST_KEY = 'ff_hist_range';
function histRange() { var v = UI.histR || lsGet(HIST_KEY) || 'all'; return v === '1y' || v === '2y' ? v : 'all'; }
function setHistRange(v) { UI.histR = v; lsSet(HIST_KEY, v); }
// how many periods to show, ending at period offset `last` (included); All = back to your first transaction
function histCount(last) {
  var r = histRange(); if (r === '1y') return 12; if (r === '2y') return 24;
  var first = txs().reduce(function (m, t) { var d = String(t.date || '').slice(0, 10); return /^\d{4}-\d\d-\d\d$/.test(d) && (!m || d < m) ? d : m; }, '');
  if (!first) return 12; var f = pd(first), n = 1; while (n < 120 && periodAt(last - n).end >= f) n++; return Math.max(n, 3);
}
function histSegHTML() {
  var r = histRange();
  return '<div class="histseg"><span class="seg3" role="radiogroup" aria-label="How far back">' + [['1y', '1y'], ['2y', '2y'], ['all', 'All']].map(function (x) {
    return '<button type="button" role="radio" aria-checked="' + (r === x[0]) + '" class="' + (r === x[0] ? 'on' : '') + '" data-act="histr" data-v="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</span></div>';
}
// x-axis labels for many periods: every 3rd period, the year underneath the first label of each year; up to 13 periods: all, as before
function histTicks(starts, short) {
  var n = starts.length, lastShown = -9, lastYear = '', out = [];
  starts.forEach(function (d, i) {
    var mon = d.toLocaleDateString('en-GB', { month:'short' }), y = String(d.getFullYear());
    if (n <= 13) { out.push(short ? short[i] : mon); return; }
    var show = (i % 3 === 0 && i - lastShown >= 3) || (i === n - 1 && i - lastShown >= 2);
    if (!show) { out.push(''); return; }
    lastShown = i; out.push(y !== lastYear ? [mon, y] : mon); lastYear = y;
  });
  return out;
}
// Net saved per period, as far back as the range says, against the free-cash target
// The salary arrives in full early in a period, the spending comes day by day: a period still running is shown at what
// it should end at. Still to come = what is already scheduled, or your usual day-to-day spending (personal and
// collectibles, last 3 finished periods) for the days left, whichever is more. (23.12.2026)
function restOfPeriod(p, t, list) {
  var dd = function (tx) { return tx.category === 'Personal Cash' || tx.category === 'Collectibles'; };
  var sign = function (tx) { return tx.type === 'refund' ? -1 : tx.type === 'expense' ? 1 : 0; };
  var sched = sumBy(list, function (tx) { return pd(tx.date) > t && tx.type === 'expense' ? +tx.amount || 0 : 0; });
  var schedDD = sumBy(list, function (tx) { return pd(tx.date) > t && dd(tx) ? sign(tx) * (+tx.amount || 0) : 0; });
  var spent = 0, days = 0;
  for (var k = 1; k <= 3; k++) {
    var q = periodAt(UI.periodOffset - k); days += daysBetween(q.start, q.end) + 1;
    spent += sumBy(txs().filter(function (tx) { return inPeriod(tx, q) && dd(tx); }), function (tx) { return sign(tx) * (+tx.amount || 0); });
  }
  var usual = days ? Math.max(0, spent) / days * daysBetween(t, p.end) : 0;
  return sched - schedDD + Math.max(schedDD, usual);
}
// diagonal stripes for money given to you (a canvas pattern; plain grey if the canvas can't make one)
function hatch(C) {
  try { var c = document.createElement('canvas'); c.width = c.height = 6; var g = c.getContext('2d'); g.fillStyle = C.paper || '#fff'; g.fillRect(0, 0, 6, 6);
    g.strokeStyle = C.faint; g.lineWidth = 1.6; g.beginPath(); g.moveTo(0, 6); g.lineTo(6, 0); g.moveTo(-1, 1); g.lineTo(1, -1); g.moveTo(5, 7); g.lineTo(7, 5); g.stroke(); return g.createPattern(c, 'repeat'); } catch (e) { return C.faint; }
}
function netSavingsData() {
  var r = roles(), totalPct = sumBy(DATA.FundAllocation || [], function (f) { return +f.pct; }), out = [];
  for (var i = histCount(UI.periodOffset) - 1; i >= 0; i--) {
    var off = UI.periodOffset - i, p = periodAt(off), t = today();
    var cutoff = p.end < t ? p.end : t;
    var list = txs().filter(function (tx) { return inPeriod(tx, p); });
    var T = calcTotals(list, cutoff, 0, 0);
    if (!(T.income > 0 || T.expenses > 0)) continue;
    var sal = sumBy(list, function (tx) { return isSalary(tx, r) && pd(tx.date) <= cutoff ? +tx.amount : 0; });
    var inf = sumBy(list, function (tx) { return isInfra(tx, r) && pd(tx.date) <= cutoff ? +tx.amount : 0; });
    var free = sal > 0 ? Math.max(0, sal - inf) : BENCHMARK_SALARY - BENCHMARK_INFRA;
    var rest = p.end > t && p.start <= t ? restOfPeriod(p, t, list) : 0, sofar = T.netSaved;
    out.push({ start:p.start, label:p.start.toLocaleDateString('en-GB', { month:'short' }), range:periodLabel(p), net:T.netSaved - rest, sofar:sofar, rest:rest, inv:Math.max(0, (T.financialInvesting || 0) + (T.threeA || 0)), gift:sumBy(list, function (tx) { return tx.type === 'income' && YEARLY_CATS[tx.category] && pd(tx.date) <= cutoff ? +tx.amount || 0 : 0; }), target:Math.round(free * (totalPct > 0 ? totalPct / 100 : 0.2)), current:off === 0 });
  }
  return out;
}
function netSavingsChart() {
  var el = $('chNet'); if (!el || !window.Chart || CHARTS.net) return;
  if (!el.closest('details[open]')) return;          // drawn when its section is opened
  var d = netSavingsData(), C = chartColors(), pot = null;
  // on Wealth: the money for ideas, carried from period to period, as a dashed line (26.12.2026)
  if (UI.page === 'wealth') { try { var H = behaviourModel().availHist || [], byS = {}; H.forEach(function (h) { byS[ymd(h.p.start)] = h.carried; });
    pot = d.map(function (x) { var v = byS[ymd(x.start)]; return v === undefined ? null : +v.toFixed(2); }); if (!pot.some(function (v) { return v !== null; })) pot = null; } catch (e) { pot = null; } }
  var tk = histTicks(d.map(function (x) { return x.start; }), d.map(function (x) { return x.label; }));
  CHARTS.net = new Chart(el, {
    data:{ labels:d.map(function (x) { return x.label; }), datasets:[
      // green: moved into investing or 3a; hatched: money given to you; then what stayed as cash (red when negative) (23.12.2026)
      { type:'bar', label:'Invested', stack:'s', data:d.map(function (x) { return +x.inv.toFixed(2); }),
        backgroundColor:d.map(function (x) { return x.current ? 'color-mix(in srgb, ' + C.good + ' 55%, transparent)' : C.good; }), borderRadius:0, maxBarThickness:42 },
      { type:'bar', label:'Gift money', stack:'s', data:d.map(function (x) { return +x.gift.toFixed(2); }), backgroundColor:hatch(C), borderColor:C.faint, borderWidth:0.6, borderRadius:0, maxBarThickness:42 },
      { type:'bar', label:'Cash kept', stack:'s', data:d.map(function (x) { return +(x.net - x.inv - x.gift).toFixed(2); }),
        backgroundColor:d.map(function (x) { return x.net - x.inv - x.gift < 0 ? C.signal : (x.current ? C.faint : C.ink); }), borderRadius:0, maxBarThickness:42 }
    ].concat(pot ? [{ type:'line', label:'Money for ideas', stack:'pot', data:pot, borderColor:C.signal, borderWidth:1.4, borderDash:[4, 3], pointRadius:0, spanGaps:false, tension:0 }] : [])},
    options:{ responsive:true, maintainAspectRatio:false, layout:{ padding:{ left:4 } },
      plugins:{ legend:{ display:false }, tooltip:{ backgroundColor:C.ink, cornerRadius:0, titleFont:{ family:'IBM Plex Mono' }, bodyFont:{ family:'IBM Plex Mono' },
        callbacks:{ title:function (it) { return d[it[0].dataIndex].range; }, label:function (c) { var x = d[c.dataIndex]; if (c.datasetIndex === 3) return 'Money for ideas: ' + sw0(c.raw); return c.datasetIndex === 0 ? 'Invested: ' + sw0(x.inv) : c.datasetIndex === 1 ? 'Gift money: ' + sw0(x.gift) : 'Cash kept: ' + sw0(x.net - x.inv - x.gift); },
          footer:function (it) { var x = d[it[0].dataIndex]; var o = x.rest ? ['Expected by the end: ' + sw0(x.net), 'So far: ' + sw0(x.sofar) + ' · still to come: ' + sw0(x.rest)] : ['Saved: ' + sw0(x.net)];
            if (x.gift > 0.5) o.push('Without gift money: ' + sw0(x.net - x.gift)); return o; } }, filter:function (it) { var x = d[it.dataIndex]; return it.datasetIndex >= 2 || (it.datasetIndex === 0 ? x.inv : x.gift) > 0.5; } } },
      scales:{
        x:{ stacked:true, ticks:{ color:C.muted, font:{ family:'IBM Plex Mono', size:11 }, autoSkip:false, maxRotation:0, callback:function (v, i) { return tk[i]; } }, grid:{ display:false }, border:{ color:C.ink } },
        y:{ stacked:true, ticks:{ color:C.muted, font:{ family:'IBM Plex Mono', size:11 }, callback:function (v) { return sw0(v); } },
            grid:{ color:function (c) { return c.tick.value === 0 ? C.ink : C.rule; } }, border:{ display:false } }
      } }
  });
}

export { chartColors, netSavingsData, netSavingsChart, histRange, setHistRange, histCount, histSegHTML, histTicks };

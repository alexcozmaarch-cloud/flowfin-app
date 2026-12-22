// FlowFin · Ideas track record: what 100 / 1,000 / 10,000 CHF would be worth if put in the day the ideas started and
// every call followed on paper (each idea at the % of its latest call, the world fund for the rest), against the world
// fund alone. Approved 16.12.2026 (mockup "Ideas track record"); stacked look as agreed 4.12.2026.
// Everything comes from the ideas' calls and the daily prices the Ideas page already loads; nothing is saved.
import { esc, lsGet, pd } from './core.js';
import { sw0 } from './dashboard.js';
import { closeOn, fxOn } from './holdings.js';

var FEE = 0.001;   // per paper trade, both legs: about IBKR's commission plus FX on small amounts
var COLS = ['var(--ink)', 'var(--s2)', 'var(--signal)', 'var(--s4)', 'var(--s1)', 'var(--s3)', 'var(--s5)'];
var VIEW = null;

function dm(d) { var x = pd(d); return x.getDate() + '.' + (x.getMonth() + 1) + '.'; }
function pc(v) { return (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1) + '%'; }
// sign follows the shown number, so −0.04 shows 0.0 and not −0.0 (Alcon, 22.12.2026)
function sg(v, dec) { var a = Math.abs(v), t = dec ? a.toFixed(dec) : sw0(a); return (+t.replace(/[^0-9.]/g, '') === 0 ? '' : v >= 0 ? '+' : '−') + t; }
// price in CHF on a day (last close on or before it); null if there's no price or no exchange rate
function chf(sym, d) { var c = closeOn(sym, d); if (!c) return null; var fx = fxOn(c.ccy, d); return fx ? c.v * fx : null; }

// the % an idea had for trading on day d: its latest call made BEFORE that day (a Friday-evening call trades on Monday)
function calls(i) {
  var ev = (i.views || []).map(function (v) { return { d:v.date, r:v.verdict, p:v.pct }; }).concat((i.checks || []).map(function (c) { return { d:c.date, r:c.verdict, p:c.pct }; }));
  ev.sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : 0; });
  var prev = 0;
  return ev.map(function (e) { var p = e.p === null || e.p === undefined ? (e.r === 'small' || e.r === 'core' ? prev : 0) : +e.p || 0; prev = p; return { d:e.d, r:e.r, p:p }; });
}
// the latest call made BEFORE day d (index into cl), -1 if none yet
function callBefore(cl, d) { var k = -1; while (k + 1 < cl.length && cl[k + 1].d < d) k++; return k; }

function model(list, coreSym, latest) {
  var start = list.reduce(function (a, i) { return !a || i.date < a ? i.date : a; }, '');
  if (!start || !coreSym || !closeOn(coreSym)) return null;
  // trading days from the start: the world fund's own price list
  var days = [], all = (function () { try { return JSON.parse(lsGet('ff_prices_v1') || '{}')[coreSym].dates || []; } catch (e) { return []; } })();
  all.forEach(function (d) { if (d >= start) days.push(d); });
  if (days.length < 2) return null;
  var A = list.map(function (i) {
    var cl = calls(i), ever = cl.some(function (c) { return c.p > 0 && c.r !== 'hold'; });
    var priced = !!(i.ticker && chf(i.ticker, days[days.length - 1]) && chf(i.ticker, i.date >= days[0] ? i.date : days[0]));
    return { i:i, cl:cl, ever:ever, priced:priced, u:0, pnl:0, v:[], first:'' };
  });
  var inPlan = A.filter(function (a) { return a.ever && a.priced; }), noPx = A.filter(function (a) { return a.ever && !a.priced; });
  var V = 1, cu = 0, cpnl = 0, mix = [], world = [], w0 = chf(coreSym, days[0]), trades = 0, fees = 0;
  inPlan.forEach(function (a) { a.at = -1; });
  days.forEach(function (d, t) {
    var pcore = chf(coreSym, d);
    // move the day's prices
    if (t > 0) {
      inPlan.forEach(function (a) { var p = chf(a.i.ticker, d), q = chf(a.i.ticker, days[t - 1]); if (p && q && a.u) a.pnl += a.u * (p - q); });
      var qc = chf(coreSym, days[t - 1]); if (qc) cpnl += cu * (pcore - qc);
    }
    if (t === 0) cu = 1 / pcore;   // day one: everything in the world fund
    V = cu * pcore + inPlan.reduce(function (s, a) { var p = chf(a.i.ticker, d); return s + (p ? a.u * p : 0); }, 0);
    // a new call trades only that idea, against the world fund (16.12.2026):
    //   a % (small/core) → buy or sell to that share of the mix; hold → keep the shares, its value moves with the price;
    //   sell, watch or pass → sell it all
    inPlan.forEach(function (a) {
      var k = callBefore(a.cl, d); if (k === a.at) return; a.at = k; if (k < 0) return;
      var c = a.cl[k], p = chf(a.i.ticker, d); if (!p || c.r === 'hold') return;
      var now = a.u * p, want = (c.r === 'sell' || c.r === 'watch' || c.r === 'pass') ? 0 : V * c.p / 100, move = want - now;
      if (Math.abs(move) < 1e-9) return;
      var fee = Math.abs(move) * FEE * 2;   // both legs: the idea and the world fund
      a.u = want / p; cu -= (move + fee) / pcore; fees += fee; trades++;
      if (want > 0 && !a.first) a.first = d;
    });
    V = cu * pcore + inPlan.reduce(function (s, a) { var p = chf(a.i.ticker, d); return s + (p ? a.u * p : 0); }, 0);
    inPlan.forEach(function (a) { var p = chf(a.i.ticker, d); a.v.push(p ? a.u * p : 0); });
    mix.push(V); world.push(pcore / w0);
  });
  var end = days[days.length - 1];
  var notTaken = A.filter(function (a) { return !a.ever && a.i.ticker; }).map(function (a) {
    var from = a.i.date > days[0] ? a.i.date : days[0], p0 = chf(a.i.ticker, from), p1 = chf(a.i.ticker, end), l = latest(a.i);
    return p0 && p1 ? { n:a.i.name, r:l ? l.verdict : 'watch', chg:(p1 / p0 - 1) * 100, d:a.i.date } : null;
  }).filter(Boolean).sort(function (a, b) { return b.chg - a.chg; });
  inPlan.forEach(function (a) { var l = latest(a.i); a.now = l && l.pct > 0 && l.verdict !== 'hold' ? +l.pct : 0; a.r = l ? l.verdict : ''; a.held = a.v[a.v.length - 1] > 1e-9; var p0 = chf(a.i.ticker, a.first), p1 = chf(a.i.ticker, end); a.chg = p0 && p1 ? (p1 / p0 - 1) * 100 : null; });
  inPlan.sort(function (a, b) { return b.now - a.now || (a.first < b.first ? -1 : 1); });
  return { days:days, mix:mix, world:world, A:inPlan, noPx:noPx, notTaken:notTaken, cpnl:cpnl, cnow:cu * chf(coreSym, end), trades:trades, fees:fees, start:days[0] };
}

function trackHTML(list, coreSym, coreName, latest) {
  var M = model(list, coreSym, latest);
  if (!M) return '';
  var amt = UI.trkAmt || 1000, n = M.days.length, m1 = M.mix[n - 1], w1 = M.world[n - 1], diff = (m1 - w1) * amt;
  var shown = M.A.filter(function (a) { return a.v.some(function (v) { return v > 0; }); });
  shown.forEach(function (a, k) { a.c = COLS[(k + 1) % COLS.length]; });
  var h = '<section class="card wo-card tr-card"><h3>Track record<span class="r"><span class="seg2" role="radiogroup" aria-label="Starting amount">' + [100, 1000, 10000].map(function (v) {
      return '<button role="radio" aria-checked="' + (v === amt) + '" class="' + (v === amt ? 'on' : '') + '" data-act="trkamt" data-v="' + v + '">' + sw0(v) + '</button>'; }).join('') + '</span></span></h3>' +
    '<p class="soon" style="margin:0">' + sw0(amt) + ' CHF put in on ' + esc(dm(M.start)) + ' (the first idea), every call followed on paper since: each idea at its %, ' + esc(coreName) + ' for the rest.</p>' +
    '<div class="wo-hero"><div><b class="num big">' + sw0(m1 * amt) + '</b><span>your advised mix · <span class="' + (m1 >= 1 ? 'pos' : 'neg') + '">' + pc((m1 - 1) * 100) + '</span></span></div>' +
    '<div><b class="num">' + sw0(w1 * amt) + '</b><span>world fund alone · <span class="' + (w1 >= 1 ? 'pos' : 'neg') + '">' + pc((w1 - 1) * 100) + '</span></span></div>' +
    '<div><b class="num ' + (diff >= 0 ? 'pos' : 'neg') + '">' + sg(diff, amt < 1000 ? 1 : 0) + '</b><span>what the ideas added, CHF</span></div>' +
    '<div><b class="num">' + M.trades + '</b><span>paper trades · fees ' + (M.fees * amt).toFixed(amt < 1000 ? 2 : 1) + '</span></div></div>' +
    '<div class="wo-keys"><span><svg width="22" height="10" aria-hidden="true"><line x1="0" x2="22" y1="5" y2="5" stroke="var(--ink)" stroke-width="2.4"/></svg>Your advised mix</span>' +
      '<span><svg width="22" height="10" aria-hidden="true"><line x1="0" x2="22" y1="5" y2="5" stroke="var(--ink)" stroke-width="1.6" stroke-dasharray="2 3"/></svg>World fund alone</span></div>' +
    '<div class="wo-chart">' + lineSVG(M, amt) + '</div><div class="wo-ro" id="trRo">' + readout(M, amt, n - 1) + '</div>';
  if (shown.length) {
    var tot = shown.reduce(function (s, a) { return s + a.v[n - 1]; }, 0);
    h += '<div class="lbl">Inside the ideas · ' + sw0(tot * amt) + ' CHF now</div>' +
      '<div class="wo-keys">' + shown.slice().reverse().map(function (a) { return '<span><i style="background:' + a.c + ';opacity:.65"></i>' + esc(a.i.name) + ' <b class="num">' + sw0(a.v[n - 1] * amt) + '</b></span>'; }).join('') + '</div>' +
      '<div class="wo-chart">' + stackSVG(M, shown, amt) + '</div>';
  }
  h += '<div class="lbl">Each call</div><div class="tablewrap"><table class="tx-t tr-t"><thead><tr><th>Idea</th><th>Now</th><th>Since</th><th class="r">Return</th><th class="r">Added, CHF</th></tr></thead><tbody>' +
    M.A.map(function (a) { return '<tr><td>' + esc(a.i.name) + '</td><td>' + (a.r === 'hold' && a.held ? 'hold' : a.now ? a.now + '%' : esc(a.r || 'watch') + ' 0%') + '</td><td class="num">' + esc(dm(a.first || M.start)) + '</td><td class="r num ' + (a.chg >= 0 ? 'pos' : 'neg') + '">' + (a.chg === null ? '–' : pc(a.chg)) + '</td><td class="r num ' + (a.pnl >= 0 ? 'pos' : 'neg') + '">' + sg(a.pnl * amt, 1) + '</td></tr>'; }).join('') +
    '<tr><td><b>' + esc(coreName.charAt(0).toUpperCase() + coreName.split(' (')[0].slice(1)) + '</b></td><td>the rest</td><td class="num">' + esc(dm(M.start)) + '</td><td class="r num ' + (w1 >= 1 ? 'pos' : 'neg') + '">' + pc((w1 - 1) * 100) + '</td><td class="r num ' + (M.cpnl >= 0 ? 'pos' : 'neg') + '">' + sg(M.cpnl * amt, 1) + '</td></tr></tbody></table></div>';
  if (M.notTaken.length) h += '<p class="soon"><b>Calls not taken</b> (watch or pass, since you added them): ' + M.notTaken.slice(0, 12).map(function (x) { return esc(x.n) + ' <span class="num ' + (x.chg >= 0 ? 'pos' : 'neg') + '">' + pc(x.chg) + '</span>'; }).join(' · ') + (M.notTaken.length > 12 ? ' · +' + (M.notTaken.length - 12) + ' more' : '') + '</p>';
  h += '<p class="soon">In CHF, so the dollar’s moves count. A call made on a day trades at the next day’s close: a % buys or sells to that share, hold keeps the shares as they are, sell or watch sells them; each change pays about 0.1% on what moves. ' +
    (M.noPx.length ? 'No prices for ' + M.noPx.map(function (a) { return esc(a.i.name); }).join(', ') + ': counted as the world fund. ' : '') + 'Tap the chart to read a day.</p></section>';
  VIEW = { M:M, amt:amt };
  return h;
}

var GW = 760, GR = 52, GT = 14;
function xs(n) { var PW = GW - GR; return function (i) { return n > 1 ? i / (n - 1) * PW : 0; }; }
function steps(lo, hi) { var r = hi - lo, st = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].filter(function (s) { return r / s <= 5; })[0] || 10000; return st; }
function axis(y, lo, hi, st, PW) {
  var g = '';
  for (var v = Math.ceil(lo / st) * st; v <= hi + 1e-9; v += st) g += '<line x1="0" x2="' + PW + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '" stroke="var(--rule)"/><text x="' + (PW + 6) + '" y="' + (y(v) + 3.5).toFixed(1) + '" class="t">' + sw0(v) + '</text>';
  return g;
}
function dates(M, x, B) {
  var n = M.days.length, g = '<text x="0" y="' + (B + 16) + '" class="t">' + esc(dm(M.days[0])) + '</text><text x="' + x(n - 1).toFixed(1) + '" y="' + (B + 16) + '" text-anchor="end" class="t">' + esc(dm(M.days[n - 1])) + '</text>';
  M.days.forEach(function (d, i) { if (i > 0 && d.slice(0, 7) !== M.days[i - 1].slice(0, 7)) { g += '<line x1="' + x(i).toFixed(1) + '" x2="' + x(i).toFixed(1) + '" y1="' + GT + '" y2="' + (B + 4) + '" stroke="var(--rule)"/>'; if (x(i) > 60 && x(n - 1) - x(i) > 60) g += '<text x="' + (x(i) + 4).toFixed(1) + '" y="' + (B + 16) + '" class="t">' + pd(d).toLocaleDateString('en-GB', { month:'short' }) + '</text>'; } });
  return g;
}
function lineSVG(M, amt) {
  var n = M.days.length, B = 220, PW = GW - GR, x = xs(n), vals = M.mix.concat(M.world).map(function (v) { return v * amt; });
  var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), pad = Math.max((hi - lo) * 0.12, amt * 0.004); lo -= pad; hi += pad;
  var st = steps(lo, hi), y = function (v) { return B - (v - lo) / (hi - lo) * (B - GT); };
  var g = axis(y, lo, hi, st, PW) + dates(M, x, B);
  if (amt >= lo && amt <= hi) g += '<line x1="0" x2="' + PW + '" y1="' + y(amt).toFixed(1) + '" y2="' + y(amt).toFixed(1) + '" stroke="var(--muted)" stroke-dasharray="1 3"/>';
  var pl = function (a, w, dash) { return '<polyline points="' + a.map(function (v, i) { return x(i).toFixed(1) + ',' + y(v * amt).toFixed(1); }).join(' ') + '" fill="none" stroke="var(--ink)" stroke-width="' + w + '"' + (dash ? ' stroke-dasharray="' + dash + '"' : '') + '/>'; };
  g += pl(M.world, 1.6, '2 3') + pl(M.mix, 2.4);
  g += '<circle cx="' + x(n - 1).toFixed(1) + '" cy="' + y(M.mix[n - 1] * amt).toFixed(1) + '" r="3.5" fill="var(--ink)"/>';
  return '<svg id="trSvg" viewBox="0 0 ' + GW + ' ' + (B + 22) + '" role="img" aria-label="Value of ' + sw0(amt) + ' CHF since ' + esc(dm(M.start)) + ': advised mix against the world fund alone">' + g + '<line id="trCross" x1="-10" x2="-10" y1="' + GT + '" y2="' + B + '" stroke="var(--muted)" stroke-dasharray="2 2"/></svg>';
}
function stackSVG(M, shown, amt) {
  var n = M.days.length, B = 180, PW = GW - GR, x = xs(n);
  var tops = M.days.map(function (_, t) { return shown.reduce(function (s, a) { return s + a.v[t]; }, 0) * amt; });
  var hi = Math.max.apply(null, tops.concat([amt * 0.01])) * 1.08, st = steps(0, hi), y = function (v) { return B - v / hi * (B - GT); };
  var g = axis(y, 0, hi, st, PW) + dates(M, x, B), base = M.days.map(function () { return 0; });
  shown.forEach(function (a) {
    var up = base.map(function (b0, t) { return b0 + a.v[t] * amt; });
    var pts = up.map(function (u, t) { return x(t).toFixed(1) + ',' + y(u).toFixed(1); }).concat(base.slice().reverse().map(function (b0, j) { return x(n - 1 - j).toFixed(1) + ',' + y(b0).toFixed(1); }));
    g += '<polygon points="' + pts.join(' ') + '" fill="' + a.c + '" fill-opacity=".5" stroke="' + a.c + '" stroke-opacity=".7" stroke-width=".75"><title>' + esc(a.i.name) + '</title></polygon>';   // the same stacked look everywhere (4.12.2026)
    base = up;
  });
  g += '<line x1="0" x2="' + PW + '" y1="' + y(0).toFixed(1) + '" y2="' + y(0).toFixed(1) + '" stroke="var(--ink)"/>';
  return '<svg viewBox="0 0 ' + GW + ' ' + (B + 22) + '" role="img" aria-label="CHF in each idea over time, stacked">' + g + '</svg>';
}
function readout(M, amt, i) {
  var m = M.mix[i] * amt, w = M.world[i] * amt, d = m - w;
  return '<b>' + esc(pd(M.days[i]).toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric' })) + '</b><span>mix</span> ' + sw0(m) + ' <span>world alone</span> ' + sw0(w) + ' <span>difference</span> <span class="' + (d >= 0 ? 'pos' : 'neg') + '">' + sg(d, amt < 1000 ? 1 : 0) + '</span>';
}
function wireTrack() {
  var s = document.getElementById('trSvg'); if (!s || !VIEW || s._wired) return; s._wired = true;
  function at(ev) {
    var r = s.getBoundingClientRect(), n = VIEW.M.days.length, PW = GW - GR, xx = (ev.clientX - r.left) / r.width * GW;
    var i = Math.max(0, Math.min(n - 1, Math.round(xx / PW * (n - 1)))), cx = xs(n)(i), c = document.getElementById('trCross');
    if (c) { c.setAttribute('x1', cx); c.setAttribute('x2', cx); }
    var ro = document.getElementById('trRo'); if (ro) ro.innerHTML = readout(VIEW.M, VIEW.amt, i);
  }
  s.addEventListener('pointermove', at); s.addEventListener('pointerdown', at);
}

export { trackHTML, wireTrack, model as trackModel };

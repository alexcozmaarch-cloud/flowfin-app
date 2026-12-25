// FlowFin · Ideas: investing ideas you hear about, tracked from the day you mention them (approved 24.11.2026).
// Each idea is one Settings row (key idea_<id>, JSON) so nothing needs a new tab in the Sheet:
//   { id, name, ticker, date, source, views:[{ date, verdict, text }] }
// Prices come from your Apps Script (API 5), which asks Yahoo Finance; they're kept on this phone for 12 hours.
// Claude's views arrive as a paste code "FFIDEA:<base64 JSON>" written in the chat.
import { deleteMany, post, saveRow } from './api.js';
import { marketsSave } from './markets.js';
import { $, addDays, chf0, daysBetween, esc, fmtCHF, lsGet, lsSet, pd, periodFor, toast, today, ymd } from './core.js';
import { draw, topbar } from './nav.js';
import { saveSetting } from './settings.js';
import { setting, saveMany } from './transactions.js';
import { behaviourModel } from './behaviour.js';
import { capHTML, VIX, SPX, GAUGE_FROM } from './capitulation.js';
import { brokersHTML, sliceAdvice, mainBroker, stockCost, perBuyCost } from './brokers.js';
import { holdingsHTML, taxHTML, holdingSymbols, buysOf, positions, closeOn, fxOn } from './holdings.js';
import { ownedFor, sectorFor } from './exposure.js';
import { applySnapshots } from './snapimport.js';
import { trackHTML } from './trackrec.js';
import { importRows } from './jointacct.js';

var BENCH_DEFAULT = 'VWRL.SW';
var FXSYM = { USD:'USDCHF=X', EUR:'EURCHF=X', GBP:'GBPCHF=X', HKD:'HKDCHF=X', JPY:'JPYCHF=X', AUD:'AUDCHF=X' };   // Vanguard FTSE All-World, traded in CHF on SIX
// the yardsticks every idea is drawn and compared against (Yahoo symbols)
var BENCHES = [{ sym:null, label:'World', short:'world', dash:'' }, { sym:'^GSPC', label:'S&P 500', short:'S&P', dash:'6 4' }, { sym:'^SSMI', label:'SMI', short:'SMI', dash:'2 3' }];
var CORR_DAYS = 250;   // about one year of trading days for "moves with" 
var PX_KEY = 'ff_prices_v1', PX_TTL = 12 * 3600e3;
var VERDICTS = { pass:['pass', 'neg'], watch:['watch', ''], small:['worth a small position', 'pos'], core:['worth a core position', 'pos'],
  hold:['hold: keep it, don’t add', ''], sell:['sell', 'neg'] };   // hold and sell are for what you own (16.12.2026)
var LOADING = {};

function ideas() {
  return (DATA.Settings || []).filter(function (r) { return /^idea_/.test(r.key || ''); }).map(function (r) {
    try { var o = JSON.parse(r.value); o._sid = r.id; o._key = r.key; return o; } catch (e) { return null; }
  }).filter(Boolean).sort(function (a, b) { return a.date < b.date ? 1 : -1; });
}
function bench() { var b = ((DATA.Settings || []).filter(function (r) { return r.key === 'idea_benchmark_sym'; })[0] || {}).value; return String(b || BENCH_DEFAULT).toUpperCase(); }
// Several mentions of the same idea (same ticker) share one record and one chart; each reads on its own. Agreed 26.11.2026.
function mentions(i) {
  var m = (i.mentions && i.mentions.length ? i.mentions.slice() : [{ date:i.date, source:i.source || '' }]);
  if (!m.some(function (x) { return x.date === i.date; })) m.push({ date:i.date, source:i.source || '' });
  return m.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
}
function addMention(i, date, source) {   // true if it's a new mention
  if (!date) return false;
  var m = mentions(i), same = m.filter(function (x) { return x.date === date && (x.source || '') === (source || ''); })[0];
  if (same) return false;
  // a first mention recorded without a source picks up this one's instead of adding a second
  var blank = m.filter(function (x) { return x.date === date && !x.source; })[0]; if (blank && source) { blank.source = source; i.mentions = m; return false; }
  m.push({ date:date, source:source || '' }); i.mentions = m.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  if (date < i.date) { i.date = date; i.source = source || i.source; }
  return true;
}
// ─── who's behind an idea, and what they did (approved 30.11.2026, mockup "FlowFin Ideas Triggers") ───
var INVESTORS = [{ k:'buffett', n:'Buffett', re:/buffett|berkshire/i }, { k:'ackman', n:'Ackman', re:/ackman|pershing/i }, { k:'gerstner', n:'Gerstner', re:/gerstner|altimeter/i },
  { k:'pabrai', n:'Pabrai', re:/pabrai|dalal/i }, { k:'burry', n:'Burry', re:/burry|cassandra|scion/i },
  { k:'cembalest', n:'Cembalest', re:/cembalest/i }];   // JPMorgan, added 3.12.2026
function investorOf(src) { for (var k = 0; k < INVESTORS.length; k++) if (INVESTORS[k].re.test(src || '')) return INVESTORS[k]; return null; }
var UPS = { new:1, up:1, long:1 }, DOWNS = { down:1, out:1, bear:1 };
function setMove(i, date, source, m) {   // m = { act:'new|up|down|out|hold|none|bear', note:'+25%' }
  var M = mentions(i), x = M.filter(function (y) { return y.date === date && (y.source || '') === (source || ''); })[0];
  if (!x) { addMention(i, date, source); M = mentions(i); x = M.filter(function (y) { return y.date === date && (y.source || '') === (source || ''); })[0]; }
  if (x) { x.act = m.act || ''; x.note = m.note || ''; i.mentions = M; }
}
// chips for an idea: one per investor (their latest move), plus "yours" when you or a colleague brought it
function backers(i) {
  var by = {}, mine = false;
  mentions(i).forEach(function (m) { var inv = investorOf(m.source); if (!inv) { mine = true; return; } by[inv.k] = { inv:inv, act:m.act || '', note:m.note || '', date:m.date }; });
  var list = Object.keys(by).map(function (k) { return by[k]; });
  return { list:list, mine:mine, split:list.some(function (b) { return UPS[b.act]; }) && list.some(function (b) { return DOWNS[b.act]; }) };
}
function chipsHTML(B) {
  if (!B.list.length && !B.mine) return '';
  var ar = { new:'new', up:'▲', long:'▲', down:'▼', out:'sold out', bear:'bearish', hold:'held', none:'no position' };
  return '<span class="id-inv">' + (B.mine ? '<i>yours</i>' : '') + B.list.map(function (b) {
    return '<i class="' + (UPS[b.act] ? 'bk-up' : DOWNS[b.act] ? 'bk-dn' : '') + '">' + esc(b.inv.n) + (b.act ? ' ' + esc(ar[b.act] || b.act) : '') + (b.note ? ' ' + esc(b.note) : '') + '</i>'; }).join('') + '</span>';
}
// ─── entry triggers: a price below/above, a date, or a condition in words ───
// stored on the idea as trigger = { k:'below|above|date|note', v, to:{ r, p }, why, by:'Claude|you', d }
function setTrigger(i, t, by) {
  if (by === 'Claude' && i.trigger && i.trigger.by === 'you') return;   // yours wins over the Friday check
  if (!t) { delete i.trigger; return; }
  i.trigger = { k:t.k || 'note', v:t.v === undefined ? '' : t.v, to:t.to || null, why:t.why || '', by:by || 'you', d:t.d || ymd(today()) };
}
function trigState(i) {
  var T = i.trigger; if (!T) return null;
  var o = { T:T, hit:false, close:0, txt:'' }, lastPx = null;
  if (T.k === 'below' || T.k === 'above') {
    var p = i.ticker ? px(i.ticker) : null; if (p && p.closes && p.closes.length) lastPx = p.closes[p.closes.length - 1];
    var lv = +T.v;
    if (lastPx === null || !(lv > 0)) { o.txt = (T.k === 'below' ? 'entry at or below ' : 'at or above ') + fmtP(lv) + ' · price…'; return o; }
    var d = T.k === 'below' ? (lastPx - lv) / lastPx * 100 : (lv - lastPx) / lastPx * 100;
    o.hit = d <= 0; o.close = o.hit ? 1 : Math.max(0, 1 - d / 25); o.dist = d; o.last = lastPx;
    o.txt = o.hit ? fmtP(lastPx) + (T.k === 'below' ? ' ≤ entry ' : ' ≥ ') + fmtP(lv) : fmtP(lastPx) + ' → ' + (T.k === 'below' ? 'entry ' : '') + fmtP(lv) + ' · ' + d.toFixed(0) + '% away';
  } else if (T.k === 'date') {
    var n = daysBetween(today(), pd(T.v));
    o.hit = n <= 0; o.close = o.hit ? 1 : Math.max(0, 1 - n / 60);
    o.txt = o.hit ? 'due ' + dm(T.v) + ' · time to look again' : dm(T.v) + ' · in ' + n + ' day' + (n === 1 ? '' : 's');
  } else o.txt = String(T.v || '');
  return o;
}
function toLabel(to) { return to ? (VERDICTS[to.r] ? (to.r === 'small' ? 'small' : VERDICTS[to.r][0]) : to.r) + (to.p ? ', ' + to.p + '%' : '') : ''; }
function trigHTML(i, S) {
  if (!S) return '<span class="id-trig none">no trigger · <button class="linkbtn" data-act="idtrigedit" data-id="' + esc(i.id) + '">add one</button></span>';
  return '<span class="id-trig' + (S.hit ? ' hit' : '') + '">' + (S.T.k !== 'note' ? '<span class="bar"><i style="width:' + Math.round(S.close * 100) + '%"></i></span>' : '') +
    '<b>' + esc(S.txt) + '</b>' + (S.T.why ? ' · ' + esc(S.T.why) : '') + (S.T.to ? ' · then ' + esc(toLabel(S.T.to)) : '') + '</span>';
}
function saveIdea(o) { var c = Object.assign({}, o); delete c._sid; delete c._key; return saveSetting('idea_' + o.id, JSON.stringify(c)); }

// ─── paste codes from the chat ─────────────────────────────────────────────
function decodeCode(text) {
  var m = /FFIDEA:([A-Za-z0-9+/=_-]+)/.exec(String(text || '').replace(/\s+/g, ''));
  if (!m) return null;
  try {
    var b64 = m[1].replace(/-/g, '+').replace(/_/g, '/'), bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var o = JSON.parse(new TextDecoder().decode(bytes));
    return { name:o.n || o.name || '', ticker:String(o.t || o.ticker || '').toUpperCase(), date:o.d || o.date || ymd(today()), source:o.s || o.source || '',
      view:(o.v || o.view) ? { date:(o.v || o.view).d || o.d || ymd(today()), verdict:(o.v || o.view).r || (o.v || o.view).verdict || 'watch', text:(o.v || o.view).x || (o.v || o.view).text || '', pct:(o.v || o.view).p === undefined ? null : +(o.v || o.view).p } : null };
  } catch (e) { return null; }
}
// a code for an idea you already have adds the new view on top; otherwise it's a new idea
function addFromCode(text) {
  var c = decodeCode(text); if (!c || !c.name) return Promise.reject(new Error('That doesn’t look like a code from Claude'));
  var have = ideas().filter(function (x) { return (c.ticker && x.ticker === c.ticker) || (!c.ticker && x.name.toLowerCase() === c.name.toLowerCase()); })[0];
  if (have) {
    have.views = have.views || []; addMention(have, c.date, c.source);
    if (c.view && !have.views.some(function (v) { return v.date === c.view.date && v.text === c.view.text; })) have.views.unshift(c.view);
    return saveIdea(have).then(function () { return { idea:have, added:false }; });
  }
  var o = { id:Date.now().toString(36), name:c.name, ticker:c.ticker, date:c.date, source:c.source, views:c.view ? [c.view] : [] };
  return saveIdea(o).then(function () { return { idea:o, added:true }; });
}
function addManual(f) {
  var tk = String(f.ticker || '').trim().toUpperCase(), have = tk && ideas().filter(function (x) { return x.ticker === tk; })[0];
  if (have) { addMention(have, f.date || ymd(today()), f.source || ''); return saveIdea(have).then(function () { return have; }); }
  var o = { id:Date.now().toString(36), name:f.name, ticker:String(f.ticker || '').trim().toUpperCase(), date:f.date || ymd(today()), source:f.source || '', views:[] };
  return saveIdea(o).then(function () { return o; });
}

// ─── prices ────────────────────────────────────────────────────────────────
function pxCache() { try { return JSON.parse(lsGet(PX_KEY) || '{}'); } catch (e) { return {}; } }
function px(sym) { var c = pxCache()[sym]; return c && c.dates ? c : null; }
function loadPrices(force) {
  if ((UI.api || 1) < 5) return Promise.resolve(false);
  var list = ideas(), syms = {}, from = '';
  list.forEach(function (i) { if (i.ticker) { syms[i.ticker] = 1; if (!from || i.date < from) from = i.date; } });
  var gaugeOn = (UI.api || 1) >= 7;   // the capitulation gauge needs the VIX and the S&P 500 with volume, back to 2019 for the backtest
  if (!Object.keys(syms).length && !gaugeOn && !holdingSymbols().syms.length) return Promise.resolve(false);
  benches().forEach(function (b) { syms[b.sym] = 1; });
  // exchange rates for the track record, which counts every idea in CHF (16.12.2026)
  var cc = pxCache(); Object.keys(syms).forEach(function (s) { var cur = (cc[s] || {}).currency; cur = cur === 'GBp' ? 'GBP' : cur; if (cur && cur !== 'CHF' && FXSYM[cur]) syms[FXSYM[cur]] = 1; });
  if (list.length) syms[FXSYM.USD] = 1;
  var HS = holdingSymbols(); HS.syms.forEach(function (x) { syms[x] = 1; }); if (HS.from && (!from || HS.from < from)) from = HS.from;
  if (!from) from = ymd(today());
  // a year before the oldest idea too, so "moves with" (correlation) has enough days
  var yearAgo = ymd(addDays(today(), -370)); if (from > yearAgo) from = yearAgo;
  var groups = [];
  if (gaugeOn) { delete syms[VIX]; delete syms[SPX]; groups.push({ syms:[VIX, SPX], from:GAUGE_FROM }); }
  groups.push({ syms:Object.keys(syms), from:from });
  var c = pxCache();
  return Promise.all(groups.map(function (g) {
    var want = g.syms.filter(function (s) { var x = c[s]; return !LOADING[s] && (force || !x || Date.now() - x.at > PX_TTL || (x.from || '9') > g.from || (gaugeOn && !x.vols && !x.error)); });
    if (!want.length) return false;
    want.forEach(function (s) { LOADING[s] = 1; });
    return post({ action:'prices', symbols:want, from:g.from }).then(function (j) {
      var c2 = pxCache();
      Object.keys(j.prices || {}).forEach(function (s) { c2[s] = Object.assign({ at:Date.now(), from:g.from }, j.prices[s]); });
      lsSet(PX_KEY, JSON.stringify(c2));
      return true;
    }).catch(function (e) { UI.ideasErr = e.message; return false; })
      .then(function (v) { want.forEach(function (s) { delete LOADING[s]; }); return v; });
  })).then(function (r) { return r.some(Boolean); });
}
// closes from the idea's date on (the first trading day on or after it)
function sinceEntry(p, date) {
  if (!p || !p.dates || !p.dates.length) return null;
  var i = 0; while (i < p.dates.length && p.dates[i] < date) i++;
  if (i >= p.dates.length) return null;
  return { dates:p.dates.slice(i), closes:p.closes.slice(i) };
}
function benches() { return BENCHES.map(function (b) { return Object.assign({}, b, { sym:b.sym || bench() }); }); }
// daily returns on the days both traded, over the last ~year: correlation (−1…1) and beta (how much it moves per 1% of the index)
function corr(a, b) {
  if (!a || !b) return null;
  var bm = {}; b.dates.forEach(function (d, i) { bm[d] = b.closes[i]; });
  var xs = [], ys = [], prevA = null, prevB = null;
  a.dates.forEach(function (d, i) { if (bm[d] === undefined) return; if (prevA !== null) { xs.push(a.closes[i] / prevA - 1); ys.push(bm[d] / prevB - 1); } prevA = a.closes[i]; prevB = bm[d]; });
  xs = xs.slice(-CORR_DAYS); ys = ys.slice(-CORR_DAYS);
  var n = xs.length; if (n < 20) return null;
  var mx = xs.reduce(function (s, v) { return s + v; }, 0) / n, my = ys.reduce(function (s, v) { return s + v; }, 0) / n, sxy = 0, sxx = 0, syy = 0;
  for (var i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) * (xs[i] - mx); syy += (ys[i] - my) * (ys[i] - my); }
  return sxx && syy ? { r:sxy / Math.sqrt(sxx * syy), beta:sxy / syy, n:n } : null;
}
function stats(idea) {
  var full = px(idea.ticker), s = sinceEntry(full, idea.date);
  if (!s) return null;
  var entry = s.closes[0], last = s.closes[s.closes.length - 1], chg = (last / entry - 1) * 100;
  var bs = benches().map(function (b) {
    var bp = px(b.sym), bb = sinceEntry(bp, idea.date);
    return Object.assign({}, b, { s:bb, chg:bb ? (bb.closes[bb.closes.length - 1] / bb.closes[0] - 1) * 100 : null, c:corr(full, bp) });
  });
  var w = bs[0];
  return { s:s, b:w.s, bs:bs, entry:entry, last:last, chg:chg, bchg:w.chg, lastDate:s.dates[s.dates.length - 1], cur:(full || {}).currency || '' };
}

// ─── drawing ───────────────────────────────────────────────────────────────
function fmtP(v) { return v >= 1000 ? fmtCHF.format(Math.round(v)) : v.toFixed(2); }
function pct(v) { return (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1) + '%'; }
function dm(d) { var x = pd(d); return x.getDate() + '.' + (x.getMonth() + 1) + '.'; }
function linePath(vals, W, H, lo, hi) { return vals.map(function (v, i) { return (i ? 'L' : 'M') + (vals.length > 1 ? i * W / (vals.length - 1) : 0).toFixed(1) + ' ' + (H - (v - lo) / (hi - lo || 1) * H).toFixed(1); }).join(' '); }
function spark(st) {
  if (!st || st.s.closes.length < 2) return '<span class="id-spark"></span>';
  var v = st.s.closes, lo = Math.min.apply(null, v), hi = Math.max.apply(null, v);
  return '<svg class="id-spark" viewBox="0 0 120 32" aria-hidden="true"><path d="' + linePath(v, 120, 30, lo, hi) + '" fill="none" stroke="var(--ink)" stroke-width="1.5"/><circle cx="1.5" cy="' + (30 - (v[0] - lo) / (hi - lo || 1) * 30).toFixed(1) + '" r="2.5" fill="var(--signal)"/></svg>';
}
function rebased(st, b) {   // a yardstick rebased to the idea's entry price, on the idea's trading days
  if (!b.s || b.s.closes.length < 2) return null;
  var bm = {}; b.s.dates.forEach(function (d, i) { bm[d] = b.s.closes[i]; });
  var last = b.s.closes[0]; return st.s.dates.map(function (d) { if (bm[d] !== undefined) last = bm[d]; return last / b.s.closes[0] * st.entry; });
}
function bigChart(st, idea) {
  var W = 640, H = 180, v = st.s.closes, lines = st.bs.map(function (b) { return { b:b, v:rebased(st, b) }; }).filter(function (x) { return x.v; });
  var bv = lines.length ? lines[0].v : null;
  var all = v.concat.apply(v, lines.map(function (x) { return x.v; })), lo = Math.min.apply(null, all) * 0.98, hi = Math.max.apply(null, all) * 1.02, y = function (x) { return H - (x - lo) / (hi - lo) * H; };
  var n = st.s.dates.length, mid = st.s.dates[Math.floor(n / 2)];
  return '<div class="id-chart"><svg viewBox="0 -14 ' + W + ' ' + (H + 34) + '" role="img" aria-label="' + esc(idea.name) + ' since you mentioned it' + (bv ? ', with the world ETF' : '') + '">' +
    '<line x1="0" x2="' + W + '" y1="' + y(st.entry).toFixed(1) + '" y2="' + y(st.entry).toFixed(1) + '" stroke="var(--rule)" stroke-dasharray="3 3"/>' +
    lines.map(function (x) { return '<path d="' + linePath(x.v, W, H, lo, hi) + '" fill="none" stroke="var(--s3)" stroke-width="1.5"' + (x.b.dash ? ' stroke-dasharray="' + x.b.dash + '"' : '') + '/>'; }).join('') +
    '<path d="' + linePath(v, W, H, lo, hi) + '" fill="none" stroke="var(--ink)" stroke-width="2"/>' +
    '<circle cx="4" cy="' + y(st.entry).toFixed(1) + '" r="5" fill="var(--signal)"/>' +
    mentions(idea).slice(1).map(function (mm, k) { var j; for (j = 0; j < n && st.s.dates[j] < mm.date; j++); if (j >= n) return ''; var mx = j / Math.max(1, n - 1) * W;
      return '<line x1="' + mx.toFixed(1) + '" x2="' + mx.toFixed(1) + '" y1="0" y2="' + H + '" stroke="var(--signal)" stroke-dasharray="2 3"/><circle cx="' + mx.toFixed(1) + '" cy="' + y(v[j]).toFixed(1) + '" r="5" fill="var(--signal)"/>' +
        '<text x="' + (mx > W - 70 ? mx - 6 : mx + 6).toFixed(1) + '" y="-3"' + (mx > W - 70 ? ' text-anchor="end"' : '') + ' class="t" style="fill:var(--signal)">' + (k + 2) + ' · ' + dm(mm.date) + '</text>'; }).join('') +
    buysOf(idea.ticker).map(function (b) { var k = st.s.dates.indexOf(b.d); if (k < 0) { for (k = 0; k < n && st.s.dates[k] < b.d; k++); if (k >= n) return ''; } var bx = k / Math.max(1, n - 1) * W;
      return '<circle cx="' + bx.toFixed(1) + '" cy="' + y(v[k]).toFixed(1) + '" r="4.5" fill="var(--paper)" stroke="var(--ink)" stroke-width="2"><title>bought ' + dm(b.d) + '</title></circle>'; }).join('') +
    '<text x="12" y="' + (y(st.entry) - 8).toFixed(1) + '" class="t">' + (mentions(idea).length > 1 ? '1 · ' : 'entry ') + dm(st.s.dates[0]) + ' · ' + fmtP(st.entry) + '</text>' +
    '<text x="' + W + '" y="' + (y(st.last) - 8).toFixed(1) + '" text-anchor="end" class="t">' + fmtP(st.last) + ' · ' + pct(st.chg) + '</text>' +
    endLabels(lines, y, W, st) +
    '<line x1="0" x2="' + W + '" y1="' + H + '" y2="' + H + '" stroke="var(--ink)"/>' +
    '<text x="0" y="' + (H + 16) + '" class="t">' + dm(st.s.dates[0]) + '</text>' + (n > 6 ? '<text x="' + W / 2 + '" y="' + (H + 16) + '" text-anchor="middle" class="t">' + dm(mid) + '</text>' : '') +
    '<text x="' + W + '" y="' + (H + 16) + '" text-anchor="end" class="t">' + dm(st.lastDate) + '</text></svg></div>';
}
// labels at the right end of each yardstick line, nudged apart so they don't overlap
function endLabels(lines, y, W, st) {
  var ys = lines.map(function (x) { return { t:x.b.short + ' ' + pct(x.b.chg), y:y(x.v[x.v.length - 1]) + 4 }; }).sort(function (a, b) { return a.y - b.y; });
  var own = y(st.last) - 8;
  ys.forEach(function (l, i) { if (Math.abs(l.y - own) < 22) l.y = own + 24; if (i && l.y - ys[i - 1].y < 22) l.y = ys[i - 1].y + 22; });
  return ys.map(function (l) { return '<text x="' + (W - 2) + '" y="' + l.y.toFixed(1) + '" text-anchor="end" class="t">' + esc(l.t) + '</text>'; }).join('');
}
// how the idea moved against each yardstick: since you mentioned it, and day by day over the last year
function compareHTML(st) {
  function cword(r) { return r === null ? '—' : r >= 0.8 ? 'very closely' : r >= 0.6 ? 'closely' : r >= 0.35 ? 'somewhat' : r >= 0.1 ? 'loosely' : 'on its own'; }
  return '<div class="id-cmp"><div class="id-keys"><span><i class="ln"></i>this idea</span>' + st.bs.map(function (b) { return '<span><i class="ln g' + (b.dash ? ' d' + b.dash.split(' ')[0] : '') + '"></i>' + esc(b.label) + '</span>'; }).join('') + '</div>' +
    '<table class="id-tab"><thead><tr><th></th><th>Since mentioned</th><th>Gap</th><th>Moves with it · 1 yr</th><th>Beta</th></tr></thead><tbody>' +
    st.bs.map(function (b) {
      var gap = b.chg === null ? null : st.chg - b.chg, c = b.c;
      return '<tr><td>' + esc(b.label) + '</td><td class="num">' + (b.chg === null ? '—' : pct(b.chg)) + '</td><td class="num ' + (gap === null ? '' : gap >= 0 ? 'pos' : 'neg') + '">' + (gap === null ? '—' : (gap >= 0 ? '+' : '−') + Math.abs(gap).toFixed(1) + ' pts') + '</td>' +
        '<td class="num">' + (c ? c.r.toFixed(2) + ' <small>' + cword(c.r) + '</small>' : '—') + '</td><td class="num">' + (c ? c.beta.toFixed(2) : '—') + '</td></tr>';
    }).join('') + '</tbody></table>' +
    '<p class="chartnote" style="margin:8px 0 0">“Moves with it” is the correlation of daily moves over the last year: 1 = in lockstep, 0 = unrelated. Beta: how much it moved for every 1% of the index (1.5 = half as much again). A high correlation with a fund you already own means it adds little diversification.</p></div>';
}
function verdictPill(v) { var x = VERDICTS[v] || VERDICTS.watch; return '<span class="otag id-v ' + x[1] + '">' + x[0] + '</span>'; }
// a little formatting for views written in the chat: blank line = new paragraph, **bold**
function viewText(t) {
  return String(t || '').split(/\n\s*\n/).map(function (p) { return '<p>' + esc(p.trim()).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>') + '</p>'; }).join('');
}

// ─── the inbox in Drive: Claude's new ideas and Friday checks (API 6) ─────────
// file: { ideas:[{ n, t, d, s, v:{ d, r, p, x } }], checks:[{ t, n, d, r, p, note, price }] }
function doneList() { try { return JSON.parse(((DATA.Settings || []).filter(function (r) { return r.key === 'ideas_inbox_done'; })[0] || {}).value || '[]'); } catch (e) { return []; } }
function findIdea(list, t, n) { return list.filter(function (x) { return (t && x.ticker === String(t).toUpperCase()) || (!t && n && x.name.toLowerCase() === String(n).toLowerCase()); })[0]; }
function applyInbox(obj, list, changed) {
  (obj.ideas || []).forEach(function (o) {
    var t = String(o.t || '').toUpperCase(), have = findIdea(list, t, o.n), v = o.v ? { date:o.v.d || o.d, verdict:o.v.r || 'watch', text:o.v.x || '', pct:o.v.p === undefined ? null : +o.v.p, source:o.s || '' } : null;
    if (!have) { have = { id:Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name:o.n, ticker:t, date:o.d, source:o.s || '', views:[], checks:[] }; list.push(have); }
    else addMention(have, o.d, o.s);
    var same = v && (have.views || []).filter(function (x) { return x.date === v.date && x.text === v.text; })[0];
    if (same) { if ((same.pct === null || same.pct === undefined) && v.pct !== null) same.pct = v.pct; if (!same.source && v.source) same.source = v.source; }   // pasted earlier as a code: just add the share
    else if (v) have.views = [v].concat(have.views || []);
    if (o.m) setMove(have, o.d, o.s, o.m);
    if (o.trig !== undefined) setTrigger(have, o.trig, 'Claude');
    changed[have.id] = have;
  });
  if (obj.joint_cfg && changed) changed._jointcfg = obj.joint_cfg;
  if (obj.joint_plan && changed) changed._jplan = obj.joint_plan;   // the saving plan's steps and dates (4.12.2026)
  if (obj.joint_rows && changed && (UI.api || 0) >= 8) changed._jrows = (changed._jrows || []).concat(obj.joint_rows);
  // past transactions from your statements (16.12.2026): saved with their own ids, so a file read twice adds nothing twice
  if (obj.plan90 && changed) changed._plan90 = obj.plan90;
  if (obj.markets && changed) changed._markets = obj.markets;
  if (obj.want_prices && changed) changed._wantpx = obj.want_prices;   // index history for a rules test (18.12.2026)   // signal track record copy from the market scans (18.12.2026)   // the 90-day plan: tasks, targets, accounts left out (17.12.2026)
  if (obj.tx_rows && changed) changed._txrows = (changed._txrows || []).concat(obj.tx_rows);
  // corrections Claude sends (22.12.2026): a line's category/subcategory/type by id, and rules for the lines to come
  if (obj.tx_fix && changed) changed._txfix = (changed._txfix || []).concat(obj.tx_fix);
  if (obj.rules && changed) changed._rules = (changed._rules || []).concat(obj.rules);
  if (obj.personal_rows && changed && (UI.api || 0) >= 9) changed._prows = (changed._prows || []).concat(obj.personal_rows);   // personal account history (4.12.2026)
  if (obj.personal_cfg && changed) changed._pcfg = obj.personal_cfg;   // joint account lines read from your UBS files
  if (obj.snapshots && obj.snapshots.values && changed) changed._snaps = (changed._snaps || []).concat([obj.snapshots]);   // month-end values for one account (3.12.2026)   // joint account: whose card, holders' names, personal rules (3.12.2026)
  if (obj.exposure && obj.exposure.d && changed && (!changed._exposure || changed._exposure.d <= obj.exposure.d)) changed._exposure = obj.exposure;
  if (obj.brokers && obj.brokers.d && obj.brokers.list && changed && (!changed._brokers || changed._brokers.d < obj.brokers.d)) changed._brokers = obj.brokers;
  if (obj.proposals && obj.proposals.d && changed && (!changed._props || changed._props.d <= obj.proposals.d)) changed._props = obj.proposals;   // the Friday check's tick list (7.12.2026)
  if (obj.market && obj.market.d && changed) { changed._market = (changed._market || []).concat([{ d:obj.market.d, items:obj.market.items || [] }]); }
  (obj.checks || []).forEach(function (c) {
    var have = findIdea(list, c.t, c.n); if (!have) return;
    have.checks = have.checks || [];
    if (c.trig !== undefined) { setTrigger(have, c.trig, 'Claude'); changed[have.id] = have; }
    if (have.checks.some(function (x) { return x.date === c.d; })) return;
    have.checks.unshift({ date:c.d, verdict:c.r, pct:c.p === undefined ? null : +c.p, note:c.note || '', price:c.price === undefined ? null : +c.price });
    changed[have.id] = have;
  });
}
// the file the Friday check reads: your ideas, and what you own so it can say hold or sell for each (16.12.2026); stays in your own Drive
// price history Claude asked for through the inbox ('want_prices', 18.12.2026): fetched once per app start and sent
// back inside the export file, so a scheduled task can test rules on index prices it can't download itself
var PXW = null, PXW_TRIED = false;
function wantPrices() {
  try {
    var w = JSON.parse(setting('want_prices', '') || 'null');
    return w && ((w.symbols || []).length || (w.jobs || []).length) && (!w.until || String(w.until) >= ymd(today())) ? w : null;
  } catch (e) { return null; }
}
// a request is either { symbols, from } (daily closes) or { jobs:[{ symbols, from, interval }] } (18.12.2026: intraday bars
// for the EUR/USD inducement tracker, API 11). Intraday series come back under 'SYMBOL@5m' etc. with t/o/h/l/c.
function wantJobs(w) {
  var jobs = (w.jobs || []).slice(0, 8);
  if ((w.symbols || []).length) jobs.unshift({ symbols:w.symbols, from:w.from || '' });
  return jobs;
}
function fetchWanted() {
  var w = wantPrices(); PXW_TRIED = true; if (!w) { PXW = null; return Promise.resolve(); }
  var out = {}, jobs = wantJobs(w);
  return jobs.reduce(function (chain, jb) {
    var iv = jb.interval && jb.interval !== '1d' ? String(jb.interval) : '';
    if (iv && (UI.api || 0) < 11) { (jb.symbols || []).forEach(function (s) { out[s + '@' + iv] = { error:'needs Apps Script API 11' }; }); return chain; }
    return chain.then(function () {
      return post({ action:'prices', symbols:(jb.symbols || []).slice(0, iv ? 5 : 20), from:jb.from || '', interval:iv || undefined }).then(function (j) {
        Object.keys(j.prices || {}).forEach(function (k) {
          var p = j.prices[k];
          if (p.error) out[iv ? k + '@' + iv : k] = { error:p.error };
          else if (iv) out[k + '@' + iv] = { name:p.name, currency:p.currency, interval:iv, t:p.t, o:p.o, h:p.h, l:p.l, c:p.c };
          else out[k] = { name:p.name, currency:p.currency, dates:p.dates, closes:p.closes };
        });
      }).catch(function (e) { (jb.symbols || []).forEach(function (s) { out[iv ? s + '@' + iv : s] = { error:String(e.message || e) }; }); });
    });
  }, Promise.resolve()).then(function () { PXW = { fetched:new Date().toISOString(), from:w.from || '', series:out }; });
}
function exportJson(ideasList) {
  return JSON.stringify({ exported:new Date().toISOString(), ideas:ideasList, prices:PXW || undefined,
    holdings:positions().filter(function (p) { return p.sh > 1e-9; }).map(function (p) { return { t:p.t, n:p.n, sh:+p.sh.toFixed(6), cost_chf:Math.round(p.cost * 100) / 100, ccy:p.ccy, since:(p.buys[0] || {}).d || '' }; }) });
}
var SYNCED = false, INBOX_BUSY = null;
function hashStr(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }
// bank lines need the Apps Script that has their Sheet tab; until it's updated the file waits in the inbox
function waitsForScript(o) { var api = UI.api || 0; return (o.joint_rows && api < 8) || (o.personal_rows && api < 9); }
var INBOX_KEYS = ['v', 'by', 'written', 'note', 'ideas', 'checks', 'market', 'proposals', 'brokers', 'exposure', 'joint_cfg', 'joint_plan', 'joint_rows', 'personal_cfg', 'personal_rows', 'snapshots', 'tx_rows', 'tx_fix', 'rules', 'plan90', 'markets', 'want_prices'];
function syncInbox(force) {
  if ((UI.api || 1) >= 6 && !PXW_TRIED && wantPrices() && !INBOX_BUSY) return fetchWanted().then(function () { return syncInbox_(force); });
  return syncInbox_(force);
}
function syncInbox_(force) {
  if ((UI.api || 1) < 6 || (SYNCED && !force)) return Promise.resolve(0);
  if (!force) SYNCED = true;   // the Ideas page checks once per visit; the automatic check after each load is separate
  if (INBOX_BUSY) return INBOX_BUSY.then(function () { return 0; });   // never two at once: a file must not be applied twice
  var list = ideas(), done = doneList();
  var exp = exportJson(list.map(function (i) { var c = Object.assign({}, i); delete c._sid; delete c._key; return c; }));
  // the export file in Drive is rewritten only when the ideas changed since it was last sent: the inbox is now
  // checked after every load, and rewriting the file each time made every check slow (4.12.2026)
  var sig = String(exp.replace(/"exported":"[^"]*",?/, '').length) + ':' + hashStr(exp.replace(/"exported":"[^"]*",?/, ''));
  var same = sig === lsGet('ff_ideas_export_sig');
  INBOX_BUSY = post({ action:'ideasSync', done:done, export:same ? '' : exp }).then(function (j) {
    if (!same) lsSet('ff_ideas_export_sig', sig);
    var files = j.files || [], changed = {};
    // a file with a key this version doesn't know yet stays in the inbox, so a newer version can still read it
    files.forEach(function (f) { var o = null; try { o = JSON.parse(f.text); applyInbox(o, list, changed); } catch (e) {} if (o && (Object.keys(o).some(function (k) { return INBOX_KEYS.indexOf(k) < 0; }) || waitsForScript(o))) return; done.push(f.id); });
    if (!files.length) return 0;
    // what arrived, in words, for the note at the bottom of the screen (4.12.2026)
    var what = []; if (changed._jointcfg) what.push('joint account rules'); if (changed._jplan) what.push('saving plan'); if (changed._jrows) what.push('joint account lines');
    if (changed._prows || changed._pcfg) what.push('personal account'); if (changed._txrows) what.push('past transactions'); if (changed._txfix) what.push('category fixes'); if (changed._rules) what.push('rules'); if (changed._plan90) what.push('your 90-day plan'); if (changed._markets) what.push('market signals'); if (changed._wantpx) what.push('a price-history request'); if (changed._snaps) what.push('month-end values'); if (changed._exposure) what.push('exposure'); if (changed._brokers) what.push('broker check'); if (changed._market) what.push('market readings'); if (changed._props) what.push('suggestions to tick');
    UI.inboxWhat = what;
    var market = changed._market; delete changed._market;
    var props = changed._props; delete changed._props;
    var brokers = changed._brokers; delete changed._brokers;
    var expo = changed._exposure; delete changed._exposure;
    var jcfg = changed._jointcfg; delete changed._jointcfg;
    var jplan = changed._jplan; delete changed._jplan;
    var snaps = changed._snaps || []; delete changed._snaps;
    var jrows = changed._jrows || []; delete changed._jrows;
    var prows = changed._prows || []; delete changed._prows;
    var txrows = changed._txrows || []; delete changed._txrows;
    var txfix = changed._txfix || []; delete changed._txfix;
    var rules = changed._rules || []; delete changed._rules;
    var pcfg = changed._pcfg; delete changed._pcfg;
    var plan90 = changed._plan90; delete changed._plan90;
    var mkts = changed._markets; delete changed._markets;
    var wantpx = changed._wantpx; delete changed._wantpx;
    var ids = Object.keys(changed), chain = Promise.resolve();
    if (jcfg) chain = chain.then(function () { return saveSetting('joint_cfg', JSON.stringify(jcfg)); });
    if (jplan) chain = chain.then(function () { return saveSetting('joint_plan', JSON.stringify(jplan)); });
    if (pcfg) chain = chain.then(function () { return saveSetting('personal_cfg', JSON.stringify(pcfg)); });
    if (plan90) chain = chain.then(function () { return saveSetting('plan90', JSON.stringify(plan90)); });
    if (mkts) chain = chain.then(function () { return marketsSave(mkts); });
    if (wantpx) chain = chain.then(function () { return saveSetting('want_prices', JSON.stringify(wantpx)); }).then(fetchWanted);
    if (jrows.length) chain = chain.then(function () { return importRows(jrows, 'joint'); });
    if (prows.length) chain = chain.then(function () { return importRows(prows, 'personal'); });
    if (txrows.length) {
      var have = {}; (DATA.Transaction || []).forEach(function (t) { have[t.id] = 1; });
      var fresh = txrows.filter(function (t) { if (!t || !t.id || have[t.id]) return false; have[t.id] = 1; return true; });   // once each, also within this batch
      for (var ci = 0; ci < fresh.length; ci += 200) (function (part) { chain = chain.then(function () { return saveMany('Transaction', part); }); })(fresh.slice(ci, ci + 200));
    }
    var fixRows = [];
    txfix.forEach(function (f) {   // only category, subcategory and type change; a line that isn't there is skipped
      var tx = (DATA.Transaction || []).filter(function (t) { return t.id === f.id; })[0]; if (!tx) return;
      var up = {}; ['category', 'subcategory', 'type'].forEach(function (k) { if (f[k] !== undefined && f[k] !== tx[k]) up[k] = f[k]; });
      var fc = f.category || tx.category, fs = f.subcategory;   // a new subcategory is added to the Category tab first (23.12.2026)
      if (fc && !CATEGORIES[fc] && f.category) { CATEGORIES[fc] = []; chain = chain.then(function () { return saveRow('Category', { category:fc, subcategory:'', sort:900 }); }); }   // a new category (23.12.2026)
      if (fs && CATEGORIES[fc] && CATEGORIES[fc].indexOf(fs) < 0) { CATEGORIES[fc].push(fs); chain = chain.then(function () { return saveRow('Category', { category:fc, subcategory:fs, sort:CATEGORIES[fc].length }); }); }
      if (Object.keys(up).length) fixRows.push(Object.assign({}, tx, up));
    });
    if (fixRows.length > 3 && (UI.api || 1) >= 2) chain = chain.then(function () { return saveMany('Transaction', fixRows); });   // many lines in one go (23.12.2026)
    else fixRows.forEach(function (row) { chain = chain.then(function () { return saveRow('Transaction', row); }); });
    rules.forEach(function (r) {   // a rule with the same match text is not added twice
      if (!r || !String(r.match || '').trim()) return;
      if ((DATA.Rule || []).some(function (x) { return String(x.match || '').trim().toLowerCase() === String(r.match).trim().toLowerCase(); })) return;
      chain = chain.then(function () { return saveRow('Rule', { match:String(r.match).trim(), category:r.category || '', subcategory:r.subcategory || '', type:r.type || 'expense', account:r.account || '', tags:r.tags || '', priority:r.priority || 100 }); });
    });
    snaps.forEach(function (sp) { chain = chain.then(function () { return applySnapshots(sp); }); });
    if (expo) chain = chain.then(function () {   // Claude's look-through of pensions and funds: a newer one replaces the old
      var cur = null; try { cur = JSON.parse(setting('exposure_v', '') || 'null'); } catch (e) {}
      if (cur && cur.d > expo.d) return;
      return saveSetting('exposure_v', JSON.stringify(expo));
    });
    if (brokers) chain = chain.then(function () {   // the monthly broker check: newer table replaces the old one
      var cur = null; try { cur = JSON.parse(((DATA.Settings || []).filter(function (r) { return r.key === 'brokers_v'; })[0] || {}).value || 'null'); } catch (e) {}
      if (cur && cur.d >= brokers.d) return;
      return saveSetting('brokers_v', JSON.stringify({ d:brokers.d, note:brokers.note || '', list:brokers.list }));
    });
    if (props) chain = chain.then(function () {   // a newer check replaces the list; what you ticked or dismissed before stays recorded
      var cur = propsGet(); if (cur && cur.d > props.d) return;
      return saveSetting('check_proposals', JSON.stringify({ d:props.d, items:props.items || [], state:cur && cur.d === props.d ? cur.state || {} : {} }));
    });
    if (market) chain = chain.then(function () {   // Friday flow readings for the capitulation gauge, newest first, half a year kept
      var hist = []; try { hist = JSON.parse(((DATA.Settings || []).filter(function (r) { return r.key === 'cap_flows'; })[0] || {}).value || '[]'); } catch (e) {}
      market.forEach(function (m) { hist = hist.filter(function (x) { return x.d !== m.d; }); hist.push(m); });
      hist.sort(function (a, b) { return a.d < b.d ? 1 : -1; });
      return saveSetting('cap_flows', JSON.stringify(hist.slice(0, 26)));
    });
    ids.forEach(function (id) { chain = chain.then(function () { return saveIdea(changed[id]); }); });
    return chain.then(function () { return saveSetting('ideas_inbox_done', JSON.stringify(done.slice(-300))); })
      .then(function () {   // send the updated list back, so Claude's next check sees what's in the app now
        var now = ideas().map(function (i) { var c = Object.assign({}, i); delete c._sid; delete c._key; return c; });
        var ex2 = exportJson(now), s2 = ex2.replace(/"exported":"[^"]*",?/, '');
        lsSet('ff_ideas_export_sig', s2.length + ':' + hashStr(s2));
        return post({ action:'ideasSync', done:done, export:ex2 }).catch(function () {});
      }).then(function () { var n = ids.length + what.length; if (ids.length) UI.inboxWhat = UI.inboxWhat.concat([ids.length + ' idea' + (ids.length > 1 ? 's' : '')]); return n; });
  }).catch(function (e) { UI.ideasErr = e.message; return 0; });
  var mine = INBOX_BUSY; mine.then(function () { if (INBOX_BUSY === mine) INBOX_BUSY = null; });
  return mine;
}
// ─── the Friday check's tick list (approved 7.12.2026, mockup "FlowFin Tick List") ───
// Each check sends suggestions: a verdict change Claude would make but leaves to you, a new idea newly disclosed by one of your
// investors, or a trigger that is close. Nothing joins your list until you tick it and press Add.
// item: { id, kind:'new|up|down|info', t, n, r, p, why, src, x (write-up for a new idea), trig, m, tick (pre-ticked) }
function propsGet() { try { return JSON.parse(setting('check_proposals', '') || 'null'); } catch (e) { return null; } }
function propsPending(P) { P = P || propsGet(); return P ? (P.items || []).filter(function (x) { return !(P.state || {})[x.id]; }) : []; }
function ideasPctNow() { return ideas().reduce(function (a, i) { var l = latest(i); return a + (l && l.pct > 0 ? +l.pct : 0); }, 0); }
function propDelta(x) {
  if (x.kind === 'info') return 0;
  var have = findIdea(ideas(), x.t, x.n), l = have && latest(have);
  return (+x.p || 0) - (l && l.pct > 0 ? +l.pct : 0);
}
var KIND = { new:['NEW IDEA', 'pos'], up:['MOVE UP', ''], down:['MOVE DOWN', 'neg'], info:['DONE BY THE CHECK', 'mu'] };
function propsHTML() {
  var P = propsGet(), items = propsPending(P); if (!items.length) return '';
  var inv = investable();
  var rows = items.map(function (x) {
    var have = findIdea(ideas(), x.t, x.n), l = have && latest(have), from = x.kind === 'new' ? 'new' : l ? (l.verdict === 'small' ? 'small' : l.verdict) + ' ' + (l.pct || 0) + '%' : '';
    var to = (x.r === 'small' ? 'small' : x.r) + ' ' + (+x.p || 0) + '%', k = x.r === 'sell' ? ['SELL', 'neg'] : x.r === 'hold' ? ['HOLD', ''] : KIND[x.kind] || KIND.up, info = x.kind === 'info';
    return '<label class="id-prop' + (info ? ' info' : '') + '">' + (info ? '<span class="id-dot" aria-hidden="true">✓</span>' : '<input type="checkbox" data-pid="' + esc(x.id) + '" data-d="' + propDelta(x) + '"' + (x.tick ? ' checked' : '') + '>') +
      '<span class="id-pb"><b>' + esc(x.n) + '</b> <span class="mono mu">' + esc(x.t || '') + '</span> <span class="id-k ' + k[1] + '">' + k[0] + '</span>' +
      '<span class="id-pw">' + esc(x.why || '') + '</span>' + (x.src ? '<span class="soon">' + esc(x.src) + '</span>' : '') + '</span>' +
      '<span class="id-pto num">' + esc(from) + ' → ' + esc(to) + '<small>' + (info ? 'done' : +x.p && inv ? '≈ ' + chf0(inv * x.p / 100) + ' of ' + chf0(inv) : 'no money yet') + '</small></span></label>';
  }).join('');
  var n = items.filter(function (x) { return x.kind !== 'info'; }).length;
  return '<section class="card id-props" id="idprops"><h3>From Friday’s check · tick what you want<span class="r">check of ' + esc(dm(P.d)) + ' · ' + n + ' waiting</span></h3>' +
    '<p class="soon">Nothing goes into your list until you tick it and press Add. What you leave stays here until the next check replaces it.</p>' + rows +
    '<div class="id-pbar"><button class="btn primary" data-act="propadd" id="propadd">Add ticked</button><button class="btn" data-act="propskip">Dismiss the rest</button>' +
    '<span class="soon id-ptot" id="proptot"></span></div></section>';
}
// the running total under the list: ideas together must stay inside what your core leaves
function propTotal() {
  var el = $('proptot'); if (!el) return;
  var n = 0, d = 0; [].forEach.call(document.querySelectorAll('#idprops input[data-pid]'), function (b) { if (b.checked) { n++; d += +b.getAttribute('data-d') || 0; } });
  var room = 100 - coreMin(), t = Math.round((ideasPctNow() + d) * 10) / 10;
  el.innerHTML = 'Ideas after this: <b class="' + (t > room ? 'neg' : '') + '">' + t + '%</b> of ' + room + '% · core ' + (Math.round((100 - t) * 10) / 10) + '%' + (t > room ? ' · over: each idea would be scaled down' : '');
  var b = $('propadd'); if (b) { b.textContent = 'Add ticked (' + n + ')'; b.disabled = !n; }
}
// the same stock saved more than once (a tick list added twice in a row, 16.12.2026): keep the first record,
// fold the others' views and checks into it, delete the copies
function dedupeIdeas() {
  var by = {}, keep = [], drop = [];
  ideas().forEach(function (i) { var k = i.ticker ? 't:' + i.ticker : 'n:' + String(i.name || '').toLowerCase(); (by[k] = by[k] || []).push(i); });
  Object.keys(by).forEach(function (k) {
    var g = by[k]; if (g.length < 2) return;
    g.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1; });
    var first = g[0], seen = {};
    function uniq(arr, f) { return (arr || []).filter(function (x) { var s = f(x); if (seen[s]) return false; seen[s] = 1; return true; }); }
    g.slice(1).forEach(function (o) {
      first.views = (first.views || []).concat(o.views || []); first.checks = (first.checks || []).concat(o.checks || []);
      if (!first.trigger && o.trigger) first.trigger = o.trigger;
      drop.push(o._sid);
    });
    first.views = uniq(first.views, function (v) { return 'v' + v.date + '|' + v.verdict + '|' + v.text; });
    first.checks = uniq(first.checks, function (c) { return 'c' + c.date + '|' + c.verdict + '|' + (c.note || ''); });
    keep.push(first);
  });
  if (!drop.length) return Promise.resolve(0);
  return keep.reduce(function (ch, i) { return ch.then(function () { return saveIdea(i); }); }, Promise.resolve())
    .then(function () { return deleteMany('Settings', drop.filter(Boolean)); }).then(function () { return drop.length; });
}
var PROP_BUSY = false;
function propsApply(ids, dismissRest) {
  var P = propsGet(); if (!P || PROP_BUSY) return Promise.resolve([]);   // a second tap while saving did it twice (16.12.2026)
  PROP_BUSY = true;
  P.state = P.state || {}; var list = ideas(), chain = Promise.resolve(), added = [];
  (P.items || []).forEach(function (x) {
    if (P.state[x.id]) return;
    if (ids.indexOf(x.id) < 0) { if (dismissRest || x.kind === 'info') P.state[x.id] = 'dismissed'; return; }
    var t = String(x.t || '').toUpperCase(), have = findIdea(list, t, x.n), day = ymd(today());
    if (!have) {
      have = { id:Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name:x.n, ticker:t, date:day, source:x.src || '', views:[{ date:day, verdict:x.r || 'watch', text:x.x || x.why || '', pct:+x.p || 0, source:x.src || '' }], checks:[] };
    } else {
      have.checks = [{ date:day, verdict:x.r, pct:+x.p || 0, note:'Ticked by you from the check of ' + dm(P.d) + ': ' + (x.why || ''), price:null }].concat((have.checks || []).filter(function (c) { return c.date !== day; }));
    }
    if (x.m) setMove(have, P.d, x.src || '', x.m);
    if (x.trig) setTrigger(have, x.trig, 'Claude');
    P.state[x.id] = 'added'; added.push(x.n);
    chain = chain.then(function () { return saveIdea(have); });
  });
  return chain.then(function () { return saveSetting('check_proposals', JSON.stringify(P)); })
    .then(function () { PROP_BUSY = false; return added; }, function (e) { PROP_BUSY = false; throw e; });
}
// the latest call on an idea: a Friday check or a full view, whichever is newer
function latest(i) {
  var c = (i.checks || [])[0], v = (i.views || [])[0];
  if (c && (!v || c.date >= v.date)) return { verdict:c.verdict, pct:c.pct, date:c.date };
  return v ? { verdict:v.verdict, pct:v.pct === undefined ? null : v.pct, date:v.date } : null;
}
function investable() { try { var p = behaviourModel().pot; return Math.max(0, p.avail || 0); } catch (e) { return 0; } }   // available to invest now (advised or your share of what you've saved this period)
// Available to invest, every period (approved 16.12.2026, mockup "Ideas page order"): this period so far, what earlier
// periods made available and wasn't invested yet, and a bar and a row per period
function availHTML() {
  var m; try { m = behaviourModel(); } catch (e) { return ''; }
  var p = m.pot, H = m.availHist || []; if (!p || !H.length) return '';
  var cur = H[H.length - 1], dm2 = function (d) { return d.getDate() + '.' + (d.getMonth() + 1) + '.'; };
  var h = '<section class="card id-avail2"><h3>Available to invest<span class="r">every period, 10th to 9th · <a href="#behaviour">why ' + p.share + '%?</a></span></h3>' +
    '<div class="wo-hero"><div><b class="num big">' + chf0(cur.avail) + '</b><span>this period so far · your ' + p.share + '% of the ' + chf0(Math.max(0, p.pot)) + ' saved' + (p.etf > cur.avail + 1 ? ' · about ' + chf0(p.etf) + ' by the 9th' : '') + '</span></div>' +
    '<div><b class="num' + (cur.before < 0 ? ' neg' : '') + '">' + chf0(cur.before) + '</b><span>' + (cur.before < 0 ? 'behind from earlier periods' : 'not invested from earlier periods') + '</span></div>' +
    '<div><b class="num ' + (cur.carried < 0 ? 'neg' : 'pos') + '">' + chf0(cur.carried) + '</b><span>' + (cur.carried < 0 ? 'behind in total: about ' + chf0(-cur.carried / (p.share / 100)) + ' still to save before ideas get money' : 'available in total now') + '</span></div></div>';
  var W = 760, R = 52, PW = W - R, T = 14, B = 170, n = H.length, bw = PW / n;
  var mx = Math.max.apply(null, H.map(function (x) { return Math.max(x.avail, x.inv); }).concat([100])) * 1.15;
  var st = [50, 100, 200, 250, 500, 1000, 2000, 5000].filter(function (v) { return mx / v <= 4; })[0] || 10000, y = function (v) { return B - v / mx * (B - T); }, g = '';
  for (var v = 0; v <= mx; v += st) g += '<line x1="0" x2="' + PW + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '" stroke="var(--rule)"/><text x="' + (PW + 6) + '" y="' + (y(v) + 3.5).toFixed(1) + '" class="t">' + chf0(v) + '</text>';
  H.forEach(function (x, i) {
    var x0 = i * bw + bw * 0.2, w = bw * 0.6, inv = Math.min(x.inv, Math.max(x.avail, x.inv)), rest = Math.max(0, x.avail - x.inv);
    var lab = x.p.start.toLocaleDateString('en-GB', { month:'short' });
    if (x.now) g += '<rect x="' + x0.toFixed(1) + '" y="' + y(x.avail).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + (B - y(x.avail)).toFixed(1) + '" fill="none" stroke="var(--ink)" stroke-dasharray="3 2"/>';
    else {
      if (inv > 0) g += '<rect x="' + x0.toFixed(1) + '" y="' + y(inv).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + (B - y(inv)).toFixed(1) + '" fill="var(--ink)" fill-opacity=".5" stroke="var(--ink)" stroke-opacity=".7" stroke-width=".75"/>';
      if (rest > 0) g += '<rect x="' + x0.toFixed(1) + '" y="' + y(inv + rest).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + (y(inv) - y(inv + rest)).toFixed(1) + '" fill="var(--s4)" fill-opacity=".5" stroke="var(--s4)" stroke-opacity=".7" stroke-width=".75"/>';
    }
    var top = Math.max(x.avail, x.inv);
    g += '<text x="' + (x0 + w / 2).toFixed(1) + '" y="' + (y(top) - 5).toFixed(1) + '" text-anchor="middle" class="t">' + chf0(top) + '</text><text x="' + (x0 + w / 2).toFixed(1) + '" y="' + (B + 16) + '" text-anchor="middle" class="t">' + lab + '</text>';
  });
  g += '<line x1="0" x2="' + PW + '" y1="' + B + '" y2="' + B + '" stroke="var(--ink)"/>';
  h += '<div class="wo-keys"><span><i style="background:var(--ink);opacity:.65"></i>invested</span><span><i style="background:var(--s4);opacity:.65"></i>available, not invested yet</span><span><i style="border:1px dashed var(--ink);background:none"></i>this period, still filling</span></div>' +
    '<div class="wo-chart"><svg viewBox="0 0 ' + W + ' ' + (B + 22) + '" role="img" aria-label="Available to invest each period and the part invested">' + g + '</svg></div>';
  h += '<div class="tablewrap"><table class="tx-t"><thead><tr><th>Period</th><th class="r">Saved</th><th class="r">Share</th><th class="r">Available</th><th class="r">Invested</th><th class="r">Carried</th></tr></thead><tbody>' +
    H.slice().reverse().map(function (x) { return '<tr' + (x.now ? ' class="now"' : '') + '><td class="num">' + dm2(x.p.start) + '–' + dm2(x.p.end) + String(x.p.end.getFullYear()).slice(2) + (x.now ? ' <small class="soon">so far</small>' : '') + '</td><td class="r num' + (x.saved < 0 ? ' neg' : '') + '">' + chf0(x.saved) + '</td><td class="r num">' + x.share + '%</td><td class="r num' + (x.back > 0.5 ? ' neg' : '') + '">' + (x.back > 0.5 ? '−' + chf0(x.back) : chf0(x.avail)) + '</td><td class="r num">' + chf0(x.inv) + '</td><td class="r num' + (x.carried < -0.5 ? ' neg' : '') + '">' + chf0(x.carried) + '</td></tr>'; }).join('') + '</tbody></table></div>' +
    '<p class="soon">Saved = take-home minus household, personal and collectibles. Available = saved × the share you invest (the rest stays as cash). Invested = ETF and share buys logged in that period. Carried = available and not invested yet, added up; a period in the red takes your share of the shortfall back out (red under Available). Carried in red means you are behind: what you save next fills that gap first.</p></section>';
  return h;
}
// ETFs go in a savings plan; single shares are bought when the fee is small enough at your broker
function isEtf(i) { return /\b(ETF|UCITS|QQQ|Nasdaq-100|S&P 500|MSCI|FTSE|index)\b/i.test((i.name || '') + ' ' + (i.ticker || '')) || /^(QQQ|VWRL|VWRA|VT|VOO|SPY|CSPX|EQQQ|CHSPI|SPICHA)$/i.test(i.ticker || ''); }
function stockSlice(list) {   // the smallest monthly single-share slice, for the broker card
  var inv = investable(), s = 0;
  list.forEach(function (i) { var l = latest(i); if (l && l.pct > 0 && !isEtf(i)) { var v = inv * l.pct / 100; if (v > 0 && (!s || v < s)) s = v; } });
  return s;
}
function howHTML(i, amt) {
  var recent = i.ticker ? buysOf(i.ticker).filter(function (b) { return b.d >= ymd(addDays(today(), -30)); }) : [];
  if (recent.length) return '<small class="id-how"><i class="go">✓ bought</i> ' + recent.length + '× in the last 30 days</small>';
  var A = sliceAdvice(amt, isEtf(i)), bn = esc(A.b.n.replace('Interactive Brokers', 'IBKR'));
  if (A.how === 'plan') return '<small class="id-how"><i class="go">monthly</i> savings plan</small>';
  if (A.how === 'none') return '<small class="id-how"><i class="wait">not at ' + bn + '</i> no single shares there</small>';
  if (!amt) return '';
  if (A.how === 'whole') return '<small class="id-how"><i class="wait">builds up</i> whole shares only at ' + bn + '</small>';
  if (A.how === 'monthly') return '<small class="id-how"><i class="go">monthly</i> fee ' + A.pct.toFixed(1) + '% at ' + bn + '</small>';
  var months = A.from === Infinity ? 0 : Math.ceil(A.from / amt);
  return '<small class="id-how"><i class="wait">builds up</i> ' + (A.from === Infinity ? 'fee over 1% at ' + bn + ' at any size: single shares are cheaper at IBKR or Revolut' : 'buy every ' + months + ' months (from CHF ' + fmtCHF.format(A.from) + ', fee under 1%) at ' + bn) + '</small>';
}
// The core: one world ETF that takes at least CORE_MIN% of what you invest; ideas share the rest. Agreed 26.11.2026.
var CORE = { sym:'VWRA.L', base:['VWRA', 'VWRL', 'VWCE'], name:'Vanguard FTSE All-World (Acc)', isin:'IE00BK5BQT80', min:70 };
function coreMin() { var v = parseFloat(setting('core_min', '')); return v >= 50 && v <= 90 ? v : CORE.min; }
function isCore(sym) { return CORE.base.indexOf(String(sym || '').toUpperCase().replace(/\.[A-Z]+$/, '')) > -1; }
// what share of your holdings sits in the core now (null before the first buy)
function coreNow() {
  var P = positions().filter(function (p) { return p.sh > 1e-9; }); if (!P.length) return null;
  var tot = 0, core = 0; P.forEach(function (p) { var v = p.cost; tot += v; if (isCore(p.t)) core += v; });
  return tot ? core / tot * 100 : null;
}
// 3a counted as core (approved 16.12.2026, mockup "Split with 3a"): your 3a already buys world funds each month, so the
// core minimum is met over everything going in (3a + here) and the ideas may use the rest of their 30% from the money here
function count3a() { return String(setting('core_incl_3a', '1')) !== '0'; }
function threeAMonth() {
  try {
    var m = behaviourModel(), now = m.now && m.now.f ? m.now.f.stable || 0 : 0;
    if (now > 0) return now;
    var past = (m.past || []).slice(0, 3).map(function (f) { return f.stable || 0; }).filter(function (v) { return v > 0; });
    return past.length ? past.reduce(function (a, v) { return a + v; }, 0) / past.length : 0;
  } catch (e) { return 0; }
}
function split(list) {
  var inv = investable(), min = coreMin(), rows = list.map(function (i) { return { i:i, l:latest(i) }; }).filter(function (x) { return x.l && x.l.pct > 0 && x.l.verdict !== 'hold'; });
  var asked = rows.reduce(function (a, x) { return a + x.l.pct; }, 0), room = 100 - min, scale = asked > room ? room / asked : 1;
  var cn = coreNow(), refill = cn !== null && cn < min;   // core under its minimum: this period's money goes to the core first
  var a3 = count3a() ? threeAMonth() : 0, base = inv;
  if (!base) { try { base = Math.max(0, behaviourModel().pot.etf || 0); } catch (e) { base = 0; } }
  var with3a = a3 > 0 && base > 0 && asked > 0;
  if (with3a) {   // ideas get up to (100 − min)% of 3a + here, but never more than what's here; each keeps its weight
    var ideasMoney = Math.min(base, (a3 + base) * room / 100);
    scale = ideasMoney / base * 100 / asked; refill = false;
  } else if (refill) scale = 0;
  rows.forEach(function (x) { x.p = Math.round(x.l.pct * scale * 10) / 10; });
  var tot = rows.reduce(function (a, x) { return a + x.p; }, 0);
  return { inv:inv, min:min, rows:rows, asked:asked, room:room, scale:scale, cn:cn, refill:refill, coreP:Math.max(0, 100 - tot), a3:with3a ? a3 : 0, base:base };
}
// ─── this period's buy list (approved 8.12.2026, mockup "FlowFin Three More" #1) ───
// The split above turned into what to buy at your broker this period, with the fee, and a tick when it's bought.
// Swiss and London lines can't be bought in fractions at IBKR: their slice is saved up until it pays for a whole share.
function periodKey() { return ymd(periodFor(today()).start); }
function blState() { try { return JSON.parse(setting('buylist_' + periodKey(), '') || '{}'); } catch (e) { return {}; } }
function fractional(sym, b) { return !/\.[A-Z]+$/.test(sym) && !(b.st && b.st.whole); }   // US lines: fractions where the broker offers them
function periodsSince(d) {   // pay periods from d's period to now, this one included
  var a = periodFor(pd(d)).start, b = periodFor(today()).start; return Math.max(1, (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() + 1);
}
function blRows(list) {
  var S = split(list), b = mainBroker(), out = [], st = blState();
  if (!S.inv) { try { var pot = behaviourModel().pot; if (pot && pot.etf > 0) { S.inv = Math.round(pot.etf); S.expected = true; } } catch (e) {} }   // early in a period: plan with what's expected by its end (12.12.2026)
  var core = { sym:CORE.sym, n:'Core', sub:CORE.name + ' · USD', p:S.coreP, etf:true };
  out.push(core);
  S.rows.forEach(function (x) { if (x.p > 0) out.push({ sym:String(x.i.ticker || '').toUpperCase(), n:x.i.name, sub:'', p:x.p, etf:isEtf(x.i), since:x.l.date }); });
  out.forEach(function (r) {
    r.v = S.inv * r.p / 100; r.done = st[r.sym] || '';
    var c = r.sym ? closeOn(r.sym) : null, fx = c ? fxOn(c.ccy) : null; r.px = c && fx ? c.v * fx : null;
    r.frac = r.sym && !r.etf && fractional(r.sym, b);
    if (!r.sub) r.sub = r.etf ? 'ETF · whole shares' : r.frac ? 'fractions' : 'whole shares';
    if (r.etf || r.frac) { r.buy = r.v; r.fee = r.etf ? perBuyCost(b, r.v) : stockCost(b, r.v); }
    else {   // whole shares: saved up since your last buy (or since the idea went in at this share), at most a year
      var last = buysOf(r.sym).map(function (t) { return t.d; }).pop(), from = last && (!r.since || last > r.since) ? ymd(addDays(pd(last), 1)) : r.since || periodKey();
      r.saved = r.v * Math.min(12, periodsSince(from)); r.buy = r.px && r.saved >= r.px ? Math.floor(r.saved / r.px) * r.px : 0;
      r.fee = r.buy ? stockCost(b, r.buy) : 0;
    }
  });
  return { S:S, b:b, rows:out };
}
function buyListHTML(list) {
  var B = blRows(list), S = B.S, p = periodFor(today()), rows = B.rows;
  if (!S.inv) return '<section class="card id-bl" id="idbl"><h3>Buy list · ' + esc(dm(ymd(p.start))) + ' – ' + esc(dm(ymd(p.end))) + '<span class="r">' + esc(B.b.n) + '</span></h3><p class="soon">Nothing to invest yet this period: the list fills in once you’ve saved something.</p></section>';
  var due = rows.filter(function (r) { return r.buy > 0; }), fees = due.reduce(function (a, r) { return a + (r.fee || 0); }, 0), spend = due.reduce(function (a, r) { return a + r.buy; }, 0);
  var done = due.filter(function (r) { return r.done; }).length;
  var tr = rows.map(function (r) {
    var what = r.buy > 0 ? (r.etf ? 'whole shares' + (r.px ? ' · ≈ ' + Math.floor(r.buy / r.px) + ' × ' + chf0(r.px) : '') : r.frac ? (r.px ? (r.buy / r.px).toFixed(3) + ' share' : 'a fraction') : Math.round(r.buy / r.px) + ' share' + (Math.round(r.buy / r.px) > 1 ? 's' : '') + ' · saved ' + chf0(r.saved))
      : r.px ? 'saving up · ' + chf0(r.saved) + ' of ' + chf0(r.px) + ' · ≈ ' + Math.ceil((r.px - r.saved) / Math.max(1, r.v)) + ' more period' + (Math.ceil((r.px - r.saved) / Math.max(1, r.v)) > 1 ? 's' : '') : 'saving up · ' + chf0(r.saved) + ' (price loads with the prices)';
    return '<tr' + (r.done ? ' class="done"' : '') + '><td>' + (r.buy > 0 ? '<input type="checkbox" data-act="blbuy" data-s="' + esc(r.sym) + '"' + (r.done ? ' checked' : '') + ' aria-label="Bought ' + esc(r.n) + '">' : '') + '</td>' +
      '<td><b>' + esc(r.n) + '</b> <span class="soon">' + esc(r.sym.replace('.L', ' · LSE').replace('.SW', ' · SIX')) + ' · ' + esc(r.sub) + '</span>' + (r.done ? ' <button class="linkbtn" data-act="blrec" data-s="' + esc(r.sym) + '">Record units →</button>' : '') + '</td>' +
      '<td class="num r">' + r.p + '%</td><td class="num r">' + chf0(r.buy > 0 ? r.buy : r.v) + '</td><td class="r soon">' + esc(what) + '</td><td class="num r">' + (r.buy > 0 && r.fee !== null ? '≈ ' + fmtCHF.format(r.fee) : '—') + '</td></tr>';
  }).join('');
  return '<section class="card id-bl" id="idbl"><h3>Buy list · ' + esc(dm(ymd(p.start))) + ' – ' + esc(dm(ymd(p.end))) + '<span class="r">' + esc(B.b.n) + ' · core ' + Math.round(S.coreP) + '% · ideas ' + Math.round(100 - S.coreP) + '%</span></h3>' +
    '<div class="id-bl-tiles"><div><b class="num">' + (S.expected ? '≈ ' : '') + chf0(S.inv) + '</b><span>' + (S.expected ? 'expected by the period’s end (nothing saved yet)' : 'available to invest this period') + '</span></div><div><b class="num">≈ ' + fmtCHF.format(fees) + '</b><span>fees for this period’s buys' + (spend ? ', ' + (fees / spend * 100).toFixed(1) + '%' : '') + '</span></div><div><b class="num">' + done + ' of ' + due.length + '</b><span>bought so far</span></div></div>' +
    '<div class="tablewrap"><table class="id-bl-t"><tr><th></th><th>Buy</th><th class="r">Share</th><th class="r">CHF</th><th class="r">How</th><th class="r">Fee</th></tr>' + tr + '</table></div>' +
    '<p class="soon">Tick a line when it’s bought, then record the units and price so the next list knows what you hold. Fees are estimates from the broker table. ' + (S.refill ? 'Your core is under its minimum, so this period everything goes to the core.' : 'Paused ideas drop out by themselves; anything you add from the Friday list joins here.') + '</p></section>';
}
function blToggle(sym) {
  var st = blState(); if (st[sym]) delete st[sym]; else st[sym] = ymd(today());
  return saveSetting('buylist_' + periodKey(), JSON.stringify(st));
}
function blRecord(sym) {
  var c = closeOn(sym), r = blRows(ideas()).rows.filter(function (x) { return x.sym === sym; })[0];
  UI.idView = 'holdings'; UI.hdErr = '';
  UI.hdForm = { d:ymd(today()), k:'buy', t:sym, ccy:c ? c.ccy : /\.SW$/.test(sym) ? 'CHF' : 'USD', broker:mainBroker().n, px:c ? Math.round(c.v * 100) / 100 : null, sh:r && r.px && r.buy ? Math.round(r.buy / r.px * 10000) / 10000 : null };
}
// Holdings · Put your built-up money to work + what each buy costs (approved 16.12.2026, mockup "How to buy", with
// your own amount and world-fund share down to 0%). Nothing is saved but the three choices, for this session.
function wkState(list) {
  var W = UI.wk = UI.wk || {}, S = split(list);
  var m; try { m = behaviourModel(); } catch (e) { m = null; }
  var H = m && m.availHist || [], avail = H.length ? Math.max(0, H[H.length - 1].carried) : 0;   // nothing to put to work while behind
  return { W:W, S:S, avail:avail, amt:W.amt !== undefined && W.amt !== null ? W.amt : Math.floor(avail), core:W.core !== undefined ? W.core : Math.round(S.coreP), per:W.per || 1 };
}
function feeOf(b, a, ccy, plan) {
  var t = b.st || {}, stamp = b.stamp ? a * (ccy === 'CHF' ? 0.00075 : 0.0015) : 0;
  if (plan) return perBuyCost(b, a) + stamp;
  var c = t.none ? NaN : (t.free ? 0 : Math.max(t.min || 0, a * (t.pct || 0)));
  if (t.cap) c = Math.min(c, a * t.cap);
  return c + (ccy === 'CHF' ? 0 : a * (t.fx || 0)) + stamp;
}
function minOrder(b) { var t = b.st || {}; return t.free || !t.min ? 50 : Math.max(50, Math.ceil(t.min / 0.005 / 10) * 10); }
function workHTML(list) {
  var X = wkState(list), b = mainBroker(), amt = Math.max(0, X.amt), per = X.per, T = minOrder(b);
  var coreA = amt * X.core / 100, ideasA = amt - coreA;
  var rows = X.S.rows.filter(function (x) { return x.l && x.l.pct > 0 && x.l.verdict !== 'hold'; }), sumP = rows.reduce(function (t, x) { return t + x.l.pct; }, 0);
  var seg = function (act, v, cur, label) { return '<button role="radio" aria-checked="' + (v === cur) + '" class="' + (v === cur ? 'on' : '') + '" data-act="' + act + '" data-v="' + v + '">' + label + '</button>'; };
  var h = '<section class="card id-work"><h3>Put your built-up money to work<span class="r">' + chf0(X.avail) + ' available · from the Available card</span></h3>' +
    '<div class="id-work-set"><label class="bh-inp"><span>Amount, CHF</span><input id="wkA" type="number" inputmode="decimal" min="0" step="10" value="' + Math.round(amt) + '"></label>' +
    '<button class="btn" data-act="wkamt">Use</button>' + (X.W.amt !== undefined && X.W.amt !== null ? '<button class="btn" data-act="wkreset">All available (' + chf0(X.avail) + ')</button>' : '') + '</div>' +
    '<div class="id-work-set"><span class="lbl">World fund</span><span class="seg2" role="radiogroup" aria-label="World fund share">' + [0, 50, 70, 80, 100].concat([0, 50, 70, 80, 100].indexOf(X.core) < 0 ? [X.core] : []).sort(function (p, q) { return p - q; }).map(function (v) { return seg('wkcore', v, X.core, v + '%'); }).join('') + '</span>' +
    '<span class="seg2" role="radiogroup" aria-label="Timing">' + seg('wkper', 1, per, 'All at once') + seg('wkper', 3, per, 'Over 3 months') + '</span></div>';
  h += '<div class="wo-hero"><div><b class="num big">' + chf0(amt) + '</b><span>to invest' + (per > 1 ? ', a third a month' : '') + '</span></div>' +
    '<div><b class="num">' + chf0(coreA) + '</b><span>world fund (' + X.core + '%)</span></div><div><b class="num">' + chf0(ideasA) + '</b><span>your ideas (' + (100 - X.core) + '%)</span></div></div>';
  if (X.core < X.S.min) h += '<p class="id-note">Below your own core minimum of ' + X.S.min + '%' + (X.core === 0 ? ': stocks only' : '') + '. Fine for this money if you choose it; keep any one stock under 5% of all you’ve invested.</p>';
  var plan = /yuh|saxo|neon/i.test(b.n), buyNow = 0, wait = 0, body = '';
  if (coreA > 0) body += '<tr><td><b>World fund (' + esc(plan && /yuh/i.test(b.n) ? 'VWRL, CHF line' : CORE.sym.replace('.L', '')) + ')</b></td><td class="r num">' + X.core + '%</td><td class="r num">' + chf0(coreA / per) + (per > 1 ? ' × 3' : '') + '</td><td>' +
    (plan ? '<span class="id-tag">plan</span> raise your savings plan by this ' + (per > 1 ? 'for 3 runs' : 'for one run') + ', then set it back' : '<span class="id-tag">buy</span> one order' + (per > 1 ? ' a month' : '')) + '</td><td class="r num pos">' + (feeOf(b, coreA / per, 'CHF', plan) / (coreA / per) * 100).toFixed(2) + '%</td></tr>';
  rows.forEach(function (x) {
    var a = ideasA * x.l.pct / (sumP || 1) / per, c = closeOn(x.i.ticker), ccy = c ? c.ccy : 'USD', ok = a >= T;
    if (ok) buyNow++; else if (a > 0) wait++;
    body += '<tr><td>' + esc(x.i.name) + '</td><td class="r num">' + x.l.pct + '%</td><td class="r num">' + chf0(a) + (per > 1 ? ' × 3' : '') + '</td><td>' + (a <= 0 ? '–' : ok ? '<span class="id-tag">buy</span> one order' + (per > 1 ? ' a month' : '') : '<span class="id-tag wait">save up</span> keep it as cash until ' + chf0(T) + '; next months add to it') + '</td><td class="r num' + (a > 0 && feeOf(b, a, ccy) / a > 0.03 ? ' neg' : '') + '">' + (a > 0 ? (feeOf(b, a, ccy) / a * 100).toFixed(1) + '%' : '–') + '</td></tr>';
  });
  h += '<ol class="id-steps">' + (coreA > 0 ? '<li><b>World fund:</b> ' + (plan ? 'raise your savings plan by <b class="num">' + chf0(coreA / per) + '</b> for the next ' + (per > 1 ? '3 runs' : 'run') + ', then set it back. Free, where a one-off order costs ' + (feeOf(b, coreA / per, 'CHF') / (coreA / per) * 100).toFixed(2) + '%.' : 'one order of ' + chf0(coreA / per) + (per > 1 ? ' a month for 3 months' : '') + '.') + '</li>' : '') +
    (rows.length && ideasA > 0 ? '<li><b>Ideas:</b> ' + (buyNow ? buyNow + ' order' + (buyNow > 1 ? 's' : '') + ' big enough to buy now' : 'none big enough yet') + (wait ? '; ' + wait + ' to save up until CHF ' + chf0(T) : '') + '. One order per stock, never split into small buys.</li>' : '') +
    '<li><b>Record each buy</b> with “Record a buy” below (or paste the broker’s e-mail line), so the Available card stops counting it.</li></ol>';
  if (body) h += '<div class="tablewrap"><table class="tx-t"><thead><tr><th>Where</th><th class="r">Share</th><th class="r">CHF</th><th>What to do</th><th class="r">Cost</th></tr></thead><tbody>' + body + '</tbody></table></div>';
  if (!rows.length && ideasA > 0) h += '<p class="soon">No idea has a % right now, so the ideas part has nowhere to go yet: keep it as cash or raise the world fund share.</p>';
  h += '<p class="soon">' + (per > 1 ? 'Over 3 months: a third each month. It costs the same; on average it has trailed investing at once, but it softens the regret if prices fall soon after.' : 'All at once puts the money to work today: over long periods a lump sum invested straight away has come out ahead about two times in three. Over 3 months spreads the timing at the same cost.') + ' Stock shares follow your ideas’ %; orders under CHF ' + chf0(T) + ' wait, so the minimum fee doesn’t eat them.</p></section>';
  return h;
}
function costHTML() {
  var b = mainBroker(), sizes = [10, 50, 200, 1000], plan = /yuh|saxo|neon/i.test(b.n), T = minOrder(b), t = b.st || {};
  var row = function (label, ccy, isPlan) { return '<tr><td>' + label + '</td>' + sizes.map(function (a) { var p = feeOf(b, a, ccy, isPlan) / a * 100; return '<td class="r num ' + (p > 3 ? 'neg' : p <= 1 ? 'pos' : '') + '">' + (isFinite(p) ? p.toFixed(p < 1 ? 2 : 1) + '%' : '–') + '</td>'; }).join('') + '</tr>'; };
  return '<section class="card id-cost"><h3>Buying at ' + esc(b.n) + '<span class="r">what each buy costs · change it under Ideas › Brokers</span></h3>' +
    '<div class="tablewrap"><table class="tx-t"><thead><tr><th>Buy</th>' + sizes.map(function (a) { return '<th class="r">CHF ' + chf0(a) + '</th>'; }).join('') + '</tr></thead><tbody>' +
    (plan ? row('World fund in a savings plan', 'CHF', true) : '') + row('World fund, one-off order', 'CHF') + row('Swiss stock', 'CHF') + row('US stock', 'USD') + '</tbody></table></div>' +
    '<p class="soon">' + esc(t.note || b.sub || '') + (b.stamp ? '; stamp duty 0.075% (Swiss) or 0.15% (foreign)' : '') + '. Selling costs about the same again. <b>Rule of thumb: stock orders from CHF ' + chf0(T) + '</b>; below that, save up.' + (plan ? ' The world fund is cheapest in the monthly savings plan.' : '') + '</p></section>';
}

function allocHTML(list) {
  var S = split(list), inv = S.inv, min = S.min, rows = S.rows, asked = S.asked, room = S.room, scale = S.scale, cn = S.cn, refill = S.refill, coreP = S.coreP, coreV = inv * coreP / 100;
  // at Yuh the core goes in a free monthly savings plan in the CHF line (VWRL on SIX): no commission, no exchange fee (16.12.2026)
  var coreHow = /yuh/i.test(mainBroker().n) ? '<i class="go">monthly</i> Yuh savings plan in VWRL, the CHF line: no fee, no exchange (stamp duty 0.15%)'
    : coreV >= 200 || !inv ? '<i class="go">monthly</i> at IBKR, or a Yuh savings plan' : '<i class="wait">every 2nd month</i> at IBKR (London fee about USD 1–2 a buy), or monthly in a Yuh savings plan';
  var h = '<div class="id-alloc"><div class="lbl">Of what you save this period' + (inv ? ' (' + chf0(inv) + ' to invest)' : '') + '</div>' +
    '<div class="core"><span><b>Core · ' + esc(CORE.sym.replace('.L', '')) + '</b> ' + esc(CORE.name) + '<small class="id-how">' + coreHow + '</small></span><span class="num">' + (Math.round(coreP * 10) / 10) + '%</span><span class="num">' + (inv ? chf0(coreV) : '—') + '</span></div>' +
    rows.map(function (x) { var v = inv * x.p / 100; return '<div><span>' + esc(x.i.name) + (x.p ? howHTML(x.i, v) : '<small class="id-how"><i class="wait">paused</i> core first this period</small>') + '</span><span class="num">' + x.p + '%' + (x.p !== x.l.pct && !refill ? '<small>of ' + x.l.pct + '%</small>' : '') + '</span><span class="num">' + (inv ? chf0(v) : '—') + '</span></div>'; }).join('');
  h += '<div class="id-core-set"><span class="lbl">Count my 3a as core</span><span class="seg2" role="radiogroup" aria-label="Count my 3a as core">' + [['1', 'Yes'], ['0', 'No']].map(function (o) {
      var on = (count3a() ? '1' : '0') === o[0]; return '<button role="radio" aria-checked="' + on + '" class="' + (on ? 'on' : '') + '" data-act="core3a" data-v="' + o[0] + '">' + o[1] + '</button>'; }).join('') + '</span></div>';
  if (S.a3) { var idM = S.base * (100 - coreP) / 100;
    h += '<p class="id-note">Your 3a puts about <b class="num">' + chf0(S.a3) + '</b> into world funds this period, so the ' + min + '% core is met there. Of the <b class="num">' + chf0(S.base) + '</b> here, <b class="num">' + chf0(idM) + '</b> can go to your ideas and <b class="num">' + chf0(S.base - idM) + '</b> to the world fund. Over everything going in: world funds ' + Math.round((S.a3 + S.base - idM) / (S.a3 + S.base) * 100) + '%, ideas ' + Math.round(idM / (S.a3 + S.base) * 100) + '%. Counts only if your 3a is in shares; the 5% per stock counts your 3a too.</p>'; }
  else if (count3a()) h += '<p class="soon">No 3a payment found lately, so the normal split applies.</p>';
  h += '<div class="id-core-set"><span class="lbl">Core at least</span><span class="seg2" role="radiogroup" aria-label="Core minimum">' + [60, 70, 80].map(function (v) {
    return '<button role="radio" aria-checked="' + (v === min) + '" class="' + (v === min ? 'on' : '') + '" data-act="coremin" data-v="' + v + '">' + v + '%</button>'; }).join('') + '</span>' +
    (cn !== null ? '<span class="soon">core is ' + cn.toFixed(0) + '% of your holdings now</span>' : '') + '</div>';
  if (refill) h += '<p class="id-note">Your core is ' + cn.toFixed(0) + '% of what you hold, under your ' + min + '%. This period everything goes to the core; ideas resume once it’s back above ' + min + '%. Nothing is sold.</p>';
  else if (scale < 1) h += '<p class="id-note">Ideas asked for ' + asked + '% together, more than the ' + room + '% next to your core, so each is scaled down.</p>';
  h += '<p class="soon">The core is one world ETF (' + esc(CORE.isin) + ', accumulating, Irish): about 3,700 companies in some 50 countries. Your ideas are judged against it. The amount follows what you actually save, so it moves month to month. Single shares can be bought in any size where the broker offers fractions; they only wait when the minimum fee would cost more than 1%.</p></div>';
  return h;
}

function ideasHTML() {
  var list = ideas(), h = topbar('Ideas', false);
  if ((UI.api || 1) < 5 && list.some(function (i) { return i.ticker; })) h += '<p class="soon" style="margin:-4px 0 16px">Prices need the latest Code.gs (API 5); until then ideas are listed without charts.</p>';
  else loadPrices().then(function (changed) { if (changed && UI.page === 'ideas') draw(); });
  syncInbox().then(function (n) { if (n && UI.page === 'ideas') { toast('Claude’s updates arrived'); loadPrices(true).then(function () { draw(); }); draw(); } });
  var view = UI.idView || 'ideas';
  h += '<span class="seg2 id-views" role="radiogroup" aria-label="View">' + [['ideas', 'Ideas'], ['holdings', 'Holdings'], ['tax', 'Tax year']].map(function (o) {
    return '<button role="radio" aria-checked="' + (view === o[0]) + '" class="' + (view === o[0] ? 'on' : '') + '" data-act="idview" data-v="' + o[0] + '">' + o[1] + '</button>'; }).join('') + '</span>';
  if (view === 'holdings') return h + workHTML(list) + costHTML() + holdingsHTML(list);
  if (view === 'tax') return h + taxHTML();
  if (UI.idea) { var one = list.filter(function (i) { return i.id === UI.idea; })[0]; if (one) return h + ideaHTML(one); UI.idea = ''; }
  h += '<section class="card id-list"><h3>Your ideas<span class="r">since mentioned · vs world (' + esc(bench()) + ')</span></h3>';
  h += list.length ? listHTML(list) : '<p class="soon">No ideas yet. Tell me about one in the chat, or add it here.</p>';
  h += '<div class="bh-btns" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><button class="btn primary" data-act="idadd">+ Add an idea</button>' +
    ((UI.api || 1) >= 6 ? '<button class="btn" data-act="idsync">Check for Claude’s updates</button>' : '') + '</div>' + (UI.idAdd ? addHTML() : '') + '</section>';
  // order agreed 16.12.2026: ideas, tick list, available, buy list, split, track record, concentration, brokers
  h += propsHTML();
  h += availHTML();
  h += buyListHTML(list);
  h += '<section class="card"><h3>Your split: core and ideas<span class="r">checked every Friday</span></h3>' + allocHTML(list) + '</section>';
  h += trackHTML(list, bench(), 'world fund (' + bench() + ')', latest);
  h += capHTML(list, latest);
  h += brokersHTML(investable(), stockSlice(list));
  if (UI.ideasErr) h += '<p class="neg">Prices: ' + esc(UI.ideasErr) + '</p>';
  return h;
}
// one row of the list
function rowHTML(i, S) {
  var st = i.ticker ? stats(i) : null, v = latest(i), B = backers(i), M = mentions(i);
  return '<div class="id-li' + (S && S.hit ? ' hit' : '') + '"><button class="id-row" data-act="idopen" data-id="' + esc(i.id) + '"><span class="id-n"><b>' + esc(i.name) + (i.ticker ? ' · ' + esc(i.ticker) : '') + (B.split ? ' <span class="id-split">investors split</span>' : '') + (S && S.hit ? ' <span class="id-hitl">● trigger hit</span>' : '') + '</b>' +
    '<small>' + (M.length > 1 ? M.length + ' mentions · first ' + dm(i.date) : dm(i.date) + (i.source && !B.list.length ? ' · ' + esc(i.source) : '')) + (v && v.pct > 0 ? ' · <b class="num">' + v.pct + '%</b> of investing' : v && v.verdict === 'hold' ? ' · <b>hold</b>: keep, no new money' : v && v.verdict === 'sell' ? ' · <b class="neg">sell</b>' : '') + '</small>' +
    chipsHTML(B) + (v && v.verdict === 'watch' || !v ? trigHTML(i, S) : '') + '</span>' + spark(st) +
    '<span class="id-c num">' + (st ? '<span class="' + (st.chg >= 0 ? 'pos' : 'neg') + '">' + pct(st.chg) + '</span>' + (st.bchg !== null ? '<small>world ' + pct(st.bchg) + '</small>' : '') : '<small>' + (i.ticker ? 'price…' : 'no ticker') + '</small>') + '</span></button>' +
    '<button class="iconbtn id-x" data-act="iddel" data-id="' + esc(i.id) + '" aria-label="Delete ' + esc(i.name) + '" title="Delete">×</button></div>';
}
var WATCH_SHOWN = 6;
function listHTML(all) {
  // investor filter
  var who = UI.idWho || '', counts = { '':all.length, mine:0 };
  INVESTORS.forEach(function (x) { counts[x.k] = 0; });
  all.forEach(function (i) { var B = backers(i); if (B.mine) counts.mine++; B.list.forEach(function (b) { counts[b.inv.k]++; }); });
  var opts = [['', 'All']].concat(INVESTORS.filter(function (x) { return counts[x.k]; }).map(function (x) { return [x.k, x.n]; })).concat(counts.mine ? [['mine', 'Yours']] : []);
  if (who && !counts[who]) who = '';
  var h = '<div class="id-who" role="radiogroup" aria-label="Filter by investor">' + opts.map(function (o) {
    return '<button role="radio" aria-checked="' + (who === o[0]) + '" class="chip' + (who === o[0] ? ' on' : '') + '" data-act="idwho" data-v="' + o[0] + '">' + o[1] + ' <small>' + counts[o[0]] + '</small></button>'; }).join('') + '</div>';
  var list = all.filter(function (i) { if (!who) return true; var B = backers(i); return who === 'mine' ? B.mine : B.list.some(function (b) { return b.inv.k === who; }); });
  var plan = [], watch = [], pass = [];
  list.forEach(function (i) { var v = latest(i); if (v && (v.pct > 0 || v.verdict === 'hold')) plan.push(i); else if (v && (v.verdict === 'pass' || v.verdict === 'sell')) pass.push(i); else watch.push(i); });
  plan.sort(function (a, b) { return (latest(b).pct || 0) - (latest(a).pct || 0); });
  var W = watch.map(function (i) { return { i:i, S:trigState(i) }; });
  W.sort(function (a, b) { var x = a.S ? (a.S.hit ? 2 : a.S.T.k === 'note' ? 0.01 : a.S.close) : -1, y = b.S ? (b.S.hit ? 2 : b.S.T.k === 'note' ? 0.01 : b.S.close) : -1; return y - x; });
  var ideasP = plan.reduce(function (a, i) { return a + latest(i).pct; }, 0);
  h += '<div class="id-grp"><div class="id-gh"><b>In the plan <small>' + plan.length + '</small></b><span>' + (who ? '' : 'core at least ' + coreMin() + '% · ideas ' + ideasP + '%') + '</span></div>' +
    (who ? '' : '<div class="id-li core"><span class="id-n"><b>' + esc(CORE.name) + ' · ' + esc(CORE.sym.replace('.L', '')) + '</b><small>the core · see the split below</small></span><span class="id-c num"><b>≥ ' + coreMin() + '%</b></span></div>') +
    (plan.length ? plan.map(function (i) { return rowHTML(i, null); }).join('') : '<p class="soon">None' + (who ? ' from this investor' : '') + ' yet.</p>') + '</div>';
  var hits = W.filter(function (x) { return x.S && x.S.hit; }).length, open = UI.idWatchAll || W.length <= WATCH_SHOWN + 1;
  h += '<div class="id-grp"><div class="id-gh"><b>Watch <small>' + W.length + '</small></b><span>' + (hits ? '<b class="neg">' + hits + ' trigger' + (hits > 1 ? 's' : '') + ' hit</b> · ' : '') + 'closest to its trigger first</span></div>' +
    (open ? W : W.slice(0, WATCH_SHOWN)).map(function (x) { return rowHTML(x.i, x.S); }).join('') +
    (W.length > WATCH_SHOWN + 1 ? '<button class="id-fold" data-act="idfold" data-v="watch">' + (open ? 'Show fewer' : '+ ' + (W.length - WATCH_SHOWN) + ' more on watch') + '</button>' : '') + '</div>';
  if (pass.length) h += '<div class="id-grp"><button class="id-fold pass" data-act="idfold" data-v="pass" aria-expanded="' + !!UI.idPassOpen + '"><span><b>Pass</b> · ' + pass.length + (UI.idPassOpen ? '' : ' (' + esc(pass.map(function (i) { return i.name.replace(/ ×.*$/, ''); }).join(', ')) + ')') + '</span><b>' + (UI.idPassOpen ? 'hide' : 'show') + '</b></button>' +
    (UI.idPassOpen ? pass.map(function (i) { return rowHTML(i, null); }).join('') : '') + '</div>';
  return h;
}
// what you already own of this company through pensions, funds and the broker (from Wealth › Exposure)
function sectorLine(i) {
  var S = sectorFor(i.ticker); if (!S) return '';
  var d = Math.round(S.me - S.w);
  return '<p class="soon id-sec">Sector: <b>' + esc(S.s) + '</b>, ' + Math.round(S.me) + '% of your shares vs ' + Math.round(S.w) + '% in the world · ' +
    (d <= -2 ? 'adds where you’re ' + -d + ' points light' : d >= 2 ? 'adds to a sector you already hold ' + d + ' points more of' : 'about neutral for you') + '.</p>';
}
function ownedHTML(i) {
  if (!i.ticker) return '';
  var O = ownedFor(i.ticker); if (!O) return '';
  var sl = sectorLine(i);
  var L = latest(i), yr = L && L.pct > 0 ? investable() * L.pct / 100 * 12 : 0;
  if (!O.total) return '<div class="id-own"><b>You don’t own it yet</b><p class="soon">Not in your pensions, funds or holdings as far as the look-through shows' + (isEtf(i) ? ' (fund look-through counts companies, not the fund itself)' : '') + '.</p>' + sl + '</div>';
  return '<div class="id-own"><b>You already own about CHF ' + chf0(O.total) + '</b><span class="soon">' + (O.total / O.all * 100).toFixed(1) + '% of everything looked through</span>' +
    O.parts.map(function (p) { return '<div class="ow-l"><span>' + esc(p.n) + '</span><span class="num">' + chf0(p.v) + '</span></div>'; }).join('') +
    (yr ? '<p class="soon">Your ' + L.pct + '% adds about CHF ' + chf0(yr / 12) + ' a month at what’s available now, about ' + chf0(yr) + ' in a year, next to the ' + chf0(O.total) + ' you hold through the rest.</p>' : '') +
    sl + '<p class="soon">From Wealth › Exposure; amounts inside funds are estimates.</p></div>';
}
// the trigger card on an idea's page: what would move it, how close, move it up, or set your own
function trigCardHTML(i) {
  var S = trigState(i), L = latest(i), ed = UI.idTrigEdit === i.id, T = i.trigger || { k:'below', v:'', to:{ r:'small', p:3 }, why:'' };
  if (L && L.pct > 0 && !S && !ed) return '';
  var h = '<section class="card id-tcard"><h3>Trigger<span class="r">' + (S ? 'set by ' + esc(S.T.by === 'you' ? 'you' : 'Claude') + ' · ' + dm(S.T.d) : 'what would move it') + '</span></h3>';
  if (S && !ed) {
    h += '<div class="id-trow">' + trigHTML(i, S) + '</div>';
    if (S.hit && S.T.to) h += '<p class="id-note">The trigger is hit. Moving it up makes it <b>' + esc(toLabel(S.T.to)) + '</b> in your split from today. Nothing is bought until you do it at your broker.</p>';
    h += '<div class="bh-btns" style="display:flex;gap:8px;flex-wrap:wrap">' + (S.hit && S.T.to ? '<button class="btn primary" data-act="idtrigup" data-id="' + esc(i.id) + '">Move up to ' + esc(toLabel(S.T.to)) + '</button>' : '') +
      '<button class="btn" data-act="idtrigedit" data-id="' + esc(i.id) + '">Change</button><button class="btn" data-act="idtrigdel" data-id="' + esc(i.id) + '">Remove</button></div>';
  } else if (!ed) {
    h += '<p class="soon">No trigger yet. Set a price or a date that would make you look again; the Friday check also adds one from my view.</p><div class="bh-btns"><button class="btn" data-act="idtrigedit" data-id="' + esc(i.id) + '">Add a trigger</button></div>';
  } else {
    var kinds = [['below', 'price below'], ['above', 'price above'], ['date', 'on a date'], ['note', 'in words']], k = UI.idTrigK || T.k || 'below';
    h += '<div class="id-ted"><div class="f"><span>When</span><span class="seg2" role="radiogroup" aria-label="Trigger kind">' + kinds.map(function (o) {
        return '<button role="radio" aria-checked="' + (k === o[0]) + '" class="' + (k === o[0] ? 'on' : '') + '" data-act="idtrigk" data-v="' + o[0] + '">' + o[1] + '</button>'; }).join('') + '</span></div>' +
      '<label class="bh-inp"><span>' + (k === 'date' ? 'Date' : k === 'note' ? 'Condition' : 'Price' + (i.ticker && px(i.ticker) && px(i.ticker).currency ? ' (' + esc(px(i.ticker).currency) + ')' : '')) + '</span><input id="trV" ' + (k === 'date' ? 'type="date"' : k === 'note' ? 'autocomplete="off"' : 'inputmode="decimal" autocomplete="off"') + ' value="' + esc(String(T.k === k ? T.v : '')) + '"></label>' +
      '<label class="bh-inp"><span>Then</span><select id="trR"><option value="small"' + (T.to && T.to.r === 'small' ? ' selected' : '') + '>small position</option><option value="watch"' + (T.to && T.to.r === 'watch' ? ' selected' : '') + '>look again (stays on watch)</option></select></label>' +
      '<label class="bh-inp"><span>Share %</span><input id="trP" inputmode="decimal" value="' + esc(String(T.to && T.to.p !== undefined ? T.to.p : 3)) + '"></label>' +
      '<label class="bh-inp"><span>Why</span><input id="trW" autocomplete="off" value="' + esc(T.why || '') + '" placeholder="e.g. about 1.4× book value"></label>' +
      (UI.idErr ? '<p class="neg">' + esc(UI.idErr) + '</p>' : '') +
      '<div class="bh-btns" style="display:flex;gap:8px"><button class="btn primary" data-act="idtrigsave" data-id="' + esc(i.id) + '">Save trigger</button><button class="btn" data-act="idtrigedit" data-id="">Cancel</button></div>' +
      '<p class="soon">A trigger you set stays until you change it; the Friday check won’t overwrite it. Triggers never buy anything.</p></div>';
  }
  return h + '</section>';
}
function addHTML() {
  return '<div class="id-add"><b>Paste the code from Claude</b><textarea id="idCode" rows="3" placeholder="FFIDEA:…" aria-label="Code from Claude"></textarea>' +
    '<div class="bh-btns" style="display:flex;gap:8px"><button class="btn primary" data-act="idpaste">Add from code</button></div>' +
    '<b style="margin-top:10px">Or add it yourself</b>' +
    '<label class="bh-inp"><span>Name</span><input id="idName" autocomplete="off" placeholder="e.g. Novartis"></label>' +
    '<label class="bh-inp"><span>Ticker (Yahoo)</span><input id="idTicker" autocomplete="off" autocapitalize="characters" placeholder="NOVN.SW"></label>' +
    '<label class="bh-inp"><span>Mentioned on</span><input id="idDate" type="date" value="' + ymd(today()) + '"></label>' +
    '<label class="bh-inp"><span>Where you heard it</span><input id="idSource" autocomplete="off" placeholder="podcast, colleague…"></label>' +
    '<div class="bh-btns" style="display:flex;gap:8px"><button class="btn" data-act="idsave">Save idea</button><button class="btn" data-act="idadd">Cancel</button></div>' +
    (UI.idErr ? '<p class="neg">' + esc(UI.idErr) + '</p>' : '') + '</div>';
}
function ideaHTML(i) {
  var st = i.ticker ? stats(i) : null;
  var h = '<p style="margin:-6px 0 14px"><button class="linkbtn" data-act="idopen" data-id="">‹ All ideas</button></p>';
  h += '<section class="card"><h3>' + esc(i.name) + (i.ticker ? ' · ' + esc(i.ticker) : '') + '<span class="r">' + (mentions(i).length > 1 ? mentions(i).length + ' mentions · first ' : 'mentioned ') + pd(i.date).toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric' }) + (i.source && mentions(i).length < 2 ? ' · ' + esc(i.source) : '') + '</span></h3>';
  if (st) {
    h += '<div class="id-facts"><div><b class="num">' + fmtP(st.entry) + '</b><span>price when mentioned' + (st.cur ? ' · ' + esc(st.cur) : '') + '</span></div><div><b class="num">' + fmtP(st.last) + '</b><span>' + dm(st.lastDate) + '</span></div>' +
      '<div><b class="num ' + (st.chg >= 0 ? 'pos' : 'neg') + '">' + pct(st.chg) + '</b><span>since mentioned</span></div>' +
      '<div><b class="num">' + (st.bchg !== null ? (st.chg - st.bchg >= 0 ? '+' : '−') + Math.abs(st.chg - st.bchg).toFixed(1) + ' pts' : '—') + '</b><span>vs world ETF</span></div></div>' + bigChart(st, i) + compareHTML(st);
  } else h += '<p class="soon">' + (i.ticker ? ((UI.api || 1) < 5 ? 'Prices need the latest Code.gs (API 5).' : (pxCache()[i.ticker] && pxCache()[i.ticker].error ? 'No prices for ' + esc(i.ticker) + ': ' + esc(pxCache()[i.ticker].error) + '. Check the ticker as Yahoo Finance writes it (e.g. NOVN.SW, VWRL.SW, AAPL).' : 'Loading prices…')) : 'No ticker: nothing to chart. Add one to follow the price.') + '</p>';
  h += ownedHTML(i);
  h += '</section>';
  h += trigCardHTML(i);
  var L = latest(i), inv = investable(), checks = i.checks || [];
  h += '<section class="card"><h3>Recommendation<span class="r">' + (L ? 'as of ' + dm(L.date) : '') + '</span></h3>' +
    (L ? '<div class="id-rec">' + verdictPill(L.verdict) + '<span><b class="num">' + (L.pct > 0 ? L.pct + '%' : '0%') + '</b> of what you invest' + (L.pct > 0 && inv ? ' → <b class="num">' + fmtCHF.format(Math.round(inv * L.pct / 100)) + '</b> this period' : '') + '</span></div>' : '<p class="soon">No recommendation yet.</p>') +
    (checks.length ? '<div class="lbl" style="margin-top:12px">Verdict track · every Friday</div><table class="id-tab id-track"><thead><tr><th>Date</th><th>Verdict</th><th>Share</th><th>Price</th></tr></thead><tbody>' +
      checks.map(function (c, k) {
        var prev = checks[k + 1] || (i.views || []).slice(-1)[0], moved = prev && prev.verdict !== c.verdict;
        return '<tr><td>' + dm(c.date) + '</td><td>' + (moved ? '<b>' + esc((VERDICTS[c.verdict] || VERDICTS.watch)[0]) + '</b> <small>changed</small>' : esc((VERDICTS[c.verdict] || VERDICTS.watch)[0])) + '</td><td class="num">' + (c.pct === null ? '—' : c.pct + '%') + '</td><td class="num">' + (c.price ? fmtP(c.price) : '—') + '</td></tr>' +
          (c.note ? '<tr class="note"><td colspan="4">' + esc(c.note) + '</td></tr>' : '');
      }).join('') + '</tbody></table>' : '') + '</section>';
  var views = i.views || [], M = mentions(i);
  if (M.length > 1) {
    var full = i.ticker ? px(i.ticker) : null, wb = px(bench());
    var ownerOf = function (v, M) {   // a view belongs to the mention with its source; older views without one go to the latest mention on or before their date
      if (v.source) for (var q = 0; q < M.length; q++) if ((M[q].source || '') === v.source) return q;
      var o = 0; M.forEach(function (m, q) { if (m.date <= v.date) o = q; }); return o;
    };
    h += '<section class="card id-views"><h3>Mentions<span class="r">each on its own · latest first</span></h3>' + M.slice().reverse().map(function (mm, rk) {
      var k = M.length - 1 - rk, mine = views.filter(function (v) { return ownerOf(v, M) === k; });
      var sx = sinceEntry(full, mm.date), bx = sinceEntry(wb, mm.date), ch = sx ? (sx.closes[sx.closes.length - 1] / sx.closes[0] - 1) * 100 : null, bc = bx ? (bx.closes[bx.closes.length - 1] / bx.closes[0] - 1) * 100 : null;
      return '<article class="id-mention"><div class="id-mh"><span class="id-mn">' + (k + 1) + '</span><b>' + pd(mm.date).toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric' }) + '</b>' + (mm.source ? '<span class="soon">' + esc(mm.source) + (mm.act ? ' · <b class="' + (UPS[mm.act] ? 'pos' : DOWNS[mm.act] ? 'neg' : '') + '">' + esc(mm.act) + (mm.note ? ' ' + esc(mm.note) : '') + '</b>' : '') + '</span>' : '') +
        (sx ? '<span class="num r">' + fmtP(sx.closes[0]) + ' then · <span class="' + (ch >= 0 ? 'pos' : 'neg') + '">' + pct(ch) + '</span> since' + (bc !== null ? ' · world ' + pct(bc) : '') + '</span>' : '') + '</div>' +
        (mine.length ? mine.map(function (v, j) { return '<div class="id-view' + (j ? ' old' : '') + '"><div class="id-vh"><span class="lbl">' + pd(v.date).toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric' }) + '</span>' + verdictPill(v.verdict) + '</div>' + viewText(v.text) + '</div>'; }).join('') : '<p class="soon">No view written for this mention.</p>') + '</article>';
    }).join('');
    h += '<div class="id-add" style="margin-top:12px"><b>Paste a new view from Claude</b><textarea id="idCode" rows="2" placeholder="FFIDEA:…" aria-label="Code from Claude"></textarea>' +
      '<div class="bh-btns" style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" data-act="idpaste">Add view</button><button class="btn" data-act="iddel" data-id="' + esc(i.id) + '">Delete idea</button></div>' +
      (UI.idErr ? '<p class="neg">' + esc(UI.idErr) + '</p>' : '') + '</div></section>';
    return h;
  }
  h += '<section class="card id-views"><h3>Claude’s view' + (views.length > 1 ? 's' : '') + '<span class="r">' + (views.length ? 'latest first' : '') + '</span></h3>';
  h += views.length ? views.map(function (v, k) {
    return '<article class="id-view' + (k ? ' old' : '') + '"><div class="id-vh"><span class="lbl">' + pd(v.date).toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric' }) + '</span>' + verdictPill(v.verdict) + '</div>' + viewText(v.text) + '</article>';
  }).join('') : '<p class="soon">No view yet. Ask me about ' + esc(i.name) + ' in the chat and paste the code here.</p>';
  h += '<div class="id-add" style="margin-top:12px"><b>Paste a new view from Claude</b><textarea id="idCode" rows="2" placeholder="FFIDEA:…" aria-label="Code from Claude"></textarea>' +
    '<div class="bh-btns" style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" data-act="idpaste">Add view</button><button class="btn" data-act="iddel" data-id="' + esc(i.id) + '">Delete idea</button></div>' +
    (UI.idErr ? '<p class="neg">' + esc(UI.idErr) + '</p>' : '') + '</div></section>';
  return h;
}
function ideasLine() { var n = ideas().length; return n ? n + ' idea' + (n === 1 ? '' : 's') + ' tracked' : 'investing ideas you hear about'; }

// move a watch idea up when its trigger is hit: logged as a check from you, the trigger is then cleared
function trigUp(id) {
  var i = ideas().filter(function (x) { return x.id === id; })[0]; if (!i || !i.trigger || !i.trigger.to) return Promise.resolve();
  var T = i.trigger, S = trigState(i);
  i.checks = [{ date:ymd(today()), verdict:T.to.r, pct:+T.to.p || 0, note:'Moved up by you: trigger hit (' + (S ? S.txt : '') + ')' + (T.why ? ' · ' + T.why : ''), price:S && S.last ? Math.round(S.last * 100) / 100 : null }].concat(i.checks || []);
  delete i.trigger; return saveIdea(i);
}
function trigSave(id) {
  var i = ideas().filter(function (x) { return x.id === id; })[0]; if (!i) return Promise.resolve(false);
  var k = UI.idTrigK || (i.trigger && i.trigger.k) || 'below', raw = (($('trV') || {}).value || '').trim(), v = raw;
  if (k === 'below' || k === 'above') { v = parseFloat(raw.replace(/[’',\s]/g, '')); if (!(v > 0)) { UI.idErr = 'Enter a price, e.g. 515'; return Promise.resolve(false); } }
  if (k === 'date' && !/^\d{4}-\d\d-\d\d$/.test(raw)) { UI.idErr = 'Pick a date'; return Promise.resolve(false); }
  if (k === 'note' && !raw) { UI.idErr = 'Describe the condition'; return Promise.resolve(false); }
  var r = ($('trR') || {}).value || 'small', p = parseFloat(($('trP') || {}).value) || 0;
  setTrigger(i, { k:k, v:v, to:{ r:r, p:r === 'small' ? Math.min(5, Math.max(0, p)) : 0 }, why:(($('trW') || {}).value || '').trim() }, 'you');
  UI.idErr = ''; return saveIdea(i).then(function () { return true; });
}
function trigDel(id) { var i = ideas().filter(function (x) { return x.id === id; })[0]; if (!i) return Promise.resolve(); delete i.trigger; return saveIdea(i); }

export { dedupeIdeas, blToggle, blRecord, propsApply, propTotal, propsPending, syncInbox, latest, ideas, ideasHTML, ideasLine, addFromCode, addManual, decodeCode, loadPrices, BENCH_DEFAULT, trigUp, trigSave, trigDel, trigState, backers, applyInbox };

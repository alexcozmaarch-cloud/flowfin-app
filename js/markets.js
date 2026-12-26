// FlowFin · Markets: the signal track record from the weekly and monthly market scans.
// The source of truth is the tracker dashboard (https://claude.ai/artifact/54QddHi4oMSu3zo5pJd2tx); after each scan
// Claude drops a copy into the Drive inbox ('markets' key) and the app keeps it in Settings (split over a few rows,
// because one Sheet cell holds at most 50,000 characters). Built 18.12.2026.
// Shared settings and state (DATA, UI …) are globals from js/config.js.
import { esc, pd, today } from './core.js';
import { topbar } from './nav.js';
import { saveSetting } from './settings.js';
import { setting } from './transactions.js';

var TRACKER = 'https://claude.ai/artifact/54QddHi4oMSu3zo5pJd2tx';
var CHUNK = 45000;

// keep only what the page shows, so the copy stays small
function slim(m) {
  var keep = ['signal_id', 'report', 'issued', 'asset', 'asset_class', 'setup', 'direction', 'ref_price', 'entry_low', 'entry_high', 'stop', 'target1', 'target2',
    'status', 'thesis', 'entry', 'risk', 'expires', 'filled', 'result', 'r_target1', 'r_target2', 'r', 'r_banked', 'closed', 'rules'];
  var last = {};
  (m.checks || []).forEach(function (c) { var o = last[c.signal_id]; if (!o || String(c.date) > String(o.date)) last[c.signal_id] = { date:c.date, price:c.price }; });
  var out = { at:m.at || '', signals:(m.signals || []).map(function (s) { var o = {}; keep.forEach(function (k) { if (s[k] !== undefined && s[k] !== null && s[k] !== '') o[k] = s[k]; }); if (last[s.signal_id]) o.last = last[s.signal_id]; return o; }) };
  var I = m.inducements;
  if (I && I.timeframes) out.ind = { rules:I.rules || '', frozen:I.frozen || '', run_at:I.run_at || m.at || '', timeframes:I.timeframes,
    signals:(I.signals || []).slice(-60).map(function (x) { return { tf:x.tf, dir:x.dir, entry:x.entry, stop:x.stop, target:x.target, r:x.r, how:x.how, time:x.time, exit:x.exit }; }) };
  return out;
}
function marketsSave(m) {
  var txt = JSON.stringify(slim(m)), parts = [];
  for (var i = 0; i < txt.length; i += CHUNK) parts.push(txt.slice(i, i + CHUNK));
  var chain = saveSetting('markets_n', String(parts.length));
  parts.forEach(function (p, k) { chain = chain.then(function () { return saveSetting('markets_' + k, p); }); });
  return chain;
}
function marketsGet() {
  var n = +setting('markets_n', 0); if (!n) return null;
  var s = ''; for (var k = 0; k < n; k++) s += setting('markets_' + k, '');
  try { return JSON.parse(s); } catch (e) { return null; }
}

function num(v, ref) {
  if (v === null || v === undefined || v === '') return '—';
  var x = +v, a = Math.abs(+ref || x), d = a >= 1000 ? 0 : a >= 100 ? 1 : a >= 10 ? 2 : a >= 1 ? 4 : 4;
  if (a >= 1 && a < 10 && String(v).split('.')[1] && String(v).split('.')[1].length <= 2) d = 2;
  return x.toLocaleString('de-CH', { minimumFractionDigits:d, maximumFractionDigits:d });
}
function rTxt(r) { return r === null || r === undefined ? '—' : (r > 0 ? '+' : r < 0 ? '−' : '') + Math.abs(+r).toFixed(2) + ' R'; }
function dmy(s) { var d = pd(String(s).slice(0, 10)); return d.getDate() + ' ' + d.toLocaleDateString('en-GB', { month:'short' }) + ' ' + String(d.getFullYear()).slice(2); }
function isTrade(s) { return s.closed && s.r !== null && s.r !== undefined; }   // an expired setup never filled: not a trade
function oldRule(s) { return String(s.rules || 'v1') !== 'v2'; }

function statsOf(list) {
  var t = list.filter(isTrade), wins = t.filter(function (s) { return +s.r > 0; }).length, tot = t.reduce(function (a, s) { return a + (+s.r || 0); }, 0);
  return { n:t.length, wins:wins, win:t.length ? wins / t.length : null, tot:tot, avg:t.length ? tot / t.length : null, expired:list.filter(function (s) { return s.closed && !isTrade(s); }).length };
}
function statCol(title, sub, st) {
  return '<div class="mk-st"><div class="mk-sth">' + title + '<small>' + sub + '</small></div>' +
    (st.n ? '<div class="mk-row"><span>Closed trades</span><b class="num">' + st.n + '</b></div>' +
      '<div class="mk-row"><span>Win rate</span><b class="num">' + Math.round(st.win * 100) + '%</b><small>' + st.wins + ' of ' + st.n + '</small></div>' +
      '<div class="mk-row"><span>Average per trade</span><b class="num ' + (st.avg < 0 ? 'neg' : 'pos') + '">' + rTxt(st.avg) + '</b></div>' +
      '<div class="mk-row"><span>Total</span><b class="num ' + (st.tot < 0 ? 'neg' : 'pos') + '">' + rTxt(st.tot) + '</b></div>'
      : '<p class="mk-none">No closed trades yet.</p>') +
    (st.expired ? '<div class="mk-row mk-dim"><span>Expired, never filled</span><b class="num">' + st.expired + '</b></div>' : '') + '</div>';
}
function openCard(s) {
  var t = today(), exp = pd(String(s.expires).slice(0, 10)), left = Math.round((exp - t) / 864e5), long = /long/i.test(s.direction);
  var state = s.result === 'Waiting' ? 'Waiting for the zone' : s.result === 'Open – T1 banked' ? 'In the trade · target 1 banked' : 'In the trade';
  var ref = s.entry || s.entry_low;
  return '<div class="mk-card"><div class="mk-top"><span class="mk-asset">' + esc(s.asset) + '</span><span class="mk-dir ' + (long ? 'mk-up' : 'mk-down') + '">' + (long ? '▲ Long' : '▼ Short') + '</span></div>' +
    '<div class="mk-state">' + state + (s.filled ? ' since ' + dmy(s.filled) : '') + ' · ' + (oldRule(s) ? 'old rules' : 'new rules') + '</div>' +
    '<div class="mk-grid">' +
      '<span>Entry zone</span><b class="num">' + num(s.entry_low, ref) + ' – ' + num(s.entry_high, ref) + '</b>' +
      '<span>Stop</span><b class="num neg">' + num(s.stop, ref) + '</b>' +
      '<span>Targets</span><b class="num">' + num(s.target1, ref) + (s.target2 ? ' · ' + num(s.target2, ref) : '') + '</b>' +
      '<span>R to target 1</span><b class="num">' + (s.r_target1 ? (+s.r_target1).toFixed(2) + ' R' : '—') + (s.r_banked ? ' <small>· ' + rTxt(s.r_banked) + ' banked</small>' : '') + '</b>' +
      (s.result === 'Waiting' ? '<span>Zone expires</span><b class="num">' + dmy(s.expires) + ' <small>· ' + (left > 0 ? left + ' days left' : left === 0 ? 'today' : 'due') + '</small></b>'
        : '<span>Time exit by</span><b class="num">' + dmy(new Date(pd(String(s.issued).slice(0, 10)).getTime() + 84 * 864e5).toISOString()) + ' <small>· 12 weeks</small></b>') +
      (s.last ? '<span>Last check</span><b class="num">' + num(s.last.price, ref) + ' <small>· ' + dmy(s.last.date) + '</small></b>' : '') +
    '</div>' + (s.thesis ? '<details class="mk-why"><summary>Why, and the main risk</summary><p>' + esc(s.thesis) + '</p></details>' : '') + '</div>';
}

// ---- EUR/USD inducements (rules ind-v1, frozen 18.12.2026; scored by tools/inducements.py in the Saturday scan) ----
var TF = { '5m':{ name:'5 minutes', bias:'bias 1h + 4h', mins:5, exitBars:36 }, '15m':{ name:'15 minutes', bias:'bias 1h + 4h', mins:15, exitBars:32 }, '1h':{ name:'1 hour', bias:'bias 4h + daily', mins:60, exitBars:48 } };
function utc(s) { return new Date(String(s).replace(' ', 'T') + ':00Z'); }
function zh(d) { return d.toLocaleString('de-CH', { timeZone:'Europe/Zurich', day:'2-digit', month:'2-digit' }) + ' ' + d.toLocaleString('de-CH', { timeZone:'Europe/Zurich', hour:'2-digit', minute:'2-digit' }); }
function span(tf, v) { if (!v || !v.from) return ''; var days = Math.round((utc(v.to.length > 10 ? v.to : v.to + ' 00:00') - utc(v.from + ' 00:00')) / 864e5); return days > 400 ? Math.round(days / 365) + ' years' : days + ' days'; }
function spark(list, frozen) {
  var pts = [0], cut = -1, c = 0;
  list.forEach(function (x, i) { c += +x.r; pts.push(c); if (cut < 0 && String(x.time).slice(0, 10) >= frozen) cut = i; });
  if (pts.length < 3) return '';
  var lo = Math.min.apply(null, pts), hi = Math.max.apply(null, pts), rg = hi - lo || 1, W = 300, Hh = 54;
  var xy = pts.map(function (v, i) { return [i / (pts.length - 1) * W, 4 + (hi - v) / rg * (Hh - 8)]; });
  var line = function (a) { return a.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' '); };
  var before = cut < 0 ? xy : xy.slice(0, cut + 1), after = cut < 0 ? [] : xy.slice(cut);
  var zero = 4 + hi / rg * (Hh - 8);
  return '<svg class="ind-sp" viewBox="0 0 300 54" preserveAspectRatio="none" aria-hidden="true"><line x1="0" y1="' + zero.toFixed(1) + '" x2="300" y2="' + zero.toFixed(1) + '" stroke="var(--rule)" stroke-width=".75"/>' +
    (before.length > 1 ? '<polyline fill="none" stroke="var(--s3)" stroke-width="1.5" stroke-dasharray="3 3" points="' + line(before) + '"/>' : '') +
    (after.length > 1 ? '<polyline fill="none" stroke="var(--ink)" stroke-width="1.5" points="' + line(after) + '"/>' : '') + '</svg>' +
    '<div class="ind-split"><span><i class="d"></i>before ' + dmy(frozen) + '</span><span><i></i>tracked since</span></div>';
}
function rCls(v) { return v > 0 ? 'pos' : v < 0 ? 'neg' : ''; }
function indCard(tf, v, sigs, frozen) {
  var t = TF[tf], a = v && v.all;
  if (!a || !a.n) return '<div class="mk-card"><div class="mk-top"><span class="mk-asset">' + t.name + '</span><span class="mk-dir ind-tfs">' + t.bias + '</span></div><p class="mk-none">' + (v && v.note === 'no bars' ? 'No ' + tf + ' prices yet.' : 'No signals yet.') + '</p></div>';
  var bo = v.bias_only || {}, cf = v.coin_flip || {}, best = Math.max(bo.avg_r === undefined ? -9 : bo.avg_r, cf.avg_r === undefined ? -9 : cf.avg_r);
  var verdict = a.n < 100 ? 'Too few signals to tell (needs about 100).' : a.avg_r > best + 0.1 && a.avg_r > 0 ? 'Beating random entries so far.' : 'No edge yet: inducements do no better than random entries.';
  var tr = v.tracked_since_freeze;
  return '<div class="mk-card"><div class="mk-top"><span class="mk-asset">' + t.name + '</span><span class="mk-dir ind-tfs">' + t.bias + (span(tf, v) ? ' · ' + span(tf, v) : '') + '</span></div>' +
    '<div class="ind-big"><div><span>Signals</span><b>' + a.n + '</b></div><div><span>Won</span><b>' + Math.round(a.win * 100) + '%</b></div><div><span>Avg</span><b class="' + rCls(a.avg_r) + '">' + rTxt(a.avg_r) + '</b></div><div><span>Total</span><b class="' + rCls(a.total_r) + '">' + ((a.total_r > 0 ? '+' : a.total_r < 0 ? '−' : '') + Math.abs(+a.total_r).toFixed(1) + ' R') + '</b></div></div>' +
    spark(sigs.filter(function (x) { return x.r !== null && x.r !== undefined; }), frozen) +
    (tr && tr.n ? '<div class="mk-row"><span>Since ' + dmy(frozen) + ' only</span><b class="num ' + rCls(tr.avg_r) + '">' + rTxt(tr.avg_r) + '</b><small>' + tr.n + ' signals</small></div>' : '') +
    (bo.n ? '<div class="mk-row"><span>Bias only, random entries</span><b class="num ' + rCls(bo.avg_r) + '">' + rTxt(bo.avg_r) + '</b></div>' : '') +
    (cf.n ? '<div class="mk-row"><span>Coin flip at the same times</span><b class="num ' + rCls(cf.avg_r) + '">' + rTxt(cf.avg_r) + '</b></div>' : '') +
    '<p class="ind-verdict">' + verdict + '</p></div>';
}
function indHTML(I) {
  if (!I || !I.timeframes) return '';
  var frozen = I.frozen || '2026-12-18', S = I.signals || [];
  var open = S.filter(function (x) { return x.r === null || x.r === undefined; });
  var recent = S.filter(function (x) { return x.r !== null && x.r !== undefined; }).slice(-12).reverse();
  var h = '<section class="card"><h3>EUR/USD inducements<span class="r">rules ' + esc(I.rules || 'ind-v1') + '</span></h3>' +
    '<p class="mk-src">Sweeps of a recent high or low that close back inside, taken only with the bigger chart’s trend. Rules fixed on ' + dmy(frozen) + ', scored every Saturday' + (I.run_at ? ' (last ' + dmy(I.run_at) + ')' : '') + '. Results after costs (1 pip).</p>' +
    '<div class="mk-cards">' + ['5m', '15m', '1h'].map(function (tf) { return indCard(tf, I.timeframes[tf], S.filter(function (x) { return x.tf === tf; }), frozen); }).join('') + '</div>';
  h += '<h4 class="ind-h">Open now</h4>' + (open.length ? open.map(function (x) { var t0 = utc(x.time), long = x.dir === 'long', ex = new Date(t0.getTime() + TF[x.tf].exitBars * TF[x.tf].mins * 6e4);
    return '<div class="ind-open"><span>' + x.tf + ' · <b class="' + (long ? 'mk-up' : 'mk-down') + '">' + x.dir + '</b></span><span>since <b class="num">' + zh(t0) + '</b></span><span>entry <b class="num">' + num(x.entry, 1) + '</b></span><span>stop <b class="num">' + num(x.stop, 1) + '</b></span><span>target <b class="num">' + num(x.target, 1) + '</b></span><span>time exit <b class="num">' + zh(ex) + '</b></span></div>'; }).join('') : '<p class="mk-none">No open trade.</p>');
  if (recent.length) h += '<h4 class="ind-h">Recent signals</h4><div class="tablewrap"><table class="mk-tab ind-tab"><thead><tr><th>Time (Zurich)</th><th>Chart</th><th>Direction</th><th class="r">Entry</th><th class="r">Stop</th><th class="r">Target</th><th>Exit</th><th class="r">Result</th></tr></thead><tbody>' +
    recent.map(function (x) { var long = x.dir === 'long';
      return '<tr><td class="num">' + zh(utc(x.time)) + '</td><td>' + x.tf + '</td><td class="' + (long ? 'mk-up' : 'mk-down') + '">' + x.dir + '</td><td class="r num">' + num(x.entry, 1) + '</td><td class="r num">' + num(x.stop, 1) + '</td><td class="r num">' + num(x.target, 1) + '</td><td>' + esc(x.how) + '</td><td class="r num ' + rCls(x.r) + '">' + rTxt(x.r) + '</td></tr>'; }).join('') + '</tbody></table></div>';
  h += '<details class="mk-why ind-rules"><summary>The rules (' + esc(I.rules || 'ind-v1') + ')</summary><ul>' +
    '<li>Bigger-chart trend: 5m and 15m follow the 1h and 4h; 1h follows the 4h and daily. Both above their 50 average = longs only, both below = shorts only.</li>' +
    '<li>Inducement: price trades through the newest unbroken swing low (or high), then closes back inside within 2 bars. Each level counts once.</li>' +
    '<li>Entry on that close, stop just past the sweep, target 2R, time exit after 3h (5m), 8h (15m) or 2 days (1h).</li>' +
    '<li>07:00–17:00 UTC only. Costs 1 pip per trade. No news filter.</li>' +
    '<li>Compared with random entries in the same trend, and with a coin flip at the same times.</li></ul></details></section>';
  return h;
}

function marketsHTML() {
  var M = marketsGet(), h = topbar('Markets', false);
  if (M && !(M.signals || []).length && M.ind) return h + indHTML(M.ind) + '<p class="mk-foot">Technical levels, not financial advice.</p>';
  if (!M || !(M.signals || []).length) return h + '<section class="card"><h3>Signal track record</h3><p class="chartnote">Nothing here yet. After the next weekly scan (Saturday morning) a copy of the track record arrives here by itself.</p><p class="mk-foot">Technical levels, not financial advice.</p></section>';
  var S = M.signals, open = S.filter(function (s) { return !s.closed; }).sort(function (a, b) { return String(a.expires) < String(b.expires) ? -1 : 1; });
  var closed = S.filter(function (s) { return s.closed; }).sort(function (a, b) { return String(b.issued) < String(a.issued) ? -1 : String(b.issued) > String(a.issued) ? 1 : 0; });
  var vOld = statsOf(S.filter(oldRule)), vNew = statsOf(S.filter(function (s) { return !oldRule(s); })), all = statsOf(S);
  h += '<p class="mk-src">Copied from the <a href="' + TRACKER + '" target="_blank" rel="noopener">tracker dashboard</a>' + (M.at ? ' · ' + dmy(M.at) : '') + '. Weekly scan on Saturdays, monthly on the Friday between the 18th and the 24th.</p>';
  h += '<section class="card"><h3>Open and waiting<span class="r">' + open.length + '</span></h3>' + (open.length ? '<div class="mk-cards">' + open.map(openCard).join('') + '</div>' : '<p class="mk-none">No open setups.</p>') + '</section>';
  h += '<section class="card" data-fid="track-record"><h3>' + all.n + ' closed · ' + rTxt(all.tot) + ' so far<small class="ctl">Track record</small></h3>' +
    '<div class="mk-two">' + statCol('New rules', 'from 18 Dec 2026 (rules v2)', vNew) + statCol('Old rules', 'before 18 Dec (rules v1)', vOld) + '</div>' +
    '<p class="chartnote" style="margin:8px 0 0">R = the trade’s result in units of its risk (entry to stop). A full stop is −1 R. Expired setups never reached their zone and aren’t counted as trades. The two monthly setups of 18 Dec were picked under the old rules, so they count there.</p></section>';
  h += '<section class="card"><h3>Closed signals<span class="r">' + closed.length + '</span></h3><div class="tablewrap"><table class="mk-tab"><thead><tr><th>Issued</th><th>Asset</th><th>Result</th><th class="r">R</th></tr></thead><tbody>' +
    closed.map(function (s) { var long = /long/i.test(s.direction);
      return '<tr><td class="num">' + dmy(s.issued) + '</td><td>' + esc(s.asset.replace(/\s*\(.*\)$/, '')) + ' <span class="mk-d ' + (long ? 'mk-up' : 'mk-down') + '">' + (long ? '▲' : '▼') + '</span>' + (oldRule(s) ? '' : ' <span class="mk-v2">v2</span>') + '</td>' +
        '<td>' + esc(s.result) + '</td><td class="r num ' + (s.r > 0 ? 'pos' : s.r < 0 ? 'neg' : '') + '">' + rTxt(s.r) + '</td></tr>'; }).join('') +
    '</tbody></table></div></section>';
  h += indHTML(M.ind);
  return h + '<p class="mk-foot">Technical levels, not financial advice.</p>';
}

export { marketsHTML, marketsSave, marketsGet, slim, statsOf };

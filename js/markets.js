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
  return { at:m.at || '', signals:(m.signals || []).map(function (s) { var o = {}; keep.forEach(function (k) { if (s[k] !== undefined && s[k] !== null && s[k] !== '') o[k] = s[k]; }); if (last[s.signal_id]) o.last = last[s.signal_id]; return o; }) };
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

function marketsHTML() {
  var M = marketsGet(), h = topbar('Markets', false);
  if (!M || !(M.signals || []).length) return h + '<section class="card"><h3>Signal track record</h3><p class="chartnote">Nothing here yet. After the next weekly scan (Saturday morning) a copy of the track record arrives here by itself.</p><p class="mk-foot">Technical levels, not financial advice.</p></section>';
  var S = M.signals, open = S.filter(function (s) { return !s.closed; }).sort(function (a, b) { return String(a.expires) < String(b.expires) ? -1 : 1; });
  var closed = S.filter(function (s) { return s.closed; }).sort(function (a, b) { return String(b.issued) < String(a.issued) ? -1 : String(b.issued) > String(a.issued) ? 1 : 0; });
  var vOld = statsOf(S.filter(oldRule)), vNew = statsOf(S.filter(function (s) { return !oldRule(s); })), all = statsOf(S);
  h += '<p class="mk-src">Copied from the <a href="' + TRACKER + '" target="_blank" rel="noopener">tracker dashboard</a>' + (M.at ? ' · ' + dmy(M.at) : '') + '. Weekly scan on Saturdays, monthly on the Friday between the 18th and the 24th.</p>';
  h += '<section class="card"><h3>Open and waiting<span class="r">' + open.length + '</span></h3>' + (open.length ? '<div class="mk-cards">' + open.map(openCard).join('') + '</div>' : '<p class="mk-none">No open setups.</p>') + '</section>';
  h += '<section class="card"><h3>Track record<span class="r">' + all.n + ' closed trades · ' + rTxt(all.tot) + '</span></h3>' +
    '<div class="mk-two">' + statCol('New rules', 'from 18 Dec 2026 (rules v2)', vNew) + statCol('Old rules', 'before 18 Dec (rules v1)', vOld) + '</div>' +
    '<p class="chartnote" style="margin:8px 0 0">R = the trade’s result in units of its risk (entry to stop). A full stop is −1 R. Expired setups never reached their zone and aren’t counted as trades. The two monthly setups of 18 Dec were picked under the old rules, so they count there.</p></section>';
  h += '<section class="card"><h3>Closed signals<span class="r">' + closed.length + '</span></h3><div class="tablewrap"><table class="mk-tab"><thead><tr><th>Issued</th><th>Asset</th><th>Result</th><th class="r">R</th></tr></thead><tbody>' +
    closed.map(function (s) { var long = /long/i.test(s.direction);
      return '<tr><td class="num">' + dmy(s.issued) + '</td><td>' + esc(s.asset.replace(/\s*\(.*\)$/, '')) + ' <span class="mk-d ' + (long ? 'mk-up' : 'mk-down') + '">' + (long ? '▲' : '▼') + '</span>' + (oldRule(s) ? '' : ' <span class="mk-v2">v2</span>') + '</td>' +
        '<td>' + esc(s.result) + '</td><td class="r num ' + (s.r > 0 ? 'pos' : s.r < 0 ? 'neg' : '') + '">' + rTxt(s.r) + '</td></tr>'; }).join('') +
    '</tbody></table></div></section>';
  return h + '<p class="mk-foot">Technical levels, not financial advice.</p>';
}

export { marketsHTML, marketsSave, marketsGet, slim, statsOf };

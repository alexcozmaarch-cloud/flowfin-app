// FlowFin · Behaviour · What if I buy…: try a possible collectibles or personal purchase before making it and see what
// it does to your 30- and 90-day averages, this period's cap, the next period's cap (what goes over is borrowed from it,
// as the cap already works) and how long your usual pace takes to pay it off. Approved 16.12.2026 (mockup
// "Purchase simulator"). Nothing is saved: the purchases live on this screen until the app is closed.
import { addDays, chf0, daysBetween, esc, periodFor, today, ymd } from './core.js';

var SPAN_BACK = 45, SPAN_AHEAD = 150;
function dm(d) { return d.getDate() + '.' + (d.getMonth() + 1) + '.'; }
function st() { return UI.wi = UI.wi || { kind:'spec', pace:'none', items:[] }; }

// limits per period: collectibles = the cap (this period's as set, later ones from the % it's heading to);
// personal = your room for the period minus the collectibles cap
function limits(m) {
  var take = (m.mean && m.mean.takeHome) || m.now.f.takeHome || 0, hh = (m.mean && m.mean.household) || 0;
  var capNext = take * (m.nextPct || m.now.pct) / 100, capNow = m.now.cap || 0;
  var roomP = Math.max(0, take - hh);
  return { spec:{ now:capNow, next:capNext }, personal:{ now:Math.max(0, roomP - capNow), next:Math.max(0, roomP - capNext) } };
}
function perOf(L, k, p, cur) { return p.start.getTime() === cur.start.getTime() ? L[k].now : L[k].next; }
function lenOf(p) { return daysBetween(p.start, p.end) + 1; }

function model(m, dep) {
  var S = st(), k = S.kind, t = today(), cur = periodFor(t), L = limits(m), first = dep.first;
  var mine = S.items.filter(function (x) { return x.on && x.k === k; });
  var hist = dep.spendByDay(dep.ov, dep.r, addDays(t, -(90 + SPAN_BACK)), t);
  // your usual pace: the middle of your 30-day averages over the last 90 days (one big buy doesn't set it)
  var a30s = []; for (var i = 0; i < 90; i++) { var d0 = addDays(t, -i); if (daysBetween(first, d0) >= 13) a30s.push(dep.movingAvg(hist, k, d0, 30, first)); }
  a30s.sort(function (a, b) { return a - b; });
  var usual = a30s.length ? a30s[Math.floor(a30s.length / 2)] : 0;
  function build(withBuys) {
    var mp = {}; Object.keys(hist).forEach(function (key) { mp[key] = { personal:hist[key].personal, spec:hist[key].spec }; });
    for (var j = 1; j <= SPAN_AHEAD; j++) { var key = ymd(addDays(t, j)); mp[key] = { personal:0, spec:0 }; if (S.pace === 'usual') mp[key][k] = usual; }
    if (withBuys) mine.forEach(function (x) { var key = ymd(x.d < t ? t : x.d); mp[key] = mp[key] || { personal:0, spec:0 }; mp[key][k] += x.a; });
    var out = [];
    for (var q = -SPAN_BACK; q <= SPAN_AHEAD; q++) { var d = addDays(t, q); if (d < first) continue; out.push({ d:d, a30:dep.movingAvg(mp, k, d, 30, first), a90:dep.movingAvg(mp, k, d, 90, first), cap:perOf(L, k, periodFor(d), cur) / 30 }); }
    return out;
  }
  var W = build(true), O = build(false);
  var used = k === 'spec' ? m.now.f.specNet : m.now.f.personal;
  var inThis = mine.filter(function (x) { return x.d <= cur.end; }).reduce(function (s, x) { return s + x.a; }, 0);
  var nxt = periodFor(addDays(cur.end, 1)), inNext = mine.filter(function (x) { return x.d >= nxt.start && x.d <= nxt.end; }).reduce(function (s, x) { return s + x.a; }, 0);
  var capThis = perOf(L, k, cur, cur), capNext = L[k].next, over = Math.max(0, used + inThis - capThis);
  var nextUsual = S.pace === 'usual' ? usual * lenOf(nxt) : 0, nextLeft = capNext - over - inNext - nextUsual;
  var last = mine.reduce(function (a, x) { return x.d > a ? x.d : a; }, t), back = 'never', was = false;
  for (var z = 0; z < W.length; z++) { var w = W[z]; if (w.d < last) continue; if (w.a30 > w.cap) was = true; else if (was) { back = w.d; break; } }
  if (was && back === 'never') back = null;
  var tot = mine.reduce(function (s, x) { return s + x.a; }, 0), slack = capNext / 30 - usual, payDays = tot && slack > 0 ? Math.ceil(tot / slack) : null;
  var periods = [], p = cur;
  for (var n = 0; n < 4; n++) {
    var c = perOf(L, k, p, cur), buys = mine.filter(function (x) { return (x.d < t ? t : x.d) >= p.start && (x.d < t ? t : x.d) <= p.end; }).reduce(function (s, x) { return s + x.a; }, 0);
    var sp = n === 0 ? used : (S.pace === 'usual' ? usual * lenOf(p) : 0);
    periods.push({ p:p, cap:c, spent:sp, buys:buys });
    p = periodFor(addDays(p.end, 1));
  }
  // carry what goes over into the next period's cap, as the real cap does
  var owed = 0; periods.forEach(function (x) { var eff = x.cap - owed; x.cap = Math.max(0, eff); x.left = eff - x.spent - x.buys; owed = Math.max(0, -x.left); });   // a debt bigger than one cap keeps running into the next
  return { k:k, W:W, O:O, mine:mine, used:used, inThis:inThis, inNext:inNext, capThis:capThis, capNext:capNext, over:over, nextLeft:nextLeft, back:back, usual:usual, slack:slack, payDays:payDays, tot:tot, cur:cur, nxt:nxt, periods:periods };
}

function whatIfHTML(m, dep) {
  if (!m || !m.now || !m.now.p) return '';
  var S = st(), M = model(m, dep), k = M.k, nm = k === 'spec' ? 'collectibles' : 'personal', col = k === 'spec' ? 'var(--signal)' : 'var(--ink)';
  var seg = function (act, v, cur, label) { return '<button role="radio" aria-checked="' + (v === cur) + '" class="' + (v === cur ? 'on' : '') + '" data-act="' + act + '" data-v="' + v + '">' + label + '</button>'; };
  var h = '<section class="card bh-card wi-card"><h3>What if I buy… <span class="r"><span class="seg2" role="radiogroup" aria-label="Spending after it">' + seg('wipace', 'none', S.pace, 'Nothing else') + seg('wipace', 'usual', S.pace, 'At my usual pace') + '</span></span></h3>' +
    '<div class="wi-form"><label class="bh-inp"><span>For</span><span class="seg2" role="radiogroup" aria-label="Kind">' + seg('wikind', 'spec', k, 'Collectibles') + seg('wikind', 'personal', k, 'Personal') + '</span></label>' +
    '<label class="bh-inp"><span>What</span><input id="wiN" autocomplete="off" placeholder="PSA 10 Umbreon" value="' + esc(S.draftN || '') + '"></label>' +
    '<label class="bh-inp"><span>CHF</span><input id="wiA" type="number" inputmode="decimal" min="1" step="1" value="' + esc(S.draftA || '') + '"></label>' +
    '<label class="bh-inp"><span>When</span><input id="wiD" type="date" value="' + esc(S.draftD || ymd(today())) + '"></label>' +
    '<button class="btn primary" data-act="wiadd">Add</button></div>' + (S.err ? '<p class="neg" style="margin:0">' + esc(S.err) + '</p>' : '');
  var all = S.items.filter(function (x) { return x.k === k; });
  h += '<div class="wi-chips">' + (all.length ? all.map(function (x) { var i = S.items.indexOf(x);
    return '<span class="wi-chip' + (x.on ? '' : ' off') + '"><button data-act="wion" data-i="' + i + '" aria-pressed="' + x.on + '" title="' + (x.on ? 'Leave out' : 'Count it') + '">' + esc(x.n) + ' · ' + dm(x.d) + ' <b class="num">' + chf0(x.a) + '</b></button><button class="iconbtn" data-act="wix" data-i="' + i + '" aria-label="Remove ' + esc(x.n) + '">×</button></span>'; }).join('') :
    '<span class="soon">Add a possible ' + nm + ' purchase to see what it does to your averages and your cap.</span>') + '</div>';
  if (M.mine.length) {
    var tooMuch = M.used + M.inThis > M.capThis;
    h += '<div class="wo-hero"><div><b class="num' + (tooMuch ? ' neg' : '') + '">' + chf0(M.used + M.inThis) + ' / ' + chf0(M.capThis) + '</b><span>' + nm + ' this period with it</span></div>' +
      '<div><b class="num' + (M.nextLeft < 0 ? ' neg' : '') + '">' + chf0(M.nextLeft) + '</b><span>left of next period’s ' + chf0(M.capNext) + (M.over ? ' after ' + chf0(M.over) + ' borrowed' : '') + (S.pace === 'usual' ? ', at your usual pace' : '') + '</span></div>' +
      '<div><b class="num">' + (M.back === 'never' ? 'never over' : M.back ? dm(M.back) : 'not in 5 months') + '</b><span>' + (M.back === 'never' ? 'the 30-day average stays under the ' + (k === 'spec' ? 'cap' : 'limit') : '30-day average back under' + (M.back ? ' · in ' + daysBetween(today(), M.back) + ' days' : '')) + '</span></div>' +
      '<div><b class="num">' + (M.payDays ? M.payDays + ' days' : '—') + '</b><span>' + (M.payDays ? 'to pay it off at your usual pace (' + M.usual.toFixed(1) + ' a day vs ' + (M.capNext / 30).toFixed(1) + ')' : 'your usual pace already uses the whole ' + (k === 'spec' ? 'cap' : 'limit') + ': it never pays off without spending less') + '</span></div></div>';
    var verdict, ok = false;
    if (M.over > 0) verdict = '<b>Over this period’s ' + (k === 'spec' ? 'cap' : 'limit') + ' by ' + chf0(M.over) + '.</b> That comes off the next period, so ' + dm(M.nxt.start) + ' starts with ' + chf0(Math.max(0, M.capNext - M.over)) + ' instead of ' + chf0(M.capNext) + '.' +
      (M.inThis > 0 ? (function () { var after = M.capNext - M.inThis - M.inNext - (S.pace === 'usual' ? M.usual * lenOf(M.nxt) : 0);
        return after >= 0 ? ' <b>Wait until ' + dm(M.nxt.start) + '</b> and it counts against the next period alone: ' + chf0(after) + ' left after it, nothing borrowed.'
          : ' Even after ' + dm(M.nxt.start) + ' it’s ' + chf0(-after) + ' more than that period’s ' + (k === 'spec' ? 'cap' : 'limit') + ': it takes about ' + Math.ceil((M.inThis + M.inNext) / Math.max(1, M.capNext)) + ' periods’ worth.'; })() : '');
    else if (M.nextLeft < 0) verdict = '<b>Fits this period, but the next one is spent:</b> ' + chf0(-M.nextLeft) + ' over from ' + dm(M.nxt.start) + '.';
    else { ok = true; verdict = '<b>Fits.</b> ' + chf0(M.capThis - M.used - M.inThis) + ' left this period.'; }
    h += '<p class="wi-verdict' + (ok ? ' ok' : '') + '">' + verdict + '</p>';
    h += '<div class="wo-keys"><span><svg width="22" height="10" aria-hidden="true"><line x1="0" x2="22" y1="5" y2="5" stroke="' + col + '" stroke-width="2.4"/></svg>30-day average with it</span>' +
      '<span><svg width="22" height="10" aria-hidden="true"><line x1="0" x2="22" y1="5" y2="5" stroke="' + col + '" stroke-width="1.6" stroke-dasharray="6 3"/></svg>90-day</span>' +
      '<span><svg width="22" height="10" aria-hidden="true"><line x1="0" x2="22" y1="5" y2="5" stroke="var(--s4)" stroke-width="2"/></svg>without it</span>' +
      '<span><svg width="22" height="10" aria-hidden="true"><line x1="0" x2="22" y1="5" y2="5" stroke="var(--signal)" stroke-dasharray="1.5 3" stroke-width="1.5"/></svg>' + (k === 'spec' ? 'cap a day' : 'personal limit a day (room minus the cap)') + '</span></div>' +
      '<div class="wo-chart">' + svg(M, col) + '</div>';
    h += '<div class="tablewrap"><table class="tx-t wi-t"><tr><th>Period</th><th class="r">' + (k === 'spec' ? 'Cap' : 'Limit') + '</th><th class="r">' + (S.pace === 'usual' ? 'Spent / usual' : 'Spent') + '</th><th class="r">Purchase</th><th class="r">Left</th></tr>' +
      M.periods.map(function (x) { return '<tr><td class="num">' + dm(x.p.start) + '–' + dm(x.p.end) + '</td><td class="r num">' + chf0(x.cap) + '</td><td class="r num">' + chf0(x.spent) + '</td><td class="r num">' + (x.buys ? chf0(x.buys) : '–') + '</td><td class="r num ' + (x.left < 0 ? 'neg' : 'pos') + '">' + chf0(x.left) + '</td></tr>'; }).join('') + '</table></div>';
  }
  h += '<p class="soon">' + (k === 'spec' ? 'The cap is ' + m.now.pct + '% of take-home now, heading to ' + m.nextPct + '% from ' + dm(M.nxt.start) : 'Your personal limit is your room (take-home minus household) less the collectibles cap.') +
    ' “At my usual pace” adds your typical ' + nm + ' spending (' + M.usual.toFixed(1) + ' a day: the middle of your 30-day averages, so one big buy doesn’t set it). What goes over in a period comes off the next. Nothing is saved here until you log the purchase.</p></section>';
  return h;
}

function svg(M, col) {
  var S = M.W, n = S.length; if (n < 2) return '';
  var W = 760, R = 52, PW = W - R, T = 14, B = 220, t = today();
  var x = function (i) { return i / (n - 1) * PW; };
  var vals = []; S.forEach(function (d, i) { vals.push(d.a30, d.a90, d.cap, M.O[i] ? M.O[i].a30 : 0); });
  var hi = Math.max.apply(null, vals.concat([10])) * 1.1, stp = [5, 10, 20, 25, 50, 100, 200].filter(function (s) { return hi / s <= 5; })[0] || 500;
  var y = function (v) { return B - v / hi * (B - T); }, g = '';
  for (var v = 0; v <= hi; v += stp) g += '<line x1="0" x2="' + PW + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '" stroke="var(--rule)"/><text x="' + (PW + 6) + '" y="' + (y(v) + 3.5).toFixed(1) + '" class="t">' + v + '</text>';
  // over the line: shaded under the 30-day average
  var bw = PW / (n - 1);
  S.forEach(function (d, i) { if (d.a30 > d.cap) g += '<rect x="' + (x(i) - bw / 2).toFixed(1) + '" width="' + (bw + 0.3).toFixed(1) + '" y="' + y(d.a30).toFixed(1) + '" height="' + (y(d.cap) - y(d.a30)).toFixed(1) + '" fill="var(--signal)" opacity=".12"/>'; });
  // new periods
  S.forEach(function (d, i) { if (i > 0 && d.d.getDate() === 10 && d.d > t) g += '<line x1="' + x(i).toFixed(1) + '" x2="' + x(i).toFixed(1) + '" y1="' + T + '" y2="' + (B + 4) + '" stroke="var(--rule)"/><text x="' + (x(i) + 3).toFixed(1) + '" y="' + (B + 16) + '" class="t">' + dm(d.d) + '</text>'; });
  var pl = function (arr, key, c, w, dash) { return '<polyline points="' + arr.map(function (d, i) { return x(i).toFixed(1) + ',' + y(d[key]).toFixed(1); }).join(' ') + '" fill="none" stroke="' + c + '" stroke-width="' + w + '"' + (dash ? ' stroke-dasharray="' + dash + '"' : '') + '/>'; };
  g += pl(S, 'cap', 'var(--signal)', 1.5, '1.5 3');
  g += pl(M.O, 'a30', 'var(--s4)', 2) + pl(M.O, 'a90', 'var(--s4)', 1.4, '6 3') + pl(S, 'a90', col, 1.6, '6 3') + pl(S, 'a30', col, 2.4);
  var ti = S.findIndex(function (d) { return d.d >= t; });
  if (ti >= 0) g += '<line x1="' + x(ti).toFixed(1) + '" x2="' + x(ti).toFixed(1) + '" y1="' + T + '" y2="' + B + '" stroke="var(--ink)"/><text x="' + (x(ti) + 4).toFixed(1) + '" y="' + (T + 8) + '" class="t" style="fill:var(--ink)">today</text>';
  M.mine.forEach(function (it) { var i = S.findIndex(function (d) { return d.d >= (it.d < t ? t : it.d); }); if (i < 0) return;
    g += '<circle cx="' + x(i).toFixed(1) + '" cy="' + (B - 6) + '" r="4" fill="' + col + '"/><text x="' + (x(i) + 7).toFixed(1) + '" y="' + (B - 2) + '" class="t" style="fill:' + col + '">' + chf0(it.a) + '</text>'; });
  if (M.back && M.back !== 'never') { var bi = S.findIndex(function (d) { return d.d >= M.back; }); if (bi > 0) g += '<circle cx="' + x(bi).toFixed(1) + '" cy="' + y(S[bi].a30).toFixed(1) + '" r="4" fill="var(--paper)" stroke="' + col + '" stroke-width="2"/><text x="' + (x(bi) + 6).toFixed(1) + '" y="' + (y(S[bi].a30) - 8).toFixed(1) + '" class="t bh-halo" style="fill:' + col + '">back under ' + dm(M.back) + '</text>'; }
  g += '<text x="0" y="' + (B + 16) + '" class="t">' + dm(S[0].d) + '</text><line x1="0" x2="' + PW + '" y1="' + y(0).toFixed(1) + '" y2="' + y(0).toFixed(1) + '" stroke="var(--ink)"/>';
  return '<svg viewBox="0 0 ' + W + ' ' + (B + 22) + '" role="img" aria-label="30- and 90-day average spending with and without the purchase, against the limit">' + g + '</svg>';
}

// buttons and fields (wired in main.js)
function wiAct(act, a) {
  var S = st();
  if (act === 'wikind') { S.kind = a.getAttribute('data-v'); return true; }
  if (act === 'wipace') { S.pace = a.getAttribute('data-v'); return true; }
  if (act === 'wion') { var it = S.items[+a.getAttribute('data-i')]; if (it) it.on = !it.on; return true; }
  if (act === 'wix') { S.items.splice(+a.getAttribute('data-i'), 1); return true; }
  if (act === 'wiadd') {
    var n = (document.getElementById('wiN') || {}).value || '', amt = parseFloat(String((document.getElementById('wiA') || {}).value || '').replace(',', '.')), d = (document.getElementById('wiD') || {}).value || ymd(today());
    if (!(amt > 0)) { S.err = 'Type an amount'; return true; }
    var p = d.split('-'); S.items.push({ n:n.trim() || 'Purchase', k:S.kind, a:amt, d:new Date(+p[0], +p[1] - 1, +p[2]), on:true });
    S.draftN = ''; S.draftA = ''; S.draftD = d; S.err = '';
    return true;
  }
  return false;
}

export { limits, whatIfHTML, wiAct };

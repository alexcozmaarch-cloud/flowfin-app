// FlowFin · Where it went, simpler (bookmarked 16.12.2026, built 17.12.2026 · mockup "Where it went, simpler").
// Answer first in words, then one burn-up chart per category on its own scale: spending added up through the
// period against a straight pace line to the cap (collectibles) or the personal limit (room minus the cap).
// Shading between the two: red when ahead of pace, green when under. Dotted: where today's pace ends the period.
// The 30-day average becomes one sentence with a small line. The old daily chart stays, folded underneath.
// Shared settings and state (DATA, UI …) are globals from js/config.js.
import { addDays, chf0, daysBetween, inPeriod, today, txs, ymd } from './core.js';

function dm(d) { return d.getDate() + '.' + (d.getMonth() + 1) + '.'; }
function w0(n) { return chf0(Math.round(Math.abs(n))).replace(/\.00$/, ''); }

// this period's days, added up with the same rules as the period totals (flowsFor), so the cards match them
function periodDays(p, t, dep) {
  var out = {}, a = ymd(p.start), b = ymd(t);
  txs().forEach(function (tx) {
    var k = String(tx.date || '').slice(0, 10); if (k < a || k > b || !inPeriod(tx, p)) return;
    var v = +tx.amount || 0, lab = dep.flowLabel(tx, dep.ov, dep.r), o = out[k] = out[k] || { personal:0, spec:0 };
    if (tx.type === 'income') return;
    if (tx.type === 'refund') { if (lab === 'spec') o.spec -= v; else if (lab === 'personal') o.personal -= v; return; }
    if (lab === 'spec') o.spec += v; else if (['household', 'growth', 'stable', 'gifts'].indexOf(lab) < 0) o.personal += v;
  });
  return out;
}
// one category through this period: day 0 = nothing yet, day n = today
function catModel(key, limit, p, dep) {
  var t = today(), N = daysBetween(p.start, p.end) + 1, n = Math.max(1, Math.min(N, daysBetween(p.start, t) + 1));
  var mp = periodDays(p, t, dep), cum = [0], s = 0;
  for (var i = 0; i < n; i++) { var x = mp[ymd(addDays(p.start, i))]; s += x ? x[key] : 0; cum.push(Math.max(0, s)); }
  var spent = Math.max(0, s), pace = limit * n / N, left = limit - spent, daysLeft = N - n, rate = spent / n;
  // your usual: the middle of the 30-day averages over the last 90 days; now: the 30-day average today
  var hist = dep.spendByDay(dep.ov, dep.r, addDays(t, -150), t), a30 = [], spark = [];
  for (var j = 89; j >= 0; j--) { var v = dep.movingAvg(hist, key, addDays(t, -j), 30, dep.first); if (v !== null) a30.push(v); if (j % 6 === 0 && v !== null) spark.push(v); }
  var sorted = a30.slice().sort(function (a, b) { return a - b; }), usual = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0, now30 = a30.length ? a30[a30.length - 1] : 0;
  return { key:key, limit:limit, N:N, n:n, cum:cum, spent:spent, pace:pace, left:left, daysLeft:daysLeft, end:spent + rate * daysLeft, now30:now30, usual:usual, spark:spark, p:p };
}

function chartSVG(c, col, ok, word) {
  var W = 340, R = 46, T = 12, B = 150, N = c.N, x = function (d) { return d / N * W; };
  var mx = Math.max(c.limit * 1.12, c.spent * 1.08, Math.min(c.end, c.limit * 1.6) * 1.04, 1), y = function (v) { return B - Math.min(v, mx) / mx * (B - T); }, g = '';
  var top = c.cum.map(function (v, d) { return x(d).toFixed(1) + ',' + y(v).toFixed(1); });
  var paceRev = c.cum.map(function (v, d) { return x(d).toFixed(1) + ',' + y(c.limit * d / N).toFixed(1); }).reverse();
  g += '<polygon points="' + top.concat(paceRev).join(' ') + '" fill="' + (ok ? 'var(--good)' : 'var(--signal)') + '" fill-opacity=".14"/>';
  g += '<line x1="0" x2="' + W + '" y1="' + y(c.limit).toFixed(1) + '" y2="' + y(c.limit).toFixed(1) + '" stroke="var(--signal)" stroke-dasharray="2 3"/>' +
    '<text x="' + (W + 4) + '" y="' + (y(c.limit) + 4).toFixed(1) + '" class="bu-tl" style="fill:var(--signal)">' + word + '</text>';
  var pl = Math.min(N - 3, Math.round(N * 0.62));
  g += '<line x1="0" y1="' + y(0) + '" x2="' + W + '" y2="' + y(c.limit).toFixed(1) + '" stroke="var(--muted)" stroke-width="1.2"/>' +
    '<text x="' + (x(pl) + 4).toFixed(1) + '" y="' + (y(c.limit * pl / N) + 14).toFixed(1) + '" class="bu-tl" style="fill:var(--muted)">pace</text>';
  if (c.daysLeft > 0) {
    var e = Math.min(mx, c.end);
    g += '<line x1="' + x(c.n).toFixed(1) + '" y1="' + y(c.spent).toFixed(1) + '" x2="' + W + '" y2="' + y(e).toFixed(1) + '" stroke="' + col + '" stroke-dasharray="4 3" stroke-width="1.5"/>' +
      '<text x="' + (W + 4) + '" y="' + (Math.abs(y(e) - y(c.limit)) < 12 ? y(e) + 14 : y(e) + 4).toFixed(1) + '" class="bu-tl" style="fill:' + col + '">' + (c.end > mx ? 'over' : w0(c.end)) + '</text>';
  }
  g += '<polyline points="' + top.join(' ') + '" fill="none" stroke="' + col + '" stroke-width="2.6" stroke-linejoin="round"/>' +
    '<circle cx="' + x(c.n).toFixed(1) + '" cy="' + y(c.spent).toFixed(1) + '" r="4" fill="' + col + '"/>' +
    (x(c.n) > 90 ? '<text x="' + (x(c.n) - 8).toFixed(1) + '" text-anchor="end"' : '<text x="' + Math.min(x(c.n) + 7, W - 70).toFixed(1) + '"') + ' y="' + Math.max(T + 10, y(c.spent) - 8).toFixed(1) + '" class="bu-tl" style="font-weight:600;fill:' + col + '">' + w0(c.spent) + ' spent</text>';
  g += '<line x1="' + x(c.n).toFixed(1) + '" x2="' + x(c.n).toFixed(1) + '" y1="' + T + '" y2="' + B + '" stroke="var(--ink)" stroke-width=".6"/>' +
    '<text x="' + Math.min(x(c.n) + 3, W - 30).toFixed(1) + '" y="' + (B + 14) + '" class="bu-t">today</text>';
  g += '<line x1="0" x2="' + W + '" y1="' + B + '" y2="' + B + '" stroke="var(--ink)"/>' +
    (x(c.n) > 50 ? '<text x="0" y="' + (B + 14) + '" class="bu-t">' + dm(c.p.start) + '</text>' : '') +
    (x(c.n) < W - 70 ? '<text x="' + W + '" y="' + (B + 14) + '" text-anchor="end" class="bu-t">' + dm(c.p.end) + '</text>' : '');
  return '<svg viewBox="0 0 ' + (W + R) + ' ' + (B + 20) + '" role="img" aria-label="' + w0(c.spent) + ' spent so far against the pace line to ' + w0(c.limit) + '">' + g + '</svg>';
}

// the small version beside the numbers: no labels, same lines (23.12.2026)
function miniSVG(c, col, ok) {
  var W = 320, T = 6, B = 74, N = c.N, x = function (d) { return d / N * W; };
  var mx = Math.max(c.limit * 1.12, c.spent * 1.08, Math.min(c.end, c.limit * 1.6) * 1.04, 1), y = function (v) { return B - Math.min(v, mx) / mx * (B - T); };
  var top = c.cum.map(function (v, d) { return x(d).toFixed(1) + ',' + y(v).toFixed(1); }), g = '';
  g += '<line x1="0" x2="' + W + '" y1="' + y(c.limit).toFixed(1) + '" y2="' + y(c.limit).toFixed(1) + '" stroke="var(--signal)" stroke-dasharray="2 2" stroke-width=".8"/>';
  g += '<line x1="0" y1="' + B + '" x2="' + W + '" y2="' + y(c.limit).toFixed(1) + '" stroke="var(--muted)" stroke-width=".8"/>';
  if (c.daysLeft > 0) g += '<line x1="' + x(c.n).toFixed(1) + '" y1="' + y(c.spent).toFixed(1) + '" x2="' + W + '" y2="' + y(Math.min(mx, c.end)).toFixed(1) + '" stroke="' + col + '" stroke-dasharray="2 2" stroke-width=".8"/>';
  g += '<polyline points="' + top.join(' ') + '" fill="none" stroke="' + col + '" stroke-width="1.6" stroke-linejoin="round"/>' +
    '<circle cx="' + x(c.n).toFixed(1) + '" cy="' + y(c.spent).toFixed(1) + '" r="2" fill="' + col + '"/>' +
    '<line x1="0" x2="' + W + '" y1="' + B + '" y2="' + B + '" stroke="var(--ink)" stroke-width=".8"/>';
  return '<svg class="bu-mini" viewBox="0 0 ' + W + ' 78" role="img" aria-label="' + w0(c.spent) + ' spent so far against the pace line to ' + w0(c.limit) + '">' + g + '</svg>';
}

function sparkSVG(pts, col) {
  if (pts.length < 2) return '';
  var mx = Math.max.apply(null, pts), mn = Math.min.apply(null, pts), rg = mx - mn || 1;
  return '<svg width="70" height="18" viewBox="0 0 70 18" aria-hidden="true"><polyline points="' + pts.map(function (v, i) { return (i / (pts.length - 1) * 70).toFixed(1) + ',' + (16 - (v - mn) / rg * 14).toFixed(1); }).join(' ') + '" fill="none" stroke="' + col + '" stroke-width="1.5"/></svg>';
}

function cardHTML(c, title, word) {
  var over = c.spent > c.limit + 0.5, diff = c.spent - c.pace, ahead = diff > 0.5, ok = !ahead && !over;
  var head = over ? 'Over the ' + word + ' by ' + w0(c.spent - c.limit) : ahead ? 'Ahead of pace by ' + w0(diff) : 'On track, ' + w0(-diff) + ' under pace';
  var sub = '<b>' + w0(c.spent) + '</b> spent · ' + (over ? (c.daysLeft ? 'nothing left for the ' + c.daysLeft + ' days to ' + dm(c.p.end) : 'period ends today')
    : '<b>' + w0(c.left) + '</b> left' + (c.daysLeft ? ' for ' + c.daysLeft + ' days = <b>' + w0(c.left / c.daysLeft) + '</b> a day' + (ahead ? ' to stay under the ' + word : '') : ''));
  var col = ok ? 'var(--ink)' : 'var(--signal)';
  var trend = '';
  if (c.usual > 0.5) {
    var pc = Math.round((c.now30 / c.usual - 1) * 100);
    trend = '<div class="bu-trend"><span>' + (Math.abs(pc) <= 5 ? 'About your usual' : pc < 0 ? 'Slower than usual' : 'Faster than usual') +
      ': <b>' + w0(c.now30) + '</b> a day vs usual <b>' + w0(c.usual) + '</b>' + (Math.abs(pc) > 5 ? ' (' + (pc > 0 ? '+' : '−') + Math.abs(pc) + '%)' : '') + '</span></div>';
  }
  return '<div class="bu-cat"><div class="bu-k"><span>' + title + '</span><span>' + word + ' ' + w0(c.limit) + '</span></div>' +
    '<div class="bu-head ' + (ok ? 'ok' : 'over') + '">' + head + '</div><div class="bu-row"><div class="bu-sub">' + sub + '</div>' + miniSVG(c, col, ok) + '</div>' + trend + '</div>';
}

// m = behaviourModel(), lim = limits(m) from whatif.js, dep = { spendByDay, movingAvg, first, ov, r }
function burnHTML(m, lim, dep) {
  var p = m.now && m.now.p; if (!p) return '';
  var spec = catModel('spec', lim.spec.now, p, dep), pers = catModel('personal', lim.personal.now, p, dep);
  var g = m.now.f && m.now.f.gifts || 0, ph = cardHTML(pers, 'Personal', 'limit');
  if (g > 0.5) ph = ph.replace(/<\/div>$/, '<div class="bu-trend"><span>Gifts this period: <b>' + w0(g) + '</b>, counted in the yearly gift pot (Budgets), not here.</span></div></div>');   // (23.12.2026)
  return '<div class="bu-two">' + cardHTML(spec, 'Collectibles', 'cap') + ph + '</div>';
}

export { burnHTML, catModel };

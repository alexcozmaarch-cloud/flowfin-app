// FlowFin · Gifts: their own category with a yearly pot (23.12.2026)
// Shared settings and state (DATA, UI, CATEGORIES …) are globals from js/config.js.
// The pot sets itself: the average of the two calendar years before (only years the app covers from January),
// rounded up to 50. Money given to you (Gifts › Gifts received) is shown next to it, never taken off it.
import { esc, pd, today, txs } from './core.js';
import { sw0 } from './dashboard.js';

var GIFTS = 'Gifts', RECEIVED = 'Gifts received';
var MON = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];

function giftYear(y) {
  var out = { spent:0, received:0, bySub:{}, byMonth:[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, t = today();
  txs().forEach(function (tx) {
    if (tx.category !== GIFTS) return;
    var d = pd(tx.date); if (d.getFullYear() !== y) return;
    var a = +tx.amount || 0;
    if (tx.type === 'income') { if (d <= t) out.received += a; return; }
    var s = tx.type === 'refund' ? -1 : (tx.type === 'expense' || tx.type === 'investment') ? 1 : 0; if (!s) return;
    var sub = tx.subcategory || 'Other';
    out.spent += s * a; out.bySub[sub] = (out.bySub[sub] || 0) + s * a; out.byMonth[d.getMonth()] += s * a;
  });
  return out;
}
// a year counts for the pot only when the app has your lines from its start
function coversYear(y) {
  var first = null; txs().forEach(function (tx) { var d = pd(tx.date); if (!first || d < first) first = d; });
  return !!first && first <= new Date(y, 0, 31);
}
function giftPot(y) {
  var yrs = [y - 1, y - 2].filter(coversYear); if (!yrs.length) return 0;
  var avg = yrs.reduce(function (a, k) { return a + giftYear(k).spent; }, 0) / yrs.length;
  return Math.ceil(avg / 50) * 50;
}
function giftsCardHTML() {
  if (!CATEGORIES[GIFTS]) return '';
  var t = today(), y = t.getFullYear(), G = giftYear(y), pot = giftPot(y);
  var dayN = Math.floor((t - new Date(y, 0, 1)) / 864e5) + 1, len = (new Date(y + 1, 0, 1) - new Date(y, 0, 1)) / 864e5, pace = pot * dayN / len, left = pot - G.spent;
  var over = pot > 0 && G.spent > pot + 0.5, ahead = !over && G.spent > pace + 0.5;
  var head = !pot ? 'Given ' + sw0(G.spent) + ' this year' : over ? 'Over by ' + sw0(G.spent - pot) : ahead ? 'Ahead of pace by ' + sw0(G.spent - pace) : 'On track, ' + sw0(left) + ' left';
  var mx = Math.max.apply(null, G.byMonth.concat([1]));
  var subs = Object.keys(G.bySub).filter(function (k) { return G.bySub[k] > 0.5; }).sort(function (a, b) { return G.bySub[b] - G.bySub[a]; });
  var smx = subs.length ? G.bySub[subs[0]] : 1;
  var next = giftPotNext(y);
  return '<section class="card gcard" data-ftitle="Gifts · ' + y + '" data-fline="' + esc(pot ? 'yearly pot ' + sw0(pot) : 'no pot yet') + '"><div class="bu-k"><span>Gifts · ' + y + '</span><span>' + (pot ? 'Yearly pot ' + sw0(pot) : 'No pot yet') + '</span></div>' +
    '<div class="bu-head ' + (over || ahead ? 'over' : 'ok') + '">' + head + '</div>' +
    '<div class="bu-sub"><b>' + sw0(G.spent) + '</b> given this year' + (pot ? ' · pot <b>' + sw0(pot) + '</b>' : '') + ' · ' + (len - dayN) + ' days left in the year</div>' +
    (pot ? '<div class="gbar"><i class="' + (over ? 'over' : '') + '" style="width:' + Math.min(100, G.spent / pot * 100).toFixed(1) + '%"></i><u style="left:' + Math.min(100, pace / pot * 100).toFixed(1) + '%"></u></div>' +
      '<div class="glab num"><span>0</span><span>pace line ' + sw0(pace) + '</span><span>' + sw0(pot) + '</span></div>' : '') +
    '<div class="gmonths" role="img" aria-label="Gifts by month">' + G.byMonth.map(function (v, i) {
      return '<i class="' + (i === t.getMonth() ? 'now' : i > t.getMonth() ? 'fut' : '') + '" style="height:' + (i > t.getMonth() ? 0 : Math.max(0, v) / mx * 100).toFixed(1) + '%" title="' + sw0(v) + '"></i>'; }).join('') + '</div>' +
    '<div class="gml num">' + MON.map(function (m) { return '<span>' + m + '</span>'; }).join('') + '</div>' +
    (subs.length ? '<div class="gocc">' + subs.map(function (k) {
      return '<span>' + esc(k) + '</span><span class="gb"><i style="width:' + (G.bySub[k] / smx * 100).toFixed(1) + '%"></i></span><span class="num">' + sw0(G.bySub[k]) + '</span>'; }).join('') + '</div>' : '') +
    (G.received > 0.5 ? '<div class="grec">Received this year: <b class="num">+' + sw0(G.received) + '</b> (shown, not taken off the pot)</div>' : '') +
    '<p class="soon grule">' + (next.pot ? '<b>' + (y + 1) + ' pot: ' + sw0(next.pot) + '.</b> The average of ' + next.yrs.map(function (k) { return k + ' (' + sw0(giftYear(k).spent) + ')'; }).join(' and ') + ', rounded up to 50.' : '') +
    ' It is set again every January.</p></section>';
}
function giftPotNext(y) { var yrs = [y, y - 1].filter(coversYear); return { pot:giftPot(y + 1), yrs:yrs.reverse() }; }

export { GIFTS, RECEIVED, giftYear, giftPot, giftsCardHTML };

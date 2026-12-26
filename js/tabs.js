// FlowFin · four tabs (26.12.2026, phase 1 of the simplification strategy)
// Shared settings and state (DATA, UI, CATEGORIES …) are globals from js/config.js.
// Today · Spending · Household · Wealth. Every older page still exists and opens from its tab, with a way back.
import { esc, lsGet, roles, today } from './core.js';
import { sw0, d2dModel, foldState } from './dashboard.js';
import { netSavingsData } from './charts.js';
import { cancelWatch, upcomingItems, priceAlerts } from './recurring.js';
import { planModel } from './plan90.js';
import { stmtStatus } from './jointacct.js';
import { propsPending, ideasLine } from './ideas.js';
import { jointModel } from './joint.js';
import { behaviourLine, bhOverrides, dailyModel } from './behaviour.js';
import { calendarLine } from './calendar.js';
import { anomalyList } from './anomalies.js';

var TABS = [['dashboard', 'Today'], ['spending', 'Spending'], ['joint', 'Household'], ['wealth', 'Wealth']];
var TAB_OF = { dashboard:'dashboard', spending:'spending', transactions:'spending', budgets:'spending', monthly:'spending', behaviour:'spending', calendar:'spending', review:'spending',
  joint:'joint', owed:'joint', wealth:'wealth', goals:'wealth', ideas:'wealth', markets:'wealth' };
function tabOf(page) { return TAB_OF[page] || ''; }
function tabName(t) { var x = TABS.filter(function (a) { return a[0] === t; })[0]; return x ? x[1] : ''; }

// "‹ Spending" above a page that lives inside a tab
function crumbHTML(page) {
  var t = tabOf(page); if (!t || t === page) return '';
  return '<button class="crumb" data-nav="' + t + '">‹ ' + tabName(t) + '</button>';
}

function dm(d) { return d.getDate() + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.'; }
function toReview() { try { return anomalyList().filter(function (x) { return !x.tx.anomaly_status; }).length + priceAlerts().length; } catch (e) { return 0; } }

// Today: a small live copy of Behaviour's day-by-day columns with the 30- and 90-day lines; tap for the full chart (approved 26.12.2026)
function miniDayHTML() {
  var keep = UI.bhRange, M; UI.bhRange = 30;
  try { M = dailyModel(bhOverrides(), roles(), 0); } catch (e) { M = null; } finally { UI.bhRange = keep; }
  if (!M || !M.past.length) return '';
  var P = M.past.slice(-30), n = P.length, W = 340, H = 110, base = H - 14, bw = W / Math.max(n, 1), last = P[n - 1];
  var tot = P.map(function (x) { return x.total; }).sort(function (a, b) { return a - b; }), lines = [];
  P.forEach(function (x) { ['personal30', 'personal90'].forEach(function (k) { if (x[k] !== null && x[k] !== undefined) lines.push(x[k]); }); });
  var ceil = Math.max(40, (tot[Math.floor(n * 0.85)] || 0) * 1.3, Math.max.apply(null, lines.concat([0])) * 2.5);
  var y = function (v) { return base - Math.min(v, ceil) / ceil * (base - 6); };
  var KS = [['household', 'var(--ink)'], ['personal', 'var(--s3)'], ['gifts', 'url(#mbhz)'], ['spec', 'var(--signal)'], ['invest', 'var(--good)']], o = '';
  P.forEach(function (x, i) {
    var yy = base, bx = (i * bw + 1.2).toFixed(1), w = Math.max(1, bw - 2.4).toFixed(1);
    KS.forEach(function (k) { var v = Math.max(0, x[k[0]] || 0); if (v < 0.5 || yy <= 6) return; var top = Math.max(6, yy - v / ceil * (base - 6)), st = k[1].indexOf('url') === 0 ? 'var(--muted)' : k[1];
      o += '<rect x="' + bx + '" y="' + top.toFixed(1) + '" width="' + w + '" height="' + (yy - top).toFixed(1) + '" fill="' + k[1] + '" fill-opacity=".5" stroke="' + st + '" stroke-opacity=".7" stroke-width=".75"/>'; yy = top; });
    if (x.total > ceil) o += '<text x="' + (i * bw + bw / 2).toFixed(1) + '" y="5" text-anchor="middle" font-size="8">▲</text>';
  });
  function line(k, dash) { var pts = P.map(function (x, i) { return x[k] === null || x[k] === undefined ? null : (i * bw + bw / 2).toFixed(1) + ',' + y(x[k]).toFixed(1); }).filter(Boolean);
    return pts.length > 1 ? '<polyline points="' + pts.join(' ') + '" fill="none" stroke="var(--ink)" stroke-width="' + (dash ? 1.2 : 1.5) + '"' + (dash ? ' stroke-dasharray="5 3"' : '') + '/>' : ''; }
  var dm2 = function (d) { return d.getDate() + '.' + (d.getMonth() + 1) + '.'; }, a = last.personal30, b = last.personal90;
  var head = a !== null && a !== undefined ? '<b class="num">' + a.toFixed(1) + '</b> a day' + (b !== null && b !== undefined ? ' vs usual ' + b.toFixed(1) : '') : 'every purchase, by kind';
  return '<button class="minibh" data-act="minibh" aria-label="Open the day by day chart on Behaviour"><span class="k"><span>Last 30 days · ' + head + '</span><span>Behaviour ›</span></span>' +
    '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Last 30 days: what you spent each day by kind, with your 30-day and 90-day personal averages"><defs><pattern id="mbhz" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="4" stroke="var(--muted)" stroke-width="1.2"/></pattern></defs>' +
    '<line x1="0" x2="' + W + '" y1="' + base + '" y2="' + base + '" stroke="var(--ink)"/>' + o + line('personal90', true) + line('personal30', false) +
    '<g font-family="IBM Plex Mono,monospace" font-size="9.5" fill="var(--muted)"><text x="0" y="' + (H - 2) + '">' + dm2(P[0].d) + '</text><text x="' + (W / 2) + '" y="' + (H - 2) + '" text-anchor="middle">' + dm2(P[Math.floor(n / 2)].d) + '</text><text x="' + W + '" y="' + (H - 2) + '" text-anchor="end">today</text></g></svg>' +
    '<span class="leg"><span><i style="background:var(--s3)"></i>Personal</span><span><i style="background:var(--signal)"></i>Collectibles</span><span><i style="background:var(--ink)"></i>Household</span><span><i class="hz"></i>Gifts</span><span><i style="background:var(--good)"></i>Invested</span><span>— 30-day · - - 90-day personal</span></span></button>';
}

// January: the year in review comes to the top of Spending; the rest of the year it's a row under In detail (26.12.2026)
function janReview() { return today().getMonth() === 0; }
function reviewTopHTML() {
  if (!janReview()) return '';
  return '<div class="subrows"><button class="linkrow" data-nav="review"><h3>Year in review ' + (today().getFullYear() - 1) + '</h3><span class="r">against ' + (today().getFullYear() - 2) + ' ›</span></button></div>';
}

// the rows that open a tab's other pages, each with its one-line result
function subRowsHTML(tab) {
  var R = {
    spending:[['transactions', 'Transactions', function () { var n = toReview(); return n ? n + ' to check' : 'search and filter'; }],
      ['budgets', 'Budgets and recurring', function () { return 'plan, budget check, subscriptions'; }],
      ['monthly', 'Period vs last', function () { return 'what changed, trends'; }],
      ['behaviour', 'Behaviour', function () { return behaviourLine(); }],
      ['review', 'Year in review', function () { return 'where the money went, against last year'; }]].filter(function (r) { return r[0] !== 'review' || !janReview(); }),
    joint:[['owed', 'Who pays what', function () { var m = jointModel(); return m.open.length ? m.open.length + ' open' : 'nothing open'; }]],
    wealth:[['goals', 'Plan', function () { var M = planModel(); return M && !M.after ? M.doneN + ' of ' + M.tasks.length + ' done' : '90 days, 3a'; }],
      ['ideas', 'Ideas', function () { var n = propsPending().length; return (n ? n + ' to tick · ' : '') + ideasLine(); }],
      ['markets', 'Markets', function () { return 'signals and track record'; }]]
  }[tab] || [];
  return '<div class="subrows">' + R.map(function (r) {
    var line = ''; try { line = r[2](); } catch (e) {}
    return '<button class="linkrow" data-nav="' + r[0] + '"><h3>' + r[1] + '</h3><span class="r">' + esc(String(line || '').replace(/<[^>]+>/g, '')) + ' ›</span></button>';
  }).join('') + '</div>';
}

// Today: three tiles under the big number
function todayTilesHTML(m, D) {
  if (!D.isCur) return '';
  var cats = D.byCat || [], ahead = cats.filter(function (c) { return c.limit > 0 && c.spent > c.limit * D.elapsed / D.days + 0.5; }).length;
  var t = today(), wk = new Date(t); wk.setDate(wk.getDate() + 7);
  var up = []; try { up = upcomingItems(m).filter(function (x) { return !x.inflow && x.d >= t && x.d <= wk; }); } catch (e) {}
  var upSum = up.reduce(function (a, x) { return a + (+x.amount || 0); }, 0), big = up.slice().sort(function (a, b) { return b.amount - a.amount; })[0];
  var nd = []; try { nd = netSavingsData(); } catch (e) {}
  var cur = nd[nd.length - 1];
  var tile = function (nav, k, v, s, cls) { return '<button class="ttile" data-nav="' + nav + '"><span>' + k + '</span><b class="num">' + v + '</b><em class="' + (cls || '') + '">' + s + '</em></button>'; };
  return '<div class="ttiles">' +
    tile('spending', 'Budgets', cats.length ? (cats.length - ahead) + ' of ' + cats.length : '–', cats.length ? (ahead ? ahead + ' ahead of pace' : 'all on pace') : 'none set', ahead ? 'neg' : 'pos') +
    tile('budgets', 'Next 7 days', sw0(upSum), big ? esc(big.name).slice(0, 22) + ' ' + dm(big.d) : 'nothing due', '') +
    tile('wealth', 'Saved, period', cur ? (cur.rest ? '≈' : '') + sw0(cur.net) : '–', cur && cur.rest ? 'expected ' + dm(D.p.end) : 'so far', cur && cur.net < 0 ? 'neg' : 'pos') +
    '</div>';
}

// Today: everything that needs you, from every page
function todoHTML(m) {
  var rows = [];
  try { var M = planModel(); if (M && !M.after && M.now && !M.now.done) rows.push(['plan', M.before ? 'Plan starts ' + dm(M.start) + ': ' + M.now.t : 'Week ' + M.now.w + ': ' + M.now.t, M.before ? dm(M.start) : 'this week', 'goals']); } catch (e) {}
  try { var n = toReview(); if (n) rows.push(['check', n + ' line' + (n === 1 ? '' : 's') + ' to check', 'Spending', 'transactions']); } catch (e) {}
  try { var P = propsPending(); if (P.length) rows.push(['ideas', P.length + ' suggestion' + (P.length === 1 ? '' : 's') + ' to tick' + (P[0] ? ': ' + (P[0].n || P[0].t) : ''), '›', 'ideas']); } catch (e) {}
  try { var S = stmtStatus(), due = S.rows.filter(function (r) { return r.due; }); if (due.length) rows.push(['bank', 'Upload statements: ' + due.map(function (r) { return r.a; }).join(' and '), 'to ' + dm(S.due9), 'joint']); } catch (e) {}
  try { cancelWatch().forEach(function (x) { rows.push(['cancel', x.name + (x.charging ? ': still charging' : ': waiting for it to stop'), 'last ' + dm(x.last), 'budgets', x.charging]); }); } catch (e) {}
  try { var j = jointModel(); if (j.extra && j.extra.length) rows.push(['joint', j.extra.length + ' joint payment' + (j.extra.length === 1 ? '' : 's') + ' to check', '›', 'owed']); } catch (e) {}
  if (!rows.length) return '<section class="card todo"><h3>To do<span class="r">nothing waiting</span></h3></section>';
  return '<section class="card todo"><h3>To do<span class="r num">' + rows.length + '</span></h3>' + rows.map(function (r) {
    return '<button class="tdr" data-nav="' + r[3] + '"><span class="tag' + (r[4] ? ' ex' : '') + '">' + r[0] + '</span><span class="tdt">' + esc(r[1]) + '</span><span class="num">' + esc(r[2]) + '</span></button>';
  }).join('') + '</section>';
}

// Phase 2 (26.12.2026): under each tab's glance part, every section folds into one row that shows its result
// while closed; tap to open it in place. Open/closed is remembered on this phone (the same store as other folds).
// keep: how many sections stay open on top (a number), or which ones by title; lab: what goes to the Lab group at the end (26.12.2026)
var CFG = {
  spending:{ keep:2 }, joint:{ keep:2 }, wealth:{ keep:1 },
  ideas:{ keep:/^(available to invest|buy list)/i, lab:/capitulation|^track record/i },
  behaviour:{ keep:/^(where it went|update cash)/i, lab:/^what if i buy/i, box:'.bh' },
  budgets:{ keep:/^$/ }, monthly:{ keep:/^what changed/i }, markets:{ keep:/^open and waiting/i }, goals:{ keep:/^first 90/i }
};
var LAB = /how the projection|how the numbers are counted|projection works/i;
function slug(t) { return String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40); }
function titleOf(h) { var c = h.cloneNode(true); [].forEach.call(c.querySelectorAll('.r, svg, button, .seg2, small'), function (x) { x.remove(); }); return c.textContent.replace(/\s+/g, ' ').trim(); }
function foldify(v, page) {
  var C = CFG[page]; if (!C || !v) return;
  if (page === 'wealth') {   // the saving chart and Plan/Ideas/Markets come right after the net worth glance
    var g = v.querySelector(':scope > section.wo-card') || v.querySelector(':scope > section.hero'), net = v.querySelector('details[data-fold="net"]'), rows = v.querySelector('.subrows'), eb = rows && rows.previousElementSibling;
    if (g && net) { g.after(net); if (rows) { net.after(rows); if (eb && eb.matches('.moreh')) rows.before(eb); } }
  }
  var box = C.box ? v.querySelector(C.box) || v : v;
  var st = foldState(), secs = [].filter.call(box.children, function (el) { return el.matches('section') && !el.matches('.hero, .kpis'); });
  var lab = [], n = 0, allOpen = lsGet('ff_fold_default') === 'open', kept = [], firstFold = null;   // Settings › Appearance: sections open or folded
  secs.forEach(function (sec) {
    n++;
    var ft = sec.getAttribute('data-ftitle'), h = sec.querySelector(':scope > h3, :scope > h2, :scope > .bhead > h3'); if (!h && !ft) return;
    var title = ft || titleOf(h); if (!title) return;
    if (typeof C.keep === 'number' ? n <= C.keep : C.keep.test(title)) { if (firstFold) kept.push(sec); return; }
    var r = ft ? null : sec.matches('.bcard') ? sec.querySelector('.bhead > .num') : h.querySelector('.r');
    var line = ft ? sec.getAttribute('data-fline') || '' : r && !r.querySelector('button, input, select') ? r.textContent.trim().replace(/\s+/g, ' ').slice(0, 70) : '';
    var id = page + ':' + (sec.getAttribute('data-fid') || slug(title)), open = id in st ? st[id] : allOpen;
    var d = document.createElement('details'); d.className = 'fold card ffold'; d.setAttribute('data-fold', id); if (open) d.open = true;
    d.innerHTML = '<summary><h3>' + esc(title) + (line ? '<span class="r">' + esc(line) + '</span>' : '') + '</h3></summary><div class="foldbody"></div>';
    sec.parentNode.insertBefore(d, sec); if (!firstFold) firstFold = d;
    if (h && h.parentNode === sec) { if (!h.querySelector('button, input, select')) h.classList.add('vh'); else if (h.querySelector('.r')) h.querySelector('.r').className += ' fr'; }
    sec.classList.add('infold'); d.querySelector('.foldbody').appendChild(sec);
    if (LAB.test(title) || (C.lab && C.lab.test(title))) lab.push(d);
  });
  kept.forEach(function (sec) { firstFold.parentNode.insertBefore(sec, firstFold); });   // the glance parts come first
  if (lab.length) { var L = document.createElement('div'); L.className = 'moreh eyebrow'; L.textContent = 'Lab'; box.appendChild(L); lab.forEach(function (d) { box.appendChild(d); }); }
}

export { miniDayHTML, reviewTopHTML, foldify, TABS, tabOf, tabName, crumbHTML, subRowsHTML, todayTilesHTML, todoHTML };

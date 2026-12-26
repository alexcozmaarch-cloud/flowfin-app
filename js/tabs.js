// FlowFin · four tabs (26.12.2026, phase 1 of the simplification strategy)
// Shared settings and state (DATA, UI, CATEGORIES …) are globals from js/config.js.
// Today · Spending · Household · Wealth. Every older page still exists and opens from its tab, with a way back.
import { esc, lsGet, today } from './core.js';
import { sw0, d2dModel, foldState } from './dashboard.js';
import { netSavingsData } from './charts.js';
import { cancelWatch, upcomingItems, priceAlerts } from './recurring.js';
import { planModel } from './plan90.js';
import { stmtStatus } from './jointacct.js';
import { propsPending, ideasLine } from './ideas.js';
import { jointModel } from './joint.js';
import { behaviourLine } from './behaviour.js';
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

// the rows that open a tab's other pages, each with its one-line result
function subRowsHTML(tab) {
  var R = {
    spending:[['transactions', 'Transactions', function () { var n = toReview(); return n ? n + ' to check' : 'search and filter'; }],
      ['budgets', 'Budgets and recurring', function () { return 'plan, budget check, subscriptions'; }],
      ['monthly', 'Period vs last', function () { return 'what changed, trends'; }],
      ['behaviour', 'Behaviour', function () { return behaviourLine(); }],
      ['calendar', 'By day', function () { return calendarLine(UI.periodOffset); }],
      ['review', 'Year in review', function () { return 'where the money went, against last year'; }]],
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
var GLANCE = { spending:2, joint:2, wealth:1 };
var LAB = /how the projection|how the numbers are counted|import from ubs|projection works/i;
function slug(t) { return String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40); }
function foldify(v, page) {
  if (!(page in GLANCE) || !v) return;
  if (page === 'wealth') {   // the saving chart and Plan/Ideas/Markets come right after the net worth glance
    var g = v.querySelector(':scope > section.wo-card') || v.querySelector(':scope > section.hero'), net = v.querySelector('details[data-fold="net"]'), rows = v.querySelector('.subrows'), eb = rows && rows.previousElementSibling;
    if (g && net) { g.after(net); if (rows) { net.after(rows); if (eb && eb.matches('.moreh')) rows.before(eb); } }
  }
  var st = foldState(), secs = [].filter.call(v.children, function (el) { return el.matches('section') && !el.matches('.hero'); });
  var lab = [], n = 0, allOpen = lsGet('ff_fold_default') === 'open';   // Settings › Appearance: sections open or folded
  secs.forEach(function (sec) {
    n++; if (n <= GLANCE[page]) return;
    var h = sec.querySelector(':scope > h3, :scope > h2'); if (!h) return;
    var r = h.querySelector('.r'), title = (h.childNodes[0] && h.childNodes[0].textContent || h.textContent).trim(); if (!title) return;
    var line = r && !r.querySelector('button, input, select') ? r.textContent.trim().replace(/\s+/g, ' ').slice(0, 70) : '';
    var id = page + ':' + slug(title), open = id in st ? st[id] : allOpen;
    var d = document.createElement('details'); d.className = 'fold card ffold'; d.setAttribute('data-fold', id); if (open) d.open = true;
    d.innerHTML = '<summary><h3>' + esc(title) + (line ? '<span class="r">' + esc(line) + '</span>' : '') + '</h3></summary><div class="foldbody"></div>';
    sec.parentNode.insertBefore(d, sec);
    if (!h.querySelector('button, input, select')) h.classList.add('vh'); else if (r) { r.className += ' fr'; }
    sec.classList.add('infold'); d.querySelector('.foldbody').appendChild(sec);
    if (LAB.test(title)) lab.push(d);
  });
  if (lab.length) { var L = document.createElement('div'); L.className = 'moreh eyebrow'; L.textContent = 'Lab'; v.appendChild(L); lab.forEach(function (d) { v.appendChild(d); }); }
}

export { foldify, TABS, tabOf, tabName, crumbHTML, subRowsHTML, todayTilesHTML, todoHTML };

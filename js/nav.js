// FlowFin · Navigation and the single draw() dispatcher (pages never call each other).
// Shared settings and state (DATA, UI, _cache, CATEGORIES …) are globals from js/config.js.
import { owedHTML } from './owed.js';
import { priceAlerts } from './recurring.js';
import { anomalyList } from './anomalies.js';
import { syncHTML } from './api.js';
import { budgetsHTML, planPaint } from './budgets.js';
import { netSavingsChart } from './charts.js';
import { $, fmt0, lsSet, periodAt, periodLabel, txs } from './core.js';
import { FOLD_KEY, dashboardCharts, dashboardHTML, foldState, savingsChart } from './dashboard.js';
import { calendarHTML } from './calendar.js';
import { behaviourHTML, behaviourModel } from './behaviour.js';
import { ideasHTML, propTotal } from './ideas.js';
import { wireTrack } from './trackrec.js';
import { jointAcctHTML, wireBal, reviewHTML } from './jointacct.js';
import { pendingHTML } from './snapimport.js';
import { goalsHTML } from './goals.js';
import { marketsHTML } from './markets.js';
import { monthlyChart, monthlyHTML } from './monthly.js';
import { settingsHTML, soonHTML } from './settings.js';
import { transactionsHTML } from './transactions.js';
import { wealthChart, wealthHTML } from './wealth.js';
import { tabOf, crumbHTML, subRowsHTML, foldify } from './tabs.js';
import { seen } from './usage.js';
import { fold } from './dashboard.js';
import { histSegHTML, netSavingsData } from './charts.js';

// ─── navigation ───────────────────────────────────────────────────────────
function drawNav() {
  var links = '';
  NAV.forEach(function (g) { g.items.forEach(function (it) {
    if (it[0] === 'settings') return;
    links += '<button class="navlink' + (tabOf(UI.page) === it[0] ? ' on' : '') + '" data-nav="' + it[0] + '">' + it[1] + navBadge(it[0]) + (BUILT[it[0]] ? '' : '<small>soon</small>') + '</button>';
  }); });
  $('side').innerHTML = '<div class="brand">FlowFin<b>.</b></div><nav class="navlinks" aria-label="Pages">' + links + '</nav>' +
    '<button class="navlink' + (UI.page === 'settings' ? ' on' : '') + '" data-nav="settings">Settings</button>';
  var inMore = MORE_NAV.some(function (m) { return m[0] === UI.page; });
  $('bottomnav').innerHTML = MOBILE_NAV.map(function (it) {
    if (it[0] === 'add') return '<button class="plus" data-act="addtx" aria-label="Add transaction">+</button>';
    if (it[0] === 'more') return '<button class="' + (inMore || UI.moreOpen ? 'on' : '') + '" data-act="morenav" aria-expanded="' + !!UI.moreOpen + '" aria-controls="moresheet">More</button>';
    return '<button class="' + (tabOf(UI.page) === it[0] ? 'on' : '') + '" data-nav="' + it[0] + '">' + it[1] + navBadge(it[0]) + '</button>';
  }).join('') + (UI.moreOpen ? '<div class="moresheet" id="moresheet" role="menu">' + MORE_NAV.map(function (m) {
      return '<button role="menuitem" class="' + (UI.page === m[0] ? 'on' : '') + '" data-nav="' + m[0] + '">' + m[1] + '</button>'; }).join('') + '</div>' : '');
}
// Transactions carries the count of transactions waiting for review
function navBadge(page) {
  if ((page !== 'transactions' && page !== 'spending') || !txs().length) return '';
  var n = reviewCount(); return n ? ' <span class="nbadge" aria-label="' + n + ' to review">' + n + '</span>' : '';
}
function reviewCount() { return anomalyList().filter(function (x) { return !x.tx.anomaly_status; }).length + priceAlerts().length; }
function go(page) { UI.moreOpen = false; if (page === 'transactions') UI.txTab = 'all'; UI.page = page; location.hash = page; window.scrollTo(0, 0); draw(); }

// ─── draw dispatcher (pages never call each other) ────────────────────────
function draw() {
  if (UI.page === 'anomalies') { UI.page = 'transactions'; UI.txTab = 'review'; try { history.replaceState(null, '', '#transactions'); } catch (e) {} }
  if (UI.page === 'subscriptions') { UI.page = 'budgets'; UI.jump = 'recurring'; try { history.replaceState(null, '', '#budgets'); } catch (e) {} }
  // an address that isn't a page (an old bookmark, a typo) opens the nearest page instead of an empty 'being rebuilt' card (4.12.2026)
  var ALIAS = { home:'dashboard', txns:'transactions', spend:'transactions', fund:'budgets', plan:'budgets', import:'transactions', accounts:'joint', personal:'joint' };
  if (ALIAS[UI.page]) { if (UI.page === 'personal') UI.jtAcct = 'personal'; UI.page = ALIAS[UI.page]; try { history.replaceState(null, '', '#' + UI.page); } catch (e) {} }
  if (UI.page === 'household') { UI.page = 'joint'; try { history.replaceState(null, '', '#joint'); } catch (e) {} }
  if (UI.page === 'calendar') {   // the calendar is the Day view of Spending › By day now (26.12.2026)
    UI.page = 'spending'; UI.byDay = 'day'; lsSet('ff_byday', 'day'); try { var fs0 = foldState(); fs0.byday = true; lsSet(FOLD_KEY, JSON.stringify(fs0)); history.replaceState(null, '', '#spending'); } catch (e) {} }
  if (UI.page === 'more') { UI.page = 'dashboard'; UI.moreOpen = false; try { history.replaceState(null, '', '#dashboard'); } catch (e) {} }   // #more is the menu, not a page (23.12.2026)
  var KNOWN = ['dashboard', 'spending', 'transactions', 'settings', 'budgets', 'wealth', 'goals', 'monthly', 'calendar', 'ideas', 'behaviour', 'owed', 'joint', 'review'];
  if (KNOWN.indexOf(UI.page) < 0 && !BUILT[UI.page]) { UI.page = 'dashboard'; try { history.replaceState(null, '', '#dashboard'); } catch (e) {} }
  drawNav();
  Object.keys(CHARTS).forEach(function (k) { CHARTS[k].destroy(); delete CHARTS[k]; });
  var v = $('view');
  // a redraw (sync finished, inbox arrived, a new version) must not wipe what you're typing (8.12.2026)
  var ae = document.activeElement, keep = ae && ae.id && v.contains(ae) && /^(INPUT|TEXTAREA)$/.test(ae.tagName) && !/^(checkbox|radio|file|button|submit)$/.test(ae.type) ?
    { id:ae.id, val:ae.value, s:ae.selectionStart, e:ae.selectionEnd } : null;
  var typed = [];   // other fields you've filled in on the page (a half-filled form) are kept too
  [].forEach.call(v.querySelectorAll('input[id], textarea[id]'), function (el) { if (!/^(checkbox|radio|file|button|submit|hidden)$/.test(el.type) && el.value !== el.defaultValue && (!keep || el.id !== keep.id)) typed.push([el.id, el.value]); });
  if (UI.page === 'dashboard' || UI.page === 'spending') v.innerHTML = dashboardHTML();
  else if (UI.page === 'transactions') v.innerHTML = transactionsHTML();
  else if (UI.page === 'settings') v.innerHTML = settingsHTML();
  else if (UI.page === 'budgets') v.innerHTML = budgetsHTML();
  else if (UI.page === 'wealth') v.innerHTML = pendingHTML() + wealthHTML() + wealthExtrasHTML();
  else if (UI.page === 'goals') v.innerHTML = goalsHTML();
  else if (UI.page === 'markets') v.innerHTML = marketsHTML();
  else if (UI.page === 'monthly') v.innerHTML = monthlyHTML();
  else if (UI.page === 'calendar') v.innerHTML = calendarHTML();
  else if (UI.page === 'owed') v.innerHTML = owedHTML();
  else if (UI.page === 'behaviour') v.innerHTML = behaviourHTML();
  else if (UI.page === 'review') v.innerHTML = reviewHTML();
  else if (UI.page === 'ideas') { v.innerHTML = ideasHTML(); propTotal(); wireTrack(); }
  else if (UI.page === 'joint') { v.innerHTML = jointAcctHTML(); wireBal(); }
  else v.innerHTML = soonHTML();
  foldify(v, UI.page); try { seen(UI.page); } catch (e) {}   // what you use (26.12.2026)
  var cr = crumbHTML(UI.page); if (cr) v.insertAdjacentHTML('afterbegin', cr);   // ‹ back to the tab (26.12.2026)
  if (UI.page === 'joint') { var jh = v.querySelector('h2, h1'); var sr = subRowsHTML('joint'); if (jh) jh.insertAdjacentHTML('afterend', sr); else v.insertAdjacentHTML('afterbegin', sr); }
  typed.forEach(function (t) { var el = $(t[0]); if (el && el.value === el.defaultValue && el.value !== t[1]) el.value = t[1]; });
  if (keep) { var ne = $(keep.id); if (ne && /^(INPUT|TEXTAREA)$/.test(ne.tagName)) {
    var was = ne.value; ne.value = keep.val; ne.focus();
    try { if (keep.s !== null) ne.setSelectionRange(keep.s, keep.e); } catch (e) {}
    if (was !== keep.val) ne.dispatchEvent(new Event('input', { bubbles:true }));
  } }
  if (UI.page === 'monthly') {
    var mc = function () { if (UI.page === 'monthly') monthlyChart(); };
    if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(mc); else mc();
  }
  if (UI.page === 'wealth') {
    var wc = function () { if (UI.page === 'wealth') { wealthChart(); netSavingsChart(); } };
    if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(wc); else wc();
  }
  if (UI.page === 'budgets') planPaint();
  if (UI.jump) { var jt = $(UI.jump); UI.jump = ''; if (jt) setTimeout(function () { jt.scrollIntoView({ block:'start' }); }, 0); }
  if (UI.page === 'goals') {
    var gc = function () { if (UI.page === 'goals') savingsChart(); };
    if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(gc); else gc();
  }
  if (UI.page === 'spending') {
    var charts = function () { if (UI.page === 'spending') dashboardCharts(); };
    if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(charts); else charts();
  }
}

function topbar(title, withPeriod, extra) {
  var p = periodAt(UI.periodOffset);
  return '<div class="topbar"><h1>' + title + '</h1>' + syncHTML() +
    (withPeriod ? '<div class="period"><button class="iconbtn" data-act="prev" aria-label="Previous period">‹</button><span>' +
      periodLabel(p) + '</span><button class="iconbtn" data-act="next" aria-label="Next period">›</button></div>' : '') + (extra || '') + '</div>';
}

function potTxt() { try { var H = behaviourModel().availHist || [], c = H.length ? H[H.length - 1].carried : null; return c === null || c === undefined ? '' : ' · ideas pot ' + (c < 0 ? '−' : '+') + fmt0(Math.abs(c)); } catch (e) { return ''; } }
// Wealth tab: Plan, Ideas and Markets, and what you saved each period (moved from Home, 26.12.2026)
function wealthExtrasHTML() {
  var nd = netSavingsData(), pos = nd.filter(function (x) { return x.net - (x.gift || 0) >= 0; }).length;
  return '<div class="moreh eyebrow">Plan, ideas and markets</div>' + subRowsHTML('wealth') +
    fold('net', pos + ' of ' + nd.length + ' periods saved' + potTxt() + '<small class="ctl">Saved per period</small>', '', histSegHTML() + '<p class="chartnote">Income minus spending, cards at cost. Money moved into 3a or investing counts as saved and shows in green; money given to you is striped. This period shows what it should end at, counting your usual spending for the days left.</p><div class="chartbox" style="height:220px"><canvas id="chNet" role="img" aria-label="Net saved per period for the last ' + nd.length + ' periods"></canvas></div>', true);
}

export { wealthExtrasHTML, drawNav, navBadge, reviewCount, go, draw, topbar };

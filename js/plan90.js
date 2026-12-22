// FlowFin · First 90 days: the weekly plan from "Starting point — December 2026", tracked in the app.
// The plan itself (tasks, targets, accounts left out) arrives through the Drive inbox as the 'plan90' setting,
// so nothing personal sits in this public code. Your ticks live in the 'plan90_state' setting.
// Measures fill themselves: invested money from Wealth (cash + investments, no home, no locked pensions,
// minus accounts the plan leaves out), saving from your transactions. Model 17.12.2026.
// Shared settings and state (DATA, UI …) are globals from js/config.js.
import { addDays, calcTotals, chf0, daysBetween, esc, inPeriod, ownShare, pd, periodFor, today, txs, ymd } from './core.js';
import { saveSetting } from './settings.js';
import { setting } from './transactions.js';
import { accounts, acctType, isLiab, snapsByEntry } from './wealth.js';

var LOCKED = ['private_pension'];          // pensions you can't reach (the 3a counts, as the plan's targets do)

function planGet() { try { var v = setting('plan90', ''); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
function stateGet() { try { var v = setting('plan90_state', ''); var s = v ? JSON.parse(v) : {}; s.done = s.done || {}; s.halved = s.halved || {}; s.sun = s.sun || {}; return s; } catch (e) { return { done:{}, halved:{}, sun:{} }; } }
function stateSave(s) { return saveSetting('plan90_state', JSON.stringify(s)); }

// money that counts as invested on a date: household = whole accounts, yours = your share of them
function investedOn(date, plan, mine) {
  var by = snapsByEntry(), d = typeof date === 'string' ? date : ymd(date), skip = (plan && plan.exclude) || [], sum = 0;
  accounts().forEach(function (e) {
    var g = acctType(e.account_type)[1];
    if (isLiab(e) || g === 'physical' || LOCKED.indexOf(e.account_type) > -1 || skip.indexOf(e.id) > -1 || skip.indexOf(e.name) > -1) return;
    var list = by[e.id] || [], s = null;
    for (var i = 0; i < list.length; i++) if (String(list[i].date).slice(0, 10) <= d) s = list[i];
    if (!s) return;
    sum += (+s.value || 0) * (+s.exchange_rate || +e.exchange_rate || 1) * (mine ? ownShare(e) : 1);
  });
  return sum;
}
// saved in a pay period (income minus spending, cards at cost), as Saved per period shows it
function savedIn(p) {
  var t = today(), cutoff = p.end < t ? p.end : t, list = txs().filter(function (tx) { return inPeriod(tx, p); });
  return calcTotals(list, cutoff, 0, 0).netSaved;
}
// money moved to investing or 3a between two dates (the Sunday check finds it for you)
function investMoves(from, to) {
  return txs().filter(function (tx) {
    var d = String(tx.date || '').slice(0, 10);
    return d >= ymd(from) && d <= ymd(to) && tx.type !== 'income' && tx.type !== 'refund' && (tx.category === 'Financial Investing' || tx.category === 'Retirement 3a') && !/^kids/i.test(String(tx.subcategory || ''));   // the children's savings aren't yours
  });
}

function planModel() {
  var plan = planGet(); if (!plan || !plan.start || !(plan.tasks || []).length) return null;
  var S = stateGet(), t = today(), start = pd(plan.start), days = plan.days || 90, end = addDays(start, days - 1);
  var day = daysBetween(start, t) + 1, before = day < 1, after = day > days, week = Math.max(1, Math.min(plan.tasks.length, Math.floor((day - 1) / 7) + 1));
  var tasks = plan.tasks.map(function (x, i) { var w = x.w || i + 1; return { w:w, t:x.t, when:x.when || '', done:S.done[w] || '', halved:!!S.halved[w] }; });
  var now = before ? tasks[0] : tasks.filter(function (x) { return x.w === week; })[0];
  // slipped: earlier weeks not done (the plan says: two in a row → halve the next one)
  var open = tasks.filter(function (x) { return x.w < week && !x.done; });
  var M = plan.measures || {}, startD = plan.base || ymd(addDays(start, -1)), last = after ? ymd(end) : ymd(t);
  function inv(key, mine) {
    var m = M[key]; if (!m) return null;
    var s = investedOn(startD, plan, mine), v = investedOn(last, plan, mine);
    return { target:+m.target, start:s, now:v, pct:m.target > s ? (v - s) / (m.target - s) : 0, timePct:Math.max(0, Math.min(1, day / days)) };
  }
  // saving in the plan's last full pay period (10 March – 9 April for a January start), measured when it ends
  var lastP = periodFor(addDays(end, -20)), lastDone = t > lastP.end;
  function sav(key, mine) {
    var m = M[key]; if (!m) return null;
    var v = mine ? savedIn(lastP) : investedOn(ymd(lastP.end), plan, false) - investedOn(ymd(addDays(lastP.start, -1)), plan, false);
    return { target:+m.target, now:lastDone ? v : null, p:lastP };
  }
  var sunday = addDays(t, (7 - t.getDay()) % 7), mon = addDays(sunday, -6);   // this week, Monday to Sunday
  return { plan:plan, S:S, start:start, end:end, day:day, days:days, before:before, after:after, week:week, tasks:tasks, now:now, open:open,
    doneN:tasks.filter(function (x) { return x.done; }).length,
    measures:{ hh:inv('household_invested', false), me:inv('your_invested', true), hhSave:sav('household_saving', false), meSave:sav('your_saving', true), raise:M.raise ? { done:S.raise || '' } : null },
    sun:{ date:ymd(sunday), moves:investMoves(mon, sunday), answers:S.sun[ymd(sunday)] || {} } };
}

function planAct(act, v) {
  var S = stateGet(), t = ymd(today());
  if (act === 'p90done') { if (S.done[v]) delete S.done[v]; else S.done[v] = t; }
  else if (act === 'p90half') { S.halved[v] = !S.halved[v]; }
  else if (act === 'p90raise') { S.raise = S.raise ? '' : t; }
  else if (act === 'p90sun') { var a = String(v).split(':'); S.sun[a[0]] = S.sun[a[0]] || {}; S.sun[a[0]][a[1]] = a[2] === '1'; }
  else return null;
  return stateSave(S);
}

// ─── the screen (approved 17.12.2026, mockup "90-day plan tracker") ─
function dmy(d) { return d.getDate() + ' ' + d.toLocaleDateString('en-GB', { month:'short' }) + ' ' + d.getFullYear(); }
function dm(d) { return d.getDate() + ' ' + d.toLocaleDateString('en-GB', { month:'short' }); }
function n0(v) { return chf0(v); }
// yesterday's lines still to sort: no subcategory, or tagged #check
function yesterdayLeft() {
  var y = ymd(addDays(today(), -1)), list = txs().filter(function (tx) { return String(tx.date || '').slice(0, 10) === y; });
  return { n:list.length, open:list.filter(function (tx) { return !tx.subcategory || /(^|,)\s*check\s*(,|$)/i.test(String(tx.tags || '')); }).length };
}
function measureRow(label, note, m, unit) {
  if (!m) return '';
  var pct = Math.max(0, Math.min(1, m.pct || 0)), time = m.timePct;
  return '<div class="p9-m"><div class="p9-mt"><span>' + label + (note ? ' <small>' + note + '</small>' : '') + '</span><span class="num">' + n0(m.now) + ' / ' + n0(m.target) + '</span></div>' +
    '<div class="p9-bar" role="img" aria-label="' + Math.round(pct * 100) + '% of the way, ' + Math.round(time * 100) + '% of the time"><i style="width:' + (pct * 100).toFixed(1) + '%"></i><s style="left:' + (time * 100).toFixed(1) + '%"></s></div>' +
    '<small>Started at ' + n0(m.start) + ' · ' + (m.now >= m.start ? '+' : '−') + n0(Math.abs(m.now - m.start)) + ' so far · the tick marks where today should be</small></div>';
}
function saveRow9(label, m, how) {
  if (!m) return '';
  var pe = m.p.end, pct = m.now === null ? 0 : Math.max(0, Math.min(1, m.now / m.target));
  return '<div class="p9-m"><div class="p9-mt"><span>' + label + '</span><span class="num">' + (m.now === null ? '—' : n0(m.now)) + ' / ' + n0(m.target) + '</span></div>' +
    '<div class="p9-bar"><i style="width:' + (pct * 100).toFixed(1) + '%"></i></div><small>' + (m.now === null ? 'Measured on ' + dm(addDays(pe, 0)) + ': ' + how : how) + '</small></div>';
}
function plan90HTML() {
  var M = planModel(); if (!M) return '';
  var now = M.now, ms = M.measures, sun = M.sun, ans = sun.answers;
  var h = '<section class="card p9"><h3>First 90 days <span class="r">' + dm(M.start) + ' – ' + dmy(M.end) + ' · ' + (M.before ? 'starts in ' + (1 - M.day) + ' day' + (M.day === 0 ? '' : 's') : M.after ? 'finished' : 'day ' + M.day + ' of ' + M.days) + '</span></h3>';
  if (!M.after) {
    h += '<div class="p9-now"><div class="lbl">' + (M.before ? 'First week' : 'This week') + ' · week ' + now.w + ' · at most 2 hours</div>' +
      '<div class="p9-t' + (now.done ? ' done' : '') + '">' + esc(now.t) + (now.halved ? ' <span class="p9-half">halved</span>' : '') + '</div>' +
      (now.when ? '<div class="p9-d">' + esc(now.when) + '</div>' : '') +
      '<div class="p9-btns"><button class="btn' + (now.done ? '' : ' primary') + '" data-act="p90done" data-v="' + now.w + '">' + (now.done ? 'Done ✓ · undo' : 'Done') + '</button>' +
      (now.done ? '' : '<button class="btn" data-act="p90half" data-v="' + now.w + '">' + (now.halved ? 'Back to full size' : 'Halve it') + '</button>') + '</div>' +
      (M.open.length >= 2 ? '<div class="p9-d neg">Weeks ' + M.open.map(function (x) { return x.w; }).join(', ') + ' are still open: the plan says halve the next task rather than drop the plan.</div>' :
        '<div class="p9-d">“Halve it”: if a task slips two weeks running, cut the next one in half instead of dropping the plan.</div>') + '</div>';
    var y = yesterdayLeft();
    h += '<div class="p9-habit"><span><b>Daily, 5 minutes:</b> yesterday’s transactions</span><span class="num">' + (!y.n ? 'nothing logged' : y.open ? y.open + ' to sort' : 'all sorted ✓') + '</span></div>';
    var found = sun.moves.map(function (tx) { return esc(tx.description || tx.subcategory || tx.category) + ' ' + n0(+tx.amount || 0) + ' on ' + dm(pd(tx.date)); });
    function yn(k, label) {
      var v = ans[k], auto = k === 'inv' && v === undefined && found.length;
      return '<div class="p9-q"><span>' + label + '</span><span class="seg2" role="radiogroup" aria-label="' + label + '">' +
        ['1', '0'].map(function (o) { var on = v === undefined ? (auto && o === '1') : String(+v) === o; return '<button role="radio" aria-checked="' + !!on + '" class="' + (on ? 'on' : '') + '" data-act="p90sun" data-v="' + sun.date + ':' + k + ':' + o + '">' + (o === '1' ? 'Yes' : 'No') + '</button>'; }).join('') + '</span></div>';
    }
    if (!M.before) h += '<div class="p9-sun"><div class="lbl">Sunday check · ' + dm(pd(sun.date)) + '</div>' + yn('inv', 'Did money move to investments this week?') +
      (found.length ? '<div class="p9-auto">Found: ' + found.join(', ') + '</div>' : '<div class="p9-d">Nothing to investing or 3a in your transactions this week yet.</div>') + yn('task', 'Did this week’s task get done?') + '</div>';
  }
  h += '<details class="p9-weeks"' + (UI.p9Weeks || M.before ? ' open' : '') + ' data-act="p90weeks"><summary class="lbl">The ' + M.tasks.length + ' weeks · ' + M.doneN + ' done</summary><div class="p9-wk">' +
    M.tasks.map(function (x) {
      var cur = x.w === M.week && !M.before && !M.after, late = !x.done && x.w < M.week && !M.before;
      return '<div><span class="n">Week ' + x.w + '</span><span class="' + (x.done ? 'done' : cur ? 'cur' : late ? 'late' : '') + '">' + esc(x.t) + (x.halved ? ' <span class="p9-half">halved</span>' : '') + '</span>' +
        '<button class="p9-tick' + (x.done ? ' ok' : '') + '" data-act="p90done" data-v="' + x.w + '" aria-label="' + (x.done ? 'Undo week ' : 'Tick week ') + x.w + '">' + (x.done ? '✓' : '○') + '</button></div>';
    }).join('') + '</div></details>';
  h += '<div class="p9-ms"><div class="lbl">Day-90 measures · ' + dmy(M.end) + '</div>' +
    measureRow('Household invested', '(no home, no locked pensions)', ms.hh) + measureRow('Your invested money', '', ms.me) +
    saveRow9('Household saving in ' + (ms.hhSave ? ms.hhSave.p.start.toLocaleDateString('en-GB', { month:'long' }) : ''), ms.hhSave, 'the change in household invested over that pay period') +
    saveRow9('Your saving in ' + (ms.meSave ? ms.meSave.p.start.toLocaleDateString('en-GB', { month:'long' }) : ''), ms.meSave, 'Saved per period for ' + (ms.meSave ? ms.meSave.p.start.getDate() + '.' + (ms.meSave.p.start.getMonth() + 1) + '.–' + ms.meSave.p.end.getDate() + '.' + (ms.meSave.p.end.getMonth() + 1) + '.' : '')) +
    (ms.raise ? '<div class="p9-m"><div class="p9-mt"><span>Raise</span><span class="num">' + (ms.raise.done ? 'answer in ✓' : 'a written answer') + '</span></div><div class="p9-btns"><button class="btn" data-act="p90raise">' + (ms.raise.done ? 'Undo' : 'Got the answer') + '</button></div></div>' : '') +
    '</div></section>';
  return h;
}
// one line on Home
function plan90Line() {
  var M = planModel(); if (!M || M.after) return '';
  var t = M.now;
  return '<button class="p9-home" data-nav="goals"><span><b>' + (M.before ? 'Plan starts ' + dm(M.start) : 'Week ' + t.w + ' · ' + esc(t.t)) + '</b>' +
    '<small>' + (M.before ? 'First task: ' + esc(t.t) : (t.done ? 'done this week ✓' : esc(t.when || '')) + ' · day ' + M.day + ' of ' + M.days) + '</small></span><span class="num">' + M.doneN + ' of ' + M.tasks.length + ' done</span></button>';
}

export { planGet, planModel, planAct, plan90HTML, plan90Line, investedOn, savedIn, investMoves };

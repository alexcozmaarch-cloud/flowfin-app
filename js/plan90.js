// FlowFin · First 90 days: the weekly plan from "Starting point — December 2026", tracked in the app.
// The plan itself (tasks, targets, accounts left out) arrives through the Drive inbox as the 'plan90' setting,
// so nothing personal sits in this public code. Your ticks live in the 'plan90_state' setting.
// Measures fill themselves: invested money from Wealth (cash + investments, no home, no locked pensions,
// minus accounts the plan leaves out), saving from your transactions. Model 17.12.2026.
// Shared settings and state (DATA, UI …) are globals from js/config.js.
import { addDays, calcTotals, daysBetween, inPeriod, ownShare, pd, periodFor, today, txs, ymd } from './core.js';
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
    return d >= ymd(from) && d <= ymd(to) && tx.type !== 'income' && tx.type !== 'refund' && (tx.category === 'Financial Investing' || tx.category === 'Retirement 3a');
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

export { planGet, planModel, planAct, investedOn, savedIn, investMoves };

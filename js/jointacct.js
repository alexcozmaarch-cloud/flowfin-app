// FlowFin · Joint account tab: the household's shared UBS account, kept apart from your own budget.
// Rows live in the Sheet tab JointTx, imported from UBS exports (PDF or CSV); nothing here counts in your own spending.
// Approved 3.12.2026 (mockup "FlowFin Joint Account" v2).
//
// Personal details (whose card is whose, the account holders' names, rules naming people or providers) live in the
// Settings row joint_cfg, never in this public code:
//   joint_cfg = { account:'···1234', startDay:20, partner:'Sam', cards:{ '123':'you', '456':'partner' },
//                 people:{ you:'regex', partner:'regex', savings:'regex' }, rules:[[regex, group, sub]], alias:{ 'Full name':'Short' } }
// Your own fixes: Settings joint_over = { 'normalised name':[group, sub] } (give one line a group, every line with that name follows).
import { $, addDays, chf0, esc, fmtCHF, pd, today, toast, txs, ymd } from './core.js';
import { saveRow } from './api.js';
import { draw } from './nav.js';
import { saveSetting } from './settings.js';
import { saveMany, setting } from './transactions.js';
import { isJointRefund, jointRefundRow } from './joint.js';

// sub-group → its group, whether it's a scheduled bill, and how often (months; 0 = varies, averaged)
var SUBS = {
  'Mortgage interest':['Home', 1, 3], 'Condo fund (STWEG)':['Home', 1, 0], 'Electricity':['Home', 1, 3], 'Phone & internet':['Home', 1, 1],
  'Municipality':['Home', 1, 12], 'Rent':['Home', 1, 1], 'Radio/TV fee':['Home', 1, 12], 'Parking space':['Home', 1, 6], 'Help at home':['Home', 1, 1], 'Furniture & DIY':['Home', 0], 'Home other':['Home', 0],
  'Daycare':['Kids', 1, 1], 'Classes':['Kids', 1, 6], 'Outings & play':['Kids', 0],
  'Health insurance':['Health', 1, 1], 'Dentist':['Health', 0], 'Doctors & hospital':['Health', 0], 'Pharmacy':['Health', 0],
  'Groceries':['Food', 0], 'Eating out':['Food', 0], 'Convenience & bakery':['Food', 0],
  'Lease':['Car', 1, 1], 'Fuel':['Car', 0], 'Parking':['Car', 0], 'Service & repairs':['Car', 0], 'Memberships':['Car', 1, 12], 'Road tax':['Car', 1, 12], 'Taxes':['Taxes', 0],
  'Other insurance':['Insurance', 1, 12], 'Holidays':['Travel', 0], 'Vet':['Pets', 0], 'Pet supplies':['Pets', 0],
  'Invoices (CembraPay)':['Shopping', 0], 'Electronics':['Shopping', 0], 'Clothes & shoes':['Shopping', 0], 'Culture & events':['Shopping', 0], 'Stationery & gifts':['Shopping', 0],
  'Public transport':['Getting around', 0], 'Account fees':['Bank', 0], 'Cash':['Bank', 0], 'Unmatched':['To check', 0]
};
var GROUPS = ['Home', 'Kids', 'Health', 'Food', 'Car', 'Insurance', 'Travel', 'Pets', 'Shopping', 'Getting around', 'Credit card', 'Taxes', 'Bank', 'To check'];   // Credit card: a card bill paid from the account, not itemised here
var COLORS = { Kids:'var(--ink)', Home:'var(--s2)', Health:'var(--signal)', Food:'var(--good)', Car:'var(--s3)', other:'var(--s4)' };
// common Swiss merchants (anything personal comes from joint_cfg.rules)
var GENERIC = [
  [/revolut/i, 'Moves', 'To Revolut'],
  [/\b(coop)(?! ?pronto)|migros(?! ?(bank|restaurant))|denner|aligro|\blidl\b|\baldi\b|\bvolg\b|\bspar\b|migrolino|too ?good ?to ?go|toogoodtog|topden|landi\b/i, 'Food', 'Groceries'],
  [/coop ?pronto|b(ä|ae)ckerei|brot|confise|honold|sprüngli|spruengli|l(ä|ae)derach|kiosk|avec\b/i, 'Food', 'Convenience & bakery'],
  [/restaurant|ristorante|pizzeria|trattoria|mcdonald|burger|hiltl|tibits|bistro|caf[eé]\b|\bbar\b|brasserie|sushi|kebab|thai|takeaway|just ?eat|uber ?eats|smood/i, 'Food', 'Eating out'],
  [/agrola|\bavia\b|migrol|\beni\b|\bbp\b|shell|socar|tamoil|tankstelle|my stop/i, 'Car', 'Fuel'],
  [/parking|parkhaus|autosilo|parkuhr|parki/i, 'Car', 'Parking'],
  [/garage|emil frey|amag|rapido|reifen|car ?wash/i, 'Car', 'Service & repairs'],
  [/touring club|\btcs\b/i, 'Car', 'Memberships'],
  [/\bzvv\b|\bsbb\b|cff ffs|postauto|vbz/i, 'Getting around', 'Public transport'],
  [/swisscom|sunrise|\bsalt\b|wingo|yallo/i, 'Home', 'Phone & internet'],
  [/serafe/i, 'Home', 'Radio/TV fee'],
  [/strassenverkehrsamt/i, 'Car', 'Road tax'],
  [/steuerbezug|steueramt|kantonales steuer|staats- und gemeindesteuer|bundessteuer/i, 'Taxes', 'Taxes'],
  [/\bekz\b|\bewz\b|elektrizit/i, 'Home', 'Electricity'],
  [/ikea|\bobi\b|jumbo|hornbach|bauhaus|s(ø|o)strene|tchibo|maison|micasa|pfister/i, 'Home', 'Furniture & DIY'],
  [/helsana|\bcss\b|swica|sanitas|visana|concordia|groupe mutuel|\bkpt\b|\bassura\b/i, 'Health', 'Health insurance'],
  [/tierspital|kleintier|tierarzt|tierklinik|vet\b/i, 'Pets', 'Vet'],
  [/apotheke|pharma|amavita|toppharm|sunstore|drogerie/i, 'Health', 'Pharmacy'],
  [/spital|klinik|praxis(?!.*klein)|arzt|ärzt|aerzt/i, 'Health', 'Doctors & hospital'],
  [/zooshop|fressnapf|qualipet/i, 'Pets', 'Pet supplies'],
  [/allianz|axa\b|mobiliar|zurich vers|generali|baloise|helvetia|\bawp\b/i, 'Insurance', 'Other insurance'],
  [/\bzoo\b|hallenbad|strandbad|freibad|technorama|spielkiste|kiddy|museum/i, 'Kids', 'Outings & play'],
  [/cembrapay|powerpay|klarna/i, 'Shopping', 'Invoices (CembraPay)'],
  [/digitec|galaxus|interdiscount|media ?markt|fust/i, 'Shopping', 'Electronics'],
  [/\bzara\b|\bh&m\b|manor|decathlon|\bitx\b|globus|zalando|uniqlo|\bc&a\b/i, 'Shopping', 'Clothes & shoes'],
  [/opernhaus|tonhalle|kino|cinema|ticketcorner|theater/i, 'Shopping', 'Culture & events'],
  [/papeterie|buchhandlung|orell|thalia/i, 'Shopping', 'Stationery & gifts'],
  [/hotel|booking\.com|airbnb|easyjet|swiss intl|lufthansa|\bklm\b|singaporeair|flyscoot|cheaptickets|reisemedizin|edelweiss|ryanair|wizz/i, 'Travel', 'Holidays'],
  [/balance closing|service prices|custody price|kontoführung|account fee/i, 'Bank', 'Account fees'],
  [/\bubs\b.*(atm|bancomat)|^ubs [a-zäöü]+$|bargeld|cash withdrawal/i, 'Bank', 'Cash']
];

// the same page shows the joint account and, as history, your personal account (4.12.2026): each has its own Sheet tab and settings
var ACCTS = { joint:{ table:'JointTx', cfg:'joint_cfg', over:'joint_over', name:'Joint account', month:'joint month' },
  personal:{ table:'PersonalTx', cfg:'personal_cfg', over:'personal_over', name:'Personal account', month:'month' } };
function acct(a) { return ACCTS[a || UI.jtAcct || 'joint'] || ACCTS.joint; }
function cfg(a) { try { return JSON.parse(setting(acct(a).cfg, '') || '{}') || {}; } catch (e) { return {}; } }
function overrides(a) { try { return JSON.parse(setting(acct(a).over, '') || '{}') || {}; } catch (e) { return {}; } }
function rx(s) { try { return s ? new RegExp(s, 'i') : null; } catch (e) { return null; } }
function norm(s) { return String(s || '').toLowerCase().replace(/[0-9]{3,}[-0-9]*/g, ' ').replace(/[^a-zäöüéèàç&*]+/g, ' ').trim().split(' ').slice(0, 3).join(' '); }
function rows(a) { return (DATA[acct(a).table] || []).slice().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (+b.ord || 0) - (+a.ord || 0); }); }
function cardKey(card) { var m = String(card || '').match(/(\d{3})-\d$|(\d{3})$/); return m ? (m[1] || m[2]) : ''; }
function cardOwner(card, C) { var k = cardKey(card); if (!k) return ''; var o = (C.cards || {})[k]; return o === 'you' ? 'you' : o ? (C.partner || 'partner') : ''; }
function alias(s, C) { s = String(s || '').replace(/\s{2,}/g, ' ').trim(); var a = C.alias || {}; Object.keys(a).forEach(function (k) { if (s.indexOf(k) > -1) s = s.replace(k, a[k]); }); return s; }

// which group and sub-group one line belongs to, and what kind of line it is (in / move / spend)
function classify(r, C, O, R) {
  var amt = +r.amount || 0, text = (r.description || '') + ' ' + (r.detail || ''), P = C.people || {};
  var sav = rx(P.savings), you = rx(P.you), par = rx(P.partner), refund = /refund/i.test(r.detail || '');
  if (r.grp && r.sub) return { g:r.grp, s:r.sub, t:r.grp === 'In' ? 'in' : r.grp === 'Moves' ? 'move' : 'spend' };
  var mv = (C.moves || []).filter(function (x) { var re = rx(x[0]); return re && re.test(text); })[0];   // [regex, sub when money goes out, sub when it comes back]
  if (mv) return amt < 0 ? { g:'Moves', s:mv[1], t:'move' } : { g:'In', s:mv[2] || mv[1], t:'in' };
  var inc = amt > 0 && (C.income || []).filter(function (x) { var re = rx(x[0]); return re && re.test(text); })[0];
  if (inc) return { g:'In', s:inc[1], t:'in' };
  if (sav && sav.test(r.description || '')) return amt > 0 ? { g:'In', s:'From joint savings', t:'in' } : { g:'Moves', s:'To joint savings', t:'move' };
  if (you && you.test(r.description || '')) return amt > 0 ? { g:'In', s:'You', t:'in' } : { g:'Moves', s:'Paid back to you', t:'move' };
  if (par && par.test(r.description || '')) return amt > 0 ? { g:'In', s:C.partner || 'Partner', t:'in' } : { g:'Moves', s:'Paid back to ' + (C.partner || 'partner'), t:'move' };
  if (amt > 0 && !refund) return { g:'In', s:'Other money in', t:'in' };
  var o = O[norm(r.description)]; if (o) return { g:o[0], s:o[1], t:o[0] === 'Moves' ? 'move' : 'spend' };
  for (var i = 0; i < R.length; i++) if (R[i][0] && R[i][0].test(text)) return { g:R[i][1], s:R[i][2], t:R[i][1] === 'Moves' ? 'move' : 'spend' };
  return { g:'To check', s:'Unmatched', t:'spend' };
}
function ruleList(C) {
  return (C.rules || []).map(function (x) { return [rx(x[0]), x[1], x[2]]; }).filter(function (x) { return x[0]; }).concat(GENERIC);
}
function cycleOf(d, start) {   // the joint month a date falls in: from the start day to the day before it next month
  var y = d.getFullYear(), m = d.getMonth(); if (d.getDate() < start) { m--; if (m < 0) { m = 11; y--; } }
  return y + '-' + (m < 9 ? '0' : '') + (m + 1);
}
function cycleRange(key, start) { var y = +key.slice(0, 4), m = +key.slice(5) - 1; return { from:new Date(y, m, start), to:addDays(new Date(y, m + 1, start), -1) }; }
var MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function cycleName(key) { return MN[+key.slice(5) - 1] + (key.slice(0, 4) !== String(today().getFullYear()) ? ' ' + key.slice(2, 4) : ''); }
function shortName(s) { s = s.replace(/\s+c\/o.*$/i, '').replace(/\s+(Versicherungen|Versicherungs-Gesellschaft|Elektrizitätswerke des Kantons Zürich)\b.*$/i, '').replace(/\s+(AG|GmbH|gmbh|S\.A|SA)$/,'').trim(); return s.length > 30 ? s.slice(0, 28).trim() + '…' : s; }
function dm(d) { return d.getDate() + '.' + (d.getMonth() + 1) + '.'; }

function model() {
  var C = cfg(), O = overrides(), R = ruleList(C), start = +C.startDay || 20;
  var L = rows().map(function (r) { var c = classify(r, C, O, R), meta = SUBS[c.s] || [c.g, 0]; return { r:r, d:pd(r.date), a:+r.amount || 0, g:c.g, s:c.s, t:c.t, fixed:c.t === 'spend' && !!meta[1], every:meta[2] || 0 }; });
  L.forEach(function (x) { x.cy = cycleOf(x.d, start); });
  var first = L.length ? L[L.length - 1].d : null, nowKey = cycleOf(today(), start);
  var keys = []; L.forEach(function (x) { if (keys.indexOf(x.cy) < 0) keys.push(x.cy); }); keys.sort();
  // a month counts for averages only when the data covers all of it and it's over
  var full = keys.filter(function (k) { var rg = cycleRange(k, start); return k !== nowKey && first && rg.from >= first; }).slice(-4);
  return { C:C, L:L, start:start, keys:keys, full:full, nowKey:nowKey, first:first, last:L.length ? L[0] : null };
}
function sum(L, f) { return L.reduce(function (s, x) { return f(x) ? s + x.a : s; }, 0); }
function spendOf(L) { return -sum(L, function (x) { return x.t === 'spend'; }); }
function inCycle(M, k) { return M.L.filter(function (x) { return x.cy === k; }); }
function avg(M, f) { if (!M.full.length) return 0; return M.full.reduce(function (s, k) { return s + f(inCycle(M, k)); }, 0) / M.full.length; }

// ─── fixed costs: one line per payee, with how often, the next date and the cost per month ───
function fixedList(M) {
  var by = {};
  M.L.forEach(function (x) {
    if (!x.fixed) return;
    var k = x.s === 'Mortgage interest' ? 'mortgage' : x.s + '|' + norm(x.r.description);
    var F = by[k] = by[k] || { name:x.s === 'Mortgage interest' ? 'Mortgage interest' : shortName(alias(x.r.description, M.C)), g:x.g, s:x.s, every:x.every, pays:{}, total:0 };
    F.pays[x.r.date] = (F.pays[x.r.date] || 0) - x.a; F.total -= x.a;
  });
  var months = M.first ? Math.max(1, (today() - M.first) / 864e5 / 30.44) : 1;
  return Object.keys(by).map(function (k) {
    var F = by[k], ds = Object.keys(F.pays).sort(), last = ds[ds.length - 1], n = ds.length, d = pd(last);
    var every = F.every;
    // seen more than once: trust the gaps between payments over the default. Small extra payments (under half the
    // latest) are left out, and the typical recent gap is used, so one odd payment can't turn yearly into twice a year
    var big = ds.filter(function (x) { return F.pays[x] >= F.pays[last] * 0.5; }).slice(-5), gaps = [];
    for (var gi = 1; gi < big.length; gi++) gaps.push((pd(big[gi]) - pd(big[gi - 1])) / 864e5 / 30.44);
    gaps.sort(function (a, b) { return a - b; });
    if (every && gaps.length) {
      var gap = gaps[Math.floor((gaps.length - 1) / 2)];
      every = [1, 3, 6, 12].reduce(function (b, x) { return Math.abs(Math.log(x / gap)) < Math.abs(Math.log(b / gap)) ? x : b; }, 1);
    }
    F.last = F.pays[last]; F.n = n; F.lastDate = d;
    var yearAgo = new Date(today().getTime() - 365 * 864e5), recent = ds.filter(function (x) { return pd(x) >= yearAgo; }).reduce(function (s, x) { return s + F.pays[x]; }, 0);
    F.perMonth = every ? F.last / every : recent / Math.min(12, months);   // no schedule: the last 12 months only, so old years don't inflate it
    F.next = every ? (d.getDate() >= 28 ? new Date(d.getFullYear(), d.getMonth() + every + 1, 0) : new Date(d.getFullYear(), d.getMonth() + every, d.getDate())) : null;   // end-of-month bills stay at the end
    // stopped: a bill that missed its next date by more than half its cycle (at least 45 days), or nothing in a year (4.12.2026: old rent, old daycare)
    F.stopped = every ? (today() - F.next) / 864e5 > Math.max(45, every * 30.44 / 2) : d < yearAgo;
    F.how = every === 1 ? 'monthly · around the ' + d.getDate() + '.' : every === 3 ? 'quarterly' : every === 6 ? 'twice a year?' : every === 12 ? (n > 1 ? 'yearly' : 'yearly? (seen once)') : 'varies · averaged';
    return F;
  }).sort(function (a, b) { return b.perMonth - a.perMonth; });
}

// ─── the page ─────────────────────────────────────────────────────────────
function jointAcctHTML() {
  var M = model(), C = M.C;
  var A = acct(), isJ = A === ACCTS.joint;
  var h = '<div class="pagehead"><h2>' + A.name + '</h2><span class="r">' + esc(C.account ? 'UBS ' + C.account : 'UBS') + (isJ ? ' · not counted in your own budget' : ' · history from your bank statements, not counted in your budget') + '</span></div>' +
    '<span class="seg2 jt-acct" role="radiogroup" aria-label="Account">' + Object.keys(ACCTS).map(function (k) { var on = ACCTS[k] === A; return '<button role="radio" aria-checked="' + on + '" class="' + (on ? 'on' : '') + '" data-act="jtacct" data-v="' + k + '">' + ACCTS[k].name.replace(' account', '') + '</button>'; }).join('') + '</span>';
  if (!M.L.length) return h + importHTML(M) + defsHTML(M) + '<section class="card"><p class="soon">Import a UBS export of the ' + (isJ ? 'joint' : 'personal') + ' account to start: in UBS Digital Banking, open the account, Download, then PDF or Excel (CSV). Up to 500 transactions per file; import again any time, rows already in are skipped.</p></section>';
  var key = UI.jtMonth && M.keys.indexOf(UI.jtMonth) > -1 ? UI.jtMonth : M.keys[M.keys.length - 1], rg = cycleRange(key, M.start), cur = inCycle(M, key), isNow = key === M.nowKey;
  var inBy = {}; cur.forEach(function (x) { if (x.t === 'in') inBy[x.s] = (inBy[x.s] || 0) + x.a; });
  var inList = Object.keys(inBy).sort(function (a, b) { return inBy[b] - inBy[a]; }).map(function (k) { return (k === 'You' ? 'you' : k) + ' ' + chf0(inBy[k]); }).join(', ');
  var mvBy = {}; cur.forEach(function (x) { if (x.t === 'move') mvBy[x.s] = (mvBy[x.s] || 0) - x.a; });
  var inAll = sum(cur, function (x) { return x.t === 'in'; }), fix = -sum(cur, function (x) { return x.fixed; }), all = spendOf(cur), moved = -sum(cur, function (x) { return x.t === 'move'; });
  var toSav = -sum(cur, function (x) { return x.s === 'To joint savings'; }), back = -sum(cur, function (x) { return /^Paid back/.test(x.s); });
  var oneoff = function (L) { return -sum(L, function (x) { return x.t === 'spend' && !x.fixed && x.g !== 'Credit card' && x.a <= -1000; }); };   // a card bill is many purchases, not a one-off
  var avgAll = avg(M, spendOf), avgEx = avg(M, function (L) { return spendOf(L) - oneoff(L); });
  var payDays = M.L.filter(function (x) { return x.s === (C.paySub || 'You') && x.a > 1000; }).map(function (x) { return x.d.getDate(); }).sort(function (a, b) { return a - b; });
  var payDay = payDays.length ? payDays[Math.floor(payDays.length / 2)] : 0, bal = M.last ? +M.last.r.balance : 0;
  h += '<section class="card jt-card"><h3>' + esc(cycleName(key)) + (isNow ? ' so far' : '') + '<span class="r">' + dm(rg.from) + ' – ' + dm(rg.to) + ' · the ' + A.month + ' starts on the ' + M.start + '.</span></h3>' +
    '<div class="jt-months" role="radiogroup" aria-label="Joint month">' + M.keys.slice(-14).reverse().map(function (k) { var part = cycleRange(k, M.start).from < M.first; return '<button role="radio" aria-checked="' + (k === key) + '" class="' + (k === key ? 'on' : '') + '" data-act="jtmonth" data-v="' + k + '"' + (part ? ' title="Only partly imported"' : '') + '>' + cycleName(k) + (part ? ' (part)' : '') + '</button>'; }).join('') + '</div>' +
    '<div class="jt-hero">' +
      '<div' + (bal < 1000 ? ' class="warn"' : '') + '><b class="num">' + fmtCHF.format(bal) + '</b><span>balance on ' + dm(M.last.d) + (payDay ? ' · ' + (isJ ? 'your transfers usually arrive' : (C.paySub || 'money').toLowerCase() + ' usually arrives') + ' around the ' + payDay + '.' : '') + '</span></div>' +
      '<div><b class="num">' + chf0(inAll) + '</b><span>' + (isJ ? 'paid in' : 'money in') + (inList ? ' · ' + esc(inList) : '') + '</span></div>' +
      '<div><b class="num">' + chf0(all) + '</b><span>spent' + (isNow ? ' so far' : '') + ' · fixed ' + chf0(fix) + ', day to day ' + chf0(all - fix) + '</span></div>' +
      '<div><b class="num">' + chf0(moved) + '</b><span>moved, not spent' + (isJ ? ' · ' + chf0(toSav) + ' to joint savings, ' + chf0(back) + ' paid back to you two' : Object.keys(mvBy).length ? ' · ' + esc(Object.keys(mvBy).sort(function (a, b) { return mvBy[b] - mvBy[a]; }).slice(0, 3).map(function (k) { return k.toLowerCase() + ' ' + chf0(mvBy[k]); }).join(', ')) : '') + '</span></div></div>' +
    (M.full.length ? '<p class="soon">Average month (' + M.full.map(cycleName).join(', ') + '): <b>' + chf0(avgAll) + '</b> spent, or <b>' + chf0(avgEx) + '</b> without one-offs.</p>' : '<p class="soon">Averages start once a full joint month is imported.</p>') + '</section>';
  h += groupsHTML(M, cur, key) + fixedHTML(M) + chartHTML(M) + (isJ ? peopleHTML(M) : '') + txListHTML(M, cur, key) + importHTML(M) + defsHTML(M);
  return h;
}

function groupsHTML(M, cur, key) {
  var subsOf = {}; M.L.forEach(function (x) { if (x.t === 'spend') (subsOf[x.g] = subsOf[x.g] || {})[x.s] = 1; });
  var now = {}, av = {}, snow = {}, sav = {};
  GROUPS.forEach(function (g) { now[g] = -sum(cur, function (x) { return x.t === 'spend' && x.g === g; }); av[g] = avg(M, function (L) { return -sum(L, function (x) { return x.t === 'spend' && x.g === g; }); }); });
  Object.keys(subsOf).forEach(function (g) { Object.keys(subsOf[g]).forEach(function (s) { snow[s] = -sum(cur, function (x) { return x.t === 'spend' && x.s === s; }); sav[s] = avg(M, function (L) { return -sum(L, function (x) { return x.t === 'spend' && x.s === s; }); }); }); });
  var mx = Math.max.apply(null, GROUPS.map(function (g) { return Math.max(now[g], av[g]); }).concat([1]));
  var open = UI.jtOpen || {};
  var list = GROUPS.filter(function (g) { return now[g] >= 0.5 || av[g] >= 0.5; }).sort(function (a, b) { return (av[b] || now[b]) - (av[a] || now[a]); });
  return '<section class="card jt-card"><h3>Where it goes<span class="r">' + esc(cycleName(key)) + ' · red line = average month</span></h3>' +
    '<div class="jt-gr h"><span>Group</span><span class="jt-sp"></span><span class="num">' + esc(cycleName(key)) + '</span><span class="num">avg</span></div>' +
    list.map(function (g) {
      var subs = Object.keys(subsOf[g] || {}).sort(function (a, b) { return sav[b] - sav[a] || snow[b] - snow[a]; });
      return '<details class="jt-gx" data-act="jtgrp" data-g="' + esc(g) + '"' + (open[g] ? ' open' : '') + '><summary class="jt-gr"><span><b>' + esc(g) + '</b></span>' +
        '<span class="jt-gb" aria-hidden="true"><i style="width:' + (now[g] / mx * 100).toFixed(1) + '%"></i>' + (M.full.length ? '<b style="left:' + (av[g] / mx * 100).toFixed(1) + '%"></b>' : '') + '</span>' +
        '<span class="num">' + chf0(now[g]) + '</span><span class="num mu">' + (M.full.length ? chf0(av[g]) : '–') + '</span></summary>' +
        subs.map(function (s) { var meta = SUBS[s] || [g, 0]; return '<div class="jt-gs"><span>' + esc(s) + '<i class="jt-tag">' + (meta[1] ? 'fixed' : 'day to day') + '</i></span><span class="num">' + chf0(snow[s]) + '</span><span class="num mu">' + (M.full.length ? chf0(sav[s]) : '–') + '</span></div>'; }).join('') + '</details>';
    }).join('') +
    (now['To check'] || av['To check'] ? '<p class="soon">Lines in “To check” matched no rule: tap one in Transactions below and give it a group; every line with that name follows.</p>' : '') + '</section>';
}

function fixedHTML(M) {
  var all = fixedList(M), F = all.filter(function (x) { return !x.stopped; }), gone = all.filter(function (x) { return x.stopped; });
  var tot = F.reduce(function (s, x) { return s + x.perMonth; }, 0);
  var regular = avg(M, function (L) { return sum(L, function (x) { return x.t === 'in' && x.s !== 'From joint savings' && x.s !== 'Other money in'; }); });
  if (!F.length) return '';
  gone.sort(function (a, b) { return b.lastDate - a.lastDate; });
  return '<section class="card jt-card"><h3>Fixed costs<span class="r">≈ ' + chf0(tot) + ' a month</span></h3><div class="tblwrap"><table class="tbl"><thead><tr><th>Payment</th><th>Next</th><th class="r jt-last">Last</th><th class="r">Per month</th></tr></thead><tbody>' +
    F.map(function (x) {
      return '<tr><td>' + esc(x.name) + '<small>' + esc(x.g + ' › ' + x.s + ' · ' + x.how) + '</small></td><td class="num">' + (x.next ? (x.next < today() ? 'due' : dm(x.next) + (x.next.getFullYear() !== today().getFullYear() ? String(x.next.getFullYear()).slice(2) : '')) : '–') + '</td>' +
        '<td class="r num jt-last">' + fmtCHF.format(x.last) + '</td><td class="r num">' + chf0(x.perMonth) + '</td></tr>';
    }).join('') + '<tr class="sub"><td>Total</td><td></td><td class="jt-last"></td><td class="r num">' + chf0(tot) + '</td></tr></tbody></table></div>' +
    (gone.length ? '<p class="soon">Stopped, not counted: ' + gone.map(function (x) { return esc(x.name) + ' (last ' + dm(x.lastDate) + String(x.lastDate.getFullYear()).slice(2) + ')'; }).join(' · ') + '</p>' : '') +
    (regular ? '<p class="soon">You both pay in about ' + chf0(regular) + ' a month; after fixed costs that leaves about <b>' + chf0(regular - tot) + '</b> for day-to-day spending and savings. Quarterly bills count ÷ 3, yearly ÷ 12; a yearly bill seen once is marked “yearly?”.</p>' : '') + '</section>';
}

function chartHTML(M) {
  var ks = M.keys.filter(function (k) { return cycleRange(k, M.start).from >= M.first || k === M.nowKey; }).slice(-6); if (ks.length < 2) return '';
  var top = ['Kids', 'Home', 'Health', 'Food', 'Car'], W = 560, H = 150, bw = Math.min(64, (W - 60) / ks.length - 16);
  var tot = ks.map(function (k) { return spendOf(inCycle(M, k)); }), mx = Math.max.apply(null, tot.concat([1]));
  var bars = ks.map(function (k, i) {
    var L = inCycle(M, k), x = 30 + i * (W - 40) / ks.length, y = H, out = '';
    top.concat(['other']).forEach(function (g) {
      var v = g === 'other' ? -sum(L, function (z) { return z.t === 'spend' && top.indexOf(z.g) < 0; }) : -sum(L, function (z) { return z.t === 'spend' && z.g === g; });
      var hh = Math.max(0, v / mx * H); y -= hh; out += '<rect x="' + x.toFixed(0) + '" y="' + (y + 10).toFixed(1) + '" width="' + bw.toFixed(0) + '" height="' + hh.toFixed(1) + '" fill="' + COLORS[g] + '"/>';
    });
    return out + '<text x="' + (x + bw / 2).toFixed(0) + '" y="' + (H + 26) + '" text-anchor="middle">' + cycleName(k) + (k === M.nowKey ? ' (so far)' : '') + '</text><text x="' + (x + bw / 2).toFixed(0) + '" y="' + (y + 4).toFixed(0) + '" text-anchor="middle" fill="var(--ink)">' + chf0(tot[i]) + '</text>';
  }).join('');
  return '<section class="card jt-card"><h3>Month by month<span class="r">spent only, not savings or paybacks</span></h3><svg class="jt-chart" viewBox="0 -20 ' + W + ' ' + (H + 54) + '" role="img" aria-label="' + esc(ks.map(function (k, i) { return cycleName(k) + ' ' + chf0(tot[i]); }).join(', ')) + '"><g font-family="IBM Plex Mono,monospace" font-size="11" fill="var(--muted)">' + bars + '</g></svg>' +
    '<div class="jt-lg">' + top.map(function (g) { return '<span><i style="background:' + COLORS[g] + '"></i>' + g + '</span>'; }).join('') + '<span><i style="background:' + COLORS.other + '"></i>Everything else</span></div></section>';
}

function peopleHTML(M) {
  if (!M.full.length) return '';
  var C = M.C, P = C.partner || 'partner', who = {};
  M.L.forEach(function (x) { if (x.r.card && x.t === 'spend' && M.full.indexOf(x.cy) > -1) { var o = cardOwner(x.r.card, C) || 'card ···' + cardKey(x.r.card); var W = who[o] = who[o] || { tot:0, g:{} }; W.tot -= x.a; W.g[x.g] = (W.g[x.g] || 0) - x.a; } });
  var n = M.full.length, cards = Object.keys(who).sort(function (a) { return a === 'you' ? -1 : 1; }).map(function (o) {
    var W = who[o], top = Object.keys(W.g).sort(function (a, b) { return W.g[b] - W.g[a]; }).slice(0, 3);
    var ck = Object.keys(C.cards || {}).filter(function (k) { return (C.cards[k] === 'you') === (o === 'you') && (o === 'you' || o === P); })[0];
    return '<div class="jt-cw"><b>' + esc(o === 'you' ? 'You' : o) + (ck ? ' · ···' + esc(ck) : '') + '</b><span class="num">' + chf0(W.tot / n) + ' a month</span><small>' + esc(top.map(function (g) { return g + ' ' + chf0(W.g[g] / n); }).join(' · ')) + '</small></div>';
  }).join('');
  var net = function (inS, backS) { return avg(M, function (L) { return sum(L, function (x) { return x.s === inS; }) + sum(L, function (x) { return x.s === backS; }); }); };
  var nY = net('You', 'Paid back to you'), nP = net(P, 'Paid back to ' + P), t = nY + nP;
  return '<section class="card jt-card"><h3>Who spends and who puts in<span class="r">average month</span></h3>' +
    (cards ? '<div class="jt-cards">' + cards + '</div><p class="soon">Debit-card payments only; bills and direct debits belong to both of you.</p>' : '') +
    (t > 0 ? '<div class="jt-split" role="img" aria-label="You ' + Math.round(nY / t * 100) + '%, ' + esc(P) + ' ' + Math.round(nP / t * 100) + '%"><i style="width:' + (nY / t * 100).toFixed(1) + '%"></i><i style="width:' + (nP / t * 100).toFixed(1) + '%"></i></div>' +
      '<p class="soon"><b>You ' + chf0(nY) + ' (' + Math.round(nY / t * 100) + '%)</b> · <b>' + esc(P) + ' ' + chf0(nP) + ' (' + Math.round(nP / t * 100) + '%)</b>: paid in, minus what the account paid back to each of you.</p>' : '') + '</section>';
}

var FILTERS = [['', 'All'], ['fixed', 'Fixed'], ['day', 'Day to day'], ['move', 'Moved'], ['in', 'In'], ['check', 'To check'], ['you', 'Your card'], ['partner', 'Partner’s card']];
function txListHTML(M, cur, key) {
  var C = M.C, f = UI.jtFilter || '', q = (UI.jtQ || '').toLowerCase(), all = UI.jtAll, P = C.partner || 'partner';
  var L = (q ? M.L : cur).filter(function (x) {
    if (q && ((x.r.description || '') + ' ' + (x.r.detail || '') + ' ' + x.g + ' ' + x.s).toLowerCase().indexOf(q) < 0) return false;
    return !f || (f === 'fixed' ? x.fixed : f === 'day' ? x.t === 'spend' && !x.fixed : f === 'move' ? x.t === 'move' : f === 'in' ? x.t === 'in' : f === 'check' ? x.g === 'To check' : f === 'you' ? cardOwner(x.r.card, C) === 'you' : f === 'partner' ? cardOwner(x.r.card, C) === P : true);
  });
  var refunds = txs().filter(function (t) { return isJointRefund(t); });
  var shown = all ? L : L.slice(0, 40);
  return '<section class="card jt-card" id="jtlist"><h3>Transactions<span class="r">' + (q ? 'all months · ' : esc(cycleName(key)) + ' · ') + L.length + ' line' + (L.length === 1 ? '' : 's') + '</span></h3>' +
    '<div class="jt-tools"><input id="jtq" type="search" placeholder="Search all months" value="' + esc(UI.jtQ || '') + '" aria-label="Search joint transactions">' +
    '<div class="jt-chips" role="radiogroup" aria-label="Filter">' + FILTERS.map(function (o) { return '<button role="radio" aria-checked="' + (f === o[0]) + '" class="chip' + (f === o[0] ? ' on' : '') + '" data-act="jtfilter" data-v="' + o[0] + '">' + esc(o[0] === 'partner' ? P + '’s card' : o[1]) + '</button>'; }).join('') + '</div></div>' +
    shown.map(function (x) {
      var r = x.r, own = cardOwner(r.card, C), how = r.card ? 'card ···' + cardKey(r.card) + (own ? ' · ' + (own === 'you' ? 'you' : own) : '') : ({ dd:'direct debit', order:'payment order', ebill:'eBill', standing:'standing order', credit:'incoming', refund:'card refund' }[r.kind] || 'bank');
      var typ = x.t === 'move' ? 'moved' : x.t === 'in' ? 'in' : x.fixed ? 'fixed' : 'day to day';
      var pay = '';
      if (x.s === 'Paid back to you') {
        var hit = refunds.some(function (t) { return Math.abs((+t.amount || 0) + x.a) < 0.01 && Math.abs(pd(t.date) - x.d) <= 12 * 864e5; });
        pay = hit ? '<small class="jt-ok">✓ in your FlowFin as a household refund</small>' : '<small>not in your FlowFin yet · <button type="button" class="linkbtn" data-act="jtlog" data-id="' + esc(r.id) + '">log it as a household refund</button></small>';
      }
      var edit = UI.jtEdit === r.id ? '<div class="jt-edit"><label for="jtsub">Group for every “' + esc(norm(r.description)) + '” line</label><div class="bh-btns"><select id="jtsub">' +
        GROUPS.concat(['Moves']).map(function (g) { var ss = Object.keys(SUBS).filter(function (s) { return SUBS[s][0] === g; }); if (g === 'Moves') ss = ['To joint savings', 'To Revolut', 'Other move']; return '<optgroup label="' + esc(g) + '">' + ss.map(function (s) { return '<option value="' + esc(g + '|' + s) + '"' + (s === x.s ? ' selected' : '') + '>' + esc(s) + '</option>'; }).join('') + '</optgroup>'; }).join('') +
        '</select><button class="btn primary" data-act="jtsave" data-id="' + esc(r.id) + '">Save</button><button class="btn" data-act="jtedit" data-id="">Cancel</button></div></div>' : '';
      return '<div class="jt-tx' + (x.g === 'To check' ? ' chk' : '') + '"><span class="d num">' + dm(x.d) + '</span><button type="button" class="n" data-act="jtedit" data-id="' + esc(r.id) + '" aria-label="Change the group of ' + esc(alias(r.description, C)) + '">' + esc(alias(r.description, C)) +
        '<small>' + esc(x.g + ' › ' + x.s + ' · ' + how) + '</small></button><span class="num a' + (x.a > 0 ? ' pos' : '') + '">' + fmtCHF.format(x.a) + '<small>' + typ + '</small></span>' + (pay ? '<span class="jt-pay">' + pay + '</span>' : '') + edit + '</div>';
    }).join('') + (L.length > shown.length ? '<button class="linkbtn" data-act="jtall">Show all ' + L.length + '</button>' : '') + '</section>';
}

function importHTML(M) {
  var P = UI.jtImport;
  return '<section class="card jt-card" id="jtimp"><h3>Import from UBS<span class="r">' + (M.L.length ? M.L.length + ' lines in · ' + dm(M.first) + String(M.first.getFullYear()).slice(2) + ' – ' + dm(M.last.d) + String(M.last.d.getFullYear()).slice(2) : 'PDF or Excel (CSV)') + '</span></h3>' +
    (P ? '<div class="jt-prev"><div><b>' + P.add.length + ' new line' + (P.add.length === 1 ? '' : 's') + '</b>' + (P.skip ? ', ' + P.skip + ' already in' : '') + ' · ' + esc(P.name) + (P.add.length ? '<span class="soon"> ' + dm(pd(P.add[P.add.length - 1].date)) + ' – ' + dm(pd(P.add[0].date)) + '</span>' : '') + '</div>' +
      '<div class="bh-btns">' + (P.add.length ? '<button class="btn primary" data-act="jtimpsave">Save ' + P.add.length + '</button>' : '') + '<button class="btn" data-act="jtimpno">Cancel</button></div></div>' :
      '<label class="jt-file"><input type="file" id="jtfile" accept=".pdf,.csv,application/pdf,text/csv"><span class="btn">Choose a UBS file</span><span class="soon">UBS Digital Banking › the joint account › Download › PDF or Excel (CSV). Lines already in are skipped (same date, amount and balance).</span></label>') + '</section>';
}

function defsHTML(M) {
  var P = M.C.partner || 'your partner';
  return '<details class="card jt-card jt-defs" data-act="jtdefs"' + (UI.jtDefs ? ' open' : '') + '><summary><h3>How the numbers are counted</h3></summary><dl>' +
    [['Joint month', 'From the ' + M.start + '. to the ' + (M.start - 1) + '. of the next month, because you both pay in around the 23rd–26th. Your own FlowFin period stays the 10th.'],
     ['Paid in', 'Transfers from your own account and ' + P + '’s. Money coming back from joint savings is counted apart.'],
     ['Spent', 'Everything paid to a business or person outside the two of you: cards, bills, direct debits, eBills. Card refunds are netted.'],
     ['Moved, not spent', 'To joint savings, paybacks to you or ' + P + ' for household things paid on your own cards, top-ups to Revolut.'],
     ['Fixed', 'Bills on a schedule (monthly, quarterly, yearly), counted per month: quarterly ÷ 3, yearly ÷ 12.'],
     ['Day to day', 'Everything else: food, fuel, parking, outings, shopping, vet, holidays.'],
     ['One-off', 'A single unscheduled payment of 1’000 or more. Averages are shown with and without them.'],
     ['Average', 'The last four joint months the imports fully cover; the current month counts once it’s over.'],
     ['To check', 'Lines no rule recognised. Give one a group and every line with that name follows.']]
      .map(function (d) { return '<div><dt>' + d[0] + '</dt><dd>' + esc(d[1]) + '</dd></div>'; }).join('') + '</dl></details>';
}

// ─── reading UBS files ────────────────────────────────────────────────────
function num(s) { s = String(s || '').replace(/[’'\s]/g, '').replace(/,(?=\d{3}(\D|$))/g, ''); if (/^-?\d+,\d{2}$/.test(s)) s = s.replace(',', '.'); var n = parseFloat(s); return isNaN(n) ? null : n; }
function isoDate(s) { var m = String(s || '').match(/^(\d{2})\.(\d{2})\.(\d{4})/); if (m) return m[3] + '-' + m[2] + '-' + m[1]; m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[0] : ''; }
function kindOf(detail, amt) {
  var d = String(detail || '');
  return /refund/i.test(d) ? 'refund' : /debit card/i.test(d) ? 'card' : /direct debit|lastschrift/i.test(d) ? 'dd' : /e-?bill/i.test(d) ? 'ebill' : /standing order|dauerauftrag/i.test(d) ? 'standing' : /payment order|zahlungsauftrag/i.test(d) ? 'order' : amt > 0 ? 'credit' : 'other';
}
function finish(r) {
  var m = String(r.detail || '').match(/(\d{6,10}-\d)\s+\d\d\/\d\d/); r.card = m ? m[1] : (r.card || '');
  r.kind = kindOf(r.detail, r.amount); r.description = String(r.description || '').replace(/\s{2,}/g, ' ').trim(); r.detail = String(r.detail || '').replace(/\s{2,}/g, ' ').trim();
  return r;
}
// PDF: lines of text items (x, y, text) from pdf.js; a transaction starts with a date at the left and ends with its balance
function parsePdfLines(lines) {
  var out = [], cur = null, D = /^\d{2}\.\d{2}\.\d{4}$/, N = /^-?[\d,’']+\.\d{2}$/;
  var junk = /UBS Switzerland AG|PO Box|www\.ubs\.com|For all your questions|Displayed in|^Page \d|Trade date|Booking date|Filter criteria|Booking amount|Time period|PDF export is limited|Closing balance|Opening balance|Turnover|Total debit|transactions \d|This printout|of assets takes|error or otherwise|Account transactions|Current balance|Created on/;
  var leftX = null;
  lines.forEach(function (items) {
    var text = items.map(function (i) { return i.s; }).join(' ');
    if (/Opening balance/.test(text)) { if (cur) out.push(cur); cur = null; return; }
    if (junk.test(text)) return;
    var first = items[0], nums = items.filter(function (i) { return N.test(i.s.trim()); }), dates = items.filter(function (i) { return D.test(i.s.trim()); });
    if (first && D.test(first.s.trim()) && nums.length >= 2 && dates.length >= 2) {
      if (cur) out.push(cur);
      leftX = first.x;
      var amtItem = nums[0], balItem = nums[nums.length - 1], vd = dates[dates.length - 1];
      var desc = items.filter(function (i) { return i !== first && i.x > first.x && i.x < amtItem.x && !N.test(i.s.trim()); }).map(function (i) { return i.s; }).join(' ');
      cur = { date:isoDate(first.s.trim()), booking_date:'', description:desc, detail:'', amount:num(amtItem.s), balance:num(balItem.s), value_date:isoDate(vd.s.trim()) };
      return;
    }
    if (!cur) return;
    var rest = items;
    if (first && D.test(first.s.trim()) && leftX !== null && Math.abs(first.x - leftX) < 8) { cur.booking_date = isoDate(first.s.trim()); rest = items.slice(1); if (rest.length) { cur.description += ' ' + rest.map(function (i) { return i.s; }).join(' '); } return; }
    if (rest.length) cur.detail += (cur.detail ? ' ' : '') + rest.map(function (i) { return i.s; }).join(' ');
  });
  if (cur) out.push(cur);
  return out.filter(function (r) { return r.date && r.amount !== null && r.balance !== null; }).map(finish);
}
var PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
function loadPdfJs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  return new Promise(function (ok, bad) {
    var s = document.createElement('script'); s.src = PDFJS + 'pdf.min.js';
    s.onload = function () { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js'; ok(window.pdfjsLib); };
    s.onerror = function () { bad(new Error('Couldn’t load the PDF reader (no connection?)')); };
    document.head.appendChild(s);
  });
}
function readPdf(buf) {
  return loadPdfJs().then(function (lib) { return lib.getDocument({ data:buf }).promise; }).then(function (doc) {
    var pages = []; for (var i = 1; i <= doc.numPages; i++) pages.push(i);
    return Promise.all(pages.map(function (n) { return doc.getPage(n).then(function (p) { return p.getTextContent(); }); })).then(function (cs) {
      var lines = [];
      cs.forEach(function (c) {
        var by = [];
        c.items.forEach(function (it) {
          if (!String(it.str).trim()) return;
          var y = it.transform[5], x = it.transform[4], L = by.filter(function (l) { return Math.abs(l.y - y) < 2.5; })[0];
          if (!L) { L = { y:y, items:[] }; by.push(L); }
          L.items.push({ x:x, s:String(it.str) });
        });
        by.sort(function (a, b) { return b.y - a.y; }).forEach(function (l) { lines.push(l.items.sort(function (a, b) { return a.x - b.x; })); });
      });
      return parsePdfLines(lines);
    });
  });
}
// CSV: UBS "Excel (CSV)" export in English, German or French; ; or , separated, with a few lines of account info first
function parseCsv(text) {
  text = String(text).replace(/^﻿/, '');
  var lines = text.split(/\r?\n/), sep = (lines.slice(0, 15).join('\n').match(/;/g) || []).length > (lines.slice(0, 15).join('\n').match(/,/g) || []).length ? ';' : ',';
  var split = function (l) { var o = [], c = '', q = false; for (var i = 0; i < l.length; i++) { var ch = l[i]; if (q) { if (ch === '"') { if (l[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; } else if (ch === '"') q = true; else if (ch === sep) { o.push(c); c = ''; } else c += ch; } o.push(c); return o.map(function (s) { return s.trim(); }); };
  var hi = -1, H = [];
  for (var i = 0; i < lines.length; i++) { var c = split(lines[i]).map(function (s) { return s.toLowerCase(); }); if (c.some(function (s) { return /^(trade date|abschlussdatum|date de transaction|date de conclusion)$/.test(s); }) && c.some(function (s) { return /^(balance|saldo|solde)$/.test(s); })) { hi = i; H = c; break; } }
  if (hi < 0) throw new Error('This doesn’t look like a UBS account export (no “Trade date … Balance” header found)');
  var col = function (re) { for (var k = 0; k < H.length; k++) if (re.test(H[k])) return k; return -1; };
  var cD = col(/^(trade date|abschlussdatum|date de transaction|date de conclusion)$/), cB = col(/^(booking date|buchungsdatum|date de comptabilisation)$/), cDe = col(/^(debit|belastung|débit|debit amount)$/), cCr = col(/^(credit|gutschrift|crédit)$/), cBal = col(/^(balance|saldo|solde)$/);
  var cDesc = [col(/^(description ?1|beschreibung ?1)$/), col(/^(description ?2|beschreibung ?2)$/), col(/^(description ?3|beschreibung ?3)$/), col(/^(footnotes|fussnoten|notes de bas de page)$/)];
  var cAmt = col(/^(individual amount|einzelbetrag|montant individuel)$/);
  var out = [];
  lines.slice(hi + 1).forEach(function (l) {
    if (!l.trim()) return; var c = split(l), d = isoDate(c[cD]); if (!d) return;
    var de = num(c[cDe]), cr = num(c[cCr]), amt = de !== null && de !== 0 ? -Math.abs(de) : cr !== null && cr !== 0 ? Math.abs(cr) : num(c[cAmt]);
    if (amt === null) return;
    var d1 = String(c[cDesc[0]] || '').split(';');   // "Name;street; town": the name is what the PDF shows
    out.push(finish({ date:d, booking_date:isoDate(c[cB]), description:d1[0].trim(), detail:[c[cDesc[1]], c[cDesc[2]], c[cDesc[3]]].filter(Boolean).join('; '), amount:amt, balance:num(c[cBal]) }));
  });
  return out;
}
function rowKey(r) { return String(r.date).slice(0, 10) + '|' + (+r.amount).toFixed(2) + '|' + (r.balance === null || r.balance === '' || r.balance === undefined ? '' : (+r.balance).toFixed(2)); }
function prepareImport(name, parsed, a) {
  var have = {}; (DATA[acct(a).table] || []).forEach(function (r) { have[rowKey(r)] = 1; });
  var add = [], skip = 0, n = parsed.length;
  parsed.forEach(function (r, i) { var k = rowKey(r); if (have[k]) { skip++; return; } have[k] = 1; r._ord = n - i; add.push(r); });
  UI.jtImport = { name:name, add:add, skip:skip, acct:a || UI.jtAcct || 'joint' };
}
function importFile(file) {
  if (!file) return;
  var isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
  var rd = isPdf ? file.arrayBuffer().then(readPdf) : file.text().then(parseCsv);
  return rd.then(function (parsed) {
    if (!parsed.length) throw new Error('No transactions found in ' + file.name);
    prepareImport(file.name, parsed); draw();
    var el = $('jtimp'); if (el) el.scrollIntoView({ block:'center' });
  }).catch(function (e) { toast(e.message || String(e)); });
}
function saveImport() {
  var P = UI.jtImport; if (!P || !P.add.length) return Promise.resolve();
  var table = acct(P.acct).table;
  var rowsOut = P.add.map(function (r) { return { date:r.date, booking_date:r.booking_date || '', description:r.description, detail:r.detail, amount:r.amount, balance:r.balance, card:r.card, kind:r.kind, grp:'', sub:'', ord:r._ord }; });
  UI.jtImport = null;
  var chunks = []; for (var i = 0; i < rowsOut.length; i += 250) chunks.push(rowsOut.slice(i, i + 250));
  return chunks.reduce(function (p, ch) { return p.then(function () { return saveMany(table, ch); }); }, Promise.resolve()).then(function () { toast('Imported ' + rowsOut.length + ' lines'); draw(); });
}
// rows delivered by Claude through the Drive inbox (file key joint_rows): same dedupe as a file import
function importRows(list, a) {
  prepareImport('Claude’s import', (list || []).map(function (r) { return Object.assign({}, r); }), a || 'joint');
  if (!UI.jtImport.add.length) { UI.jtImport = null; return Promise.resolve(); }
  return saveImport();
}
function saveOverride(id, val) {
  var r = (DATA[acct().table] || []).filter(function (x) { return x.id === id; })[0]; if (!r || !val) return Promise.resolve();
  var p = val.split('|'), O = overrides(); O[norm(r.description)] = [p[0], p[1]]; UI.jtEdit = '';
  return saveSetting(acct().over, JSON.stringify(O)).then(function () { toast('Every “' + norm(r.description) + '” line is now ' + p[1]); draw(); });
}
function logPayback(id) {
  var r = (DATA.JointTx || []).filter(function (x) { return x.id === id; })[0]; if (!r) return Promise.resolve();
  var row = jointRefundRow(Math.abs(+r.amount)); row.date = String(r.date).slice(0, 10);
  return saveRow('Transaction', row).then(function () { toast('Logged as a household refund in your FlowFin'); draw(); });
}

export { jointAcctHTML, importFile, importRows, saveImport, saveOverride, logPayback, parsePdfLines, parseCsv, model as jointAcctModel, cycleOf };

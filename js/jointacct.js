// FlowFin · Joint account tab: the household's shared UBS account, kept apart from your own budget.
// Rows live in the Sheet tab JointTx, imported from UBS exports (PDF or CSV); nothing here counts in your own spending.
// Approved 3.12.2026 (mockup "FlowFin Joint Account" v2).
//
// Personal details (whose card is whose, the account holders' names, rules naming people or providers) live in the
// Settings row joint_cfg, never in this public code:
//   joint_cfg = { account:'···1234', startDay:20, partner:'Sam', cards:{ '123':'you', '456':'partner' },
//                 people:{ you:'regex', partner:'regex', savings:'regex' }, rules:[[regex, group, sub]], alias:{ 'Full name':'Short' } }
// Your own fixes: Settings joint_over = { 'normalised name':[group, sub] } (give one line a group, every line with that name follows).
import { $, addDays, chf0, esc, fmtCHF, ownShare, pd, today, toast, txs, ymd } from './core.js';
import { activeAccounts } from './wealth.js';
import { bankReady, saveRow } from './api.js';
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
  'Public transport':['Getting around', 0], 'Account fees':['Bank', 0], 'Cash':['Bank', 0], 'Unmatched':['To check', 0],
  'Subscriptions & apps':['Shopping', 0], 'Hobbies & collectibles':['Shopping', 0], 'Shopping other':['Shopping', 0], 'Sent by TWINT':['To check', 0]
};
var GROUPS = ['Home', 'Kids', 'Health', 'Food', 'Car', 'Insurance', 'Travel', 'Pets', 'Shopping', 'Getting around', 'Credit card', 'Taxes', 'Bank', 'To check'];   // Credit card: a card bill paid from the account, not itemised here
// common Swiss merchants (anything personal comes from joint_cfg.rules)
var GENERIC = [
  // a UBS credit card bill paid from the account: the PDF names it "C/O UBS CARD CENTER", the CSV "UBS Switzerland AG"
  // with "VIS1W" in the detail (22.12.2026; once PDF/CSV copies count once, the CSV line is the one kept)
  [/ubs card cent|card center|\bVIS1W\b/i, 'Credit card', 'Card bill'],
  // pillar 3a payments are savings moved, not spending (two finpension 3a payments of 7'258 sat in "To check")
  [/finpension 3a|\b3a retirement|s(ä|ae)ule 3a|pillar 3a|vorsorgestiftung 3a|\bviac\b|frankly 3a/i, 'Moves', 'To pillar 3a'],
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
  [/\bzara\b|\bh ?& ?m\b|manor|decathlon|\bitx\b|globus|zalando|uniqlo|\bc&a\b|dosenbach|jelmoli|jacadi|ochsner sport/i, 'Shopping', 'Clothes & shoes'],
  [/\brega\b/i, 'Insurance', 'Other insurance'],
  [/zooplus|pet point|brekz|fressnapf|qualipet/i, 'Pets', 'Pet supplies'],
  [/apothek|drogerie|drogaria|pharmacie|farmacia/i, 'Health', 'Pharmacy'],
  [/hirslanden|spital|klinik/i, 'Health', 'Doctors & hospital'],
  [/\bpost ch\b|die post/i, 'Home', 'Home other'],
  [/gartencenter|hornbach|jumbo|bauhaus|ikea/i, 'Home', 'Furniture & DIY'],
  [/\bomv\b|autolavaggio|car ?wash|waschanlage/i, 'Car', 'Service & repairs'],
  [/mobility genossenschaft/i, 'Car', 'Car sharing'],
  [/dentist|zahnarzt|unilabs|medbase|permanence/i, 'Health', 'Doctors & hospital'],
  [/kantonspolizei|stadtpolizei|politische gemeinde|busse\b/i, 'Home', 'Fees & fines'],
  [/opernhaus|tonhalle|kino|cinema|ticketcorner|theater/i, 'Shopping', 'Culture & events'],
  [/papeterie|buchhandlung|orell|thalia/i, 'Shopping', 'Stationery & gifts'],
  [/hotel|booking\.com|airbnb|easyjet|swiss intl|lufthansa|\bklm\b|singaporeair|flyscoot|cheaptickets|reisemedizin|edelweiss|ryanair|wizz/i, 'Travel', 'Holidays'],
  [/anthropic|openai|chatgpt|github|apify|base44|capcut|google ?one|google \*|apple\.com|itunes|patreon|spotify|netflix|adobe|microsoft|dropbox|notion|canva|midjourney/i, 'Shopping', 'Subscriptions & apps'],
  [/swissbilling/i, 'Shopping', 'Invoices (CembraPay)'],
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
function rows(a) { return dedupeBank(DATA[acct(a).table] || []).slice().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (+b.ord || 0) - (+a.ord || 0); }); }
// The same statement imported twice in different formats (UBS PDF on 4.12., CSV on 15.12.2026) gave 411 copies the
// row key missed: the two formats write the payee differently and carry different balances. A bank line counts once
// when a line from ANOTHER import has the same amount and a date at most a day away (one-to-one, so two real payments
// of the same amount on a day, which both files carry, stay two). The newer import's line is kept; the Sheet is untouched.
var DEDUPE = { k:'', out:null };
function dayNum(r) { return Math.round(pd(String(r.booking_date || r.date).slice(0, 10)) / 864e5); }
// …and the same payee: both UBS card bills, or a distinctive word in common across payee and details (12.50 at
// Coop Pronto and 12.50 at Zio Ludi two days apart are two purchases, not one)
var STOPW = { payment:1, order:1, transfer:1, ebanking:1, banking:1, debit:1, direct:1, credit:1, standing:1, various:1, account:1, zuerich:1, zurich:1, switzerland:1, gmbh:1, objection:1, within:1, days:1, multi:1, salary:1, card:1, twint:1, sent:1 };
function words(r) { var o = {}; String((r.description || '') + ' ' + (r.detail || '')).toLowerCase().replace(/[^a-zäöü0-9]+/g, ' ').split(' ').forEach(function (w) { if (w.length >= 4 && !STOPW[w] && !/^\d+$/.test(w)) o[w] = 1; }); return o; }
function samePayee(a, b) {
  if (isCardBill(a) && isCardBill(b)) return true;
  var A = words(a), B = words(b); return Object.keys(A).some(function (w) { return B[w]; });
}
function sameLine(a, b) { return (+a.amount).toFixed(2) === (+b.amount).toFixed(2) && Math.abs(dayNum(a) - dayNum(b)) <= 1 && samePayee(a, b); }
function dedupeBank(list) {
  var k = list.length + '|' + (list.length ? list[0].id + list[list.length - 1].id : '');
  if (DEDUPE.k === k && DEDUPE.list === list) return DEDUPE.out;
  var batch = function (r) { return String(r.created_date || '').slice(0, 10); };
  var byAmt = {}, drop = {};
  list.forEach(function (r) { if (r.kind === 'ccard') return; var a = (+r.amount).toFixed(2); (byAmt[a] = byAmt[a] || []).push(r); });
  Object.keys(byAmt).forEach(function (a) {
    var L = byAmt[a]; if (L.length < 2) return;
    var newer = L.slice().sort(function (x, y) { return batch(x) < batch(y) ? 1 : batch(x) > batch(y) ? -1 : 0; });
    newer.forEach(function (r) {
      if (drop[r.id]) return;
      var m = L.filter(function (o) { return o !== r && !drop[o.id] && !o._kept && batch(o) < batch(r) && sameLine(o, r); })
        .sort(function (x, y) { return Math.abs(dayNum(x) - dayNum(r)) - Math.abs(dayNum(y) - dayNum(r)); })[0];
      if (m) drop[m.id] = 1;
    });
  });
  var out = list.filter(function (r) { return !drop[r.id]; });
  DEDUPE = { k:k, list:list, out:out, dropped:list.length - out.length };
  return out;
}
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
  var isCard = r.kind === 'ccard', cardText = isCard ? r.description || '' : text;   // a card line's rules look at the merchant, not the statement note
  for (var i = 0; i < R.length; i++) {
    if (isCard && i === R.lastFrom) { var cc = cardCat(r); if (cc) return cc; }
    if (R[i][0] && R[i][0].test(cardText)) return { g:R[i][1], s:R[i][2], t:R[i][1] === 'Moves' ? 'move' : 'spend' };
  }
  return (isCard && cardCat(r)) || { g:'To check', s:'Unmatched', t:'spend' };
}
function ruleList(C) {
  var mk = function (L) { return (L || []).map(function (x) { return [rx(x[0]), x[1], x[2]]; }).filter(function (x) { return x[0]; }); };
  var R = mk(C.rules).concat(GENERIC); R.lastFrom = R.length;
  return R.concat(mk(C.rulesLast));   // rulesLast: catch-alls that only apply when nothing else matched (e.g. foreign currency = a trip)
}
// credit card purchases (kind 'ccard', from UBS card statements): the card's own merchant category, when no rule knew the merchant
var CARDCAT = [
  [/grocery|supermarket|food stores|bakeries/i, 'Food', 'Groceries'], [/restaurant|bars|fast food|caterer/i, 'Food', 'Eating out'],
  [/parking/i, 'Car', 'Parking'], [/service station|fuel|petroleum/i, 'Car', 'Fuel'], [/transportation|railways|bus lines|taxi/i, 'Getting around', 'Public transport'],
  [/software|data processing|digital goods|digital media|streaming|cable/i, 'Shopping', 'Subscriptions & apps'], [/hobby|games|toy/i, 'Shopping', 'Hobbies & collectibles'],
  [/florist|gift|novelty|souvenir|book|periodical|newspaper|stationery/i, 'Shopping', 'Stationery & gifts'], [/clothing|apparel|shoe/i, 'Shopping', 'Clothes & shoes'],
  [/electronic|computer/i, 'Shopping', 'Electronics'], [/lawn|garden|hardware|home supply|furniture/i, 'Home', 'Furniture & DIY'],
  [/hotel|lodging|airline|travel agenc/i, 'Travel', 'Holidays'], [/drug|pharmac/i, 'Health', 'Pharmacy'], [/doctor|medical|dental|hospital/i, 'Health', 'Doctors & hospital'],
  [/veterinar|pet/i, 'Pets', 'Vet'], [/theatr|amusement|recreation|museum|entertainment/i, 'Shopping', 'Culture & events'],
  [/banks - merchandise/i, 'To check', 'Sent by TWINT'], [/./, 'Shopping', 'Shopping other']
];
function cardCat(r) { var c = String(r.detail || '').split(';')[1] || ''; for (var i = 0; i < CARDCAT.length; i++) if (CARDCAT[i][0].test(c)) return { g:CARDCAT[i][1], s:CARDCAT[i][2], t:'spend' }; return null; }
function cardStmt(r) { var m = String(r.detail || '').match(/^Visa statement (\d{4}-\d\d-\d\d)/); return m ? m[1] : ''; }
// the PDF says "C/O UBS CARD CENTER"; the CSV says "UBS Switzerland AG" with "VIS1W …" in the detail (22.12.2026)
function isCardBill(r) { return +r.amount < 0 && /ubs card cent|card center|\bVIS1W\b/i.test((r.description || '') + ' ' + (r.detail || '')); }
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
  var all = rows(), CS = cardStmts(all);
  var L = all.map(function (r) {
    var c = CS.bill[r.id] ? { g:'Moves', s:'Card bill (itemised)', t:'move' } : classify(r, C, O, R), meta = SUBS[c.s] || [c.g, 0];
    return { r:r, d:pd(r.date), a:+r.amount || 0, g:c.g, s:c.s, t:c.t, fixed:c.t === 'spend' && !!meta[1], every:meta[2] || 0, cc:r.kind === 'ccard' };
  });
  L.forEach(function (x) { x.cy = cycleOf(x.d, start); });
  var bank = L.filter(function (x) { return !x.cc; }), first = bank.length ? bank[bank.length - 1].d : null, nowKey = cycleOf(today(), start);
  var keys = []; L.forEach(function (x) { if (keys.indexOf(x.cy) < 0) keys.push(x.cy); }); keys.sort();
  // a month counts for averages only when the data covers all of it and it's over
  var full = keys.filter(function (k) { var rg = cycleRange(k, start); return k !== nowKey && first && rg.from >= first; }).slice(-4);
  return { C:C, L:L, start:start, keys:keys, full:full, nowKey:nowKey, first:first, last:bank.length ? bank[0] : null, CS:CS };
}
// card statements in the data, and which card bill on the account each one explains (same amount within 5 rappen, paid within 40 days)
function cardStmts(all) {
  var by = {}, bill = {}, paid = {};
  all.forEach(function (r) { if (r.kind !== 'ccard') return; var k = cardStmt(r); if (!k) return; var S = by[k] || (by[k] = { k:k, tot:0, n:0, bill:null }); S.tot -= +r.amount || 0; S.n++; });
  var bills = all.filter(isCardBill);
  Object.keys(by).sort().forEach(function (k) {
    var S = by[k], d0 = pd(k);
    var b = bills.filter(function (r) { var d = pd(r.date); return !paid[r.id] && Math.abs(-r.amount - S.tot) <= 0.05 && d >= d0 && d - d0 <= 40 * 864e5; })[0];
    if (b) { S.bill = b; bill[b.id] = k; paid[b.id] = 1; }
  });
  return { by:by, bill:bill, bills:bills };
}
function sum(L, f) { return L.reduce(function (s, x) { return f(x) ? s + x.a : s; }, 0); }
function spendOf(L) { return -sum(L, function (x) { return x.t === 'spend'; }); }
function inCycle(M, k) { return M.L.filter(function (x) { return x.cy === k; }); }
function avg(M, f) { if (!M.full.length) return 0; return M.full.reduce(function (s, k) { return s + f(inCycle(M, k)); }, 0) / M.full.length; }

// ─── fixed costs: one line per payee, with how often, the next date and the cost per month ───
// ─── coming up: bills in the next 60 days and where the balance goes (mockup "FlowFin Year Ahead" #2, 12.12.2026) ───
// The regular bills FlowFin has learned (the fixed list, stopped ones left out) on their next dates, and the usual money
// in (anyone who paid in at least 3 of the last 6 months, at their usual amount and day). Nothing else is assumed.
function comingModel(M, days) {
  days = days || 60;
  var t0 = today(), end = new Date(t0.getTime() + days * 864e5), ev = [];
  // a bill is late only once the statement runs a week past its date without it; due after the last statement it is
  // simply not imported yet (both still come off the balance, at today) (22.12.2026: Schwimmschule marked LATE on day 7)
  var stmtTo = M.last ? M.last.d : t0;
  fixedList(M).forEach(function (F) {
    if (F.stopped || !F.next || !F.every) return;
    var d = new Date(F.next), due = d < t0, late = due && d.getTime() + 7 * 864e5 <= stmtTo.getTime();
    if (due) ev.push({ d:t0, due:d, n:F.name, a:-F.last, late:late, pending:!late, how:F.how });
    else for (var k = 0; d <= end && k < 24; k++) {
      ev.push({ d:new Date(d), n:F.name, a:-F.last, how:F.how });
      // next one: same day, or the month's last day for bills paid from the 28th on (a 31.12. bill is followed by 31.1., 28.2. …).
      // It used to land on the same date again for bills on the 31st (Swisscom 24× on 31.12., fixed 18.12.2026).
      var day = F.next.getDate(), mm = d.getMonth() + F.every, lastOf = new Date(d.getFullYear(), mm + 1, 0).getDate();
      d = new Date(d.getFullYear(), mm, day >= 28 ? lastOf : Math.min(day, lastOf));
    }
  });
  // usual money in: per payer, months seen in the last six, typical amount and day
  var since = new Date(t0.getFullYear(), t0.getMonth() - 6, t0.getDate()), by = {};
  M.L.forEach(function (x) { if (x.t !== 'in' || x.d < since) return; var k = norm(x.r.description); var P = by[k] || (by[k] = { n:shortName(alias(x.r.description, M.C)), m:{}, days:[] }); var mk = monthKey(x.d); P.m[mk] = (P.m[mk] || 0) + x.a; P.days.push(x.d.getDate()); });
  Object.keys(by).forEach(function (k) {
    var P = by[k], ms = Object.keys(P.m); if (ms.length < 3) return;
    var amts = ms.map(function (m) { return P.m[m]; }).sort(function (a, b) { return a - b; }), amt = amts[Math.floor(amts.length / 2)];
    var dd = P.days.slice().sort(function (a, b) { return a - b; })[Math.floor(P.days.length / 2)];
    for (var i = 0; i <= Math.ceil(days / 30) + 1; i++) {
      var d = new Date(t0.getFullYear(), t0.getMonth() + i, Math.min(dd, 28));
      // already paid in this month, early or on time (your 15.12. transfer made 24.12. count twice, fixed 22.12.2026)
      if ((P.m[monthKey(d)] || 0) >= amt * 0.5) continue;
      if (d < t0) d = new Date(t0.getTime() + 864e5);
      if (d <= end) ev.push({ d:d, n:P.n, a:amt, inn:true });
    }
  });
  ev.sort(function (a, b) { return a.d - b.d; });
  var bal0 = M.last && M.last.r.balance !== '' ? +M.last.r.balance : 0, line = [], b = bal0, low = { v:bal0, d:t0 }, j = 0;
  for (var i = 0; i <= days; i++) {
    var d = new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() + i);
    while (j < ev.length && ev[j].d <= new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59)) { b += ev[j].a; j++; }
    line.push({ d:d, v:b }); if (b < low.v) low = { v:b, d:d };
  }
  return { ev:ev, line:line, bal0:bal0, low:low, out:ev.filter(function (e) { return !e.inn; }), end:end };
}
function comingHTML(M) {
  var C = comingModel(M), out = C.out; if (!out.length) return '';
  var tot = -out.reduce(function (s, e) { return s + e.a; }, 0), W = 440, H = 150, T = 14, B = 118, L = C.line;
  var vs = L.map(function (p) { return p.v; }), mx = Math.max.apply(null, vs), mn = Math.min.apply(null, vs), span = Math.max(1, mx - mn);
  var x = function (i) { return 34 + i / (L.length - 1) * (W - 40); }, y = function (v) { return T + (mx - v) / span * (B - T); };
  var pts = L.map(function (p, i) { return x(i).toFixed(1) + ',' + y(p.v).toFixed(1); }).join(' '), li = L.findIndex(function (p) { return p.v === C.low.v; });
  var g = '<line x1="34" x2="' + W + '" y1="' + y(C.bal0).toFixed(1) + '" y2="' + y(C.bal0).toFixed(1) + '" stroke="var(--rule)" stroke-dasharray="3 3"/><text x="0" y="' + (y(C.bal0) + 3).toFixed(1) + '" class="t">today</text>';
  L.forEach(function (p, i) { if (p.d.getDate() === 1) g += '<line x1="' + x(i).toFixed(1) + '" x2="' + x(i).toFixed(1) + '" y1="' + T + '" y2="' + (B + 4) + '" stroke="var(--rule)"/><text x="' + (x(i) + 3).toFixed(1) + '" y="' + (B + 16) + '" class="t">' + p.d.toLocaleDateString('en-GB', { month:'short' }) + '</text>'; });
  g += '<polyline points="' + pts + '" fill="none" stroke="var(--ink)" stroke-width="1.6" stroke-linejoin="round"/>';
  if (li > 0) g += '<circle cx="' + x(li).toFixed(1) + '" cy="' + y(C.low.v).toFixed(1) + '" r="3.2" fill="var(--signal)"/><text x="' + Math.min(W - 120, x(li) + 6).toFixed(1) + '" y="' + (y(C.low.v) > B - 20 ? y(C.low.v) - 8 : y(C.low.v) + 16).toFixed(1) + '" class="t neg">' + esc(dm(C.low.d)) + ' · lowest ' + chf0(C.low.v) + '</text>';
  var rows = C.ev.map(function (e) {
    return '<tr' + (e.inn ? ' class="mu"' : '') + '><td class="num">' + esc(dm(e.d)) + '</td><td>' + esc(e.n) + (e.late ? ' <span class="jt-new neg">LATE</span>' : e.pending ? ' <span class="soon">due ' + esc(dm(e.due || e.d)) + ', not on a statement yet</span>' : '') + (e.inn ? ' <span class="soon">usual money in</span>' : e.how && !/monthly/.test(e.how) ? ' <span class="soon">' + esc(e.how) + '</span>' : '') + '</td><td class="num r' + (e.inn ? ' pos' : '') + '">' + (e.inn ? '+' : '') + chf0(Math.abs(e.a)) + '</td></tr>';
  }).join('');
  var ins = C.ev.filter(function (e) { return e.inn; });
  return '<section class="card jt-card" id="jtcoming"><h3>Coming up · ' + esc(dm(today())) + ' – ' + esc(dm(C.end)) + '<span class="r">' + out.length + ' payments · ' + chf0(tot) + '</span></h3>' +
    '<div class="jt-cc"><div><svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Joint balance over the next 60 days">' + g + '</svg>' +
    '<p class="soon">Starts from the last statement balance (' + chf0(C.bal0) + ') and assumes only the bills listed' + (ins.length ? ' and the usual money in' : '') + '. The lowest point is <b class="num">' + chf0(C.low.v) + '</b> on ' + esc(dm(C.low.d)) + (C.low.v < 0 ? ' <span class="neg">: the account would go below zero</span>' : '') + '</p></div>' +
    '<div><div class="tablewrap"><table class="jt-ct">' + rows + '</table></div><p class="soon">Dates and amounts come from each bill’s last payments; a bill due after the last statement is marked “not on a statement yet”, one the statement runs a week past without it is LATE, and one that stopped drops off by itself.</p></div></div></section>';
}
// ─── budget for next year from this year's real spending (mockup "FlowFin Year Ahead" #3, 12.12.2026) ───
// Both accounts' groups (the bank lines, not the app's own budgets), this year's monthly average to the last full month,
// a suggestion per group, and a saved plan the month view then compares against. Kept in Settings (hh_budget_<year>).
var BUD_FIXED = ['Kids', 'Home', 'Car', 'Insurance', 'Taxes', 'Pets', 'Getting around', 'Bank'];
function budYear() { return today().getFullYear() + (today().getMonth() >= 9 ? 1 : 0); }
function budGet(y) { try { return JSON.parse(setting('hh_budget_' + y, '') || 'null'); } catch (e) { return null; } }
function budModel() {
  var t = today(), y = budYear() - 1, lastFull = t.getFullYear() === y ? t.getMonth() : 12;   // months 0..lastFull-1 of year y are complete
  var by = {}, prev = {}, fix = {};
  ['joint', 'personal'].forEach(function (a) {
    var M = withAcct(a, function () { return model(); });
    M.L.forEach(function (x) {
      if (x.t !== 'spend' || x.s === 'Card fraud' || x.s === 'Card bill (itemised)') return;
      var yy = x.d.getFullYear(), mm = x.d.getMonth(); if (mm >= lastFull) return;
      if (yy === y) { by[x.g] = (by[x.g] || 0) - x.a; if (x.fixed) fix[x.g] = (fix[x.g] || 0) - x.a; } else if (yy === y - 1) prev[x.g] = (prev[x.g] || 0) - x.a;
    });
  });
  var C = (function () { try { return JSON.parse(setting('subs_choice', '') || '{}'); } catch (e) { return {}; } })(), cut = 0;
  try { var PM = withAcct('personal', function () { return model(); }); cut = subsModel(PM).L.filter(function (x) { return C[x.k] === 'cancel' && !x.ended; }).reduce(function (a, x) { return a + x.month; }, 0); } catch (e) {}
  var rows = Object.keys(by).map(function (g) {
    var a = by[g] / Math.max(1, lastFull), b = (prev[g] || 0) / Math.max(1, lastFull), f = (fix[g] || 0) / Math.max(1, lastFull), r10 = function (v) { return Math.round(v / 10) * 10; }, sug, why;
    if (BUD_FIXED.indexOf(g) > -1 || f >= a * 0.9) { sug = r10(a); why = 'mostly fixed: kept'; }
    else if (f > 0 && g !== 'Credit card') { var fl = a - f, flS = Math.min(fl, Math.max(b - f, fl * 0.92)); sug = r10(f + flS); why = 'bills (' + chf0(f) + ') kept' + (sug < r10(a) ? ', the rest −' + Math.round((1 - flS / Math.max(1, fl)) * 100) + '%' : ''); }
    else if (g === 'Credit card' && cut > 0) { sug = r10(a - cut); why = 'less the subscriptions you marked Cancel'; }
    else if (g === 'To check') { sug = r10(a); why = 'kept until the lines are sorted'; }
    else { sug = r10(Math.min(a, Math.max(b, a * 0.92))); why = sug < r10(a) ? (b && b >= a * 0.92 ? 'back to the ' + (y - 1) + ' level' : '−8%') : 'same as ' + y; }
    return { g:g, avg:a, prev:b, sug:sug, why:why };
  }).filter(function (r) { return r.avg >= 5; }).sort(function (a, b) { return b.avg - a.avg; });
  return { y:y, ny:y + 1, months:lastFull, rows:rows };
}
function budgetHTML() {
  if (acct() !== ACCTS.joint) return '';
  var B = budModel(); if (!B.rows.length || B.months < 3) return '';
  var saved = budGet(B.ny), edit = !saved || UI.budEdit, totA = 0, totS = 0, totV = 0;
  var rows = B.rows.map(function (r) {
    var v = saved && saved[r.g] !== undefined ? saved[r.g] : r.sug; totA += r.avg; totS += r.sug; totV += +v || 0;
    return '<tr><td>' + esc(r.g) + '</td><td class="num r">' + chf0(r.avg) + '</td><td class="num r">' + chf0(r.sug) + '</td><td class="soon">' + esc(r.why) + '</td><td class="r">' +
      (edit ? '<input class="jt-bud" type="number" min="0" step="10" data-bg="' + esc(r.g) + '" value="' + Math.round(v) + '" aria-label="' + esc(r.g) + ' ' + B.ny + '">' : '<span class="num">' + chf0(v) + '</span>') + '</td></tr>';
  }).join('');
  var P = planCfg();
  return '<section class="card jt-card" id="jtbud"><h3>Budget ' + B.ny + ' · both accounts<span class="r">from ' + B.y + '’s first ' + B.months + ' months' + (P && P.target ? ' · plan: save ' + chf0(P.target) + ' a month' : '') + '</span></h3>' +
    '<div class="tablewrap"><table class="jt-ct jt-budt"><tr><th>Group</th><th class="r">' + B.y + ' a month</th><th class="r">Suggested</th><th>Why</th><th class="r">' + B.ny + '</th></tr>' + rows +
    '<tr class="tot"><th>Total</th><th class="num r">' + chf0(totA) + '</th><th class="num r">' + chf0(totS) + '</th><th class="soon" style="font-weight:400">' + (totV < totA ? '−' + chf0(totA - totV) + ' a month, −' + chf0((totA - totV) * 12) + ' a year' : '') + '</th><th class="num r" id="budtot">' + chf0(totV) + '</th></tr></table></div>' +
    (edit ? '<div class="bh-btns"><button class="btn primary" data-act="budsave">' + (saved ? 'Save changes' : 'Save the ' + B.ny + ' budget') + '</button>' + (saved ? '<button class="btn" data-act="budedit" data-v="0">Cancel</button>' : '') + '</div>'
      : '<div class="bh-btns"><span class="soon">Saved. From January each month compares with it.</span><button class="btn" data-act="budedit" data-v="1">Edit</button></div>') +
    '<p class="soon">These are the groups from your bank lines (joint and your own account), not the app’s own budgets, so they cover the whole household. Fixed costs are kept; the rest is trimmed toward the lower of ' + (B.y - 1) + ' and ' + B.y + '.</p></section>';
}
function budSave() {
  var B = budModel(), o = {}; [].forEach.call(document.querySelectorAll('#jtbud input[data-bg]'), function (i) { o[i.getAttribute('data-bg')] = Math.max(0, Math.round(+i.value || 0)); });
  UI.budEdit = false; return saveSetting('hh_budget_' + B.ny, JSON.stringify(o));
}
// ─── the year in review (mockup "FlowFin Year Ahead" #1, 12.12.2026) ───
// Both accounts' spending this year against the same months last year, the joint account month by month, and what
// stood out. December and January it opens from Home; any time at #review.
function reviewModel() {
  if (!(DATA.JointTx || []).length) return null;
  var t = today(), y = t.getMonth() === 0 ? t.getFullYear() - 1 : t.getFullYear(), upto = y < t.getFullYear() ? 12 : t.getMonth();   // complete months only
  if (upto < 2) return null;
  var cur = {}, prev = {}, months = {}, sums = { cur:0, prev:0, cmpCur:0 }, big = {}, lines = [], had = { cur:{}, prev:{} };
  ['joint', 'personal'].forEach(function (a) {
    if (a === 'personal' && !(DATA.PersonalTx || []).length) return;
    var M = withAcct(a, function () { return model(); });
    M.L.forEach(function (x) {
      var yy = x.d.getFullYear(), mm = x.d.getMonth(); if (mm >= upto || (yy !== y && yy !== y - 1)) return;
      had[yy === y ? 'cur' : 'prev'][a + mm] = 1;   // months each account has statements for, any line
      if (x.t !== 'spend' || x.s === 'Card fraud' || x.s === 'Card bill (itemised)') return;
      lines.push({ x:x, a:a, cur:yy === y, mm:mm });
    });
  });
  // against last year only where both years have that account's statements for the month, so a short history can't inflate it
  lines.forEach(function (o) {
    var x = o.x, both = had.cur[o.a + o.mm] && had.prev[o.a + o.mm];
    if (o.cur) { sums.cur -= x.a; if (both) { cur[x.g] = (cur[x.g] || 0) - x.a; sums.cmpCur -= x.a; } if (o.a === 'joint') { var k = monthKey(x.d); months[k] = (months[k] || 0) - x.a; (big[k] = big[k] || []).push(x); } }
    else if (both) { prev[x.g] = (prev[x.g] || 0) - x.a; sums.prev -= x.a; }
  });
  var cmpN = Object.keys(had.cur).filter(function (k) { return had.prev[k] && k.indexOf('joint') === 0; }).length;
  var ch = Object.keys(cur).concat(Object.keys(prev)).filter(function (g, i, A) { return A.indexOf(g) === i; }).map(function (g) { return { g:g, d:(cur[g] || 0) - (prev[g] || 0), c:cur[g] || 0 }; })
    .filter(function (r) { return Math.abs(r.d) >= 100; }).sort(function (a, b) { return b.d - a.d; });
  var ks = Object.keys(months).sort(), H = householdModel(), hy = H ? H.M.filter(function (m) { return m.k.slice(0, 4) === String(y); }) : [];
  return { y:y, upto:upto, cur:sums.cur, prev:sums.prev, cmpCur:sums.cmpCur, cmpN:cmpN, ch:ch, months:ks.map(function (k) { return { k:k, v:months[k] }; }), big:big, hh:hy, hhTot:hy.reduce(function (a, m) { return a + m.v; }, 0) };
}
function reviewHTML() {
  var R = reviewModel(), mon = function (k) { return new Date(+k.slice(0, 4), +k.slice(5) - 1, 1).toLocaleDateString('en-GB', { month:'long' }); };
  if (!R) return '<div class="pagehead"><h2>Year in review</h2></div><section class="card"><p class="soon">Import the joint account’s statements first (Joint account page); the review needs at least two full months of this year.</p></section>';
  var pct = R.prev && R.cmpN >= 2 ? (R.cmpCur / R.prev - 1) * 100 : null, mx = Math.max.apply(null, R.months.map(function (m) { return m.v; }).concat([1])), srt = R.months.slice().sort(function (a, b) { return b.v - a.v; });
  var hi = srt.slice(0, 2).map(function (m) { return m.k; }), lo = srt.length > 3 ? [srt[srt.length - 1].k] : [], sel = UI.rvMonth || '';
  var up = R.ch.filter(function (r) { return r.d > 0; }).slice(0, 6), dn = R.ch.filter(function (r) { return r.d < 0; }).slice(-3).reverse(), cm = Math.max.apply(null, R.ch.map(function (r) { return Math.abs(r.d); }).concat([1]));
  var bar = function (r) { var w = Math.abs(r.d) / cm * 48; return '<div class="rv-ch"><span>' + esc(r.g) + '</span><span class="rv-dv" aria-hidden="true"><i style="' + (r.d > 0 ? 'left:50%' : 'right:50%') + ';width:' + w.toFixed(1) + '%;background:var(--' + (r.d > 0 ? 'signal' : 'good') + ')"></i></span><span class="num ' + (r.d > 0 ? 'neg' : 'pos') + '">' + (r.d > 0 ? '+' : '−') + chf0(Math.abs(r.d)) + '</span></div>'; };
  var bars = R.months.map(function (m) { return '<button class="rv-m' + (hi.indexOf(m.k) > -1 ? ' hi' : lo.indexOf(m.k) > -1 ? ' lo' : '') + (sel === m.k ? ' on' : '') + '" data-act="rvmonth" data-v="' + m.k + '" style="height:' + Math.max(4, m.v / mx * 100).toFixed(0) + '%" aria-label="' + esc(mon(m.k)) + ' ' + chf0(m.v) + '"></button>'; }).join('');
  var labs = R.months.map(function (m) { return '<span>' + mon(m.k).slice(0, 1) + '</span>'; }).join('');
  var detail = sel && R.big[sel] ? '<div class="rv-big"><b>' + esc(mon(sel)) + ' · biggest payments</b>' + R.big[sel].slice().sort(function (a, b) { return a.a - b.a; }).slice(0, 5).map(function (x) { return '<div><span>' + esc(shortName(x.r.description || '')) + ' <span class="soon">' + esc(x.g) + '</span></span><span class="num">' + chf0(-x.a) + '</span></div>'; }).join('') + '</div>' : '';
  var notes = [];
  if (R.cmpN < 2) up = dn = [];
  if (up[0]) notes.push(up[0].g + ' rose the most: +' + chf0(up[0].d) + ' against ' + (R.y - 1) + '.');
  if (dn[0]) notes.push(dn[0].g + ' fell the most: −' + chf0(-dn[0].d) + '.');
  if (R.hh.length) { var neg = R.hh.filter(function (m) { return m.v < 0; }).length; notes.push('The household lost money in ' + neg + ' of the ' + R.hh.length + ' months with statements (' + (R.hhTot >= 0 ? '+' : '−') + chf0(Math.abs(R.hhTot)) + ' in all).'); }
  return '<div class="pagehead"><h2>' + R.y + ' in review</h2><span class="r">joint' + ((DATA.PersonalTx || []).length ? ' + your account' : '') + ' · January–' + esc(mon(R.y + '-' + String(R.upto).padStart(2, '0'))) + '</span></div>' +
    '<section class="card rv"><div class="jt-ktiles"><div><b class="num">' + chf0(R.cur) + '</b><span>spent from ' + ((DATA.PersonalTx || []).length ? 'both accounts' : 'the joint account') + '</span></div>' +
    (pct !== null ? '<div><b class="num ' + (pct > 0 ? 'neg' : 'pos') + '">' + (pct > 0 ? '+' : '−') + Math.abs(pct).toFixed(1) + '%</b><span>against ' + (R.y - 1) + ', the ' + R.cmpN + ' months both years have</span></div>' : '') +
    '<div><b class="num">' + chf0(R.cur / R.upto) + '</b><span>a month on average</span></div>' +
    (R.hh.length ? '<div><b class="num ' + (R.hhTot < 0 ? 'neg' : 'pos') + '">' + (R.hhTot >= 0 ? '+' : '−') + chf0(Math.abs(R.hhTot)) + '</b><span>household saved, ' + R.hh.length + ' months</span></div>' : '') + '</div>' +
    '<div class="jt-cc"><div><h4>What changed against ' + (R.y - 1) + '</h4>' + (R.cmpN >= 2 ? up.map(bar).join('') + dn.map(bar).join('') : '<p class="soon">Not enough of ' + (R.y - 1) + ' in the statements to compare.</p>') + '</div>' +
    '<div><h4>Joint account, month by month</h4><div class="rv-ms">' + bars + '</div><div class="rv-ml">' + labs + '</div>' +
    '<p class="soon">Highest: ' + hi.map(function (k) { return '<b>' + esc(mon(k)) + ' ' + chf0(R.months.filter(function (m) { return m.k === k; })[0].v) + '</b>'; }).join(' and ') + (lo.length ? '. Quietest: <b>' + esc(mon(lo[0])) + ' ' + chf0(R.months.filter(function (m) { return m.k === lo[0]; })[0].v) + '</b>' : '') + '. Tap a month for its biggest payments.</p>' + detail +
    '<h4>Worth knowing</h4><ol class="rv-notes">' + notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ol></div></div>' +
    '<p class="soon">Built from the categories on the Joint account page, so moving a line there changes it here. The current month joins once it’s over.</p></section>';
}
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
  h += stmtHTML();   // how far the statements reach and the next upload (22.12.2026)
  if (!M.last) return h + importHTML(M) + defsHTML(M) + '<section class="card"><p class="soon">Import a UBS export of the ' + (isJ ? 'joint' : 'personal') + ' account to start: in UBS Digital Banking, open the account, Download, then PDF or Excel (CSV). Up to 500 transactions per file; import again any time, rows already in are skipped.</p></section>';
  BALVIEW = null;
  if (isJ) h += householdHTML();   // the whole household's month, at the top of the joint account (moved from Home 4.12.2026)
  if (UI.jtMonth === 'years') {   // all years at once (4.12.2026)
    return h + '<section class="card jt-card"><h3>All years<span class="r">' + dm(M.first) + String(M.first.getFullYear()).slice(2) + ' – ' + dm(M.last.d) + String(M.last.d.getFullYear()).slice(2) + ' · ' + M.L.length + ' lines</span></h3>' + monthTabs(M, 'years') + '</section>' +
      yearsHTML(M) + overTimeHTML(M) + (isJ ? '' : cardHTML(M)) + elseHTML(M) + habitsHTML(M) + balanceHTML(M) + planHTML(M) + fixedHTML(M) + (UI.jtImport ? importHTML(M) : '') + defsHTML(M);
  }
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
    monthTabs(M, key) +
    '<div class="jt-hero">' +
      '<div' + (bal < 1000 ? ' class="warn"' : '') + '><b class="num">' + fmtCHF.format(bal) + '</b><span>balance on ' + dm(M.last.d) + (payDay ? ' · ' + (isJ ? 'your transfers usually arrive' : (C.paySub || 'money').toLowerCase() + ' usually arrives') + ' around the ' + payDay + '.' : '') + '</span></div>' +
      '<div><b class="num">' + chf0(inAll) + '</b><span>' + (isJ ? 'paid in' : 'money in') + (inList ? ' · ' + esc(inList) : '') + '</span></div>' +
      '<div><b class="num">' + chf0(all) + '</b><span>spent' + (isNow ? ' so far' : '') + ' · fixed ' + chf0(fix) + ', day to day ' + chf0(all - fix) + '</span></div>' +
      '<div><b class="num">' + chf0(moved) + '</b><span>moved, not spent' + (isJ ? ' · ' + chf0(toSav) + ' to joint savings, ' + chf0(back) + ' paid back to you two' : Object.keys(mvBy).length ? ' · ' + esc(Object.keys(mvBy).sort(function (a, b) { return mvBy[b] - mvBy[a]; }).slice(0, 3).map(function (k) { return k.toLowerCase() + ' ' + chf0(mvBy[k]); }).join(', ')) : '') + '</span></div></div>' +
    (M.full.length ? '<p class="soon">Average month (' + M.full.map(cycleName).join(', ') + '): <b>' + chf0(avgAll) + '</b> spent, or <b>' + chf0(avgEx) + '</b> without one-offs.</p>' : '<p class="soon">Averages start once a full joint month is imported.</p>') + '</section>';
  h += (isJ ? comingHTML(M) : '') + groupsHTML(M, cur, key) + overTimeHTML(M) + (isJ ? '' : cardHTML(M)) + elseHTML(M) + habitsHTML(M) + balanceHTML(M) + planHTML(M) + budgetHTML() + fixedHTML(M) + (isJ ? peopleHTML(M) : '') + txListHTML(M, cur, key) + (UI.jtImport ? importHTML(M) : '') + defsHTML(M);
  return h;
}

function monthTabs(M, key) {
  return '<div class="jt-months" role="radiogroup" aria-label="' + esc(acct().month) + '">' + M.keys.slice(-14).reverse().map(function (k) { var part = cycleRange(k, M.start).from < M.first; return '<button role="radio" aria-checked="' + (k === key) + '" class="' + (k === key ? 'on' : '') + '" data-act="jtmonth" data-v="' + k + '"' + (part ? ' title="Only partly imported"' : '') + '>' + cycleName(k) + (part ? ' (part)' : '') + '</button>'; }).join('') +
    '<button role="radio" aria-checked="' + (key === 'years') + '" class="jt-ytab' + (key === 'years' ? ' on' : '') + '" data-act="jtmonth" data-v="years">Years</button></div>';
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
    F.map(function (x, n) {
      if (n >= 8 && !UI.jtFixAll) return '';
      return '<tr><td>' + esc(x.name) + '<small>' + esc(x.g + ' › ' + x.s + ' · ' + x.how) + '</small></td><td class="num">' + (x.next ? (x.next < today() ? 'due' : dm(x.next) + (x.next.getFullYear() !== today().getFullYear() ? String(x.next.getFullYear()).slice(2) : '')) : '–') + '</td>' +
        '<td class="r num jt-last">' + fmtCHF.format(x.last) + '</td><td class="r num">' + chf0(x.perMonth) + '</td></tr>';
    }).join('') + '<tr class="sub"><td>Total' + (F.length > 8 && !UI.jtFixAll ? ' · <button class="linkbtn" data-act="jtfixall">show all ' + F.length + '</button>' : '') + '</td><td></td><td class="jt-last"></td><td class="r num">' + chf0(tot) + '</td></tr></tbody></table></div>' +
    (gone.length ? '<p class="soon">Stopped, not counted: ' + gone.map(function (x) { return esc(x.name) + ' (last ' + dm(x.lastDate) + String(x.lastDate.getFullYear()).slice(2) + ')'; }).join(' · ') + '</p>' : '') +
    (regular ? '<p class="soon">You both pay in about ' + chf0(regular) + ' a month; after fixed costs that leaves about <b>' + chf0(regular - tot) + '</b> for day-to-day spending and savings. Quarterly bills count ÷ 3, yearly ÷ 12; a yearly bill seen once is marked “yearly?”.</p>' : '') + '</section>';
}


// ─── money over time: month-end balances with a projection, like Wealth over time (approved 4.12.2026, mockup "FlowFin Account Projections") ───
// Joint: the joint account plus the joint savings account (its month-end values on Wealth). Personal: the account alone.
function savingsEntry(C) {
  var acc = activeAccounts();
  if (C.savingsEntry === 'none') return null;
  if (C.savingsEntry) return acc.filter(function (e) { return e.id === C.savingsEntry; })[0] || null;
  var re = /joint|gemeinsam|savings|spar|varonier/i;
  var hits = acc.filter(function (e) { return e.account_type === 'savings_account' && ownShare(e) < 1; });
  if (hits.length !== 1) hits = acc.filter(function (e) { return re.test([e.name, e.institution, e.notes].join(' ')) && ownShare(e) < 1; });
  return hits.length === 1 ? hits[0] : null;
}
function monthKey(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
function addMon(k, n) { var d = new Date(+k.slice(0, 4), +k.slice(5) - 1 + n, 1); return monthKey(d); }
function mLab(k, long) { return new Date(+k.slice(0, 4), +k.slice(5) - 1, 1).toLocaleDateString('en-GB', long ? { month:'long', year:'numeric' } : { month:'short', year:'2-digit' }); }
function fkk(v) { return (v < 0 ? '−' : '') + Math.round(Math.abs(v) / 1000) + 'k'; }
function sgn(v) { return (v >= 0 ? '+' : '−') + chf0(Math.abs(v)); }
function balModel(M) {
  var isJ = acct() === ACCTS.joint, cur = monthKey(today()), end = {}, oneoff = {};
  // the account's balance at each month end (rows are newest first, so the first row seen in a month is its last)
  // on the last day with lines, the closing balance is the one no other line of that day started from (file order can't be trusted)
  var lastDay = {};
  M.L.forEach(function (x) { if (x.r.balance === '' || x.r.balance === null || x.r.balance === undefined) return; var k = monthKey(x.d), ds = String(x.r.date).slice(0, 10); if (!lastDay[k] || ds > lastDay[k].d) lastDay[k] = { d:ds, L:[] }; if (ds === lastDay[k].d) lastDay[k].L.push(x); });
  Object.keys(lastDay).forEach(function (k) {
    var L = lastDay[k].L, starts = L.map(function (x) { return Math.round((+x.r.balance - x.a) * 100); });
    var close = L.filter(function (x) { return starts.indexOf(Math.round(+x.r.balance * 100)) < 0; });
    end[k] = +(close.length === 1 ? close[0] : L[0]).r.balance;
  });
  // money passing through for the flat purchase isn't the family's: take out purchase payments still to come
  // (the big payment in that funded it, within 60 days before the first purchase payment, and the payments themselves)
  var buys = M.L.filter(function (x) { return x.s === 'Home purchase'; }), paid = -buys.reduce(function (s, b) { return s + b.a; }, 0), funds = [];
  if (buys.length) { var b0 = Math.min.apply(null, buys.map(function (b) { return +b.d; })); funds = M.L.filter(function (x) { return x.t === 'in' && x.a >= paid * 0.5 && +x.d <= b0 && b0 - x.d < 60 * 864e5; }); }
  Object.keys(end).forEach(function (k) { var me = new Date(+k.slice(0, 4), +k.slice(5), 0, 23, 59); funds.concat(buys).forEach(function (b) { if (b.d <= me) end[k] -= b.a; }); });
  // one-offs left out of the trend: a single payment in of 5'000 or more that isn't from the two of you
  M.L.forEach(function (x) { if (x.s === 'Other money in' && x.a >= 5000) { var k = monthKey(x.d); oneoff[k] = (oneoff[k] || 0) + x.a; } });
  var se = isJ ? savingsEntry(M.C) : null, sv = {};
  if (se) (DATA.AssetSnapshot || []).filter(function (s) { return s.entry_id === se.id && s.date; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; }).forEach(function (s) { sv[String(s.date).slice(0, 7)] = +s.value || 0; });
  var ks = Object.keys(end).filter(function (k) { return k < cur && (!se || sv[k] !== undefined); }).sort();
  var H = ks.map(function (k) { var parts = se ? [end[k], sv[k]] : [end[k]]; return { k:k, parts:parts, tot:parts.reduce(function (s, v) { return s + v; }, 0) }; });
  var ch = []; for (var i = 1; i < H.length; i++) if (addMon(H[i - 1].k, 1) === H[i].k) ch.push({ k:H[i].k, v:H[i].tot - H[i - 1].tot - (oneoff[H[i].k] || 0) });
  var r = ch.slice(-12), avg = r.length ? r.reduce(function (s, x) { return s + x.v; }, 0) / r.length : 0;
  var sd = r.length ? Math.sqrt(r.reduce(function (s, x) { return s + Math.pow(x.v - avg, 2); }, 0) / r.length) : 0;
  var left = Object.keys(oneoff).filter(function (k) { return r.some(function (x) { return x.k === k; }); });
  // the what-if: daycare still being paid, stopped from a month you pick
  var dc = isJ ? fixedList(M).filter(function (x) { return x.s === 'Daycare' && !x.stopped; })[0] : null;
  return { H:H, avg:avg, sd:sd, n:r.length, oneoff:oneoff, left:left, se:se, isJ:isJ, dc:dc };
}
function balProject(B, months, from) {
  var last = B.H[B.H.length - 1], out = [], v = last.tot, w = last.tot, extra = B.dc ? B.dc.perMonth : 0;
  for (var i = 1; i <= months; i++) { var k = addMon(last.k, i), sp = B.sd * Math.sqrt(Math.min(i, 24)) * 0.8; v += B.avg; w += B.avg + (extra && k >= from ? extra : 0); out.push({ k:k, mid:v, lo:v - sp, hi:v + sp, alt:extra ? w : null }); }
  return out;
}
var BALVIEW = null;
function kgOpts() { var nxt = new Date(today().getFullYear() + 1, 0, 1); return [monthKey(nxt), monthKey(new Date(nxt.getFullYear(), 7, 1)), monthKey(new Date(nxt.getFullYear() + 1, 7, 1))]; }
function kgFrom() { var o = kgOpts(); return o.indexOf(UI.jtKgFrom) > -1 ? UI.jtKgFrom : o[0]; }
function balanceHTML(M) {
  var isJ = acct() === ACCTS.joint;
  if (isJ && !savingsEntry(M.C) && M.C.savingsEntry !== 'none') {
    var acc = activeAccounts().filter(function (e) { return /saving|current/.test(e.account_type || ''); });
    if (acc.length) return '<section class="card jt-card"><h3>Joint money over time</h3><p class="soon">Which account on Wealth is your joint savings? Its month-end values go in this chart with the joint account.</p><div class="bh-btns"><select id="jtSavAcct">' +
      acc.map(function (e) { return '<option value="' + esc(e.id) + '">' + esc(e.name) + '</option>'; }).join('') + '</select><button class="btn primary" data-act="jtsavacct">Use this account</button><button class="btn" data-act="jtsavnone">No joint savings</button></div></section>';
  }
  var B = balModel(M); if (B.H.length < 3) return '';
  var yrs = UI.jtProjY || 1, opts = kgOpts(), from = kgFrom();
  var P = balProject(B, yrs * 12, from), last = B.H[B.H.length - 1], prev = B.H[B.H.length - 2], e = P[P.length - 1], mchg = last.tot - (addMon(prev.k, 1) === last.k ? prev.tot : last.tot);
  BALVIEW = { B:B, P:P };
  var dcName = B.dc ? B.dc.name : '';
  return '<section class="card wo-card jt-bal"><h3>' + (isJ ? 'Joint money over time' : 'Account over time') + '<span class="r"><span class="seg2" role="radiogroup" aria-label="Projection">' + [1, 3, 5, 10].map(function (y) {
      return '<button role="radio" aria-checked="' + (y === yrs) + '" class="' + (y === yrs ? 'on' : '') + '" data-act="jtprojy" data-v="' + y + '">' + y + (y === 1 ? ' yr' : ' yrs') + '</button>'; }).join('') + '</span></span></h3>' +
    '<div class="wo-hero"><div><b class="num big">' + chf0(last.tot) + '</b><span>' + (B.se ? 'joint account + ' + esc(B.se.name) : 'on the account') + ' · end of ' + esc(mLab(last.k, true)) + '</span></div>' +
      '<div><b class="num ' + (mchg >= 0 ? 'pos' : 'neg') + '">' + sgn(mchg) + '</b><span>in ' + esc(mLab(last.k, true)) + '</span></div>' +
      '<div><b class="num ' + (B.avg >= 0 ? 'pos' : 'neg') + '">' + sgn(B.avg) + '</b><span>a month on average, last ' + B.n + ' months' + (B.left.length ? ', one-offs left out' : '') + '</span></div>' +
      '<div><b class="num">≈ ' + chf0(Math.round(e.mid / 1000) * 1000) + '</b><span>in ' + yrs + ' year' + (yrs > 1 ? 's' : '') + ' · likely ' + fkk(e.lo) + '–' + fkk(e.hi) + '</span></div></div>' +
    '<div class="wo-keys">' + (B.se ? '<span><i style="background:var(--s2);opacity:.65"></i>' + esc(B.se.name) + ' <b class="num">' + chf0(last.parts[1]) + '</b></span><span><i style="background:var(--s5);opacity:.65"></i>Joint account <b class="num">' + chf0(last.parts[0]) + '</b></span>' : '<span><i style="background:var(--s5);opacity:.65"></i>Balance <b class="num">' + chf0(last.tot) + '</b></span>') +
      '<span><svg width="22" height="10" aria-hidden="true"><rect width="22" height="10" fill="var(--ink)" opacity=".12"/><line x1="0" x2="22" y1="5" y2="5" stroke="var(--ink)" stroke-width="1.6" stroke-dasharray="6 3"/></svg>Projection · likely range</span>' +
      (B.dc ? '<span><svg width="22" height="10" aria-hidden="true"><line x1="0" x2="22" y1="5" y2="5" stroke="var(--good)" stroke-width="2" stroke-dasharray="6 3"/></svg>Without ' + esc(dcName) + ' from <select id="jtKgFrom" class="jt-sel" aria-label="Daycare ends">' + opts.map(function (o) { return '<option value="' + o + '"' + (o === from ? ' selected' : '') + '>' + esc(mLab(o, true)) + '</option>'; }).join('') + '</select> · ≈ ' + chf0(Math.round(e.alt / 1000) * 1000) + ' in ' + yrs + ' yr' + (yrs > 1 ? 's' : '') + '</span>' : '') + '</div>' +
    '<div class="wo-chart">' + balSvg(B, P) + '</div><div class="wo-ro" id="jtBalRo">' + balRead(B, P, B.H.length - 1) + '</div>' +
    '<details class="jt-how"' + (UI.jtHowOpen ? ' open' : '') + ' data-act="jthow"><summary>How the projection works</summary><div class="wo-ass">' +
      '<div><b class="num">' + sgn(B.avg) + ' a month</b><span>the average change over the last ' + B.n + ' months, kept up' + (B.se ? ' (bills paid from savings, like Now Health and taxes, are in it)' : '') + '</span></div>' +
      '<div><b class="num">± ' + chf0(B.sd) + '</b><span>a typical month’s swing; the band widens with it for two years, then holds</span></div>' +
      B.left.map(function (k) { return '<div><b class="num">' + chf0(B.oneoff[k]) + ' left out</b><span>came in once in ' + esc(mLab(k, true)) + ': a one-off, not a trend</span></div>'; }).join('') +
      (B.dc ? '<div><b class="num">+' + chf0(B.dc.perMonth) + ' a month</b><span>the green line: no more ' + esc(dcName) + ' from the month you pick</span></div>' : '') + '</div>' +
    '<p class="soon">' + (B.se ? 'Interest on the savings is left out (close to zero). ' : '') + 'The band is a likely range from how much months have swung so far, not a promise.' +
      (B.se && B.H[0].k > M.keys[0] ? ' The chart starts in ' + esc(mLab(B.H[0].k, true)) + ', the first month with a savings value.' : '') + '</p></details></section>';
}
function balSvg(B, P) {
  var H = B.H, nh = H.length, N = nh + P.length, W = 1000, R = 56, PW = W - R, T = 14, Bt = 260, last = H[nh - 1], e = P[P.length - 1];
  var hw = PW * Math.max(0.35, (nh - 1) / (N - 1)), x = function (i) { return i <= nh - 1 ? i / (nh - 1) * hw : hw + (i - (nh - 1)) / (N - nh) * (PW - hw); };
  var vals = H.map(function (h) { return h.tot; }).concat(P.map(function (p) { return p.hi; }), P.map(function (p) { return p.alt || 0; }));
  var top = Math.max.apply(null, vals.concat([1000])), bot = Math.min.apply(null, [0].concat(P.map(function (p) { return p.lo; }), H.map(function (h) { return h.tot; })));
  var st = [1000, 2000, 5000, 10000, 20000, 25000, 50000, 100000, 200000].filter(function (s) { return s * 5 >= (top - bot) * 1.05; })[0] || 500000;
  var mx = st * Math.ceil(top * 1.05 / st), mn = st * Math.floor(bot / st), y = function (v) { return Bt - (v - mn) / (mx - mn) * (Bt - T); }, g = '', v;
  for (v = mn; v <= mx; v += st) g += '<line x1="0" x2="' + PW + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '" stroke="var(--rule)"/><text x="' + (PW + 6) + '" y="' + (y(v) + 3.5).toFixed(1) + '" class="t">' + fkk(v) + '</text>';
  var base = H.map(function () { return 0; }), cols = B.se ? ['var(--s5)', 'var(--s2)'] : ['var(--s5)'];
  cols.forEach(function (c, p) {
    var up = H.map(function (h, k) { return base[k] + Math.max(0, h.parts[p]); });
    g += '<polygon points="' + up.map(function (u, k) { return x(k).toFixed(1) + ',' + y(u).toFixed(1); }).concat(base.slice().reverse().map(function (b0, j) { return x(nh - 1 - j).toFixed(1) + ',' + y(b0).toFixed(1); })).join(' ') + '" fill="' + c + '" fill-opacity="' + (p ? '.5' : '.6') + '" stroke="' + c + '" stroke-opacity=".7" stroke-width=".75"/>';
    base = up;
  });
  var tx = x(nh - 1), start = tx.toFixed(1) + ',' + y(last.tot).toFixed(1);
  g += '<polygon points="' + [start].concat(P.map(function (p, k) { return x(nh + k).toFixed(1) + ',' + y(p.hi).toFixed(1); }), P.slice().reverse().map(function (p, k) { return x(N - 1 - k).toFixed(1) + ',' + y(p.lo).toFixed(1); })).join(' ') + '" fill="var(--ink)" opacity=".1"/>';
  g += '<polyline points="' + [start].concat(P.map(function (p, k) { return x(nh + k).toFixed(1) + ',' + y(p.mid).toFixed(1); })).join(' ') + '" fill="none" stroke="var(--ink)" stroke-width="2" stroke-dasharray="6 3"/>';
  if (B.dc) g += '<polyline points="' + [start].concat(P.map(function (p, k) { return x(nh + k).toFixed(1) + ',' + y(p.alt).toFixed(1); })).join(' ') + '" fill="none" stroke="var(--good)" stroke-width="2" stroke-dasharray="6 3"/><text x="' + (PW - 4) + '" y="' + (y(e.alt) - 8).toFixed(1) + '" text-anchor="end" class="t" style="fill:var(--good)">≈ ' + chf0(Math.round(e.alt / 1000) * 1000) + '</text>';
  g += '<polyline points="' + H.map(function (h, k) { return x(k).toFixed(1) + ',' + y(h.tot).toFixed(1); }).join(' ') + '" fill="none" stroke="var(--ink)" stroke-width="2.2"/>';
  H.forEach(function (h, k) { g += '<circle cx="' + x(k).toFixed(1) + '" cy="' + y(h.tot).toFixed(1) + '" r="' + (nh > 40 ? 2 : 3) + '" fill="var(--ink)"/>'; });
  g += '<line x1="' + tx.toFixed(1) + '" x2="' + tx.toFixed(1) + '" y1="' + T + '" y2="' + Bt + '" stroke="var(--ink)"/><text x="' + (tx + 4).toFixed(1) + '" y="' + (T + 8) + '" class="t" style="fill:var(--ink)">today</text>';
  g += '<text x="' + (PW - 4) + '" y="' + (y(e.mid) + (B.dc && e.alt > e.mid ? 16 : -8)).toFixed(1) + '" text-anchor="end" class="t" style="fill:var(--ink)">≈ ' + chf0(Math.round(e.mid / 1000) * 1000) + '</text>';
  g += '<text x="0" y="' + (Bt + 16) + '" class="t">' + esc(mLab(H[0].k)) + '</text><text x="' + tx.toFixed(1) + '" y="' + (Bt + 16) + '" text-anchor="middle" class="t">' + esc(mLab(last.k)) + '</text>';
  P.forEach(function (p, k) { if (p.k.slice(5) === '01' && x(nh + k) - tx > 40 && PW - x(nh + k) > 20) g += '<text x="' + x(nh + k).toFixed(1) + '" y="' + (Bt + 16) + '" text-anchor="middle" class="t">' + p.k.slice(0, 4) + '</text>'; });
  g += '<line x1="0" x2="' + PW + '" y1="' + y(0).toFixed(1) + '" y2="' + y(0).toFixed(1) + '" stroke="var(--ink)"/>';
  BALVIEW.g = { nh:nh, N:N, hw:hw, PW:PW, W:W };
  return '<svg id="jtBalSvg" viewBox="0 0 ' + W + ' ' + (Bt + 22) + '" role="img" aria-label="' + (B.se ? 'Joint account and savings' : 'Account balance') + ' by month since ' + esc(mLab(H[0].k, true)) + ', with a projection">' + g + '<line id="jtBalCross" x1="-10" x2="-10" y1="' + T + '" y2="' + Bt + '" stroke="var(--muted)" stroke-dasharray="2 2"/></svg>';
}
function balRead(B, P, i) {
  var nh = B.H.length;
  if (i < nh) { var h = B.H[i]; return '<b>' + esc(mLab(h.k, true)) + '</b>' + (B.se ? '<span>account</span> ' + chf0(h.parts[0]) + ' <span>savings</span> ' + chf0(h.parts[1]) + ' <span>together</span> ' + chf0(h.tot) : '<span>balance</span> ' + chf0(h.tot)); }
  var p = P[i - nh];
  return '<b>' + esc(mLab(p.k, true)) + ' · projected</b><span>likely</span> ' + chf0(p.mid) + ' <span>range</span> ' + chf0(p.lo) + '–' + chf0(p.hi) + (p.alt !== null ? ' <span>without ' + esc(B.dc.name) + '</span> ' + chf0(p.alt) : '');
}
// tap / hover reads a month without redrawing the page
function wireBal() {
  var s = document.getElementById('jtBalSvg'); if (!s || !BALVIEW || !BALVIEW.g || s._wired) return; s._wired = true;
  function at(ev) {
    var r = s.getBoundingClientRect(), V = BALVIEW.g, xx = (ev.clientX - r.left) / r.width * V.W, i;
    i = xx <= V.hw ? Math.round(xx / (V.hw || 1) * (V.nh - 1)) : (V.nh - 1) + Math.round((xx - V.hw) / (V.PW - V.hw) * (V.N - V.nh));
    i = Math.max(0, Math.min(V.N - 1, i));
    var cx = i <= V.nh - 1 ? i / (V.nh - 1) * V.hw : V.hw + (i - (V.nh - 1)) / (V.N - V.nh) * (V.PW - V.hw), c = document.getElementById('jtBalCross');
    if (c) { c.setAttribute('x1', cx); c.setAttribute('x2', cx); }
    var ro = document.getElementById('jtBalRo'); if (ro) ro.innerHTML = balRead(BALVIEW.B, BALVIEW.P, i);
  }
  s.addEventListener('pointermove', at); s.addEventListener('pointerdown', at);
}
function saveSavingsEntry(id) { var C = cfg('joint'); C.savingsEntry = id; return saveSetting('joint_cfg', JSON.stringify(C)).then(draw); }


// ─── everything else, habits and the saving plan (approved 4.12.2026, mockup "FlowFin Habits and Plan") ───
// The last 12 whole calendar months. The plan's personal steps come from Settings (joint_plan, via the Drive inbox).
function last12(M) {
  var cur = monthKey(today()), ms = []; for (var i = 12; i >= 1; i--) ms.push(addMon(cur, -i));
  var have = {}; M.L.forEach(function (x) { have[monthKey(x.d)] = 1; });
  ms = ms.filter(function (m) { return have[m]; });
  return { ms:ms, L:M.L.filter(function (x) { return ms.indexOf(monthKey(x.d)) > -1 && x.t === 'spend' && x.s !== 'Card fraud'; }) };
}
function svgW() { return Math.max(320, Math.min(540, ((window.innerWidth || 900) - 80) / ((window.innerWidth || 900) > 820 ? 2 : 1))); }
function colBars(ms, stacks, opt) {   // stacks: [{c, v:[per month], name}] bottom-up; small labelled columns
  var W = opt.W || svgW(), H = opt.H || 200, ml = 34, mb = 18, mt = 16, bw = (W - ml) / ms.length;
  var tots = ms.map(function (m, i) { return stacks.reduce(function (s, st) { return s + (st.v[i] || 0); }, 0); });
  var stp = opt.step || 1000, top = Math.max(stp, Math.ceil(Math.max.apply(null, tots.concat([1])) / stp) * stp), y = function (v) { return mt + (1 - v / top) * (H - mt - mb); }, o = '';
  for (var t = 0; t <= top; t += stp * (top / stp > 4 ? 2 : 1)) o += '<line x1="' + ml + '" x2="' + W + '" y1="' + y(t).toFixed(1) + '" y2="' + y(t).toFixed(1) + '" stroke="var(--rule)"/><text x="' + (ml - 5) + '" y="' + (y(t) + 4).toFixed(1) + '" text-anchor="end">' + (t ? (t >= 1000 ? fkk(t) : t) : 0) + '</text>';
  ms.forEach(function (m, i) {
    var x = ml + i * bw + bw * 0.18, w = bw * 0.64, b = 0;
    stacks.forEach(function (st) { var v = st.v[i] || 0; if (v <= 0) return; o += '<rect x="' + x.toFixed(1) + '" y="' + y(b + v).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + (y(b) - y(b + v)).toFixed(1) + '" fill="' + (st.cf ? st.cf(i) : st.c) + '" fill-opacity="' + (st.op || (stacks.length > 1 ? '.55' : '.8')) + '" stroke="' + (st.cf ? st.cf(i) : st.c) + '" stroke-opacity=".7" stroke-width=".75"><title>' + esc(st.name + ' · ' + (opt.xlab ? opt.xlab(m) : mLab(m)) + ' · ' + chf0(v)) + '</title></rect>'; b += v; });
    if (opt.lab && opt.lab(tots[i], i)) { var lastCol = i === ms.length - 1; o += '<text x="' + (lastCol ? x + w : x + w / 2).toFixed(1) + '" y="' + (y(tots[i]) - 4).toFixed(1) + '" text-anchor="' + (lastCol ? 'end' : 'middle') + '" fill="var(--ink)">' + opt.lab(tots[i], i) + '</text>'; }
    o += '<text x="' + (x + w / 2).toFixed(1) + '" y="' + (H - 4) + '" text-anchor="middle">' + esc(opt.xlab ? opt.xlab(m) : mLab(m).slice(0, W < 420 ? 1 : 3)) + '</text>';
  });
  return '<svg class="jt-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(opt.aria) + '"><g font-family="IBM Plex Mono,monospace" font-size="11" fill="var(--muted)">' + o + '</g></svg>';
}
function payeesOf(L, C, n) {
  var by = {}; L.forEach(function (x) { var k = shortName(alias(x.r.description, C)); by[k] = (by[k] || 0) - x.a; });
  return Object.keys(by).sort(function (a, b) { return by[b] - by[a]; }).slice(0, n).map(function (k) { return esc(k) + ' ' + chf0(by[k]); }).join(' · ');
}
function elseHTML(M) {
  var Y = last12(M); if (Y.ms.length < 3) return '';
  var top = topGroups(M), oth = Y.L.filter(function (x) { return top.indexOf(x.g) < 0; }); if (!oth.length) return '';
  var by = {}; oth.forEach(function (x) { by[x.g] = (by[x.g] || 0) - x.a; });
  var gs = Object.keys(by).sort(function (a, b) { return by[b] - by[a]; }), tot = gs.reduce(function (s, g) { return s + by[g]; }, 0), n = Y.ms.length;
  var pick = gs.indexOf(UI.jtElse) > -1 ? UI.jtElse : null;
  var per = function (g) { return Y.ms.map(function (m) { return -oth.filter(function (x) { return x.g === g && monthKey(x.d) === m; }).reduce(function (s, x) { return s + x.a; }, 0); }); };
  var stacks = (pick ? [pick] : gs).map(function (g, k) { return { name:g, v:per(g), c:pick ? 'var(--signal)' : k === 0 ? 'var(--ink)' : k === 1 ? 'var(--s2)' : 'var(--s4)' }; });
  return '<section class="card jt-card"><h3>Everything else<span class="r">' + esc(mLab(Y.ms[0], true) + ' – ' + mLab(Y.ms[n - 1], true)) + ' · CHF</span></h3>' +
    '<p class="jt-find"><b class="num">' + chf0(tot) + '</b> in ' + n + ' months, about <b class="num">' + chf0(tot / n) + '</b> a month, outside ' + esc(top.join(', ')) + '. The biggest part is ' + esc(gs[0].toLowerCase()) + ' (' + Math.round(by[gs[0]] / tot * 100) + '%).</p>' +
    '<div class="jt-two"><div><p class="jt-lbl">By group · tap one to see it in the months</p><div class="jt-ebars">' + gs.map(function (g) {
      return '<button class="jt-ebar' + (pick === g ? ' on' : '') + '" data-act="jtelse" data-v="' + esc(g) + '"><span>' + esc(g) + '</span><span class="jt-etr"><i style="width:' + (by[g] / by[gs[0]] * 100).toFixed(1) + '%"></i></span><span class="num r">' + chf0(by[g]) + '</span><small>' + chf0(by[g] / n) + ' a month · ' + payeesOf(oth.filter(function (x) { return x.g === g; }), M.C, 3) + '</small></button>'; }).join('') + '</div></div>' +
    '<div><div class="jt-ehd"><p class="jt-lbl">' + (pick ? esc(pick) : 'Everything else') + (UI.jtElseYr ? ' by year' : ' by month') + '</p><span class="seg2" role="radiogroup"><button role="radio" aria-checked="' + !UI.jtElseYr + '" class="' + (UI.jtElseYr ? '' : 'on') + '" data-act="jtelseyr" data-v="0">12 months</button><button role="radio" aria-checked="' + !!UI.jtElseYr + '" class="' + (UI.jtElseYr ? 'on' : '') + '" data-act="jtelseyr" data-v="1">By year</button></span></div>' +
      (UI.jtElseYr ? elseYears(M, top, pick ? [pick] : gs) : colBars(Y.ms, stacks, { aria:'Everything else by month', lab:function (t) { return t >= tot / n * 1.6 ? fkk(t) : ''; } })) + '</div></div></section>';
}
// the same groups per calendar year since the first statement; part years say which months they cover
function elseYears(M, top, order) {
  var L = M.L.filter(function (x) { return x.t === 'spend' && x.s !== 'Card fraud' && top.indexOf(x.g) < 0; });
  var yrs = []; L.forEach(function (x) { var y = String(x.d.getFullYear()); if (yrs.indexOf(y) < 0) yrs.push(y); }); yrs.sort();
  var mons = {}; M.L.forEach(function (x) { var y = String(x.d.getFullYear()); (mons[y] = mons[y] || {})[x.d.getMonth()] = 1; });
  var pickOnly = order.length === 1, stacks = order.map(function (g, k) { return { name:g, c:pickOnly ? 'var(--signal)' : k === 0 ? 'var(--ink)' : k === 1 ? 'var(--s2)' : 'var(--s4)', v:yrs.map(function (y) { return -L.filter(function (x) { return x.g === g && String(x.d.getFullYear()) === y; }).reduce(function (s, x) { return s + x.a; }, 0); }) }; });
  var lab = function (y) { var ms = Object.keys(mons[y] || {}).map(Number).sort(function (a, b) { return a - b; }); return y === String(today().getFullYear()) ? y + ' so far' : ms.length >= 12 ? y : y + ' ' + MN[ms[0]] + (ms.length > 1 ? '–' + MN[ms[ms.length - 1]] : ''); };
  return colBars(yrs, stacks, { aria:'Everything else by year', step:5000, xlab:lab, lab:function (t) { return fkk(t); } }) +
    '<p class="soon">Calendar years. ' + yrs.filter(function (y) { return Object.keys(mons[y] || {}).length < 12 && y !== String(today().getFullYear()); }).map(function (y) { return esc(lab(y)) + ' is a part year'; }).join('; ') + (yrs.length ? '.' : '') + '</p>';
}
function habitsHTML(M) {
  var Y = last12(M); if (Y.ms.length < 3) return '';
  var C = M.C, card = Y.L.filter(function (x) { return x.r.card; }); if (card.length < 12) return '';
  var wd = [0, 0, 0, 0, 0, 0, 0], WN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], WL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  card.forEach(function (x) { wd[(x.d.getDay() + 6) % 7] -= x.a; });
  var wt = wd.reduce(function (s, v) { return s + v; }, 0) || 1, wmax = wd.indexOf(Math.max.apply(null, wd));
  var small = Y.ms.map(function (m) { var L = card.filter(function (x) { return -x.a < 30 && monthKey(x.d) === m; }); return { n:L.length, v:-L.reduce(function (s, x) { return s + x.a; }, 0) }; });
  var lo = small.slice(0, -1).reduce(function (b, s, i) { return s.n < small[b].n ? i : b; }, 0), ln = small.length - 1;
  var find = '<b>' + WL[wmax] + '</b> carries <b class="num">' + Math.round(wd[wmax] / wt * 100) + '%</b> of card spending.' + (small[ln].n >= small[lo].n * 1.5 ? ' Payments under 30 CHF rose from <b class="num">' + small[lo].n + '</b> in ' + esc(mLab(Y.ms[lo], true).split(' ')[0]) + ' to <b class="num">' + small[ln].n + '</b> in ' + esc(mLab(Y.ms[ln], true).split(' ')[0]) + '.' : ' About <b class="num">' + Math.round(small.reduce(function (s, x) { return s + x.n; }, 0) / small.length) + '</b> payments under 30 CHF a month.');
  // weekday columns
  var W = svgW(), H = 170, bw = W / 7, wy = function (v) { return 16 + (1 - v / (wd[wmax] || 1)) * (H - 34); }, wo = '';
  wd.forEach(function (v, i) { var x = i * bw + bw * 0.2, w = bw * 0.6; wo += '<rect x="' + x.toFixed(1) + '" y="' + wy(v).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + (H - 18 - wy(v)).toFixed(1) + '" fill="' + (i === wmax ? 'var(--signal)' : 'var(--s4)') + '"><title>' + WN[i] + ' · ' + chf0(v) + '</title></rect><text x="' + (x + w / 2).toFixed(1) + '" y="' + (wy(v) - 4).toFixed(1) + '" text-anchor="middle"' + (i === wmax ? ' fill="var(--ink)"' : '') + '>' + Math.round(v / wt * 100) + '%</text><text x="' + (x + w / 2).toFixed(1) + '" y="' + (H - 4) + '" text-anchor="middle">' + WN[i] + '</text>'; });
  var wsvg = '<svg class="jt-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Card spending by weekday"><g font-family="IBM Plex Mono,monospace" font-size="11" fill="var(--muted)">' + wo + '</g></svg>';
  var ssvg = colBars(Y.ms, [{ name:'payments under 30', v:small.map(function (s) { return s.n; }), cf:function (i) { return i >= ln - 2 ? 'var(--ink)' : 'var(--s4)'; } }], { H:170, step:20, aria:'Payments under 30 CHF per month', lab:function (t, i) { return i === ln ? t + ' · ' + chf0(small[ln].v) + ' CHF' : ''; } });
  var FS = [['Groceries', 'var(--good)'], ['Eating out', 'var(--s2)'], ['Convenience & bakery', 'var(--signal)']];
  var food = FS.map(function (f) { return { name:f[0], c:f[1], v:Y.ms.map(function (m) { return -Y.L.filter(function (x) { return x.s === f[0] && monthKey(x.d) === m; }).reduce(function (s, x) { return s + x.a; }, 0); }) }; });
  var hasFood = food.some(function (f) { return f.v.some(function (v) { return v > 0; }); });
  var who = {}; card.forEach(function (x) { var o = cardOwner(x.r.card, C) || 'card ···' + cardKey(x.r.card); var w = who[o] = who[o] || { n:0, v:0 }; w.n++; w.v -= x.a; });
  var wk = Object.keys(who).sort(function (a, b) { return who[b].v - who[a].v; }), wv = wk.reduce(function (s, k) { return s + who[k].v; }, 0) || 1;
  return '<section class="card jt-card"><h3>Spending habits<span class="r">card payments · last ' + Y.ms.length + ' months</span></h3><p class="jt-find">' + find + '</p><div class="jt-two">' +
    '<div><p class="jt-lbl">Card spending by weekday</p>' + wsvg + '</div>' +
    '<div><p class="jt-lbl">Payments under 30 CHF, per month</p>' + ssvg + '</div>' +
    (hasFood ? '<div><p class="jt-lbl">Food per month</p>' + colBars(Y.ms, food, { H:170, step:500, aria:'Food per month' }) + '<p class="soon">' + food.map(function (f) { return '<span class="jt-sw"><i style="background:' + f.c + '"></i>' + esc(f.name) + ' ≈ ' + chf0(f.v.reduce(function (s, v) { return s + v; }, 0) / Y.ms.length) + ' a month</span>'; }).join(' ') + '</p></div>' : '') +
    (wk.length > 1 ? '<div><p class="jt-lbl">Who pays by card</p><div class="jt-split">' + wk.map(function (k, i) { return '<i style="width:' + (who[k].v / wv * 100).toFixed(1) + '%;background:' + (i ? 'var(--s2)' : 'var(--ink)') + '">' + esc(k === 'you' ? 'You' : k) + ' ' + chf0(who[k].v) + '</i>'; }).join('') + '</div><p class="soon">' +
      wk.map(function (k) { return esc(k === 'you' ? 'You' : k) + ': ' + who[k].n + ' payments, ' + chf0(who[k].v / who[k].n) + ' each on average'; }).join(' · ') + '.</p></div>' : '') + '</div></section>';
}
function planCfg() { try { return JSON.parse(setting('joint_plan', '') || 'null'); } catch (e) { return null; } }
function planHTML(M) {
  var P = planCfg(); if (acct() !== ACCTS.joint || !P || !(P.steps || []).length) return '';
  var B = balModel(M), yr = P.year || today().getFullYear() + 1, base = P.base;
  if (base === undefined && B.H.length) {   // last full calendar year's change in joint money, one-offs left out
    var y0 = String(today().getFullYear() - 1), a = B.H.filter(function (h) { return h.k === (+y0 - 1) + '-12'; })[0], b = B.H.filter(function (h) { return h.k === y0 + '-12'; })[0];
    if (a && b) base = { label:y0, v:b.tot - a.tot - Object.keys(B.oneoff).filter(function (k) { return k.slice(0, 4) === y0; }).reduce(function (s, k) { return s + B.oneoff[k]; }, 0) };
  }
  if (!base && B.H.length >= 3) base = { label:'Last 12 months', v:Math.round(B.avg * 12) };   // no full calendar year yet: the current pace
  if (!base) return '';
  var steps = P.steps.map(function (s) { var v = s.v; if (s.from === 'daycare') v = B.dc ? Math.round(B.dc.perMonth * 12 / 50) * 50 : 0; return { n:String(s.n || '').replace('{daycare}', B.dc ? chf0(B.dc.perMonth) : ''), w:s.w || '', v:v || 0, r:s.r || ('+' + chf0(v)) }; }).filter(function (s) { return s.v > 0; });
  var end = base.v + steps.reduce(function (s, x) { return s + x.v; }, 0);
  // waterfall
  var W = svgW(), H = 260, ml = 44, mb = 30, mt = 18, cols = steps.length + 2, bw = (W - ml) / cols;
  var lo = Math.min(0, base.v) * 1.15, hi = Math.max(end, base.v, 0) * 1.12 || 1000, st = [5000, 10000, 20000].filter(function (s) { return (hi - lo) / s <= 8; })[0] || 50000;
  lo = Math.floor(lo / st) * st; hi = Math.ceil(hi / st) * st;
  var y = function (v) { return mt + (1 - (v - lo) / (hi - lo)) * (H - mt - mb); }, o = '', run = base.v, xe;
  for (var t = lo; t <= hi; t += st) o += '<line x1="' + ml + '" x2="' + W + '" y1="' + y(t).toFixed(1) + '" y2="' + y(t).toFixed(1) + '" stroke="' + (t === 0 ? 'var(--ink)' : 'var(--rule)') + '"/><text x="' + (ml - 5) + '" y="' + (y(t) + 4).toFixed(1) + '" text-anchor="end">' + (t ? fkk(t) : 0) + '</text>';
  var bar = function (i, p, q, c, lab, top) { var x = ml + i * bw + bw * 0.16, w = bw * 0.68; o += '<rect x="' + x.toFixed(1) + '" y="' + Math.min(y(p), y(q)).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + Math.abs(y(p) - y(q)).toFixed(1) + '" fill="' + c + '"/><text x="' + (x + w / 2).toFixed(1) + '" y="' + (Math.min(y(p), y(q)) - 5).toFixed(1) + '" text-anchor="middle" fill="var(--ink)">' + top + '</text><text x="' + (x + w / 2).toFixed(1) + '" y="' + (H - 12) + '" text-anchor="middle">' + lab + '</text>'; return x + w; };
  var link = function (i) { var nx = ml + i * bw + bw * 0.16; o += '<line x1="' + xe.toFixed(1) + '" x2="' + nx.toFixed(1) + '" y1="' + y(run).toFixed(1) + '" y2="' + y(run).toFixed(1) + '" stroke="var(--faint)" stroke-dasharray="2 2"/>'; };
  xe = bar(0, 0, base.v, base.v < 0 ? 'var(--signal)' : 'var(--s2)', esc(base.label), (base.v < 0 ? '' : '+') + fkk(base.v));
  steps.forEach(function (s, i) { link(i + 1); xe = bar(i + 1, run, run + s.v, 'var(--good)', String(i + 1), '+' + fkk(s.v)); run += s.v; });
  link(cols - 1); bar(cols - 1, 0, end, 'var(--ink)', String(yr), (end < 0 ? '' : '+') + fkk(end));
  var wf = '<svg class="jt-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Change in joint money: ' + esc(base.label) + ' and ' + yr + ' with the plan"><g font-family="IBM Plex Mono,monospace" font-size="11" fill="var(--muted)">' + o + '</g></svg>';
  var sav = B.se && B.H.length ? B.H[B.H.length - 1].parts[1] : 0, fixedM = fixedList(M).filter(function (x) { return !x.stopped; }).reduce(function (s, x) { return s + x.perMonth; }, 0), res = Math.round(fixedM * (P.reserveMonths || 6) / 500) * 500;
  return '<section class="card jt-card"><h3>Saving plan ' + yr + '<span class="r">CHF a year, middle of each range</span></h3>' +
    '<p class="jt-find">' + esc(base.label) + ' ended <b class="num ' + (base.v < 0 ? 'neg' : 'pos') + '">' + (base.v < 0 ? '−' : '+') + chf0(Math.abs(base.v)) + '</b> on joint money. With the plan, ' + yr + ' ends about <b class="num pos">' + (end < 0 ? '−' : '+') + chf0(Math.abs(end)) + '</b>.</p>' +
    '<div class="jt-two"><div><p class="jt-lbl">From ' + (base.v < 0 ? 'drawing down' : 'today') + ' to saving</p>' + wf + '</div><div><p class="jt-lbl">The steps</p><div class="jt-steps">' +
      steps.map(function (s, i) { return '<div class="jt-step"><b class="num">' + (i + 1) + '</b><span>' + esc(s.n) + (s.w ? '<small>' + esc(s.w) + '</small>' : '') + '</span><span class="num pos r">' + esc(s.r) + '</span></div>'; }).join('') + '</div></div></div>' +
    ((P.when || []).length ? '<p class="jt-lbl" style="margin-top:18px">When</p><div class="jt-when">' + P.when.map(function (w) { return '<div class="' + esc(w[2] || '') + '"><span class="num">' + esc(w[0]) + '</span><span>' + esc(w[1]) + '</span></div>'; }).join('') + '</div>' : '') +
    (sav && res ? '<p class="jt-lbl" style="margin-top:18px">Reserve, then invest</p><div class="jt-split"><i style="width:' + Math.min(100, res / sav * 100).toFixed(1) + '%;background:var(--s2)">reserve ' + chf0(res) + '</i>' + (sav > res ? '<i style="width:' + ((sav - res) / sav * 100).toFixed(1) + '%;background:var(--good)">above it ' + chf0(sav - res) + '</i>' : '') + '</div><p class="soon">' + esc(B.se.name) + ' today ' + chf0(sav) + '. Reserve = ' + (P.reserveMonths || 6) + ' months of fixed costs (' + chf0(fixedM) + ' a month).' + (P.note ? ' ' + esc(P.note) : '') + '</p>' : '') + '</section>';
}


// ─── household: saved each month across the joint account, the joint savings and your own account (approved 4.12.2026,
// mockup "FlowFin Three Improvements"). Shown at the top of Home. One-offs in (5'000+) are left out.
// ─── statements status (22.12.2026): how far each account's statements reach, gaps, and the next upload ───
// The monthly import runs on the 11th, after the pay period closes on the 9th; the reminder on your phone is the 10th.
function stmtStatus() {
  var t = today(), rows = [];
  ['joint', 'personal'].forEach(function (a) {
    var all = DATA[ACCTS[a].table] || []; if (!all.length) return;
    var dd = dedupeBank(all), bank = dd.filter(function (r) { return r.kind !== 'ccard'; });
    if (!bank.length) return;
    var ds = bank.map(function (r) { return String(r.date).slice(0, 10); }).sort(), have = {}, gaps = [];
    ds.forEach(function (d) { have[d.slice(0, 7)] = 1; });
    for (var m = new Date(+ds[0].slice(0, 4), +ds[0].slice(5, 7) - 1, 1), end = pd(ds[ds.length - 1]); m <= end; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) {
      var k = ymd(m).slice(0, 7); if (!have[k]) gaps.push(m);
    }
    // complete from the month after the last gap; anything older is a few early lines, said apart
    var from = gaps.length ? new Date(gaps[gaps.length - 1].getFullYear(), gaps[gaps.length - 1].getMonth() + 1, 1) : pd(ds[0]);
    var early = gaps.length ? ds.filter(function (d) { return d < ymd(from); }) : [];
    rows.push({ a:a, name:ACCTS[a].name, acct:cfg(a).account || '', first:pd(ds[0]), from:from, early:early.length, earlyFrom:early.length ? pd(early[0]) : null, earlyTo:early.length ? pd(early[early.length - 1]) : null, last:pd(ds[ds.length - 1]), gaps:gaps, dropped:all.length - dd.length });
  });
  var cc = txs().filter(function (tx) { return tx.account === 'credit_card' && tx.date && pd(tx.date) <= t; }).map(function (tx) { return String(tx.date).slice(0, 10); }).sort();
  var card = null;
  if ((DATA.PersonalTx || []).length) {
    var P = withAcct('personal', model), yr = addDays(t, -365);
    var bills = P.L.filter(function (x) { return isCardBill(x.r) && x.d >= yr; });
    card = { n:Object.keys(P.CS.by).length, bills:bills.length, itemised:bills.filter(function (x) { return P.CS.bill[x.r.id]; }).length };
  }
  var nx = t.getDate() <= 10 ? new Date(t.getFullYear(), t.getMonth(), 10) : new Date(t.getFullYear(), t.getMonth() + 1, 10);
  var due9 = new Date(t.getFullYear(), t.getMonth(), 9);
  rows.forEach(function (r) { r.due = t.getDate() >= 10 && r.last < due9; });
  return { rows:rows, ccLast:cc.length ? pd(cc[cc.length - 1]) : null, card:card, next:nx, upTo:new Date(nx.getFullYear(), nx.getMonth(), 9), due9:due9 };
}
function stmtHTML() {
  var S = stmtStatus(); if (!S.rows.length) return '';
  var mon = function (d) { return d.toLocaleDateString('en-GB', { month:'short', year:'numeric' }); };
  var h = '<section class="card st-card" id="jtstmt"><h3>Statements<span class="r">for the import on the 11th</span></h3>';
  S.rows.forEach(function (r) {
    var notes = ['Complete from ' + mon(r.from)];
    if (r.early) notes.push('plus ' + r.early + ' earlier line' + (r.early === 1 ? '' : 's') + ' from ' + mon(r.earlyFrom) + (mon(r.earlyTo) !== mon(r.earlyFrom) ? '–' + mon(r.earlyTo) : ''));
    if (r.dropped) notes.push(r.dropped + ' copies from importing the same months twice (PDF and CSV) counted once');
    h += '<div class="st-row"><b>' + esc(r.name) + (r.acct ? ' · UBS ' + esc(r.acct) : '') + '</b><span class="num' + (r.due ? ' neg' : '') + '">to ' + dm(r.last) + '</span><small>' + notes.join(' · ') + '</small></div>';
  });
  if (S.ccLast) h += '<div class="st-row"><b>Credit card · in FlowFin</b><span class="num">to ' + dm(S.ccLast) + '</span><small>' +
    (S.card ? 'Card statement PDFs: ' + S.card.n + ' in · ' + S.card.bills + ' card bill' + (S.card.bills === 1 ? '' : 's') + ' paid in the last 12 months' + (S.card.bills - S.card.itemised > 0 ? ' <span class="pill neg">' + (S.card.bills - S.card.itemised) + ' not itemised</span>' : '') : 'Your card lines as you log them') + '</small></div>';
  var wd = S.next.toLocaleDateString('en-GB', { weekday:'short' });
  h += '<div class="st-next">Next upload: <b>' + wd + ' ' + S.next.getDate() + ' ' + S.next.toLocaleDateString('en-GB', { month:'short' }) + '</b>. The pay period closes on ' + dm(S.upTo) + ', so download ' + (S.rows.length > 1 ? 'both accounts' : 'the account') + ' up to the ' + S.upTo.getDate() + 'th. The import runs on the 11th at 07:40.</div></section>';
  return h;
}
// Home, from the 10th until the files are in: one line
function stmtDueLine() {
  if (!(DATA.JointTx || []).length && !(DATA.PersonalTx || []).length) return '';
  var S = stmtStatus(), due = S.rows.filter(function (r) { return r.due; }); if (!due.length) return '';
  return '<p class="st-due">Statements due: ' + due.map(function (r) { return r.a; }).join(' and ') + ' to ' + dm(S.due9) + ' not in yet · <button class="navlink" data-nav="joint">Upload</button></p>';
}
function withAcct(a, fn) { var prev = UI.jtAcct; UI.jtAcct = a; try { return fn(); } finally { UI.jtAcct = prev; } }
var HH_MEMO = { k:null, v:null };
function householdModel() {   // remembered until the data behind it changes: Home redraws often
  var k = [(DATA.JointTx || []).length, (DATA.PersonalTx || []).length, (DATA.AssetSnapshot || []).length, setting('joint_cfg', '').length, setting('personal_cfg', '').length, setting('joint_over', '').length, ymd(today())].join('|');
  if (HH_MEMO.k === k) return HH_MEMO.v;
  HH_MEMO = { k:k, v:householdCalc() }; return HH_MEMO.v;
}
function householdCalc() {
  if (!(DATA.JointTx || []).length) return null;
  var J = withAcct('joint', function () { return balModel(model()); }), P = (DATA.PersonalTx || []).length ? withAcct('personal', function () { return balModel(model()); }) : null;
  var jm = {}, pm = {}; J.H.forEach(function (h) { jm[h.k] = h.tot; }); if (P) P.H.forEach(function (h) { pm[h.k] = h.tot; });
  var ks = Object.keys(jm).filter(function (k) { return !P || pm[k] !== undefined; }).sort(), out = [];
  for (var i = 1; i < ks.length; i++) {
    var k = ks[i], pk = ks[i - 1]; if (addMon(pk, 1) !== k) continue;
    var v = jm[k] - jm[pk] + (P ? pm[k] - pm[pk] : 0) - (J.oneoff[k] || 0) - (P ? P.oneoff[k] || 0 : 0);
    out.push({ k:k, v:v });
  }
  return out.length >= 3 ? { M:out, withPersonal:!!P, savings:J.se ? J.se.name : '', dc:J.dc ? J.dc.perMonth : 0 } : null;
}
function householdHTML() {
  var H = householdModel(); if (!H) return '';
  var Pl = planCfg(), target = null, ty = null;
  if (Pl && (Pl.steps || []).length) {   // the plan's year: last year's change plus the steps, spread over twelve months
    var steps = Pl.steps.reduce(function (s, x) { return s + (x.from === 'daycare' ? Math.round(H.dc * 12 / 50) * 50 : (+x.v || 0)); }, 0);
    var y0 = String(today().getFullYear() - 1), base = H.M.filter(function (x) { return x.k.slice(0, 4) === y0; }).reduce(function (s, x) { return s + x.v; }, 0);
    target = (base + steps) / 12; ty = Pl.year || today().getFullYear() + 1;
  }
  var last = H.M[H.M.length - 1], yr = String(today().getFullYear()), thisY = H.M.filter(function (x) { return x.k.slice(0, 4) === yr; });
  if (!thisY.length && H.M.length) { yr = String(+yr - 1); thisY = H.M.filter(function (x) { return x.k.slice(0, 4) === yr; }); }   // early January: last year until the new one has a month (8.12.2026)
  var avgY = thisY.length ? thisY.reduce(function (s, x) { return s + x.v; }, 0) / thisY.length : 0;
  var byY = {}; H.M.forEach(function (x) { byY[x.k.slice(0, 4)] = (byY[x.k.slice(0, 4)] || 0) + x.v; });
  var past = Object.keys(byY).filter(function (y) { return y !== yr; }).sort();
  // chart
  var W = Math.max(330, Math.min(1080, (window.innerWidth || 900) - 56)), Ht = 230, ml = 44, mb = 20, mt = 14, extra = target !== null ? 12 : 0, n = H.M.length + extra, bw = (W - ml) / n;
  var vals = H.M.map(function (x) { return x.v; }).concat(target !== null ? [target] : []), mx = Math.max.apply(null, vals.concat([1000])), mn = Math.min.apply(null, vals.concat([0]));
  var st = [1000, 2000, 5000, 10000, 20000].filter(function (s) { return (mx - mn) / s <= 8; })[0] || 50000, hi = Math.ceil(mx * 1.1 / st) * st, lo = Math.floor(mn * 1.05 / st) * st;
  var y = function (v) { return mt + (1 - (v - lo) / (hi - lo)) * (Ht - mt - mb); }, o = '';
  for (var t = lo; t <= hi; t += st) o += '<line x1="' + ml + '" x2="' + W + '" y1="' + y(t).toFixed(1) + '" y2="' + y(t).toFixed(1) + '" stroke="' + (t === 0 ? 'var(--ink)' : 'var(--rule)') + '"/><text x="' + (ml - 5) + '" y="' + (y(t) + 4).toFixed(1) + '" text-anchor="end">' + (t ? fkk(t) : 0) + '</text>';
  H.M.forEach(function (x, i) {
    var bx = ml + i * bw + bw * 0.15, w = Math.max(1, bw * 0.7), c = x.v >= 0 ? 'var(--good)' : 'var(--signal)';
    o += '<rect x="' + bx.toFixed(1) + '" y="' + Math.min(y(x.v), y(0)).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + Math.max(0.5, Math.abs(y(x.v) - y(0))).toFixed(1) + '" fill="' + c + '" fill-opacity=".55" stroke="' + c + '" stroke-opacity=".7" stroke-width=".75"><title>' + esc(mLab(x.k, true) + ': ' + (x.v >= 0 ? '+' : '−') + chf0(Math.abs(x.v))) + '</title></rect>';
    if (i === 0 || x.k.slice(5) === '01') o += '<text x="' + bx.toFixed(1) + '" y="' + (Ht - 4) + '">' + x.k.slice(0, 4) + '</text>';
  });
  if (target !== null) { var x0 = ml + H.M.length * bw; o += '<line x1="' + x0.toFixed(1) + '" x2="' + W + '" y1="' + y(target).toFixed(1) + '" y2="' + y(target).toFixed(1) + '" stroke="var(--good)" stroke-width="2" stroke-dasharray="6 3"/><text x="' + (W - 2) + '" y="' + (y(target) - 6).toFixed(1) + '" text-anchor="end" fill="var(--good)">' + ty + ' plan ' + (target >= 0 ? '+' : '−') + chf0(Math.abs(target)) + '</text><text x="' + (x0 + 4).toFixed(1) + '" y="' + (Ht - 4) + '">' + ty + '</text>'; }
  var sg = function (v) { return (v >= 0 ? '+' : '−') + chf0(Math.abs(v)); };
  var hfnd = thisY.length ? yr + ': ' + sg(byY[yr]) + (String(today().getFullYear()) === yr ? ' so far' : '') + (target !== null ? '; the ' + ty + ' plan asks ' + sg(target) + ' a month' : '') : 'Household: saved each month';
  return '<section class="card hh-card" data-fid="household-saved"><h3>' + hfnd + '<small class="ctl">Household: saved each month</small><span class="r">joint account · ' + esc(H.savings || 'joint savings') + (H.withPersonal ? ' · your account' : '') + '</span></h3>' +
    '<p class="jt-find">' + past.map(function (y) { return y + ' <b class="num ' + (byY[y] < 0 ? 'neg' : 'pos') + '">' + sg(byY[y]) + '</b>'; }).join(', ') + (thisY.length ? ', ' + yr + (String(today().getFullYear()) === yr ? ' so far' : '') + ' <b class="num ' + (byY[yr] < 0 ? 'neg' : 'pos') + '">' + sg(byY[yr]) + '</b>' : '') + '.' + (target !== null ? ' The ' + ty + ' plan asks for about <b class="num pos">' + sg(target) + '</b> a month.' : '') + '</p>' +
    '<div class="wo-hero"><div><b class="num ' + (last.v < 0 ? 'neg' : 'pos') + '">' + sg(last.v) + '</b><span>saved in ' + esc(mLab(last.k, true)) + '</span></div>' +
      '<div><b class="num ' + (avgY < 0 ? 'neg' : 'pos') + '">' + sg(avgY) + '</b><span>a month on average in ' + yr + ' (' + thisY.length + ' months)</span></div>' +
      (target !== null ? '<div><b class="num pos">' + sg(target) + '</b><span>a month in the ' + ty + ' plan</span></div>' : '<div></div>') +
      (String(today().getFullYear()) === yr ? '<div><b class="num">≈ ' + sg(Math.round(avgY * 12 / 100) * 100) + '</b><span>' + yr + ' at this pace</span></div>' : '<div><b class="num ' + (byY[yr] < 0 ? 'neg' : 'pos') + '">' + sg(byY[yr]) + '</b><span>' + yr + ' in total</span></div>') + '</div>' +
    '<svg class="jt-chart" viewBox="0 0 ' + W + ' ' + Ht + '" role="img" aria-label="Household saved each month"><g font-family="IBM Plex Mono,monospace" font-size="11" fill="var(--muted)">' + o + '</g></svg>' +
    '<p class="soon">Saved = how much these accounts grew in the month; payments in of 5’000 or more from elsewhere are left out as one-offs. A month without a statement is skipped.</p></section>';
}

// ─── over time: one line per big group, every joint month since the account's first line (4.12.2026) ───
// Replaces the six-bar "Month by month". Months with no statements break the lines instead of bridging them.
var LINE_COL = ['var(--ink)', 'var(--s2)', 'var(--signal)', 'var(--good)', 'var(--s3)'];
function topGroups(M) {
  if (acct() === ACCTS.joint) return ['Kids', 'Home', 'Health', 'Food', 'Car'];
  var by = {}; M.L.forEach(function (x) { if (x.t === 'spend' && x.g !== 'To check') by[x.g] = (by[x.g] || 0) - x.a; });
  return Object.keys(by).sort(function (a, b) { return by[b] - by[a]; }).slice(0, 5);
}
function mIdx(k) { return +k.slice(0, 4) * 12 + +k.slice(5) - 1; }
function overTimeHTML(M) {
  // whole months only: not the one still running, nor a first or last month the statements only partly cover
  // ...and not one that statements cover only partly next to a gap: it needs lines in its first and its last ten days (4.12.2026)
  var times = M.L.map(function (x) { return +x.d; }).sort(function (p, q) { return p - q; });
  var anyIn = function (a0, a1) { var lo = 0, hi = times.length; while (lo < hi) { var mid = (lo + hi) >> 1; if (times[mid] < +a0) lo = mid + 1; else hi = mid; } return lo < times.length && times[lo] <= +a1; };
  var cyHas = {}; M.L.forEach(function (x) { cyHas[x.cy] = 1; });
  var nb = function (k, n) { var y = +k.slice(0, 4), m = +k.slice(5) - 1 + n; var d = new Date(y, m, 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
  var edge = function (k) { return !cyHas[nb(k, -1)] || !cyHas[nb(k, 1)]; };   // next to a gap (or the very first month)
  var lastD = M.last.d, ks = M.keys.filter(function (k) { var rg = cycleRange(k, M.start); return rg.from >= addDays(M.first, -3) && rg.to <= addDays(lastD, 3) && k !== M.nowKey && (!edge(k) || (anyIn(rg.from, addDays(rg.from, 10)) && anyIn(addDays(rg.to, -10), addDays(rg.to, 1)))); }); if (ks.length < 2) return '';
  var top = topGroups(M), names = top.concat(['Other']), sm = UI.jtSmooth === 1 ? 1 : 3, rng = UI.jtRange || 0, only = names.indexOf(UI.jtOnly) > -1 ? UI.jtOnly : null;
  var col = function (g) { var i = top.indexOf(g); return i > -1 ? LINE_COL[i] : 'var(--s4)'; };
  var spent = {}; M.L.forEach(function (x) { if (x.t !== 'spend' || x.s === 'Card fraud') return; var g = top.indexOf(x.g) > -1 ? x.g : 'Other'; var o = spent[x.cy] = spent[x.cy] || {}; o[g] = (o[g] || 0) - x.a; });
  var last = mIdx(ks[ks.length - 1]), first = mIdx(ks[0]), from = rng ? Math.max(first, last - rng + 1) : first, have = {};
  ks.forEach(function (k) { have[mIdx(k)] = k; });
  while (from < last && !have[from]) from++;   // a range that starts in a gap starts at the first month with statements
  var series = function (g) {   // [{i, v, k}] per joint month; a 3-month average needs all three months present
    var pts = [];
    for (var i = first; i <= last; i++) {
      if (!have[i]) continue;
      var w = [0, 1, 2].slice(0, sm).map(function (b) { return have[i - b]; });
      if (w.some(function (k) { return !k; })) continue;
      pts.push({ i:i, k:have[i], v:w.reduce(function (s, k) { return s + ((spent[k] || {})[g] || 0); }, 0) / sm });
    }
    return pts.filter(function (p) { return p.i >= from; });
  };
  var stack = UI.jtOtMode === 'stack';
  if (stack) only = null;
  var shown = (only ? [only] : names).map(function (g) { return { g:g, p:series(g) }; });
  // stacked: a year of projected spending after the last month (4.12.2026)
  var PJ = null;
  if (stack && shown[0].p.length) {
    var tots = []; for (var j = last; j >= first && tots.length < 12; j--) if (have[j]) tots.push(names.reduce(function (s, g) { return s + ((spent[have[j]] || {})[g] || 0); }, 0));
    var pav = tots.reduce(function (s, v) { return s + v; }, 0) / tots.length, psd = Math.sqrt(tots.reduce(function (s, v) { return s + Math.pow(v - pav, 2); }, 0) / tots.length);
    var dcx = acct() === ACCTS.joint ? fixedList(M).filter(function (x) { return x.s === 'Daycare' && !x.stopped; })[0] : null, kf = kgFrom(), PP = [];
    for (var pi = 1; pi <= 12; pi++) { var pk = monthKey(new Date(Math.floor((last + pi) / 12), (last + pi) % 12, 1)); PP.push({ i:last + pi, k:pk, mid:pav, lo:Math.max(0, pav - psd * 0.8), hi:pav + psd * 0.8, alt:dcx ? pav - (pk >= kf ? dcx.perMonth : 0) : null }); }
    PJ = { P:PP, avg:pav, sd:psd, n:tots.length, dc:dcx };
  }
  var stackTot = function (n) { return shown.reduce(function (s, x) { return s + (x.p[n] ? x.p[n].v : 0); }, 0); };
  var mx = stack ? Math.max.apply(null, [1000].concat(shown[0].p.map(function (p, n) { return stackTot(n); }), PJ ? PJ.P.map(function (p) { return p.hi; }) : []))
    : Math.max.apply(null, [1000].concat(shown.map(function (s) { return Math.max.apply(null, [0].concat(s.p.map(function (p) { return p.v; }))); })));
  var topV = Math.ceil(mx / 1000) * 1000, W = Math.max(330, Math.min(1080, (window.innerWidth || 900) - 56)), narrow = W < 560, H = narrow ? 260 : 320;
  var ml = 40, mr = stack ? (narrow ? 64 : 80) : narrow ? 132 : 156, mt = 12, mb = 26;   // stacked: names go in a key above, the margin holds the projection's end values
  var xEnd = PJ ? last + 12 : last;
  var X = function (i) { return ml + (i - from) / Math.max(1, xEnd - from) * (W - ml - mr); }, Y = function (v) { return mt + (1 - v / topV) * (H - mt - mb); };
  var o = '';
  // the stretches with no statements, shaded
  var gapStart = null;
  for (var i = from; i <= last + 1; i++) {
    if (i <= last && !have[i]) { if (gapStart === null) gapStart = i; }
    else if (gapStart !== null) { if (i - gapStart >= 2) o += '<rect x="' + X(gapStart - 0.5).toFixed(1) + '" y="' + mt + '" width="' + (X(i - 0.5) - X(gapStart - 0.5)).toFixed(1) + '" height="' + (H - mt - mb) + '" fill="var(--cal1)"/><text x="' + (X(gapStart - 0.5) + 6).toFixed(1) + '" y="' + (mt + 14) + '">no statements</text>'; gapStart = null; }
  }
  var step = topV > 6000 ? 2000 : 1000;
  for (var t = 0; t <= topV; t += step) o += '<line x1="' + ml + '" x2="' + (W - mr) + '" y1="' + Y(t).toFixed(1) + '" y2="' + Y(t).toFixed(1) + '" stroke="var(--rule)"/><text x="' + (ml - 6) + '" y="' + (Y(t) + 4).toFixed(1) + '" text-anchor="end">' + (t ? t / 1000 + 'k' : '0') + '</text>';
  var yrs = []; for (var yy = Math.floor(from / 12); yy <= Math.floor(xEnd / 12); yy++) if (yy * 12 >= from) yrs.push(yy);
  if (yrs.length < 2) yrs = [];
  else if (from % 12 && X(yrs[0] * 12) - X(from) > 60) o += '<text x="' + X(from).toFixed(1) + '" y="' + (H - 6) + '">' + MN[from % 12] + ' ' + String(Math.floor(from / 12)).slice(2) + '</text>';
  yrs.forEach(function (yy) { o += '<text x="' + X(yy * 12).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle">' + (narrow ? '’' + String(yy).slice(2) : yy) + '</text>'; });
  if (!yrs.length) [from, last].forEach(function (i) { o += '<text x="' + X(i).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="' + (i === from ? 'start' : 'end') + '">' + MN[i % 12] + ' ' + String(Math.floor(i / 12)).slice(2) + '</text>'; });
  var ends = [];
  if (stack) {
    // bands bottom-up in the legend order, broken where months are missing
    var segs = [], cur = [];
    shown[0].p.forEach(function (p, n) { if (cur.length && p.i - shown[0].p[cur[cur.length - 1]].i !== 1) { segs.push(cur); cur = []; } cur.push(n); }); if (cur.length) segs.push(cur);
    var base = shown[0].p.map(function () { return 0; });
    shown.forEach(function (s) {
      var up = base.map(function (b, n) { return b + (s.p[n] ? s.p[n].v : 0); });
      segs.forEach(function (sg) { o += '<polygon points="' + sg.map(function (n) { return X(s.p[n].i).toFixed(1) + ',' + Y(up[n]).toFixed(1); }).concat(sg.slice().reverse().map(function (n) { return X(s.p[n].i).toFixed(1) + ',' + Y(base[n]).toFixed(1); })).join(' ') + '" fill="' + col(s.g) + '" fill-opacity="' + (s.g === 'Other' ? '.28' : '.5') + '" stroke="' + col(s.g) + '" stroke-opacity=".7" stroke-width=".75"/>'; });
      var ln = shown[0].p.length - 1; if (ln >= 0) ends.push({ g:s.g, v:s.p[ln].v, x:X(s.p[ln].i), y:Y((base[ln] + up[ln]) / 2) });
      base = up;
    });
    segs.forEach(function (sg) { o += '<polyline points="' + sg.map(function (n) { return X(shown[0].p[n].i).toFixed(1) + ',' + Y(base[n]).toFixed(1); }).join(' ') + '" fill="none" stroke="var(--ink)" stroke-width="1.8"/>'; });
    shown[0].p.forEach(function (p, n) { o += '<circle cx="' + X(p.i).toFixed(1) + '" cy="' + Y(base[n]).toFixed(1) + '" r="2.5" fill="var(--ink)"><title>' + esc(cycleName(p.k) + ' · ' + chf0(base[n]) + ' spent') + '</title></circle>'; });
    if (PJ) {
      var ln2 = shown[0].p.length - 1, sx = X(shown[0].p[ln2].i), sy = Y(base[ln2]), P0 = PJ.P;
      o += '<line x1="' + sx.toFixed(1) + '" x2="' + sx.toFixed(1) + '" y1="' + mt + '" y2="' + (H - mb) + '" stroke="var(--ink)"/><text x="' + (sx + 4).toFixed(1) + '" y="' + (mt + 10) + '" fill="var(--ink)">today</text>';
      o += '<polygon points="' + [sx.toFixed(1) + ',' + sy.toFixed(1)].concat(P0.map(function (p) { return X(p.i).toFixed(1) + ',' + Y(p.hi).toFixed(1); }), P0.slice().reverse().map(function (p) { return X(p.i).toFixed(1) + ',' + Y(p.lo).toFixed(1); })).join(' ') + '" fill="var(--ink)" opacity=".1"/>';
      o += '<polyline points="' + [sx.toFixed(1) + ',' + sy.toFixed(1)].concat(P0.map(function (p) { return X(p.i).toFixed(1) + ',' + Y(p.mid).toFixed(1); })).join(' ') + '" fill="none" stroke="var(--ink)" stroke-width="2" stroke-dasharray="6 3"/>';
      if (PJ.dc) o += '<polyline points="' + [sx.toFixed(1) + ',' + sy.toFixed(1)].concat(P0.map(function (p) { return X(p.i).toFixed(1) + ',' + Y(p.alt).toFixed(1); })).join(' ') + '" fill="none" stroke="var(--good)" stroke-width="2" stroke-dasharray="6 3"/>';
    }
  } else
  shown.forEach(function (s) {
    var d = '', prev = null;
    s.p.forEach(function (p) { d += (prev !== null && p.i - prev === 1 ? 'L' : 'M') + X(p.i).toFixed(1) + ',' + Y(p.v).toFixed(1); prev = p.i; });
    o += '<path d="' + d + '" fill="none" stroke="' + col(s.g) + '" stroke-width="' + (s.g === 'Other' ? 1.5 : 2.25) + '"' + (s.g === 'Other' ? ' stroke-dasharray="4 3"' : '') + ' stroke-linejoin="round"/>';
    s.p.forEach(function (p, n) { var end = n === s.p.length - 1; if (sm === 1 || end) o += '<circle cx="' + X(p.i).toFixed(1) + '" cy="' + Y(p.v).toFixed(1) + '" r="' + (end ? 3.5 : 2) + '" fill="' + col(s.g) + '"><title>' + esc(s.g + ' · ' + cycleName(p.k) + ' · ' + chf0(p.v)) + '</title></circle>'; });
    if (s.p.length) { var e = s.p[s.p.length - 1]; ends.push({ g:s.g, v:e.v, x:X(e.i), y:Y(e.v) }); }
  });
  if (stack && PJ) {   // the projection's end values, so the dashed lines can't be read as one of the groups
    var pe = PJ.P[PJ.P.length - 1], ex = X(pe.i) + 6, my = Y(pe.mid), ay = PJ.dc ? Y(pe.alt) : null;
    o += '<text x="' + ex.toFixed(1) + '" y="' + (my + 4).toFixed(1) + '" fill="var(--ink)">≈ ' + chf0(Math.round(pe.mid / 100) * 100) + '</text>';
    if (PJ.dc) o += '<text x="' + ex.toFixed(1) + '" y="' + (Math.max(ay + 4, my + 18)).toFixed(1) + '" fill="var(--good)">≈ ' + chf0(Math.round(pe.alt / 100) * 100) + '</text>';
  }
  if (stack) ends = [];
  ends.sort(function (a, b) { return a.y - b.y; }); var py = -99;
  ends.forEach(function (e) { e.ly = Math.max(e.y + 4, py + 15); py = e.ly; });
  var floor = H - mb + 4; for (var q = ends.length - 1; q >= 0; q--) { floor = Math.min(ends[q].ly, floor); ends[q].ly = floor; floor -= 15; }   // keep the stack inside the chart
  ends.forEach(function (e) { var ly = e.ly;
    o += '<line x1="' + (e.x + 5).toFixed(1) + '" x2="' + (W - mr + 8) + '" y1="' + e.y.toFixed(1) + '" y2="' + (ly - 4).toFixed(1) + '" stroke="' + col(e.g) + '" stroke-width=".75"/>' +
      '<text class="jt-ol" x="' + (W - mr + 12) + '" y="' + ly.toFixed(1) + '" data-act="jtonly" data-v="' + esc(e.g) + '"><tspan font-weight="600" font-family="Archivo,sans-serif" fill="var(--ink)">' + esc(e.g === 'Other' ? (narrow ? 'Other' : 'Everything else') : e.g) + '</tspan> ' + chf0(e.v) + '</text>'; });
  var seg = function (act, cur, opts) { return '<span class="seg2" role="radiogroup">' + opts.map(function (x) { return '<button role="radio" aria-checked="' + (x[0] === cur) + '" class="' + (x[0] === cur ? 'on' : '') + '" data-act="' + act + '" data-v="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</span>'; };
  return '<section class="card jt-card"><h3>Over time<span class="r">spent only, not savings or paybacks</span></h3>' +
    '<div class="jt-octl">' + seg('jtotmode', stack ? 'stack' : 'lines', [['lines', 'Lines'], ['stack', 'Stacked']]) + seg('jtsmooth', sm, [[3, '3-month average'], [1, 'Each month']]) + seg('jtrange', rng, [[12, '1 yr'], [36, '3 yrs'], [0, 'All']]) + '</div>' +
    (stack ? '<div class="wo-keys jt-skeys">' + shown.slice().reverse().map(function (s) { var lp = s.p[s.p.length - 1]; return '<span><i style="background:' + col(s.g) + ';opacity:' + (s.g === 'Other' ? '.4' : '.65') + '"></i>' + esc(s.g === 'Other' ? 'Everything else' : s.g) + (lp ? ' <b class="num">' + chf0(lp.v) + '</b>' : '') + '</span>'; }).join('') + '</div>' : '') +
    (stack && PJ ? '<div class="wo-keys"><span><svg width="22" height="10" aria-hidden="true"><rect width="22" height="10" fill="var(--ink)" opacity=".12"/><line x1="0" x2="22" y1="5" y2="5" stroke="var(--ink)" stroke-width="1.6" stroke-dasharray="6 3"/></svg>Next 12 months · likely range</span>' +
      (PJ.dc ? '<span><svg width="22" height="10" aria-hidden="true"><line x1="0" x2="22" y1="5" y2="5" stroke="var(--good)" stroke-width="2" stroke-dasharray="6 3"/></svg>Without ' + esc(PJ.dc.name) + ' from ' + esc(mLab(kgFrom(), true)) + '</span>' : '') + '</div>' : '') +
    '<svg class="jt-chart jt-over" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Spending by group, ' + esc(cycleName(have[from]) + ' to ' + cycleName(have[last])) + '"><g font-family="IBM Plex Mono,monospace" font-size="12" fill="var(--muted)">' + o + '</g></svg>' +
    (stack && PJ ? '<p class="soon">Stacked: the bands add up to everything spent in a ' + esc(ACCTS[UI.jtAcct || 'joint'].month) + '. The projection keeps the average of the last ' + PJ.n + ' months, ' + chf0(PJ.avg) + ' a month, with a likely range of ± ' + chf0(PJ.sd * 0.8) + (PJ.dc ? '; the green line drops ' + esc(PJ.dc.name) + ' (' + chf0(PJ.dc.perMonth) + ') from ' + esc(mLab(kgFrom(), true)) + ' (change the month in Joint money over time, below)' : '') + '.</p>' :
    '<p class="soon">' + (only ? 'Showing ' + esc(only === 'Other' ? 'everything else' : only) + ' only: tap its name again to show all. ' : 'Tap a name to show that line alone. ') + (sm === 3 ? 'Each point averages that ' + ACCTS[UI.jtAcct || 'joint'].month + ' and the two before it.' : 'Each point is one ' + ACCTS[UI.jtAcct || 'joint'].month + '.') + '</p>') + '</section>';
}

// ─── years: every group per calendar year, against the year before (4.12.2026) ───
function yearsHTML(M) {
  var first = M.L[M.L.length - 1].d, lastD = M.L[0].d, by = {}, yrs = [], net = {};
  M.L.forEach(function (x) {
    var y = x.d.getFullYear(); if (yrs.indexOf(y) < 0) yrs.push(y);
    if (x.t === 'spend' && x.s !== 'Card fraud') { var o = by[x.g] = by[x.g] || {}; o[y] = (o[y] || 0) - x.a; }
    if (x.s === 'To joint savings' || x.s === 'From joint savings') net[y] = (net[y] || 0) - x.a;
  });
  yrs.sort();
  // months each year covers, so a part year can be compared at the same pace
  // months that have lines; the first and the latest month count only for the days they cover
  var mons = {}; M.L.forEach(function (x) { mons[x.d.getFullYear()] = mons[x.d.getFullYear()] || {}; mons[x.d.getFullYear()][x.d.getMonth()] = 1; });
  var dim = function (y, m) { return new Date(y, m + 1, 0).getDate(); };
  var span = function (y) {
    var ms = Object.keys(mons[y] || {}).map(Number).sort(function (p, q) { return p - q; }), n = ms.length;
    if (y === lastD.getFullYear() && ms.indexOf(lastD.getMonth()) > -1) n -= 1 - lastD.getDate() / dim(y, lastD.getMonth());
    if (y === first.getFullYear() && ms.indexOf(first.getMonth()) > -1) n -= (first.getDate() - 1) / dim(y, first.getMonth());
    return { a:ms[0], b:ms[ms.length - 1], n:Math.max(0.1, n), full:ms.length === 12 && n > 11.9 };
  };
  var lab = function (y) { var s = span(y); if (s.full) return String(y); return y + '<small>' + (y === lastD.getFullYear() && s.a === 0 ? 'to ' + dm(lastD) : MN[s.a] + (s.a !== s.b ? '–' + MN[s.b] : '')) + '</small>'; };
  var pace = function (y, v) { return v / span(y).n * 12; };
  var groups = Object.keys(by).sort(function (a, b) { var t = function (g) { return yrs.reduce(function (s, y) { return s + (by[g][y] || 0); }, 0); }; return t(b) - t(a); });
  var big = Math.max.apply(null, [1].concat(groups.map(function (g) { return Math.max.apply(null, yrs.map(function (y) { return by[g][y] || 0; })); })));
  var open = UI.jtYOpen || {}, cell = function (y, k, v, pv) {
    var ch = '';
    if (k > 0 && yrs[k - 1] === y - 1 && span(y - 1).n >= 6 && pv > 0) { var p = (pace(y, v) - pace(y - 1, pv)) / pace(y - 1, pv) * 100; if (Math.abs(p) >= 5) ch = '<small class="' + (p > 0 ? 'jt-up' : 'jt-dn') + '">' + (p > 0 ? '▲ ' : '▼ ') + Math.round(Math.abs(p)) + '%</small>'; }
    return '<td class="r num' + (k === 0 && yrs.length > 3 ? ' jt-y0' : '') + '">' + (v ? chf0(v) : '–') + (ch || '<small>&nbsp;</small>') + '</td>';
  };
  var row = function (name, vals, cls, act) { return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td>' + name + '</td>' + yrs.map(function (y, k) { return cell(y, k, vals[y] || 0, k ? vals[yrs[k - 1]] || 0 : 0); }).join('') + '</tr>'; };
  var subsBy = {}; M.L.forEach(function (x) { if (x.t === 'spend' && x.s !== 'Card fraud') { var g = subsBy[x.g] = subsBy[x.g] || {}, s = g[x.s] = g[x.s] || {}; s[x.d.getFullYear()] = (s[x.d.getFullYear()] || 0) - x.a; } });
  var body = groups.map(function (g) {
    var gmax = Math.max.apply(null, yrs.map(function (y) { return by[g][y] || 0; }));
    var h = row('<button class="jt-yg" data-act="jtyg" data-v="' + esc(g) + '" aria-expanded="' + !!open[g] + '">' + esc(g) + '</button><i class="jt-yb" style="width:' + Math.max(2, gmax / big * 100).toFixed(1) + '%"></i>', by[g]);
    if (open[g]) h += Object.keys(subsBy[g] || {}).sort(function (a, b) { var t = function (s) { return yrs.reduce(function (z, y) { return z + (subsBy[g][s][y] || 0); }, 0); }; return t(b) - t(a); }).map(function (s) { return row('<span class="jt-ys">' + esc(s) + '</span>', subsBy[g][s], 'jt-ysr'); }).join('');
    return h;
  }).join('');
  var tot = {}; yrs.forEach(function (y) { tot[y] = groups.reduce(function (s, g) { return s + (by[g][y] || 0); }, 0); });
  var isJ = acct() === ACCTS.joint;
  var savRow = isJ && Object.keys(net).length ? '<tr class="jt-ysav"><td>Into joint savings, net</td>' + yrs.map(function (y, k) { var v = net[y] || 0; return '<td class="r num' + (k === 0 && yrs.length > 3 ? ' jt-y0' : '') + '">' + (v ? (v > 0 ? '' : '−') + chf0(Math.abs(v)) : '–') + '<small>&nbsp;</small></td>'; }).join('') + '</tr>' : '';
  return '<section class="card jt-card"><h3>Years<span class="r">calendar years · CHF</span></h3><div class="tblwrap"><table class="tbl jt-years"><thead><tr><th>Group</th>' + yrs.map(function (y, k) { return '<th class="r' + (k === 0 && yrs.length > 3 ? ' jt-y0' : '') + '">' + lab(y) + '</th>'; }).join('') + '</tr></thead><tbody>' +
    body + row('Total spent', tot, 'sub') + savRow + '</tbody></table></div>' +
    '<p class="soon">Red: more than the year before; green: less. A part year is compared at the same pace (÷ months × 12); a year after a gap has no comparison. Tap a group to see its sub-groups.' + (isJ ? ' “Into joint savings, net” is what went to joint savings minus what came back to this account.' : '') + '</p></section>';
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
  var shown = all ? L : L.slice(0, 20);
  return '<section class="card jt-card" id="jtlist"><h3>Transactions<span class="r">' + (q ? 'all months · ' : esc(cycleName(key)) + ' · ') + L.length + ' line' + (L.length === 1 ? '' : 's') + '</span></h3>' +
    '<div class="jt-tools"><input id="jtq" type="search" placeholder="Search all months" value="' + esc(UI.jtQ || '') + '" aria-label="Search joint transactions">' +
    '<div class="jt-chips" role="radiogroup" aria-label="Filter">' + FILTERS.map(function (o) { return '<button role="radio" aria-checked="' + (f === o[0]) + '" class="chip' + (f === o[0] ? ' on' : '') + '" data-act="jtfilter" data-v="' + o[0] + '">' + esc(o[0] === 'partner' ? P + '’s card' : o[1]) + '</button>'; }).join('') + '</div></div>' +
    shown.map(function (x) {
      var r = x.r, own = cardOwner(r.card, C), how = x.cc ? 'credit card' + (/;\s*[A-Z]{3} [\d.']+/.test(r.detail || '') ? ' · ' + r.detail.match(/;\s*([A-Z]{3} [\d.']+)/)[1] : '') : r.card ? 'card ···' + cardKey(r.card) + (own ? ' · ' + (own === 'you' ? 'you' : own) : '') : ({ dd:'direct debit', order:'payment order', ebill:'eBill', standing:'standing order', credit:'incoming', refund:'card refund' }[r.kind] || 'bank');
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

// Settings › Import data: the UBS statement import for the joint or the personal account (moved from Household, 26.12.2026)
function ubsImportHTML() {
  var A = ACCTS[UI.jtAcct] || ACCTS.joint;
  return '<div class="card ubsimp"><h3>Statements from UBS<span class="r">joint and personal account</span></h3><span class="seg2 jt-acct" role="radiogroup" aria-label="Account">' +
    Object.keys(ACCTS).map(function (k) { var on = ACCTS[k] === A; return '<button role="radio" aria-checked="' + on + '" class="' + (on ? 'on' : '') + '" data-act="jtacct" data-v="' + k + '">' + ACCTS[k].name.replace(' account', '') + '</button>'; }).join('') +
    '</span>' + importHTML(model()) + '</div>';
}

function importHTML(M) {
  var P = UI.jtImport;
  return '<section class="card jt-card" id="jtimp"><h3>Import from UBS<span class="r">' + (M.L.length && M.first && M.last ? M.L.length + ' lines in · ' + dm(M.first) + String(M.first.getFullYear()).slice(2) + ' – ' + dm(M.last.d) + String(M.last.d.getFullYear()).slice(2) : 'PDF or Excel (CSV)') + '</span></h3>' +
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

// ─── credit card statements (approved 4.12.2026, mockup "FlowFin Three Improvements" #1) ───
// The card bill paid from your account is one lump; each UBS card statement splits it into the purchases behind it,
// and the bill it explains becomes a move so nothing counts twice.
var CCGROUPS = [['Food & eating out', function (x) { return x.g === 'Food'; }], ['Collectibles & hobbies', function (x) { return x.s === 'Hobbies & collectibles'; }],
  ['Subscriptions & apps', function (x) { return x.s === 'Subscriptions & apps'; }], ['Shopping', function (x) { return x.g === 'Shopping'; }], ['Travel', function (x) { return x.g === 'Travel'; }],
  ['Getting around', function (x) { return x.g === 'Getting around' || x.g === 'Car'; }], ['Sent by TWINT', function (x) { return x.s === 'Sent by TWINT'; }], ['Other', function () { return true; }]];
function ccGroup(x) { for (var i = 0; i < CCGROUPS.length; i++) if (CCGROUPS[i][1](x)) return CCGROUPS[i][0]; return 'Other'; }
// ─── subscriptions on the card (approved 8.12.2026, mockup "FlowFin Three More" #3) ───
// Repeat charges from the card statements, grouped by service, with a keep / cancel list. Your choices stay in Settings.
var SVC = [[/anthropic|claude/i, 'Anthropic'], [/openai|chatgpt/i, 'ChatGPT'], [/github/i, 'GitHub'], [/apify/i, 'Apify'], [/base44/i, 'Base44'], [/capcut/i, 'CapCut'],
  [/google ?one|google \*google one/i, 'Google One'], [/google/i, 'Google'], [/apple\.com|itunes/i, 'Apple'], [/patreon/i, 'Patreon'], [/spotify/i, 'Spotify'], [/netflix/i, 'Netflix'],
  [/adobe/i, 'Adobe'], [/microsoft|msft/i, 'Microsoft'], [/dropbox/i, 'Dropbox'], [/notion/i, 'Notion'], [/canva/i, 'Canva'], [/midjourney/i, 'Midjourney'], [/disney/i, 'Disney+'], [/youtube/i, 'YouTube']];
function svcOf(x) { var d = x.r.description || ''; for (var i = 0; i < SVC.length; i++) if (SVC[i][0].test(d)) return SVC[i][1]; return x.s === 'Subscriptions & apps' ? d.replace(/\b(paypal|sp)\s*\*?\s*/i, '').replace(/[\d*#].*$/, '').trim().split(/\s+/).slice(0, 2).join(' ') : ''; }
function subsChoice() { try { return JSON.parse(setting('subs_choice', '') || '{}'); } catch (e) { return {}; } }
function subsModel(M) {
  var by = {}, stm = Object.keys(M.CS.by).sort(), last = stm[stm.length - 1], prev = stm[stm.length - 2];
  M.L.forEach(function (x) {
    if (!x.cc || x.t === 'move') return; var k = svcOf(x); if (!k) return; var st = cardStmt(x.r);
    var S = by[k] || (by[k] = { k:k, per:{}, n:0, tot:0, fee:0 }); S.per[st] = (S.per[st] || 0) - x.a; S.n++; S.tot -= x.a;
    var f = String(x.r.detail || '').match(/fee (\d+\.\d\d)/); if (f) S.fee += +f[1]; else if (/;\s*[A-Z]{3} [\d']+\.\d\d/.test(x.r.detail || '')) S.fee -= x.a * 0.0175 / 1.0175;
  });
  var L = Object.keys(by).map(function (k) { var S = by[k], ms = Object.keys(S.per).length; S.month = S.tot / Math.max(1, stm.filter(function (m) { return m >= Object.keys(S.per).sort()[0]; }).length); S.last = S.per[last] || 0;
    S.nLast = M.L.filter(function (x) { return x.cc && svcOf(x) === k && cardStmt(x.r) === last; }).length; S.isNew = !!(prev && S.per[last] && !Object.keys(S.per).some(function (m) { return m < last; }) && stm.length > 1); S.ended = !!(prev && !S.per[last] && S.per[prev]); S.ms = ms; return S; })
    .sort(function (a, b) { return b.last - a.last || b.tot - a.tot; });
  return { L:L, last:last, n:stm.length };
}
function subsHTML(M) {
  var S = subsModel(M); if (!S.L.length) return '';
  var C = subsChoice(), cur = S.L.filter(function (x) { return x.last > 0; }), mTot = cur.reduce(function (a, x) { return a + x.last; }, 0), fees = cur.reduce(function (a, x) { return a + x.fee / Math.max(1, x.ms); }, 0);
  var yr = S.L.reduce(function (a, x) { return a + (x.ended ? 0 : x.month); }, 0) * 12, cut = S.L.filter(function (x) { return C[x.k] === 'cancel' && !x.ended; }).reduce(function (a, x) { return a + x.month; }, 0);
  var rows = S.L.map(function (x) {
    var ch = C[x.k] || '';
    return '<div class="jt-sub' + (x.ended ? ' ended' : '') + '"><span><b>' + esc(x.k) + '</b>' + (x.isNew ? ' <span class="jt-new">NEW</span>' : '') + (x.ended ? ' <span class="soon">ended</span>' : '') + (x.nLast > 2 ? ' <span class="soon">' + x.nLast + ' charges, billed by use</span>' : '') + '</span>' +
      '<span class="num">' + (x.nLast || '') + '</span><span class="num">' + (x.last ? fmtCHF.format(x.last) : '—') + '</span>' +
      (x.ended ? '<span></span>' : '<span class="seg2 jt-kc" role="radiogroup" aria-label="Keep ' + esc(x.k) + '?">' + [['keep', 'Keep'], ['cancel', 'Cancel']].map(function (o) {
        return '<button role="radio" aria-checked="' + (ch === o[0]) + '" class="' + (ch === o[0] ? 'on' : '') + '" data-act="subkc" data-k="' + esc(x.k) + '" data-v="' + o[0] + '">' + o[1] + '</button>'; }).join('') + '</span>') + '</div>';
  }).join('');
  var lastD = S.last ? pd(S.last).toLocaleDateString('en-GB', { month:'long' }) : '';
  return '<section class="card jt-card" id="jtsubs"><h3>Subscriptions &amp; apps on the card<span class="r">' + cur.length + ' services · ' + cur.reduce(function (a, x) { return a + x.nLast; }, 0) + ' charges on the ' + esc(lastD) + ' statement</span></h3>' +
    '<div class="jt-ktiles"><div><b class="num neg">' + chf0(mTot) + '</b><span>on the latest statement</span></div><div><b class="num">≈ ' + chf0(yr) + '</b><span>a year at this pace' + (S.n > 1 ? ' (' + S.n + ' statements)' : '') + '</span></div><div><b class="num">≈ ' + fmtCHF.format(fees) + '</b><span>a month of 1.75% foreign-currency surcharge</span></div></div>' +
    '<div class="jt-subs"><div class="jt-sub hd"><span>Service</span><span>×</span><span>CHF</span><span>Keep?</span></div>' + rows + '</div>' +
    (cut ? '<p class="jt-lead"><b>If you cancel what’s marked:</b> <span class="num pos">−' + chf0(cut) + ' a month, −' + chf0(cut * 12) + ' a year</span>.</p>' : '<p class="soon">Mark what you’d cancel to see what it saves.</p>') +
    '<p class="soon">Each new statement adds a month: a service seen for the first time is marked new, one that stops shows as ended. The names come from the card statements only.</p></section>';
}
function saveSubChoice(k, v) { var C = subsChoice(); if (C[k] === v) delete C[k]; else C[k] = v; return saveSetting('subs_choice', JSON.stringify(C)); }
function cardHTML(M) {
  var CS = M.CS, bills = M.L.filter(function (x) { return isCardBill(x.r); }), stm = Object.keys(CS.by).sort().reverse();
  if (!bills.length && !stm.length) return '';
  var y = today().getFullYear() - 1, yTot = -sum(bills, function (x) { return x.d.getFullYear() === y; });
  // card bills by month for the last three years: itemised (a statement is in) vs one lump
  var cur = monthKey(today()), ms = []; for (var i = 35; i >= 0; i--) ms.push(addMon(cur, -i));
  var firstBill = bills.length ? monthKey(bills[bills.length - 1].d) : cur; ms = ms.filter(function (m) { return m >= firstBill; });
  var lump = ms.map(function () { return 0; }), item = ms.map(function () { return 0; });
  bills.forEach(function (x) { var i = ms.indexOf(monthKey(x.d)); if (i < 0) return; if (CS.bill[x.r.id]) item[i] -= x.a; else lump[i] -= x.a; });
  var chart = ms.length > 1 ? colBars(ms, [{ c:'var(--ink)', v:item, name:'Itemised by a statement', op:'.75' }, { c:'var(--faint)', v:lump, name:'One lump', op:'.55' }],
    { aria:'Card bills paid from your account by month', xlab:function (m) { return m.slice(5) === '01' ? m.slice(0, 4) : ''; } }) : '';
  // what the statements in the app add up to, by group
  var P = M.L.filter(function (x) { return x.cc && x.t !== 'move'; }), by = {}, fees = 0, n = stm.length;
  P.forEach(function (x) { var g = ccGroup(x); by[g] = (by[g] || 0) - x.a; var f = String(x.r.detail || '').match(/fee (\d+\.\d\d)/); if (f) fees += +f[1]; else if (/;\s*[A-Z]{3} [\d']+\.\d\d/.test(x.r.detail || '')) fees -= x.a * 0.0175 / 1.0175; });   // in a foreign currency the 1.75% sits inside the amount
  var gl = CCGROUPS.map(function (g) { return g[0]; }).filter(function (g) { return n ? (by[g] || 0) >= 0.5 : g !== 'Sent by TWINT'; }).sort(function (a, b) { return (by[b] || 0) - (by[a] || 0); });
  var mx = Math.max.apply(null, gl.map(function (g) { return by[g] || 0; }).concat([1])), tot = P.reduce(function (a, x) { return a - x.a; }, 0);
  var rowsH = gl.map(function (g) {
    return '<div class="jt-ccr"><span>' + esc(g) + '</span>' + (n ? '<span class="jt-gb" aria-hidden="true"><i style="width:' + ((by[g] || 0) / mx * 100).toFixed(1) + '%"></i></span><span class="num">' + chf0(by[g] || 0) + '</span><span class="num mu">' + Math.round((by[g] || 0) / tot * 100) + '%</span>' : '<span class="jt-hatch" aria-hidden="true"></span><span class="num mu">?</span><span></span>') + '</div>';
  }).join('');
  var stH = stm.map(function (k) {
    var S = CS.by[k];
    return '<li><b>' + esc(pd(k).toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'2-digit' })) + '</b> · ' + S.n + ' purchase' + (S.n === 1 ? '' : 's') + ' · <span class="num">' + fmtCHF.format(S.tot) + '</span> · ' +
      (S.bill ? '<span class="jt-ok">✓ the bill of ' + dm(pd(S.bill.date)) + ' is now counted as these purchases</span>' : '<span class="soon">its bill isn’t on the account yet; the purchases count meanwhile</span>') + '</li>';
  }).join('');
  return '<section class="card jt-card" id="jtcc"><h3>Credit card statements<span class="r">' + (n ? n + ' statement' + (n === 1 ? '' : 's') + ' in · ' + bills.filter(function (x) { return CS.bill[x.r.id]; }).length + ' of ' + bills.length + ' bills itemised' : 'none in yet') + '</span></h3>' +
    (yTot ? '<p class="jt-lead">Your card bills came to <b class="num">' + chf0(yTot) + '</b> in ' + y + ', about <b class="num">' + chf0(yTot / 12) + '</b> a month.' + (n ? '' : ' Statements split each one into what it bought.') + '</p>' : '') +
    '<div class="jt-cc"><div><h4>Card bills paid from your account, by month</h4>' + chart + '<p class="soon"><span class="jt-key"><i style="background:var(--ink)"></i>itemised by a statement</span> <span class="jt-key"><i style="background:var(--faint)"></i>one lump</span></p></div>' +
    '<div><label class="jt-drop"><input type="file" id="jtcfile" accept=".pdf,application/pdf"><b>Add a UBS card statement (PDF)</b><span class="soon">or put it in the Drive inbox · each is checked against its card total and the bill it matches</span></label>' +
    '<h4>' + (n ? 'Card spending by group · ' + n + ' statement' + (n === 1 ? '' : 's') + ', ' + chf0(tot) : 'Then the card spending by group') + '</h4>' + rowsH +
    (n && fees >= 0.5 ? '<p class="soon">Foreign-currency surcharges (1.75%): about <b class="num">' + fmtCHF.format(fees) + '</b>. Software billed from abroad pays it every month.</p>' : '') +
    '<p class="soon">' + (n ? '' : 'Hatched = waiting for the statements. ') + 'The card bill on your account becomes a move, so nothing counts twice.</p></div></div>' +
    (n ? '<ul class="jt-stm">' + stH + '</ul>' : '') + '</section>' + subsHTML(M);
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
// UBS credit card billing statement (UBS Card Center): one purchase per line, surcharges folded into the purchase before them;
// checked against the statement's card total (same reading as tools/statements.py)
function parseCardText(text) {
  var inv = String(text).match(/Date of invoice\s+(\d\d\.\d\d\.\d{4})/); if (!inv) throw new Error('No invoice date found on this card statement');
  inv = isoDate(inv[1]);
  var AMT = "-?\\d{1,3}(?:['’]\\d{3})*\\.\\d{2}", out = [], cur = null, total = null, on = false;
  String(text).split('\n').forEach(function (l) {
    var s = l.replace(/\s{2,}/g, ' ').trim(), m;
    if (/^Detail statement/.test(s)) { on = true; return; }
    if (!on || !s) return;
    if ((m = s.match(new RegExp('^Card total (' + AMT + ')$')))) { total = num(m[1]); cur = null; return; }
    if (/^Foreign currency conversion/.test(s)) { on = false; return; }
    if (/Amount carried forward|^Booking date|UBS Switzerland|Flughofstrasse|P\.O\. Box|Glattbrugg|^Tel\.|Questions and answers|ubs\.com\/help|Date of invoice|Card account|^Page \d|X{4}|^\d{4}$/.test(s)) return;
    if ((m = s.match(new RegExp('^(\\d\\d\\.\\d\\d\\.\\d{4}) (.+?) (' + AMT + ')$')))) {
      var chf = num(m[3]), desc = m[2].trim();
      if (/surcharge abroad|processing fee/i.test(desc) && cur) { cur.fee = Math.round((cur.fee + chf) * 100) / 100; cur.amount = Math.round((cur.amount - chf) * 100) / 100; return; }
      var fx = desc.match(new RegExp(' ([A-Z]{3}) (' + AMT + ')$')); if (fx) desc = desc.slice(0, fx.index).trim();
      cur = { date:'', booking_date:isoDate(m[1]), description:desc, amount:-chf, cat:'', fx:fx ? fx[1] + ' ' + fx[2] : '', fee:0 }; out.push(cur); return;
    }
    if (!cur) return;
    if (/^\d\d\.\d\d\.\d{4}$/.test(s) && !cur.date) { cur.date = isoDate(s); return; }
    if (/^(Exchange rate|[\d.]+% processing fee)/.test(s)) return;
    if (!cur.cat) cur.cat = s;
  });
  var got = Math.round(-out.reduce(function (a, r) { return a + r.amount; }, 0) * 100) / 100;
  if (total === null) throw new Error('No card total found on this statement');
  if (Math.abs(got - total) > 0.01) throw new Error('The card lines add up to ' + got.toFixed(2) + ' but the statement says ' + total.toFixed(2) + ': nothing imported');
  var seen = {};
  return out.map(function (r) {
    var detail = ['Visa statement ' + inv, r.cat, r.fx, r.fee ? 'fee ' + r.fee.toFixed(2) : ''].filter(Boolean).join('; '), k = r.date + '|' + r.description + '|' + r.amount;
    seen[k] = (seen[k] || 0) + 1; if (seen[k] > 1) detail += '; #' + seen[k];
    return { date:r.date || r.booking_date, booking_date:r.booking_date, description:r.description, detail:detail, amount:r.amount, balance:'', card:'visa', kind:'ccard' };
  }).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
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
      var text = lines.map(function (l) { return l.map(function (i) { return i.s; }).join(' '); }).join('\n');
      if (/Billing statement/.test(text) && /Detail statement/.test(text)) return parseCardText(text);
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
function rowKey(r) { return String(r.date).slice(0, 10) + '|' + (+r.amount).toFixed(2) + '|' + (r.balance === null || r.balance === '' || r.balance === undefined ? '' : (+r.balance).toFixed(2)) + (r.kind === 'ccard' ? '|' + r.description + '|' + r.detail : ''); }
function prepareImport(name, parsed, a) {
  var cur = DATA[acct(a).table] || [], have = {}; cur.forEach(function (r) { have[rowKey(r)] = 1; });
  // also skip a line already in from the other format (PDF vs CSV): same amount, a day apart at most, matched one-to-one
  var pool = {}; cur.forEach(function (r) { if (r.kind === 'ccard') return; var k = (+r.amount).toFixed(2); (pool[k] = pool[k] || []).push(r); });
  var add = [], skip = 0, n = parsed.length;
  parsed.forEach(function (r, i) {
    var k = rowKey(r); if (have[k]) { skip++; return; }
    if (r.kind !== 'ccard') {
      var P = pool[(+r.amount).toFixed(2)] || [], j = P.findIndex(function (o) { return sameLine(o, r); });
      if (j > -1) { P.splice(j, 1); skip++; return; }
    }
    have[k] = 1; r._ord = n - i; add.push(r);
  });
  UI.jtImport = { name:name, add:add, skip:skip, acct:a || UI.jtAcct || 'joint' };
}
function importFile(file) {
  if (!file) return;
  var isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
  var rd = isPdf ? file.arrayBuffer().then(readPdf) : file.text().then(parseCsv);
  return rd.then(function (parsed) {
    if (!parsed.length) throw new Error('No transactions found in ' + file.name);
    var card = parsed[0] && parsed[0].kind === 'ccard';
    if (card) UI.jtAcct = 'personal';   // the credit card is paid from your own account
    prepareImport(file.name, parsed, card ? 'personal' : null); draw();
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
  return bankReady().then(function () { return importRowsNow(list, a); });   // dedupe against the full history, not a half-loaded one
}
function importRowsNow(list, a) {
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

export { ubsImportHTML, stmtHTML, stmtDueLine, stmtStatus, reviewHTML, reviewModel, budSave, comingModel, saveSubChoice, withAcct, parseCardText, householdHTML, planCfg, wireBal, saveSavingsEntry, jointAcctHTML, importFile, importRows, saveImport, saveOverride, logPayback, parsePdfLines, parseCsv, model as jointAcctModel, cycleOf };

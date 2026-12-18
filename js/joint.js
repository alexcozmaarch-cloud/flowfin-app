// FlowFin · For the household: card purchases the joint account pays back (approved 23.11.2026).
// A purchase is "for the household" when it carries #joint, or it's a household-category purchase whose name you
// marked as "always for the household" (Nespresso…). Household refunds coming back are matched to those purchases:
// same amount within 21 days first, then oldest first. Unmatched refunds are listed to check (paid back twice?).
import { saveSetting } from './settings.js';
import { addDays, daysBetween, esc, fmtCHF, pd, periodAt, periodFor, roles, today, txs, ymd } from './core.js';
import { normDesc, recurringItems } from './recurring.js';
import { setting, tagsOf } from './transactions.js';

var MATCH_DAYS = 21;
function chf0(n) { return fmtCHF.format(Math.round((+n || 0) * 100) / 100); }   // cents matter here
function w0(n) { return fmtCHF.format(Math.round(+n || 0)).replace(/\.00$/, ''); }
function dm(d, y) { return d.getDate() + '.' + (d.getMonth() + 1) + '.' + (y ? d.getFullYear() : ''); }

function jsonSetting(k, d) { try { var v = setting(k, ''); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
function alwaysList() { return jsonSetting('joint_always', []); }
function resolved() { return jsonSetting('joint_resolved', {}); }
function infraCat() { var r = roles(); return r.infra[0] || 'Family Infrastructure'; }
function isInfraCat(c) { var r = roles(); return r.infra.length ? r.infra.indexOf(c) > -1 : c === 'Family Infrastructure'; }
function firstWord(s) { return normDesc(String(s || '').replace(/\b(refund|rückerstattung|direct debit|lastschrift)\b/ig, '')).split(' ')[0] || ''; }
function hasJointTag(tx) { return tagsOf(tx).some(function (t) { return t.toLowerCase() === 'joint'; }); }
function hasNotJoint(tx) { return tagsOf(tx).some(function (t) { return t.toLowerCase() === 'notjoint'; }); }
// lines imported from old statements (#backfill, 16.12.2026) are history that was settled long ago: never listed here
function isBackfill(tx) { return tagsOf(tx).some(function (t) { return t.toLowerCase() === 'backfill'; }); }

function isJointPurchase(tx, always) {
  if (tx.type !== 'expense' || isBackfill(tx)) return false;
  if (hasNotJoint(tx)) return false;   // you unticked it: paid by you, nothing to pay back
  if (isContribution(tx)) return false;   // your monthly transfer into the joint account is your share, never paid back (17.12.2026)
  if (hasJointTag(tx)) return true;
  if (!isInfraCat(tx.category)) return false;
  always = always || alwaysList();
  var w = firstWord(tx.description);
  return !!w && always.indexOf(w) > -1;
}
function isContribution(tx) { return /^joint\s*(account|acct|konto)?\s*(transfer|ueberweisung|überweisung)?$/i.test(String(tx.description || '').trim()); }
function isJointRefund(tx) { return tx.type === 'refund' && !isBackfill(tx) && (hasJointTag(tx) || isInfraCat(tx.category)); }

// the whole picture: each purchase with how much came back, and refunds that matched nothing
function jointModel() {
  var always = alwaysList(), res = resolved(), t = today();
  var buys = txs().filter(function (tx) { return isJointPurchase(tx, always) && pd(tx.date) <= t; })
    .map(function (tx) { return { tx:tx, amount:+tx.amount || 0, back:0, refunds:[] }; })
    .sort(function (a, b) { return a.tx.date < b.tx.date ? -1 : 1; });
  var refs = txs().filter(function (tx) { return isJointRefund(tx) && pd(tx.date) <= t; })
    .map(function (tx) { return { tx:tx, amount:+tx.amount || 0, left:+tx.amount || 0 }; })
    .sort(function (a, b) { return a.tx.date < b.tx.date ? -1 : 1; });
  function open(b) { return b.amount - b.back > 0.004 && res[b.tx.id] !== 'settled'; }
  // 1 · the same amount, same shop word, within 21 days after (or 3 before) the purchase
  refs.forEach(function (r) {
    var w = firstWord(r.tx.description), d = pd(r.tx.date);
    var hit = buys.filter(function (b) { var g = daysBetween(pd(b.tx.date), d); return open(b) && Math.abs(b.amount - b.back - r.left) < 0.01 && g >= -3 && g <= MATCH_DAYS && (!w || firstWord(b.tx.description) === w || w === 'joint'); })[0]
      || buys.filter(function (b) { var g = daysBetween(pd(b.tx.date), d); return open(b) && Math.abs(b.amount - b.back - r.left) < 0.01 && g >= -3 && g <= MATCH_DAYS; })[0];
    if (hit) { hit.back += r.left; hit.refunds.push(r.tx); r.left = 0; }
  });
  // 2 · whatever is left pays off the oldest open purchases (a transfer covering several)
  refs.forEach(function (r) {
    if (r.left <= 0.004) return;
    buys.forEach(function (b) {
      if (r.left <= 0.004 || !open(b) || pd(b.tx.date) > addDays(pd(r.tx.date), 3)) return;
      var take = Math.min(r.left, b.amount - b.back); b.back += take; r.left -= take; b.refunds.push(r.tx);
    });
  });
  var openBuys = buys.filter(open).map(function (b) { b.due = b.amount - b.back; b.short = b.back > 0.004; b.days = daysBetween(pd(b.tx.date), t); return b; }).reverse();
  var extra = refs.filter(function (r) { return r.left > 0.004 && res[r.tx.id] !== 'ok'; }).reverse();
  // expected: household recurring payments marked "always", in the next 14 days
  var expected = [];
  try {
    recurringItems().forEach(function (it) {
      if ((it.status && it.status !== 'active') || it.refunded || it.type !== 'expense' || !it.next) return;
      if (always.indexOf(firstWord(it.name)) < 0) return;
      if (it.next <= t || it.next > addDays(t, 14)) return;
      expected.push({ name:it.name, amount:+it.amount || 0, d:it.next });
    });
  } catch (e) {}
  return { open:openBuys, extra:extra, expected:expected, total:openBuys.reduce(function (a, b) { return a + b.due; }, 0), always:always };
}

// ─── screens ─────────────────────────────────────────────────────────────────
function jointLineHTML() {
  var m = jointModel(); if (!m.open.length && !m.extra.length) return '';
  return '<button class="owedline" data-nav="owed"><svg class="ic" aria-hidden="true"><use href="#i-house"></use></svg><span><b>Joint owes you</b><small>' + m.open.length + ' open' +
    (m.extra.length ? ' · <span class="neg">' + m.extra.length + ' to check</span>' : '') + '</small></span><span class="num">' + chf0(m.total) + ' ›</span></button>';
}
function jointHTML() {
  var m = jointModel();
  if (!m.open.length && !m.extra.length && !m.expected.length) return '<section class="card"><h3>Joint owes you<span class="r">' + chf0(0) + '</span></h3>' +
    '<p class="soon" style="margin:0">Nothing open. When you pay for the family with your card, tap the house in the add form.</p></section>';
  var h = '<section class="card jt"><h3>Joint owes you<span class="r">' + m.open.length + ' open</span></h3>';
  h += m.open.map(function (b) {
    var w = firstWord(b.tx.description), always = m.always.indexOf(w) > -1;
    return '<div class="jt-row"><span class="d"><b>' + esc(b.tx.description) + '</b><small>' + dm(pd(b.tx.date)) + ' · ' +
      (b.short ? chf0(b.amount) + ' out, ' + chf0(b.back) + ' back' : (b.tx.account === 'credit_card' ? 'credit card' : 'debit card')) + (b.days > 30 ? ' · ' + b.days + ' days' : '') + '</small></span>' +
      '<span class="otag' + (b.short ? ' old' : '') + '">' + (b.short ? 'short' : 'open') + '</span><span class="num' + (b.short ? ' neg' : '') + '">' + chf0(b.due) + '</span>' +
      '<span class="jt-acts"><button class="linkbtn" data-act="jtsettle" data-id="' + esc(b.tx.id) + '">Settled</button>' +
      (w && !always && isInfraCat(b.tx.category) ? '<button class="linkbtn" data-act="jtalways" data-w="' + esc(w) + '">Always for the household</button>' : '') + '</span></div>';
  }).join('');
  h += m.expected.map(function (x) {
    return '<div class="jt-row"><span class="d"><b>' + esc(x.name) + '</b><small>' + dm(x.d) + ' · scheduled</small></span><span class="otag">expected</span><span class="num">' + chf0(x.amount) + '</span></div>';
  }).join('');
  h += '<div class="jt-row jt-tot"><b>Owed by the joint account</b><span></span><b class="num">' + chf0(m.total) + '</b></div>';
  if (m.total > 0.004) h += '<div class="bh-btns" style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" data-act="jtpaid" data-v="' + m.total.toFixed(2) + '">Joint paid ' + chf0(m.total) + '</button>' +
    '<button class="btn" data-act="jtother">Paid a different amount</button></div>' +
    (UI.jtOther ? '<div class="jt-other"><input id="jtAmt" inputmode="decimal" placeholder="' + m.total.toFixed(2) + '" aria-label="Amount the joint account paid"><button class="btn primary" data-act="jtpaidother">Save</button></div>' : '');
  h += '<p class="chartnote" style="margin:10px 0 0">When a household refund arrives, FlowFin matches it to these by amount and date. “Joint paid” logs one refund for everything open.</p></section>';
  if (m.extra.length) {
    h += '<section class="card jt"><h3>Paid back twice or not matched<span class="r">' + m.extra.length + '</span></h3>' + m.extra.map(function (r) {
      return '<div class="jt-row"><span class="d"><b>' + esc(r.tx.description) + '</b><small>' + dm(pd(r.tx.date), true) + ' · ' +
        (r.left < r.amount - 0.004 ? chf0(r.left) + ' of ' + chf0(r.amount) + ' left over' : 'no purchase found') + '</small></span><span class="otag ok">+' + chf0(r.left) + '</span><span></span>' +
        '<span class="jt-acts"><button class="linkbtn" data-act="jtok" data-id="' + esc(r.tx.id) + '">It’s fine</button><button class="linkbtn" data-act="jtdel" data-id="' + esc(r.tx.id) + '">Delete (logged twice)</button></span></div>';
    }).join('') + '<p class="chartnote" style="margin:10px 0 0">Money that came back with no open purchase to match: logged twice, or the purchase is missing.</p></section>';
  }
  return h;
}
// ─── what you paid into the joint account, period by period (approved 17.12.2026) ─
function contribModel() {
  var by = {}, t = today();
  txs().forEach(function (tx) {
    if (tx.type !== 'expense' || !isContribution(tx) || !tx.date || pd(tx.date) > t) return;
    var p = periodFor(pd(tx.date)), k = ymd(p.start); by[k] = by[k] || { p:p, sum:0, n:0 }; by[k].sum += +tx.amount || 0; by[k].n++;
  });
  var ks = Object.keys(by).sort(); if (!ks.length) return null;
  var rows = [], p = periodFor(pd(ks[0]));
  while (p.start <= t) { var k = ymd(p.start); rows.push(by[k] || { p:p, sum:0, n:0 }); p = periodFor(addDays(p.end, 1)); }
  function med(a) { var x = a.slice().sort(function (m, n) { return m - n; }), h = Math.floor(x.length / 2); return x.length % 2 ? x[h] : (x[h - 1] + x[h]) / 2; }
  rows.forEach(function (r, i) {   // the usual at the time: the middle of this period and its neighbours
    var lo = i === rows.length - 1 ? Math.max(0, i - 2) : Math.max(0, i - 1), hi = Math.min(rows.length, lo + 3);
    r.usual = med(rows.slice(lo, hi).map(function (x) { return x.sum; }));
  });
  var years = {};
  rows.forEach(function (r) { var y = r.p.start.getFullYear(); years[y] = years[y] || { sum:0, n:0 }; years[y].sum += r.sum; years[y].n++; });
  return { rows:rows, years:years, usual:rows[rows.length - 1].usual };
}
function contribHTML() {
  var m = contribModel(); if (!m) return '';
  var R = m.rows, W = 340, B = 120, L = 40, mx = Math.max.apply(null, R.map(function (r) { return Math.max(r.sum, r.usual); })) * 1.08 || 1;
  var bw = (W - L) / R.length, y = function (v) { return B - v / mx * (B - 10); }, s = '', step = mx > 6000 ? 4000 : 2000;
  for (var g = 0; g <= mx; g += step) s += '<line x1="' + L + '" x2="' + W + '" y1="' + y(g).toFixed(1) + '" y2="' + y(g).toFixed(1) + '" stroke="var(--rule)"/><text x="' + (L - 4) + '" y="' + (y(g) + 3).toFixed(1) + '" text-anchor="end">' + w0(g) + '</text>';
  var lastY = '';
  R.forEach(function (r, i) {
    var x = L + i * bw + bw * 0.15, w = bw * 0.7, col = r.sum < r.usual - 0.5 ? 'var(--signal)' : r.sum > r.usual + 0.5 ? 'var(--good)' : 'var(--ink)';
    s += '<rect x="' + x.toFixed(1) + '" width="' + w.toFixed(1) + '" y="' + y(r.sum).toFixed(1) + '" height="' + (B - y(r.sum)).toFixed(1) + '" fill="' + col + '" fill-opacity=".5" stroke="' + col + '" stroke-opacity=".7" stroke-width=".75"><title>' + dm(r.p.start) + ': ' + w0(r.sum) + ' (usual ' + w0(r.usual) + ')</title></rect>' +
      '<line x1="' + (x - 1).toFixed(1) + '" x2="' + (x + w + 1).toFixed(1) + '" y1="' + y(r.usual).toFixed(1) + '" y2="' + y(r.usual).toFixed(1) + '" stroke="var(--ink)" stroke-dasharray="2 2"/>';
    if (R.length <= 13 || i % 3 === 0 || i === R.length - 1) {
      var yr = String(r.p.start.getFullYear());
      s += '<text x="' + (x + w / 2).toFixed(1) + '" y="' + (B + 13) + '" text-anchor="middle">' + r.p.start.toLocaleDateString('en-GB', { month:'short' }) + '</text>' + (yr !== lastY ? '<text x="' + (x + w / 2).toFixed(1) + '" y="' + (B + 25) + '" text-anchor="middle" style="fill:var(--ink)">' + yr + '</text>' : '');
      lastY = yr;
    }
  });
  var ys = Object.keys(m.years).sort(), thisY = String(today().getFullYear());
  return '<section class="card jc"><h3>Paid into the joint account<span class="r">usual ' + w0(m.usual) + ' a period</span></h3>' +
    '<div class="jc-chart"><svg viewBox="0 0 ' + W + ' ' + (B + 30) + '" role="img" aria-label="Your transfers into the joint account, period by period">' + s + '</svg></div>' +
    '<div class="tablewrap"><table class="id-tab"><thead><tr><th>Year</th><th class="r">Paid in</th><th class="r">Periods</th><th class="r">Per period</th></tr></thead><tbody>' +
    ys.map(function (y, i) { var v = m.years[y]; return '<tr><td>' + y + (i === 0 && v.n < 12 ? ' (from ' + R[0].p.start.toLocaleDateString('en-GB', { month:'short' }) + ')' : y === thisY ? ' (to date)' : '') + '</td><td class="r num">' + w0(v.sum) + '</td><td class="r num">' + v.n + '</td><td class="r num">' + w0(v.sum / v.n) + '</td></tr>'; }).join('') +
    '</tbody></table></div><p class="chartnote" style="margin:8px 0 0">Your transfers into the joint account, by pay period (10th to 9th). Dashed: what you usually paid at the time. Under it in red, over it in green.</p></section>';
}
function jointRefundRow(amount) {
  return { date:ymd(today()), description:'Joint account transfer', category:infraCat(), subcategory:'General Household', amount:Math.round(amount * 100) / 100, type:'refund', account:'debit_card', tags:'joint' };
}
function setResolved(id, v) { var r = resolved(); r[id] = v; return saveSetting('joint_resolved', JSON.stringify(r)); }
function addAlways(w) { var l = alwaysList(); if (l.indexOf(w) < 0) l.push(w); return saveSetting('joint_always', JSON.stringify(l)); }

// quick add: the house button
function jointButtonHTML(F) {
  if (F.type !== 'expense') return '';
  var on = isJointPurchase(F);
  return '<label class="owebtn' + (on ? ' on' : '') + '" title="For the household: the joint account pays it back"><input type="checkbox" id="mjoint" aria-label="For the household"' + (on ? ' checked' : '') + '>' +
    '<svg class="ic" aria-hidden="true"><use href="#i-house"></use></svg></label>';
}
function jointNoteHTML(F) {
  return isJointPurchase(F) ? '<div class="field full owebox"><b class="owehead">For the household</b><span class="soon" style="font-size:12.5px">Counts as Household, not Personal. Stays on your card invoice. Waits for the joint account to pay it back.</span></div>' : '';
}
// switch on: household category (keeps a household subcategory if you had one) and #joint; off: back to what it was
function toggleJoint(F, on) {
  var tags = tagsOf(F).filter(function (t) { var k = t.toLowerCase(); return k !== 'joint' && k !== 'notjoint'; });
  if (on) {
    if (!isInfraCat(F.category)) { F._preJoint = { category:F.category, subcategory:F.subcategory }; F.category = infraCat(); F.subcategory = 'General Household'; }
    tags.push('joint');
  } else {
    if (F._preJoint) { F.category = F._preJoint.category; F.subcategory = F._preJoint.subcategory; F._preJoint = null; }
    // still household by name (an "always" word like JOINT Account)? mark it so the untick sticks
    F.tags = tags.join(', ');
    if (isJointPurchase(F)) tags.push('notjoint');
  }
  F.tags = tags.join(', ');
}

export { contribHTML, contribModel, isContribution, isJointPurchase, isJointRefund, jointModel, jointLineHTML, jointHTML, jointRefundRow, setResolved, addAlways, jointButtonHTML, jointNoteHTML, toggleJoint, firstWord };

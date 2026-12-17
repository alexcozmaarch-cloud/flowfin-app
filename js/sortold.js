// FlowFin · Old lines to sort: statement lines imported as #backfill that were tagged #check (category unsure).
// One tap puts each in a category, or keeps it; lines with the same name can follow in one go. Approved 17.12.2026.
// Shared settings and state (DATA, UI, CATEGORIES …) are globals from js/config.js.
import { esc, fmtCHF, lsGet, lsSet, pd, toast, txs } from './core.js';
import { saveMany, tagsOf } from './transactions.js';

var GENERIC = ['twint', 'sumup', 'sp', 'tfn', 'paypal', 'zettle', 'sq', 'sent', 'to', 'the', 'www', 'pos'];
var TRAVEL = /airline|airways|\bair\b|singapore ai|edreams|booking\.com|airbnb|hotel|headout|easyjet|swiss intl|lufthansa|ryanair|getyourguide|tour eiffel/i;

function hasTag(tx, t) { return tagsOf(tx).some(function (x) { return x.toLowerCase() === t; }); }
function isOld(tx) { return hasTag(tx, 'check') && hasTag(tx, 'backfill'); }
function checkLines() {
  return txs().filter(isOld).sort(function (a, b) { return (+b.amount || 0) - (+a.amount || 0); });
}
// the name used to recognise the same shop: first real word of the description
function keyOf(desc) {
  var w = String(desc || '').toLowerCase().replace(/[^a-z0-9 .]/g, ' ').split(/\s+/).filter(function (x) { return x && x.length > 1 && !/^\d+$/.test(x); });
  for (var i = 0; i < w.length; i++) if (GENERIC.indexOf(w[i]) < 0) return w[i];
  return w[0] || '';
}
function catOf(sub, prefer) {
  var cats = Object.keys(CATEGORIES).filter(function (c) { return (CATEGORIES[c] || []).indexOf(sub) > -1; });
  return cats.indexOf(prefer) > -1 ? prefer : cats[0] || 'Personal Cash';
}
// your own lines (not old, not unsure) by name: what you usually call them
function learned() {
  var m = {};
  txs().forEach(function (tx) {
    if (tx.type !== 'expense' || hasTag(tx, 'check') || !tx.subcategory) return;
    var k = keyOf(tx.description); if (!k) return;
    var p = tx.category + '|' + tx.subcategory; m[k] = m[k] || {}; m[k][p] = (m[k][p] || 0) + 1;
  });
  return m;
}
function guessFor(tx, L) {
  if (TRAVEL.test(tx.description || '')) return 'Family Infrastructure|Vacations';
  var g = (L || learned())[keyOf(tx.description)]; if (!g) return '';
  return Object.keys(g).sort(function (a, b) { return g[b] - g[a]; })[0];
}
// the chips: Keep, the guess, then your most used day-to-day subcategories
function chipPairs() {
  var c = {};
  txs().forEach(function (tx) { if (tx.type === 'expense' && tx.subcategory && tx.category !== 'Collectibles' && !hasTag(tx, 'backfill')) { var p = tx.category + '|' + tx.subcategory; c[p] = (c[p] || 0) + 1; } });
  return Object.keys(c).sort(function (a, b) { return c[b] - c[a]; }).filter(function (p) { return p !== 'Personal Cash|Extras' && p !== 'Personal Cash|Cash'; }).slice(0, 6);
}
function subOf(p) { return p.split('|')[1]; }

function sortOldHTML() {
  var list = checkLines(); if (!list.length) return '';
  var L = learned(), chips = chipPairs(), show = list.slice(0, UI.sortMore ? 60 : 12), total = Math.max(+lsGet('ff_sort_total') || 0, list.length);
  if (total !== +lsGet('ff_sort_total')) lsSet('ff_sort_total', String(total));   // the count you started with, kept on this device
  var done = total - list.length;
  var h = '<section class="card so"><h3>Old lines to sort<span class="r">' + done + ' of ' + total + ' sorted</span></h3>' +
    '<div class="so-bar"><i style="width:' + (done / total * 100).toFixed(1) + '%"></i></div>' +
    '<p class="chartnote" style="margin:0 0 6px">Lines from your old statements I wasn’t sure about; they sit in ' + esc(list[0].subcategory || 'Extras') + ' for now. Tap a category, or Keep. Biggest first. In bold: my guess, from similar lines you logged yourself.</p>';
  if (UI.sortOffer) {
    var o = UI.sortOffer;
    h += '<div class="so-offer"><span>Also put the other <b>' + o.ids.length + '</b> “' + esc(o.name) + '” line' + (o.ids.length === 1 ? '' : 's') + ' in <b>' + esc(o.label) + '</b>?</span>' +
      '<span><button class="btn primary" data-act="soall">Yes</button><button class="btn" data-act="sono">No</button></span></div>';
  }
  h += show.map(function (tx) {
    var g = guessFor(tx, L), keep = (tx.category || '') + '|' + (tx.subcategory || ''), pairs = [];
    if (g && g !== keep) pairs.push(g);
    chips.forEach(function (p) { if (pairs.indexOf(p) < 0 && p !== keep) pairs.push(p); });
    pairs = pairs.slice(0, 6);
    var others = Object.keys(CATEGORIES).reduce(function (a, c) { return a.concat((CATEGORIES[c] || []).map(function (s) { return c + '|' + s; })); }, []).filter(function (p) { return pairs.indexOf(p) < 0 && p !== keep; });
    var d = pd(tx.date);
    return '<div class="so-row"><div class="so-top"><span><b>' + esc(tx.description) + '</b><small>' + d.getDate() + '.' + (d.getMonth() + 1) + '.' + d.getFullYear() + (tx.type === 'refund' ? ' · refund' : '') + '</small></span>' +
      '<span class="num' + (tx.type === 'refund' ? ' pos' : '') + '">' + (tx.type === 'refund' ? '+' : '') + fmtCHF.format(+tx.amount || 0) + '</span></div>' +
      '<div class="so-chips"><button class="chip" data-act="soput" data-id="' + esc(tx.id) + '" data-p="keep">Keep ' + esc(tx.subcategory || 'as is') + '</button>' +
      pairs.map(function (p) { return '<button class="chip' + (p === g ? ' sug' : '') + '" data-act="soput" data-id="' + esc(tx.id) + '" data-p="' + esc(p) + '">' + esc(subOf(p)) + '</button>'; }).join('') +
      '<select class="so-more" data-id="' + esc(tx.id) + '" aria-label="Other category"><option value="">More…</option>' +
      others.map(function (p) { return '<option value="' + esc(p) + '">' + esc(subOf(p)) + ' · ' + esc(p.split('|')[0]) + '</option>'; }).join('') + '</select></div></div>';
  }).join('');
  if (list.length > show.length) h += '<button class="linkbtn" data-act="somore" style="margin-top:8px">Show ' + Math.min(60, list.length) + ' of ' + list.length + '</button>';
  return h + '</section>';
}

function rowWith(tx, p) {
  var r = Object.assign({}, tx);
  r.tags = tagsOf(tx).filter(function (t) { return t.toLowerCase() !== 'check'; }).join(', ');
  if (p !== 'keep') { var sub = subOf(p), cat = p.split('|')[0]; r.category = catOf(sub, cat); r.subcategory = sub; }
  return r;
}
// sort one line; offer the same for the other unsure lines with the same name
function sortPut(id, p) {
  var tx = txs().filter(function (t) { return t.id === id; })[0]; if (!tx) return Promise.resolve();
  var k = keyOf(tx.description), ids = checkLines().filter(function (t) { return t.id !== id && k && keyOf(t.description) === k; }).map(function (t) { return t.id; });
  UI.sortOffer = ids.length ? { ids:ids, p:p, name:k, label:p === 'keep' ? 'kept as they are' : subOf(p) } : null;
  if (UI.sortOffer && p === 'keep') UI.sortOffer.label = 'their current category';
  return saveMany('Transaction', [rowWith(tx, p)]);
}
function sortAll() {
  var o = UI.sortOffer; UI.sortOffer = null; if (!o) return Promise.resolve();
  var rows = txs().filter(function (t) { return o.ids.indexOf(t.id) > -1 && isOld(t); }).map(function (t) { return rowWith(t, o.p); });
  return saveMany('Transaction', rows).then(function () { toast(rows.length + ' more sorted'); });
}

export { checkLines, sortOldHTML, sortPut, sortAll, guessFor, keyOf };

// FlowFin · Undo and Recently deleted. Before anything is deleted, a copy goes into the Settings tab
// (key bin_…); Undo or Restore puts the rows back with their original ids. Copies older than 30 days are removed.
import { deleteMany, deleteRow, fastSync, persistCache, post, saveRow } from './api.js';
import { esc, fmtCHF, toast } from './core.js';
import { draw } from './nav.js';
import { saveSetting } from './settings.js';

var BIN_DAYS = 30;
function binEntries() {
  return (DATA.Settings || []).filter(function (s) { return /^bin_/.test(s.key || ''); }).map(function (s) {
    try { var v = JSON.parse(s.value); v.key = s.key; v.sid = s.id; return v; } catch (e) { return null; }
  }).filter(Boolean).sort(function (a, b) { return String(b.at) < String(a.at) ? -1 : 1; });
}
// items: [[table, id], …] — the first one is what the person deleted, the rest belong to it (contributions, snapshots)
function removeWithUndo(label, items) {
  var rows = [];
  items.forEach(function (x) {
    var r = (DATA[x[0]] || []).filter(function (y) { return y.id === x[1]; })[0];
    if (r && !/^tmp-/.test(r.id)) rows.push({ t:x[0], row:JSON.parse(JSON.stringify(r)) });
  });
  var key = 'bin_' + Date.now().toString(36);
  if (fastSync()) {   // the copy and all the deletes travel to the Sheet in one request
    var rest0 = {}; items.forEach(function (x) { (rest0[x[0]] = rest0[x[0]] || []).push(x[1]); });
    var jobs = [rows.length ? saveSetting(key, JSON.stringify({ label:label, at:new Date().toISOString(), rows:rows })) : null]
      .concat(Object.keys(rest0).map(function (t) { return deleteMany(t, rest0[t]); }));
    return Promise.all(jobs).then(function () { if (rows.length) toastUndo(label + ' deleted', function () { restore(key); }); else toast(label + ' deleted'); }, function () {});
  }
  var kept = rows.length ? saveSetting(key, JSON.stringify({ label:label, at:new Date().toISOString(), rows:rows })).then(function () { return true; }, function () { return false; })
    : Promise.resolve(false);
  return kept.then(function (ok) {
    // the row itself first, then what belongs to it, one request per table
    var rest = {}; items.slice(1).forEach(function (x) { (rest[x[0]] = rest[x[0]] || []).push(x[1]); });
    var chain = deleteRow(items[0][0], items[0][1]);
    Object.keys(rest).forEach(function (t) { chain = chain.then(function () { return deleteMany(t, rest[t]); }); });
    return chain.then(function () {
      if (ok) toastUndo(label + ' deleted', function () { restore(key); }); else toast(label + ' deleted');
    });
  });
}
function toastUndo(msg, undo) {
  var t = document.createElement('div'); t.className = 'toast undo'; t.setAttribute('role', 'status');
  t.innerHTML = '<span>' + esc(msg) + '</span><button type="button">Undo</button>';
  t.querySelector('button').addEventListener('click', function () { t.remove(); undo(); });
  document.body.appendChild(t); setTimeout(function () { t.remove(); }, 7000);
}
function restore(key) {
  var e = binEntries().filter(function (x) { return x.key === key; })[0];
  if (!e) return Promise.resolve();
  var tables = {}; e.rows.forEach(function (r) { (tables[r.t] = tables[r.t] || []).push(r.row); });
  if (fastSync()) {
    var jobs = e.rows.map(function (r) { return saveRow(r.t, r.row); }).concat([deleteRow('Settings', e.sid, true)]);
    return Promise.all(jobs).then(function () { toast(e.label + ' restored'); }, function (err) { toast('Not restored: ' + err.message); });
  }
  var chain = Promise.resolve();
  Object.keys(tables).forEach(function (t) {
    chain = chain.then(function () {
      return post({ action:'upsertMany', table:t, rows:tables[t] }).then(function (j) {
        var arr = DATA[t] = DATA[t] || [];
        (j.rows || tables[t]).forEach(function (row) { var i = arr.findIndex(function (r) { return r.id === row.id; }); if (i > -1) arr[i] = row; else arr.push(row); });
      });
    });
  });
  return chain.then(function () { return deleteRow('Settings', e.sid, true); })
    .then(function () { persistCache(); draw(); toast(e.label + ' restored'); })
    .catch(function (err) { toast('Not restored: ' + err.message); });
}
function forget(key) {
  var e = binEntries().filter(function (x) { return x.key === key; })[0];
  return e ? deleteRow('Settings', e.sid, true).then(function () { draw(); }) : Promise.resolve();
}
// on every load: drop copies older than 30 days
function purgeBin() {
  var cut = Date.now() - BIN_DAYS * 864e5, old = binEntries().filter(function (e) { return Date.parse(e.at) < cut; });
  return deleteMany('Settings', old.map(function (e) { return e.sid; }));
}
// Recently deleted as a table (approved 1.12.2026): what, type, amount, when deleted, the day it goes for good
var TYPE_N = { Transaction:'Transaction', Subscription:'Recurring', NetWorthEntry:'Wealth account', FinancialGoal:'Goal', GoalContribution:'Goal payment', Budget:'Budget', Rule:'Rule', Settings:'Setting', AssetSnapshot:'Snapshot', FundAllocation:'Allocation', CategorySettings:'Category' };
function binHTML() {
  var list = binEntries(), dd = function (d) { return String(d.getDate()).padStart(2, '0') + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.'; };
  var h = '<div class="card"><h3>Recently deleted<span class="r">kept ' + BIN_DAYS + ' days</span></h3>';
  if (!list.length) return h + '<p class="soon" style="margin:0">Nothing deleted in the last ' + BIN_DAYS + ' days. Anything you delete stays here for ' + BIN_DAYS + ' days.</p></div>';
  h += '<div class="tblwrap"><table class="tbl bintbl"><thead><tr><th>What</th><th>Type</th><th class="r">Amount</th><th>Deleted</th><th>Gone on</th><th><span class="sr">Actions</span></th></tr></thead><tbody>' +
    list.map(function (e) {
      var d = new Date(e.at), gone = new Date(d.getTime() + BIN_DAYS * 864e5), first = (e.rows[0] || {}), row = first.row || {}, extra = e.rows.length - 1;
      var amt = row.amount !== undefined && row.amount !== '' ? fmtCHF.format(+row.amount || 0) : row.monthly_limit ? fmtCHF.format(+row.monthly_limit || 0) : '–';
      var sub = first.t === 'Transaction' && row.date ? dd(new Date(String(row.date).slice(0, 10) + 'T12:00:00')) + ' · ' + (row.account === 'credit_card' ? 'Credit card' : 'Debit card') : '';
      if (extra > 0) sub += (sub ? ' · ' : '') + '+ ' + extra + ' linked row' + (extra > 1 ? 's' : '');
      return '<tr><td>' + esc(e.label) + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</td><td>' + esc(TYPE_N[first.t] || first.t || '') + '</td><td class="r num">' + amt + '</td>' +
        '<td>' + dd(d) + ' ' + d.toLocaleTimeString('en-GB', { hour:'2-digit', minute:'2-digit' }) + '</td><td>' + dd(gone) + '</td>' +
        '<td class="binact"><button class="btn" data-act="binrestore" data-key="' + esc(e.key) + '">Restore</button><button class="btn danger" data-act="binforget" data-key="' + esc(e.key) + '" aria-label="Delete ' + esc(e.label) + ' now">Delete now</button></td></tr>';
    }).join('') + '</tbody></table></div>';
  h += UI.binAsk ? '<div class="bh-btns binask"><span>Delete all ' + list.length + ' for good?</span><button class="btn danger" data-act="binemptyyes">Yes, empty it</button><button class="btn" data-act="binemptyno">Keep them</button></div>'
    : '<div class="bh-btns"><button class="btn danger" data-act="binempty">Empty now…</button></div>';
  return h + '</div>';
}
function emptyBin() { return deleteMany('Settings', binEntries().map(function (e) { return e.sid; })).then(function () { draw(); toast('Recently deleted is empty'); }); }

export { BIN_DAYS, binEntries, removeWithUndo, toastUndo, restore, forget, purgeBin, binHTML, emptyBin };

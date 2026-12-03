// FlowFin · Month-end values for one Wealth account from a bank export, delivered by Claude through the Drive inbox
// (file key "snapshots"). Fills only the months that have no value yet, so your own monthly updates always win.
// When the account can't be told apart, the package waits in Settings (snap_pending) and Wealth asks which account.
// Added 3.12.2026 (joint savings history).
import { $, esc, ownShare, toast, ymd } from './core.js';
import { saveSetting } from './settings.js';
import { saveMany, setting } from './transactions.js';
import { activeAccounts, mEnd } from './wealth.js';
import { draw } from './nav.js';

function pending() { try { return JSON.parse(setting('snap_pending', '') || 'null'); } catch (e) { return null; } }
function findEntry(pkg) {
  if (pkg.id) return activeAccounts().filter(function (e) { return e.id === pkg.id; })[0] || null;
  var re = null; try { re = pkg.re ? new RegExp(pkg.re, 'i') : null; } catch (e) {}
  var scored = activeAccounts().map(function (e) {
    var s = 0;
    if (ownShare(e) < 1) s += 1;
    if (re && re.test([e.name, e.institution, e.account_number, e.notes].join(' '))) s += 2;
    if (pkg.now && Math.abs((+e.current_value || 0) - pkg.now) < 1) s += 1;
    return { e:e, s:s };
  }).sort(function (a, b) { return b.s - a.s; });
  if (!scored.length || scored[0].s < 2 || (scored[1] && scored[1].s === scored[0].s)) return null;
  return scored[0].e;
}
function applySnapshots(pkg) {
  var e = findEntry(pkg);
  if (!e) { toast('Month-end values ready for your ' + (pkg.label || 'account') + ': choose the account on Wealth'); return saveSetting('snap_pending', JSON.stringify(pkg)); }
  var have = {}; (DATA.AssetSnapshot || []).forEach(function (s) { if (s.entry_id === e.id && s.date) have[String(s.date).slice(0, 7)] = 1; });
  var rows = (pkg.values || []).filter(function (x) { return !have[x.m] && x.v >= 0; })
    .map(function (x) { return { entry_id:e.id, date:ymd(mEnd(x.m)), value:x.v, total_invested:'', exchange_rate:+e.exchange_rate || 1 }; });
  var done = function () { return pending() ? saveSetting('snap_pending', '') : null; };
  if (!rows.length) return Promise.resolve(done());
  return saveMany('AssetSnapshot', rows).then(done).then(function () { toast(rows.length + ' month-end values added to ' + e.name); draw(); });
}
function pendingHTML() {
  var P = pending(); if (!P) return '';
  return '<section class="card"><h3>Month-end history ready<span class="r">' + (P.values || []).length + ' months · ' + esc(P.src || '') + '</span></h3>' +
    '<p class="soon">Which account is your ' + esc(P.label || 'account') + '? Only months without a value are filled in.</p><div class="bh-btns"><select id="snapAcct">' +
    activeAccounts().map(function (e) { return '<option value="' + esc(e.id) + '">' + esc(e.name) + '</option>'; }).join('') +
    '</select><button class="btn primary" data-act="snapapply">Add the history</button><button class="btn" data-act="snapdrop">Not now</button></div></section>';
}
function applyPending() { var P = pending(); if (!P) return; P.id = ($('snapAcct') || {}).value; return applySnapshots(P); }
function dropPending() { return saveSetting('snap_pending', '').then(draw); }

export { applySnapshots, pendingHTML, applyPending, dropPending };

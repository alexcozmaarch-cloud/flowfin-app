// FlowFin · Duplicate guard: same amount, same name (any capitals), same account, same day or one day apart.
// Warns in the add form before saving, and lists older pairs at the top of Spend. "Keep both" remembers the pair
// (Settings row dup_ok = JSON ["idA|idB", …]). Approved 1.12.2026 (mockup "FlowFin Guard, Tables, Digest").
import { esc, fmtCHF, pd, txs, daysBetween } from './core.js';
import { periodDay } from './dashboard.js';
import { saveSetting } from './settings.js';
import { setting } from './transactions.js';

var WINDOW_DAYS = 120;
function norm(s) { return String(s || '').trim().toLowerCase().replace(/\s+/g, ' '); }
function cents(a) { return Math.round((+a || 0) * 100); }
function skip(t) { return t.type === 'refund' || t.type === 'income' || /(^|,\s*)split(\s*,|$)/.test(String(t.tags || '')); }
function okList() { try { return JSON.parse(setting('dup_ok', '') || '[]'); } catch (e) { return []; } }
function pairKey(a, b) { return [a, b].sort().join('|'); }
// something you buy often (4+ times in the window from the same place, any amount: parking, a coffee) only counts on the very same day
function same(a, b, routine) {
  return a.id !== b.id && cents(a.amount) === cents(b.amount) && cents(a.amount) > 0 && norm(a.description) === norm(b.description) &&
    (a.account || '') === (b.account || '') && Math.abs(daysBetween(pd(a.date), pd(b.date))) <= (routine ? 0 : 1);
}

// before saving a new one: the existing transaction it looks like, if any
function findDuplicate(row) {
  if (skip(row) || !(cents(row.amount) > 0)) return null;
  var hit = null, cut = Date.now() - WINDOW_DAYS * 864e5, k = norm(row.description) + '|' + cents(row.amount) + '|' + (row.account || '');
  var routine = (oftenBought(cut)[norm(row.description) + '|' + (row.account || '')] || 0) >= 3;
  txs().forEach(function (t) { if (!skip(t) && same(row, t, routine) && (!hit || String(t.created_date || '') > String(hit.created_date || ''))) hit = t; });
  return hit;
}

// pairs among recent transactions that you haven't said to keep
// how often each place (name + account) shows up in the window, whatever the amount (12.12.2026: parking at 3.00 and 3.50 is still routine)
function oftenBought(cut) { var n = {}; txs().forEach(function (t) { if (skip(t) || pd(t.date).getTime() < cut) return; var k = norm(t.description) + '|' + (t.account || ''); n[k] = (n[k] || 0) + 1; }); return n; }
function dupPairs() {
  var ok = okList(), cut = Date.now() - WINDOW_DAYS * 864e5, groups = {}, often = oftenBought(cut);
  txs().forEach(function (t) {
    if (skip(t) || pd(t.date).getTime() < cut) return;
    var k = norm(t.description) + '|' + cents(t.amount) + '|' + (t.account || '');
    (groups[k] = groups[k] || []).push(t);
  });
  var out = [];
  Object.keys(groups).forEach(function (k) {
    var g = groups[k].sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : String(a.created_date || '') < String(b.created_date || '') ? -1 : 1; });
    for (var i = 0; i < g.length; i++) for (var j = i + 1; j < g.length; j++) {
      if (!same(g[i], g[j], g.length >= 4 || (often[norm(g[i].description) + '|' + (g[i].account || '')] || 0) >= 4)) continue;
      if (ok.indexOf(pairKey(g[i].id, g[j].id)) > -1) continue;
      out.push({ a:g[i], b:g[j] });
    }
  });
  return out.sort(function (x, y) { return x.b.date < y.b.date ? 1 : -1; });
}

function keepBoth(a, b) {
  var ok = okList(), k = pairKey(a, b); if (ok.indexOf(k) < 0) ok.push(k);
  return saveSetting('dup_ok', JSON.stringify(ok.slice(-300)));
}

function warnHTML(t) {
  return '<div class="field full dupwarn" role="alert"><b>Looks like one you already have</b>' +
    '<div class="duprow"><span>' + esc(t.description) + '<small>' + periodDay(pd(t.date)) + ' · ' + (t.account === 'credit_card' ? 'Credit card' : 'Debit card') + (t.note ? ' · ' + esc(t.note) : '') + '</small></span><span class="num">' + fmtCHF.format(+t.amount || 0) + '</span></div>' +
    '<div class="dupbtns"><button class="btn primary" data-act="dupsave">Save anyway</button><button class="btn" data-act="dupopen" data-id="' + esc(t.id) + '">Open that one</button><button class="btn" data-act="cancel">Cancel</button></div></div>';
}

function dupCardHTML() {
  var P = dupPairs(); if (!P.length) return '';
  var when = function (p) { var a = pd(p.a.date), b = pd(p.b.date); return a.getTime() === b.getTime() ? periodDay(a) + ', twice' : periodDay(a) + ' and ' + periodDay(b); };
  return '<section class="card dupcard"><h3>Possible duplicates<span class="r">' + P.length + ' pair' + (P.length === 1 ? '' : 's') + '</span></h3>' +
    P.slice(0, 6).map(function (p) {
      return '<div class="duprow"><span><b>' + esc(p.b.description) + ' · ' + fmtCHF.format(+p.b.amount || 0) + '</b><small>' + when(p) + ' · ' + (p.b.account === 'credit_card' ? 'Credit card' : 'Debit card') + '</small></span>' +
        '<span class="dupbtns"><button class="btn" data-act="dupkeep" data-a="' + esc(p.a.id) + '" data-b="' + esc(p.b.id) + '">Keep both</button>' +
        '<button class="btn danger" data-act="dupdel" data-id="' + esc(p.b.id) + '" aria-label="Delete the later one">Delete one</button></span></div>';
    }).join('') + (P.length > 6 ? '<p class="soon">+ ' + (P.length - 6) + ' more</p>' : '') +
    '<p class="soon">“Keep both” remembers the pair. “Delete one” removes the later one; it stays in Recently deleted for 30 days.</p></section>';
}

export { findDuplicate, dupPairs, keepBoth, warnHTML, dupCardHTML };

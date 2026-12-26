// What you use (26.12.2026): which pages you open, how long you stay, how far you scroll, which sections you unfold
// and which buttons you tap. Counts only, no amounts or names. Kept on this phone by week, and once a week's numbers
// change they go to the Sheet (Settings › usage_<week>_<device>) when you leave the app, so Claude can read what sticks.
import { lsGet, lsSet, today } from './core.js';

var KEY = 'ff_use_v1', DEV_KEY = 'ff_use_dev', WEEKS = 26;
var cur = null;   // { page, t0, maxS }
var lastPush = 0, pushFn = null;

function dev() { var d = lsGet(DEV_KEY); if (!d) { d = Math.random().toString(36).slice(2, 8); lsSet(DEV_KEY, d); } return d; }
function weekKey(d) {   // ISO week, e.g. 2026-W52
  var t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())), n = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - n); var y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return t.getUTCFullYear() + '-W' + String(Math.ceil(((t - y0) / 864e5 + 1) / 7)).padStart(2, '0');
}
function load() { try { return JSON.parse(lsGet(KEY)) || {}; } catch (e) { return {}; } }
function week(S) { var k = weekKey(today()); S[k] = S[k] || { p:{}, f:{}, a:{} }; return S[k]; }
function save(S) {
  var ks = Object.keys(S).sort(); ks.slice(0, Math.max(0, ks.length - WEEKS)).forEach(function (k) { delete S[k]; });
  try { lsSet(KEY, JSON.stringify(S)); } catch (e) {}
}

// close the page you're leaving: time (a long idle stretch counts as 10 minutes at most) and how deep you scrolled
function closePage() {
  if (!cur) return;
  var secs = Math.min(600, Math.round((Date.now() - cur.t0) / 1000)), S = load(), W = week(S), p = W.p[cur.page] = W.p[cur.page] || [0, 0, 0];
  p[1] += secs; sessionSecs += secs; p[2] = Math.max(p[2], Math.round(cur.maxS * 10) / 10);
  save(S); cur = null;
}
function seen(page) {
  if (cur && cur.page === page) return;
  closePage();
  var S = load(), W = week(S), p = W.p[page] = W.p[page] || [0, 0, 0]; p[0]++; save(S);
  cur = { page:page, t0:Date.now(), maxS:0 };
}
function bump(kind, id) { if (!id) return; var S = load(), W = week(S); W[kind][id] = (W[kind][id] || 0) + 1; save(S); }
function foldOpened(id) { bump('f', (cur ? cur.page + '›' : '') + id); }
function tapped(act) { if (act && !/^(scrim|close|cancel)/.test(act)) bump('a', (cur ? cur.page + '›' : '') + act); }

// the Sheet copy: one row per week and device, sent when you leave the app after at least 30 seconds of use (a quick
// look rides along with the next longer visit), at most every 30 minutes; last week goes too if it changed since
var SENT_KEY = 'ff_use_sent', sessionSecs = 0;
function setPush(fn) { pushFn = fn; }
function push(force) {
  if (!pushFn || (!force && (sessionSecs < 30 || Date.now() - lastPush < 30 * 60e3))) return;
  var S = load(), sent = {}; try { sent = JSON.parse(lsGet(SENT_KEY)) || {}; } catch (e) {}
  var ks = Object.keys(S).sort().slice(-2), any = false;
  ks.forEach(function (k) { var v = JSON.stringify(S[k]); if (sent[k] === v) return; any = true; sent[k] = v; try { pushFn('usage_' + k + '_' + dev(), v); } catch (e) {} });
  if (any) { lastPush = Date.now(); Object.keys(sent).sort().slice(0, -4).forEach(function (k) { delete sent[k]; }); lsSet(SENT_KEY, JSON.stringify(sent)); }
}

if (typeof window !== 'undefined') {
  window.addEventListener('scroll', function () { if (cur) cur.maxS = Math.max(cur.maxS, (window.scrollY + window.innerHeight) / Math.max(1, window.innerHeight)); }, { passive:true });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') { var p = cur && cur.page; closePage(); if (p) cur = { page:p, t0:Date.now(), maxS:0 }; push(false); }
    else if (cur) cur.t0 = Date.now();
  });
}

function usageWeeks() { return load(); }
export { seen, foldOpened, tapped, setPush, push, usageWeeks, weekKey };

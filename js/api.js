// FlowFin · Talking to the Apps Script backend (never set a Content-Type header — Holotrack rule).
// Shared settings and state (DATA, UI, _cache, CATEGORIES …) are globals from js/config.js.
import { $, apiKey, apiUrl, esc, lsGet, lsSet, toast } from './core.js';
import { repairContribs } from './goals.js';
import { runJobs } from './jobs.js';
import { draw } from './nav.js';

// ─── network (never set a Content-Type header — Holotrack rule) ───────────
function setSync(state, msg) { UI.sync = state; UI.syncMsg = msg || ''; var el = $('syncState'); if (el) el.outerHTML = syncHTML(); }
function syncHTML() {
  var cls = UI.sync === 'ok' ? 'ok' : UI.sync === 'busy' ? 'busy' : UI.sync === 'err' ? 'err' : '';
  var n = outbox().length;
  var txt = UI.sync === 'busy' ? 'Syncing…' : n ? n + ' waiting to sync' : UI.sync === 'err' ? (UI.syncMsg || 'Offline') :
    UI.lastSync ? 'Synced ' + UI.lastSync.toLocaleTimeString('en-GB', { hour:'2-digit', minute:'2-digit' }) : 'Not synced';
  if (n && cls !== 'busy') cls = 'err';
  return '<span class="sync" id="syncState" title="' + esc(UI.syncMsg) + '"><i class="dot ' + cls + '"></i>' + esc(txt) + '</span>';
}
// force: read everything even if the Sheet says nothing changed (Settings → Reload data)
function loadAll(force) {
  setSync('busy');
  return (fastSync() ? fastFlush() : flushOutbox()).catch(function () {}).then(function () { return readAll(force); }).then(function (j) {
    if (!j.ok) throw new Error(j.error || 'Backend error');
    if (j.unchanged) { UI.lastSync = new Date(); setSync('ok'); runJobs(); return loadBank(force).then(function () { document.dispatchEvent(new Event('ff:loaded')); }); }   // the phone's copy is current: nothing to fetch
    applyData(j.data);
    keepWaiting();
    UI.rev = j.rev || ''; UI.fullAt = Date.now();
    persistCache();
    UI.lastSync = new Date();
    setSync('ok');
    draw();
    repairDuplicates();
    repairContribs();
    runJobs();
    return loadBank(force);
  }).then(function () { document.dispatchEvent(new Event('ff:loaded')); }).catch(function (e) {
    setSync('err', /access key/i.test(e.message) ? 'Add your access key in Settings' : 'Could not reach the Sheet: ' + e.message);
    if (/access key/i.test(e.message) && UI.page !== 'settings') { UI.page = 'settings'; draw(); }
  });
}
// When the Sheet already has rows this phone is still waiting to send, keep showing the local versions
function keepWaiting() {
  outbox().forEach(function (op) {
    var arr = DATA[op.table] = DATA[op.table] || [];
    if (op.action === 'deleteMany') { DATA[op.table] = arr.filter(function (r) { return op.ids.indexOf(r.id) < 0; }); return; }
    var id = op.action === 'delete' ? op.id : op.row.id, i = arr.findIndex(function (r) { return r.id === id; });
    if (op.action === 'delete') { if (i > -1) arr.splice(i, 1); }
    else if (i > -1) arr[i] = op.row; else arr.push(op.row);
  });
}
function post(body) {
  body.key = apiKey();
  return fetch(apiUrl(), { method:'POST', body:JSON.stringify(body) })
    .catch(function (e) { var err = new Error('no connection'); err.offline = true; throw err; })
    .then(function (r) { return r.json(); })
    .then(function (j) {
      if (!j.ok) throw new Error(j.error || 'Save failed');
      if (j.prevRev && j.prevRev === UI.rev) UI.rev = j.rev;   // our own change: the phone's copy is still current
      return j;
    });
}
// Read everything. The key goes in the request body, not the address; a backend from before 10.11.2026
// doesn't know "readAll" yet, so then the old way (key in the address) is used.
function readAll(force) {
  var body = { action:'readAll' };
  // "anything new since then?" — and every 6 hours a full read anyway, in case a change slipped past the counter
  if (!force && UI.rev && lsGet(MODE_KEY) !== 'classic' && Date.now() - (UI.fullAt || 0) < 6 * 3600e3) body.rev = UI.rev;
  if ((UI.api || 0) >= 10) body.skip = BANK;   // the bank history comes separately, only when it changed
  return post(body).then(function (j) { UI.backend = 'new'; UI.api = +j.api || 1; return j; }).catch(function (e) {
    if (e.offline || !/Unknown (table|action)/i.test(e.message)) throw e;
    UI.backend = 'old';
    return fetch(apiUrl() + '?key=' + encodeURIComponent(apiKey())).then(function (r) { return r.json(); });
  });
}
function applyData(d) {
  TABLES.forEach(function (t) {
    if (BANK.indexOf(t) > -1 && !(d && d[t])) { DATA[t] = DATA[t] || []; return; }   // not sent: keep the lines this phone has
    DATA[t] = (d && d[t]) || [];
  });
  UI.catTable = !!(d && Array.isArray(d.Category));
  applyCategories();
  var sd = (DATA.Settings || []).filter(function (s) { return s.key === 'period_start_day'; })[0];
  if (sd && +sd.value >= 1 && +sd.value <= 28) START_DAY = +sd.value;
}
// The phone keeps a copy so the app opens instantly. The small tables go to localStorage; the bank history (4.12.2026)
// goes to IndexedDB, written only when it changed: rewriting ~2 MB on every save made the app stall, and once
// localStorage was full the copy stopped updating, so every opening showed old numbers first.
function persistCache() {
  var small = {}; Object.keys(DATA).forEach(function (t) { if (BANK.indexOf(t) < 0) small[t] = DATA[t]; });
  _cache = { data:small, at:Date.now(), api:UI.api || 0, rev:UI.rev || '', fullAt:UI.fullAt || 0 };
  var txt = JSON.stringify(_cache);
  try { localStorage.setItem(CACHE_KEY, txt); } catch (e) { try { localStorage.removeItem(CACHE_KEY); } catch (x) {} }   // never leave an old copy behind
  saveBankSoon();
}
function bankSig() { return BANK.map(function (t) { var L = DATA[t] || [], u = '', g = 0; L.forEach(function (r) { if (r.updated_date > u) u = r.updated_date; g += String(r.grp || '').length + String(r.sub || '').length; }); return L.length + '/' + u + '/' + g; }).join('|') + '|' + (UI.brev || ''); }
var BANK_SIG = null, BANK_T = null;
function saveBankSoon() {
  if (BANK_SIG === null) return;   // the stored copy hasn't been read yet: don't overwrite it with nothing
  var s = bankSig(); if (s === BANK_SIG) return;
  clearTimeout(BANK_T); BANK_T = setTimeout(function () { var data = {}; BANK.forEach(function (t) { data[t] = DATA[t] || []; }); idbSet('bank', { data:data, brev:UI.brev || '', at:Date.now() }).then(function () { BANK_SIG = bankSig(); }); }, 400);
}
function idbOpen() { return new Promise(function (ok, no) { try { var q = indexedDB.open('flowfin', 1); q.onupgradeneeded = function () { q.result.createObjectStore('kv'); }; q.onsuccess = function () { ok(q.result); }; q.onerror = function () { no(q.error); }; } catch (e) { no(e); } }); }
function idbGet(k) { return idbOpen().then(function (db) { return new Promise(function (ok) { var q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = function () { ok(q.result); }; q.onerror = function () { ok(null); }; }); }).catch(function () { return null; }); }
function idbSet(k, v) { return idbOpen().then(function (db) { return new Promise(function (ok) { var tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = function () { ok(true); }; tx.onerror = tx.onabort = function () { ok(false); }; }); }).catch(function () { return false; }); }
// at start: the bank history from IndexedDB (an older copy inside localStorage is moved over once)
var BANK_BOOT = null;
function bootBank() {
  if (BANK_BOOT) return BANK_BOOT;
  BANK_BOOT = idbGet('bank').then(function (b) {
    // lines already here (an older copy from localStorage, or the Sheet answered first) win over the stored copy
    var have = BANK.some(function (t) { return (DATA[t] || []).length; });
    if (b && b.data && !have) { BANK.forEach(function (t) { DATA[t] = b.data[t] || []; }); UI.brev = b.brev || ''; }
    BANK_SIG = have ? '' : bankSig();
    if (have) persistCache();   // store them in IndexedDB, and take them out of localStorage
    if (UI.page === 'joint' && (b || have)) draw();
  });
  return BANK_BOOT;
}
// the bank history from the Sheet, only when its own counter changed (backend API 10)
var BANK_READY = null;
function loadBank(force) {
  BANK_READY = bootBank().then(function () {
    if ((UI.api || 0) < 10) return;
    return post({ action:'readBank', brev:force ? '' : (UI.brev || '') }).then(function (j) {
      if (j.unchanged) return;
      BANK.forEach(function (t) { DATA[t] = (j.data && j.data[t]) || []; });
      UI.brev = j.brev || ''; persistCache();
      if (UI.page === 'joint') draw();
    });
  }).catch(function () {});
  return BANK_READY;
}
function bankReady() { return BANK_READY || bootBank(); }

var PENDING = {};   // temporary id → promise of the saved row, so a quick second edit updates instead of duplicating
function saveRow(table, row) {
  if (fastSync()) return fastSave(table, row);
  if (table === 'Transaction' && row.id && queued(row.id)) return queueSave(table, row);   // still waiting: update the waiting copy
  if (row.id && /^tmp-/.test(row.id) && PENDING[row.id]) {
    return PENDING[row.id].then(function (real) { return saveRow(table, Object.assign({}, row, { id:real.id, created_date:real.created_date })); });
  }
  var isNew = !row.id || /^tmp-/.test(row.id);
  var tmpId = isNew ? ('tmp-' + Date.now() + Math.floor(Math.random() * 1000)) : row.id;
  var arr = DATA[table] = DATA[table] || [];
  var oldId = row.id, idx = arr.findIndex(function (r) { return r.id === (oldId || tmpId); });
  var before = idx > -1 ? arr[idx] : null;
  var local = Object.assign({}, row, { id: tmpId });
  if (idx > -1) arr[idx] = local; else arr.push(local);
  draw();
  setSync('busy');
  var send = Object.assign({}, row); if (isNew) delete send.id;
  var p = post({ action:'upsert', table:table, row:send }).then(function (j) {
    if (!j || !j.row) throw new Error('the backend did not return the saved row');
    var i = arr.findIndex(function (r) { return r && r.id === tmpId; });
    if (i > -1) arr[i] = j.row; else arr.push(j.row);
    if (isNew && oldId && /^tmp-/.test(oldId)) deleteRow(table, oldId, true);   // a stale temporary row from an old bug
    delete PENDING[tmpId];
    persistCache(); UI.lastSync = new Date(); setSync('ok'); draw();
    return j.row;
  }).catch(function (e) {
    delete PENDING[tmpId];
    if (e.offline && table === 'Transaction') return queueSave(table, Object.assign({}, row, { id:tmpId }), isNew);
    // put things back the way the Sheet has them, so the screen never shows a change that wasn't saved
    var i = arr.findIndex(function (r) { return r && r.id === tmpId; });
    if (i > -1) { if (before) arr[i] = before; else arr.splice(i, 1); }
    delete PENDING[tmpId];
    setSync('err', e.message); draw();
    toast('Not saved: ' + e.message + '. Check Settings → Test connection.');
    throw e;
  });
  if (isNew) PENDING[tmpId] = p;
  return p;
}

// Clean up duplicate rows left by the old quick-edit bug (temporary ids written to the Sheet).
// For each natural key the newest row wins; it is kept under a proper id and the others are removed.
var NATURAL_KEY = { Budget:function (r) { return r.category ? r.category + '|' + String(r.period || '').slice(0, 10) : ''; }, Rule:'match', Subscription:'name', Settings:'key' };
var REPAIRING = false;
function repairDuplicates() {
  if (REPAIRING) return;
  var jobs = [];
  Object.keys(NATURAL_KEY).forEach(function (t) {
    var k = NATURAL_KEY[t], groups = {};
    (DATA[t] || []).forEach(function (r) { var v = String((typeof k === 'function' ? k(r) : r[k]) || '').trim().toLowerCase(); if (v) (groups[v] = groups[v] || []).push(r); });
    Object.keys(groups).forEach(function (v) {
      var g = groups[v];
      if (g.length < 2 && !/^tmp-/.test(g[0].id)) return;
      var newest = g.slice().sort(function (a, b) { return String(b.updated_date) < String(a.updated_date) ? -1 : 1; })[0];
      var keep = g.filter(function (r) { return !/^tmp-/.test(r.id); })[0];
      var row = Object.assign({}, newest, { id: keep ? keep.id : '' });
      g.forEach(function (r) { if (!keep || r.id !== keep.id) jobs.push({ del:[t, r.id] }); });
      jobs.unshift({ save:[t, row] });
    });
  });
  if (!jobs.length) return;
  REPAIRING = true;
  var chain = Promise.resolve();
  jobs.forEach(function (j) {
    chain = chain.then(function () { return j.save ? saveRow(j.save[0], j.save[1]) : deleteRow(j.del[0], j.del[1], true); });
  });
  chain.then(function () { toast('Cleaned up ' + jobs.filter(function (j) { return j.del; }).length + ' duplicate rows'); })
    .catch(function () {}).then(function () { REPAIRING = false; });
}
function deleteRow(table, id, quiet) {
  if (fastSync()) return fastDelete(table, [id]);
  if (table === 'Transaction' && queued(id) && /^tmp-/.test(id)) {   // never reached the Sheet: just forget it
    setOutbox(outbox().filter(function (op) { return !(op.row && op.row.id === id); }));
    DATA[table] = (DATA[table] || []).filter(function (r) { return r.id !== id; }); persistCache(); draw(); setSync(UI.sync);
    return Promise.resolve();
  }
  var arr = DATA[table] || [];
  var i = arr.findIndex(function (r) { return r.id === id; });
  var removed = i > -1 ? arr.splice(i, 1)[0] : null;
  draw(); setSync('busy');
  return post({ action:'delete', table:table, id:id }).then(function () {
    if (queued(id)) setOutbox(outbox().filter(function (op) { return !(op.row && op.row.id === id); }));
    persistCache(); UI.lastSync = new Date(); setSync('ok');
  }).catch(function (e) {
    if (e.offline && table === 'Transaction') {
      setOutbox(outbox().filter(function (op) { return !(op.row && op.row.id === id); }).concat([{ table:table, action:'delete', id:id, at:Date.now() }]));
      persistCache(); setSync('err', 'Offline'); toast('Deleted on this phone; the Sheet is updated when you’re back online'); return;
    }
    if (removed) arr.splice(i, 0, removed);
    setSync('err', e.message); toast('Not deleted: ' + e.message); draw();
  });
}
// Several rows of one table at once. Backends before API 3 get one request per row.
function deleteMany(table, ids) {
  ids = ids.filter(function (id) { return !/^tmp-/.test(id); });
  if (!ids.length) return Promise.resolve();
  if (fastSync()) return fastDelete(table, ids);
  if ((UI.api || 1) < 3) { var chain = Promise.resolve(); ids.forEach(function (id) { chain = chain.then(function () { return deleteRow(table, id, true); }); }); return chain; }
  var arr = DATA[table] || [], gone = {}; ids.forEach(function (id) { gone[id] = true; });
  var removed = arr.filter(function (r) { return gone[r.id]; });
  DATA[table] = arr.filter(function (r) { return !gone[r.id]; });
  draw(); setSync('busy');
  return post({ action:'deleteMany', table:table, ids:ids }).then(function () {
    persistCache(); UI.lastSync = new Date(); setSync('ok');
  }).catch(function (e) {
    DATA[table] = (DATA[table] || []).concat(removed);
    setSync('err', e.message); toast('Not deleted: ' + e.message); draw();
  });
}

// ─── Offline: transactions added or changed without signal wait on this phone and are sent later ───
// Kept in the browser (survives closing the app). Sent in order before every load, and when the phone is back online.
var OUTBOX_KEY = 'ff_outbox_v1', FLUSHING = null;
function outbox() { try { return JSON.parse(lsGet(OUTBOX_KEY) || '[]') || []; } catch (e) { return []; } }
function setOutbox(list) { lsSet(OUTBOX_KEY, JSON.stringify(list)); }
function queued(id) { return outbox().some(function (op) { return (op.row && op.row.id === id) || op.id === id; }); }
function queueSave(table, row, isNew) {
  var list = outbox(), arr = DATA[table] = DATA[table] || [];
  var j = list.findIndex(function (op) { return op.action === 'upsert' && op.row.id === row.id; });
  if (j > -1) list[j].row = row; else list.push({ table:table, action:'upsert', row:row, at:Date.now() });
  setOutbox(list);
  var i = arr.findIndex(function (r) { return r.id === row.id; }); if (i > -1) arr[i] = row; else arr.push(row);
  persistCache(); setSync('err', 'Offline'); draw();
  toast('No connection: saved on this phone, sent to the Sheet when you’re back online');
  return Promise.resolve(row);
}
function flushOutbox() {
  if (FLUSHING) return FLUSHING;
  var list = outbox(); if (!list.length) return Promise.resolve();
  var chain = Promise.resolve();
  list.forEach(function (op) {
    chain = chain.then(function () {
      var send = op.action === 'deleteMany' ? { action:'deleteMany', table:op.table, ids:op.ids } : op.action === 'delete' ? { action:'delete', table:op.table, id:op.id }
        : { action:'upsert', table:op.table, row:/^tmp-/.test(op.row.id) ? Object.assign({}, op.row, { id:undefined }) : op.row };
      return post(send).then(function (j) {
        var arr = DATA[op.table] = DATA[op.table] || [];
        if (op.action === 'upsert' && j.row) { var i = arr.findIndex(function (r) { return r.id === op.row.id; }); if (i > -1) arr[i] = j.row; else arr.push(j.row); }
        // done: take it off the list straight away, so a failure later never sends it twice
        setOutbox(outbox().filter(function (x) { return !(x.at === op.at && x.action === op.action && (x.id || x.row.id) === (op.id || op.row.id)); }));
      });
    });
  });
  FLUSHING = chain.then(function () { persistCache(); UI.lastSync = new Date(); setSync('ok'); draw(); toast('Sent ' + list.length + ' waiting change' + (list.length > 1 ? 's' : '') + ' to the Sheet'); })
    .catch(function (e) { setSync('err', e.offline ? 'Offline' : e.message); throw e; })
    .then(function (v) { FLUSHING = null; return v; }, function (e) { FLUSHING = null; throw e; });
  return FLUSHING;
}
window.addEventListener('online', function () { (fastSync() ? fastFlush() : flushOutbox()).catch(function () {}); });

// ─── Fast sync (backend API 4) ─────────────────────────────────────────────
// Every change lands on the phone first and goes into the outbox; the outbox is sent as one request
// a moment later (several quick changes travel together). New rows get their id here, so there are no
// temporary ids. Opening the app asks the Sheet "anything new since <rev>?" and usually gets "no"
// without Google opening the Sheet. Settings can switch back to the classic way.
var MODE_KEY = 'ff_sync_mode', NEXT = null, FAST_FLUSHING = null;
function fastSync() { return (UI.api || 1) >= 4 && lsGet(MODE_KEY) !== 'classic'; }
function newId() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
}
function sameOp(a, b) { return a.at === b.at && a.action === b.action && a.table === b.table; }
function fastSave(table, row) {
  var arr = DATA[table] = DATA[table] || [];
  var isNew = !row.id || /^tmp-/.test(row.id), id = isNew ? newId() : row.id;
  var i = arr.findIndex(function (r) { return r.id === (row.id || id); }), before = i > -1 ? arr[i] : null;
  var local = Object.assign({}, row, { id:id });
  if (!before && !local.created_date) local.created_date = new Date().toISOString();
  if (i > -1) arr[i] = local; else arr.push(local);
  var list = outbox(), j = list.findIndex(function (op) { return op.action === 'upsert' && op.table === table && op.row.id === id; });
  // a change to a row that is still waiting replaces it (keeps what it was before the first change)
  if (j > -1) { list[j].row = local; list[j].at = Date.now() + Math.random(); }
  else list.push({ table:table, action:'upsert', row:local, at:Date.now() + Math.random(), before:before, fresh:isNew });
  setOutbox(list); persistCache(); setSync('busy'); draw();
  return scheduleFlush().then(function (out) {
    var k = table + '|' + id;
    if (out.errors[k]) throw new Error(out.errors[k]);
    return out.rows[k] || (DATA[table] || []).filter(function (r) { return r.id === id; })[0] || local;
  }, function (e) { waitingToast(e); return local; });
}
function fastDelete(table, ids) {
  var arr = DATA[table] = DATA[table] || [], gone = {}; ids.forEach(function (id) { gone[id] = true; });
  var removed = arr.filter(function (r) { return gone[r.id]; });
  DATA[table] = arr.filter(function (r) { return !gone[r.id]; });
  var list = outbox(), neverSent = {};
  // rows that never reached the Sheet are simply forgotten
  list = list.filter(function (op) {
    if (op.table !== table || op.action !== 'upsert' || !gone[op.row.id]) return true;
    if (op.fresh) neverSent[op.row.id] = true;   // made on this phone and not sent yet
    return false;
  });
  var send = ids.filter(function (id) { return !neverSent[id] && !/^tmp-/.test(id); });
  if (send.length) list.push(send.length === 1 ? { table:table, action:'delete', id:send[0], at:Date.now() + Math.random(), before:removed }
                                               : { table:table, action:'deleteMany', ids:send, at:Date.now() + Math.random(), before:removed });
  setOutbox(list); persistCache(); draw();
  if (!send.length) return Promise.resolve();
  setSync('busy');
  return scheduleFlush().then(function () {}, waitingToast);
}
function waitingToast(e) { toast(e.offline ? 'No connection: saved on this phone, sent to the Sheet when you’re back online' : 'Saved on this phone; the Sheet answered “' + e.message + '”, trying again later'); }
// changes made within a quarter second travel together
function scheduleFlush() {
  if (NEXT) return NEXT.p;
  var d = NEXT = {}; d.p = new Promise(function (res, rej) { d.res = res; d.rej = rej; });
  setTimeout(function () { NEXT = null; fastFlush().then(d.res, d.rej); }, 250);
  return d.p;
}
function fastFlush() {
  if (FAST_FLUSHING) return FAST_FLUSHING.catch(function () {}).then(function () { return outbox().length ? fastFlush() : { rows:{}, errors:{} }; });
  var ops = outbox(); if (!ops.length) return Promise.resolve({ rows:{}, errors:{} });
  var send = ops.map(function (op) {
    if (op.action === 'upsert') { var r = Object.assign({}, op.row); if (/^tmp-/.test(r.id)) delete r.id; return { action:'upsert', table:op.table, row:r }; }
    return op.action === 'delete' ? { action:'delete', table:op.table, id:op.id } : { action:'deleteMany', table:op.table, ids:op.ids };
  });
  setSync('busy');
  FAST_FLUSHING = post({ action:'batch', ops:send }).then(function (j) {
    var out = { rows:{}, errors:{} }, res = j.results || [], left = outbox(), failed = [];
    ops.forEach(function (op, k) {
      var r = res[k] || { ok:false, error:'no answer from the Sheet' };
      left = left.filter(function (x) { return !sameOp(x, op); });
      var arr = DATA[op.table] = DATA[op.table] || [];
      if (r.ok) {
        if (op.action !== 'upsert' || !r.row) return;
        out.rows[op.table + '|' + op.row.id] = r.row;
        var newer = left.some(function (x) { return x.action === 'upsert' && x.table === op.table && x.row.id === op.row.id; });
        var i = arr.findIndex(function (x) { return x.id === op.row.id; });
        if (!newer && i > -1) arr[i] = r.row;   // the Sheet's copy, with its dates
        if (/^tmp-/.test(op.row.id) && i > -1) arr[i] = r.row;
        return;
      }
      // the Sheet refused this one: put the screen back the way the Sheet has it
      out.errors[op.table + '|' + (op.row ? op.row.id : op.id || '')] = r.error; failed.push(r.error);
      if (op.action === 'upsert') { var i2 = arr.findIndex(function (x) { return x.id === op.row.id; }); if (i2 > -1) { if (op.before) arr[i2] = op.before; else arr.splice(i2, 1); } }
      else DATA[op.table] = arr.concat(op.before || []);
    });
    setOutbox(left);
    persistCache(); UI.lastSync = new Date();
    if (failed.length) { setSync('err', failed[0]); toast('Not saved: ' + failed[0]); } else setSync(left.length ? 'busy' : 'ok');
    draw();
    return out;
  }, function (e) { setSync('err', e.offline ? 'Offline' : e.message); throw e; })
    .then(function (v) { FAST_FLUSHING = null; return v; }, function (e) { FAST_FLUSHING = null; throw e; });
  return FAST_FLUSHING;
}
// back in the app after a while: check for changes (cheap when there are none)
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState === 'visible' && apiKey() && (!UI.lastSync || Date.now() - UI.lastSync > 30000)) loadAll();
});

// Categories from the Sheet's Category tab (when it has rows); otherwise the built-in list
function applyCategories() {
  var rows = (DATA.Category || []).filter(function (r) { return String(r.category || '').trim(); });
  var next = {}, moved = (DATA.Settings || []).some(function (s) { return s.key === 'job_categories_sheet' && String(s.value) === '1'; });
  if (rows.length && !moved) {   // move not finished: built-in list plus anything already in the tab, so nothing goes missing
    next = JSON.parse(JSON.stringify(BUILTIN_CATEGORIES));
    rows.forEach(function (r) { var c = String(r.category).trim(), sub = String(r.subcategory || '').trim(); next[c] = next[c] || []; if (sub && next[c].indexOf(sub) < 0) next[c].push(sub); });
  } else if (rows.length) {
    rows.slice().sort(function (a, b) { return (+a.sort || 0) - (+b.sort || 0); }).forEach(function (r) {
      var c = String(r.category).trim(), sub = String(r.subcategory || '').trim();
      next[c] = next[c] || []; if (sub && next[c].indexOf(sub) < 0) next[c].push(sub);
    });
    Object.keys(BUILTIN_CATEGORIES).forEach(function (c) { if (!next[c]) next[c] = BUILTIN_CATEGORIES[c].slice(); });   // a category added in a newer version shows before its rows are written (23.12.2026)
  } else next = JSON.parse(JSON.stringify(BUILTIN_CATEGORIES));
  Object.keys(CATEGORIES).forEach(function (k) { delete CATEGORIES[k]; });
  Object.keys(next).forEach(function (k) { CATEGORIES[k] = next[k]; });
}

export { bootBank, bankReady, loadBank, fastSync, MODE_KEY, fastFlush, readAll, applyCategories, outbox, flushOutbox, setSync, syncHTML, loadAll, post, applyData, persistCache, PENDING, saveRow, NATURAL_KEY, REPAIRING, repairDuplicates, deleteRow, deleteMany };

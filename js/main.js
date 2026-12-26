// FlowFin · Entry point: delegated events and boot. Loaded by index.html after js/config.js.
// Shared settings and state (DATA, UI, _cache, CATEGORIES …) are globals from js/config.js.
import { taxPackList, taxDocToggle } from './taxpack.js';
import { markPaid, writeOff } from './owed.js';
import { normDesc, recurringItems } from './recurring.js';
import { emptyBin, forget, removeWithUndo, restore } from './bin.js';
import { setAnomaly } from './anomalies.js';
import { MODE_KEY, applyData, bootBank, deleteRow, loadAll, post, saveRow } from './api.js';
import { LOCK_KEY, PLAN_CATS, planChange, planFit, planPaint, planSave, saveBudget } from './budgets.js';
import { netSavingsChart, setHistRange } from './charts.js';
import { sortAll, sortPut } from './sortold.js';
import { planAct } from './plan90.js';
import { $, apiUrl, calcTotals, esc, fmtCHF, lsGet, lsSet, periodAt, periodModel, toast, today, txs, ymd } from './core.js';
import { COLL_KEY, DCHART_KEY, FOLD_KEY, PROJ_KEY, foldState, periodDay, savingsChart, dashboardCharts } from './dashboard.js';
import { GFORM, addFixed, closeGForm, deleteGoal, drawGoal, goalPeriods, openGoal, readGoal, recordContribs, saveGoal } from './goals.js';
import { importFiles } from './import.js';
import { draw, drawNav, go } from './nav.js';
import { saveSetting } from './settings.js';
import { foldOpened, setPush, tapped } from './usage.js';
setPush(function (k, v) { if ((UI.api || 0) >= 4) saveSetting(k, v).catch(function () {}); });
import { wiAct } from './whatif.js';
import { addFromCode, addManual, ideas, loadPrices, syncInbox, trigUp, trigSave, trigDel, propsApply, propTotal, dedupeIdeas, blToggle, blRecord } from './ideas.js';
import { lastSalary } from './payday.js';
import { KNOWN, parsePaste, readForm as hdReadForm, taxTSV, trades } from './holdings.js';
import { addAlways, jointRefundRow, setResolved, toggleJoint } from './joint.js';
import { behaviourModel, quickSave, readBhForm, saleRow, saveLabel, wantPark, wantDone } from './behaviour.js';
import { startMic, voicePreview } from './voicetest.js';
import { keepBoth } from './dupes.js';
import { importFile, logPayback, saveImport, saveOverride, saveSavingsEntry, saveSubChoice, budSave } from './jointacct.js';
import { applyPending, dropPending } from './snapimport.js';
import { FORM, addCustomSub, autofill, fxInfo, paintTagChips, searchWithout, toggleTag, closeModal, drawModal, filteredTx, hideSugg, openTx, paintSugg, pickSugg, readForm, recalcFx, ruleFromForm, saveForm, saveMany, splitRest, subsOf, suggestedRules, tagsOf } from './transactions.js';
import { WFORM, accounts, closeWForm, deleteAcct, drawAcct, isArchived, openAcct, openUpdate, readAcct, saveAcct, saveUpdate } from './wealth.js';

// ─── events (delegated) ───────────────────────────────────────────────────
document.addEventListener('click', function (e) {
  if (UI.moreOpen && !e.target.closest('#bottomnav')) { UI.moreOpen = false; drawNav(); }
  var n = e.target.closest('[data-nav]'); if (n) return go(n.getAttribute('data-nav'));
  var tx = e.target.closest('[data-tx]'); if (tx) return openTx(tx.getAttribute('data-tx'));
  var dr = e.target.closest('[data-drill]'); if (dr) return openDrill(dr);
  var ty = e.target.closest('[data-type]'); if (ty && FORM) { readForm(); FORM.type = ty.getAttribute('data-type'); return drawModal(); }
  var a = e.target.closest('[data-act]'); if (!a) return;
  var act = a.getAttribute('data-act'); try { tapped(act); } catch (x) {}
  if (act === 'scrim' && e.target === a) return closeModal();
  if (act === 'prev') { UI.periodOffset--; return draw(); }
  if (act === 'next') { UI.periodOffset++; return draw(); }
  if (act === 'addtx') return openTx(null);
  if (act === 'vtmic') return startMic();
  if (act === 'cancel') return closeModal();
  if (act === 'save') return saveForm();
  if (act === 'dupsave' && FORM) { readForm(); FORM._dupOk = true; return saveForm(); }
  if (act === 'dupopen') { var dt = txs().filter(function (t) { return t.id === a.getAttribute('data-id'); })[0]; closeModal(); if (dt) openTx(dt.id); return; }
  if (act === 'dupkeep') return keepBoth(a.getAttribute('data-a'), a.getAttribute('data-b')).then(function () { toast('Kept both'); draw(); });
  if (act === 'dupdel') { var dd = txs().filter(function (t) { return t.id === a.getAttribute('data-id'); })[0]; if (!dd) return; return removeWithUndo('“' + dd.description + '”', [['Transaction', dd.id]]); }
  if (act === 'del') { readForm(); FORM._confirmDelete = true; return drawModal(); }
  if (act === 'delno') { readForm(); FORM._confirmDelete = false; return drawModal(); }
  if (act === 'delyes') { var id = FORM.id, d = FORM.description; closeModal(); return removeWithUndo('“' + (d || 'Transaction') + '”', [['Transaction', id]]); }
  if (act === 'wkmail') return saveSetting('weekly_email', a.getAttribute('data-v')).then(function () { toast(a.getAttribute('data-v') === 'off' ? 'Weekly e-mail off' : 'Weekly e-mail on'); draw(); });
  if (act === 'morenav') { UI.moreOpen = !UI.moreOpen; return drawNav(); }
  if (act === 'taxrate') { UI.taxEdit = !UI.taxEdit; return draw(); }
  if (act === 'taxsave') { var tr = parseFloat((($('taxIn') || {}).value || '').replace(',', '.')); if (!(tr >= 0 && tr < 60)) return toast('Enter a percent, e.g. 27'); UI.taxEdit = false; return saveSetting('marginal_tax', tr ? String(tr) : '').then(function () { toast('Tax rate saved'); draw(); }); }
  if (act === 'snapapply') return applyPending();
  if (act === 'snapdrop') return dropPending();
  if (act === 'jtacct') { UI.jtAcct = a.getAttribute('data-v'); UI.jtMonth = UI.jtMonth === 'years' ? 'years' : ''; UI.jtOnly = null; UI.jtYOpen = {}; UI.jtFilter = ''; UI.jtQ = ''; UI.jtImport = null; UI.jtEdit = ''; return draw(); }
  if (act === 'jtmonth') { UI.jtMonth = a.getAttribute('data-v'); UI.jtAll = false; return draw(); }
  if (act === 'jtprojy') { UI.jtProjY = +a.getAttribute('data-v'); return draw(); }   // account projections (4.12.2026)
  if (act === 'jtsavacct') { var sid = ($('jtSavAcct') || {}).value; return sid ? saveSavingsEntry(sid) : null; }
  if (act === 'jtsavnone') return saveSavingsEntry('none');
  if (act === 'jtfixall') { UI.jtFixAll = true; return draw(); }
  if (act === 'jtelseyr') { UI.jtElseYr = a.getAttribute('data-v') === '1'; return draw(); }
  if (act === 'jtelse') { var eg = a.getAttribute('data-v'); UI.jtElse = UI.jtElse === eg ? null : eg; return draw(); }
  if (act === 'jtotmode') { UI.jtOtMode = a.getAttribute('data-v'); return draw(); }
  if (act === 'jtsmooth') { UI.jtSmooth = +a.getAttribute('data-v'); return draw(); }   // Over time chart (4.12.2026)
  if (act === 'jtrange') { UI.jtRange = +a.getAttribute('data-v'); return draw(); }
  if (act === 'jtonly') { var g = a.getAttribute('data-v'); UI.jtOnly = UI.jtOnly === g ? null : g; return draw(); }
  if (act === 'jtyg') { UI.jtYOpen = UI.jtYOpen || {}; var yg = a.getAttribute('data-v'); UI.jtYOpen[yg] = !UI.jtYOpen[yg]; return draw(); }
  if (act === 'jtfilter') { UI.jtFilter = a.getAttribute('data-v'); UI.jtAll = false; return draw(); }
  if (act === 'jtall') { UI.jtAll = true; return draw(); }
  if (act === 'jtedit') { UI.jtEdit = a.getAttribute('data-id') || ''; return draw(); }
  if (act === 'jtsave') return saveOverride(a.getAttribute('data-id'), ($('jtsub') || {}).value);
  if (act === 'jtlog') return logPayback(a.getAttribute('data-id'));
  if (act === 'jtimpno') { UI.jtImport = null; return draw(); }
  if (act === 'jtimpsave') { if ((UI.api || 0) < ((UI.jtAcct || 'joint') === 'personal' ? 9 : 8)) return toast('Update the Apps Script first: paste the new Code.gs and deploy a new version'); return saveImport(); }
  if (act === 'owedsort') { UI.owedSort = a.getAttribute('data-v'); return draw(); }
  if (act === 'binempty') { UI.binAsk = true; return draw(); }
  if (act === 'binemptyno') { UI.binAsk = false; return draw(); }
  if (act === 'binemptyyes') { UI.binAsk = false; return emptyBin(); }
  if (act === 'binrestore') return restore(a.getAttribute('data-key'));
  if (act === 'binforget') return forget(a.getAttribute('data-key'));
  if (act === 'saveurl') { lsSet(URL_KEY, $('surl').value.trim()); lsSet(KEY_KEY, $('skey').value.trim()); toast('Connection saved'); return loadAll(); }
  if (act === 'b44') {
    var bo = $('b44Out'); bo.textContent = 'Pulling from Base44…'; a.disabled = true;
    post({ action:'syncBase44' }).then(function (j) {
      var r = j.result; bo.innerHTML = '<span class="pos">Done.</span> ' + r.added + ' new, ' + r.updated + ' changed, ' + r.removed + ' removed.';
      return loadAll();
    }).catch(function (err) { bo.innerHTML = '<span class="neg">' + esc(err.message) + '</span>'; })
      .then(function () { var b = document.querySelector('[data-act=b44]'); if (b) b.disabled = false; });
    return;
  }
  if (act === 'reload') return loadAll(true);
  if (act === 'syncmode') { lsSet(MODE_KEY, a.getAttribute('data-v') === 'classic' ? 'classic' : ''); toast(a.getAttribute('data-v') === 'classic' ? 'Classic sync: every save goes straight to the Sheet' : 'Fast sync on'); return loadAll(true); }
  if (act === 'mkrule') return ruleFromForm();
  if (act === 'wupdate') return openUpdate(a.dataset.month);
  if (act === 'gnew') return openGoal(null);
  if (act === 'anf') { UI.anFilter = a.getAttribute('data-v'); return draw(); }
  if (act === 'uppaid') {        // log the late item as paid: the add form opens filled in
    var lu = (UI.upLate || [])[+a.getAttribute('data-i')]; if (!lu) return;
    var rr = lu.r; openTx(null);
    Object.assign(FORM, { description:rr.name, amount:Math.round(rr.amount * 100) / 100, type:rr.type || 'expense', category:rr.category || FORM.category, subcategory:rr.subcategory || FORM.subcategory, account:rr.account || FORM.account, date:ymd(today()) });
    return drawModal();
  }
  if (act === 'upskip') { var ls = (UI.upLate || [])[+a.getAttribute('data-i')]; if (!ls) return; return saveSetting(ls.skip, '1').then(function () { toast(ls.name + ': skipped for ' + periodDay(ls.d)); }); }
  if (act === 'gfix') return addFixed(a.getAttribute('data-id'));
  if (act === 'warch' || act === 'wunarch') {
    var aid = a.getAttribute('data-id'), ae = accounts().filter(function (x) { return x.id === aid; })[0]; if (!ae) return;
    var arc = isArchived(ae); if (act === 'warch') closeWForm();
    return saveSetting('acct_archived_' + aid, arc ? '' : '1').then(function () { toast(ae.name + (arc ? ' restored' : ' archived')); });
  }
  if (act === 'pllock') { var lk = a.getAttribute('data-k'); UI.plan.locks[lk] = !UI.plan.locks[lk]; try { lsSet(LOCK_KEY, JSON.stringify(UI.plan.locks)); } catch (e) {} return draw(); }
  if (act === 'plfit') { planFit(); return planPaint(); }
  if (act === 'plreset') { UI.plan = null; return draw(); }
  if (act === 'plsave') return planSave();
  if (act === 'dchart') { try { lsSet(DCHART_KEY, a.getAttribute('data-v')); } catch (e) {} if (CHARTS.daily) { CHARTS.daily.destroy(); delete CHARTS.daily; } return draw(); }
  if (act === 'sugg') return pickSugg(+a.getAttribute('data-i'));
  if (act === 'newsubadd') return addCustomSub();
  if (act === 'qmore' && FORM) { readForm(); FORM._quick = false; drawModal(); var c = $('mcat'); if (c) c.focus(); return; }
  if (act === 'newsubx') { readForm(); FORM._newsub = false; return drawModal(); }
  if (act === 'ftoggle') { UI.fOpen = !UI.fOpen; return draw(); }
  if (act === 'p90done' || act === 'p90half' || act === 'p90raise' || act === 'p90sun') return planAct(act, a.getAttribute('data-v')).then(function () { draw(); });   // 90-day plan (17.12.2026)
  if (act === 'soput') return sortPut(a.getAttribute('data-id'), a.getAttribute('data-p'));   // old lines to sort (17.12.2026)
  if (act === 'soall') return sortAll();
  if (act === 'sono') { UI.sortOffer = null; return draw(); }
  if (act === 'somore') { UI.sortMore = true; return draw(); }
  if (act === 'txtab') { UI.txTab = a.getAttribute('data-v'); window.scrollTo(0, 0); return draw(); }
  if (act === 'anset') return setAnomaly(a.getAttribute('data-id'), a.getAttribute('data-v'));
  if (act === 'gedit') return openGoal(a.getAttribute('data-id'));
  if (act === 'gscrim' && e.target === a) return closeGForm();
  if (act === 'gcancel') return closeGForm();
  if (act === 'gsave') return saveGoal();
  if (act === 'gdel') { readGoal(); GFORM.confirm = true; return drawGoal(); }
  if (act === 'gdelno') { readGoal(); GFORM.confirm = false; return drawGoal(); }
  if (act === 'gdelyes') return deleteGoal();
  if (act === 'grec') { a.disabled = true; return recordContribs(a.getAttribute('data-id'), [a.getAttribute('data-k')]); }
  if (act === 'grecall') {
    var gg = (DATA.FinancialGoal || []).filter(function (x) { return x.id === a.getAttribute('data-id'); })[0];
    a.disabled = true;
    return recordContribs(gg.id, goalPeriods(gg).map(function (x) { return x.key; }));
  }
  if (act === 'waddacct') return openAcct(null);
  if (act === 'weditacct') return openAcct(a.getAttribute('data-id'));
  if (act === 'wscrim' && e.target === a) return closeWForm();
  if (act === 'wcancel') return closeWForm();
  if (act === 'wsaveupdate') return saveUpdate();
  if (act === 'wsaveacct') return saveAcct();
  if (act === 'wdel') { readAcct(); WFORM.confirm = true; return drawAcct(); }
  if (act === 'wdelno') { readAcct(); WFORM.confirm = false; return drawAcct(); }
  if (act === 'wdelyes') return deleteAcct();
  if (act === 'projbasis') { lsSet(PROJ_KEY, a.getAttribute('data-v')); return draw(); }
  if (act === 'splitstart' && FORM) { readForm(); FORM._split = [{ category:FORM.category === 'Family Infrastructure' ? 'Personal Cash' : 'Family Infrastructure', subcategory:'', amount:'' }]; FORM._split[0].subcategory = subsOf(FORM._split[0].category)[0] || ''; drawModal(); var s0 = $('sp_a0'); if (s0) s0.focus(); return; }
  if (act === 'splitadd' && FORM) { readForm(); FORM._split.push({ category:'Personal Cash', subcategory:subsOf('Personal Cash')[0] || '', amount:'' }); return drawModal(); }
  if (act === 'splitdel' && FORM) { readForm(); FORM._split.splice(+a.getAttribute('data-i'), 1); if (!FORM._split.length) FORM._split = null; return drawModal(); }
  if (act === 'splitoff' && FORM) { readForm(); FORM._split = null; return drawModal(); }
  if (act === 'minibh') { UI.bhChart = 'days'; UI.bhRange = 30; return go('behaviour'); }   // Today › mini day-by-day (26.12.2026)
  if (act === 'byday') { UI.byDay = a.getAttribute('data-v'); lsSet('ff_byday', UI.byDay); return draw(); }   // Spending › By day (26.12.2026)
  if (act === 'folddef') { lsSet('ff_fold_default', a.getAttribute('data-v')); try { localStorage.removeItem(FOLD_KEY); } catch (e) {} return draw(); }   // 26.12.2026
  if (act === 'theme') { try { localStorage.setItem(THEME_KEY, a.getAttribute('data-v')); } catch (e) {} applyTheme(); return draw(); }
  if (act === 'fxcalc' && FORM) { FORM._chfManual = false; recalcFx(); var mi = $('mamt'); if (mi && FORM._calc != null) mi.value = FORM._calc.toFixed(2); return; }
  if (act === 'qdel') { UI.tx.q = searchWithout(UI.tx.q, +a.getAttribute('data-i')); draw(); var qi = $('fq'); if (qi) qi.focus(); return; }
  if (act === 'histr') { setHistRange(a.getAttribute('data-v')); return draw(); }   // 1y · 2y · All for the period charts (16.12.2026)
  if (act === 'trendsort') { UI.trendSort = a.getAttribute('data-v'); return draw(); }
  if (act === 'owemode' && FORM) { readForm(); FORM._owe = FORM._owe || { on:true, mode:'half', amount:'', who:'', note:'' }; FORM._owe.mode = a.getAttribute('data-v'); drawModal(); var oa = $(FORM._owe.mode === 'other' ? 'moweamt' : 'mowho'); if (oa) oa.focus(); return; }
  if (act === 'pbmode' && FORM) { readForm(); FORM._pb = FORM._pb || { mode:'all', amount:'', date:ymd(today()), account:'debit_card' }; FORM._pb.mode = a.getAttribute('data-v'); drawModal(); var pa = $('mpbamt'); if (pa) pa.focus(); return; }
  if (act === 'owepaid' && FORM) { readForm(); var F1 = FORM; return markPaid(F1).then(function (r) { if (r && r.err) { F1._err = r.err; drawModal(); } else closeModal(); }); }
  if (act === 'owewriteoff' && FORM) { readForm(); var F2 = FORM; closeModal(); return writeOff(F2); }
  if ((act === 'tagon' || act === 'tagoff') && FORM) { readForm(); toggleTag(a.getAttribute('data-t'), act === 'tagon'); return drawModal(); }
  if (act === 'tagnew' && FORM) { readForm(); FORM._newtag = true; drawModal(); var nt = $('mnewtag'); if (nt) nt.focus(); return; }
  if (act === 'tagadd' && FORM) { var nv = ($('mnewtag') || {}).value || ''; readForm(); FORM._newtag = false; if (nv.trim()) toggleTag(nv.trim(), true); return drawModal(); }
  if (act === 'calday') { UI.calDay = a.getAttribute('data-d'); return draw(); }
  if (act === 'idopen') { UI.idea = a.getAttribute('data-id'); UI.idErr = ''; draw(); window.scrollTo(0, 0); return; }
  if (act === 'idsync') return syncInbox(true).then(function (n) { toast(n ? 'Claude’s updates arrived' : 'Nothing new from Claude'); return loadPrices(true); }).then(function () { draw(); });
  if (act === 'idadd') { UI.idAdd = !UI.idAdd; UI.idErr = ''; draw(); return; }
  if (act === 'exview') { UI.exView = a.getAttribute('data-v'); return draw(); }
  if (act === 'exallco') { UI.exAllCo = !UI.exAllCo; return draw(); }
  if (act === 'idwho') { UI.idWho = a.getAttribute('data-v'); return draw(); }
  if (act === 'idfold') { if (a.getAttribute('data-v') === 'pass') UI.idPassOpen = !UI.idPassOpen; else UI.idWatchAll = !UI.idWatchAll; return draw(); }
  if (act === 'idtrigedit') { var te = a.getAttribute('data-id'); UI.idTrigEdit = te; UI.idTrigK = ''; UI.idErr = ''; if (te && UI.idea !== te) { UI.idea = te; window.scrollTo(0, 0); } return draw(); }
  if (act === 'idtrigk') { var keep = { v:($('trV') || {}).value, r:($('trR') || {}).value, p:($('trP') || {}).value, w:($('trW') || {}).value }; UI.idTrigK = a.getAttribute('data-v'); draw(); if ($('trR')) { $('trR').value = keep.r; $('trP').value = keep.p; $('trW').value = keep.w; } return; }
  if (act === 'idtrigsave') return trigSave(a.getAttribute('data-id')).then(function (ok) { if (ok) { UI.idTrigEdit = ''; UI.idTrigK = ''; toast('Trigger saved'); } draw(); });
  if (act === 'idtrigdel') return trigDel(a.getAttribute('data-id')).then(function () { toast('Trigger removed'); draw(); });
  if (act === 'rvmonth') { var rk = a.getAttribute('data-v'); UI.rvMonth = UI.rvMonth === rk ? '' : rk; return draw(); }   // year in review (12.12.2026)
  if (act === 'budsave') return budSave().then(function () { toast('Budget saved'); draw(); });   // budget for next year (12.12.2026)
  if (act === 'budedit') { UI.budEdit = a.getAttribute('data-v') === '1'; return draw(); }
  if (act === 'subkc') return saveSubChoice(a.getAttribute('data-k'), a.getAttribute('data-v')).then(function () { draw(); });   // card subscriptions (8.12.2026)
  if (act === 'wtab') { UI.wTab = a.getAttribute('data-v'); return draw(); }   // Wealth › Tax (8.12.2026)
  if (act === 'taxopen') { var tk = a.getAttribute('data-v'); UI.taxOpen = UI.taxOpen === tk ? '' : tk; return draw(); }
  if (act === 'taxideas') { UI.idView = 'tax'; return go('ideas'); }
  if (act === 'taxdoc') return taxDocToggle(a.getAttribute('data-v')).then(function () { draw(); });
  if (act === 'taxcopy') { var tsv = taxPackList(a.getAttribute('data-v')); try { navigator.clipboard.writeText(tsv).then(function () { toast('Copied: paste into a spreadsheet'); }, function () { toast('Couldn’t copy here'); }); } catch (e) { toast('Couldn’t copy here'); } return; }
  if (act === 'blbuy') return blToggle(a.getAttribute('data-s')).then(function () { draw(); });   // buy list (8.12.2026)
  if (act === 'blrec') { blRecord(a.getAttribute('data-s')); window.scrollTo(0, 0); return draw(); }
  if (act === 'propadd' || act === 'propskip') {   // the Friday check's tick list (7.12.2026)
    var pids = act === 'propadd' ? [].map.call(document.querySelectorAll('#idprops input[data-pid]:checked'), function (b) { return b.getAttribute('data-pid'); }) : [];
    a.disabled = true;
    return propsApply(pids, act === 'propskip').then(function (added) { toast(added.length ? 'Added: ' + added.join(', ') : 'Dismissed'); draw(); });
  }
  if (act === 'idtrigup') return trigUp(a.getAttribute('data-id')).then(function () { toast('Moved up: it’s in your split from today'); draw(); });
  if (act === 'idpaste') {
    return addFromCode(($('idCode') || {}).value).then(function (r) {
      UI.idAdd = false; UI.idErr = ''; UI.idea = r.idea.id; toast(r.added ? 'Idea added: ' + r.idea.name : 'New view added to ' + r.idea.name);
      draw(); return loadPrices(true).then(function () { draw(); });
    }, function (e) { UI.idErr = e.message; draw(); });
  }
  if (act === 'idsave') {
    var nm = String(($('idName') || {}).value || '').trim(); if (!nm) { UI.idErr = 'Give the idea a name.'; return draw(); }
    return addManual({ name:nm, ticker:($('idTicker') || {}).value, date:($('idDate') || {}).value, source:($('idSource') || {}).value }).then(function (o) {
      UI.idAdd = false; UI.idErr = ''; UI.idea = o.id; toast('Idea saved'); draw(); return loadPrices(true).then(function () { draw(); });
    });
  }
  if (act === 'iddel') { var di = ideas().filter(function (x) { return x.id === a.getAttribute('data-id'); })[0]; if (!di) return; UI.idea = ''; return removeWithUndo('Idea “' + di.name + '”', [['Settings', di._sid]]); }
  if (act === 'jtsettle') return setResolved(a.getAttribute('data-id'), 'settled').then(function () { toast('Marked as settled'); draw(); });
  if (act === 'jtok') return setResolved(a.getAttribute('data-id'), 'ok').then(function () { draw(); });
  if (act === 'jtdel') return removeWithUndo('Refund', [['Transaction', a.getAttribute('data-id')]]);
  if (act === 'jtalways') return addAlways(a.getAttribute('data-w')).then(function () { toast('“' + a.getAttribute('data-w') + '” is now always for the household'); draw(); });
  if (act === 'jtother') { UI.jtOther = !UI.jtOther; draw(); setTimeout(function () { var i = $('jtAmt'); if (i) i.focus(); }, 30); return; }
  if (act === 'jtpaid' || act === 'jtpaidother') {
    var ja = act === 'jtpaid' ? +a.getAttribute('data-v') : parseFloat(String(($('jtAmt') || {}).value || '').replace(/[' ]/g, '').replace(',', '.'));
    if (!(ja > 0)) return toast('Enter the amount that came in');
    UI.jtOther = false;
    return saveRow('Transaction', jointRefundRow(ja)).then(function () { toast('Logged: joint account paid ' + fmtCHF.format(ja)); draw(); });
  }
  if (act === 'bhsplit') return saveSetting('etf_share', a.getAttribute('data-v')).then(function () { draw(); });
  if (act === 'pdtick' || act === 'pdhide' || act === 'pdclose') {
    var Sx = lastSalary(); if (!Sx) return;
    var tkKey = 'payday_' + Sx.d, tk = {}; try { tk = JSON.parse((DATA.Settings || []).filter(function (r) { return r.key === tkKey; }).map(function (r) { return r.value; })[0] || '{}'); } catch (e) {}
    if (act === 'pdclose') { tk._closed = true; return saveSetting(tkKey, JSON.stringify(tk)).then(function () { toast('Payday list closed'); draw(); }); }
    var sk = a.getAttribute('data-k');
    if (act === 'pdhide') { var hid = []; try { hid = JSON.parse((DATA.Settings || []).filter(function (r) { return r.key === 'payday_hide'; }).map(function (r) { return r.value; })[0] || '[]'); } catch (e) {}
      if (hid.indexOf(sk) < 0) hid.push(sk); return saveSetting('payday_hide', JSON.stringify(hid)).then(function () { toast('Step hidden on future paydays too'); draw(); }); }
    tk[sk] = !tk[sk];
    var chain = saveSetting(tkKey, JSON.stringify(tk));
    if (sk === 'invest' && tk[sk]) {   // log it like "I moved … to investing", once per period
      var pv = behaviourModel().pot, ivA = Math.round(pv && pv.avail || 0), ivK = 'bh_invest_' + ymd(periodAt(0).start);
      if (ivA >= 1 && !(DATA.Settings || []).some(function (r) { return r.key === ivK && r.value; }))
        chain = chain.then(function () { return saveRow('Transaction', { date:ymd(today()), description:'Investing transfer', category:'Financial Investing', subcategory:'ETF Investing', amount:ivA, type:'investment', account:'debit_card', tags:'etf' }); })
          .then(function () { return saveSetting(ivK, String(ivA)); }).then(function () { toast('Logged: ' + fmtCHF.format(ivA) + ' to investing'); });
    }
    return chain.then(function () { draw(); });
  }
  if (act === 'core3a') return saveSetting('core_incl_3a', a.getAttribute('data-v')).then(function () { draw(); });
  if (act === 'coremin') return saveSetting('core_min', a.getAttribute('data-v')).then(function () { draw(); });
  if (/^wk(core|per|amt|reset)$/.test(act)) {
    UI.wk = UI.wk || {};
    if (act === 'wkcore') UI.wk.core = +a.getAttribute('data-v');
    if (act === 'wkper') UI.wk.per = +a.getAttribute('data-v');
    if (act === 'wkamt') { var wv = parseFloat(String((document.getElementById('wkA') || {}).value || '').replace(',', '.')); UI.wk.amt = wv >= 0 ? wv : null; }
    if (act === 'wkreset') UI.wk.amt = null;
    return draw();
  }
  if (/^wi(kind|pace|on|x|add)$/.test(act)) { wiAct(act, a); return draw(); }
  if (act === 'trkamt') { UI.trkAmt = +a.getAttribute('data-v'); return draw(); }
  if (act === 'woyears') { UI.woYears = +a.getAttribute('data-v'); return draw(); }
  if (act === 'idview') { UI.idView = a.getAttribute('data-v'); UI.idea = ''; return draw(); }
  if (act === 'hdform') { UI.hdForm = UI.hdForm ? null : { d:ymd(today()), k:'buy', ccy:'USD', broker:'Interactive Brokers' }; UI.hdErr = ''; return draw(); }
  if (act === 'hdparse') {
    var po = parsePaste(($('hd-paste') || {}).value || ''), cur = hdReadForm();
    if (!po.t && !po.px) { UI.hdErr = 'Couldn’t read that line: fill in the fields instead.'; UI.hdForm = cur; return draw(); }
    UI.hdErr = ''; UI.hdForm = Object.assign({}, cur, po); return draw();
  }
  if (act === 'hdsave') {
    var fo = hdReadForm(); UI.hdForm = fo;
    if (!fo.t || !fo.d || !(fo.px > 0) || (fo.k !== 'div' && !(fo.sh > 0))) { UI.hdErr = 'Needs a ticker, a date, ' + (fo.k === 'div' ? 'and the dividend.' : 'shares and a price.'); return draw(); }
    if (KNOWN[fo.t] && !fo.isin) fo.isin = KNOWN[fo.t][0];
    if (KNOWN[fo.t]) fo.n = KNOWN[fo.t][1];
    var tid = Date.now().toString(36) + Math.random().toString(36).slice(2, 6), keep = {};
    Object.keys(fo).forEach(function (k) { if (fo[k] !== null && fo[k] !== '' && fo[k] !== undefined) keep[k] = fo[k]; });
    return saveSetting('trade_' + tid, JSON.stringify(keep)).then(function () { UI.hdForm = null; UI.hdErr = ''; toast((fo.k === 'buy' ? 'Buy' : fo.k === 'sell' ? 'Sale' : 'Dividend') + ' of ' + fo.t + ' saved'); return loadPrices(); }).then(function () { draw(); });
  }
  if (act === 'hddel') { var tr = trades().filter(function (x) { return x.id === a.getAttribute('data-id'); })[0]; if (!tr) return; return removeWithUndo((tr.k === 'div' ? 'Dividend ' : 'Trade ') + tr.t, [['Settings', tr._sid]]); }
  if (act === 'taxyear') { UI.taxYear = a.getAttribute('data-v'); return draw(); }
  if (act === 'taxcopy') { var tsv = taxTSV(UI.taxYear); try { navigator.clipboard.writeText(tsv).then(function () { toast('Copied: paste into a spreadsheet or your tax notes'); }, function () { toast('Couldn’t copy here'); }); } catch (e) { toast('Couldn’t copy here'); } return; }
  if (act === 'taxprint') { document.body.classList.add('print-tax'); setTimeout(function () { window.print(); document.body.classList.remove('print-tax'); }, 50); return; }
  if (act === 'bhshare') return saveSetting('invest_share_' + ymd(periodAt(0).start), a.getAttribute('data-v')).then(function () { draw(); });
  if (act === 'bhinvest') {
    var iv = +a.getAttribute('data-v'), ik = 'bh_invest_' + ymd(periodAt(0).start);
    return saveRow('Transaction', { date:ymd(today()), description:'Investing transfer', category:'Financial Investing', subcategory:'ETF Investing', amount:iv, type:'investment', account:'debit_card', tags:'etf' })
      .then(function () { return saveSetting(ik, String(iv)); }).then(function () { toast('Logged: ' + fmtCHF.format(iv) + ' to investing'); draw(); });
  }
  if (act === 'bhview') { UI.bhView = a.getAttribute('data-v'); return draw(); }
  if (act === 'bhchart') { UI.bhChart = a.getAttribute('data-v'); UI.bhDay = ''; return draw(); }
  if (act === 'brmain') { var bn = a.getAttribute('data-v'); return saveSetting('broker_main', bn).then(function () { toast('Ideas now priced at ' + bn); draw(); }); }
  if (act === 'bramt') { UI.brAmt = +a.getAttribute('data-v'); return draw(); }
  if (act === 'bhrange') { var rv = a.getAttribute('data-v'); UI.bhRange = /^\d+$/.test(rv) ? +rv : rv; UI.bhDay = ''; return draw(); }
  if (act === 'bhcust') { var f = (document.getElementById('bhF') || {}).value, tt = (document.getElementById('bhT') || {}).value; if (f) UI.bhFrom = f; if (tt) UI.bhTo = tt; UI.bhRange = 'custom'; UI.bhDay = ''; return draw(); }
  if (act === 'bhma') { UI.bhMa = a.getAttribute('data-v'); return draw(); }
  if (act === 'bhday') { var dk = a.getAttribute('data-d'); UI.bhDay = UI.bhDay === dk ? '' : dk; return draw(); }
  if (act === 'bhsale' || act === 'bhwant') { var fk = act === 'bhsale' ? 'sale' : 'want'; UI.bhForm = UI.bhForm === fk ? '' : fk; UI.bhErr = ''; draw(); setTimeout(function () { var n = $('bhfName'); if (n) n.focus(); }, 30); return; }
  if (act === 'bhformx') { UI.bhForm = ''; UI.bhErr = ''; return draw(); }
  if (act === 'bhsalesave' || act === 'bhwantsave') {
    var bx = readBhForm(); if (!bx.ok) { UI.bhErr = 'Add a name and an amount above 0.'; return draw(); }
    UI.bhForm = ''; UI.bhErr = '';
    return (act === 'bhsalesave' ? saveRow('Transaction', saleRow(bx)).then(function () { toast('Sale saved: adds ' + fmtCHF.format(bx.amt) + ' to this period’s cap'); })
      : wantPark(bx).then(function () { toast('Parked for 48 hours'); })).then(draw);
  }
  if (act === 'bhwskip') return wantDone(a.getAttribute('data-id'), 'skipped').then(function (w) { if (w) toast('Skipped: ' + fmtCHF.format(+w.price || 0) + ' kept'); draw(); });
  if (act === 'bhwbuy') return wantDone(a.getAttribute('data-id'), 'bought').then(function (w) {
    if (!w) return; openTx(null);
    Object.assign(FORM, { description:w.name + (w.shop ? ' - ' + w.shop : ''), amount:String(w.price), category:'Collectibles', subcategory:'TCG Investing', type:'expense' });
    drawModal();
  });
  if (act === 'bhqsave') return quickSave().then(function (ok) { toast(ok ? 'Updated, also on Wealth' : 'Enter at least one value'); draw(); });
  if (act === 'bh3a') { UI.bh3aEdit = !UI.bh3aEdit; return draw(); }
  if (act === 'bh3asave' || act === 'bh3afull') { var y3 = a.getAttribute('data-y'), v3 = act === 'bh3afull' ? '7258' : String(parseFloat(String($('bh3aIn').value).replace(/[' ]/g, '').replace(',', '.')) || 0); UI.bh3aEdit = false; return saveSetting('threea_paid_' + y3, v3).then(function () { toast('3a ' + y3 + ' saved'); draw(); }); }
  if (act === 'bhmoved') { var pk = 'bh_redirect_' + ymd(periodAt(0).start); return saveSetting(pk, a.getAttribute('data-v')).then(function () { toast('Noted: moved to savings'); draw(); }); }
  if (act === 'priceok' || act === 'priceonce') {
    var pk = a.getAttribute('data-key'), pname = a.getAttribute('data-name');
    var tr = act === 'priceok' ? (DATA.Subscription || []).filter(function (s) { return normDesc(s.name) === normDesc(pname); })[0] : null;
    return saveSetting(pk, '1').then(function () { return tr ? saveRow('Subscription', Object.assign({}, tr, { amount:+a.getAttribute('data-amt') })) : null; })
      .then(function () { toast(act === 'priceok' ? 'New price noted' : 'Treated as a one-off'); });
  }
  if (act === 'subkeep') return saveSetting('sub_ok_' + normDesc(a.getAttribute('data-name')), ymd(today())).then(function () { toast('Kept'); });
  if (act === 'subcancel') {
    var sname = a.getAttribute('data-name'), ts = (DATA.Subscription || []).filter(function (s) { return normDesc(s.name) === normDesc(sname); })[0];
    var sri = recurringItems().filter(function (r) { return r.name === sname; })[0] || {};
    return saveRow('Subscription', ts ? Object.assign({}, ts, { status:'cancelled' }) : { name:sname, amount:sri.amount || 0, frequency:sri.frequency || 'monthly', account:sri.account || '', category:sri.category || '', subcategory:sri.subcategory || '',
      next_renewal:'', status:'cancelled', notes:'', auto_detected:true }).then(function () { toast(sname + ' marked as cancelled'); });
  }
  if (act === 'rcancel') {   // put a detected subscription on the cancel list (23.12.2026)
    var rc = recurringItems()[+a.getAttribute('data-i')]; if (!rc) return;
    return saveRow('Subscription', { name:rc.name, amount:rc.amount, frequency:rc.frequency, account:rc.account, category:rc.category, subcategory:rc.subcategory,
      next_renewal:rc.next ? ymd(rc.next) : '', status:'cancelling', cancel_marked:ymd(today()), notes:'', auto_detected:true }).then(function () { toast(rc.name + ' is on the cancel list'); });
  }
  if (act === 'rtrack') {
    var ri = recurringItems()[+a.getAttribute('data-i')]; if (!ri) return;
    return saveRow('Subscription', { name:ri.name, amount:ri.amount, frequency:ri.frequency, account:ri.account, category:ri.category, subcategory:ri.subcategory,
      next_renewal:ri.next ? ymd(ri.next) : '', status:'active', notes:'', auto_detected:true }).then(function () { toast('Tracking ' + ri.name); });
  }
  if (act === 'tagfilter') { UI.tx.tag = a.getAttribute('data-tag'); UI.tx.scope = 'all'; return draw(); }
  if (act === 'bulktag') {
    var tg = String($('bulktag').value || '').replace(/,/g, ' ').trim();
    if (!tg) { toast('Type a tag first'); return; }
    var rows = filteredTx().filter(function (t) { return tagsOf(t).indexOf(tg) < 0; }).map(function (t) { return Object.assign({}, t, { tags:tagsOf(t).concat([tg]).join(', ') }); });
    if (!rows.length) { toast('All shown already have #' + tg); return; }
    return saveMany('Transaction', rows).then(function () { toast('#' + tg + ' added to ' + rows.length + ' transactions'); });
  }
  if (act === 'radd') {
    var mt = String($('rmatch').value || '').trim(); if (!mt) { toast('Type the text to match'); return; }
    var cs = $('rcs').value.split('|');
    return saveRow('Rule', { match:mt, category:cs[0], subcategory:cs[1] || '', type:$('rtype').value, account:$('racct').value, tags:String($('rtags').value || '').trim(), priority:100 })
      .then(function () { toast('Rule added for “' + mt + '”'); });
  }
  if (act === 'collown' || act === 'collcap') return saveSetting('coll_limit_own', act === 'collown' ? '1' : '').then(function () { toast(act === 'collown' ? 'Collectibles uses your own budget' : 'Collectibles follows the cap'); draw(); });   // one collectibles limit (22.12.2026)
  if (act === 'rdel') { var rr = (DATA.Rule || []).filter(function (x) { return x.id === a.getAttribute('data-id'); })[0]; return removeWithUndo('Rule “' + (rr ? rr.match : '') + '”', [['Rule', a.getAttribute('data-id')]]); }
  if (act === 'rsugg' || act === 'rsuggall') {
    var sg = suggestedRules().slice(0, 15), pick = act === 'rsugg' ? [sg[+a.getAttribute('data-i')]] : sg;
    var newRules = pick.filter(Boolean).map(function (r) { return { match:r.match, category:r.category, subcategory:r.subcategory, type:r.type, account:r.account, tags:'', priority:100 }; });
    return saveMany('Rule', newRules).then(function () { toast(newRules.length + ' rule' + (newRules.length === 1 ? '' : 's') + ' added'); });
  }
  if (act === 'savefee') {
    var fv = parseFloat($('sfee').value); if (!(fv >= 0)) { toast('Enter the fee as a number, e.g. 1.75'); return; }
    return saveSetting('card_fee_pct', fv).then(function () { toast('Card fee set to ' + fv + '%'); });
  }
  if (act === 'collmode') { lsSet(COLL_KEY, a.getAttribute('data-v')); return draw(); }
  if (act === 'clearf') { UI.tx = { scope:'period', q:'', type:'', category:'', account:'', sub:'', from:'', to:'', tag:'', dayToDay:false }; return draw(); }
  if (act === 'bsave') {
    var v = parseFloat(String($('blim' + a.getAttribute('data-i')).value).replace(',', '.'));
    if (!(v >= 0)) { toast('Enter the limit as a positive number'); return; }
    var cat = a.getAttribute('data-cat');
    return saveBudget(cat, { monthly_limit: Math.round(v * 100) / 100 }).then(function () { toast(cat + ' limit saved'); });
  }
  if (act === 'ping') {
    var out = $('pingOut'); out.textContent = 'Testing…';
    fetch(apiUrl() + '?action=ping').then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) { out.innerHTML = '<span class="neg">' + esc(j.error) + '</span>'; return; }
        var b = j.base44 ? ' Last Base44 pull: ' + new Date(j.base44.at).toLocaleString('en-GB') + ' (' + j.base44.added + ' new, ' + j.base44.updated + ' changed, ' + j.base44.removed + ' removed).' : ' No Base44 pull yet.';
        out.innerHTML = '<span class="pos">Connected.</span>' + esc(b);
      })
      .catch(function (err) { out.innerHTML = '<span class="neg">Could not connect: ' + esc(err.message) + '</span>'; });
  }
});
function openDrill(el) {
  var f = {}; try { f = JSON.parse(el.getAttribute('data-drill')); } catch (err) {}
  UI.tx = { scope:f.scope || 'period', q:'', type:'', category:f.category || '', account:f.account || '', sub:f.sub || '', from:f.from || '', to:f.to || '', tag:'', dayToDay:!!f.dayToDay };
  go('transactions');
}
document.addEventListener('toggle', function (e) {
  var d = e.target;
  if (d.matches && d.matches('details[data-act=sxwhere]')) { UI.sxWhere = d.open; return; }
  if (d.matches && d.matches('details[data-act=jthow]')) { UI.jtHowOpen = d.open; return; }
  if (d.matches && d.matches('details[data-act=jtgrp]')) { UI.jtOpen = UI.jtOpen || {}; UI.jtOpen[d.getAttribute('data-g')] = d.open; return; }
  if (d.matches && d.matches('details[data-act=jtdefs]')) { UI.jtDefs = d.open; return; }
  if (d.matches && d.matches('details[data-act=sfwhat]')) { UI.sfOpen = d.open; return; }
  if (d.matches && d.matches('details[data-act=bhhow]')) { UI.bhHow = d.open; return; }
  if (d.matches && d.matches('details[data-act=bhlabels]')) { UI.bhLabels = d.open; return; }
  if (d.matches && d.matches('details[data-act=bhpattern]')) { UI.bhPattern = d.open; return; }
  if (d.matches && d.matches('details[data-act=bhquick]')) { UI.bhQuick = d.open; return; }
  if (d.matches && d.matches('details[data-act=p90weeks]')) { UI.p9Weeks = d.open; return; }
  if (d.matches && d.matches('details[data-act=bhdays]')) { UI.bhDaysOpen = d.open; return; }   // Where it went › Day by day (17.12.2026)
  if (!d.matches || !d.matches('details[data-fold]')) return;
  var st = foldState(); st[d.getAttribute('data-fold')] = d.open; lsSet(FOLD_KEY, JSON.stringify(st)); if (d.open) { try { foldOpened(d.getAttribute('data-fold')); } catch (x) {} }
  if (d.open) { savingsChart(); netSavingsChart(); if (UI.page === 'spending') dashboardCharts(); Object.keys(CHARTS).forEach(function (k) { try { CHARTS[k].resize(); } catch (x) {} }); }   // charts in a fold that just opened get their size (26.12.2026)
}, true);
document.addEventListener('pointerdown', function (e) { if (e.target.closest && e.target.closest('#msugg')) e.preventDefault(); });   // keep focus in the description while picking
// leaving the description (tapping the next field, the keyboard arrows, anywhere else) closes the suggestions
document.addEventListener('focusout', function (e) {
  if (e.target.id !== 'mdesc') return;
  setTimeout(function () { var a = document.activeElement; if (!(a && a.closest && a.closest('#msugg'))) hideSugg(); }, 180);
});
document.addEventListener('keydown', function (e) {
  if (e.target.id === 'mdesc' && $('msugg') && !$('msugg').hidden && UI.sugg && UI.sugg.length) {
    var nb = UI.sugg.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); UI.suggHl = ((UI.suggHl == null ? -1 : UI.suggHl) + (e.key === 'ArrowDown' ? 1 : -1) + nb) % nb;
      Array.prototype.forEach.call($('msugg').children, function (b, i) { b.classList.toggle('hl', i === UI.suggHl); }); $('mdesc').setAttribute('aria-activedescendant', 'msg' + UI.suggHl); return; }
    if (e.key === 'Enter' && UI.suggHl > -1) { e.preventDefault(); return pickSugg(UI.suggHl); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hideSugg(); return; }
    if (e.key === 'Enter') { e.preventDefault(); hideSugg(); return; }   // phone “return”: close the list, keep what was typed
  }
  if (e.target.id === 'mnewsub' && e.key === 'Enter') { e.preventDefault(); return addCustomSub(); }
  if (e.target.id === 'mnewtag' && e.key === 'Enter') { e.preventDefault(); var tv = e.target.value; readForm(); FORM._newtag = false; if (tv.trim()) toggleTag(tv.trim(), true); return drawModal(); }
  if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-drill]')) openDrill(e.target);
  if (e.key === 'Escape' && FORM) closeModal();
  if (e.key === 'Escape' && WFORM) closeWForm();
  if (e.key === 'Escape' && GFORM) closeGForm();
  if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-act=weditacct]')) openAcct(e.target.getAttribute('data-id'));
  if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-tx]')) openTx(e.target.getAttribute('data-tx'));
});
document.addEventListener('input', function (e) {
  var pid = e.target.id || '';
  if (pid === 'mdesc' && FORM) { FORM.description = e.target.value; paintTagChips(); }
  if (pid === 'mdesc' && FORM && !FORM.id) { FORM._picked = false; return paintSugg(); }
  if (pid === 'mtags' && FORM) return paintTagChips();
  if (pid === 'vttext') return voicePreview(e.target.value);
  if (/^pl_[vr]\d$/.test(pid) && UI.plan) { planChange(PLAN_CATS[+pid.slice(4)], parseFloat(String(e.target.value).replace(',', '.'))); return planPaint(); }
  if (pid === 'pl_fam' && UI.plan) { UI.plan.fam = Math.max(0, parseFloat(e.target.value) || 0); planFit(); return planPaint(); }
  var id = e.target.id;
  if (id === 'morig' && FORM) { recalcFx(); return; }
  if (id === 'mamt' && FORM && FORM.orig_currency && FORM.orig_currency !== 'CHF') { FORM._chfManual = String(e.target.value).trim() !== ''; FORM.amount = e.target.value; var fi = $('mfxinfo'); if (fi) fi.innerHTML = fxInfo(); }
  if (FORM && FORM._split && (/^sp_a\d+$/.test(id) || id === 'mamt')) { readForm(); var sr = $('sprest'); if (sr) { var rv = splitRest(); sr.textContent = fmtCHF.format(rv); sr.className = 'num' + (rv < 0 ? ' neg' : ''); } }
  if (id.indexOf('wr_') === 0) e.target.dataset.touched = '1';
  if (id === 'jtq') { UI.jtQ = e.target.value; var jp = e.target.selectionStart; draw(); var jq = $('jtq'); if (jq) { jq.focus(); jq.setSelectionRange(jp, jp); } return; }
  if (id === 'fq') { UI.tx.q = e.target.value; var pos = e.target.selectionStart; draw(); var q = $('fq'); q.focus(); q.setSelectionRange(pos, pos); }
});
document.addEventListener('change', function (e) {
  if (e.target && e.target.classList && e.target.classList.contains('so-more') && e.target.value) { sortPut(e.target.getAttribute('data-id'), e.target.value); return; }
  var id = e.target.id;
  if (id === 'jtfile') return importFile(e.target.files && e.target.files[0]);
  if (id === 'jtcfile') return importFile(e.target.files && e.target.files[0]);   // a credit card statement (4.12.2026)
  if (e.target.matches && e.target.matches('#idprops input[data-pid]')) return propTotal();
  if (e.target.matches && e.target.matches('#jtbud input[data-bg]')) { var bt = 0; [].forEach.call(document.querySelectorAll('#jtbud input[data-bg]'), function (i) { bt += +i.value || 0; }); var be = document.getElementById('budtot'); if (be) be.textContent = Math.round(bt).toLocaleString('de-CH'); return; }
  if (id === 'jtKgFrom') { UI.jtKgFrom = e.target.value; return draw(); }
  if (FORM && /^sp_c\d+$/.test(id)) { readForm(); return drawModal(); }
  if (id === 'fscope') { UI.tx.scope = e.target.value; draw(); }
  if (id === 'ftype') { UI.tx.type = e.target.value; draw(); }
  if (id === 'fcat') { UI.tx.category = e.target.value; draw(); }
  if (id === 'facct') { UI.tx.account = e.target.value; draw(); }
  if (id === 'ftag') { UI.tx.tag = e.target.value; draw(); }
  if (e.target.matches && e.target.matches('[data-bhlabel]')) { saveLabel(e.target.getAttribute('data-bhlabel'), e.target.value).then(function () { draw(); }); return; }
  if (id === 'importFiles' && e.target.files && e.target.files.length) importFiles(e.target.files);
  if (e.target.matches && e.target.matches('[data-act=rstatus]')) {
    var sid = e.target.getAttribute('data-id'), st = e.target.value, srow = (DATA.Subscription || []).filter(function (x) { return x.id === sid; })[0];
    if (srow) saveRow('Subscription', Object.assign({}, srow, { status:st }, st === 'cancelling' ? { cancel_marked:ymd(today()) } : {})).then(function () { toast(srow.name + ': ' + (st === 'cancelling' ? 'on the cancel list' : st)); });
  }
  if (id === 'mjoint' && FORM) { readForm(); toggleJoint(FORM, e.target.checked); drawModal(); return; }
  if (id === 'mowe' && FORM) { readForm(); drawModal(); var wh = $('mowho'); if (wh && FORM._owe && FORM._owe.on) wh.focus(); return; }
  if (id === 'mcur' && FORM) {
    var wasCHF = FORM.orig_currency !== e.target.value && (!FORM.orig_currency || FORM.orig_currency === 'CHF');
    readForm(); FORM._rate = null; FORM._rateErr = ''; FORM._calc = null;
    if (wasCHF && FORM.orig_currency !== 'CHF') {          // the number you typed was in the new currency: move it to "Amount paid"
      if (!(parseFloat(FORM.orig_amount) > 0) && parseFloat(FORM.amount) > 0) FORM.orig_amount = FORM.amount;
      FORM.amount = ''; FORM._chfManual = false; FORM._fee = false;
    }
    if (FORM.orig_currency === 'CHF') { FORM._chfManual = false; FORM.orig_amount = ''; }
    drawModal(); recalcFx();
    var oe = $(FORM.orig_currency !== 'CHF' ? 'morig' : 'mamt'); if (oe) oe.focus();
  }
  if ((id === 'mfee' || id === 'mdate' || id === 'macct') && FORM && FORM.orig_currency !== 'CHF') recalcFx();
  if (e.target.matches && e.target.matches('[data-act=broll]')) {
    var bc = e.target.getAttribute('data-cat'), on = e.target.checked;
    saveBudget(bc, { rollover_enabled: on }).then(function () { toast('Rollover ' + (on ? 'on' : 'off') + ' for ' + bc); });
  }
  if (id === 'mcat' && FORM) { readForm(); FORM.subcategory = subsOf(FORM.category)[0] || ''; FORM._newsub = false; drawModal(); }
  if (id === 'msub' && FORM && e.target.value === '__new') { readForm(); FORM._newsub = true; drawModal(); var ns = $('mnewsub'); if (ns) ns.focus(); return; }
  if (id === 'mdesc' && FORM) autofill();
});
// the phone switches between day and dark: redraw so the charts pick up the new colours
if (window.matchMedia) { var mq = matchMedia('(prefers-color-scheme: dark)'), onScheme = function () { applyTheme(); if (themePref() === 'auto') draw(); };
  if (mq.addEventListener) mq.addEventListener('change', onScheme); else if (mq.addListener) mq.addListener(onScheme); }
window.addEventListener('hashchange', function () { var h = location.hash.slice(1); if (h === 'add') { try { history.replaceState(null, '', '#' + UI.page); } catch (e) {} return openTx(null); } if (h && h !== UI.page) { UI.page = h; draw(); } });

// ─── boot ─────────────────────────────────────────────────────────────────
var h0 = location.hash.slice(1), wantAdd = h0 === 'add';
if (wantAdd) { h0 = 'dashboard'; try { history.replaceState(null, '', '#dashboard'); } catch (e) {} }
if (h0) UI.page = h0;
try { _cache = JSON.parse(lsGet(CACHE_KEY)); } catch (e) { _cache = null; }
if (_cache && _cache.data) { applyData(_cache.data); UI.lastSync = new Date(_cache.at); UI.api = +_cache.api || 0; UI.rev = _cache.rev || ''; UI.fullAt = +_cache.fullAt || 0; }
draw();
bootBank();
if (wantAdd) openTx(null);
loadAll();
// Claude's files in the Drive inbox are picked up by themselves after every load (opening the app, coming back
// to it, Reload), on any page, not only on Ideas; a note says what arrived (4.12.2026)
var INBOX_AT = 0;
document.addEventListener('ff:loaded', function () {
  if (Date.now() - INBOX_AT < 60000) return; INBOX_AT = Date.now();
  syncInbox(true).then(function (n) { if (!n) return; toast('Claude’s updates arrived: ' + (UI.inboxWhat || []).join(', ')); draw(); })
    .then(function () { return dedupeIdeas(); }).then(function (k) { if (k) draw(); });   // copies of the same idea are merged (17.12.2026)
});
// a newer build on GitHub than the one running: offer a reload (checked after each load, at most every 2 minutes)
var VER_AT = 0;
document.addEventListener('ff:loaded', function () {
  if (Date.now() - VER_AT < 120000 || location.protocol !== 'https:') return; VER_AT = Date.now();
  fetch('js/config.js?v=' + Date.now(), { cache:'no-store' }).then(function (r) { return r.text(); }).then(function (t) {
    var m = t.match(/APP_VERSION = '([^']*)'/); if (!m || m[1] === APP_VERSION || $('verBar')) return;
    var b = document.createElement('div'); b.id = 'verBar'; b.className = 'ver-bar';
    b.innerHTML = '<span>A newer FlowFin is ready (' + esc(m[1]) + ')</span><button class="btn primary" onclick="location.reload()">Reload</button>';
    document.body.appendChild(b);
  }).catch(function () {});
});
// a new build: say so once, so it's clear the phone has it
(function () { var seen = lsGet('ff_seen_version'); if (seen && seen !== APP_VERSION) setTimeout(function () { toast('FlowFin updated to ' + APP_VERSION); }, 1200); lsSet('ff_seen_version', APP_VERSION); })();

if ('serviceWorker' in navigator && location.protocol === 'https:') { try { navigator.serviceWorker.register('sw.js', { updateViaCache:'none' }).then(function (r) { if (r) r.update(); }).catch(function () {}); } catch (e) {} }

// exposed for the diagnostic check only
window.FF = { draw:draw, periodModel:periodModel, calcTotals:calcTotals, periodAt:periodAt, applyData:applyData, DATA:DATA };

export { openDrill, wantAdd };

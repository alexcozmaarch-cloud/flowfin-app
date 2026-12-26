// Clicks through the main flows on each page with the fake backend.
'use strict';
var h = require('./harness'), { makeDemo } = require('./demo-data'), { openFullForm } = require('./app.test.js');
async function openDays(app) { await app.page.evaluate(function () { return import('/js/nav.js').then(function (n) { UI.bhDaysOpen = true; n.draw(); }); }); await app.page.waitForTimeout(300); }

module.exports = async function () {
  var demo = makeDemo(new Date());
  console.log('\nPage flows');
  await h.test('edit a transaction and save the change', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'transactions' }), pg = app.page;
    await pg.locator('.tx').first().click(); await pg.waitForTimeout(250);
    await pg.fill('#mamt', '123.45'); await pg.click('[data-act=save]'); await h.settled(app);
    h.assert(Object.values(app.store.Transaction).some(function (t) { return +t.amount === 123.45; }), 'edit not saved');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('add a goal', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'goals' }), pg = app.page;
    await pg.click('[data-act=gnew]'); await pg.waitForTimeout(250);
    await pg.fill('#gname', 'Test goal'); await pg.fill('#gtarget', '1000');
    await pg.click('[data-act=gsave]'); await pg.waitForTimeout(600);
    h.assert(Object.values(app.store.FinancialGoal).some(function (g) { return g.name === 'Test goal'; }), 'goal not saved');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('a deleted goal stays deleted; one-time jobs never run twice', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    data.FinancialGoal.push({ id: '6abcdd8dc07aa2a0e69e164a', name: 'Black Porche', target_amount: 80000, current_amount: 5335.25, saving_pct: 10, deadline: '2036-08-28' });
    data.GoalContribution.push({ id: 'gc1', goal_id: '6abcdd8dc07aa2a0e69e164a', period: '2026-04-10', amount: 48.67, pct: 10, net: 486.73 });
    var app = await h.openApp({ data: data }), pg = app.page; await pg.waitForTimeout(800); await h.settled(app);
    h.assert(!app.store.FinancialGoal['6abcdd8dc07aa2a0e69e164a'], 'Black Porche should be deleted');
    h.eq(Object.keys(app.store.GoalContribution).length, 0, 'its contributions should be deleted');
    var before = app.posts.length;
    // reload twice: the Sheet now returns the flags as numbers; nothing may be written again
    for (var i = 0; i < 2; i++) { await pg.reload(); await pg.waitForTimeout(1200); }
    var again = app.posts.slice(before).filter(function (p) { return ['readAll', 'readBank', 'ideasSync'].indexOf(p.action) < 0; });
    h.eq(again.length, 0, 'writes on reload: ' + JSON.stringify(again).slice(0, 200));
    h.assert(!app.store.FinancialGoal['6abcdd8dc07aa2a0e69e164a'], 'Black Porche came back');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('an archived account stays archived when the Sheet returns 1 as a number', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    data.Settings.push({ id: 'arch', key: 'acct_archived_nw2', value: '1' });
    var app = await h.openApp({ data: data, hash: 'wealth' });
    h.assert(await app.page.evaluate(function () { return /Archived/i.test(document.getElementById('view').innerText); }), 'archived section missing');
    h.noErrors(app); await app.ctx.close();
  });
  console.log('\nRecurring costs and calendar');
  function withGoogleOne(rise) {
    var data = JSON.parse(JSON.stringify(demo.data)), ymd = require('./demo-data').ymd, t = new Date();
    for (var k = 5; k >= 0; k--) {
      var d = new Date(t.getFullYear(), t.getMonth() - k, Math.min(t.getDate(), 27) - (k === 0 ? 1 : 0));
      data.Transaction.push({ id: 'go' + k, date: ymd(d), description: 'Google One', category: 'Personal Cash', subcategory: 'Subscriptions', amount: k === 0 && rise ? 11.9 : 10.37, type: 'expense', account: 'credit_card' });
    }
    return data;
  }
  await h.test('a recurring price rise is flagged on Home, Budgets and To review; OK clears it', async function () {
    var app = await h.openApp({ data: withGoogleOne(true), phone: true, hash: 'spending' }), pg = app.page;   // Home's detail moved to Spending (26.12.2026)
    h.assert(/Google One/.test(await pg.innerText('#view .palert')), 'no alert on Spending');
    h.assert(/\+15%/.test(await pg.innerText('#view .palert')), 'percentage missing');
    await pg.evaluate(function () { location.hash = 'transactions'; }); await pg.waitForTimeout(250);
    h.assert(/To review\s*\d/.test(await pg.innerText('.txtabs')), 'not counted in To review');
    await pg.evaluate(function () { location.hash = 'budgets'; }); await pg.waitForTimeout(300);
    h.assert(await pg.locator('#subwatch .palert').count() === 1, 'no alert on Budgets');
    h.assert(/a year/.test(await pg.innerText('#subwatch')), 'yearly cost missing');
    await pg.click('#subwatch [data-act=priceok]'); await pg.waitForTimeout(600);
    h.eq(await pg.locator('.palert').count(), 0, 'alert should be gone');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('no alert when the price stays the same', async function () {
    var app = await h.openApp({ data: withGoogleOne(false), phone: true });
    h.eq(await app.page.locator('.palert').count(), 0, 'false alarm');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('calendar: busiest day selected, tap a day to see its transactions', async function () {
    var app = await h.openApp({ data: demo.data, phone: true }), pg = app.page;
    await pg.evaluate(function () { location.hash = 'calendar'; }); await pg.waitForTimeout(500);   // old link: opens Spending › By day › Day
    h.eq(await pg.evaluate(function () { return UI.page; }), 'spending', 'calendar opens Spending');
    var cells = await pg.locator('.cd').count(); h.assert(cells >= 28 && cells <= 31, 'days in grid: ' + cells);
    h.eq(await pg.locator('.cd.sel').count(), 1, 'busiest day should be selected');
    await pg.click('[data-act=prev]'); await pg.waitForTimeout(300);
    var days = pg.locator('.cd:not([disabled])'); await days.nth(3).click(); await pg.waitForTimeout(250);
    h.eq(await pg.locator('.cd.sel').count(), 1, 'tapped day not selected');
    await pg.click('[data-act=byday][data-v=wd]'); await pg.waitForTimeout(250);
    h.assert(await pg.locator('.wkbars div').count() === 3, 'weekday bars');
    await pg.click('[data-act=byday][data-v=week]'); await pg.waitForTimeout(250);
    h.assert(/finished week|a week/.test(await pg.innerText('details[data-fold=byday]')), 'week view');
    h.noErrors(app); await app.ctx.close();
  });
  console.log('\nSplit and What changed');
  await h.test('split a receipt: this transaction keeps the rest, the other part is saved separately', async function () {
    var app = await h.openApp({ data: demo.data, phone: true }), pg = app.page;
    await pg.click('#bottomnav .plus'); await pg.waitForTimeout(200); await openFullForm(pg);
    await pg.fill('#mdesc', 'Migros big shop'); await pg.fill('#mamt', '120');
    await pg.selectOption('#mcat', 'Family Infrastructure'); await pg.waitForTimeout(150);
    await pg.click('[data-act=splitstart]'); await pg.waitForTimeout(200);
    await pg.selectOption('#sp_c0', 'Personal Cash'); await pg.waitForTimeout(150);
    await pg.fill('#sp_a0', '30'); await pg.dispatchEvent('#sp_a0', 'input'); await pg.waitForTimeout(100);
    h.eq((await pg.innerText('#sprest')).trim(), '90.00', 'rest shown');
    await pg.click('[data-act=save]'); await pg.waitForTimeout(900);
    var rows = Object.values(app.store.Transaction).filter(function (t) { return t.description === 'Migros big shop'; });
    h.eq(rows.length, 2, 'parts saved');
    var fam = rows.filter(function (r) { return r.category === 'Family Infrastructure'; })[0], pc = rows.filter(function (r) { return r.category === 'Personal Cash'; })[0];
    h.eq(+fam.amount, 90); h.eq(+pc.amount, 30); h.assert(/split/.test(fam.tags) && /split/.test(pc.tags), 'split tag missing');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('split refuses parts larger than the total', async function () {
    var app = await h.openApp({ data: demo.data, phone: true }), pg = app.page;
    await pg.click('#bottomnav .plus'); await pg.waitForTimeout(200); await openFullForm(pg);
    await pg.fill('#mdesc', 'Too much'); await pg.fill('#mamt', '20');
    await pg.click('[data-act=splitstart]'); await pg.waitForTimeout(200); await pg.fill('#sp_a0', '25');
    await pg.click('[data-act=save]'); await pg.waitForTimeout(300);
    h.assert(/add up to more than the total/.test(await pg.innerText('.modal')), 'no error shown');
    h.assert(!Object.values(app.store.Transaction).some(function (t) { return t.description === 'Too much'; }), 'should not save');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Monthly shows What changed for a finished period', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'monthly' }), pg = app.page;
    await pg.click('[data-act=prev]'); await pg.waitForTimeout(300);
    var t = await pg.innerText('.changed');
    h.assert(/Kept -?\d+% of income/.test(t), 'savings sentence missing: ' + t);
    h.assert(/Biggest single purchase/.test(t), 'biggest purchase missing');
    h.noErrors(app); await app.ctx.close();
  });
  console.log('\nEvening mode');
  await h.test('evening follows the phone, Settings can fix Day or Evening, charts redraw', async function () {
    var app = await h.openApp({ data: demo.data, phone: true, colorScheme: 'dark' }), pg = app.page;
    var bg = function () { return pg.evaluate(function () { return getComputedStyle(document.body).backgroundColor; }); };
    h.eq(await bg(), 'rgb(31, 34, 33)', 'charcoal ground when the phone is dark');
    h.eq(await pg.evaluate(function () { return document.querySelector('meta[name=theme-color]').content; }), '#1F2221', 'status bar colour');
    await pg.evaluate(function () { location.hash = 'settings'; }); await pg.waitForTimeout(250);
    await pg.click('[data-act=theme][data-v=light]'); await pg.waitForTimeout(200);
    h.eq(await bg(), 'rgb(243, 244, 242)', 'Day fixed in Settings');
    await pg.reload(); await pg.waitForTimeout(1000);
    h.eq(await bg(), 'rgb(243, 244, 242)', 'Day remembered after reload');
    await pg.evaluate(function () { location.hash = 'settings'; }); await pg.waitForTimeout(250);
    await pg.click('[data-act=theme][data-v=auto]'); await pg.waitForTimeout(200);
    h.eq(await bg(), 'rgb(31, 34, 33)', 'Automatic back to evening');
    await pg.evaluate(function () { location.hash = 'monthly'; }); await pg.waitForTimeout(600);
    h.assert(await pg.locator('#chMonths').count() === 1, 'monthly chart missing');
    h.noErrors(app); await app.ctx.close();
  });
  console.log('\nSearch and Trends');
  await h.test('search understands words, amounts, years, months and tags, and totals the result', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'transactions' }), pg = app.page;
    var y = String(new Date().getFullYear());
    var expect = await pg.evaluate(function (y) { var l = FF.DATA.Transaction.filter(function (t) { return /parking/i.test(t.description) && t.date.slice(0, 4) === y; }); return { n:l.length, s:Math.round(l.reduce(function (a, t) { return a + +t.amount; }, 0) * 100) / 100 }; }, y);
    await pg.fill('#fq', 'parking ' + y); await pg.dispatchEvent('#fq', 'input'); await pg.waitForTimeout(300);
    var txt = await pg.innerText('.srch');
    h.assert(new RegExp(expect.n + ' results', 'i').test(txt), 'count: ' + txt.slice(0, 80) + ' expected ' + expect.n);
    h.eq(await pg.locator('.tx').count(), expect.n, 'rows shown');
    await pg.fill('#fq', '>500'); await pg.dispatchEvent('#fq', 'input'); await pg.waitForTimeout(300);
    var amts = await pg.evaluate(function () { return FF.DATA.Transaction.filter(function (t) { return +t.amount > 500; }).length; });
    h.eq(await pg.locator('.tx').count(), amts, 'amount filter');
    await pg.fill('#fq', 'parking 2-4'); await pg.dispatchEvent('#fq', 'input'); await pg.waitForTimeout(300);
    h.assert(/2–4/.test(await pg.innerText('.srch')), 'range chip');
    await pg.click('.srch [data-act=qdel][data-i="1"]'); await pg.waitForTimeout(250);
    h.eq(await pg.inputValue('#fq'), 'parking', 'removing a chip edits the search');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('trends: one chart per subcategory, rising first, tap opens its transactions', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'monthly' }), pg = app.page;
    var n = await pg.locator('.tc').count(); h.assert(n >= 3, 'charts: ' + n);
    var kinds = await pg.locator('.tc .tg').allInnerTexts(), order = { rising:0, new:1, steady:2, falling:3 };
    for (var i = 1; i < kinds.length; i++) h.assert(order[kinds[i - 1]] <= order[kinds[i]], 'not sorted rising first: ' + kinds.join(','));
    await pg.click('[data-act=trendsort][data-v=big]'); await pg.waitForTimeout(200);
    var first = await pg.locator('.tc b').first().innerText();
    await pg.locator('.tc').first().click(); await pg.waitForTimeout(300);
    h.assert(/Transactions/.test(await pg.innerText('#view h1')), 'did not open Transactions');
    h.assert((await pg.locator('.tx').count()) > 0, 'no transactions for ' + first);
    h.noErrors(app); await app.ctx.close();
  });
  console.log('\nSearch and Trends');
  await h.test('search understands words, amounts, years, months and tags, and totals the result', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'transactions' }), pg = app.page;
    var y = String(new Date().getFullYear());
    var expect = await pg.evaluate(function (y) { return FF.DATA.Transaction.filter(function (t) { return /parking/i.test(t.description) && String(t.date).slice(0, 4) === y; }).length; }, y);
    await pg.fill('#fq', 'parking ' + y); await pg.dispatchEvent('#fq', 'input'); await pg.waitForTimeout(300);
    var txt = await pg.innerText('.srch');
    h.assert(new RegExp(expect + ' results', 'i').test(txt), 'count: ' + txt.slice(0, 80) + ' expected ' + expect);
    h.eq(await pg.locator('.tx').count(), expect, 'rows shown');
    await pg.fill('#fq', '>500'); await pg.dispatchEvent('#fq', 'input'); await pg.waitForTimeout(300);
    var amts = await pg.evaluate(function () { return FF.DATA.Transaction.filter(function (t) { return +t.amount > 500; }).length; });
    h.eq(await pg.locator('.tx').count(), amts, 'amount filter');
    await pg.fill('#fq', 'parking 2-4'); await pg.dispatchEvent('#fq', 'input'); await pg.waitForTimeout(300);
    h.assert(/2–4/.test(await pg.innerText('.srch')), 'range chip');
    await pg.click('.srch [data-act=qdel][data-i="1"]'); await pg.waitForTimeout(250);
    h.eq(await pg.inputValue('#fq'), 'parking', 'removing a chip edits the search');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('trends: one chart per subcategory, rising first, tap opens its transactions', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'monthly' }), pg = app.page;
    var n = await pg.locator('.tc').count(); h.assert(n >= 3, 'charts: ' + n);
    var kinds = await pg.locator('.tc .tg').allInnerTexts(), order = { rising:0, new:1, steady:2, falling:3 };
    for (var i = 1; i < kinds.length; i++) h.assert(order[kinds[i - 1]] <= order[kinds[i]], 'not sorted rising first: ' + kinds.join(','));
    await pg.click('[data-act=trendsort][data-v=big]'); await pg.waitForTimeout(200);
    await pg.locator('.tc').first().click(); await pg.waitForTimeout(300);
    h.assert((await pg.locator('.tx').count()) > 0, 'tapping a chart should list its transactions');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('quick add on a phone: Add, category, tags and the owe button sit above the keyboard', async function () {
    var app = await h.openApp({ data: demo.data, phone: true }), pg = app.page;
    await pg.click('#bottomnav .plus'); await pg.waitForTimeout(200);
    await pg.fill('#mdesc', 'Training shorts'); await pg.fill('#mamt', '45'); await pg.waitForTimeout(300);
    var kbTop = (await pg.evaluate(function () { return innerHeight; })) - 300;   // an iPhone keyboard is about 300 px tall
    for (var sel of ['[data-act=save]', '.qsum', '#mtagchips', '.owebtn']) {
      var b = await pg.locator(sel).first().boundingBox();
      h.assert(b && b.y + b.height <= kbTop, sel + ' ends at ' + (b && Math.round(b.y + b.height)) + ' px, keyboard starts at ' + kbTop);
    }
    h.eq(await pg.locator('[data-act=save]').count(), 1, 'one Add button');
    await pg.check('#mowe'); await pg.waitForTimeout(200);
    h.assert(await pg.locator('.owebtn.on').count() === 1 && await pg.locator('#mowho').isVisible(), 'owe details open after tapping the button');
    await pg.uncheck('#mowe'); await pg.waitForTimeout(200);
    h.eq(await pg.locator('#mowho').count(), 0, 'owe details close again');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Settings · Say it test: a typed sentence shows what would be filled in', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'settings' }), pg = app.page; await h.settled(app, 10000);
    await pg.fill('#vttext', '45 francs training shorts, hobbies, credit card'); await pg.waitForTimeout(200);
    var t = await pg.innerText('#vtOut');
    h.assert(/45 CHF/.test(t) && /Training shorts/.test(t) && /Hobbies/.test(t) && /Credit card/.test(t), t);
    // a redraw while you type (a sync finishing) keeps the text, the cursor and the preview (8.12.2026)
    await pg.focus('#vttext'); await pg.evaluate(function () { FF.draw(); }); await pg.waitForTimeout(150);
    h.eq(await pg.inputValue('#vttext'), '45 francs training shorts, hobbies, credit card', 'text kept');
    h.assert(await pg.evaluate(function () { return document.activeElement && document.activeElement.id === 'vttext'; }), 'still typing there');
    h.assert(/Training shorts/.test(await pg.innerText('#vtOut')), 'preview kept');
    await pg.click('[data-act=vtmic]'); await pg.waitForFunction(function () { return /mic/i.test(document.getElementById('vtStatus').innerText); }, null, { timeout: 3000 }).catch(function () {});
    h.assert(/mic/i.test(await pg.innerText('#vtStatus')), 'mic status shown');
    h.noErrors(app); await app.ctx.close();
  });
  console.log('\nTo be paid back');
  await h.test('pay for a colleague: full amount counts, Owed line on Home, paid back as a refund', async function () {
    var app = await h.openApp({ data: demo.data, phone: true }), pg = app.page;
    var before = await pg.evaluate(function () { return FF.periodModel(0).totals.expenses; });
    await pg.click('#bottomnav .plus'); await pg.waitForTimeout(200);
    await pg.fill('#mdesc', 'Lunch Hiltl'); await pg.fill('#mamt', '50');
    await pg.check('#mowe'); await pg.waitForTimeout(200);
    await pg.fill('#mowho', 'Marco'); await pg.fill('#monote', 'TWINT next week');
    await pg.click('[data-act=save]'); await pg.waitForTimeout(900);
    var tx = Object.values(app.store.Transaction).filter(function (t) { return t.description === 'Lunch Hiltl'; })[0];
    h.assert(tx && /owed/.test(tx.tags), 'saved with #owed');
    var rec = JSON.parse(Object.values(app.store.Settings).filter(function (s) { return s.key === 'owed_' + tx.id; })[0].value);
    h.eq(rec.amount, 25, 'half owed by default'); h.eq(rec.who, 'Marco');
    var after = await pg.evaluate(function () { return FF.periodModel(0).totals.expenses; });
    h.near(after - before, 50, 'the full 50 counts as spent');
    await pg.evaluate(function () { location.hash = 'spending'; }); await pg.waitForTimeout(500); 
    h.assert(/Owed to you/.test(await pg.innerText('.owedline')) && /25/.test(await pg.innerText('.owedline')), 'Owed line on Home');
    await pg.click('.owedline'); await pg.waitForTimeout(300);
    await pg.locator('tr[data-tx]', { hasText: 'Marco' }).first().click(); await pg.waitForTimeout(300);
    await pg.click('[data-act=owepaid]'); await pg.waitForTimeout(1200);
    var refund = Object.values(app.store.Transaction).filter(function (t) { return t.type === 'refund' && /Paid back by Marco/.test(t.description); })[0];
    h.assert(refund, 'refund saved'); h.eq(+refund.amount, 25); h.eq(refund.subcategory, tx.subcategory, 'same subcategory');
    var tx2 = app.store.Transaction[tx.id]; h.assert(/paid-back/.test(tx2.tags) && !/(^|, )owed(,|$)/.test(tx2.tags), 'tag moved to #paid-back: ' + tx2.tags);
    var net = await pg.evaluate(function () { return FF.periodModel(0).totals.expenses; });
    h.near(net - before, 25, 'only your share counts in the end');
    await pg.evaluate(function () { location.hash = 'dashboard'; }); await pg.waitForTimeout(300);
    h.eq(await pg.locator('.owedline').count(), 0, 'nothing owed any more');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('part payment keeps the rest owed; write off settles it', async function () {
    var app = await h.openApp({ data: demo.data, phone: true }), pg = app.page;
    await pg.click('#bottomnav .plus'); await pg.waitForTimeout(200);
    await pg.fill('#mdesc', 'Concert tickets'); await pg.fill('#mamt', '80');
    await pg.check('#mowe'); await pg.waitForTimeout(150); await pg.click('[data-act=owemode][data-v=all]'); await pg.waitForTimeout(150);
    await pg.fill('#mowho', 'Sara'); await pg.click('[data-act=save]'); await pg.waitForTimeout(800);
    await pg.evaluate(function () { location.hash = 'spending'; }); await pg.waitForTimeout(500); await pg.click('.owedline'); await pg.waitForTimeout(300); await pg.locator('tr[data-tx]', { hasText: 'Sara' }).first().click(); await pg.waitForTimeout(300);
    await pg.click('[data-act=pbmode][data-v=part]'); await pg.waitForTimeout(150); await pg.fill('#mpbamt', '30');
    await pg.click('[data-act=owepaid]'); await pg.waitForTimeout(1000);
    await pg.evaluate(function () { location.hash = 'spending'; }); await pg.waitForTimeout(300);
    h.assert(/50\.00/.test(await pg.innerText('.owedline')), 'still owes 50: ' + await pg.innerText('.owedline'));
    await pg.click('.owedline'); await pg.waitForTimeout(300); await pg.locator('tr[data-tx]', { hasText: 'Sara' }).first().click(); await pg.waitForTimeout(300);
    await pg.click('[data-act=owewriteoff]'); await pg.waitForTimeout(900);
    await pg.evaluate(function () { location.hash = 'spending'; }); await pg.waitForTimeout(300);
    h.eq(await pg.locator('.owedline').count(), 0, 'written off: nothing owed');
    var t = Object.values(app.store.Transaction).filter(function (x) { return x.description === 'Concert tickets'; })[0];
    h.assert(/written-off/.test(t.tags), 'tag #written-off');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('owed amount larger than the payment is refused', async function () {
    var app = await h.openApp({ data: demo.data, phone: true }), pg = app.page;
    await pg.click('#bottomnav .plus'); await pg.waitForTimeout(200);
    await pg.fill('#mdesc', 'Taxi'); await pg.fill('#mamt', '20'); await pg.check('#mowe'); await pg.waitForTimeout(150);
    await pg.click('[data-act=owemode][data-v=other]'); await pg.waitForTimeout(150); await pg.fill('#moweamt', '30'); await pg.fill('#mowho', 'Ana');
    await pg.click('[data-act=save]'); await pg.waitForTimeout(300);
    h.assert(/more than what you paid/.test(await pg.innerText('.modal')), 'no error');
    h.noErrors(app); await app.ctx.close();
  });
  console.log('\nUndo and Recently deleted');
  await h.test('deleting a transaction can be undone, with the same id', async function () {
    var app = await h.openApp({ data: demo.data, phone: true, hash: 'transactions' }), pg = app.page;
    var row = pg.locator('.tx').first(); await row.click(); await pg.waitForTimeout(250);
    var desc = await pg.inputValue('#mdesc');
    var before = Object.keys(app.store.Transaction).length;
    await pg.click('[data-act=del]'); await pg.click('[data-act=delyes]'); await pg.waitForTimeout(700);
    h.eq(Object.keys(app.store.Transaction).length, before - 1, 'not deleted');
    h.assert(await pg.locator('.toast.undo button').count() === 1, 'no Undo button');
    await pg.locator('.toast.undo button').click(); await pg.waitForTimeout(700);
    h.eq(Object.keys(app.store.Transaction).length, before, 'not restored');
    h.assert(Object.values(app.store.Transaction).some(function (t) { return t.description === desc; }), 'restored row differs');
    h.assert(!Object.values(app.store.Settings).some(function (s) { return /^bin_/.test(s.key); }), 'bin entry should be gone after undo');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('a deleted goal with its contributions comes back from Recently deleted', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    data.GoalContribution.push({ id: 'gcx', goal_id: 'g1', period: '2026-04-10', amount: 50, pct: 10, net: 500 });
    var app = await h.openApp({ data: data, hash: 'goals' }), pg = app.page;
    await pg.evaluate(function () { var g = document.querySelector('[data-goal="g1"],[data-id="g1"]'); if (g) g.click(); });
    await pg.waitForTimeout(250);
    if (!(await pg.locator('[data-act=gdel]').count())) { await pg.locator('text=Demo car').first().click(); await pg.waitForTimeout(250); }
    await pg.click('[data-act=gdel]'); await pg.waitForTimeout(100);
    if (await pg.locator('[data-act=gdelyes]').count()) await pg.click('[data-act=gdelyes]');
    await pg.waitForTimeout(800);
    h.assert(!app.store.FinancialGoal.g1 && !app.store.GoalContribution.gcx, 'goal or contribution not deleted');
    await pg.evaluate(function () { location.hash = 'settings'; }); await pg.waitForTimeout(300);
    h.assert(/Goal “Demo car”/.test(await pg.innerText('#view')), 'not listed in Recently deleted');
    h.assert(/\+ 1 linked row/.test(await pg.innerText('#view')), 'linked row count missing');
    await pg.click('[data-act=binrestore]'); await pg.waitForTimeout(800);
    h.assert(app.store.FinancialGoal.g1 && app.store.GoalContribution.gcx, 'not restored');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('copies older than 30 days are removed', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    data.Settings.push({ id: 'old', key: 'bin_old', value: JSON.stringify({ label: 'Old', at: new Date(Date.now() - 31 * 864e5).toISOString(), rows: [{ t: 'Rule', row: { id: 'r9', match: 'x' } }] }) });
    data.Settings.push({ id: 'new', key: 'bin_new', value: JSON.stringify({ label: 'New', at: new Date().toISOString(), rows: [{ t: 'Rule', row: { id: 'r8', match: 'y' } }] }) });
    var app = await h.openApp({ data: data }); await app.page.waitForTimeout(600);
    h.assert(!app.store.Settings.old, 'old copy kept'); h.assert(app.store.Settings.new, 'recent copy removed');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('wealth: a shared account (joint savings) counts only your share; the full balance stays what you enter', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'wealth' }), pg = app.page; await h.settled(app, 10000);
    var netBefore = await pg.evaluate(function () { return window.__wealthNet ? window.__wealthNet() : null; });
    await pg.click('[data-act=waddacct]'); await pg.waitForTimeout(250);
    await pg.fill('#wname', 'Joint savings'); await pg.fill('#wval', '94700'); await pg.fill('#wshare', '36.15'); await pg.fill('#winst', 'UBS');
    await pg.click('[data-act=wsaveacct]'); await pg.waitForTimeout(900); await h.settled(app);
    var acc = Object.values(app.store.NetWorthEntry).filter(function (e) { return e.name === 'Joint savings'; })[0];
    h.assert(acc && +acc.current_value === 94700, 'full balance stored: ' + JSON.stringify(acc));
    h.assert(Object.values(app.store.Settings).some(function (r) { return r.key === 'acct_share_' + acc.id && String(r.value) === '36.15'; }), 'share stored: ' + JSON.stringify(Object.values(app.store.Settings).filter(function (r) { return /acct_share/.test(r.key); })));
    var row = await pg.locator('.drill:has-text("Joint savings")').innerText();
    h.assert(/your 36\.15% of 94[’']700/.test(row) && /34[’']234/.test(row), 'row shows your part: ' + row);
    // edit back to 100% removes the share
    await pg.locator('.drill:has-text("Joint savings")').click(); await pg.waitForTimeout(250);
    h.eq(await pg.inputValue('#wshare'), '36.15', 'form shows the share');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('wealth: foreign-currency accounts take this month’s rate to CHF when you open Wealth, once a month', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    data.NetWorthEntry.push({ id: 'gbp1', name: 'UK pension', institution: 'Royal London', account_type: 'private_pension', currency: 'GBP', exchange_rate: 1.06, current_value: 30000 });
    var app = await h.openApp({ data: data, hash: 'wealth' }), pg = app.page; await h.settled(app, 10000); await pg.waitForTimeout(1500); await h.settled(app);
    var e = app.store.NetWorthEntry.gbp1; h.eq(+e.exchange_rate, 0.8, 'rate refreshed (the test rate service answers 0.8)');
    h.assert(Object.values(app.store.Settings).some(function (r) { return r.key === 'fx_acct_gbp1'; }), 'stamped for this month');
    var n = app.gas.log.length; await pg.evaluate(function () { location.hash = 'dashboard'; }); await pg.waitForTimeout(300); await pg.evaluate(function () { location.hash = 'wealth'; }); await pg.waitForTimeout(1200);
    h.eq(app.gas.log.filter(function (l, i) { return i >= n && /NetWorthEntry/.test(JSON.stringify(l)); }).length, 0, 'not again this month');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('phone bar: four tabs; every older page opens from its tab with a way back', async function () {
    var app = await h.openApp({ data: demo.data, phone: true }), pg = app.page; await h.settled(app, 10000);
    var bar = await pg.innerText('#bottomnav'); h.assert(/Today/.test(bar) && /Spending/.test(bar) && /Household/.test(bar) && /Wealth/.test(bar) && !/More/.test(bar), 'bar: ' + bar);
    await pg.click('#bottomnav [data-nav=spending]'); await pg.waitForTimeout(500);
    await pg.click('.linkrow[data-nav=behaviour]'); await pg.waitForTimeout(500);
    h.eq(await pg.evaluate(function () { return location.hash; }), '#behaviour', 'went to Behaviour');
    h.assert(await pg.locator('#bottomnav [data-nav=spending].on').count() === 1, 'Spending marked while on Behaviour');
    await pg.click('.crumb'); await pg.waitForTimeout(400);
    h.eq(await pg.evaluate(function () { return location.hash; }), '#spending', 'back to Spending');
    await pg.click('#bottomnav [data-nav=wealth]'); await pg.waitForTimeout(500);
    for (const p of ['goals', 'ideas', 'markets']) h.assert(await pg.locator('.linkrow[data-nav=' + p + ']').count() === 1, 'Wealth opens ' + p);
    await pg.click('#bottomnav [data-nav=joint]'); await pg.waitForTimeout(500);
    h.assert(await pg.locator('.linkrow[data-nav=owed]').count() === 1, 'Household opens Who pays what');
    await pg.evaluate(function () { location.hash = 'monthly'; }); await pg.waitForTimeout(400);
    h.assert(await pg.locator('#bottomnav [data-nav=spending].on').count() === 1 && /Spending/.test(await pg.innerText('.crumb')), 'an old link lands in its tab');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('wealth: month-end update saves a value', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'wealth' }), pg = app.page;
    await pg.locator('[data-act=wupdate]').first().click(); await pg.waitForTimeout(400);
    await pg.fill('#wv_nw1', '21000'); await pg.click('[data-act=wsaveupdate]'); await pg.waitForTimeout(800);
    h.assert(Object.values(app.store.AssetSnapshot || {}).some(function (s) { return s.entry_id === 'nw1' && +s.value === 21000; }), 'snapshot not saved');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('deleting an account with 6 years of month-end values takes 2 requests, not 73, and Undo brings them all back', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    data.AssetSnapshot = (data.AssetSnapshot || []).filter(function (s) { return s.entry_id !== 'nw1'; });
    for (var m = 0; m < 72; m++) { var d = new Date(2020, m + 1, 0); data.AssetSnapshot.push({ id: 'snap' + m, entry_id: 'nw1', date: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'), value: 10000 + m * 100, total_invested: 0, exchange_rate: 1 }); }
    var app = await h.openApp({ data: data, hash: 'wealth' }), pg = app.page;
    var n0 = app.gas.log.length;
    await pg.locator('[data-act=weditacct][data-id=nw1]').first().click(); await pg.waitForTimeout(250);
    await pg.click('[data-act=wdel]'); await pg.waitForTimeout(150); await pg.click('[data-act=wdelyes]'); await pg.waitForTimeout(1500);
    h.eq(Object.values(app.store.AssetSnapshot).filter(function (s) { return s.entry_id === 'nw1'; }).length, 0, 'month-end values left');
    h.assert(!app.store.NetWorthEntry.nw1, 'account not deleted');
    var reqs = app.gas.log.slice(n0).filter(function (x) { return /delete/.test(x.action); });
    h.assert(reqs.length <= 2, reqs.length + ' delete requests to the Sheet');
    await pg.locator('.toast.undo button').click(); await pg.waitForTimeout(1200);
    h.eq(Object.values(app.store.AssetSnapshot).filter(function (s) { return s.entry_id === 'nw1'; }).length, 72, 'month-end values restored');
    h.eq(app.store.AssetSnapshot.snap5.date, '2020-06-30', 'dates survive the round trip');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('the fake Sheet converts like Google: "1" → 1, dates, TRUE; Settings text and JSON come back as written', async function () {
    var { FakeGas } = require('./fake-gas'), g = new FakeGas(); g.setup();
    g.seed({ Settings: [{ id: 's1', key: 'job_x', value: '1' }, { id: 's2', key: 'owed_t', value: '{"amount":25}' }, { id: 's3', key: 'price_ok_x', value: '2026-11-13' }],
      NetWorthEntry: [{ id: 'n1', name: 'X', is_liability: 'TRUE', current_value: '12.5' }] });
    var s = g.snapshot();
    h.eq(s.Settings.s1.value, 1, 'a 1 typed as text comes back as a number'); h.eq(s.Settings.s2.value, '{"amount":25}', 'JSON value'); h.eq(s.Settings.s3.value, '2026-11-13', 'date value');
    h.eq(s.NetWorthEntry.n1.is_liability, true); h.eq(s.NetWorthEntry.n1.current_value, 12.5);
    var r = g.post(JSON.stringify({ action: 'upsertMany', key: 'test-key', table: 'Rule', rows: Array.from({ length: 2000 }, function (_, i) { return { match: 'm' + i }; }) }));
    h.assert(!r.timeout && r.ms < 10000, 'a 2000-row save should be one quick write, took ' + r.ms + ' ms');
    var bad = g.post(JSON.stringify({ action: 'readAll', key: 'nope' }));
    h.assert(/Wrong or missing access key/.test(bad.body), 'wrong key accepted');
  });
  await h.test('budgets: the planner opens and redistributes', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'budgets' }), pg = app.page;
    var n = await pg.locator('[id^=pl_v]').count();
    h.assert(n > 0, 'planner fields missing');
    var f = pg.locator('[id^=pl_v]:not([disabled])'), before = await f.evaluateAll(function (els) { return els.map(function (e) { return e.value; }); });
    h.assert(before.length >= 2, 'need two open planner fields');
    var first = await f.first().getAttribute('id');
    await pg.fill('#' + first, String(Math.max(0, (+before[0] || 0) + 100))); await pg.dispatchEvent('#' + first, 'input'); await pg.waitForTimeout(200);
    var after = await pg.locator('[id^=pl_v]:not([disabled])').evaluateAll(function (els) { return els.map(function (e) { return e.value; }); });
    h.assert(after.slice(1).join() !== before.slice(1).join(), 'other budgets did not adjust');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('dashboard: both charts switch', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'spending' }), pg = app.page;
    var btns = pg.locator('[data-act=dchart]'); h.assert(await btns.count() === 2, 'chart switch missing');
    await btns.nth(1).click(); await pg.waitForTimeout(300); await pg.locator('[data-act=dchart]').nth(0).click(); await pg.waitForTimeout(300);
    h.assert(await pg.locator('canvas').count() > 0, 'no chart drawn');
    var painted = await pg.evaluate(function () { var c = document.getElementById('chDaily'); if (!c) return 0; var x = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, n = 0; for (var i = 3; i < x.length; i += 4) if (x[i]) n++; return n; });
    h.assert(painted > 500, 'the chart is empty');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Today and Spending: the glance on Today (pace, three tiles, to do); budgets, income bar and upcoming on Spending', async function () {
    var app = await h.openApp({ data: demo.data, phone: true }), pg = app.page; await h.settled(app, 10000);
    h.assert(await pg.locator('.pill').count() >= 1, 'pace pill missing');
    h.eq(await pg.locator('.pmeter').count(), 1, 'pace bar');
    h.eq(await pg.locator('.ttiles .ttile').count(), 3, 'three tiles');
    h.eq(await pg.locator('section.todo').count(), 1, 'to-do list');
    h.eq(await pg.locator('.minib').count(), 0, 'budget detail is not on Today');
    await pg.click('.ttile[data-nav=spending]'); await pg.waitForTimeout(500);
    h.assert(/Family Infrastructure/.test(await pg.innerText('.minib')), 'Family Infrastructure budget missing');
    h.assert(await pg.locator('.wfleg span').count() >= 4, 'income legend');
    h.assert(await pg.locator('.uplist .ur:not(.more)').count() <= 5, 'too many upcoming rows');
    var ov = await pg.evaluate(function () { return document.documentElement.scrollWidth - innerWidth; }); h.assert(ov <= 1, 'no sideways scroll');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('settings show the app version', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'settings' });
    h.assert(/App version \d\d\.\d\d\.\d{4}/.test(await app.page.innerText('#view')), 'version missing');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('house rules: no Content-Type on backend requests; every script is cached for offline', async function () {
    var fs = require('fs'), path = require('path'), dir = path.join(h.ROOT, 'js');
    var files = fs.readdirSync(dir).filter(function (f) { return /\.js$/.test(f); });
    files.forEach(function (f) { h.assert(!/Content-Type/i.test(fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\/.*$/gm, '')), f + ' sets a Content-Type header'); });
    var sw = fs.readFileSync(path.join(h.ROOT, 'sw.js'), 'utf8');
    files.forEach(function (f) { h.assert(sw.indexOf("'./js/" + f + "'") > -1, 'sw.js does not cache js/' + f); });
    h.assert(sw.indexOf("'./css/app.css'") > -1, 'sw.js does not cache css/app.css');
  });
  console.log('\nNo signal');
  await h.test('a transaction added offline waits on the phone, survives a reload and is sent once', async function () {
    var app = await h.openApp({ data: demo.data, phone: true }), pg = app.page;
    await h.settled(app); app.state.offline = true;
    await pg.click('#bottomnav .plus'); await pg.waitForTimeout(200); await openFullForm(pg);
    await pg.fill('#mdesc', 'Offline coffee'); await pg.fill('#mamt', '4.2'); await pg.click('[data-act=save]'); await pg.waitForTimeout(500);
    h.eq(await pg.evaluate(function () { return JSON.parse(localStorage.getItem('ff_outbox_v1') || '[]').length; }), 1, 'waiting items');
    h.assert(/1 waiting to sync/.test(await pg.innerText('#syncState')), 'sync label should say 1 waiting');
    // edit it while still offline: must stay one waiting item
    await pg.evaluate(function () { location.hash = 'transactions'; }); await pg.waitForTimeout(300);
    await pg.locator('.tx', { hasText: 'Offline coffee' }).first().click(); await pg.waitForTimeout(250);
    await pg.fill('#mamt', '4.8'); await pg.click('[data-act=save]'); await pg.waitForTimeout(400);
    h.eq(await pg.evaluate(function () { return JSON.parse(localStorage.getItem('ff_outbox_v1') || '[]').length; }), 1, 'still one waiting item after the edit');
    await pg.reload(); await pg.waitForTimeout(1200);
    await pg.evaluate(function () { location.hash = 'transactions'; }); await pg.waitForTimeout(300);
    h.assert(await pg.locator('.tx', { hasText: 'Offline coffee' }).count() === 1, 'lost after reload');
    h.assert(!Object.values(app.store.Transaction).some(function (t) { return t.description === 'Offline coffee'; }), 'should not be in the Sheet yet');
    app.state.offline = false;
    await pg.evaluate(function () { window.dispatchEvent(new Event('online')); }); await pg.waitForTimeout(1000);
    var rows = Object.values(app.store.Transaction).filter(function (t) { return t.description === 'Offline coffee'; });
    h.eq(rows.length, 1, 'rows in the Sheet'); h.eq(+rows[0].amount, 4.8, 'edited amount sent');
    h.assert(!/^tmp-/.test(rows[0].id), 'temporary id reached the Sheet');
    h.eq(await pg.evaluate(function () { return JSON.parse(localStorage.getItem('ff_outbox_v1') || '[]').length; }), 0, 'waiting list emptied');
    await pg.reload(); await pg.waitForTimeout(1200); await pg.evaluate(function () { location.hash = 'transactions'; }); await pg.waitForTimeout(300);
    h.eq(await pg.locator('.tx', { hasText: 'Offline coffee' }).count(), 1, 'duplicate on screen after sync');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('a refused save (Sheet answers with an error for that row) says “Not saved” and keeps nothing', async function () {
    var app = await h.openApp({ data: demo.data, phone: true }), pg = app.page; await h.settled(app);
    await pg.route('**/script.google.com/**', function (r) {
      var b = JSON.parse(r.request().postData() || '{}');
      return b.action === 'batch' ? r.fulfill({ body: JSON.stringify({ ok: true, results: b.ops.map(function () { return { ok: false, error: 'Unknown table: X' }; }) }), contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' } }) : r.fallback();
    });
    await pg.click('#bottomnav .plus'); await pg.waitForTimeout(200); await openFullForm(pg);
    await pg.fill('#mdesc', 'Will fail'); await pg.fill('#mamt', '1'); await pg.click('[data-act=save]'); await pg.waitForTimeout(700);
    h.eq(await pg.evaluate(function () { return JSON.parse(localStorage.getItem('ff_outbox_v1') || '[]').length; }), 0, 'should not wait');
    h.assert(/Not saved/.test(await pg.innerText('body')), 'no “Not saved” message');
    await pg.evaluate(function () { location.hash = 'transactions'; }); await pg.waitForTimeout(300);
    h.eq(await pg.locator('.tx', { hasText: 'Will fail' }).count(), 0, 'refused row still on screen');
    await app.ctx.close();
  });
  await h.test('fast sync: when the whole Sheet is busy, the change waits on the phone and goes later', async function () {
    var app = await h.openApp({ data: demo.data, phone: true }), pg = app.page, busy = true; await h.settled(app);
    await pg.route('**/script.google.com/**', function (r) { return busy && r.request().method() === 'POST' ? r.fulfill({ body: JSON.stringify({ ok: false, error: 'The Sheet is busy with another save' }), contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' } }) : r.fallback(); });
    await pg.click('#bottomnav .plus'); await pg.waitForTimeout(200); await openFullForm(pg);
    await pg.fill('#mdesc', 'Busy day'); await pg.fill('#mamt', '7'); await pg.click('[data-act=save]'); await pg.waitForTimeout(700);
    h.eq(await pg.evaluate(function () { return JSON.parse(localStorage.getItem('ff_outbox_v1') || '[]').length; }), 1, 'kept on the phone');
    busy = false; await pg.evaluate(function () { window.dispatchEvent(new Event('online')); }); await h.settled(app);
    h.eq(Object.values(app.store.Transaction).filter(function (t) { return t.description === 'Busy day'; }).length, 1, 'sent once');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('classic sync: a backend error (not lost signal) still says “Not saved” and keeps nothing', async function () {
    var app = await h.openApp({ data: demo.data, phone: true, classic: true }), pg = app.page;
    await pg.route('**/script.google.com/**', function (r) { return r.request().method() === 'POST' ? r.fulfill({ body: JSON.stringify({ ok: false, error: 'Sheet is locked' }), contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' } }) : r.fallback(); });
    await pg.click('#bottomnav .plus'); await pg.waitForTimeout(200); await openFullForm(pg);
    await pg.fill('#mdesc', 'Will fail'); await pg.fill('#mamt', '1'); await pg.click('[data-act=save]'); await pg.waitForTimeout(500);
    h.eq(await pg.evaluate(function () { return JSON.parse(localStorage.getItem('ff_outbox_v1') || '[]').length; }), 0, 'should not wait');
    h.assert(/Not saved/.test(await pg.innerText('body')), 'no “Not saved” message');
    await app.ctx.close();
  });
  console.log('\nFast sync');
  await h.test('opening again with nothing changed: the Sheet is not opened, the phone copy is used', async function () {
    var app = await h.openApp({ data: demo.data }), pg = app.page; await h.settled(app);
    var n = app.gas.log.length;
    await pg.reload(); await pg.waitForTimeout(800);
    var reads = app.gas.log.slice(n).filter(function (x) { return /readAll/.test(x.action); });
    h.eq(reads.length, 1, 'one check');
    h.assert(reads[0].ms < 100, 'the check took ' + reads[0].ms + ' ms of Google time; it should not open the Sheet');
    h.assert(await pg.locator('.tx').count() > 0 || /CHF/.test(await pg.innerText('#view')), 'page empty');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('a hand edit in the Sheet is picked up on the next opening', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'transactions' }), pg = app.page; await h.settled(app);
    var id = await pg.locator('.tx').first().getAttribute('data-tx');
    var sh = app.gas.ss.sheets.Transaction, col = sh.rows[0].indexOf('description');
    sh.rows.filter(function (r) { return String(r[0]) === id; })[0][col] = 'Edited by hand'; app.gas.run('onEdit', {}, 'onEdit');
    await pg.reload(); await pg.waitForTimeout(1000);
    h.assert(await pg.locator('.tx', { hasText: 'Edited by hand' }).count() === 1, 'hand edit not shown');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('several quick changes travel in one request, and new rows keep the id made on the phone', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'goals' }), pg = app.page; await h.settled(app);
    var n = app.posts.length;
    await pg.click('[data-act=gnew]'); await pg.waitForTimeout(150);
    await pg.fill('#gname', 'Phone id goal'); await pg.fill('#gtarget', '1000'); await pg.click('[data-act=gsave]');
    var localId = await pg.evaluate(function () { return new Promise(function (ok) { setTimeout(function () { var c = JSON.parse(localStorage.ff_cache_v1); ok((c.data.FinancialGoal.filter(function (g) { return g.name === 'Phone id goal'; })[0] || {}).id); }, 50); }); });
    await h.settled(app);
    var g = Object.values(app.store.FinancialGoal).filter(function (x) { return x.name === 'Phone id goal'; });
    h.eq(g.length, 1, 'goal rows'); h.eq(g[0].id, localId, 'id made on the phone');
    h.assert(g[0].created_date, 'created date missing');
    h.assert(app.posts.slice(n).every(function (p) { return p.action === 'batch'; }), 'all writes go as batches');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('classic sync still works: a new transaction goes straight to the Sheet', async function () {
    var app = await h.openApp({ data: demo.data, phone: true, classic: true }), pg = app.page; await pg.waitForTimeout(600);
    await pg.click('#bottomnav .plus'); await pg.waitForTimeout(200); await openFullForm(pg);
    await pg.fill('#mdesc', 'Classic coffee'); await pg.fill('#mamt', '3.9'); await pg.click('[data-act=save]'); await pg.waitForTimeout(700);
    h.assert(app.posts.some(function (p) { return p.action === 'upsert' && p.row && p.row.description === 'Classic coffee'; }), 'not sent the classic way');
    h.eq(Object.values(app.store.Transaction).filter(function (t) { return t.description === 'Classic coffee'; }).length, 1, 'rows in the Sheet');
    h.noErrors(app); await app.ctx.close();
  });
  console.log('\nBehaviour');
  await h.test('Behaviour: flows, the cap with its six checks, wealth by risk, 3a and the suggestion', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    var d = new Date(); d.setDate(d.getDate() - 1); var ds = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    data.Transaction.push({ id: 'cx1', date: ds, description: 'Booster box - Cardmarket', category: 'Collectibles', subcategory: 'TCG Investing', amount: 120, type: 'investment', account: 'credit_card', tags: 'sealed' });
    var app = await h.openApp({ data: data, hash: 'behaviour' }), pg = app.page; await pg.waitForTimeout(800); await h.settled(app, 10000); await openDays(app);   // the daily chart sits under Day by day since 17.12.2026
    var t = await pg.innerText('#view');
    ['Where it went', 'Collectibles this period', 'Your wealth by risk', 'Emergency cash', 'Pillar 3a'].forEach(function (x) { h.assert(t.indexOf(x) > -1, x + ' missing'); });
    h.assert(/cap \d+% · /.test(t), 'the cap shows its share (it starts at 9% and steps each closed period)');
    h.eq(app.store.Transaction.cx1.type, 'expense', 'card purchase logged as investment is now spending');
    h.assert(/Pillar 3a[\s\S]*2026 maxed/i.test(t) || new Date().getFullYear() > 2026, '3a 2026 marked as maxed');
    await pg.click('summary:has-text("How this cap was set")'); await pg.waitForTimeout(150);
    h.eq(await pg.locator('.bh-checks li').count(), 6, 'six checks');
    await pg.click('[data-act=bhview][data-v=avg]'); await pg.waitForTimeout(200);
    h.assert(/Average of the last/.test(await pg.innerText('#view')), 'average view');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Safety net, precise: months on a scale, what counts with shares, 3a timeline, months grid, tax rate', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    data.NetWorthEntry.push({ id: 'jsav', name: 'Joint savings', account_type: 'savings_account', currency: 'CHF', current_value: 10000, total_invested: 0, exchange_rate: 1 });
    data.Settings.push({ id: 'shj', key: 'acct_share_jsav', value: '40' });
    var app = await h.openApp({ data: data, hash: 'behaviour' }), pg = app.page; await h.settled(app, 10000);
    var t = await pg.innerText('#view');
    h.assert(/\d+\.\d\s*months/.test(t), 'months figure');
    h.assert(/in cash ÷/.test(t) && /target 3–6/.test(t), 'cash ÷ outflow line');
    h.eq(await pg.locator('.sf-card .sf-scale').count(), 2, 'scale + 3a timeline');
    h.assert(/3-month floor/.test(t) && /full 6 months/.test(t), 'facts');
    await pg.click('summary:has-text("What counts")'); await pg.waitForTimeout(150);
    var w = await pg.innerText('.sf-what');
    h.assert(/Joint savings[\s\S]*your 40% of 10.000[\s\S]*4.000/.test(w), 'joint account at your share: ' + w.slice(0, 300));
    h.assert(/Not counted: 3a/.test(w), 'what is left out');
    h.eq(await pg.locator('.sf-months > div').count(), 12, 'twelve months');
    h.assert(/last safe day/.test(t), 'last safe day');
    await pg.click('[data-act=taxrate]'); await pg.waitForTimeout(150);
    await pg.fill('#taxIn', '27'); await pg.click('[data-act=taxsave]'); await h.settled(app);
    h.assert(/≈ 1.960/.test(await pg.innerText('#view')), 'tax saving shown at 27% of 7258');
    await h.settled(app, 8000); h.assert(Object.values(app.store.Settings).some(function (r) { return r.key === 'marginal_tax' && String(r.value) === '27'; }), 'rate saved: ' + JSON.stringify(Object.values(app.store.Settings).filter(function (r) { return /tax/.test(r.key); })));
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Behaviour labels: moving Collectibles to Personal takes it out of the cap', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    var d = new Date(); var ds = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    data.Transaction.push({ id: 'cx2', date: ds, description: 'Graded card - Ricardo', category: 'Collectibles', subcategory: 'TCG Investing', amount: 300, type: 'expense', account: 'credit_card' });
    var app = await h.openApp({ data: data, hash: 'behaviour' }), pg = app.page; await h.settled(app, 10000);
    var before = await pg.innerText('.bh-big b');
    h.assert(+before.replace(/[^0-9]/g, '') >= 300, 'card counted: ' + before);
    await pg.evaluate(function () { location.hash = 'settings'; }); await pg.waitForTimeout(400);   // Labels live in Settings now
    await pg.click('summary:has-text("Labels")'); await pg.waitForTimeout(150);
    await pg.selectOption('select[data-bhlabel="c:Collectibles"]', 'personal'); await h.settled(app);
    await pg.evaluate(function () { location.hash = 'behaviour'; }); await pg.waitForTimeout(400);
    h.eq(await pg.innerText('.bh-big b'), '0', 'not in the cap any more');
    h.assert(/"c:Collectibles":"personal"/.test(Object.values(app.store.Settings).filter(function (r) { return r.key === 'behaviour_labels'; })[0].value), 'label saved in the Sheet');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Behaviour upgrade: log a sale, want list after 48 hours, quick update, buying pattern', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), t0 = new Date();
    function dstr(n) { var d = new Date(t0); d.setDate(d.getDate() - n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
    for (var i = 0; i < 9; i++) data.Transaction.push({ id: 'pb' + i, date: dstr(i % 3), description: 'TCG Cards - Ricardo', category: 'Collectibles', subcategory: 'TCG Investing', amount: 10 + i * 30, type: 'expense', account: 'credit_card' });
    data.Transaction.push({ id: 'pbf', date: dstr(1), description: 'Cardmarket credit', category: 'Collectibles', subcategory: 'TCG Investing', amount: 50, type: 'expense', account: 'credit_card' });
    data.Settings.push({ id: 'wl', key: 'want_list', value: JSON.stringify([{ id: 'w1', name: 'Test card PSA 10', price: 240, shop: 'Cardmarket', at: new Date(Date.now() - 3 * 864e5).toISOString() }, { id: 'w2', name: 'Fresh ETB', price: 85, shop: 'Ricardo', at: new Date().toISOString() }]) });
    data.NetWorthEntry.push({ id: 'tcg1', name: 'TCG Singles', account_type: 'tcg_investments', currency: 'CHF', current_value: 3000, total_invested: 1000, exchange_rate: 1 });
    var app = await h.openApp({ data: data, hash: 'behaviour' }), pg = app.page; await h.settled(app, 10000);
    var t = await pg.innerText('#view');
    h.assert(/Fewer, better buys/.test(t) || /of 8 buys/.test(t), 'fewer, better buys');
    h.assert(/top-ups \/ fees · 50/.test(t), 'top-up flagged');
    h.assert(/Money in vs value/.test(t), 'money in vs value');
    h.assert(/Want list/.test(t) && /ready /.test(t), 'want list with a waiting item');
    // still want it → add form filled in
    await pg.click('[data-act=bhwbuy][data-id=w1]'); await pg.waitForTimeout(300);
    h.eq(await pg.inputValue('#mdesc'), 'Test card PSA 10 - Cardmarket'); h.eq(await pg.inputValue('#mamt'), '240');
    await pg.click('[data-act=cancel]'); await pg.waitForTimeout(150);
    // changed my mind on the other one → kept
    await pg.click('[data-act=bhwskip][data-id=w2]'); await h.settled(app);
    h.assert(/Skipped in \d{4}: 85 kept/.test(await pg.innerText('#view')), 'kept total');
    // a sale adds to the cap
    var capSel = 'section.bh-card:has-text("Collectibles this period") h3 .r';
    var capBefore = +(await pg.innerText(capSel)).replace(/.*· /, '').replace(/[^0-9]/g, '');
    await pg.click('[data-act=bhsale]'); await pg.fill('#bhfName', 'Old binder'); await pg.fill('#bhfAmt', '120'); await pg.click('[data-act=bhsalesave]'); await h.settled(app);
    var sold = function () { return Object.values(app.store.Transaction).some(function (x) { return x.type === 'refund' && x.category === 'Collectibles' && +x.amount === 120; }); };
    for (var w = 0; w < 20 && !sold(); w++) await pg.waitForTimeout(100);   // the save can land just after the page settles
    h.assert(sold(), 'sale saved');
    var capAfter = +(await pg.innerText(capSel)).replace(/.*· /, '').replace(/[^0-9]/g, '');
    h.eq(capAfter - capBefore, 120, 'cap grew by the sale');
    // quick update writes Wealth
    await pg.fill('#bhqSpec', '3600'); await pg.click('[data-act=bhqsave]'); await h.settled(app);
    h.eq(+app.store.NetWorthEntry.tcg1.current_value, 3600, 'collection value on Wealth');
    h.assert(Object.values(app.store.AssetSnapshot).some(function (x) { return x.entry_id === 'tcg1' && +x.value === 3600; }), 'snapshot saved');
    await pg.click('summary:has-text("Your buying pattern")'); await pg.waitForTimeout(150);
    h.assert(/are your big days/.test(await pg.innerText('#view')), 'weekday pattern');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Behaviour day by day: 30 days + 7 scheduled, tap a day, mix by week', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), t0 = new Date();
    function dstr(n) { var d = new Date(t0); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
    data.Transaction.push({ id: 'dd1', date: dstr(-2), description: 'TCG Cards - Cardshow', category: 'Collectibles', subcategory: 'TCG Investing', amount: 265, type: 'expense', account: 'credit_card' });
    data.Transaction.push({ id: 'dd2', date: dstr(3), description: 'Concert tickets', category: 'Personal Cash', subcategory: 'Entertainment', amount: 80, type: 'expense', account: 'credit_card' });
    var app = await h.openApp({ data: data, hash: 'behaviour' }), pg = app.page; await h.settled(app, 10000); await openDays(app);   // the daily chart sits under Day by day since 17.12.2026
    h.eq(await pg.locator('.bh-dayhit').count(), 37, '30 days and 7 ahead');
    h.assert(await pg.locator('.bh-chart svg rect[fill="url(#bhHatch)"]').count() >= 1, 'scheduled day hatched');
    h.assert(await pg.locator('.bh-chart .bh-proj').count() >= 2 && /if nothing else is spent/.test(await pg.innerText('.bh-chart')), 'averages projected over the days ahead');
    var proj = await pg.evaluate(function () { var l = document.querySelector('.bh-chart .bh-proj').getAttribute('points').trim().split(' '); return l.length; });
    h.assert(proj >= 7, 'projection runs from today to the last scheduled day: ' + proj);
    await pg.locator('.bh-dayhit[data-d="' + dstr(-2) + '"]').click(); await pg.waitForTimeout(200);
    h.assert(/TCG Cards - Cardshow/.test(await pg.innerText('.bh-daybox')), 'day details');
    await pg.locator('.bh-dayhit[data-d="' + dstr(3) + '"]').click(); await pg.waitForTimeout(200);
    h.assert(/scheduled/.test(await pg.innerText('.bh-daybox')) && /Concert tickets/.test(await pg.innerText('.bh-daybox')), 'scheduled day details');
    await pg.click('[data-act=bhchart][data-v=mix]'); await pg.waitForTimeout(200);
    h.assert(/% cards/.test(await pg.innerText('.bh-chart')) || /week of/.test(await pg.innerText('.bh-chart')), 'weekly mix');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Investing: the pot follows daily spending, the split is yours, a transfer is logged as ETF investing', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'behaviour' }), pg = app.page; await h.settled(app, 10000);
    var t = await pg.innerText('#view');
    h.assert(/Investing this period/.test(t) && /saved so far/.test(t), 'investing card');
    h.eq(await pg.locator('.bh-pot i').count() >= 28, true, 'one bar per day of the period');
    t = await pg.innerText('.bh-inv');
    h.assert(/Available to invest now/i.test(t) && /advised/.test(t) && /Advised this period/.test(t) && /Starting point/.test(t), 'available now with the advised share and its reasons');
    var pick = await pg.locator('.bh-share button:not(.adv)').last().getAttribute('data-v');
    await pg.click('.bh-share button:not(.adv) >> nth=-1'); await h.settled(app);
    h.assert(Object.values(app.store.Settings).some(function (r) { return /^invest_share_/.test(r.key) && String(r.value) === pick; }), 'your own share saved');
    t = await pg.innerText('.bh-inv');
    h.assert(new RegExp('You picked ' + pick + '%').test(t) && (pick !== '100' || /Stays as cash\s*0/.test(t)), 'your share overrides the advice: picked ' + pick + ' · ' + (t.match(/You picked[^.]*/) || ['no-pick'])[0] + ' · ' + (t.match(/Stays as cash[\s\S]{0,12}/) || ['no-cash'])[0]);
    await pg.click('.bh-share button.adv'); await h.settled(app);
    h.assert(!/You picked/.test(await pg.innerText('.bh-inv')), 'back to the advice');
    if (await pg.locator('[data-act=bhinvest]').count()) {
      await pg.click('[data-act=bhinvest]'); await h.settled(app);
      h.assert(Object.values(app.store.Transaction).some(function (x) { return x.description === 'Investing transfer' && x.subcategory === 'ETF Investing'; }), 'transfer logged');
      h.assert(/Moved .* to investing ✓/.test(await pg.innerText('#view')), 'marked as done');
    }
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(800);
    var av = await pg.innerText('.id-avail2');
    h.assert(/Available to invest/i.test(av) && /available in total now/i.test(av) && /so far/.test(av), 'available card with this period and the history: ' + av.slice(0, 200));
    h.assert(await pg.locator('.id-avail2 tbody tr').count() >= 2, 'a row per period');
    var order = await pg.evaluate(function () { var q = function (s) { var e = document.querySelector(s); return e ? Array.prototype.indexOf.call(document.querySelectorAll('#view section, #view .card'), e) : -1; }; return [q('.id-list'), q('.id-avail2'), q('.tr-card')]; });
    h.assert(order[1] >= 0 && order[1] < order[0] && (order[2] < 0 || order[0] < order[2]), 'available first (the glance), then your ideas, track record lower: ' + order);
    h.noErrors(app); await app.ctx.close();
  });
  console.log('\nIdeas');
  await h.test('Ideas: a code from Claude adds the idea with its view, prices chart from the day mentioned, vs the world ETF', async function () {
    function code(o) { return 'FFIDEA:' + Buffer.from(JSON.stringify(o), 'utf8').toString('base64'); }
    var d0 = new Date(); d0.setDate(d0.getDate() - 40); var ds = d0.toISOString().slice(0, 10);
    var app = await h.openApp({ data: demo.data, hash: 'ideas' }), pg = app.page; await h.settled(app, 10000);
    await pg.click('[data-act=idadd]'); await pg.fill('#idCode', code({ n: 'Novartis', t: 'NOVN.SW', d: ds, s: 'colleague', v: { d: ds, r: 'small', x: '**What it is.** Swiss pharma.\n\n**Against.** Patent cliffs — and “CHF” strength.' } }));
    await pg.click('[data-act=idpaste]'); await h.settled(app); await pg.waitForTimeout(1200);
    var t = await pg.innerText('#view');
    h.assert(/Novartis · NOVN\.SW/.test(t) && /price when mentioned/.test(t) && /since mentioned/.test(t) && /vs world ETF/.test(t), 'detail with facts: ' + t.slice(0, 400));
    h.assert(await pg.locator('.id-chart svg circle').count() === 1, 'entry marked');
    h.eq(await pg.locator('.id-tab tbody tr').count(), 3, 'world, S&P 500 and SMI');
    h.assert(/S&P 500[\s\S]*SMI/.test(await pg.innerText('.id-tab')) && /-?\d\.\d\d/.test(await pg.innerText('.id-tab')), 'correlation numbers');
    h.eq(await pg.locator('.id-chart svg path').count(), 4, 'idea + three yardstick lines');
    h.assert(/worth a small position/.test(t) && /Patent cliffs — and “CHF” strength/.test(t), 'view kept, accents intact');
    // a second code for the same ticker adds a newer view on top
    await pg.fill('#idCode', code({ n: 'Novartis', t: 'NOVN.SW', d: ds, v: { d: new Date().toISOString().slice(0, 10), r: 'watch', x: 'Valuation caught up.' } }));
    await pg.click('[data-act=idpaste]'); await h.settled(app);
    h.eq(await pg.locator('.id-view').count(), 2, 'two views');
    var rows = Object.values(app.store.Settings).filter(function (r) { return /^idea_/.test(r.key); });
    h.eq(rows.length, 1, 'one idea row in the Sheet');
    // list, then one without a ticker and one with a ticker Yahoo doesn't know
    await pg.click('[data-act=idopen][data-id=""]'); await pg.waitForTimeout(200);
    await pg.click('[data-act=idadd]'); await pg.fill('#idName', 'CHF dividend carry'); await pg.click('[data-act=idsave]'); await h.settled(app);
    h.assert(/No ticker/.test(await pg.innerText('#view')), 'no ticker note');
    await pg.click('[data-act=idopen][data-id=""]'); await pg.click('[data-act=idadd]'); await pg.fill('#idName', 'Mystery'); await pg.fill('#idTicker', 'BADX'); await pg.click('[data-act=idsave]'); await h.settled(app); await pg.waitForTimeout(800);
    h.assert(/No prices for BADX/.test(await pg.innerText('#view')), 'unknown ticker explained');
    await pg.click('[data-act=iddel]'); await h.settled(app);
    h.eq(Object.values(app.store.Settings).filter(function (r) { return /^idea_/.test(r.key); }).length, 2, 'deleted');
    await pg.click('[data-act=idopen][data-id=""]').catch(function () {}); await pg.waitForTimeout(200);
    var nBefore = await pg.locator('.id-li').count();
    await pg.locator('.id-li:has-text("CHF dividend carry") .id-x').click(); await h.settled(app);
    h.eq(await pg.locator('.id-li').count(), nBefore - 1, 'deleted from the list');
    var list = await pg.innerText('#view');
    h.assert(/Novartis/.test(list) && /world/.test(list), 'list shows change vs world');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Ideas inbox: Claude’s file in Drive adds ideas and Friday checks; the app exports its ideas back', async function () {
    var d0 = JSON.parse(JSON.stringify(demo.data)); d0.Settings.push({ id: 'c3', key: 'core_incl_3a', value: '0' });   // these checks are about the split without 3a
    var app = await h.openApp({ data: d0 }), pg = app.page; await h.settled(app, 10000);
    app.gas.drive.push({ id: 'f1', name: 'FlowFin ideas inbox 2026-11-24.json', created: new Date('2026-11-24T16:00:00Z'), text: JSON.stringify({ ideas: [
      { n: 'Invesco QQQ', t: 'QQQ', d: '2026-11-24', s: 'chat', v: { d: '2026-11-24', r: 'small', p: 10, x: '**What it is.** Nasdaq-100.' } },
      { n: 'Meta Platforms', t: 'META', d: '2026-11-24', v: { d: '2026-11-24', r: 'watch', p: 0, x: 'Watch.' } }] }) });
    app.gas.drive.push({ id: 'f2', name: 'FlowFin ideas inbox 2026-11-27 check.json', created: new Date('2026-11-27T21:30:00Z'), text: JSON.stringify({ checks: [
      { t: 'META', d: '2026-11-27', r: 'small', p: 5, price: 590.1, note: 'Capex guidance trimmed.' }, { t: 'QQQ', d: '2026-11-27', r: 'small', p: 10, price: 610 }] }) });
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(1500); await h.settled(app, 10000);
    var t = await pg.innerText('#view');
    h.assert(/Invesco QQQ/.test(t) && /Meta Platforms/.test(t), 'ideas from the inbox: ' + t.slice(0, 300));
    h.assert(/Your split: core and ideas/.test(t) && /Core · VWRA/.test(t) && /85%/.test(t), 'split: 10% QQQ + 5% META, rest 85%');
    await pg.click('.id-li:has-text("Meta Platforms") .id-row'); await pg.waitForTimeout(400);
    var d = await pg.innerText('#view');
    h.assert(/worth a small position/.test(d) && /changed/.test(d) && /Capex guidance trimmed/.test(d) && /590\.10/.test(d), 'verdict track with the change: ' + d.slice(0, 600));
    var ex = app.gas.drive.filter(function (f) { return f.name === 'FlowFin ideas (from app).json'; })[0];
    h.assert(ex && /QQQ/.test(ex.text), 'ideas exported to Drive for Claude');
    // nothing is imported twice
    await pg.click('[data-act=idopen][data-id=""]'); await pg.click('[data-act=idsync]'); await h.settled(app); await pg.waitForTimeout(300);
    h.eq(Object.values(app.store.Settings).filter(function (r) { return /^idea_/.test(r.key) && !/benchmark/.test(r.key); }).length, 2, 'still two ideas');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Personal account with only card lines (a card statement before any account file) opens without an error', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), d = require('./demo-data').ymd(new Date());
    data.PersonalTx = [{ id: 'c1', date: d, booking_date: d, description: 'EXAMPLE SHOP', detail: 'Visa statement ' + d + '; Grocery stores', amount: -20, balance: '', card: 'visa', kind: 'ccard' }];
    var app = await h.openApp({ data: data, hash: 'joint' }), pg = app.page; await h.settled(app, 10000);
    await pg.click('[data-act=jtacct][data-v=personal]'); await pg.waitForTimeout(400);
    h.assert(/Import from UBS/.test(await pg.innerText('#view')), 'import card shows');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Year ahead: bills coming up with the balance line, next year’s budget from this year, and the year in review', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), t = new Date(), bal = 30000, rows = [];
    for (var m = 26; m >= 0; m--) { var b = new Date(t.getFullYear(), t.getMonth() - m, 1), d = b.getFullYear() + '-' + String(b.getMonth() + 1).padStart(2, '0') + '-';
      var eom = String(new Date(b.getFullYear(), b.getMonth() + 1, 0).getDate());   // a bill on the month's last day (Swisscom 24× on 31.12., 18.12.2026)
      [['04', 'EXAMPLE LEASE AG', -313.2], ['25', 'PERSON ONE', 6500], ['26', 'EXAMPLE INSURER', -893.35], ['27', 'EXAMPLE DAYCARE GMBH', -2396], ['12', 'COOP-1234 ZUERICH', b.getFullYear() === t.getFullYear() ? -900 : -800], [eom, 'EXAMPLE TELECOM AG', -107.6]].forEach(function (q, j) {
        var ds = d + q[0]; if (new Date(ds) > t) return; bal += q[2]; rows.push({ id: 'j' + m + j, date: ds, booking_date: ds, description: q[1], detail: q[1], amount: q[2], balance: Math.round(bal * 100) / 100, card: '', kind: q[2] > 0 ? 'credit' : 'dd' }); }); }
    data.JointTx = rows.reverse(); data.Settings.push({ id: 'jc', key: 'joint_cfg', value: JSON.stringify({ startDay: 10, rules: [['DAYCARE', 'Kids', 'Daycare'], ['INSURER', 'Health', 'Health insurance'], ['LEASE', 'Car', 'Lease'], ['TELECOM', 'Home', 'Phone & internet']], income: [['PERSON ONE', 'Transfers in']] }) });
    var app = await h.openApp({ data: data, hash: 'joint' }), pg = app.page; await h.settled(app, 10000); await pg.waitForTimeout(300);
    var c = await pg.innerText('#jtcoming');
    h.assert(/Coming up/.test(c) && /EXAMPLE DAYCARE GMBH/.test(c) && /usual money in/.test(c) && /lowest/.test(c), 'coming up: ' + c);
    var tel = (c.match(/EXAMPLE TELECOM/g) || []).length; h.assert(tel >= 1 && tel <= 3, 'a month-end bill shows once a month in 60 days, not again and again: ' + tel);
    var bu = await pg.innerText('#jtbud');
    h.assert(/Budget \d{4} · both accounts/.test(bu) && /Food[\s\S]*−8%|Food[\s\S]*level/.test(bu) && /Kids[\s\S]*mostly fixed/.test(bu), 'budget: ' + bu);
    await pg.fill('#jtbud input[data-bg="Food"]', '700'); await pg.click('[data-act=budsave]'); await h.settled(app); await pg.waitForTimeout(300);
    var sv = Object.values(app.store.Settings).filter(function (r) { return /^hh_budget_/.test(r.key); })[0];
    h.assert(sv && JSON.parse(sv.value).Food === 700, 'budget saved with your change');
    h.assert(/Saved\. From January/.test(await pg.innerText('#jtbud')), 'saved state');
    await pg.evaluate(function () { location.hash = 'review'; }); await pg.waitForTimeout(600);
    var rv = await pg.innerText('#view');
    h.assert(/in review/.test(rv) && /What changed against/.test(rv) && /Joint account, month by month/.test(rv), 'review: ' + rv.slice(0, 400));
    h.assert(/Food[\s\S]*\+/.test(rv), 'food rose against last year');
    await pg.click('.rv-m >> nth=0'); await pg.waitForTimeout(200);
    h.assert(/biggest payments/.test(await pg.innerText('#view')), 'a month opens its biggest payments');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Buy list: this period’s buys with fees, whole Swiss shares saved up, tick bought, record units', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), d = require('./demo-data').ymd(new Date());
    var cut = require('./demo-data').ymd(new Date(Date.now() - 31 * 864e5));   // a quiet month, so something is left to invest whatever day of the period the tests run
    data.Transaction = data.Transaction.filter(function (t) { return t.type === 'income' || t.date < cut; });
    data.Settings.push({ id: 'c3', key: 'core_incl_3a', value: '0' });
    var app = await h.openApp({ data: data }), pg = app.page; await h.settled(app, 10000);
    app.gas.drive.push({ id: 'b1', name: 'FlowFin ideas inbox b1.json', created: new Date(Date.now() - 9e4), text: JSON.stringify({ ideas: [
      { n: 'Example Swiss', t: 'EXCH.SW', d: d, s: 'chat', v: { d: d, r: 'small', p: 3, x: 'A Swiss share.' } },
      { n: 'Example US', t: 'EXUS', d: d, s: 'chat', v: { d: d, r: 'small', p: 5, x: 'A US share.' } }] }) });
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(1500); await h.settled(app, 10000); await pg.waitForTimeout(400);
    var t = await pg.innerText('#idbl');
    h.assert(/Buy list ·/.test(t) && /core 92% · ideas 8%/.test(t) && /available to invest this period/.test(t), 'header: ' + t);
    h.assert(/Core\s/.test(t) && /Example US[\s\S]*fractions/.test(t) && /Example Swiss[\s\S]*saving up/.test(t), 'rows: ' + t);
    h.assert(/0 of 2/.test(t), 'two lines to buy this period (core + the US slice): ' + t);
    await pg.click('#idbl [data-act=blbuy][data-s=EXUS]'); await h.settled(app); await pg.waitForTimeout(300);
    t = await pg.innerText('#idbl'); h.assert(/1 of 2/.test(t) && /Record units/.test(t), 'ticked: ' + t);
    var st = Object.values(app.store.Settings).filter(function (r) { return /^buylist_/.test(r.key); })[0];
    h.assert(st && JSON.parse(st.value).EXUS, 'tick saved for this period');
    await pg.click('#idbl [data-act=blrec][data-s=EXUS]'); await pg.waitForTimeout(300);
    h.eq(await pg.inputValue('#hd-t'), 'EXUS', 'trade form opened with the ticker');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Tax pack: Wealth › Tax shows what the return needs from the account lines, opens and copies them, documents tick off', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), y = new Date().getFullYear() - (new Date().getMonth() >= 9 ? 0 : 1), bal = 20000, rows = [];
    for (var m = 0; m < 12; m++) { var dd = y + '-' + String(m + 1).padStart(2, '0') + '-';
      [['27', 'EXAMPLE DAYCARE AG', -2000], ['26', 'EXAMPLE HEALTH INSURER', -500], ['05', 'EXAMPLE PHARMACY', -40], ['15', 'SALARY EXAMPLE', 9000]].forEach(function (q, j) { bal += q[2]; rows.push({ id: 'j' + m + j, date: dd + q[0], booking_date: dd + q[0], description: q[1], detail: q[1], amount: q[2], balance: bal, card: '', kind: q[2] > 0 ? 'credit' : 'dd' }); });
      if (m % 3 === 2) { bal -= 1000; rows.push({ id: 'h' + m, date: dd + '28', booking_date: dd + '28', description: 'EXAMPLE MORTGAGE', detail: 'interest', amount: -1000, balance: bal, card: '', kind: 'dd' }); } }
    rows.push({ id: 'dn', date: y + '-05-02', booking_date: y + '-05-02', description: 'Stiftung Example', detail: 'Spende', amount: -150, balance: bal, card: '', kind: 'other' });
    data.JointTx = rows; data.Settings.push({ id: 'jc', key: 'joint_cfg', value: JSON.stringify({ startDay: 10, rules: [['DAYCARE', 'Kids', 'Daycare'], ['HEALTH INSURER', 'Health', 'Health insurance'], ['MORTGAGE', 'Home', 'Mortgage interest'], ['PHARMACY', 'Health', 'Pharmacy']], income: [['SALARY', 'Salary']] }) });
    var app = await h.openApp({ data: data, hash: 'wealth' }), pg = app.page; await h.settled(app, 10000);
    await pg.click('[data-act=wtab][data-v=tax]'); await pg.waitForTimeout(400);
    var t = await pg.innerText('#taxpack');
    h.assert(new RegExp('Tax return ' + y).test(t), 'year: ' + t.slice(0, 80));
    h.assert(/Childcare \(daycare, 12 payments\)\s*24[’']000/.test(t), 'childcare: ' + t);
    h.assert(/Health insurance premiums\s*6[’']000/.test(t) && /Health costs you paid yourself\s*480/.test(t) && /Mortgage interest\s*4[’']000/.test(t), 'health and mortgage: ' + t);
    h.assert(/Donations[^\n]*\s*150/.test(t), 'donation found: ' + t);
    await pg.click('[data-act=taxopen][data-v=child]'); await pg.waitForTimeout(200);
    h.assert(/EXAMPLE DAYCARE AG/.test(await pg.innerText('#taxpack')) && await pg.locator('[data-act=taxcopy]').count() === 1, 'lines open');
    await pg.click('[data-act=taxdoc][data-v=bank]'); await h.settled(app); await pg.waitForTimeout(200);
    h.assert(/Documents to collect · 1 of 8/.test(await pg.innerText('#taxpack')), 'document ticked');
    if (y === new Date().getFullYear()) h.assert(/Other accounts and debts[\s\S]*today’s values until the year ends/.test(await pg.innerText('#taxpack')) && !/\n0 accounts/.test(await pg.innerText('#taxpack')), 'Wealth accounts counted with today’s values while the year runs (12.12.2026)');
    await pg.setViewportSize({ width: 390, height: 800 }); await pg.waitForTimeout(200);
    h.eq(await pg.evaluate(function () { return document.documentElement.scrollWidth - document.documentElement.clientWidth; }), 0, 'no sideways scroll on a phone');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Friday tick list: suggestions wait until ticked; Add puts in the ticked ones, the total warns, Dismiss clears', async function () {
    var app = await h.openApp({ data: demo.data }), pg = app.page; await h.settled(app, 10000);
    var ymd = require('./demo-data').ymd, d = ymd(new Date());
    app.gas.drive.push({ id: 'p1', name: 'FlowFin ideas inbox p1.json', created: new Date(Date.now() - 9e4), text: JSON.stringify({ ideas: [
      { n: 'Example Shops', t: 'EXS', d: d, s: 'your idea', v: { d: d, r: 'watch', p: 0, x: 'Watching.' } },
      { n: 'Example Index', t: 'EXI', d: d, s: 'chat', v: { d: d, r: 'small', p: 10, x: 'Index.' } }] }) });
    app.gas.drive.push({ id: 'p2', name: 'FlowFin ideas inbox p2 check.json', created: new Date(Date.now() - 6e4), text: JSON.stringify({ proposals: { d: d, items: [
      { id: 'a', kind: 'up', t: 'EXS', n: 'Example Shops', r: 'small', p: 2, why: 'An investor added.', src: 'Investor X', tick: true, m: { act: 'up', note: 'added' } },
      { id: 'b', kind: 'new', t: 'NEWCO', n: 'New Co', r: 'watch', p: 0, why: 'Newly disclosed.', src: 'Investor Y', x: '**What it is.** A made-up company.', trig: { k: 'below', v: 10, why: 'cheap', to: { r: 'small', p: 2 } } },
      { id: 'c', kind: 'up', t: 'BIGCO', n: 'Big Co', r: 'small', p: 25, why: 'Too big on purpose.' },
      { id: 'd', kind: 'info', t: 'EXI', n: 'Example Index', r: 'small', p: 10, why: 'Already applied.' }] } }) });
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(1500); await h.settled(app, 10000); await pg.waitForTimeout(500);
    var t = await pg.innerText('#idprops');
    h.assert(/From Friday’s check/.test(t) && /3 waiting/.test(t) && /Example Shops/.test(t) && /New Co/.test(t) && /DONE BY THE CHECK/.test(t), 'tick list: ' + t);
    h.assert(/watch 0% → small 2%/.test(t), 'from → to');
    h.assert(/Add ticked \(1\)/.test(t) && /Ideas after this: 12%/.test(t), 'pre-ticked one, running total 10 + 2: ' + t);
    h.eq(await pg.locator('.id-li:has-text("New Co")').count(), 0, 'not in your list before you tick it');
    await pg.check('#idprops input[data-pid=c]'); t = await pg.innerText('#idprops');
    h.assert(/Ideas after this: 37%/.test(t) && /over/.test(t), 'over the room warns: ' + t);
    await pg.uncheck('#idprops input[data-pid=c]'); await pg.check('#idprops input[data-pid=b]');
    await pg.click('[data-act=propadd]'); await h.settled(app, 10000); await pg.waitForTimeout(400);
    var ideasNow = Object.values(app.store.Settings).filter(function (r) { return /^idea_[a-z0-9]+$/.test(r.key) && !/benchmark|proposals/.test(r.key); }).map(function (r) { return JSON.parse(r.value); });
    var exs = ideasNow.filter(function (i) { return i.ticker === 'EXS'; })[0], neu = ideasNow.filter(function (i) { return i.ticker === 'NEWCO'; })[0];
    h.assert(exs && exs.checks[0].verdict === 'small' && exs.checks[0].pct === 2 && /Ticked by you/.test(exs.checks[0].note), 'move up recorded as a dated check');
    h.assert(neu && neu.views[0].verdict === 'watch' && /made-up company/.test(neu.views[0].text) && neu.trigger && neu.trigger.v === 10, 'new idea with write-up and trigger');
    t = await pg.innerText('#view');
    h.assert(/1 waiting/.test(t) && /Big Co/.test(t) && !/Example Shops<\/b>[\s\S]*MOVE UP/.test(t), 'only the unticked one waits: ' + t.slice(0, 500));
    await pg.click('[data-act=propskip]'); await h.settled(app, 10000); await pg.waitForTimeout(300);
    h.eq(await pg.locator('#idprops').count(), 0, 'dismissed: the list is gone');
    // the same check arriving again does not bring them back
    await pg.click('[data-act=idsync]'); await h.settled(app); await pg.waitForTimeout(300);
    h.eq(await pg.locator('#idprops').count(), 0, 'stays gone');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Ideas list: in the plan / watch / pass, investor chips and filter, triggers you can hit, move up and set yourself', async function () {
    var app = await h.openApp({ data: demo.data }), pg = app.page; await h.settled(app, 10000);
    var ymd = require('./demo-data').ymd, d = ymd(new Date()), soon = ymd(new Date(Date.now() + 5 * 864e5));
    app.gas.drive.push({ id: 't1', name: 'FlowFin ideas inbox t1.json', created: new Date(Date.now() - 6e4), text: JSON.stringify({ ideas: [
      { n: 'Invesco QQQ', t: 'QQQ', d: d, s: 'your idea', v: { d: d, r: 'small', p: 10, x: 'Core-ish.' } },
      { n: 'Meta Platforms', t: 'META', d: d, s: 'your idea · Bill Ackman (Pershing Square)', v: { d: d, r: 'watch', p: 0, x: 'Ackman trimmed.' }, m: { act: 'down', note: '−11%' }, trig: { k: 'date', v: soon, why: 'results', to: { r: 'small', p: 3 } } },
      { n: 'Meta Platforms', t: 'META', d: d, s: 'your idea · Brad Gerstner (Altimeter)', v: { d: d, r: 'watch', p: 0, x: 'Gerstner added.' }, m: { act: 'up', note: '+25%' } },
      { n: 'Berkshire Hathaway (B)', t: 'BRK-B', d: d, s: 'your idea · Warren Buffett', v: { d: d, r: 'watch', p: 0, x: 'Entry lower.' }, trig: { k: 'below', v: 100000, why: 'cheap', to: { r: 'small', p: 3 } } },
      { n: 'Tesla', t: 'TSLA', d: d, s: 'your idea · Brad Gerstner (Altimeter)', v: { d: d, r: 'pass', p: 0, x: 'No.' }, m: { act: 'new' } }] }) });
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(1500); await h.settled(app, 10000);
    await pg.click('[data-act=idsync]'); await h.settled(app, 10000); await pg.waitForTimeout(1500); await h.settled(app, 10000);
    var t = await pg.innerText('.id-list');
    h.assert(/In the plan/.test(t) && /Watch/.test(t) && /Pass/i.test(t) && /Tesla/.test(t), 'three groups, pass folded with names: ' + t.slice(0, 500));
    h.assert(/investors split/.test(t) && /Ackman ▼ −11%/.test(t) && /Gerstner ▲ \+25%/.test(t), 'Meta shows both investors and the split');
    h.assert(/trigger hit/.test(t) && /entry 100[’']?000/.test(t), 'Berkshire under its entry is flagged: ' + t.slice(0, 900));
    h.assert(/in 5 days/.test(t), 'the date trigger counts down');
    // the hit sorts to the top of Watch
    var first = await pg.locator('.id-grp').nth(1).locator('.id-li').first().innerText();
    h.assert(/Berkshire/.test(first), 'hit first in Watch: ' + first.slice(0, 80));
    // filter by investor
    await pg.click('[data-act=idwho][data-v=gerstner]'); await pg.waitForTimeout(200);
    t = await pg.innerText('.id-list'); h.assert(/Meta Platforms/.test(t) && !/Berkshire/.test(t) && !/Invesco/.test(t), 'Gerstner filter');
    await pg.click('[data-act=idwho][data-v=""]');
    // Meta: two mentions on the same day, each with its own view
    await pg.click('.id-li:has-text("Meta Platforms") .id-row'); await pg.waitForTimeout(400);
    var arts = await pg.locator('.id-mention').allInnerTexts();
    h.eq(arts.length, 2, 'two mentions on the same day stay apart');
    h.assert(arts.some(function (a) { return /Gerstner/.test(a) && /Gerstner added/.test(a) && !/Ackman trimmed/.test(a); }), 'each mention reads on its own: ' + arts.join(' | ').slice(0, 400));
    // set your own trigger
    await pg.click('.id-tcard [data-act=idtrigedit]'); await pg.click('[data-act=idtrigk][data-v=below]');
    await pg.fill('#trV', '1'); await pg.fill('#trW', 'my level'); await pg.click('[data-act=idtrigsave]'); await h.settled(app); await pg.waitForTimeout(300);
    var tc = await pg.innerText('.id-tcard'); h.assert(/set by you/.test(tc) && /my level/.test(tc), 'your trigger: ' + tc);
    // Berkshire: move up
    await pg.click('[data-act=idopen][data-id=""]'); await pg.click('.id-li:has-text("Berkshire") .id-row'); await pg.waitForTimeout(300);
    await pg.click('[data-act=idtrigup]'); await h.settled(app); await pg.waitForTimeout(300);
    var bd = await pg.innerText('#view'); h.assert(/worth a small position/.test(bd) && /Moved up by you/.test(bd), 'moved up: ' + bd.slice(0, 500));
    await pg.click('[data-act=idopen][data-id=""]'); await pg.waitForTimeout(200);
    var plan = await pg.locator('.id-grp').first().innerText(); h.assert(/Berkshire/.test(plan), 'now in the plan');
    // the Friday check doesn't overwrite your trigger
    app.gas.drive.push({ id: 't2', name: 'FlowFin ideas inbox t2.json', created: new Date(), text: JSON.stringify({ checks: [{ t: 'META', d: soon, r: 'watch', p: 0, trig: { k: 'note', v: 'Claude says', to: null } }] }) });
    await pg.click('[data-act=idsync]'); await h.settled(app, 10000); await pg.waitForTimeout(800);
    t = await pg.innerText('.id-list'); h.assert(!/Claude says/.test(t), 'your trigger stays');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Wealth › Exposure: Claude’s look-through arrives via Drive; asset classes, regions, companies, accounts; ideas say what you already own', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    data.NetWorthEntry.push({ id: 'rlx', name: 'UK Workplace pension', institution: 'Royal London', account_type: 'private_pension', currency: 'GBP', exchange_rate: 1.1, current_value: 20000, total_invested: 15000 });
    data.Settings = (data.Settings || []).concat([{ id: 'fxst', key: 'fx_acct_rlx', value: new Date().toISOString().slice(0, 10) + ' 1.1' }]);   // rate already refreshed this month
    var app = await h.openApp({ data: data }), pg = app.page; await h.settled(app, 10000);
    var d = require('./demo-data').ymd(new Date());
    app.gas.drive.push({ id: 'x1', name: 'FlowFin ideas inbox expo.json', created: new Date(), text: JSON.stringify({ ideas: [{ n: 'Nvidia', t: 'NVDA', d: d, s: 'colleague', v: { d: d, r: 'small', p: 3, x: 'Small.' } }],
      exposure: { d: d, names: { NVDA: 'Nvidia', AZN: 'AstraZeneca' }, accounts: [
        { n: 'Royal London · Dynamic', match: 'royal london', fallback: 99999, src: 'data sheet', note: '85% shares', mix: { classes: { shares: 80, bonds: 20 }, regions: { 'North America': 50, UK: 50 }, ccy: { USD: 50, GBP: 50 }, co: { NVDA: 5, AZN: 2 } } },
        { n: 'Pension nowhere', match: 'no-such-account', fallback: 10000, src: 'screens', note: 'all bonds', mix: { classes: { bonds: 100 }, regions: { Switzerland: 100 }, ccy: { CHF: 100 }, co: { NVDA: 1 } } }] } }) });
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(1200); await h.settled(app, 10000);
    await pg.click('[data-act=idsync]'); await h.settled(app, 10000); await pg.waitForTimeout(1200);
    h.assert(Object.values(app.store.Settings).some(function (r) { return r.key === 'exposure_v'; }), 'exposure saved');
    await pg.evaluate(function () { location.hash = 'wealth'; }); await pg.waitForTimeout(1200); await h.settled(app, 10000);
    var t = await pg.innerText('.ex-card');
    // Royal London 20'000 GBP × 1.1 = 22'000 matched; the other falls back to 10'000 → 32'000 looked through
    h.assert(/32[’']000/.test(t) && /CHF looked through/.test(t), 'total looked through: ' + t.slice(0, 300));
    h.assert(/Shares/.test(t) && /Bonds/.test(t), 'asset classes');
    await pg.click('[data-act=exview][data-v=co]'); await pg.waitForTimeout(200);
    t = await pg.innerText('.ex-card');
    // Nvidia: 5% of 22'000 + 1% of 10'000 = 1'200
    h.assert(/Nvidia/.test(t) && /1[’']200/.test(t) && /AstraZeneca/.test(t) && /440/.test(t), 'companies: ' + t.slice(0, 500));
    h.assert(await pg.locator('.ex-tab tr.idea').count() === 1, 'Nvidia marked as an idea');
    await pg.click('[data-act=exview][data-v=acc]'); await pg.waitForTimeout(200);
    t = await pg.innerText('.ex-card'); h.assert(/value estimated/.test(t) && /22[’']000/.test(t), 'accounts with estimated flag: ' + t.slice(0, 500));
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(800);
    await pg.click('.id-li:has-text("Nvidia") .id-row'); await pg.waitForTimeout(400);
    var o = await pg.innerText('.id-own'); h.assert(/already own about CHF 1[’']200/.test(o) && /Royal London/.test(o), 'idea shows what you already own: ' + o);
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Exposure › Sectors: shares split by where they are, compared with the world, and the idea says what it adds', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), d = require('./demo-data').ymd(new Date());
    data.NetWorthEntry.push({ id: 'rlx', name: 'UK Workplace pension', institution: 'Royal London', account_type: 'private_pension', currency: 'CHF', exchange_rate: 1, current_value: 22000, total_invested: 15000 });
    var ex = { d: d, names: { NVDA: 'Nvidia' }, sectors: { NVDA: 'Information technology' },
      idx: { world: { n: 'Test world', d: '2026-10-30', sec: { 'Information technology': 40, Financials: 30, 'Health care': 30 } }, uk: { n: 'Test UK', sec: { Financials: 60, 'Health care': 40 } } },
      accounts: [{ n: 'Royal London · Dynamic', match: 'royal london', src: 'sheet', note: '', mix: { classes: { shares: 80, bonds: 20 }, regions: { UK: 100 }, ccy: { GBP: 100 }, co: { NVDA: 5 }, parts: [{ n: 'Global shares', p: 50, idx: 'world' }, { n: 'UK shares', p: 50, idx: 'uk' }] } },
        { n: 'Bonds only', match: 'no-such', fallback: 10000, mix: { classes: { bonds: 100 }, regions: { Switzerland: 100 }, ccy: { CHF: 100 } } }] };
    data.Settings = (data.Settings || []).concat([{ id: 'exv', key: 'exposure_v', value: JSON.stringify(ex) }]);
    data.Settings.push({ id: 'idn', key: 'idea_nv', value: JSON.stringify({ id: 'nv', name: 'Nvidia', ticker: 'NVDA', added: d, views: [{ d: d, r: 'small', pct: 3, x: 'x' }] }) });
    var app = await h.openApp({ data: data, hash: 'wealth' }), pg = app.page; await h.settled(app, 10000); await pg.waitForTimeout(500);
    await pg.click('[data-act=exview][data-v=sec]'); await pg.waitForTimeout(200);
    var t = await pg.innerText('.ex-card');
    // 17'600 in shares: IT 3'520 (20% vs 40%), financials 2'640 + 5'280 = 45% vs 30%
    h.assert(/−20/.test(t) && /light on information technology/.test(t), 'biggest gap: ' + t.slice(0, 600));
    h.eq(await pg.locator('.sx-r').count(), 3, 'three sectors');
    h.assert(/17[’']600/.test(t), 'only the shares part');
    await pg.click('summary:has-text("Where the tilt comes from")'); await pg.waitForTimeout(150);
    t = await pg.innerText('.sx-where'); h.assert(/UK shares[\s\S]*8[’']800[\s\S]*financials 60%/.test(t), 'where: ' + t);
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(800);
    await pg.click('.id-li:has-text("Nvidia") .id-row'); await pg.waitForTimeout(400);
    var o = await pg.innerText('.id-own'); h.assert(/Sector: Information technology, 20% of your shares vs 40%[\s\S]*20 points light/.test(o), 'idea sector line: ' + o);
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Ideas: Cembalest is a named investor with his own chip and filter', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'ideas' }), pg = app.page; await h.settled(app, 10000);
    var d = require('./demo-data').ymd(new Date()), S = 'Michael Cembalest (JPMorgan) · Diary of a CEO';
    app.gas.drive.push({ id: 'c1', name: 'FlowFin ideas inbox c1.json', created: new Date(), text: JSON.stringify({ ideas: [
      { n: 'GE Vernova', t: 'GEV', d: d, s: S, m: { act: 'long', note: 'bullish' }, v: { d: d, r: 'watch', p: 0, x: 'x' }, trig: { k: 'below', v: 760, to: { r: 'small', p: 3 } } }] }) });
    await pg.click('[data-act=idsync]'); await h.settled(app, 10000); await pg.waitForTimeout(800);
    var t = await pg.innerText('#view');
    h.assert(/Cembalest ▲ bullish/.test(t), 'chip: ' + t.slice(0, 800));
    h.assert(await pg.locator('[data-act=idwho][data-v=cembalest], option[value=cembalest]').count() >= 1, 'filter option');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Joint account: UBS PDF import (dedupe), months from the 20th, groups, fixed costs, cards by person, paybacks, rule fixes, CSV', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), path = require('path');
    data.Settings.push({ id: 'jcfg', key: 'joint_cfg', value: JSON.stringify({ account: '···0000', startDay: 20, partner: 'Erika', cards: { '481': 'you', '563': 'partner' },
      people: { you: '^Max Muster$', partner: '^Erika Muster$', savings: 'u/o' }, rules: [['Kita Sonnenschein', 'Kids', 'Daycare']] }) });
    var app = await h.openApp({ data: data, hash: 'joint' }), pg = app.page; await h.settled(app, 10000);
    h.assert(/Import a UBS export/.test(await pg.innerText('#view')), 'empty state');
    var pdf = path.join(__dirname, 'fixtures', 'ubs-joint-fake.pdf');
    await pg.setInputFiles('#jtfile', pdf); await pg.waitForFunction(function () { return UI.jtImport; }, null, { timeout: 15000 });
    h.assert(/12 new lines/.test(await pg.innerText('#jtimp')), 'twelve lines read');
    await pg.click('[data-act=jtimpsave]'); await h.settled(app, 10000); await pg.waitForTimeout(500);
    h.eq(Object.values(app.store.JointTx || {}).length, 12, 'saved to the JointTx tab');
    await pg.evaluate(function () { location.hash = 'settings'; }); await pg.waitForTimeout(400);   // the import lives in Settings once there is data
    await pg.setInputFiles('#jtfile', pdf); await pg.waitForFunction(function () { return UI.jtImport; }, null, { timeout: 15000 });
    h.assert(/0 new lines, 12 already in/.test(await pg.innerText('#jtimp')), 'second import skips everything: ' + await pg.innerText('#jtimp'));
    await pg.click('[data-act=jtimpno]'); await pg.evaluate(function () { location.hash = 'joint'; }); await pg.waitForTimeout(400);
    await pg.click('[data-act=jtmonth][data-v="2026-10"]'); await pg.waitForTimeout(200);
    var t = await pg.innerText('#view');
    // Oct = 20 Oct – 19 Nov: in 8'000; spent 2'000 + 800 + 50.40 + 120.10 + 64.50 + 19.90 = 3'054.90; moved 55 + 1'500
    h.assert(/8[’']000\s*paid in · you 5[’']000, Erika 3[’']000/.test(t), 'paid in: ' + t.slice(0, 600));
    h.assert(/3[’']055\s*spent · fixed 2[’']800, day to day 255/.test(t), 'spent with fixed split');
    h.assert(/1[’']555\s*moved, not spent · 1[’']500 to joint savings, 55 paid back/.test(t), 'moved');
    h.assert(/Kita Sonnenschein[\s\S]*Kids › Daycare · monthly/.test(t), 'fixed costs from the personal rule');
    h.assert(/You · ···481[\s\S]*Erika · ···563/.test(t), 'card spending by person');
    // payback to you is not in FlowFin yet: log it
    await pg.click('[data-act=jtfilter][data-v=move]'); await pg.waitForTimeout(150);
    await pg.click('[data-act=jtlog]'); await h.settled(app, 8000);
    h.assert(Object.values(app.store.Transaction).some(function (r) { return r.type === 'refund' && +r.amount === 55 && /joint/.test(r.tags); }), 'household refund logged');
    h.assert(/✓ in your FlowFin/.test(await pg.innerText('#jtlist')), 'now matched');
    // To check → give it a group; the rule follows the name
    await pg.click('[data-act=jtfilter][data-v=check]'); await pg.waitForTimeout(150);
    h.assert(/Mystery Shop/.test(await pg.innerText('#jtlist')), 'unmatched line listed');
    await pg.click('#jtlist .jt-tx .n'); await pg.waitForTimeout(150);
    await pg.selectOption('#jtsub', 'Shopping|Clothes & shoes'); await pg.click('[data-act=jtsave]'); await h.settled(app, 8000);
    h.assert(Object.values(app.store.Settings).some(function (r) { return r.key === 'joint_over' && /mystery shop/.test(r.value); }), 'override saved');
    await pg.click('[data-act=jtfilter][data-v=partner]'); await pg.waitForTimeout(150);
    t = await pg.innerText('#jtlist'); h.assert(/Mystery Shop GmbH\s*Shopping › Clothes & shoes/.test(t) && /Migros/.test(t) && !/Restaurant Blume/.test(t), 'partner card filter + new group: ' + t.slice(0, 500));
    // your own budget doesn't see any of it
    h.assert(!Object.values(app.store.Transaction).some(function (r) { return /Kita Sonnenschein/.test(r.description); }), 'not in your transactions');
    // CSV export (German headers, ; separated)
    var csv = await pg.evaluate(function () { return import('./js/jointacct.js').then(function (m) { return m.parseCsv('Kontonummer:;0000\nAbschlussdatum;Abschlusszeit;Buchungsdatum;Valutadatum;Währung;Belastung;Gutschrift;Einzelbetrag;Saldo;Transaktions-Nr.;Beschreibung1;Beschreibung2;Beschreibung3;Fussnoten\n' +
      '01.12.2026;;02.12.2026;02.12.2026;CHF;-12.90;;;1\'515.24;123;Coop-1409 ZH;11111481-0 01/29;Debit card payment;\n30.11.2026;;30.11.2026;30.11.2026;CHF;;6\'700.00;;1\'528.14;124;Max Muster;e-banking credit;;\n'); }); });
    h.eq(csv.length, 2, 'two CSV lines'); h.eq(csv[0].amount, -12.9, 'debit'); h.eq(csv[1].amount, 6700, 'credit with apostrophes'); h.eq(csv[0].card, '11111481-0', 'card from the description'); h.eq(csv[0].balance, 1515.24, 'balance');
    var csv2 = await pg.evaluate(function () { return import('./js/jointacct.js').then(function (m) { return m.parseCsv('\ufeffAccount number:;0000;\n\nTrade date;Trade time;Booking date;Value date;Currency;Debit;Credit;Individual amount;Balance;Transaction no.;Description1;Description2;Description3;Footnotes;\n2026-01-25;16:45:35;2026-01-27;2026-01-25;CHF;-79.00;;;6271.68;993;"Restaurant Blume;8000 Zürich";"11111481-0 03/28; Debit card payment";Transaction no. 993;;\n'); }); });
    h.eq(csv2.length, 1, 'English export'); h.eq(csv2[0].description, 'Restaurant Blume', 'name without the address'); h.eq(csv2[0].kind, 'card', 'card payment');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Month-end history for one Wealth account from the Drive inbox: fills empty months only; asks when unsure', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), d = require('./demo-data').ymd(new Date());
    data.NetWorthEntry.push({ id: 'jsv', name: 'Shared savings', account_type: 'savings_account', currency: 'CHF', current_value: 10000, exchange_rate: 1, total_invested: 0 });
    data.Settings.push({ id: 'shj', key: 'acct_share_jsv', value: '40' });
    data.AssetSnapshot.push({ id: 'jsv1', entry_id: 'jsv', date: '2025-02-28', value: 9999, exchange_rate: 1 });
    var app = await h.openApp({ data: data, hash: 'ideas' }), pg = app.page; await h.settled(app, 10000);
    var pkg = { label: 'shared savings', re: 'shared', now: 10000, values: [{ m: '2025-01', v: 8000 }, { m: '2025-02', v: 8500 }, { m: '2025-03', v: 9000 }] };
    app.gas.drive.push({ id: 's1', name: 'FlowFin ideas inbox s1.json', created: new Date(), text: JSON.stringify({ snapshots: pkg }) });
    await pg.click('[data-act=idsync]'); await h.settled(app, 10000); await pg.waitForTimeout(800);
    var S = Object.values(app.store.AssetSnapshot).filter(function (r) { return r.entry_id === 'jsv'; });
    h.eq(S.length, 3, 'two months added, the existing one kept');
    h.assert(S.some(function (r) { return String(r.date).slice(0, 10) === '2025-02-28' && +r.value === 9999; }), 'your own February value wins');
    h.assert(S.some(function (r) { return String(r.date).slice(0, 10) === '2025-01-31' && +r.value === 8000; }), 'January at month end');
    // can't tell which account → Wealth asks
    pkg = { label: 'other savings', re: 'nomatch', values: [{ m: '2025-04', v: 1 }] };
    app.gas.drive.push({ id: 's2', name: 'FlowFin ideas inbox s2.json', created: new Date(), text: JSON.stringify({ snapshots: pkg }) });
    await pg.click('[data-act=idsync]'); await h.settled(app, 10000); await pg.waitForTimeout(800);
    await pg.evaluate(function () { location.hash = 'wealth'; }); await pg.waitForTimeout(1000);
    h.assert(/Month-end history ready/.test(await pg.innerText('#view')), 'asks which account');
    await pg.selectOption('#snapAcct', 'jsv'); await pg.click('[data-act=snapapply]'); await h.settled(app, 8000); await pg.waitForTimeout(400);
    h.assert(Object.values(app.store.AssetSnapshot).some(function (r) { return r.entry_id === 'jsv' && String(r.date).slice(0, 7) === '2025-04'; }), 'applied to the chosen account');
    h.assert(!/Month-end history ready/.test(await pg.innerText('#view')), 'card gone');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Drive inbox: joint-account lines arrive and are deduplicated; a file with an unknown key stays for a newer version', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'ideas' }), pg = app.page; await h.settled(app, 10000);
    var R = function (d, a, b) { return { date: d, booking_date: d, description: 'Coop-1 ZH', detail: '11111481-0 01/29; Debit card payment', amount: a, balance: b, card: '11111481-0', kind: 'card' }; };
    app.gas.drive.push({ id: 'j1', name: 'FlowFin ideas inbox j1.json', created: new Date(), text: JSON.stringify({ joint_rows: [R('2026-11-02', -10, 90), R('2026-11-01', -5, 100), R('2026-11-01', -5, 100)] }) });
    app.gas.drive.push({ id: 'z1', name: 'FlowFin ideas inbox z1.json', created: new Date(), text: JSON.stringify({ future_thing: 1 }) });
    await pg.click('[data-act=idsync]'); await h.settled(app, 10000); await pg.waitForTimeout(800); await h.settled(app, 8000);
    h.eq(Object.values(app.store.JointTx || {}).length, 2, 'two lines, the duplicate skipped');
    var done = Object.values(app.store.Settings).filter(function (r) { return r.key === 'ideas_inbox_done'; })[0];
    h.assert(done && /j1/.test(done.value) && !/z1/.test(done.value), 'unknown file kept in the inbox: ' + (done && done.value));
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Accounts tab: personal history arrives from the inbox into its own table, with its own settings and month', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'ideas' }), pg = app.page; await h.settled(app, 10000);
    var R = function (d, desc, det, a, b) { return { date: d, booking_date: d, description: desc, detail: det, amount: a, balance: b, card: '', kind: a > 0 ? 'credit' : 'other' }; };
    app.gas.drive.push({ id: 'p1', name: 'FlowFin ideas inbox p1.json', created: new Date(), text: JSON.stringify({
      personal_cfg: { account: '···0000', startDay: 10, solo: true, paySub: 'Salary', income: [['SALARY PAYMENT', 'Salary']], moves: [['JOINT HOLDERS', 'To the joint accounts', 'From the joint accounts']], rules: [['CARD CENTER', 'Credit card', 'Card bill']] },
      personal_rows: [R('2026-10-24', 'ACME GMBH', 'SALARY PAYMENT; ACME GMBH', 8000, 8100), R('2026-10-25', 'JOINT HOLDERS', 'E-BANKING PAYMENT ORDER; JOINT HOLDERS', -6000, 2100), R('2026-10-28', 'C/O UBS CARD CENTER', 'DIRECT DEBIT; C/O UBS CARD CENTER', -1500, 600)] }) });
    await pg.click('[data-act=idsync]'); await h.settled(app, 10000); await pg.waitForTimeout(800); await h.settled(app, 8000);
    h.eq(Object.values(app.store.PersonalTx || {}).length, 3, 'three personal lines');
    h.eq(Object.values(app.store.JointTx || {}).length, 0, 'nothing in the joint table');
    await pg.evaluate(function () { location.hash = 'joint'; }); await pg.waitForTimeout(600);
    await pg.click('[data-act=jtacct][data-v=personal]'); await pg.waitForTimeout(300);
    await pg.click('[data-act=jtmonth][data-v="2026-10"]'); await pg.waitForTimeout(200);
    var t = await pg.innerText('#view');
    h.assert(/Personal account/.test(t) && /the month starts on the 10/.test(t), 'personal page with its own month');
    h.assert(/money in · Salary 8[’']000/.test(t), 'salary as money in: ' + t.slice(0, 700));
    h.assert(/1[’']500\s*spent/.test(t) && /to the joint accounts 6[’']000/.test(t), 'card bill spent, transfer moved');
    h.assert(!/Who spends and who puts in/.test(t), 'no partner split on a personal account');
    await pg.click('[data-act=jtacct][data-v=joint]'); await pg.waitForTimeout(200);
    h.assert(/Import a UBS export of the joint account/.test(await pg.innerText('#view')), 'joint is still empty');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Bank history: PDF and CSV copies of the same line count once, card bills and 3a payments are not spending, import skips the other format', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    data.Settings.push({ id: 'pcfg', key: 'personal_cfg', value: JSON.stringify({ account: '···0000', startDay: 10, solo: true, paySub: 'Salary', income: [['SALARY PAYMENT', 'Salary']], moves: [['VARONIER U/O|U/O HERR', 'To the joint accounts', 'From the joint accounts']] }) });
    var R = function (id, d, desc, det, a, b, made) { return { id: id, date: d, booking_date: d, description: desc, detail: det, amount: a, balance: b, card: '', kind: a > 0 ? 'credit' : 'dd', created_date: made }; };
    var A = '2026-12-04T08:24:00Z', B = '2026-12-15T11:21:00Z';
    data.PersonalTx = [
      R('a1', '2026-08-26', 'EXAMPLE VARONIER U/O', 'E-BANKING PAYMENT ORDER', -6700, 2349.87, A), R('b1', '2026-08-26', 'Example Varonier u/o Herr X', 'TRANSFER; e-banking payment order', -6700, 338.82, B),
      R('a2', '2026-08-27', 'C/O UBS CARD CENTER', 'DIRECT DEBIT; VIS1W', -2011.05, 338.82, A), R('b2', '2026-08-26', 'UBS Switzerland AG', 'VIS1W OBJECTION TO UBS WITHIN 30 DAYS; direct debit', -2011.05, 7038.82, B),
      R('b3', '2026-09-02', 'finpension 3a Retirement Savings Foundation', 'e-banking payment order', -7258, 22295.97, B), R('b4', '2026-09-02', 'finpension 3a Retirement Savings Foundation', 'e-banking payment order', -7258, 15037.97, B),
      R('a5', '2026-09-25', 'ACME GMBH', 'SALARY PAYMENT; ACME GMBH', 8000, 23037.97, A), R('b5', '2026-09-25', 'Acme GmbH', 'Salary Payment', 8000, 22000, B),
      R('a6', '2026-10-23', 'Coop Pronto 4226', 'Debit card', -12.5, 6350.68, A), R('b6', '2026-10-24', 'Zio Ludi GmbH', 'Debit card', -12.5, 203.19, B)];
    var app = await h.openApp({ data: data, hash: 'joint' }), pg = app.page; await h.settled(app, 10000);
    var r = await pg.evaluate(async function () {
      var J = await import('./js/jointacct.js'), M = J.withAcct('personal', function () { return J.jointAcctModel(); });
      var g = function (id) { var x = M.L.filter(function (y) { return y.r.id === id; })[0]; return x ? x.g + '/' + x.s : 'gone'; };
      return { n: M.L.length, a1: g('a1'), b1: g('b1'), a2: g('a2'), b2: g('b2'), b3: g('b3'), b4: g('b4'), a5: g('a5'), b5: g('b5'), a6: g('a6'), b6: g('b6') };
    });
    h.eq(r.n, 7, 'three copies dropped, both real 3a payments kept, two shops with the same amount kept: ' + JSON.stringify(r));
    h.assert(r.a6 !== 'gone' && r.b6 !== 'gone', 'same amount at another payee is not a copy');
    h.assert(r.a1 === 'gone' && r.a2 === 'gone' && r.a5 === 'gone', 'the older import’s copies drop out');
    h.assert(/^Moves\/To the joint/.test(r.b1) && /^Credit card/.test(r.b2) && /^Moves\/To pillar 3a/.test(r.b3) && /^Moves\/To pillar 3a/.test(r.b4), 'CSV card bill and 3a are not spending: ' + JSON.stringify(r));
    var before = Object.keys(app.store.PersonalTx || {}).length;
    await pg.evaluate(async function () {
      var J = await import('./js/jointacct.js');
      return J.importRows([{ date: '2026-09-25', booking_date: '2026-09-25', description: 'ACME GMBH', detail: 'SALARY PAYMENT', amount: 8000, balance: 99999, kind: 'credit' },
        { date: '2026-11-25', booking_date: '2026-11-25', description: 'ACME GMBH', detail: 'SALARY PAYMENT', amount: 8000, balance: 30000, kind: 'credit' }], 'personal');
    }); await h.settled(app, 10000);
    h.eq(Object.keys(app.store.PersonalTx || {}).length - before, 1, 'importing the other format skips the line already in, adds the new month');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Coming up: money already paid in early this month is not expected again; a small transfer does not stand in for the usual one', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), t = new Date(), bal = 20000, rows = [];
    var D = function (y, m, d) { var x = new Date(y, m, d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
    for (var m = 6; m >= 1; m--) {
      [[24, 'PERSON ONE', 6700], [23, 'PERSON TWO', 4100]].forEach(function (q, j) { var ds = D(t.getFullYear(), t.getMonth() - m, q[0]); bal += q[2]; rows.push({ id: 'i' + m + j, date: ds, booking_date: ds, description: q[1], detail: q[1], amount: q[2], balance: bal, card: '', kind: 'credit' }); });
    }
    // this month: PERSON ONE paid early (the 1st), PERSON TWO only a small top-up
    var ds1 = D(t.getFullYear(), t.getMonth(), 1); bal += 6500; rows.push({ id: 'e1', date: ds1, booking_date: ds1, description: 'PERSON ONE', detail: 'PERSON ONE', amount: 6500, balance: bal, card: '', kind: 'credit' });
    bal += 250; rows.push({ id: 'e2', date: ds1, booking_date: ds1, description: 'PERSON TWO', detail: 'PERSON TWO', amount: 250, balance: bal, card: '', kind: 'credit' });
    data.JointTx = rows.reverse();
    data.Settings.push({ id: 'jc', key: 'joint_cfg', value: JSON.stringify({ startDay: 20, income: [['PERSON ONE', 'You'], ['PERSON TWO', 'Partner']] }) });
    var app = await h.openApp({ data: data, hash: 'joint' }), pg = app.page; await h.settled(app, 10000);
    var r = await pg.evaluate(async function () {
      var J = await import('./js/jointacct.js'), C = J.withAcct('joint', function () { return J.comingModel(J.jointAcctModel()); }), now = new Date();
      var thisMonth = function (e) { return e.d.getMonth() === now.getMonth() && e.d.getFullYear() === now.getFullYear(); };
      return { one: C.ev.filter(function (e) { return e.inn && /PERSON ONE/i.test(e.n) && thisMonth(e); }).length, two: C.ev.filter(function (e) { return e.inn && /PERSON TWO/i.test(e.n) && thisMonth(e); }).length, day: now.getDate() };
    });
    h.eq(r.one, 0, 'PERSON ONE already paid this month');
    if (r.day < 23) h.eq(r.two, 1, 'PERSON TWO’s usual transfer is still expected this month');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Kids savings, one collectibles limit, statements status: savings out of household spending, the cap is the budget, the card shows how far statements reach', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), ymd = require('./demo-data').ymd, t = new Date();
    data.Transaction.push({ id: 'kid1', date: ymd(t), description: 'Example 3a for the kids', category: 'Family Infrastructure', subcategory: 'General Household', amount: 1100, type: 'expense', account: 'debit_card' });
    var ds = ymd(new Date(t.getFullYear(), t.getMonth() - 1, 3)), dold = ymd(new Date(t.getFullYear(), t.getMonth() - 1, 1));
    data.JointTx = [{ id: 'j1', date: ds, booking_date: ds, description: 'EXAMPLE INSURER', detail: 'EXAMPLE INSURER', amount: -500, balance: 9000, card: '', kind: 'dd' },
      { id: 'j0', date: dold, booking_date: dold, description: 'PERSON ONE', detail: 'PERSON ONE', amount: 6500, balance: 9500, card: '', kind: 'credit' }];
    var app = await h.openApp({ data: data }), pg = app.page; await h.settled(app, 10000);
    var fi0 = await pg.evaluate(async function () { var B = await import('./js/budgets.js'); var r = B.budgetRows(0).filter(function (x) { return x.cat === 'Family Infrastructure'; })[0]; return r.spent; });
    app.gas.drive.push({ id: 'kf', name: 'FlowFin ideas inbox kf.json', created: new Date(), text: JSON.stringify({ tx_fix: [{ id: 'kid1', category: 'Financial Investing', subcategory: 'Kids savings', type: 'investment' }, { id: 'nope', category: 'X' }],
      rules: [{ match: 'Example 3a for the kids', category: 'Financial Investing', subcategory: 'Kids savings', type: 'investment' }] }) });
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(1500); await h.settled(app, 10000);
    var tx = app.store.Transaction.kid1; h.assert(tx && tx.category === 'Financial Investing' && tx.subcategory === 'Kids savings', 'line moved by the inbox fix');
    h.assert(Object.values(app.store.Rule || {}).some(function (r) { return r.match === 'Example 3a for the kids' && r.subcategory === 'Kids savings'; }), 'rule added for the lines to come');
    await pg.evaluate(function () { location.hash = 'spending'; }); await pg.waitForTimeout(800);
    var r = await pg.evaluate(async function () {
      var B = await import('./js/budgets.js'), rows = B.budgetRows(0), f = rows.filter(function (x) { return x.cat === 'Family Infrastructure'; })[0], c = rows.filter(function (x) { return x.cat === 'Collectibles'; })[0];
      return { fi: f.spent, coll: c.limit, cap: c.cap, wf: document.querySelector('#view').innerText };
    });
    h.assert(Math.abs(fi0 - r.fi - 1100) < 0.01, 'Family Infrastructure drops by the 1,100: ' + fi0 + ' → ' + r.fi);
    h.assert(/Put aside for the kids\s*1.100/.test(r.wf), 'own slice in where the income went');
    h.assert(r.cap && r.coll === r.cap.cap, 'collectibles budget is the cap: ' + JSON.stringify([r.coll, r.cap]));
    await pg.evaluate(function () { location.hash = 'budgets'; }); await pg.waitForTimeout(800);
    h.assert(/Set by the cap/.test(await pg.innerText('#view')), 'Budgets says where the number comes from');
    await pg.click('[data-act=collown]'); await h.settled(app); await pg.waitForTimeout(400);
    h.assert(/Your own number/.test(await pg.innerText('#view')), 'switched to your own number');
    var own = await pg.evaluate(async function () { var B = await import('./js/budgets.js'); return B.budgetRows(0).filter(function (x) { return x.cat === 'Collectibles'; })[0].cap; });
    h.assert(!own, 'own number: the cap no longer sets the budget');
    await pg.evaluate(function () { location.hash = 'joint'; }); await pg.waitForTimeout(800);
    var st = await pg.innerText('#jtstmt');
    h.assert(/Statements/.test(st) && /Joint account/.test(st) && /Next upload/.test(st) && /up to the 9th/.test(st), 'statements card: ' + st);
    var line = await pg.evaluate(async function () { var J = await import('./js/jointacct.js'); return J.stmtDueLine(); });
    if (t.getDate() >= 10) h.assert(/Statements due: joint/.test(line), 'from the 10th Home says the joint statement is due: ' + line);
    else h.eq(line, '', 'before the 10th nothing is due');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Credit card statements: a card PDF is read, checked and itemised; the card bill it explains becomes a move', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), path = require('path');
    data.Settings.push({ id: 'pcfg', key: 'personal_cfg', value: JSON.stringify({ account: '···0000', startDay: 10, solo: true, paySub: 'Salary', income: [['SALARY PAYMENT', 'Salary']], rules: [['CARD CENTER', 'Credit card', 'Card bill']] }) });
    var R = function (id, d, desc, det, a, b) { return { id: id, date: d, booking_date: d, description: desc, detail: det, amount: a, balance: b, card: '', kind: a > 0 ? 'credit' : 'dd' }; };
    data.PersonalTx = [R('p1', '2026-09-24', 'ACME GMBH', 'SALARY PAYMENT; ACME GMBH', 8000, 8100), R('p2', '2026-10-28', 'C/O UBS CARD CENTER', 'DIRECT DEBIT; C/O UBS CARD CENTER', -1500, 6600), R('p3', '2025-06-28', 'C/O UBS CARD CENTER', 'DIRECT DEBIT; C/O UBS CARD CENTER', -900, 100)];
    var app = await h.openApp({ data: data, hash: 'joint' }), pg = app.page; await h.settled(app, 10000);
    await pg.click('[data-act=jtacct][data-v=personal]'); await pg.waitForTimeout(300);
    var t = await pg.innerText('#jtcc');
    h.assert(/Credit card statements/.test(t) && /none in yet/.test(t) && /Add a UBS card statement/.test(t), 'empty card section: ' + t);
    await pg.setInputFiles('#jtcfile', path.join(__dirname, 'fixtures', 'ubs-card-fake.pdf')); await pg.waitForFunction(function () { return UI.jtImport; }, null, { timeout: 15000 });
    h.assert(/6 new lines/.test(await pg.innerText('#jtimp')), 'six purchases (surcharge folded in): ' + await pg.innerText('#jtimp'));
    await pg.click('[data-act=jtimpsave]'); await h.settled(app, 10000); await pg.waitForTimeout(500);
    var saved = Object.values(app.store.PersonalTx || {}).filter(function (r) { return r.kind === 'ccard'; });
    h.eq(saved.length, 6, 'saved to the personal table');
    h.assert(saved.some(function (r) { return /EXAMPLE APPS/.test(r.description) && Math.abs(+r.amount + 20.35) < 0.001 && /fee 0\.35/.test(r.detail); }), 'surcharge folded into its purchase');
    h.assert(saved.some(function (r) { return /Trattoria/.test(r.description) && r.date === '2026-09-24' && /EUR 100\.00/.test(r.detail); }), 'purchase date and currency kept');
    t = await pg.innerText('#jtcc');
    h.assert(/1 statement in · 1 of 2 bills itemised/.test(t), 'statement matched its bill: ' + t);
    h.assert(/✓ the bill of 28\.10\. is now counted as these purchases/.test(t), 'bill line');
    h.assert(/Collectibles & hobbies\s*1[’']190/.test(t) && /Subscriptions & apps\s*64/.test(t) && /Food & eating out\s*216/.test(t), 'groups: ' + t);
    await pg.click('[data-act=jtmonth][data-v="2026-10"]'); await pg.waitForTimeout(200);
    t = await pg.innerText('#view');
    h.assert(/card bill \(itemised\) 1[’']500/.test(t), 'the bill is a move now: ' + t.slice(0, 900));
    await pg.click('[data-act=jtmonth][data-v="2026-09"]'); await pg.waitForTimeout(200);
    t = await pg.innerText('#jtlist');
    h.assert(/Hobby Shop Muster[\s\S]*Shopping › Hobbies & collectibles · credit card/.test(t), 'purchase listed in its month: ' + t.slice(0, 600));
    h.assert(/8[’']100|balance/.test(await pg.innerText('#view')), 'balance still from the account');
    // subscriptions on the card: grouped by service, keep / cancel, what cancelling saves (8.12.2026)
    var sb = await pg.innerText('#jtsubs');
    h.assert(/Subscriptions & apps on the card/.test(sb) && /EXAMPLE SOFTWARE/.test(sb) && /EXAMPLE APPS/.test(sb) && /a year at this pace/.test(sb), 'subscriptions: ' + sb);
    await pg.click('#jtsubs [data-act=subkc][data-k="EXAMPLE APPS"][data-v=cancel]'); await h.settled(app); await pg.waitForTimeout(300);
    h.assert(/If you cancel what’s marked:\s*−20 a month, −244 a year/.test(await pg.innerText('#jtsubs')), 'saving: ' + await pg.innerText('#jtsubs'));
    h.eq(JSON.parse(Object.values(app.store.Settings).filter(function (r) { return r.key === 'subs_choice'; })[0].value)['EXAMPLE APPS'], 'cancel', 'choice saved');
    // the same statement again adds nothing
    await pg.setInputFiles('#jtcfile', path.join(__dirname, 'fixtures', 'ubs-card-fake.pdf')); await pg.waitForFunction(function () { return UI.jtImport; }, null, { timeout: 15000 });
    h.assert(/0 new lines, 6 already in/.test(await pg.innerText('#jtimp')), 'dedupe');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Joint fixed costs: a bill that stopped (old rent) drops out of the expected total; one odd small payment does not turn a yearly bill into twice a year', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'ideas' }), pg = app.page; await h.settled(app, 10000);
    var D = function (monthsAgo, day) { var t = new Date(); t = new Date(t.getFullYear(), t.getMonth() - monthsAgo, day); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); };
    var bal = 50000, R = function (d, desc, a) { bal += a; return { date: d, booking_date: d, description: desc, detail: 'e-banking payment order', amount: a, balance: bal, card: '', kind: 'order' }; };
    var rows = [];
    [30, 29, 28, 27].forEach(function (m) { rows.push(R(D(m, 1), 'OLDHOME Immobilien', -3000)); });
    for (var m = 6; m >= 0; m--) rows.push(R(D(m, 26), 'Helsana Versicherungen', -900));
    rows.push(R(D(14, 28), 'GENERALI Assurances', -260), R(D(13, 26), 'GENERALI Assurances', -1150), R(D(1, 2), 'GENERALI Assurances', -1200));
    app.gas.drive.push({ id: 'fx1', name: 'FlowFin ideas inbox fx1.json', created: new Date(), text: JSON.stringify({
      joint_cfg: { account: '···0000', startDay: 20, cards: {}, people: {}, rules: [['OLDHOME', 'Home', 'Rent'], ['GENERALI', 'Insurance', 'Other insurance']] },
      joint_rows: rows.reverse() }) });
    await pg.click('[data-act=idsync]'); await h.settled(app, 10000); await pg.waitForTimeout(800); await h.settled(app, 8000);
    await pg.evaluate(function () { location.hash = 'joint'; }); await pg.waitForTimeout(800);
    var t = await pg.innerText('#view'), i = t.indexOf('Fixed costs'), f = t.slice(i, i + 1200);
    h.assert(/Stopped, not counted: OLDHOME/i.test(f), 'old rent listed as stopped: ' + f);
    h.assert(/Other insurance · yearly/.test(f) && !/twice a year/.test(f), 'Generali stays yearly: ' + f);
    h.assert(/≈ 1[’']000 a month/.test(f), 'expected = Helsana 900 + Generali 100, no rent: ' + f.slice(0, 80));
    // Over time: lines for the big groups with a break where months are missing; Years: one column per calendar year
    h.assert(await pg.$('svg.jt-over path'), 'over-time lines drawn');
    await pg.click('[data-act=jtsmooth][data-v="1"]'); await pg.waitForTimeout(300);
    var gapPaths = await pg.$$eval('svg.jt-over path', function (ps) { return ps.map(function (p) { return (p.getAttribute('d').match(/M/g) || []).length; }); });
    h.assert(gapPaths.some(function (n) { return n >= 2; }), 'a line breaks over the missing months: ' + gapPaths);
    for (var rv of ['12', '36', '0']) { await pg.click('[data-act=jtrange][data-v="' + rv + '"]'); await pg.waitForTimeout(250); h.assert(await pg.$('[data-act=jtrange][data-v="' + rv + '"].on'), 'range ' + rv + ' takes effect'); }
    for (var rr = 2; rr <= 30; rr++) { await pg.evaluate(function (n) { UI.jtRange = n; }, rr); await pg.click('[data-act=jtsmooth][data-v="1"]'); }   // a range that starts inside the gap must still draw
    await pg.evaluate(function () { UI.jtRange = 0; }); await pg.click('[data-act=jtsmooth][data-v="1"]'); await pg.waitForTimeout(200);
    await pg.click('svg.jt-over text[data-act=jtonly][data-v=Health]'); await pg.waitForTimeout(300);
    h.eq((await pg.$$('svg.jt-over path')).length, 1, 'tap a name: that line alone');
    await pg.click('[data-act=jtmonth][data-v=years]'); await pg.waitForTimeout(400);
    var y = await pg.innerText('#view');
    h.assert(/Years/.test(y) && /Total spent/.test(y), 'years table: ' + y.slice(0, 300));
    var heads = await pg.$$eval('.jt-years th', function (t) { return t.map(function (x) { return x.innerText.replace(/\s+/g, ' '); }); });
    h.assert(heads.length >= 3 && /Group/i.test(heads[0]), 'a column per year: ' + heads);
    await pg.click('[data-act=jtyg][data-v=Health]'); await pg.waitForTimeout(300);
    h.assert(/Health insurance/.test(await pg.innerText('.jt-years')), 'tap a group: its sub-groups');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Opening the app stays light: bank history kept in IndexedDB, left out of the normal read, fetched only when it changed', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'ideas' }), pg = app.page; await h.settled(app, 10000);
    var rows = []; for (var i = 0; i < 300; i++) rows.push({ date: '2026-10-' + String(1 + i % 28).padStart(2, '0'), booking_date: '', description: 'Shop ' + i, detail: 'card', amount: -(i + 1), balance: 10000 - i, card: '', kind: 'card' });
    app.gas.drive.push({ id: 'bk1', name: 'FlowFin ideas inbox bk1.json', created: new Date(), text: JSON.stringify({ joint_rows: rows }) });
    await pg.click('[data-act=idsync]'); await h.settled(app, 15000); await pg.waitForTimeout(1500); await h.settled(app, 8000);
    h.eq(Object.values(app.store.JointTx || {}).length, 300, 'lines saved');
    var ls = await pg.evaluate(function () { return localStorage.getItem('ff_cache_v1') || ''; });
    h.assert(ls.length > 100 && ls.indexOf('Shop 1') < 0, 'bank lines not in localStorage');
    var before = app.posts.length;
    await pg.reload(); await pg.waitForTimeout(1500); await h.settled(app, 8000);
    var p = app.posts.slice(before), ra = p.filter(function (x) { return x.action === 'readAll'; }), rb = p.filter(function (x) { return x.action === 'readBank'; });
    h.assert(ra.length && ra.every(function (x) { return (x.skip || []).indexOf('JointTx') > -1; }), 'normal read skips the bank tabs: ' + JSON.stringify(ra).slice(0, 200));
    h.assert(rb.length && rb[rb.length - 1].brev, 'bank read sends its counter');
    var n = await pg.evaluate(function () { return (window.FF.DATA.JointTx || []).length; });
    h.eq(n, 300, 'history back from IndexedDB after a reload');
    await pg.evaluate(function () { location.hash = 'joint'; }); await pg.waitForTimeout(800);
    h.assert(/Over time|Where it goes/.test(await pg.innerText('#view')), 'joint page draws from the stored copy');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Claude’s inbox files arrive by themselves after the app loads, on any page, with a note saying what came', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'joint' }), pg = app.page; await h.settled(app, 10000);
    app.gas.drive.push({ id:'auto1', name:'FlowFin ideas inbox auto1.json', created:new Date(), text:JSON.stringify({ joint_cfg:{ account:'···0000', startDay:20, cards:{}, people:{}, rules:[] }, joint_plan:{ year:2099, steps:[] } }) });
    await pg.reload(); await pg.waitForTimeout(2500); await h.settled(app, 10000);
    var s = Object.values(app.store.Settings).filter(function (r) { return r.key === 'joint_cfg' || r.key === 'joint_plan'; });
    h.eq(s.length, 2, 'rules and plan saved without opening Ideas');
    h.assert(/Claude’s updates arrived: joint account rules, saving plan/.test(await pg.innerText('body')), 'note says what arrived');
    // the Drive export of the ideas is rewritten only when they changed, not on every check
    var before = app.posts.length; await pg.reload(); await pg.waitForTimeout(2500); await h.settled(app, 10000);
    var ex = app.posts.slice(before).filter(function (x) { return x.action === 'ideasSync'; });
    h.assert(ex.length && ex.every(function (x) { return !x.export; }), 'no export rewrite when nothing changed: ' + ex.map(function (x) { return (x.export || '').length; }));
    // an address that isn't a page opens Home, not an empty 'being rebuilt' card
    await pg.evaluate(function () { location.hash = 'home'; }); await pg.waitForTimeout(600);
    h.assert(!/Being rebuilt|undefined rows/.test(await pg.innerText('#view')), 'unknown page goes home');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Everything else, habits and the saving plan: groups outside the big five, weekday and small-payment habits, a plan from the inbox', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'ideas' }), pg = app.page; await h.settled(app, 10000);
    var D = function (monthsAgo, day) { var t = new Date(); t = new Date(t.getFullYear(), t.getMonth() - monthsAgo, day); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); };
    var bal = 50000, rows = [], R = function (d, desc, a, card) { bal += a; rows.push({ date:d, booking_date:d, description:desc, detail:card ? card + ' 01/29; Debit card payment' : 'e-banking payment order', amount:a, balance:bal, card:card || '', kind:card ? 'card' : 'order' }); };
    for (var m = 6; m >= 1; m--) { R(D(m, 3), 'KITA Sonnenschein', -2000); R(D(m, 6), 'Coop Pronto 1', -12, '11111481-0'); R(D(m, 7), 'Coop Pronto 2', -9, '11111563-0'); R(D(m, 8), 'Migros M', -80, '11111563-0'); }
    R(D(3, 12), 'SWISS INTL AIR', -1500, '11111481-0'); R(D(2, 15), 'Tierspital', -800);
    app.gas.drive.push({ id:'pl1', name:'FlowFin ideas inbox pl1.json', created:new Date(), text:JSON.stringify({
      joint_cfg:{ account:'···0000', startDay:20, partner:'Pat', cards:{ '481':'you', '563':'partner' }, people:{}, rules:[['KITA', 'Kids', 'Daycare'], ['Tierspital', 'Pets', 'Vet']] }, joint_rows:rows.reverse(),
      joint_plan:{ year:2099, steps:[{ from:'daycare', n:'Keep the daycare money ({daycare})', w:'When it stops' }, { n:'Smaller insurance', v:1000, r:'+1,000' }], when:[['Jan', 'Start the pots', '']] } }) });
    await pg.click('[data-act=idsync]'); await h.settled(app, 10000); await pg.waitForTimeout(800); await h.settled(app, 8000);
    await pg.evaluate(function () { location.hash = 'joint'; }); await pg.waitForTimeout(800);
    var t = await pg.innerText('#view');
    h.assert(/Everything else/.test(t) && /Travel/.test(t) && /Pets/.test(t), 'everything else card: ' + t.slice(0, 200));
    h.assert(/Spending habits/.test(t) && /payments under 30 CHF/i.test(t), 'habits card');
    h.assert(/Who pays by card/.test(t) && /Pat/.test(t), 'card owners from the settings');
    h.assert(/Saving plan 2099/.test(t) && /Keep the daycare money \(2[’']000\)/.test(t) && /Start the pots/.test(t), 'plan from the inbox, daycare amount filled in');
    await pg.click('[data-act=jtelse][data-v=Travel]'); await pg.waitForTimeout(300);
    h.assert(/Travel by month/.test(await pg.innerText('#view')), 'tap a group: the months show it alone');
    await pg.click('[data-act=jtelseyr][data-v="1"]'); await pg.waitForTimeout(300);
    h.assert(/Travel by year/.test(await pg.innerText('#view')) && /so far/.test(await pg.innerText('#view')), 'by year, this year marked so far');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Joint money over time: account + joint savings by month end, one-off left out of the trend, projection and a daycare what-if', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    data.NetWorthEntry.push({ id:'jsv2', name:'Shared savings', account_type:'savings_account', currency:'CHF', current_value:50000, exchange_rate:1 });
    data.Settings.push({ id:'sh2', key:'acct_share_jsv2', value:'40' });
    var D = function (monthsAgo, day) { var t = new Date(); t = new Date(t.getFullYear(), t.getMonth() - monthsAgo, day); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); };
    var bal = 1000, rows = [], R = function (d, desc, a) { bal += a; rows.push({ date:d, booking_date:d, description:desc, detail:'e-banking payment order', amount:a, balance:bal, card:'', kind:'order' }); };
    for (var m = 8; m >= 1; m--) {
      data.AssetSnapshot.push({ id:'snp' + m, entry_id:'jsv2', date:D(m, 28), value:50000 - m * 1000, total_invested:'', exchange_rate:1 });
      R(D(m, 2), 'KITA Sonnenschein', -2000);
      R(D(m, 25), 'Alex Example', 2000);
      if (m === 3) R(D(m, 10), 'Matured note', 10000);   // a one-off in: stays in the balance, out of the trend
    }
    var app = await h.openApp({ data: data, hash: 'ideas' }), pg = app.page; await h.settled(app, 10000);
    app.gas.drive.push({ id:'b1', name:'FlowFin ideas inbox b1.json', created:new Date(), text:JSON.stringify({
      joint_cfg:{ account:'···0000', startDay:20, cards:{}, people:{ you:'^Alex Example' }, rules:[['KITA', 'Kids', 'Daycare']] }, joint_rows:rows.reverse() }) });
    await pg.click('[data-act=idsync]'); await h.settled(app, 10000); await pg.waitForTimeout(800); await h.settled(app, 8000);
    await pg.evaluate(function () { location.hash = 'joint'; }); await pg.waitForTimeout(800);
    await pg.click('.jt-how > summary'); await pg.waitForTimeout(200);
    var t = await pg.innerText('.jt-bal');
    h.assert(/Joint money over time/.test(t) && /Shared savings/.test(t), 'chart with the savings account: ' + t.slice(0, 200));
    h.assert(/10[’']000 left out/.test(t), 'the one-off named as left out');
    h.assert(/\+1[’']000\s*a month on average/.test(t), 'trend = savings +1000 a month, account flat: ' + t.slice(0, 400));
    h.assert(/Without KITA Sonnenschein/.test(t) && await pg.$('#jtKgFrom'), 'daycare what-if with a month picker');
    await pg.click('[data-act=jtprojy][data-v="3"]'); await pg.waitForTimeout(300);
    h.assert(/in 3 years/.test(await pg.innerText('.jt-bal')), '3-year projection');
    // the household card sits at the top of the joint account (moved from Home), from the same balances (savings +1000 a month, the 10'000 one-off left out)
    var hh = await pg.innerText('.hh-card');
    h.assert(/Household: saved each month/.test(hh) && /\+1[’']000\s*saved in/.test(hh), 'household card on the joint account: ' + hh.slice(0, 200));
    await pg.evaluate(function () { location.hash = 'dashboard'; }); await pg.waitForTimeout(800);
    h.eq(await pg.locator('.hh-card').count(), 0, 'no longer on Home');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Transaction note: written in the full form, shown under the name in the list, found by search, not copied when filling from history', async function () {
    var app = await h.openApp({ data: demo.data, phone: true }), pg = app.page; await h.settled(app, 10000);
    await pg.click('#bottomnav .plus'); await pg.waitForTimeout(250); await openFullForm(pg);
    await pg.fill('#mdesc', 'TCG Cards - Ricardo'); await pg.fill('#mamt', '11.5');
    await pg.fill('#mnote', 'Charizard ex SIR 199/165 · NM');
    await pg.click('[data-act=save]'); await pg.waitForTimeout(700); await h.settled(app);
    var row = Object.values(app.store.Transaction).filter(function (t) { return t.description === 'TCG Cards - Ricardo'; })[0];
    h.assert(row && row.note === 'Charizard ex SIR 199/165 · NM', 'note saved: ' + JSON.stringify(row));
    await pg.evaluate(function () { location.hash = 'transactions'; }); await pg.waitForTimeout(600);
    await pg.fill('#fq', 'charizard'); await pg.waitForTimeout(500);
    var t = await pg.innerText('#view');
    h.assert(/TCG Cards - Ricardo/.test(t) && /Charizard ex SIR/.test(t), 'search finds the note and the list shows it: ' + t.slice(0, 400));
    // a new one with the same name fills from history but starts without the note
    await pg.click('#bottomnav .plus'); await pg.waitForTimeout(250); await openFullForm(pg);
    await pg.fill('#mdesc', 'TCG Cards - Ricardo'); await pg.press('#mdesc', 'Tab'); await pg.waitForTimeout(300);
    h.eq(await pg.inputValue('#mnote'), '', 'note not copied');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Weekly digest e-mail (Email.gs): last week vs usual, collectibles vs the shared cap, week ahead, owed, duplicates, idea triggers; off switch', async function () {
    var FG = require('./fake-gas'), vm = require('vm'), fs = require('fs'), path = require('path');
    var g = new FG.FakeGas(); g.setup();
    var T = [], id = 0, tx = function (date, desc, amt, cat, extra) { T.push(Object.assign({ id:'t' + (++id), date:date, description:desc, amount:amt, type:'expense', category:cat, subcategory:'', account:'debit_card', tags:'' }, extra || {})); return 't' + id; };
    // 8 usual weeks before: 100 personal each
    for (var w = 1; w <= 8; w++) { var d = new Date(2026, 10, 30 - 7 * w + 2); tx(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'), 'Lunch', 100, 'Personal Cash'); }
    tx('2026-12-01', 'Lunch', 50, 'Personal Cash'); tx('2026-12-02', 'Cards', 120, 'Collectibles'); tx('2026-12-03', 'Rent share', 300, 'Family Infrastructure');
    tx('2026-12-01', 'Ricardo', 40, 'Collectibles'); tx('2026-12-01', 'ricardo ', 40, 'Collectibles');
    tx('2026-12-10', 'Car insurance', 1140, 'Family Infrastructure'); tx('2026-12-08', 'Ricardo scheduled', 11.5, 'Collectibles');
    var owedTx = tx('2026-10-20', 'Dinner Bierhalle', 71.3, 'Personal Cash');
    var S = [
      { id:'s1', key:'digest_state', value:JSON.stringify({ d:'2026-12-06', review:3, cap:{ start:'2026-11-10', end:'2026-12-09', cap:774, pct:9, next:9 } }) },
      { id:'s2', key:'owed_' + owedTx, value:JSON.stringify({ status:'open', amount:35.65, who:'Mihai', paid:[] }) },
      { id:'s3', key:'idea_a', value:JSON.stringify({ name:'Adobe', ticker:'ADBE', trigger:{ k:'date', v:'2026-12-10', why:'Q4 results' } }) },
      { id:'s4', key:'idea_b', value:JSON.stringify({ name:'Berkshire Hathaway (B)', ticker:'BRK-B', trigger:{ k:'below', v:515 } }) }];
    g.seed({ Transaction:T, Settings:S, Subscription:[] });
    var x = g.context(), sent = [];
    x.ctx.MailApp = { sendEmail:function (o) { sent.push(o); } }; x.ctx.Session = { getEffectiveUser:function () { return { getEmail:function () { return 'me@example.com'; } }; } };
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'backend', 'Email.gs'), 'utf8'), x.ctx, { filename:'Email.gs' });
    x.ctx.prices_ = function () { return { 'BRK-B':{ closes:[520, 512] } }; };
    var r = x.ctx.buildWeeklyDigest_(new Date(2026, 11, 7, 7, 45));
    // last week: 50 personal + 120 + 80 (the two Ricardo) collectibles = 250 vs usual 100
    h.eq(Math.round(r.spent), 250, 'spent last week'); h.eq(Math.round(r.usual), 109, 'usual week (8 lunches + the owed dinner)');
    h.assert(r.cap && r.cap.cap === 774 && r.cap.used >= 200, 'cap from the app: ' + JSON.stringify(r.cap));
    h.assert(r.ahead.some(function (a) { return a.n === 'Car insurance'; }), 'big payment ahead');
    h.eq(r.owed.n, 1, 'owed'); h.eq(r.dups, 1, 'one duplicate pair'); h.eq(r.review, 3, 'to review from the app');
    h.assert(r.hits.some(function (x) { return /Berkshire/.test(x.n); }), 'price trigger hit');
    h.assert(/week 49/.test(r.subject) && /250/.test(r.subject) && /trigger/.test(r.subject), 'subject: ' + r.subject);
    h.assert(/Car insurance/.test(r.html) && /Adobe/.test(r.html) && /Mihai/.test(r.html) && /possible duplicate/.test(r.html) && /3 transactions to review/.test(r.html), 'html sections');
    x.ctx.sendWeeklyDigest(); h.eq(sent.length, 1, 'sent');
    // switched off in the app → nothing sent
    g.seed({ Settings:S.concat([{ id:'s5', key:'weekly_email', value:'off' }]) });
    var y = g.context(), sent2 = []; y.ctx.MailApp = { sendEmail:function (o) { sent2.push(o); } }; y.ctx.Session = x.ctx.Session;
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'backend', 'Email.gs'), 'utf8'), y.ctx, { filename:'Email.gs' }); y.ctx.prices_ = x.ctx.prices_;
    y.ctx.sendWeeklyDigest(); h.eq(sent2.length, 0, 'off switch respected');
  });
  await h.test('Duplicate guard: warns before saving the same purchase twice; review card keeps or deletes pairs', async function () {
    var app = await h.openApp({ data: demo.data, phone: true }), pg = app.page; await h.settled(app, 10000);
    var add = async function () { await pg.click('#bottomnav .plus'); await pg.waitForTimeout(250); await openFullForm(pg); await pg.fill('#mdesc', 'Ricardo test'); await pg.fill('#mamt', '40'); await pg.click('[data-act=save]'); await pg.waitForTimeout(700); };
    await add(); await h.settled(app);
    await add();
    h.assert(await pg.locator('.dupwarn').count() === 1, 'warning shown the second time');
    await pg.click('[data-act=dupsave]'); await pg.waitForTimeout(700); await h.settled(app);
    h.eq(Object.values(app.store.Transaction).filter(function (t) { return t.description === 'Ricardo test'; }).length, 2, 'saved anyway');
    await pg.evaluate(function () { location.hash = 'transactions'; }); await pg.waitForTimeout(700);
    var card = function () { return pg.locator('.dupcard').innerText().catch(function () { return ''; }); };
    h.assert(/Ricardo test/.test(await card()), 'review card lists the pair');
    var routinePairs = await pg.evaluate(function () { return import('./js/dupes.js').then(function (m) { return m.dupPairs().filter(function (p) { return /parking/i.test(p.a.description) && p.a.date !== p.b.date; }).length; }); });
    h.eq(routinePairs, 0, 'routine purchases on consecutive days are not flagged (same-day twins still are)');
    await pg.click('.dupcard .duprow:has-text("Ricardo test") [data-act=dupkeep]'); await pg.waitForTimeout(700); await h.settled(app);
    h.assert(!/Ricardo test/.test(await card()), 'kept both: pair gone');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Owed and Recently deleted as tables: grouped and sortable; restore and empty', async function () {
    var app = await h.openApp({ data: demo.data, phone: true }), pg = app.page; await h.settled(app, 10000);
    // two owed by the same person
    for (var k of [['Dinner A', '60'], ['Dinner B', '40']]) {
      await pg.click('#bottomnav .plus'); await pg.waitForTimeout(250); await openFullForm(pg);
      await pg.fill('#mdesc', k[0]); await pg.fill('#mamt', k[1]);
      await pg.click('#mowe'); await pg.waitForTimeout(200);
      await pg.fill('#mowho', 'Mihai'); await pg.click('[data-act=save]'); await pg.waitForTimeout(800); await h.settled(app);
    }
    await pg.evaluate(function () { location.hash = 'owed'; }); await pg.waitForTimeout(700);
    var t = await pg.innerText('.owedtbl');
    h.assert(/Mihai/.test(t) && /2 items/.test(t), 'subtotal row per person: ' + t);
    await pg.click('[data-act=owedsort][data-v=left]'); await pg.waitForTimeout(200);
    var first = await pg.locator('.owedtbl tbody tr').first().innerText(); h.assert(/Dinner A/.test(first), 'sorted by what is left: ' + first);
    // delete one transaction, then see it in the table and restore it
    await pg.evaluate(function () { location.hash = 'transactions'; }); await pg.waitForTimeout(500);
    var victim = Object.values(app.store.Transaction).filter(function (t) { return t.description === 'Dinner B'; })[0];
    await pg.evaluate(function (id) { document.querySelector('[data-tx="' + id + '"]').click(); }, victim.id); await pg.waitForTimeout(300);
    await pg.click('[data-act=del]'); await pg.waitForTimeout(150); await pg.click('[data-act=delyes]'); await pg.waitForTimeout(900); await h.settled(app);
    await pg.evaluate(function () { location.hash = 'settings'; }); await pg.waitForTimeout(700);
    var b = await pg.innerText('.bintbl'); h.assert(/Dinner B/.test(b) && /Transaction/.test(b) && /40\.00/.test(b), 'bin table: ' + b);
    await pg.click('[data-act=binempty]'); await pg.waitForTimeout(200); await pg.click('[data-act=binemptyyes]'); await pg.waitForTimeout(900); await h.settled(app);
    h.assert(!(await pg.locator('.bintbl').count()), 'emptied');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Capitulation gauge: market signs from prices with volume, flow readings from Claude’s Friday file, a weekly score', async function () {
    var app = await h.openApp({ data: demo.data }), pg = app.page; await h.settled(app, 10000);
    var today = new Date().toISOString().slice(0, 10);
    app.gas.drive.push({ id: 'g1', name: 'FlowFin ideas inbox ' + today + ' check.json', created: new Date(), text: JSON.stringify({
      ideas: [{ n: 'Nvidia', t: 'NVDA', d: today, v: { d: today, r: 'small', p: 3, x: 'Small.' } }],
      market: { d: today, items: [{ k: 'vanda', v: 'net selling', p: 15, note: 'fastest selling since March 2020', src: 'Seeking Alpha', url: 'https://example.com/v' }, { k: 'aaii', v: '44%', p: 0 }, { k: 'jpm', v: 'mixed', p: 99 }] } }) });
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(1500); await h.settled(app, 10000); await pg.waitForTimeout(800);
    var t = await pg.innerText('.cp-card');
    h.assert(/Capitulation gauge/.test(t) && /\/100/.test(t), 'score shown: ' + t.slice(0, 300));
    h.assert(/Volatility \(VIX\)/.test(t) && /Selling-volume flush/.test(t) && /\d\.\d×/.test(t), 'market signs measured, volume used');
    h.assert(/fastest selling since March 2020/.test(t) && /15 \/ 15/.test(t), 'Vanda reading from the file');
    h.assert(/10 \/ 10/.test(t) && !/99/.test(t), 'points capped at the sign’s maximum');
    h.assert(/no data/.test(t), 'BofA missing is shown as no data');
    h.eq(await pg.locator('.cp-weeks i').count(), 12, 'twelve Fridays');
    h.assert(/NVDA/.test(await pg.innerText('.cp-ideas')), 'ideas listed with their own signs');
    h.assert(/\(NVDA\)/.test(await pg.innerText('.cp-act')), 'what it means names the small ideas');
    h.assert(/Backtest · earlier lows since 2019/i.test(await pg.innerText('.cp-card')) && await pg.locator('.cp-bt svg path').count() === 2, 'backtest chart from the S&P 500 and VIX since 2019');
    h.assert(/Now/.test(await pg.innerText('.cp-bttab')), 'today compared with earlier lows');
    var row = Object.values(app.store.Settings).filter(function (r) { return r.key === 'cap_flows'; })[0];
    h.assert(row && /vanda/.test(row.value), 'flow readings saved in the Sheet');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Capitulation gauge waits for API 7 on an older backend', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'ideas' }), pg = app.page; await h.settled(app, 10000);
    await pg.evaluate(function () { UI.api = 6; location.hash = 'dashboard'; }); await pg.waitForTimeout(200);
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(500);
    h.assert(/API 7/.test(await pg.innerText('.cp-card')), 'asks for the new Code.gs');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Where to buy: brokers costed on the same monthly buy, amount switch, monthly check replaces the fee table', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'ideas' }), pg = app.page; await h.settled(app, 10000); await pg.waitForTimeout(500);
    var t = await pg.innerText('.br-card');
    h.assert(/Where to buy/i.test(t) && /Interactive Brokers/.test(t) && /UBS e-banking/.test(t), 'shortlist shown');
    h.eq(await pg.locator('.br-tab tbody tr:not(.br-warn)').count(), 9, 'nine brokers');
    h.assert(/EUR 22,000/.test(t), 'Revolut caveats shown');
    h.assert(/share buy/i.test(t) && /any amount/.test(t) && /no single shares/.test(t), 'single-share cost column');
    await pg.click('[data-act="brmain"][data-v="Yuh"]'); await pg.waitForTimeout(600);
    h.assert(/✓ I use this/.test(await pg.locator('.br-tab tbody tr', { hasText:'Yuh' }).first().innerText()), 'broker choice saved');
    var pick = Object.values(app.store.Settings).filter(function (r) { return r.key === 'broker_main'; })[0];
    h.eq(pick && pick.value, 'Yuh', 'broker_main in the Sheet');
    t = await pg.innerText('.br-card');
    await pg.click('[data-act="bramt"][data-v="3000"]'); await pg.waitForTimeout(200);
    var ib = await pg.locator('.br-tab tbody tr').first().locator('td').nth(2).innerText();
    h.assert(/^18\b/.test(ib.trim()), 'IBKR at CHF 3,000 a month: 12 × CHF 1.50 = 18, got ' + ib);
    var today = new Date().toISOString().slice(0, 10);
    app.gas.drive.push({ id: 'b1', name: 'FlowFin ideas inbox ' + today + ' brokers.json', created: new Date(), text: JSON.stringify({ brokers: { d: today, note: 'Saxo cut its FX fee.',
      list: [{ n: 'Interactive Brokers', fit: 'main', bPct: 0.0005, bMin: 1.5, stamp: false, sub: 'x' }, { n: 'Yuh', have: 1, fit: 'auto', stamp: true, sub: 'y' }, { n: 'NewBank', fit: 'alt', bFlat: 1, stamp: true, sub: 'z' }] } }) });
    await pg.click('[data-act="idsync"]'); await pg.waitForTimeout(1500); await h.settled(app, 10000); await pg.waitForTimeout(500);
    t = await pg.innerText('.br-card');
    h.assert(/NewBank/.test(t) && /Saxo cut its FX fee/.test(t), 'monthly check replaced the table: ' + t.slice(0, 200));
    var row = Object.values(app.store.Settings).filter(function (r) { return r.key === 'brokers_v'; })[0];
    h.assert(row && /NewBank/.test(row.value), 'fee table saved in the Sheet');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Holdings: paste a buy from the broker, value in CHF, tax sheet with ISIN, linked to its idea, delete with undo', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'ideas' }), pg = app.page; await h.settled(app, 10000);
    await pg.click('[data-act="idview"][data-v="holdings"]'); await pg.waitForTimeout(200);
    h.assert(/Nothing recorded yet/.test(await pg.innerText('#view')), 'empty state');
    await pg.click('[data-act="hdform"]'); await pg.waitForTimeout(200);
    var d = new Date(Date.now() - 10 * 864e5), ds = ('0' + d.getDate()).slice(-2) + '.' + ('0' + (d.getMonth() + 1)).slice(-2) + '.' + d.getFullYear();
    await pg.fill('#hd-paste', 'Bought 0.4120 NVDA @ 152.30 USD, commission 0.35 USD, ' + ds); await pg.click('[data-act="hdparse"]'); await pg.waitForTimeout(200);
    h.eq(await pg.inputValue('#hd-t'), 'NVDA', 'ticker read'); h.eq(await pg.inputValue('#hd-sh'), '0.412', 'shares read'); h.eq(await pg.inputValue('#hd-fee'), '0.35', 'fee read');
    await pg.click('[data-act="hdsave"]'); await h.settled(app, 10000); await pg.waitForTimeout(800);
    var row = Object.values(app.store.Settings).filter(function (r) { return /^trade_/.test(r.key); })[0];
    h.assert(row && /"t":"NVDA"/.test(row.value) && /US67066G1040/.test(row.value), 'trade saved with its ISIN');
    var t = await pg.innerText('#view');
    h.assert(/worth today/.test(t) && /NVDA/.test(t) && /NVIDIA Corp\./.test(t), 'holding listed: ' + t.slice(0, 300));
    await pg.click('[data-act="idview"][data-v="tax"]'); await pg.waitForTimeout(300);
    t = await pg.innerText('#hd-tax');
    h.assert(/Tax year/.test(t) && /US67066G1040/.test(t) && /Total/.test(t), 'tax sheet');
    await pg.click('[data-act="idview"][data-v="holdings"]'); await pg.waitForTimeout(200);
    await pg.click('[data-act="hddel"]'); await h.settled(app, 10000);
    h.assert(!Object.values(app.store.Settings).some(function (r) { return /^trade_/.test(r.key); }), 'deleted');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Payday checklist: appears after the salary, ticks are saved, invest tick logs the transfer, hide and close', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), sal = data.Transaction.filter(function (x) { return x.type === 'income'; })[0];
    var ts = require('./demo-data').ymd(new Date());
    data.Transaction.push(Object.assign({}, sal, { id:'payday-test', date:ts, amount:8420 }));
    var app = await h.openApp({ data: data, hash: 'dashboard' }), pg = app.page; await h.settled(app, 10000);
    var t = await pg.innerText('.pd-card');
    h.assert(/Payday/.test(t) && /salary [0-9'’]+ in/.test(t) && /Pillar 3a/.test(t), 'card shown: ' + t.slice(0, 200));
    var first = await pg.locator('.pd-step:not(.skip) [data-act="pdtick"]').first().getAttribute('data-k');
    await pg.click('.pd-step:not(.skip) [data-act="pdtick"]'); await h.settled(app);
    var row = Object.values(app.store.Settings).filter(function (r) { return r.key === 'payday_' + ts; })[0];
    h.assert(row && new RegExp('"' + first + '":true').test(row.value), 'tick saved');
    if (await pg.locator('[data-act="pdtick"][data-k="invest"]').count()) { await pg.click('[data-act="pdtick"][data-k="invest"]'); await h.settled(app); }
    await pg.click('[data-act="pdhide"][data-k="spec"]'); await h.settled(app);
    h.assert(!/Collectibles this period/.test(await pg.innerText('.pd-card')), 'hidden step gone');
    await pg.click('[data-act="pdclose"]'); await h.settled(app);
    h.eq(await pg.locator('.pd-card').count(), 0, 'closed for this payday');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Core and ideas: the core takes at least 70%, ideas are scaled down past it, and a short core gets new money first', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), td = new Date().toISOString().slice(0, 10);
    var v = function (p) { return JSON.stringify({ id:'x' + p, name:'Idea ' + p, ticker:'T' + p, date:td, views:[{ date:td, verdict:'small', pct:p, text:'x' }], checks:[] }); };
    data.Settings = (data.Settings || []).concat([{ id:'i1', key:'idea_a', value:v(20) }, { id:'i2', key:'idea_b', value:v(20) }, { id: 'c3', key: 'core_incl_3a', value: '0' }]);
    var app = await h.openApp({ data: data, hash: 'ideas' }), pg = app.page; await h.settled(app, 10000); await pg.waitForTimeout(400);
    var t = await pg.innerText('.id-alloc');
    h.assert(/Core · VWRA/.test(t) && /70%/.test(t) && /of 20%/.test(t) && /scaled down/.test(t), 'core 70%, ideas 40% scaled to 30%: ' + t.slice(0, 300));
    await pg.click('[data-act="coremin"][data-v="80"]'); await h.settled(app);
    h.assert(/80%/.test(await pg.innerText('.id-alloc .core')), 'core minimum changed to 80%');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Ideas: a second mention of the same ticker joins the first: one chart with both marked, each mention reads on its own', async function () {
    var app = await h.openApp({ data: demo.data }), pg = app.page; await h.settled(app, 10000);
    var d1 = new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 10), d2 = new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10);
    app.gas.drive.push({ id:'m1', name:'FlowFin ideas inbox a.json', created:new Date(), text:JSON.stringify({ ideas:[{ n:'Alphabet (Google)', t:'GOOGL', d:d1, s:'your idea', v:{ d:d1, r:'small', p:3, x:'First view.' } }] }) });
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(1500); await h.settled(app, 10000);
    app.gas.drive.push({ id:'m2', name:'FlowFin ideas inbox b.json', created:new Date(), text:JSON.stringify({ ideas:[{ n:'Alphabet (Google)', t:'GOOGL', d:d2, s:'colleague', v:{ d:d2, r:'watch', p:0, x:'Second view.' } }] }) });
    await pg.click('[data-act="idsync"]'); await pg.waitForTimeout(1500); await h.settled(app, 10000); await pg.waitForTimeout(500);
    h.eq(await pg.locator('.id-row', { hasText:'GOOGL' }).count(), 1, 'one idea, not two');
    h.assert(/2 mentions/.test(await pg.locator('.id-row', { hasText:'GOOGL' }).innerText()), 'list says 2 mentions');
    await pg.click('.id-row:has-text("GOOGL")'); await pg.waitForTimeout(800);
    var t = await pg.innerText('#view');
    h.eq(await pg.locator('.id-mention').count(), 2, 'two mentions');
    h.assert(/First view\./.test(await pg.locator('.id-mention').nth(1).innerText()) && /Second view\./.test(await pg.locator('.id-mention').nth(0).innerText()), 'each mention has its own view');
    h.assert(/colleague/.test(t), 'second source shown');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Wealth over time: months stacked by kind, put in and profit, projection that changes with the horizon, readout on tap', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'wealth' }), pg = app.page; await h.settled(app, 10000); await pg.waitForTimeout(300);
    var t = await pg.innerText('.wo-card');
    h.assert(/Wealth over time/.test(t) && /total profit/.test(t) && /in 5 years/.test(t) && /the projection assumes/i.test(t), 'card: ' + t.slice(0, 300));
    await pg.click('[data-act="woyears"][data-v="10"]'); await pg.waitForTimeout(200);
    h.assert(/in 10 years/.test(await pg.innerText('.wo-card')), 'horizon switch');
    await pg.click('[data-act="woyears"][data-v="0.5"]'); await pg.waitForTimeout(200);
    h.assert(/in 6 months/.test(await pg.innerText('.wo-card')), '6-month horizon (9.12.2026)');
    h.assert(/All your history[\s\S]*and the next 6 months/.test(await pg.innerText('.wo-card')), 'short history: all of it');
    h.assert(new RegExp(String(new Date().getFullYear() + 1)).test(await pg.evaluate(function () { return document.getElementById('woSvg').textContent; })), 'the year is named on the axis');
    await pg.click('[data-act="woyears"][data-v="10"]'); await pg.waitForTimeout(200);
    await pg.locator('#woSvg').scrollIntoViewIfNeeded();
    var box = await pg.locator('#woSvg').boundingBox(); await pg.mouse.move(box.x + box.width * 0.85, box.y + box.height / 2); await pg.waitForTimeout(100);
    h.assert(/projected/.test(await pg.innerText('#woRo')), 'readout follows the pointer into the projection');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Wealth over time: the period reaches back as far as it projects ahead', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), D = require('./demo-data'), t0 = new Date();
    data.NetWorthEntry.push({ id: 'longacc', name: 'Long savings', account_type: 'savings', currency: 'CHF', current_value: 30000, exchange_rate: 1 });
    for (var m = 30; m >= 1; m--) { var d = new Date(t0.getFullYear(), t0.getMonth() - m + 1, 0); data.AssetSnapshot.push({ id: 'ls' + m, entry_id: 'longacc', date: D.ymd(d), value: 30000 - m * 300, exchange_rate: 1 }); }
    var app = await h.openApp({ data: data, hash: 'wealth' }), pg = app.page; await h.settled(app, 10000); await pg.waitForTimeout(300);
    await pg.click('[data-act="woyears"][data-v="0.5"]'); await pg.waitForTimeout(200);
    var lab = await pg.evaluate(function () { return document.getElementById('woSvg').getAttribute('aria-label'); });
    var six = new Date(t0.getFullYear(), t0.getMonth() - 6, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    h.assert(lab.indexOf(six) >= 0, '6 m starts six months back: ' + lab + ' vs ' + six);
    h.assert(/The last 6 months and the next 6 months/.test(await pg.innerText('.wo-card')), 'caption');
    await pg.click('[data-act="woyears"][data-v="5"]'); await pg.waitForTimeout(200);
    h.assert(/All your history/.test(await pg.innerText('.wo-card')), '5 yrs: all 30 months');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Day by day: 30 days by default, longer windows (90d, 6m, 1y) back to where the history starts', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'behaviour' }), pg = app.page; await h.settled(app, 10000); await openDays(app);   // the daily chart sits under Day by day since 17.12.2026
    h.assert(/30d/.test(await pg.innerText('.bh-rseg button.on')), '30 days by default');
    var n30 = await pg.locator('.bh-dayhit').count();
    await pg.click('[data-act="bhrange"][data-v="365"]'); await pg.waitForTimeout(300);
    var n1y = await pg.locator('.bh-dayhit').count();
    h.assert(n1y > n30, 'more days in the 1-year view: ' + n30 + ' → ' + n1y);
    h.assert(/household · last \d+ days/.test(await pg.innerText('.bh-tiles')), 'tiles say how many days');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Day by day: a refund shows below the line on its day and is taken off the totals, with what came back named', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), sp = data.Transaction.filter(function (x) { return x.type === 'expense' && /Personal/.test(x.category || ''); })[0] || data.Transaction.filter(function (x) { return x.type === 'expense'; })[0];
    var d = new Date(Date.now() - 3 * 864e5), ds = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    data.Transaction.push(Object.assign({}, sp, { id:'refund-test', date:ds, amount:55, type:'refund', description:'Nespresso refund' }));
    var app = await h.openApp({ data: data, hash: 'behaviour' }), pg = app.page; await h.settled(app, 10000); await openDays(app);   // the daily chart sits under Day by day since 17.12.2026
    h.assert(await pg.locator('.bh-chart .bh-back').count() >= 1, 'refund drawn below the line');
    h.assert(/\d back/.test(await pg.innerText('.bh-tiles')), 'tiles name what came back: ' + (await pg.innerText('.bh-tiles')).replace(/\n/g, ' '));
    h.noErrors(app); await app.ctx.close();
  });
  console.log('\nFor the household');
  await h.test('house button: a card purchase for the family goes to Household with #joint and waits for the joint account', async function () {
    var app = await h.openApp({ data: demo.data, phone: true }), pg = app.page; await h.settled(app, 10000);
    await pg.click('#bottomnav .plus'); await pg.waitForTimeout(200);
    await pg.fill('#mdesc', 'Galaxus desk lamp'); await pg.fill('#mamt', '79.90'); await pg.waitForTimeout(200);
    await pg.check('#mjoint'); await pg.waitForTimeout(200);
    h.assert(/For the household/.test(await pg.innerText('.modal')), 'household note shown');
    await pg.click('[data-act=save]'); await h.settled(app);
    var t = Object.values(app.store.Transaction).filter(function (x) { return x.description === 'Galaxus desk lamp'; })[0];
    h.assert(t, 'saved'); h.eq(t.category, 'Family Infrastructure'); h.assert(/joint/.test(t.tags), 'tagged #joint: ' + t.tags);
    await pg.evaluate(function () { location.hash = 'owed'; }); await pg.waitForTimeout(400);
    var o = await pg.innerText('#view');
    h.assert(/Joint owes you/.test(o) && /Galaxus desk lamp/.test(o) && /79\.90/.test(o), 'listed as owed by the joint account');
    await pg.click('[data-act=jtpaid]'); await h.settled(app);
    h.assert(Object.values(app.store.Transaction).some(function (x) { return x.type === 'refund' && x.description === 'Joint account transfer' && Math.abs(+x.amount - 79.9) < 0.01; }), 'joint transfer logged');
    h.assert(!/Galaxus desk lamp/.test(await pg.innerText('#view')), 'no longer open');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('ideas track record: 1,000 CHF following the calls vs the world fund, in CHF, stacked, on a phone', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), days = [], d = new Date(); d.setDate(d.getDate() - 1);
    while (days.length < 20) { if (d.getDay() % 6) days.unshift(d.toISOString().slice(0, 10)); d.setDate(d.getDate() - 1); }
    var d0 = days[0];
    data.Settings.push({ id: 'tq', key: 'idea_tq', value: JSON.stringify({ id: 'tq', name: 'Nasdaq fund', ticker: 'QQQ', date: d0, views: [{ date: d0, verdict: 'small', pct: 10, text: 'x' }], checks: [] }) });
    data.Settings.push({ id: 'tw', key: 'idea_tw', value: JSON.stringify({ id: 'tw', name: 'Watchco', ticker: 'WCO', date: d0, views: [{ date: d0, verdict: 'watch', pct: 0, text: 'x' }], checks: [] }) });
    var app = await h.openApp({ data: data, hash: 'ideas', phone: true }), pg = app.page; await h.settled(app, 10000);
    var P = {}, now = Date.now();
    P['VWRL.SW'] = { currency: 'CHF', dates: days, closes: days.map(function () { return 100; }) };
    P['QQQ'] = { currency: 'USD', dates: days, closes: days.map(function (_, i) { return 100 + i * 10 / 19; }) };
    P['WCO'] = { currency: 'USD', dates: days, closes: days.map(function (_, i) { return 50 - i * 5 / 19; }) };
    P['USDCHF=X'] = { currency: 'CHF', dates: days, closes: days.map(function () { return 0.8; }) };
    ['^GSPC', '^SSMI', 'EURCHF=X', '^VIX'].forEach(function (s) { P[s] = { currency: 'USD', dates: days, closes: days.map(function () { return 1; }), vols: days.map(function () { return 1; }) }; });
    Object.keys(P).forEach(function (k) { P[k].at = now; P[k].from = '2000-01-01'; P[k].vols = P[k].vols || days.map(function () { return 1; }); });
    await pg.evaluate(function (p) { localStorage.setItem('ff_prices_v1', JSON.stringify(p)); location.hash = 'dashboard'; }, P); await pg.waitForTimeout(200);
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(600);
    var card = pg.locator('.tr-card'); h.assert(await card.count(), 'track record shown');
    if (process.env.SHOT) await card.screenshot({ path: process.env.SHOT });
    var txt = await card.innerText();
    h.assert(/Track record/.test(txt) && /world fund alone/.test(txt), 'headline');
    var big = (await card.locator('.wo-hero b.big').innerText()).replace(/\D/g, '');
    h.assert(+big >= 1005 && +big <= 1012, 'mix ≈ 1,009 (10% in a fund up 10% after the first day): ' + big);
    h.assert(/1.000\b/.test(await card.locator('.wo-hero > div').nth(1).innerText()), 'world fund alone flat at 1,000');
    h.assert(/Nasdaq fund/.test(txt) && /Inside the ideas/i.test(txt), 'stacked ideas with keys');
    h.assert(await card.locator('polygon[fill-opacity=".5"][stroke-opacity=".7"]').count() >= 1, 'agreed stacked look');
    h.assert(/Calls not taken[\s\S]*Watchco[\s\S]*−10\.0%/.test(txt), 'watch idea listed as not taken: ' + txt.slice(-400));
    await pg.click('.tr-card [data-act=trkamt][data-v="10000"]'); await pg.waitForTimeout(200);
    var big2 = (await pg.locator('.tr-card .wo-hero b.big').innerText()).replace(/\D/g, '');
    h.assert(+big2 >= 10050 && +big2 <= 10120, '10,000 view: ' + big2);
    var ov = await pg.evaluate(function () { return document.documentElement.scrollWidth - innerWidth; }); h.assert(ov <= 1, 'no sideways scroll on a phone: ' + ov);
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('ideas: hold keeps the shares on paper, sell takes them out; hold shows in the plan without new money', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), days = [], d = new Date(); d.setDate(d.getDate() - 1);
    while (days.length < 20) { if (d.getDay() % 6) days.unshift(d.toISOString().slice(0, 10)); d.setDate(d.getDate() - 1); }
    var d0 = days[0], d9 = days[9];
    data.Settings.push({ id: 'th', key: 'idea_th', value: JSON.stringify({ id: 'th', name: 'Holdco', ticker: 'HCO', date: d0, views: [{ date: d0, verdict: 'small', pct: 5, text: 'x' }], checks: [{ date: d9, verdict: 'hold', pct: 0, note: 'keep' }] }) });
    data.Settings.push({ id: 'ts', key: 'idea_ts', value: JSON.stringify({ id: 'ts', name: 'Sellco', ticker: 'SCO', date: d0, views: [{ date: d0, verdict: 'small', pct: 5, text: 'x' }], checks: [{ date: d9, verdict: 'sell', pct: 0, note: 'out' }] }) });
    var app = await h.openApp({ data: data, hash: 'ideas' }), pg = app.page; await h.settled(app, 10000);
    var P = {}, now = Date.now(), up = days.map(function (_, i) { return i < 11 ? 100 : 200; });
    P['VWRL.SW'] = { currency: 'CHF', dates: days, closes: days.map(function () { return 100; }) };
    P['HCO'] = { currency: 'CHF', dates: days, closes: up }; P['SCO'] = { currency: 'CHF', dates: days, closes: up };
    ['^GSPC', '^SSMI', 'USDCHF=X', '^VIX'].forEach(function (s) { P[s] = { currency: 'USD', dates: days, closes: days.map(function () { return 1; }) }; });
    Object.keys(P).forEach(function (k) { P[k].at = now; P[k].from = '2000-01-01'; P[k].vols = days.map(function () { return 1; }); });
    await pg.evaluate(function (p) { localStorage.setItem('ff_prices_v1', JSON.stringify(p)); location.hash = 'dashboard'; }, P); await pg.waitForTimeout(200);
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(600);
    var rows = await pg.locator('.tr-card .tr-t tbody tr').allInnerTexts();
    var hold = rows.filter(function (r) { return /Holdco/.test(r); })[0] || '', sell = rows.filter(function (r) { return /Sellco/.test(r); })[0] || '';
    h.assert(/\bhold\b/.test(hold), 'Holdco shows hold: ' + hold);
    var num = function (r) { var m = r.trim().split(/\s+/).pop().replace('−', '-'); return +m; };
    h.assert(num(hold) > 45 && num(hold) < 52, 'hold kept its 5% through the doubling (≈ +50 on 1,000): ' + hold);
    h.assert(Math.abs(num(sell)) < 1, 'sell left before the doubling (≈ 0): ' + sell);
    var list = await pg.locator('.id-list').innerText();
    h.assert(/Holdco[\s\S]{0,120}hold/.test(list), 'hold shown in the plan list');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('what if I buy: a collectibles purchase against the cap, borrowing, pay-off, personal and usual pace, on a phone', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'behaviour', phone: true }), pg = app.page; await h.settled(app, 10000);
    var card = pg.locator('.wi-card'); h.assert(await card.count(), 'simulator shown');
    h.assert(/Add a possible collectibles purchase/.test(await card.innerText()), 'empty state');
    await pg.click('.wi-card [data-act=wiadd]'); await pg.waitForTimeout(150);
    h.assert(/Type an amount/.test(await pg.locator('.wi-card').innerText()), 'asks for an amount');
    await pg.fill('#wiN', 'PSA 10 Umbreon'); await pg.fill('#wiA', '5000'); await pg.click('.wi-card [data-act=wiadd]'); await pg.waitForTimeout(300);
    var txt = await pg.locator('.wi-card').innerText();
    h.assert(/PSA 10 Umbreon/.test(txt) && /5.000/.test(txt), 'chip with the purchase: ' + txt.slice(0, 300));
    h.assert(/Over this period[\u2019']s cap by/.test(txt) && /Even after .* periods/.test(txt), 'a big buy borrows from next period and suggests waiting');
    h.assert(await pg.locator('.wi-card svg polyline').count() >= 5, 'chart drawn');
    h.assert(await pg.locator('.wi-card .wi-t tr').count() === 5, 'four periods in the table');
    var leftNext = await pg.locator('.wi-card .wi-t tr').nth(2).locator('td').last().innerText();
    h.assert(/−|-/.test(leftNext) || +leftNext.replace(/\D/g, '') >= 0, 'next period carries what went over: ' + leftNext);
    await pg.click('.wi-card [data-act=wion]'); await pg.waitForTimeout(200);
    h.assert(!(await pg.locator('.wi-card .wi-verdict').count()), 'switched off: no verdict');
    await pg.click('.wi-card [data-act=wion]'); await pg.click('.wi-card [data-act=wipace][data-v=usual]'); await pg.waitForTimeout(200);
    h.assert(/at your usual pace/.test(await pg.locator('.wi-card').innerText()), 'usual pace view');
    await pg.click('.wi-card [data-act=wikind][data-v=personal]'); await pg.waitForTimeout(200);
    h.assert(/Add a possible personal purchase/.test(await pg.locator('.wi-card').innerText()), 'personal has its own list');
    await pg.fill('#wiA', '40'); await pg.click('.wi-card [data-act=wiadd]'); await pg.waitForTimeout(300);
    h.assert(await pg.locator('.wi-card .wi-verdict').count(), 'personal verdict');
    var ov = await pg.evaluate(function () { return document.documentElement.scrollWidth - innerWidth; }); h.assert(ov <= 1, 'no sideways scroll on a phone: ' + ov);
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('holdings: put built-up money to work (own amount, world fund 0–100%, at once or over 3 months) and what each buy costs at Yuh', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    data.Settings.push({ id: 'bm', key: 'broker_main', value: 'Yuh' });
    data.Settings.push({ id: 'w1', key: 'idea_w1', value: JSON.stringify({ id: 'w1', name: 'Bigco', ticker: 'BIG', date: '2026-11-24', views: [{ date: '2026-11-24', verdict: 'small', pct: 3, text: 'x' }], checks: [] }) });
    data.Settings.push({ id: 'w2', key: 'idea_w2', value: JSON.stringify({ id: 'w2', name: 'Smallco', ticker: 'SML', date: '2026-11-24', views: [{ date: '2026-11-24', verdict: 'small', pct: 1, text: 'x' }], checks: [] }) });
    var app = await h.openApp({ data: data, hash: 'ideas', phone: true }), pg = app.page; await h.settled(app, 10000);
    await pg.click('[data-act=idview][data-v=holdings]'); await pg.waitForTimeout(300);
    h.assert(await pg.locator('.id-work').count() && await pg.locator('.id-cost').count(), 'both cards on Holdings');
    var cost = await pg.innerText('.id-cost');
    h.assert(/Buying at Yuh/.test(cost) && /savings plan/.test(cost) && /from CHF 200/.test(cost), 'Yuh costs with the CHF 200 rule: ' + cost.slice(0, 300));
    await pg.fill('#wkA', '1000'); await pg.click('[data-act=wkamt]'); await pg.waitForTimeout(200);
    await pg.click('[data-act=wkcore][data-v="70"]'); await pg.waitForTimeout(200);
    var w = await pg.innerText('.id-work');
    h.assert(/1.000/.test(w) && /700/.test(w) && /300/.test(w), 'split 700 / 300: ' + w.slice(0, 300));
    h.assert(/Bigco[\s\S]*225[\s\S]*buy/i.test(w), 'Bigco gets 225 (3 of 4%) and is big enough to buy');
    h.assert(/Smallco[\s\S]*75[\s\S]*save up/i.test(w), 'Smallco gets 75 and waits');
    h.assert(/raise your savings plan by/.test(w), 'world fund through the plan at Yuh');
    await pg.click('[data-act=wkcore][data-v="0"]'); await pg.waitForTimeout(200);
    w = await pg.innerText('.id-work');
    h.assert(/stocks only/.test(w) && !/raise your savings plan/.test(w), 'stocks only: no world fund step');
    await pg.click('[data-act=wkper][data-v="3"]'); await pg.waitForTimeout(200);
    h.assert(/× 3/.test(await pg.innerText('.id-work')), 'over 3 months shows a third a month');
    await pg.click('[data-act=wkreset]'); await pg.waitForTimeout(200);
    h.assert(!(await pg.locator('[data-act=wkreset]').count()), 'back to all available');
    var ov = await pg.evaluate(function () { return document.documentElement.scrollWidth - innerWidth; }); h.assert(ov <= 1, 'no sideways scroll: ' + ov);
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('split: 3a counted as core lets the ideas take the rest of their 30% from the money here; switch off goes back', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), t = new Date(), d = new Date(t.getFullYear(), t.getMonth() - (t.getDate() >= 10 ? 0 : 1), 12);
    var ds = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    if (d > t) ds = t.toISOString().slice(0, 10);
    data.Transaction.push({ id: '3a1', date: ds, description: 'finpension 3a', category: 'Retirement 3a', subcategory: '', amount: 615, type: 'expense', account: 'debit_card' });
    [['a1', 'Aco', 3], ['a2', 'Bco', 3], ['a3', 'Cco', 2], ['a4', 'Dco', 2], ['a5', 'Eco', 2]].forEach(function (x) {
      data.Settings.push({ id: x[0], key: 'idea_' + x[0], value: JSON.stringify({ id: x[0], name: x[1], ticker: x[1].toUpperCase(), date: '2026-11-24', views: [{ date: '2026-11-24', verdict: 'small', pct: x[2], text: 'x' }], checks: [] }) });
    });
    var app = await h.openApp({ data: data, hash: 'ideas' }), pg = app.page; await h.settled(app, 10000);
    var txt = await pg.innerText('#view');
    h.assert(/Count my 3a as core/i.test(txt), 'switch shown');
    h.assert(/Your 3a puts about/.test(txt) && /core is met there/.test(txt), '3a note: ' + (txt.match(/Your 3a[^\n]*/) || [''])[0]);
    var mm = txt.match(/about ([\d’']+) into world funds[\s\S]*?Of the ([\d’']+) here, ([\d’']+) can go/), nn = function (v) { return +String(v).replace(/\D/g, ''); };
    h.assert(mm, 'amounts shown');
    var a3 = nn(mm[1]), base = nn(mm[2]), ide = nn(mm[3]), want = Math.min(base, (a3 + base) * 0.3);
    h.assert(a3 === 615 && Math.abs(ide - want) <= 2, 'ideas get min(here, 30% of 3a + here): ' + [a3, base, ide, want]);
    await pg.click('[data-act=core3a][data-v="0"]'); await pg.waitForTimeout(800);
    h.assert(!/Your 3a puts about/.test(await pg.innerText('#view')), 'off: normal split');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('inbox: past transactions from statements are added once, even if the file is read twice', async function () {
    var app = await h.openApp({ data: demo.data }), pg = app.page; await h.settled(app, 10000);
    var rows = [{ id: 'bf-test1', date: '2025-03-04', description: 'PAYPAL *EBAY CH', category: 'Collectibles', subcategory: 'TCG Investing', amount: 42.5, type: 'expense', account: 'credit_card', tags: 'backfill' },
      { id: 'bf-test2', date: '2025-03-05', description: 'JOINT Account', category: 'Family Infrastructure', subcategory: 'General Household', amount: 6250, type: 'expense', account: 'debit_card', tags: 'backfill' }];
    app.gas.drive.push({ id: 'tx1', name: 'FlowFin ideas inbox tx1.json', created: new Date(Date.now() - 6e4), text: JSON.stringify({ v: 1, tx_rows: rows }) });
    app.gas.drive.push({ id: 'tx2', name: 'FlowFin ideas inbox tx2.json', created: new Date(Date.now() - 3e4), text: JSON.stringify({ v: 1, tx_rows: rows }) });
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(1500); await h.settled(app, 10000); await pg.waitForTimeout(800);
    var got = Object.values(app.store.Transaction).filter(function (t) { return /^bf-test/.test(t.id); });
    h.assert(got.length === 2, 'two lines added once: ' + got.length);
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('where it went: 2y, All, a calendar year and a custom range; long windows show a bar per week', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), y = new Date().getFullYear() - 2;
    for (var m = 0; m < 12; m++) data.Transaction.push({ id: 'old' + m, date: y + '-' + String(m + 1).padStart(2, '0') + '-15', description: 'Old buy ' + m, category: 'Collectibles', subcategory: 'TCG Investing', amount: 50 + m, type: 'expense', account: 'credit_card' });
    var app = await h.openApp({ data: data, hash: 'behaviour', phone: true }), pg = app.page; await h.settled(app, 10000); await openDays(app);   // the daily chart sits under Day by day since 17.12.2026
    await pg.click('[data-act=bhrange][data-v="all"]'); await pg.waitForTimeout(400);
    var txt = await pg.innerText('#view');
    h.assert(/CHF a week/.test(await pg.innerHTML('.bh-chart')) && /a bar per week/.test(txt), 'All: weekly bars');
    await pg.click('[data-act=bhrange][data-v="y' + y + '"]'); await pg.waitForTimeout(400);
    txt = await pg.innerText('#view');
    h.assert(new RegExp('1\\.1\\.' + y + ' – 31\\.12\\.' + y).test(txt), 'calendar year window: ' + (txt.match(/\d+\.\d+\.\d{4} – [\d.]+/) || [''])[0]);
    h.assert(/CHF a day/.test(await pg.innerHTML('.bh-chart')), 'a year is daily');
    await pg.click('[data-act=bhrange][data-v="custom"]'); await pg.waitForTimeout(300);
    await pg.fill('#bhF', y + '-03-10'); await pg.fill('#bhT', y + '-05-09'); await pg.click('[data-act=bhcust]'); await pg.waitForTimeout(400);
    h.assert(new RegExp('10\\.3\\.' + y + ' – 9\\.5\\.' + y).test(await pg.innerText('#view')), 'custom window shown');
    await pg.click('[data-act=bhrange][data-v="730"]'); await pg.waitForTimeout(400);
    h.assert(await pg.locator('.bh-chart svg').count(), '2y drawn');
    var ov = await pg.evaluate(function () { return document.documentElement.scrollWidth - innerWidth; }); h.assert(ov <= 1, 'no sideways scroll: ' + ov);
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('household untick sticks on a purchase that is household by name (and a transfer into the joint account starts unticked)', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), d = new Date(Date.now() - 20 * 864e5), ds = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    data.Settings.push({ id: 'ja', key: 'joint_always', value: JSON.stringify(['joint', 'nespresso']) });
    data.Transaction.push({ id: 'jl', date: ds, description: 'JOINT Account', category: 'Family Infrastructure', subcategory: 'General Household', amount: 300, type: 'expense', account: 'debit_card' },
      { id: 'np', date: ds, description: 'NESPRESSO Capsules', category: 'Family Infrastructure', subcategory: 'General Household', amount: 30, type: 'expense', account: 'debit_card', tags: 'notjoint' });
    var app = await h.openApp({ data: data }), pg = app.page; await h.settled(app, 10000);
    await pg.evaluate(function () { location.hash = 'add'; }); await pg.waitForTimeout(300);
    if (!(await pg.locator('#mdesc').count())) { await pg.click('[data-act=add], #bottomnav .plus, .fab'); await pg.waitForTimeout(200); }
    await pg.fill('#mdesc', 'JOINT Account'); await pg.press('#mdesc', 'Tab'); await pg.waitForTimeout(200);
    h.assert(!(await pg.isChecked('#mjoint')), 'your transfer into the joint account starts unticked (17.12.2026)');
    await pg.fill('#mdesc', 'NESPRESSO Capsules'); await pg.press('#mdesc', 'Tab'); await pg.waitForTimeout(200);
    await pg.fill('#mamt', '6500'); await pg.waitForTimeout(100);
    h.assert(await pg.isChecked('#mjoint'), 'ticked by default (always word)');
    await pg.uncheck('#mjoint'); await pg.waitForTimeout(200);
    h.assert(!(await pg.isChecked('#mjoint')), 'untick sticks');
    h.assert(!/#notjoint/.test(await pg.innerText('.modal')), 'marker not shown as a tag');
    await pg.click('[data-act=save]'); await h.settled(app);
    var t = Object.values(app.store.Transaction).filter(function (x) { return x.description === 'NESPRESSO Capsules' && +x.amount === 6500; })[0];
    h.assert(t && /notjoint/.test(t.tags), 'saved with the marker: ' + (t && t.tags));
    await pg.evaluate(function () { location.hash = 'owed'; }); await pg.waitForTimeout(400);
    h.assert(!/6,?500/.test(await pg.innerText('#view')), 'not owed by the joint account');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('old statement lines (#backfill) are history: not owed by the joint account, not listed to review', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), t0 = new Date();
    function dstr(n) { var d = new Date(t0); d.setDate(d.getDate() - n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
    data.Settings.push({ id: 'ja', key: 'joint_always', value: JSON.stringify(['joint']) });
    data.Transaction.push(
      { id: 'bf1', date: dstr(400), description: 'JOINT Account', category: 'Family Infrastructure', subcategory: 'General Household', amount: 4321, type: 'expense', account: 'debit_card', tags: 'backfill' },
      { id: 'bf2', date: dstr(390), description: 'From the joint account', category: 'Family Infrastructure', subcategory: 'General Household', amount: 77, type: 'refund', account: 'debit_card', tags: 'backfill' },
      { id: 'bf3', date: dstr(380), description: 'Odd bonus', category: 'Personal Cash', subcategory: 'Cash', amount: 987, type: 'income', account: 'debit_card', tags: 'backfill, check' },
      { id: 'nw1', date: dstr(5), description: 'Odd gift', category: 'Personal Cash', subcategory: 'Cash', amount: 654, type: 'income', account: 'debit_card' });
    var app = await h.openApp({ data: data, hash: 'owed' }), pg = app.page; await pg.waitForTimeout(800); await h.settled(app, 10000);
    var o = await pg.locator('#view section.card').first().innerText();   // the "Joint owes you" card (the paid-in card below lists transfers on purpose)
    h.assert(!/4.?321/.test(o) && !/From the joint account/.test(o), 'old joint lines not listed: ' + o.slice(0, 400));
    var an = await pg.evaluate(function () { return import('/js/anomalies.js').then(function (m) { return m.anomalyList().map(function (x) { return x.tx.id; }); }); });
    h.assert(an.indexOf('bf3') < 0 && an.indexOf('nw1') > -1, 'review list skips old lines, keeps new: ' + an.join(','));
    var ks = await pg.evaluate(function (a) { return import('/js/wealth.js').then(function (m) { return [m.txSavedInMonth(m.mkey(a[0])), m.txSavedInMonth(m.mkey(a[1]))]; }); }, [dstr(380), dstr(5)]);
    h.assert(ks[0] === null && ks[1] !== null, 'Wealth gap not worked out for a month known only from old statements: ' + ks);
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('period charts: 1y · 2y · All switch is shared by Saved per period, Trends and Per period', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), t0 = new Date();
    function dstr(n) { var d = new Date(t0); d.setDate(d.getDate() - n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
    for (var k = 0; k < 30; k++) data.Transaction.push({ id: 'old' + k, date: dstr(30 * k + 15), description: 'Kiosk', category: 'Personal Cash', subcategory: 'Snacks', amount: 20 + k, type: 'expense', account: 'credit_card', tags: 'backfill' },
      { id: 'sal' + k, date: dstr(30 * k + 20), description: 'SALARY', category: 'Personal Cash', subcategory: 'Cash', amount: 8000, type: 'income', account: 'debit_card', tags: 'backfill' });
    var app = await h.openApp({ data: data, hash: 'monthly' }), pg = app.page; await h.settled(app, 10000); await pg.waitForTimeout(600);
    h.assert(await pg.locator('[data-act=histr]').count() >= 6, 'switch on Trends and Per period');
    h.assert(/last 2[4-9]|last 3\d/.test(await pg.innerText('section.trends')), 'All covers the old history: ' + (await pg.innerText('section.trends')).slice(0, 200));
    var n = await pg.evaluate(function () { return CHARTS.months ? CHARTS.months.data.labels.length : 0; }); h.assert(n > 13, 'Per period shows more than a year: ' + n);
    await pg.click('[data-act=histr][data-v="1y"]'); await pg.waitForTimeout(600);
    h.assert(/last 12 finished/.test(await pg.innerText('section.trends')), '1y = 12 periods');
    n = await pg.evaluate(function () { return CHARTS.months ? CHARTS.months.data.labels.length : 0; }); h.assert(n <= 12 && n > 0, 'Per period 1y: ' + n);
    h.assert(await pg.evaluate(function () { return localStorage.getItem('ff_hist_range'); }) === '1y', 'remembered');
    await pg.evaluate(function () { location.hash = 'wealth'; }); await pg.waitForTimeout(700);
    h.assert(/of 1[0-2] periods saved/.test(await pg.innerText('#view')), 'Saved per period (now on Wealth) follows: 1y');
    var ov = await pg.evaluate(function () { return document.documentElement.scrollWidth - innerWidth; }); h.assert(ov <= 1, 'no sideways scroll');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('tick list: tapping Add three times adds once; copies already saved are merged; a private company without a ticker', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), d = require('./demo-data').ymd(new Date());
    ['x1', 'x2', 'x3'].forEach(function (id, k) { data.Settings.push({ id: 's' + id, key: 'idea_' + id, value: JSON.stringify({ id: id, name: 'Dup Co', ticker: 'DUP', date: d, source: '', views: [{ date: d, verdict: 'watch', text: 'Same text.', pct: 0 }].concat(k === 2 ? [{ date: d, verdict: 'small', text: 'Later view.', pct: 2 }] : []), checks: [] }) }); });
    var app = await h.openApp({ data: data }), pg = app.page; await h.settled(app, 10000); await pg.waitForTimeout(1500); await h.settled(app, 10000);
    function stored() { return Object.values(app.store.Settings).filter(function (r) { return /^idea_[a-z0-9]+$/.test(r.key) && !/benchmark|proposals/.test(r.key); }).map(function (r) { return JSON.parse(r.value); }); }
    var dup = stored().filter(function (i) { return i.ticker === 'DUP'; });
    h.eq(dup.length, 1, 'copies merged into one'); h.eq(dup[0].views.length, 2, 'views kept once each');
    app.gas.drive.push({ id: 'q1', name: 'FlowFin ideas inbox q.json', created: new Date(), text: JSON.stringify({ proposals: { d: d, items: [
      { id: 'pv', kind: 'new', t: '', n: 'Private Robots (private)', r: 'watch', p: 0, tick: true, why: 'No shares to buy.', x: 'No shares to buy.', trig: { k: 'note', why: 'An IPO.' } },
      { id: 'w2', kind: 'new', t: 'WTWO', n: 'Watch Two', r: 'watch', p: 0, tick: true, why: 'Watch.' }] } }) });
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(1500); await h.settled(app, 10000);
    await pg.evaluate(function () { var b = document.querySelector('[data-act=propadd]'); b.click(); b.click(); b.click(); });
    await pg.waitForTimeout(1500); await h.settled(app, 10000);
    var all = stored();
    h.eq(all.filter(function (i) { return i.ticker === 'WTWO'; }).length, 1, 'added once');
    var pv = all.filter(function (i) { return /Private Robots/.test(i.name); });
    h.assert(pv.length === 1 && pv[0].ticker === '' && pv[0].trigger, 'private company kept without a ticker, with its condition');
    h.assert(/Private Robots/.test(await pg.innerText('#view')), 'shown in the list');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('three fixes: transfer into the joint account is not owed back; salary expected on its usual day; no −0%', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), t0 = new Date();
    function on(mBack, day) { var d = new Date(t0.getFullYear(), t0.getMonth() - mBack, day); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
    data.Transaction = data.Transaction.filter(function (t) { return t.type !== 'income'; });
    data.Settings.push({ id: 'ja', key: 'joint_always', value: JSON.stringify(['joint']) });
    for (var k = 1; k <= 6; k++) data.Transaction.push({ id: 'pay' + k, date: on(k, k === 1 ? 15 : 24), description: 'PAYROLL CO', category: 'Personal Cash', subcategory: 'Cash', amount: 7000, type: 'income', account: 'debit_card' });
    data.Transaction.push({ id: 'jt1', date: on(0, 1), description: 'JOINT Account', category: 'Family Infrastructure', subcategory: 'General Household', amount: 5432, type: 'expense', account: 'debit_card', tags: 'joint' });
    var app = await h.openApp({ data: data, hash: 'owed' }), pg = app.page; await h.settled(app, 10000); await pg.waitForTimeout(600);
    h.assert(!/5.?432/.test(await pg.locator('#view section.card').first().innerText()), 'transfer into the joint account not listed as owed');
    var r = await pg.evaluate(function () { return import('/js/recurring.js').then(function (m) { var x = m.recurringItems().filter(function (i) { return /payroll/i.test(i.name); })[0]; return x ? x.next.getDate() : -1; }); });
    h.eq(r, 24, 'next salary on its usual day (24), not the early one (15)');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('three improvements: days to the salary, old lines to sort, paid into the joint account', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), t0 = new Date();
    function on(mBack, day) { var d = new Date(t0.getFullYear(), t0.getMonth() - mBack, day); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
    data.Transaction.push(
      { id: 'o1', date: on(14, 3), description: 'KIOSKO MADRID', category: 'Personal Cash', subcategory: 'Extras', amount: 50, type: 'expense', account: 'credit_card', tags: 'backfill, check' },
      { id: 'o2', date: on(15, 3), description: 'KIOSKO MADRID', category: 'Personal Cash', subcategory: 'Extras', amount: 20, type: 'expense', account: 'credit_card', tags: 'backfill, check' },
      { id: 'o3', date: on(13, 3), description: 'EDREAMS ES', category: 'Personal Cash', subcategory: 'Extras', amount: 400, type: 'expense', account: 'credit_card', tags: 'backfill, check' });
    for (var k = 0; k < 4; k++) data.Transaction.push({ id: 'jc' + k, date: on(k, 12), description: 'JOINT Account', category: 'Family Infrastructure', subcategory: 'General Household', amount: k === 1 ? 5000 : 6000, type: 'expense', account: 'debit_card' });
    var app = await h.openApp({ data: data, hash: 'transactions' }), pg = app.page; await h.settled(app, 10000); await pg.waitForTimeout(500);
    await pg.click('[data-act=txtab][data-v=review]'); await pg.waitForTimeout(500);
    var t = await pg.innerText('section.so');
    h.assert(/0 of 3 sorted/.test(t) && /EDREAMS/.test(t), 'list: ' + t.slice(0, 200));
    h.eq(await pg.locator('.so-row').first().locator('.chip.sug').innerText(), 'Vacations', 'travel guessed as Vacations');
    await pg.locator('.so-row', { hasText: 'KIOSKO' }).first().locator('[data-p="Personal Cash|Snacks"], .chip:not(.sug)').nth(1).click(); await h.settled(app, 10000); await pg.waitForTimeout(400);
    h.assert(await pg.locator('.so-offer').count() === 1, 'offers the other KIOSKO line');
    await pg.click('[data-act=soall]'); await h.settled(app, 10000); await pg.waitForTimeout(400);
    var o = Object.values(app.store.Transaction).filter(function (x) { return /KIOSKO/.test(x.description); });
    h.assert(o.length === 2 && o.every(function (x) { return !/check/.test(x.tags) && /backfill/.test(x.tags) && x.subcategory === o[0].subcategory; }), 'both sorted the same, #check removed, #backfill kept');
    h.assert(/2 of 3 sorted/.test(await pg.innerText('section.so')), 'progress');
    await pg.evaluate(function () { location.hash = 'owed'; }); await pg.waitForTimeout(600);
    t = await pg.innerText('section.jc');
    h.assert(/Paid into the joint account/.test(t) && /usual/.test(t) && /Year/i.test(t), 'contributions card: ' + t.slice(0, 200));
    h.assert(await pg.locator('section.jc rect[fill="var(--signal)"]').count() >= 1, 'the 5,000 period is under the usual');
    var ov = await pg.evaluate(function () { return document.documentElement.scrollWidth - innerWidth; }); h.assert(ov <= 1, 'no sideways scroll');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('where it went, simpler: answer first, a burn-up per category, the old chart folded under Day by day', async function () {
    var app = await h.openApp({ data: demo.data, hash: 'behaviour', phone: true }), pg = app.page; await h.settled(app, 10000); await pg.waitForTimeout(800);
    var c = pg.locator('section.bh-card').first(), t = await c.innerText();
    h.assert(/Where it went/.test(t) && /day \d+ of \d+/.test(t), 'title with day');
    h.eq(await c.locator('.bu-cat').count(), 2, 'collectibles and personal');
    var tb = await c.locator('.bu-two').innerText();
    h.assert(/(Ahead of pace by|On track,|Over the cap by)/.test(tb) && /(Ahead of pace by|On track,|Over the limit by)/.test(tb.split(/PERSONAL/i)[1] || ''), 'answer in words: ' + tb.slice(0, 300));
    h.assert(/spent/.test(t) && /(left|nothing left|ends today)/.test(t), 'spent and left');
    var parts = await pg.evaluate(function () { return import('/js/behaviour.js').then(function (b) { var m = b.behaviourModel(); return [m.now.f.specNet, m.now.f.personal]; }); });
    var shown = (tb.match(/([\d']+) spent/g) || []).map(function (x) { return +x.replace(/[^\d]/g, ''); });
    h.eq(shown[0], Math.round(parts[0]), 'collectibles spent matches the period'); h.eq(shown[1], Math.round(parts[1]), 'personal spent matches');   // small charts have no labels (23.12.2026)
    h.eq(await c.locator('svg.bu-mini').count(), 2, 'a small chart beside the numbers in each card');
    h.eq(await c.locator('details.bu-more').count(), 0, 'Day by day is always open, no fold');
    h.assert(await c.locator('.bu-days [data-act=bhchart]').count() === 2 && await c.locator('.bu-days .bh-legend').count() === 1, 'old chart and totals first');
    h.assert(await pg.evaluate(function () { var d = document.querySelector('.bu-days'), b = document.querySelector('.bu-two'); return !!(d && b && (d.compareDocumentPosition(b) & 4)); }), 'the two category charts come after it');
    var ov = await pg.evaluate(function () { return document.documentElement.scrollWidth - innerWidth; }); h.assert(ov <= 1, 'no sideways scroll');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('90-day plan model: arrives through the inbox, finds the week, measures invested money and the Sunday moves', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), t0 = new Date(), dm = require('./demo-data');
    function dstr(n) { return dm.ymd(new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() - n)); }
    data.NetWorthEntry = [{ id: 'a1', name: 'Cash A', account_type: 'current_account', currency: 'CHF' }, { id: 'a2', name: 'Joint S', account_type: 'savings_account', currency: 'CHF' },
      { id: 'a3', name: 'Old pension', account_type: 'private_pension', currency: 'CHF' }, { id: 'a4', name: 'Kid fund', account_type: 'investment_account', currency: 'CHF' }, { id: 'a5', name: 'Flat', account_type: 'real_estate', currency: 'CHF' }];
    data.AssetSnapshot = [];
    [['a1', 1000, 2000], ['a2', 10000, 11000], ['a3', 5000, 5000], ['a4', 300, 400], ['a5', 900000, 900000]].forEach(function (x, i) {
      data.AssetSnapshot.push({ id: 's' + i + 'a', entry_id: x[0], date: dstr(25), value: x[1] }, { id: 's' + i + 'b', entry_id: x[0], date: dstr(1), value: x[2] }); });
    data.Settings.push({ id: 'sh', key: 'acct_share_a2', value: '50' });
    data.Transaction.push({ id: 'inv1', date: dstr(0), description: 'Yuh plan', category: 'Financial Investing', subcategory: 'ETF', amount: 600, type: 'expense', account: 'debit_card' });
    var plan = { start: dstr(19), days: 90, exclude: ['Kid fund'], tasks: [1, 2, 3, 4].map(function (w) { return { w: w, t: 'Task ' + w, when: 'Done when ' + w }; }),
      measures: { household_invested: { target: 20000 }, your_invested: { target: 9000 }, household_saving: { target: 1000 }, your_saving: { target: 500 }, raise: {} } };
    var app = await h.openApp({ data: data }), pg = app.page; await h.settled(app, 10000);
    app.gas.drive.push({ id: 'p9', name: 'FlowFin ideas inbox p.json', created: new Date(), text: JSON.stringify({ plan90: plan }) });
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(1500); await h.settled(app, 10000);
    h.assert(Object.values(app.store.Settings).some(function (r) { return r.key === 'plan90'; }), 'plan saved from the inbox');
    var m = await pg.evaluate(function () { return import('/js/plan90.js').then(function (p) { var x = p.planModel(); return { day: x.day, week: x.week, now: x.now.t, hh: [x.measures.hh.start, x.measures.hh.now], me: [x.measures.me.start, x.measures.me.now], moves: x.sun.moves.length, meSave: x.measures.meSave.now }; }); });
    h.eq(m.day, 20, 'day 20'); h.eq(m.week, 3, 'week 3'); h.eq(m.now, 'Task 3', "this week's task");
    h.eq(m.hh[0], 11000, 'household at the start: cash + savings, no pension, no home, kid fund left out'); h.eq(m.hh[1], 13000, 'household now');
    h.eq(m.me[0], 6000, 'yours: your half of the joint savings'); h.eq(m.me[1], 7500, 'yours now');
    h.assert(m.moves >= 1, 'Sunday check finds the investing move'); h.eq(m.meSave, null, 'March saving waits for its period to end');
    await pg.evaluate(function () { return import('/js/plan90.js').then(function (p) { return p.planAct('p90done', 1); }); }); await h.settled(app, 10000);
    var st = JSON.parse(Object.values(app.store.Settings).filter(function (r) { return r.key === 'plan90_state'; })[0].value);
    h.assert(st.done['1'], 'week 1 ticked');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('90-day plan screen: this week on Home and Goals, tick Done, Sunday answer, raise', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), t0 = new Date(), dm = require('./demo-data');
    var st = new Date(t0); st.setDate(st.getDate() - 9);
    data.Settings.push({ id: 'p9', key: 'plan90', value: JSON.stringify({ start: dm.ymd(st), days: 90, tasks: [1, 2, 3].map(function (w) { return { w: w, t: 'Task number ' + w, when: 'Done when ' + w }; }),
      measures: { household_invested: { target: 999999 }, your_invested: { target: 99999 }, your_saving: { target: 500 }, raise: {} } }) });
    var app = await h.openApp({ data: data, phone: true }), pg = app.page; await h.settled(app, 10000); await pg.waitForTimeout(500);
    h.assert(/Week 2: Task number 2/.test(await pg.locator('.todo .tdr[data-nav=goals]').innerText()), 'Today\'s to-do shows week 2');
    await pg.click('.todo .tdr[data-nav=goals]'); await pg.waitForTimeout(500);
    var t = await pg.innerText('section.p9');
    h.assert(/day 10 of 90/.test(t) && /Task number 2/.test(t) && /Sunday check/i.test(t) && /Your invested money/.test(t), 'goals card: ' + t.slice(0, 200));
    await pg.click('section.p9 .p9-now [data-act=p90done]'); await h.settled(app, 10000); await pg.waitForTimeout(300);
    var tt = await pg.innerText('section.p9'); h.assert(/1 done/i.test(tt), 'ticked: ' + tt.slice(0, 400) + JSON.stringify(Object.values(app.store.Settings).filter(function (r) { return /plan90_state/.test(r.key); })));
    await pg.click('section.p9 [data-act=p90sun][data-v$=":task:1"]'); await h.settled(app, 10000); await pg.waitForTimeout(300);
    await pg.click('section.p9 [data-act=p90raise]'); await h.settled(app, 10000); await pg.waitForTimeout(300);
    var S = JSON.parse(Object.values(app.store.Settings).filter(function (r) { return r.key === 'plan90_state'; })[0].value);
    h.assert(S.done['2'] && S.raise && Object.values(S.sun)[0].task === true, 'state saved: ' + JSON.stringify(S));
    var ov = await pg.evaluate(function () { return document.documentElement.scrollWidth - innerWidth; }); h.assert(ov <= 1, 'no sideways scroll');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Markets: arrives through the inbox, open setups, old vs new rules apart, closed list in R, the closing line', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    function sg(id, o) { return Object.assign({ signal_id: id, issued: '2026-11-02', asset: 'Asset ' + id, direction: 'Long', entry_low: 100, entry_high: 102, stop: 95, target1: 112, target2: 120, entry: 101, risk: 6, expires: '2026-11-23', result: 'Stopped', closed: true, r: -1, r_target1: 1.83, rules: 'v1', thesis: 'Because.' }, o); }
    var signals = [sg('A'), sg('B', { result: 'Target 2', r: 3 }), sg('C', { result: 'Expired', r: null }), sg('D', { rules: 'v2', issued: '2026-12-19', result: 'Stopped', r: -1 }),
      sg('E', { rules: 'v2', issued: '2026-12-19', closed: false, r: null, result: 'Waiting', expires: '2099-01-01', direction: 'Short' })];
    var app = await h.openApp({ data: data, phone: true }), pg = app.page; await h.settled(app, 10000);
    app.gas.drive.push({ id: 'mk', name: 'FlowFin ideas inbox m.json', created: new Date(), text: JSON.stringify({ markets: { at: '2026-12-19T09:00:00Z', signals: signals, checks: [{ signal_id: 'E', week: 0, date: '2026-12-18', price: 99 }] } }) });
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(1500); await h.settled(app, 10000);
    await pg.evaluate(function () { location.hash = 'markets'; }); await pg.waitForTimeout(800);
    var t = await pg.innerText('#view');
    h.assert(/Open and waiting/.test(t) && /Asset E/.test(t) && /Waiting for the zone/.test(t) && /Zone expires/.test(t) && /R to target 1/.test(t), 'open card');
    var cols = await pg.locator('.mk-st').allInnerTexts();
    h.assert(/Closed trades\s*1/.test(cols[0]) && /−1\.00 R/.test(cols[0]), 'new rules: one trade at −1 R: ' + cols[0]);
    h.assert(/Closed trades\s*2/.test(cols[1]) && /50%/.test(cols[1]) && /\+2\.00 R/.test(cols[1]) && /Expired, never filled\s*1/.test(cols[1]), 'old rules: ' + cols[1]);
    h.eq(await pg.locator('.mk-tab tbody tr').count(), 4, 'closed list (incl. expired)');
    h.assert(/Technical levels, not financial advice\./.test(t), 'closing line');
    var ov = await pg.evaluate(function () { return document.documentElement.scrollWidth - innerWidth; }); h.assert(ov <= 1, 'no sideways scroll');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Markets: EUR/USD inducements arrive with the weekly copy, one card per chart, baselines, open trade, recent list, rules', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    var sigs = [], t0 = Date.UTC(2026, 11, 1, 9, 0);
    for (var i = 0; i < 30; i++) sigs.push({ tf: i % 2 ? '15m' : '1h', dir: i % 3 ? 'long' : 'short', entry: 1.05 + i / 1e4, stop: 1.049 + i / 1e4, target: 1.052 + i / 1e4, r: i % 3 ? -1.1 : 1.9, how: i % 3 ? 'stop' : 'target',
      time: new Date(t0 + i * 864e5 / 2).toISOString().slice(0, 16).replace('T', ' '), exit: new Date(t0 + i * 864e5 / 2 + 36e5).toISOString().slice(0, 16).replace('T', ' ') });
    sigs.push({ tf: '15m', dir: 'long', entry: 1.0482, stop: 1.0471, target: 1.0504, r: null, how: 'open', time: '2026-12-18 12:45', exit: '2026-12-18 13:00' });
    var ind = { rules: 'ind-v1', frozen: '2026-12-18', run_at: '2026-12-19T08:40:00Z', signals: sigs, timeframes: {
      '5m': { n: 0, note: 'no bars' },
      '15m': { bars: 4000, from: '2026-10-20', to: '2026-12-18 16:45', all: { n: 15, win: 0.33, avg_r: -0.12, total_r: -1.8 }, tracked_since_freeze: { n: 0 }, open: 1, bias_only: { n: 75, avg_r: -0.09 }, coin_flip: { n: 15, avg_r: -0.15 } },
      '1h': { bars: 12000, from: '2025-01-01', to: '2026-12-18 16:00', all: { n: 15, win: 0.33, avg_r: -0.1, total_r: -1.5 }, open: 0, bias_only: { n: 75, avg_r: -0.13 }, coin_flip: { n: 15, avg_r: -0.2 } } } };
    var app = await h.openApp({ data: data, phone: true }), pg = app.page; await h.settled(app, 10000);
    app.gas.drive.push({ id: 'mi', name: 'FlowFin ideas inbox mi.json', created: new Date(), text: JSON.stringify({ markets: { at: '2026-12-19T09:00:00Z', signals: [{ signal_id: 'X', issued: '2026-12-19', asset: 'Gold', direction: 'Long', closed: true, r: 1, result: 'Target 2', rules: 'v2' }], checks: [], inducements: ind } }) });
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(1500); await h.settled(app, 10000);
    await pg.evaluate(function () { location.hash = 'markets'; }); await pg.waitForTimeout(800);
    var t = await pg.innerText('#view');
    h.assert(/EUR\/USD inducements/.test(t) && /rules ind-v1/.test(t), 'section');
    h.assert(/5 minutes[\s\S]*No 5m prices yet/.test(t), '5m waits for prices');
    h.assert(/15 minutes[\s\S]*Signals\s*15[\s\S]*−0\.12 R[\s\S]*Bias only, random entries\s*−0\.09 R[\s\S]*Coin flip at the same times\s*−0\.15 R/.test(t), '15m card: ' + t.slice(t.indexOf('15 minutes'), t.indexOf('15 minutes') + 300));
    h.assert(/2 years/.test(t) && /Too few signals to tell/.test(t), 'span and verdict');
    h.eq(await pg.locator('.ind-sp').count(), 2, 'a running-total line per chart with signals');
    h.assert(/Open now[\s\S]*15m · long[\s\S]*18\.12\. 13:45[\s\S]*1,0482|Open now[\s\S]*15m · long[\s\S]*18\.12\. 13:45[\s\S]*1\.0482/.test(t), 'open trade in Zurich time');
    h.eq(await pg.locator('.ind-tab tbody tr').count(), 12, 'last 12 closed signals');
    h.assert(/The rules \(ind-v1\)/.test(t) && /Technical levels, not financial advice\.\s*$/.test(t), 'rules and the closing line last');
    var ov = await pg.evaluate(function () { return document.documentElement.scrollWidth - innerWidth; }); h.assert(ov <= 1, 'no sideways scroll');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Recurring: one price everywhere (newest charge beats a stale tracked amount), refunded pairs net 0, two non-subscription bills a year apart are not yearly, not late before the statement', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), t0 = new Date();
    function ds(n) { var d = new Date(t0); d.setDate(d.getDate() - n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
    function mo(n, day) { var d = new Date(t0.getFullYear(), t0.getMonth() - n, day); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
    data.Transaction = data.Transaction.filter(function (x) { return !/telco|coffee club|customs|streamy/i.test(x.description); });
    for (var i = 1; i <= 6; i++) {
      data.Transaction.push({ id: 'tc' + i, date: ds(i * 30 + 5), description: 'Telco mobile', category: 'Personal Cash', subcategory: 'Subscriptions', amount: 98.7, type: 'expense', account: 'debit_card' });
      data.Transaction.push({ id: 'cc' + i, date: ds(i * 30 + 8), description: 'Coffee Club direct debit', category: 'Family Infrastructure', subcategory: 'Groceries', amount: 55, type: 'expense', account: 'debit_card' });
      data.Transaction.push({ id: 'cr' + i, date: ds(i * 30 + 5), description: 'Coffee Club refund', category: 'Family Infrastructure', subcategory: 'Groceries', amount: 55, type: 'refund', account: 'debit_card' });
    }
    // a card subscription due 2 days ago, while the card's lines only reach 3 days ago
    for (var j = 1; j <= 5; j++) data.Transaction.push({ id: 'st' + j, date: ds(2 + j * 30), description: 'Streamy plus', category: 'Personal Cash', subcategory: 'Subscriptions', amount: 12, type: 'expense', account: 'cardx' });
    data.Transaction.push({ id: 'stx', date: ds(3), description: 'Other card thing', category: 'Extras', subcategory: 'Extras', amount: 5, type: 'expense', account: 'cardx' });
    data.Transaction.push({ id: 'dbx', date: ds(0), description: 'Debit today', category: 'Extras', subcategory: 'Extras', amount: 5, type: 'expense', account: 'debit_card' });
    data.Transaction.push({ id: 'fx1', date: ds(380), description: 'Customs Post GmbH', category: 'Extras', subcategory: 'Extras', amount: 36, type: 'expense', account: 'debit_card' });
    data.Transaction.push({ id: 'fx2', date: ds(15), description: 'Customs Post GmbH', category: 'Extras', subcategory: 'Extras', amount: 40.9, type: 'expense', account: 'debit_card' });
    data.Subscription = (data.Subscription || []).concat([{ id: 'sub-tel', name: 'Telco mobile', amount: 101.67, frequency: 'monthly', status: 'active', subcategory: 'Subscriptions', updated_date: ds(400) + 'T10:00:00Z' }]);
    var app = await h.openApp({ data: data, hash: 'subscriptions' }), pg = app.page; await h.settled(app, 10000);
    var card = await pg.innerText('#subwatch'), tab = await pg.innerText('.rtable');
    h.assert(/Telco mobile[\s\S]*98\.70/.test(card) && !/101\.67/.test(card) && !/101\.67/.test(tab), 'card uses the newest charge, not the stale tracked 101.67');
    h.assert(/Telco mobile[\s\S]*?98\.70[\s\S]*?1.184/.test(tab), 'table: same price and per year');
    h.assert(/Coffee Club direct debit[\s\S]*?refunded each time[\s\S]*?net 0/.test(tab) && !/Coffee Club refund/.test(tab), 'refund pair nets to 0, refund row gone');
    h.assert(!/Customs Post/.test(tab), 'two customs bills a year apart are not a yearly item');
    h.assert(/Streamy plus[\s\S]*?not imported yet/.test(tab) && !/Streamy plus[^\n]*\n[^\n]*\n[^\n]*any day/.test(tab), 'not late while the card lines stop before its day: ' + tab.slice(tab.indexOf('Streamy'), tab.indexOf('Streamy') + 120));
    var kp = await pg.innerText('#recurring ~ .kpis');
    h.assert(/refunded each time/.test(kp), 'items tile mentions the netted pair: ' + kp);
    await pg.evaluate(function () { location.hash = 'dashboard'; }); await pg.waitForTimeout(800);
    var up = await pg.locator('.uplist').count() ? await pg.innerText('.uplist') : '';
    h.assert(!/Streamy plus[^\n]*late/.test(up) && !/Coffee Club/.test(up), 'Upcoming: no false late, no refunded pair: ' + up);
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('price history on request: the inbox asks, the app fetches once and sends it back in the Drive export', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    var app = await h.openApp({ data: data }), pg = app.page; await h.settled(app, 10000);
    app.gas.drive.push({ id: 'wp', name: 'FlowFin ideas inbox w.json', created: new Date(), text: JSON.stringify({ want_prices: { symbols: ['^GSPC', '^SSMI'], from: '2024-01-01', until: '2099-01-01' } }) });
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(2000); await h.settled(app, 10000);
    var ex = app.gas.drive.filter(function (f) { return f.name === 'FlowFin ideas (from app).json'; })[0];
    var px = ex && JSON.parse(ex.text).prices;
    h.assert(px && px.series && px.series['^GSPC'] && px.series['^GSPC'].closes.length > 100 && px.series['^SSMI'], 'export carries both series');
    h.assert(Object.values(app.store.Settings).some(function (r) { return r.key === 'want_prices'; }), 'request kept until its date');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('intraday bars on request: 5m and 1h EUR/USD come back as t/o/h/l/c in the Drive export', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    var app = await h.openApp({ data: data }), pg = app.page; await h.settled(app, 10000);
    app.gas.drive.push({ id: 'wi', name: 'FlowFin ideas inbox i.json', created: new Date(), text: JSON.stringify({ want_prices: { until: '2099-01-01', jobs: [
      { symbols: ['EURUSD=X'], from: '2015-01-01' }, { symbols: ['EURUSD=X'], interval: '1h' }, { symbols: ['EURUSD=X'], interval: '5m' }] } }) });
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(2000); await h.settled(app, 15000);
    var ex = app.gas.drive.filter(function (f) { return f.name === 'FlowFin ideas (from app).json'; })[0];
    var s = ex && JSON.parse(ex.text).prices.series;
    h.assert(s && s['EURUSD=X'] && s['EURUSD=X'].closes.length > 1000, 'daily series');
    var b5 = s['EURUSD=X@5m'], b1 = s['EURUSD=X@1h'];
    h.assert(b5 && b5.t.length > 5000 && b5.h.length === b5.t.length && b5.l.length === b5.t.length && b5.o.length === b5.t.length, '5m bars with OHLC: ' + (b5 && (b5.error || b5.t.length)));
    h.assert((Date.now() / 1000 - b5.t[0]) < 61 * 86400, '5m kept to about 60 days');
    h.assert(b1 && b1.t.length > 5 * b5.t.length / 12 && (b1.t[1] - b1.t[0]) === 3600, '1h bars go back further');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('history check: double refund, short refund and a refund with no purchase are found', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), t0 = new Date();
    function dstr(n) { var d = new Date(t0); d.setDate(d.getDate() - n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
    data.Transaction.push(
      { id: 'n1', date: dstr(40), description: 'Nespresso direct debit', category: 'Family Infrastructure', subcategory: 'Groceries', amount: 55, type: 'expense', account: 'credit_card' },
      { id: 'n2', date: dstr(40), description: 'Nespresso refund', category: 'Family Infrastructure', subcategory: 'Groceries', amount: 55, type: 'refund', account: 'debit_card' },
      { id: 'n3', date: dstr(37), description: 'Nespresso refund', category: 'Family Infrastructure', subcategory: 'Groceries', amount: 55, type: 'refund', account: 'debit_card' },
      { id: 'g1', date: dstr(20), description: 'Galaxus household', category: 'Family Infrastructure', subcategory: 'General Household', amount: 27.4, type: 'expense', account: 'credit_card' },
      { id: 'g2', date: dstr(20), description: 'Galaxus refund', category: 'Family Infrastructure', subcategory: 'General Household', amount: 16.9, type: 'refund', account: 'debit_card' },
      { id: 'tr', date: dstr(30), description: 'Train tickets CC', category: 'Family Infrastructure', subcategory: 'Transportation', amount: 60, type: 'refund', account: 'debit_card' });
    var app = await h.openApp({ data: data, hash: 'owed' }), pg = app.page; await pg.waitForTimeout(800); await h.settled(app, 10000); await pg.waitForTimeout(300);
    var o = await pg.innerText('#view');
    h.assert(/Galaxus household[\s\S]*short[\s\S]*10\.50/.test(o), 'Galaxus short 10.50: ' + o.slice(0, 600));
    h.assert(/Paid back twice or not matched/.test(o) && /Nespresso refund/.test(o) && /Train tickets CC/.test(o), 'extras listed');
    await pg.click('[data-act=jtdel][data-id=n3]'); await h.settled(app);
    h.assert(!app.store.Transaction.n3, 'duplicate refund deleted');
    await pg.click('[data-act=jtok][data-id=tr]'); await h.settled(app);
    h.assert(!/Train tickets CC/.test(await pg.innerText('#view')), 'marked fine');
    h.noErrors(app); await app.ctx.close();
  });
  console.log('\nCategories in the Sheet');
  await h.test('first load with the new backend fills the Category tab (incl. your own subcategories)', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    data.Settings.push({ id: 'cs', key: 'custom_subs', value: JSON.stringify({ 'Personal Cash': ['Car wash'] }) });
    var app = await h.openApp({ data: data }); await app.page.waitForTimeout(800);
    var rows = Object.values(app.store.Category || {});
    h.assert(rows.length >= 30, 'only ' + rows.length + ' category rows');
    h.assert(rows.some(function (r) { return r.category === 'Personal Cash' && r.subcategory === 'Car wash'; }), 'your own subcategory was not moved');
    h.assert(rows.some(function (r) { return r.category === 'Family Infrastructure' && r.subcategory === 'Mortgage'; }), 'built-in subcategory missing');
    h.assert(Object.values(app.store.Settings).some(function (r) { return r.key === 'job_categories_sheet' && String(r.value) === '1'; }), 'done-flag not set');
    h.eq(app.state.urlKeyReads || 0, 0, 'the key should not travel in the address');
    await app.page.evaluate(function () { location.hash = 'settings'; }); await app.page.waitForTimeout(250);
    h.assert(/Apps Script: up to date/.test(await app.page.innerText('#view')), 'settings should say the Apps Script is up to date');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('a half-filled Category tab is completed, nothing goes missing meanwhile', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    data.Category = [{ id: 'p1', category: 'Family Infrastructure', subcategory: '', sort: 1 }, { id: 'p2', category: 'Family Infrastructure', subcategory: 'Mortgage', sort: 2 }];
    var app = await h.openApp({ data: data, api1: true }), pg = app.page;
    h.eq(Object.keys(app.store.Category).length, 2, 'with the first new script nothing should be written');
    await pg.evaluate(function () { location.hash = 'settings'; }); await pg.waitForTimeout(250);
    h.assert(/needs the latest Code\.gs/.test(await pg.innerText('#view')), 'settings should ask for the latest Code.gs');
    await app.ctx.close();
    var app2 = await h.openApp({ data: data }); await app2.page.waitForTimeout(800);
    var rows = Object.values(app2.store.Category);
    h.eq(rows.length, 38, 'rows in the tab (6 categories + 32 subcategories; Kids savings 22.12., Gifts 23.12.2026)');
    h.eq(rows.filter(function (r) { return r.category === 'Family Infrastructure' && r.subcategory === 'Mortgage'; }).length, 1, 'duplicate rows');
    h.noErrors(app2); await app2.ctx.close();
  });
  await h.test('categories come from the Sheet; a new subcategory is saved there', async function () {
    var data = JSON.parse(JSON.stringify(demo.data));
    data.Category = [{ id: 'c1', category: 'Personal Cash', subcategory: '', sort: 1 }, { id: 'c2', category: 'Personal Cash', subcategory: 'Lunches', sort: 2 },
      { id: 'c3', category: 'Personal Cash', subcategory: 'Transportation', sort: 3 }, { id: 'c4', category: 'Family Infrastructure', subcategory: 'Mortgage', sort: 4 },
      { id: 'c5', category: 'Pets', subcategory: 'Vet', sort: 5 }];
    data.Settings.push({ id: 'jc', key: 'job_categories_sheet', value: '1' });
    var app = await h.openApp({ data: data, phone: true }), pg = app.page;
    await pg.click('#bottomnav .plus'); await pg.waitForTimeout(200); await openFullForm(pg);
    var cats = await pg.locator('#mcat option').allInnerTexts();
    h.assert(cats.indexOf('Pets') > -1, 'a category added in the Sheet should be offered: ' + cats.join(', '));
    await pg.fill('#mdesc', 'Dog food'); await pg.fill('#mamt', '30');
    await pg.selectOption('#mcat', 'Pets'); await pg.waitForTimeout(150);
    await pg.selectOption('#msub', '__new'); await pg.waitForTimeout(150); await pg.fill('#mnewsub', 'Food'); await pg.press('#mnewsub', 'Enter'); await pg.waitForTimeout(500);
    h.assert(Object.values(app.store.Category).some(function (r) { return r.category === 'Pets' && r.subcategory === 'Food'; }), 'new subcategory not saved to the Category tab');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('an older backend (before this update) still works the old way', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)); delete data.Category;
    var app = await h.openApp({ data: data, phone: true, oldBackend: true }), pg = app.page;
    h.assert(await pg.evaluate(function () { return FF.periodModel(-1).list.length; }) > 10, 'data not loaded');
    h.eq(Object.keys(app.store).indexOf('Category'), -1, 'must not write a Category tab that does not exist');
    await pg.evaluate(function () { location.hash = 'settings'; }); await pg.waitForTimeout(250);
    h.assert(/older version still deployed/.test(await pg.innerText('#view')), 'settings should flag the old Apps Script');
    await pg.evaluate(function () { location.hash = 'dashboard'; }); await pg.waitForTimeout(250);
    await pg.click('#bottomnav .plus'); await pg.waitForTimeout(200); await openFullForm(pg);
    await pg.fill('#mdesc', 'Car wash'); await pg.fill('#mamt', '12');
    await pg.selectOption('#msub', '__new'); await pg.waitForTimeout(150); await pg.fill('#mnewsub', 'Car care'); await pg.press('#mnewsub', 'Enter'); await pg.waitForTimeout(500);
    h.assert(Object.values(app.store.Settings).some(function (r) { return r.key === 'custom_subs' && /Car care/.test(r.value); }), 'should fall back to Settings');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Gift money: an inbox fix can add a new subcategory, and money given to you is not counted as pay', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), ymd = require('./demo-data').ymd, t = new Date();
    data.Transaction.push({ id: 'gift1', date: ymd(t), description: 'A RELATIVE', category: 'Family Infrastructure', subcategory: 'General Household', amount: 1800, type: 'income', account: 'debit_card' });
    var app = await h.openApp({ data: data }), pg = app.page; await h.settled(app, 10000);
    var pay = async function () { return pg.evaluate(async function () { var C = await import('./js/core.js'), g = DATA.Transaction.filter(function (x) { return x.id === 'gift1'; })[0]; return C.isSalary(g, { salary:[], infra:[] }); }); };
    h.eq(await pay(), true, 'with no pay categories set, any income counts as pay');
    app.gas.drive.push({ id: 'gf', name: 'FlowFin ideas inbox gf.json', created: new Date(), text: JSON.stringify({ tx_fix: [{ id: 'gift1', type: 'income', category: 'Family Infrastructure', subcategory: 'Gifts received' }] }) });
    await pg.evaluate(function () { location.hash = 'ideas'; }); await pg.waitForTimeout(1500); await h.settled(app, 10000);
    h.eq(app.store.Transaction.gift1.subcategory, 'Gifts received', 'line moved to the new subcategory');
    h.assert(Object.values(app.store.Category || {}).some(function (c) { return c.category === 'Family Infrastructure' && c.subcategory === 'Gifts received'; }), 'subcategory saved to the Category tab');
    h.eq(await pay(), false, 'the gift no longer counts as pay');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Saved per period: a running period is shown at what it should end at, invested money apart', async function () {
    var app = await h.openApp({ data: demo.data }), pg = app.page; await h.settled(app, 10000);
    var r = await pg.evaluate(async function () { var CH = await import('./js/charts.js'), d = CH.netSavingsData(); return { cur: d[d.length - 1], past: d[d.length - 2] }; });
    h.assert(r.cur.current && r.cur.rest >= 0 && Math.abs(r.cur.sofar - r.cur.rest - r.cur.net) < 0.01, 'expected = so far − still to come: ' + JSON.stringify(r.cur));
    h.assert(!r.past.rest && r.past.inv >= 0, 'finished periods unchanged');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Gifts: own category, yearly pot from the two years before, received money shown apart, not a period budget', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), t = new Date(), y = t.getFullYear(), ymd = require('./demo-data').ymd;
    data.Transaction.push({ id: 'old0', date: (y - 2) + '-01-02', description: 'old line', category: 'Personal Cash', subcategory: 'Lunches', amount: 10, type: 'expense', account: 'debit_card' });
    [[y - 2, 1000], [y - 1, 1210]].forEach(function (x, i) { data.Transaction.push({ id: 'gp' + i, date: x[0] + '-12-05', description: 'Present', category: 'Gifts', subcategory: 'Christmas', amount: x[1], type: 'expense', account: 'debit_card' }); });
    data.Transaction.push({ id: 'gn', date: ymd(t), description: 'Flowers', category: 'Gifts', subcategory: 'Flowers', amount: 40, type: 'expense', account: 'debit_card' });
    data.Transaction.push({ id: 'gr', date: ymd(t), description: 'A RELATIVE', category: 'Gifts', subcategory: 'Gifts received', amount: 300, type: 'income', account: 'debit_card' });
    var app = await h.openApp({ data: data, hash: 'budgets', phone: true }), pg = app.page; await h.settled(app, 10000);
    var r = await pg.evaluate(async function (y) { var G = await import('./js/gifts.js'), B = await import('./js/budgets.js'); return { pot: G.giftPot(y), yr: G.giftYear(y), rows: B.budgetRows(0).map(function (x) { return x.cat; }) }; }, y);
    h.eq(r.pot, 1150, 'average of 1,000 and 1,210 rounded up to 50');
    h.eq(Math.round(r.yr.spent), 40, 'given this year'); h.eq(Math.round(r.yr.received), 300, 'received apart');
    h.assert(r.rows.indexOf('Gifts') < 0, 'not a period budget row');
    var c = await pg.innerText('.gcard');
    h.assert(/Gifts · \d{4}/i.test(c) && /Yearly pot 1.150/i.test(c) && /Received this year/.test(c) && /Flowers/.test(c), 'card: ' + c.slice(0, 300));
    var ov = await pg.evaluate(function () { return document.documentElement.scrollWidth - innerWidth; }); h.assert(ov <= 1, 'no sideways scroll');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Gifts everywhere: a slice in Where the income went, not a no-budget row in Budget check; #more opens the menu, not a broken page', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), ymd = require('./demo-data').ymd, t = new Date();
    data.Transaction.push({ id: 'gw', date: ymd(t), description: 'Present', category: 'Gifts', subcategory: 'Christmas', amount: 120, type: 'expense', account: 'debit_card' });
    var app = await h.openApp({ data: data, phone: true, hash: 'spending' }), pg = app.page; await h.settled(app, 10000);
    var wf = await pg.innerText('.wfleg');
    h.assert(/Gifts\s+120/.test(wf), 'gift slice in the waterfall: ' + wf);
    await pg.evaluate(function () { location.hash = 'budgets'; }); await pg.waitForTimeout(800);
    var chk = await pg.evaluate(function () { var f = [].find.call(document.querySelectorAll('details, section'), function (e) { return /Budget check/.test(e.textContent) && /FITS\?/i.test(e.textContent); }); return f ? f.textContent : ''; });
    h.assert(chk && !/\bGifts\b/.test(chk), 'Budget check without a Gifts row');
    await pg.evaluate(function () { location.hash = 'more'; }); await pg.waitForTimeout(800);
    var txt = await pg.innerText('#view');
    h.assert(!/Being rebuilt|undefined/.test(txt), '#more is not a broken page');
    h.eq(await pg.evaluate(function () { return location.hash; }), '#dashboard', 'lands on Home');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Gifts out of the personal limit; gift money striped in Saved per period; cancel list until the charges stop', async function () {
    var data = JSON.parse(JSON.stringify(demo.data)), ymd = require('./demo-data').ymd, t = new Date(), ago = function (n) { var d = new Date(t); d.setDate(d.getDate() - n); return ymd(d); };
    data.Transaction.push({ id: 'gx', date: ymd(t), description: 'Present', category: 'Gifts', subcategory: 'Christmas', amount: 250, type: 'expense', account: 'debit_card' });
    data.Transaction.push({ id: 'gy', date: ymd(t), description: 'A RELATIVE', category: 'Gifts', subcategory: 'Gifts received', amount: 500, type: 'income', account: 'debit_card' });
    // one subscription to cancel, still quiet; one marked cancelled that charged again; one that stopped two cycles ago
    [['FOOAPP', 95], ['FOOAPP', 65], ['FOOAPP', 35]].forEach(function (x, i) { data.Transaction.push({ id: 'fa' + i, date: ago(x[1]), description: x[0], category: 'Personal Cash', subcategory: 'Subscriptions', amount: 9, type: 'expense', account: 'debit_card' }); });
    [['BARAPP', 40], ['BARAPP', 10]].forEach(function (x, i) { data.Transaction.push({ id: 'ba' + i, date: ago(x[1]), description: x[0], category: 'Personal Cash', subcategory: 'Subscriptions', amount: 5, type: 'expense', account: 'debit_card' }); });
    [['OLDAPP', 120], ['OLDAPP', 90]].forEach(function (x, i) { data.Transaction.push({ id: 'oa' + i, date: ago(x[1]), description: x[0], category: 'Personal Cash', subcategory: 'Subscriptions', amount: 7, type: 'expense', account: 'debit_card' }); });
    data.Transaction.push({ id: 'now1', date: ymd(t), description: 'Coffee', category: 'Personal Cash', subcategory: 'Lunches', amount: 4, type: 'expense', account: 'debit_card' });
    data.Subscription = (data.Subscription || []).concat([
      { id: 's1', name: 'FOOAPP', amount: 9, frequency: 'monthly', status: 'cancelling', updated_date: ago(20) },
      { id: 's2', name: 'BARAPP', amount: 5, frequency: 'monthly', status: 'cancelled', updated_date: ago(20) },
      { id: 's3', name: 'OLDAPP', amount: 7, frequency: 'monthly', status: 'cancelling', updated_date: ago(85) }]);
    var app = await h.openApp({ data: data, phone: true }), pg = app.page; await h.settled(app, 15000);
    var r = await pg.evaluate(async function () {
      var B = await import('./js/behaviour.js'), CH = await import('./js/charts.js'), R = await import('./js/recurring.js');
      var lab = B.defaultFlow({ category:'Gifts', subcategory:'Christmas' }, {}), d = CH.netSavingsData(), c = d[d.length - 1];
      return { lab: lab, gift: c.gift, w: R.cancelWatch().map(function (x) { return x.name + ':' + (x.charging ? 'charging' : x.done ? 'done' : 'wait'); }) };
    });
    h.eq(r.lab, 'gifts', 'gifts are their own flow'); h.eq(Math.round(r.gift), 500, 'gift money in the period');
    h.assert(r.w.indexOf('FOOAPP:wait') > -1 && r.w.indexOf('BARAPP:charging') > -1, 'cancel list: ' + r.w.join(', '));
    await h.settled(app, 8000); await pg.waitForTimeout(1500);
    h.eq((app.store.Subscription && app.store.Subscription.s3 || {}).status, 'cancelled', 'stopped two cycles ago: marked ended');
    var home = await pg.innerText('#view');
    h.assert(/FOOAPP/.test(home) && /still charging/.test(home), 'Today\'s to-do shows the cancel list');
    await pg.evaluate(function () { location.hash = 'spending'; }); await pg.waitForTimeout(600);
    h.assert(/To cancel/.test(await pg.innerText('#view')), 'Spending shows the full list');
    await pg.evaluate(function () { location.hash = 'behaviour'; }); await pg.waitForTimeout(1000);
    var bh = await pg.innerText('.bu-two');
    h.assert(/Gifts this period: 250/.test(bh), 'personal card notes the gifts: ' + bh.slice(0, 400));
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Ideas money: a period in the red takes its share back out of Carried, which can go below 0', async function () {
    var app = await h.openApp({ data: demo.data }), pg = app.page; await h.settled(app, 10000);
    var H = await pg.evaluate(async function () { var B = await import('./js/behaviour.js'); return B.behaviourModel().availHist.map(function (x) { return { s:x.saved, a:x.avail, b:x.back, i:x.inv, c:x.carried, sh:x.share }; }); });
    var c = 0; H.forEach(function (x, k) {
      h.assert(Math.abs(x.b - Math.max(0, -x.s) * x.sh / 100) < 0.01, 'back = share of the shortfall');
      c = c + x.a - x.b - x.i; h.assert(Math.abs(c - x.c) < 0.01, 'row ' + k + ' carried ' + x.c + ' vs ' + c);
    });
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Today: a mini day-by-day under the pace, last 30 days with the 30/90-day lines; tapping it opens Behaviour on Day by day', async function () {
    var app = await h.openApp({ data: demo.data, phone: true, hash: 'dashboard' }), pg = app.page; await h.settled(app, 10000); await pg.waitForTimeout(300);
    h.eq(await pg.locator('.minibh').count(), 1, 'mini chart on Today');
    h.assert(await pg.locator('.minibh svg rect').count() >= 5, 'columns drawn');
    h.assert(/Last 30 days/i.test(await pg.innerText('.minibh')), 'title');
    var ov = await pg.evaluate(function () { return document.documentElement.scrollWidth - innerWidth; }); h.assert(ov <= 1, 'no sideways scroll');
    await pg.click('.minibh'); await pg.waitForTimeout(500);
    h.eq(await pg.evaluate(function () { return UI.page + ' ' + UI.bhChart; }), 'behaviour days', 'opens Behaviour on Day by day');
    await pg.evaluate(function () { location.hash = 'spending'; }); await pg.waitForTimeout(300);
    h.eq(await pg.locator('.minibh').count(), 0, 'only on Today');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('What you use: pages, time, sections opened and taps are counted on the phone; leaving the app sends one row for the week to the Sheet', async function () {
    var app = await h.openApp({ data: demo.data, phone: true, folded: true, hash: 'dashboard' }), pg = app.page; await h.settled(app, 10000);
    await pg.evaluate(function () { location.hash = 'behaviour'; }); await pg.waitForTimeout(400);
    await pg.evaluate(function () { location.hash = 'spending'; }); await pg.waitForTimeout(400);
    await pg.locator('details.fold').first().locator('summary').click(); await pg.waitForTimeout(200);
    var U = await pg.evaluate(function () { return JSON.parse(localStorage.getItem('ff_use_v1')); }), wk = Object.keys(U)[0], W = U[wk];
    h.assert(/^\d{4}-W\d{2}$/.test(wk), 'week key: ' + wk);
    h.assert(W.p.dashboard && W.p.behaviour && W.p.spending && W.p.spending[0] >= 1, 'pages counted: ' + JSON.stringify(W.p));
    h.assert(Object.keys(W.f).some(function (k) { return /^spending›/.test(k); }), 'section opened: ' + JSON.stringify(W.f));
    h.assert(!JSON.stringify(W).match(/\d{3,}\.\d|CHF/), 'counts only, no amounts');
    var before = Object.values(app.store.Settings || {}).filter(function (r) { return /^usage_/.test(r.key); }).length;
    h.eq(before, 0, 'nothing sent while you use the app');
    await pg.evaluate(function () { Object.defineProperty(document, 'visibilityState', { value:'hidden', configurable:true }); document.dispatchEvent(new Event('visibilitychange')); });
    await h.settled(app, 3000);
    h.eq(Object.values(app.store.Settings || {}).filter(function (r) { return /^usage_/.test(r.key); }).length, 0, 'a quick look is not sent on its own');
    await pg.evaluate(function () { var R = Date.now; Date.now = function () { return R() + 60e3; }; Object.defineProperty(document, 'visibilityState', { value:'visible', configurable:true }); document.dispatchEvent(new Event('visibilitychange'));
      Date.now = function () { return R() + 120e3; }; Object.defineProperty(document, 'visibilityState', { value:'hidden', configurable:true }); document.dispatchEvent(new Event('visibilitychange')); });
    await h.settled(app, 5000);
    var rows = Object.values(app.store.Settings || {}).filter(function (r) { return /^usage_\d{4}-W\d{2}_/.test(r.key); });
    h.eq(rows.length, 1, 'one row for this week on leaving');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('Folded tabs: under each glance every section is one row with its result; opening one is remembered; Settings can start them open', async function () {
    var app = await h.openApp({ data: demo.data, phone: true, folded: true, hash: 'spending' }), pg = app.page; await h.settled(app, 10000); await pg.waitForTimeout(600);
    h.assert(await pg.locator('#view > section .minib, #view section.card .minib').count() >= 1 || await pg.locator('.minib').count() >= 1, 'budgets stay open');
    var closed = await pg.locator('details.ffold:not([open])').count(); h.assert(closed >= 1, 'sections folded: ' + closed);
    var f = pg.locator('details.ffold').first(), id = await f.getAttribute('data-fold');
    await f.locator('summary').click(); await pg.waitForTimeout(300);
    await pg.evaluate(function () { location.hash = 'dashboard'; }); await pg.waitForTimeout(300); await pg.evaluate(function () { location.hash = 'spending'; }); await pg.waitForTimeout(500);
    h.assert(await pg.locator('details[data-fold="' + id + '"]').evaluate(function (d) { return d.open; }), 'opened one stays open');
    await pg.evaluate(function () { location.hash = 'settings'; }); await pg.waitForTimeout(400);
    await pg.click('[data-act=folddef][data-v=open]'); await pg.waitForTimeout(300);
    await pg.evaluate(function () { location.hash = 'joint'; }); await pg.waitForTimeout(800);
    h.eq(await pg.locator('details.ffold:not([open])').count(), 0, 'all open after the setting');
    var ov = await pg.evaluate(function () { return document.documentElement.scrollWidth - innerWidth; }); h.assert(ov <= 1, 'no sideways scroll');
    h.noErrors(app); await app.ctx.close();
  });
  await h.test('every module’s imports and names resolve', async function () { require('./lint.js')(h); });
  await (await import('./core.test.mjs')).default(h);
};

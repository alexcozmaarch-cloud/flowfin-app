// ─── Tax return pack (approved 8.12.2026, mockup "FlowFin Three More" #2) ───
// Everything a Zürich return asks that FlowFin already knows, from the joint and personal account histories, the card
// statements, your 3a entries and the Wealth accounts; with the gaps marked. Amounts are the account lines as categorised
// on the Joint account page, so a line moved there moves here too. Nothing is sent anywhere.
import { chf0, esc, fmtCHF, pd, today, toast, ymd } from './core.js';
import { setting } from './transactions.js';
import { saveSetting } from './settings.js';
import { jointAcctModel, withAcct } from './jointacct.js';
import { threeA } from './behaviour.js';
import { accounts, isLiab, snapsByEntry, wealthOn, wealthNow } from './wealth.js';
import { trades } from './holdings.js';

// deduction limits per child (tax office pages; the 2025 figures until the 2026 ones are out)
var LIMITS = { childcare:{ zh:25000, fed:25800, of:2025, src:'ESTV, Drittbetreuungskosten' } };
var DOCS = [['bank', 'Year-end statements and interest certificates (UBS, all accounts)'], ['3a', 'Pillar 3a certificate (finpension)'], ['salary', 'Salary statements (both of you)'],
  ['brokers', 'Tax statements from Swissquote, Yuh, finpension Invest (Revolut has none: list it yourself)'], ['mortgage', 'Mortgage interest statement'], ['childcare', 'Childcare invoices or the annual statement (globegarden)'],
  ['health', 'Health insurance premium statements'], ['pension', 'Pension fund buy-ins, if any']];

function taxYear() { var t = today(); return t.getMonth() >= 9 ? t.getFullYear() : t.getFullYear() - 1; }   // October on: this year; until September: last year's return
function linesOf(acct, year, pick) {
  var M = withAcct(acct, function () { return jointAcctModel(); }), y = String(year);
  return M.L.filter(function (x) { return String(x.r.date).slice(0, 4) === y && pick(x); }).map(function (x) {
    return { d:String(x.r.date).slice(0, 10), n:x.r.description || '', a:-x.a, acct:acct, card:!!x.cc };
  });
}
function both(year, pick) { return linesOf('joint', year, pick).concat(linesOf('personal', year, pick)).sort(function (a, b) { return a.d < b.d ? -1 : 1; }); }
function sumOf(L) { return L.reduce(function (s, x) { return s + x.a; }, 0); }
function closing(acct, year) {   // the last statement balance in the year
  var M = withAcct(acct, function () { return jointAcctModel(); }), y = String(year), row = null;
  M.L.forEach(function (x) { if (x.cc || x.r.balance === '' || x.r.balance === null || x.r.balance === undefined) return; var d = String(x.r.date).slice(0, 10); if (d.slice(0, 4) === y && (!row || d >= row.d)) row = { d:d, v:+x.r.balance }; });
  return row;
}
function model(year) {
  var I = [], end = year + '-12-31', late = year + '-12-20';
  // 1 · balances on 31 December
  var bal = ['joint', 'personal'].map(function (a) { var c = closing(a, year); return { n:a === 'joint' ? 'Joint account' : 'Your account', c:c }; });
  var by = snapsByEntry(), yearOver = ymd(today()) > end, W = yearOver ? wealthOn(end, by) : wealthNow(), other = accounts().filter(function (e) { return W.per[e.id]; }).map(function (e) { return { n:e.name, v:W.per[e.id], liab:isLiab(e) }; });
  var balOk = bal.every(function (b) { return b.c && b.c.d >= late; });
  I.push({ k:'bal', n:'Bank balances on 31 December', amt:bal.filter(function (b) { return b.c; }).length ? bal.map(function (b) { return b.n.split(' ')[0] + ' ' + (b.c ? chf0(b.c.v) : '—'); }).join(' · ') : 'from statements',
    from:bal.map(function (b) { return b.c ? b.n + ' to ' + b.c.d.slice(8, 10) + '.' + b.c.d.slice(5, 7) + '.' : b.n + ': no statement'; }).join(', '), st:balOk ? 'ready' : 'wait', stT:balOk ? '' : 'needs the December statements' });
  I.push({ k:'wealth', n:'Other accounts and debts on 31 December (Wealth)', amt:other.length ? chf0(other.filter(function (o) { return !o.liab; }).reduce(function (s, o) { return s + o.v; }, 0)) + (other.some(function (o) { return o.liab; }) ? ' · debts ' + chf0(-other.filter(function (o) { return o.liab; }).reduce(function (s, o) { return s + o.v; }, 0)) : '') : '—',
    from:other.length + (yearOver ? ' accounts, last value on or before 31.12.' : ' accounts, today’s values until the year ends'), st:other.length ? 'ready' : 'fill', stT:'check against the year-end statements', list:other.map(function (o) { return { d:'', n:o.n, a:o.v }; }) });
  // 2 · pillar 3a
  var ta = threeA(year);
  I.push({ k:'3a', n:'Pillar 3a paid in ' + year, amt:chf0(ta.paid) + ' of ' + chf0(ta.max), from:'your 3a entries' + (ta.marked ? ' + marked paid' : ''), st:ta.paid > 0 ? 'ready' : 'fill', stT:ta.paid >= ta.max ? 'the maximum' : ta.paid > 0 ? '' : 'none recorded' });
  // 3 · childcare
  var kids = both(year, function (x) { return x.s === 'Daycare' || x.s === 'Classes'; }), kt = sumOf(kids), L = LIMITS.childcare;
  I.push({ k:'child', n:'Childcare (daycare' + (kids.length ? ', ' + kids.length + ' payments' : '') + ')', amt:chf0(kt), from:'account lines in Kids › Daycare / Classes', st:kids.length ? 'ready' : 'none',
    stT:kids.length ? 'limit per child ' + chf0(L.zh) + ' Zürich · ' + chf0(L.fed) + ' federal (' + L.of + ' figures)' + (kt > L.zh ? ' · above the Zürich limit' : '') : '', list:kids });
  // 4 · health insurance premiums
  var hi = both(year, function (x) { return x.s === 'Health insurance'; });
  I.push({ k:'hins', n:'Health insurance premiums', amt:chf0(sumOf(hi)), from:hi.length + ' payments', st:hi.length ? 'ready' : 'none', stT:'counted in the insurance deduction, which has its own cap', list:hi });
  // 5 · health costs paid yourself
  var hc = both(year, function (x) { return x.g === 'Health' && x.s !== 'Health insurance'; });
  I.push({ k:'hcost', n:'Health costs you paid yourself', amt:chf0(sumOf(hc)), from:'doctors, dentist, pharmacy · both accounts and the card', st:hc.length ? 'ready' : 'none', stT:'only the part above 5% of net income counts', list:hc });
  // 6 · mortgage interest
  var mi = both(year, function (x) { return x.s === 'Mortgage interest'; });
  I.push({ k:'mort', n:'Mortgage interest', amt:chf0(sumOf(mi)), from:mi.length + ' payments', st:mi.length ? 'ready' : 'none', stT:'check against the bank’s interest statement', list:mi });
  // 7 · securities
  var tr = trades().filter(function (t) { return String(t.d).slice(0, 4) === String(year); });
  I.push({ k:'sec', n:'Securities list and dividends', amt:tr.length ? tr.length + ' trades and dividends' : '—', from:'Ideas › Tax year, plus each broker’s tax statement', st:'need', stT:'needs the brokers’ tax statements', link:'ideas' });
  // 8 · donations
  var don = both(year, function (x) { return /spende|donation|stiftung|unicef|rotes kreuz|croix-rouge|wwf|caritas|heks|médecins|msf|amnesty/i.test((x.r.description || '') + ' ' + (x.r.detail || '')) && x.a < 0; });
  I.push({ k:'don', n:'Donations (from CHF 100 a year)', amt:don.length ? chf0(sumOf(don)) : '—', from:'account lines naming a charity or foundation', st:don.length ? 'ready' : 'none', stT:don.length ? 'keep the receipts' : '', list:don });
  // 9 · not tracked
  I.push({ k:'work', n:'Commuting, meals away from home, work costs', amt:'—', from:'not tracked in FlowFin', st:'fill', stT:'' });
  return { year:year, items:I, ready:I.filter(function (x) { return x.st === 'ready'; }).length };
}
var ST = { ready:['READY', 'pos'], wait:['WAITS', 'mu'], need:['NEEDS TAX STATEMENTS', 'neg'], fill:['YOU FILL IN', 'neg'], none:['NONE FOUND', 'mu'] };
function docsDone(year) { try { return JSON.parse(setting('taxdocs_' + year, '') || '{}'); } catch (e) { return {}; } }

function taxPackHTML() {
  var year = taxYear(), M = model(year), open = UI.taxOpen || '', D = docsDone(year), nd = DOCS.filter(function (d) { return D[d[0]]; }).length;
  var rows = M.items.map(function (x) {
    var s = ST[x.st] || ST.none, can = x.list && x.list.length;
    return '<tr' + (open === x.k ? ' class="on"' : '') + '><td>' + (can ? '<button class="linkbtn" data-act="taxopen" data-v="' + x.k + '" aria-expanded="' + (open === x.k) + '">' + esc(x.n) + '</button>' : x.link ? '<button class="linkbtn" data-act="taxideas">' + esc(x.n) + '</button>' : esc(x.n)) + '</td>' +
      '<td class="num r">' + esc(x.amt) + '</td><td class="soon">' + esc(x.from) + '</td><td><span class="tx-st ' + s[1] + '">' + s[0] + '</span>' + (x.stT ? ' <span class="soon">' + esc(x.stT) + '</span>' : '') + '</td></tr>' +
      (open === x.k && can ? '<tr class="tx-lines"><td colspan="4"><div class="tablewrap"><table>' + x.list.map(function (l) {
        return '<tr><td class="num">' + esc(l.d ? l.d.slice(8, 10) + '.' + l.d.slice(5, 7) + '.' : '') + '</td><td>' + esc(l.n) + (l.acct ? ' <span class="soon">' + (l.card ? 'card' : l.acct) + '</span>' : '') + '</td><td class="num r">' + fmtCHF.format(l.a) + '</td></tr>'; }).join('') +
        '</table></div><button class="btn" data-act="taxcopy" data-v="' + x.k + '">Copy this list</button></td></tr>' : '');
  }).join('');
  var docs = DOCS.map(function (d) { return '<label class="tx-doc"><input type="checkbox" data-act="taxdoc" data-v="' + d[0] + '"' + (D[d[0]] ? ' checked' : '') + '> ' + esc(d[1]) + '</label>'; }).join('');
  return '<section class="card tx-pack" id="taxpack"><h3>Tax return ' + year + ' · canton Zürich<span class="r">' + M.ready + ' of ' + M.items.length + ' ready · due 31 Mar ' + (year + 1) + '</span></h3>' +
    '<p class="soon">What the return asks that FlowFin already knows. Tap a line for the payments behind it; copy them for the attachments. Amounts follow the categories on the Joint account page.</p>' +
    '<div class="tablewrap"><table class="tx-t"><tr><th>Item</th><th class="r">Amount</th><th>From</th><th>Status</th></tr>' + rows + '</table></div>' +
    '<h4>Documents to collect · ' + nd + ' of ' + DOCS.length + '</h4><div class="tx-docs">' + docs + '</div>' +
    '<p class="soon">Limits are checked against the tax office’s pages when the ' + year + ' figures are published. FlowFin doesn’t fill in or send the return.</p></section>';
}
function taxPackList(k) {
  var x = model(taxYear()).items.filter(function (i) { return i.k === k; })[0]; if (!x || !x.list) return '';
  return ['Date\tWhat\tCHF'].concat(x.list.map(function (l) { return [l.d, l.n, (Math.round(l.a * 100) / 100).toFixed(2)].join('\t'); })).join('\n');
}
function taxDocToggle(k) { var y = taxYear(), D = docsDone(y); if (D[k]) delete D[k]; else D[k] = ymd(today()); return saveSetting('taxdocs_' + y, JSON.stringify(D)); }

export { taxPackHTML, taxPackList, taxDocToggle, taxYear, model as taxPackModel };

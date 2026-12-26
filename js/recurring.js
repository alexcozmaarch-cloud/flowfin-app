// FlowFin · Recurring items: detector and page.
// Shared settings and state (DATA, UI, _cache, CATEGORIES …) are globals from js/config.js.
import { budgetMapFor, nextBudget } from './budgets.js';
import { addDays, daysBetween, esc, pd, periodAt, periodModel, today, txs, ymd } from './core.js';
import { creditCardModel, kpi, periodDay, sumBy, sw, sw0 } from './dashboard.js';
import { catIco, ico, opt, setting } from './transactions.js';
import { saveRow } from './api.js';

// ─── Recurring items (detector ported from Base44, plus income and an "active" check) ─
var INTERVALS = [
  { label:'weekly', days:7, tol:3, months:0, perYear:52 },
  { label:'monthly', days:30, tol:7, months:1, perYear:12 },
  { label:'quarterly', days:91, tol:14, months:3, perYear:4 },
  { label:'yearly', days:365, tol:30, months:12, perYear:1 }
];
function normDesc(d) { return String(d || '').toLowerCase().replace(/\d{4,}/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim(); }
function median(a) { var s = a.slice().sort(function (x, y) { return x - y; }), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
function addMonthsKeepDay(d, n) { var x = new Date(d.getFullYear(), d.getMonth() + n, 1), last = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate(); x.setDate(Math.min(d.getDate(), last)); return x; }
function nextAfter(lastDate, iv) { return iv.months ? addMonthsKeepDay(lastDate, iv.months) : addDays(lastDate, iv.days); }
// the newest imported line per account: a card charge expected on the 16th isn't late while the card's
// lines only reach the 16th (statements come in a few days behind) (18.12.2026)
function importedTo() {
  var t = today(), m = {};
  txs().forEach(function (tx) { if (!tx.date || pd(tx.date) > t) return; var a = tx.account || ''; if (!m[a] || tx.date > m[a]) m[a] = tx.date; });
  return m;
}
function detectRecurring() {
  var t = today(), groups = {}, upTo = importedTo();
  txs().forEach(function (tx) {
    if (!tx.date || !tx.description || pd(tx.date) > t) return;           // scheduled entries are shown separately
    if (tx.category === 'Collectibles') return;                           // purchases, not commitments
    var nd = normDesc(tx.description); if (!nd) return;
    var k = nd + '|' + tx.type; (groups[k] = groups[k] || []).push(tx);
  });
  function patternOf(grp) {
    grp.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    var gaps = []; for (var i = 1; i < grp.length; i++) gaps.push(daysBetween(pd(grp[i - 1].date), pd(grp[i].date)));
    var med = median(gaps), iv = INTERVALS.filter(function (v) { return Math.abs(med - v.days) <= v.tol; })[0];
    if (!iv) return null;
    var ok = gaps.filter(function (gp) { return Math.abs(gp - iv.days) <= iv.tol * 1.5; }).length / gaps.length;
    var need = iv.label === 'yearly' ? 2 : 3;
    if (grp.length < need || ok < 0.6) return null;
    // two charges a year apart are a pattern only for a subscription; two FedEx customs bills are not (18.12.2026)
    if (iv.label === 'yearly' && grp.length < 3 && grp[grp.length - 1].subcategory !== 'Subscriptions') return null;
    return { iv:iv, conf:ok >= 0.8 && grp.length >= 4 ? 'high' : 'medium' };
  }
  var out = [];
  Object.keys(groups).forEach(function (k) {
    var g = groups[k]; if (g.length < 2) return;
    // amounts within 25% (or CHF 2) of the group's median belong to the same item; one-off outliers are left out
    var medAmt = median(g.map(function (x) { return +x.amount || 0; }));
    var core = g.filter(function (x) { return Math.abs((+x.amount || 0) - medAmt) <= Math.max(medAmt * 0.25, 2); });
    var latestAll = g.slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; })[g.length - 1];
    var sets = [core];
    // a second price point (e.g. two Apple subscriptions) gets its own chance
    var rest = g.filter(function (x) { return core.indexOf(x) < 0; });
    if (rest.length >= 3) { var m2 = median(rest.map(function (x) { return +x.amount || 0; })); sets.push(rest.filter(function (x) { return Math.abs((+x.amount || 0) - m2) <= Math.max(m2 * 0.25, 2); })); }
    sets.forEach(function (grp) {
      if (grp.length < 2) return;
      var pat = patternOf(grp.slice()); if (!pat) return;
      grp.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
      var iv = pat.iv, last = grp[grp.length - 1], lastD = pd(last.date);
      if (daysBetween(lastD, t) > iv.days + iv.tol * 2) return;            // stopped: not seen for over one cycle
      var next = nextAfter(lastD, iv);
      // monthly: the usual day of the month (median of the last 6), not the last one's: one early payment
      // (December's salary on the 15th) no longer moves every later date (17.12.2026)
      if (iv.months === 1 && grp.length >= 4) {
        var uday = Math.round(median(grp.slice(-6).map(function (x) { return pd(x.date).getDate(); })));
        var lastOf = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
        next = new Date(next.getFullYear(), next.getMonth(), Math.min(uday, lastOf));
      }
      while (next < addDays(t, -iv.tol)) next = nextAfter(next, iv);
      var recent = grp.slice(-3), avg = sumBy(recent, function (x) { return +x.amount; }) / recent.length;
      // price watch: the newest charge with this description against the usual (median of the ones before it)
      // (a charge that belongs to another price point of the same name, e.g. a second Apple subscription, never counts)
      var own = median(grp.map(function (x) { return +x.amount || 0; }));
      var other = sets.some(function (s) { return s !== grp && s.length >= 2 && s.indexOf(latestAll) > -1; });
      var newest = !other && latestAll.date >= last.date && (+latestAll.amount || 0) >= own && (+latestAll.amount || 0) - own <= Math.max(own * 0.6, 5) ? latestAll : last;
      var prior = grp.filter(function (x) { return x !== newest; }).slice(-3), usual = prior.length ? median(prior.map(function (x) { return +x.amount || 0; })) : +newest.amount;   // the last 3 before it
      var covered = upTo[last.account || ''] && pd(upTo[last.account || '']) >= addDays(next, 2);
      out.push({ key:k + '|' + Math.round(avg), name:last.description.trim(), type:last.type, amount:Math.round(avg * 100) / 100, avg:Math.round(avg * 100) / 100, last:+last.amount, frequency:iv.label, perYear:iv.perYear,
        account:last.account, category:last.category, subcategory:last.subcategory || '', next:next, overdue:next < t && !!covered, waiting:next < t && !covered, importedTo:upTo[last.account || ''] || '', n:grp.length, conf:pat.conf, lastSeen:last.date,
        usual:Math.round(usual * 100) / 100, newest:newest, firstSeen:grp[0].date,
        // a price only counts as new if it was never charged before under this name (Apple alternates 3.00 and 3.95)
        newPrice:!g.some(function (x) { return x !== newest && x.date < newest.date && Math.abs((+x.amount || 0) - (+newest.amount || 0)) < 0.01; }) });
    });
  });
  return out.sort(function (a, b) { return a.next - b.next; });
}
function trackedFor(c) {
  return (DATA.Subscription || []).filter(function (s) { return normDesc(s.name) === normDesc(c.name); })[0] || null;
}
// today's price of a subscription: its newest charge, unless you set a price after that charge ("OK, new price"
// or an edit). The tracked amount alone went stale (Swisscom 101.67 vs 98.70 charged) (18.12.2026)
function priceOf(c, s) {
  var n = c.newest ? +c.newest.amount : null, set = s && +s.amount ? +s.amount : null;
  if (n === null) return set !== null ? set : c.amount;
  if (set !== null && s.updated_date && String(s.updated_date).slice(0, 10) > String(c.newest.date).slice(0, 10)) return set;
  return n;
}
function recurringItems() {
  // tracked subscriptions win over detected ones with the same name
  var det = detectRecurring(), items = det.map(function (c) {
    var s = trackedFor(c), o = Object.assign({}, c, { tracked:s, status:s ? s.status || 'active' : '' });
    if (c.subcategory === 'Subscriptions') o.amount = Math.round(priceOf(c, s) * 100) / 100;   // one price on the card, the table and the totals
    return o;
  });
  // a charge that is refunded every time (Nespresso direct debit + Nespresso refund, same amount, same rhythm) nets to nothing:
  // the refund row goes, the charge stays with a note and is left out of the totals (18.12.2026)
  items.slice().forEach(function (r) {
    if (r.type !== 'refund') return;
    var w = normDesc(r.name).split(' ')[0];
    var m = items.filter(function (x) { return x.type === 'expense' && x.frequency === r.frequency && normDesc(x.name).split(' ')[0] === w && Math.abs(x.amount - r.amount) <= Math.max(0.01 * x.amount, 0.05); })[0];
    if (!m) return;
    m.refunded = r; items.splice(items.indexOf(r), 1);
  });
  (DATA.Subscription || []).forEach(function (s) {
    if (det.some(function (c) { return normDesc(c.name) === normDesc(s.name); })) return;
    var iv = INTERVALS.filter(function (v) { return v.label === s.frequency || (s.frequency === 'annual' && v.label === 'yearly'); })[0] || INTERVALS[1];
    items.push({ name:s.name, type:'expense', amount:+s.amount || 0, frequency:iv.label, perYear:iv.perYear, account:s.account, category:s.category, subcategory:s.subcategory,
      next:s.next_renewal ? pd(s.next_renewal) : null, n:0, conf:'tracked', tracked:s, status:s.status || 'active' });
  });
  return items;
}

// Upcoming until the period ends: scheduled entries, expected recurring items, and the card payment
function upcomingItems(m) {
  var t = today(), end = m.p.end, out = [];
  m.list.forEach(function (tx) { if (pd(tx.date) > t) out.push({ d:pd(tx.date), name:tx.description, amount:+tx.amount, inflow:tx.type === 'income' || tx.type === 'refund', kind:'scheduled' }); });
  recurringItems().forEach(function (r) {
    if (r.status && r.status !== 'active') return;
    if (!r.next || r.next > end || r.next < addDays(t, -7)) return;
    if (out.some(function (o) { return normDesc(o.name) === normDesc(r.name) && Math.abs(daysBetween(o.d, r.next)) < 7; })) return;
    var skip = 'skip_' + normDesc(r.name) + '_' + ymd(r.next);
    if (setting(skip, '')) return;                      // you said it won't come this time
    if (r.refunded) return;
    var late = !!r.overdue;
    out.push({ d:r.next, name:r.name, amount:r.amount, inflow:r.type === 'income' || r.type === 'refund', kind:late ? 'late · ' + daysBetween(r.next, t) + 'd' : 'expected', approx:true, late:late, r:r, skip:skip });
  });
  var cc = creditCardModel(periodModel(UI.periodOffset - 1));
  var payPrev = new Date(m.p.start.getFullYear(), m.p.start.getMonth(), 25);
  if (payPrev >= t && payPrev <= end && cc.net > 0) out.push({ d:payPrev, name:'Credit card invoice', amount:cc.net, kind:'card' });
  return out.sort(function (a, b) { return a.d - b.d; });
}
function upcomingHTML(m, limit) {
  UI.upLate = [];
  if (!m.isCurrent) return '';
  var u = upcomingItems(m), t = today();
  var sal = recurringItems().filter(function (r) { return r.type === 'income' && (!r.status || r.status === 'active') && r.next && r.next > m.p.end && (r.subcategory === 'Cash' || /salary/i.test(r.name)); })[0];
  if (!u.length && !sal) return '';
  var outSum = sumBy(u, function (x) { return x.inflow ? 0 : x.amount; }), all = u.length;
  if (limit && u.length > limit) {   // late ones always show; then the soonest
    var late = u.filter(function (x) { return x.late; }), rest = u.filter(function (x) { return !x.late; });
    u = late.concat(rest.slice(0, Math.max(0, limit - late.length)));
  }
  return '<section class="card"><h3>Upcoming<span class="r">' + (outSum ? 'CHF ' + sw0(outSum) + ' still to pay before ' + periodDay(m.p.end) : 'nothing more to pay before ' + periodDay(m.p.end)) + ' · <button class="navlink" data-nav="subscriptions">All recurring</button></span></h3><div class="uplist">' +
    u.map(function (x) {
      var i = x.late ? UI.upLate.push(x) - 1 : -1;
      var when = x.late ? 'expected ' + periodDay(x.d) + ', ' + daysBetween(x.d, t) + ' day' + (daysBetween(x.d, t) === 1 ? '' : 's') + ' late' : (x.kind === 'scheduled' ? 'scheduled ' : 'expected ') + periodDay(x.d);
      return '<div class="ur' + (x.late ? ' late' : '') + '">' + (x.r ? catIco(x.r.category, x.r.subcategory) : x.kind === 'card' ? ico('credit-card') : ico('calendar')) +
        '<span><b>' + esc(x.name) + '</b> <small>· ' + when + '</small>' +
        (x.late ? '<span class="uq"><button class="navlink" data-act="uppaid" data-i="' + i + '">' + (x.inflow ? 'Received' : 'Paid') + '</button><button class="navlink" data-act="upskip" data-i="' + i + '">Not this time</button></span>' : '') + '</span>' +
        '<span class="num ' + (x.inflow ? 'pos' : '') + '">' + (x.inflow ? '+' : '') + (x.approx ? '~' : '') + sw0(x.amount) + '</span></div>';
    }).join('') +
    (all > u.length ? '<div class="ur more"><span></span><span><button class="navlink" data-nav="subscriptions">' + (all - u.length) + ' more before ' + periodDay(m.p.end) + ' ›</button></span><span></span></div>' : '') +
    (sal ? '<div class="ur">' + ico('banknote') + '<span><b>' + esc(sal.name) + '</b> <small>· next period, about ' + periodDay(sal.next) + '</small></span><span class="num pos">+' + sw0(sal.amount) + '</span></div>' : '') +
    '</div></section>';
}

// ─── Recurring page ───────────────────────────────────────────────────────
function recurringBody() {
  var items = recurringItems(), active = items.filter(function (r) { return (!r.status || r.status === 'active') && !r.refunded; });
  var outY = sumBy(active, function (r) { return (r.type === 'income' || r.type === 'refund') ? 0 : r.amount * r.perYear; });
  var inY = sumBy(active, function (r) { return (r.type === 'income' || r.type === 'refund') ? r.amount * r.perYear : 0; });
  var subsY = sumBy(active, function (r) { return r.subcategory === 'Subscriptions' ? r.amount * r.perYear : 0; });
  var h = '<h2 class="sechead" id="recurring">Recurring</h2>' + subsWatchHTML();
  h += '<section class="kpis" style="grid-template-columns:repeat(4,minmax(0,1fr))">' +
    kpi('Recurring out', sw0(outY / 12), 'a month · ' + sw0(outY) + ' a year') +
    kpi('Recurring in', sw0(inY / 12), 'a month') +
    kpi('Subscriptions', sw0(subsY / 12), 'a month · ' + sw0(subsY) + ' a year') +
    kpi('Items', String(active.length), (function () { var off = items.filter(function (r) { return r.status && r.status !== 'active'; }).length, nets = items.filter(function (r) { return r.refunded && (!r.status || r.status === 'active'); }).length;
      return [off ? off + ' paused or cancelled' : '', nets ? nets + ' refunded each time' : ''].filter(Boolean).join(' · ') || 'found in your history'; })()) + '</section>';
  h += '<p class="soon" style="margin:-16px 0 0;font-size:13px">Found automatically: the same description and a similar amount repeating weekly, monthly, quarterly or yearly, seen at least 3 times (twice for yearly) and still active. Collectible purchases are left out. Track an item to keep it here and set its status.</p>';
  h += '<section class="card"><h3>Next due<span class="r">sorted by date</span></h3><div class="rtable">' +
    '<div class="rh"><span>Item</span><span>Next</span><span>Amount</span><span>Per year</span><span></span></div>' +
    items.map(function (r, i) {
      var inflow = r.type === 'income' || r.type === 'refund';
      var status = r.tracked
        ? '<select data-act="rstatus" data-id="' + esc(r.tracked.id) + '" aria-label="Status for ' + esc(r.name) + '">' + opt('active','Active',r.status) + opt('cancelling','To cancel',r.status) + opt('paused','Paused',r.status) + opt('cancelled','Cancelled',r.status) + '</select>'
        : '<button class="navlink" data-act="rtrack" data-i="' + i + '">Track</button>' + (inflow ? '' : ' <button class="navlink" data-act="rcancel" data-i="' + i + '">Cancel it</button>');
      return '<div class="' + (r.status && r.status !== 'active' ? 'off' : '') + '"><span><b>' + catIco(r.category, r.subcategory) + ' ' + esc(r.name) + '</b><small>' + esc(r.subcategory || r.category || '') + ' · ' + r.frequency +
        (r.n ? ' · seen ' + r.n + '×' : '') + (r.conf === 'medium' ? ' · likely' : '') + (r.refunded ? ' · refunded each time' : '') + '</small></span>' +
        '<span class="num">' + (r.next ? periodDay(r.next) + (r.overdue ? ' <span class="tag sch">any day</span>' : r.waiting ? ' <span class="tag" title="This account’s lines reach ' + esc(periodDay(pd(r.importedTo))) + ' so far">not imported yet</span>' : '') : '—') + '</span>' +
        '<span class="num ' + (inflow ? 'inflow' : '') + '">' + (inflow ? '+' : '') + sw(r.amount) + '</span>' +
        '<span class="num soon">' + (r.refunded ? 'net 0' : sw0(r.amount * r.perYear)) + '</span><span>' + status + '</span></div>';
    }).join('') + '</div></section>';
  return h;
}

// ─── Watch on recurring costs: price rises, yearly cost, “still using?” ─────
// A rise counts when the newest charge is over 5% and over 1.00 above the usual amount (median of the 3 before it),
// is a price never charged before, and is within the last 60 days. Below that it's usually exchange-rate noise (Google One is billed in USD).
function priceAlerts() {
  var t = today();
  return recurringItems().filter(function (r) {
    if (!r.newest || !r.newPrice || r.type !== 'expense' || (r.status && r.status !== 'active')) return false;
    var a = +r.newest.amount || 0, u = r.usual;
    if (!(a > u * 1.05 && a - u > 1)) return false;
    if (daysBetween(pd(r.newest.date), t) > 60) return false;
    return !setting('price_ok_' + normDesc(r.name) + '_' + r.newest.id, '');
  }).map(function (r) {
    var a = +r.newest.amount, u = r.usual;
    return { r:r, amount:a, usual:u, diff:a - u, pct:(a - u) / u * 100, perYear:(a - u) * r.perYear, key:'price_ok_' + normDesc(r.name) + '_' + r.newest.id };
  });
}
function priceAlertHTML(x) {
  return '<div class="palert" role="status"><span class="eyebrow">Price went up</span>' +
    '<span><b>' + esc(x.r.name) + '</b> charged <b class="num">' + sw(x.amount) + '</b>, usually <span class="num">' + sw(x.usual) + '</span> (+' + sw(x.diff) + ', +' + Math.round(x.pct) + '%)</span>' +
    '<small>That’s +' + sw(x.perYear) + ' a year. Charged on ' + periodDay(pd(x.r.newest.date)) + '</small>' +
    '<span class="btns"><button class="btn primary" data-act="priceok" data-key="' + esc(x.key) + '" data-name="' + esc(x.r.name) + '" data-amt="' + x.amount + '">OK, new price</button>' +
    '<button class="btn" data-act="priceonce" data-key="' + esc(x.key) + '">One-off</button>' +
    '<button class="btn" data-tx="' + esc(x.r.newest.id) + '">Open transaction</button></span></div>';
}
function stillUsing(r) {
  if (r.type !== 'expense' || (r.status && r.status !== 'active') || !r.firstSeen) return false;
  var t = today(), ok = setting('sub_ok_' + normDesc(r.name), '');
  var since = ok ? pd(String(ok).slice(0, 10)) : pd(r.firstSeen);
  return daysBetween(since, t) > 182;
}
function subsWatchHTML() {
  var items = recurringItems().filter(function (r) { return r.type === 'expense' && r.subcategory === 'Subscriptions' && (!r.status || r.status === 'active'); })
    .map(function (r) { return Object.assign({}, r, { cur:r.amount }); })   // today's price (priceOf, the same one the table uses)
    .sort(function (a, b) { return b.cur * b.perYear - a.cur * a.perYear; });
  var alerts = priceAlerts(), month = sumBy(items, function (r) { return r.cur * r.perYear / 12; });
  if (!items.length && !alerts.length) return '';
  var p = periodAt(0), pc = budgetMapFor(p)['Personal Cash'], nb = nextBudget('Personal Cash', p);
  var lim = nb ? +nb.monthly_limit : pc ? +pc.monthly_limit : 0;
  var h = '<section class="card subwatch" id="subwatch" data-ftitle="Personal subscriptions" data-fline="' + sw0(month * 12) + ' a year · ' + items.length + '">' + alerts.map(priceAlertHTML).join('') +
    '<div class="swhead"><span class="eyebrow">Personal subscriptions</span><span class="bignum sm"><span class="val">' + sw0(month * 12) + '</span><span class="cur">a year</span></span>' +
    '<small>' + sw(month) + ' a month · ' + items.length + ' subscription' + (items.length === 1 ? '' : 's') +
    (lim ? ' · ' + Math.round(month / lim * 100) + '% of your Personal Cash budget' + (nb ? ' from ' + periodDay(pd(nb.period)) + String(nb.period).slice(0, 4) + ' (' + sw0(lim) + ')' : ' (' + sw0(lim) + ')') : '') + '</small></div>' +
    '<div class="sublist">' + items.map(function (r) {
      var al = alerts.filter(function (x) { return x.r.name === r.name; })[0];
      var note = r.tracked && r.tracked.notes ? '<span class="stag">' + esc(String(r.tracked.notes).slice(0, 24)) + '</span>' : '';
      var tag = al ? '<span class="chg rise">+' + Math.round(al.pct) + '%</span>' : stillUsing(r)
        ? '<span class="still"><span class="stag">still using?</span><button class="navlink" data-act="subkeep" data-name="' + esc(r.name) + '">Yes</button><button class="navlink" data-act="subcancel" data-name="' + esc(r.name) + '">Cancelled</button></span>' : note;
      return '<div class="srow"><span><b>' + esc(r.name) + '</b><small>' + r.frequency + (r.next ? ' · ' + periodDay(r.next) : '') + ' · ' + sw(r.cur) + '</small></span>' + tag +
        '<span class="num">' + sw0(r.cur * r.perYear) + ' / yr</span></div>';
    }).join('') + '</div></section>';
  return h;
}

// ─── Cancel list (23.12.2026) ─────────────────────────────────────────────
// A subscription you mark "To cancel" stays on Home until the statements show it stopped: two expected charges that
// didn't come (with the account's lines reaching past them) mark it Cancelled. A charge after you marked it, or after
// it was set to Cancelled, shows in red. Nothing is cancelled for you.
function chargesOf(s) {
  var w = normDesc(s.name).split(' ')[0]; if (!w) return [];
  return txs().filter(function (tx) { return tx.type === 'expense' && pd(tx.date) <= today() && normDesc(tx.description).split(' ')[0] === w; })
    .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
}
function cancelWatch() {
  var up = importedTo(), t = today(), out = [];
  (DATA.Subscription || []).forEach(function (s) {
    if (s.status !== 'cancelling' && s.status !== 'cancelled') return;
    var ch = chargesOf(s); if (!ch.length) return;
    var marked = String(s.cancel_marked || s.updated_date || '').slice(0, 10), last = ch[ch.length - 1];
    var iv = INTERVALS.filter(function (v) { return v.label === s.frequency || (s.frequency === 'annual' && v.label === 'yearly'); })[0] || INTERVALS[1];
    var reach = up[last.account || ''] ? pd(up[last.account || '']) : t, missed = 0, nx = nextAfter(pd(last.date), iv);
    while (addDays(nx, iv.tol || 3) <= reach && missed < 3) { missed++; nx = nextAfter(nx, iv); }
    var after = marked && last.date > marked;
    if (s.status === 'cancelled' && !after) return;
    out.push({ s:s, name:s.name, last:pd(last.date), lastAmt:+last.amount || 0, missed:missed, next:nx, charging:after, done:s.status === 'cancelling' && !after && missed >= 2 });
  });
  return out;
}
function cancelHTML() {
  var W = cancelWatch(); if (!W.length) return '';
  return '<section class="card cxl"><h3>To cancel<span class="r">' + W.length + ' on the list</span></h3>' + W.map(function (x) {
    var st = x.charging ? '<span class="num neg">still charging</span>' : x.missed ? '<span class="num">no charge since</span>' : '<span class="num soon">next would be ' + periodDay(x.next) + '</span>';
    return '<div class="cxr"><span class="tag ' + (x.charging ? 'ex' : '') + '">cancel</span><span>' + esc(x.name) + ' · last charge ' + periodDay(x.last) + (x.charging ? ' (' + sw(x.lastAmt) + ')' : '') + '</span>' + st + '</div>';
  }).join('') + '<p class="soon" style="margin:6px 0 0">Two expected charges that don\u2019t come mark it as ended. Change it in Budgets › Recurring.</p></section>';
}
// once two expected charges didn't come, it is ended: Cancelled, and off the list
function cancelSettle() {
  var done = cancelWatch().filter(function (x) { return x.done; });
  return done.reduce(function (ch, x) { return ch.then(function () { return saveRow('Subscription', Object.assign({}, x.s, { status:'cancelled', notes:((x.s.notes || '') + ' Ended: no charge since ' + ymd(x.last) + '.').trim() })); }); }, Promise.resolve()).then(function () { return done.length; });
}

export { cancelWatch, cancelHTML, cancelSettle, priceOf, importedTo, priceAlerts, priceAlertHTML, stillUsing, subsWatchHTML, INTERVALS, normDesc, median, addMonthsKeepDay, nextAfter, detectRecurring, trackedFor, recurringItems, upcomingItems, upcomingHTML, recurringBody };

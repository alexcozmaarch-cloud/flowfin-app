/**
 * FlowFin — monthly summary email.
 * Add as a third file (Email.gs) in the same Apps Script project as Code.gs; it uses readTable_ from there.
 *
 *   startMonthlyEmail()  — run once: sends on the 10th of every month at about 08:00 Zürich time
 *   sendSummaryNow()     — run any time to send the last finished period's summary straight away
 *   stopMonthlyEmail()   — turns the monthly email off
 *   startWeeklyEmail()   — run once: a short digest every Monday at about 07:45 Zürich time (the app's
 *                          Settings › E-mails can switch it off without touching Apps Script)
 *   sendWeeklyNow()      — run any time to send the digest for the last full week straight away
 *   stopWeeklyEmail()    — removes the Monday trigger
 *
 * The email goes to the Google account that owns this script.
 */

var MAIL_TZ = 'Europe/Zurich';
var MAIL_START_DAY = 10;
var MAIL_APP_URL = 'https://alexcozmaarch-cloud.github.io/flowfin-app/';

function startMonthlyEmail() {
  stopMonthlyEmail();
  ScriptApp.newTrigger('sendMonthlySummary').timeBased().onMonthDay(MAIL_START_DAY).atHour(8).inTimezone(MAIL_TZ).create();
  return 'Monthly email on: the 10th at about 08:00';
}
function stopMonthlyEmail() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'sendMonthlySummary') ScriptApp.deleteTrigger(t); });
}
function sendSummaryNow() { return sendMonthlySummary(); }

// ---------- period maths (same rules as the app) ----------
function mailPeriodEndingBefore_(now) {
  // the period that finished most recently: 10th → 9th
  var y = now.getFullYear(), m = now.getMonth();
  if (now.getDate() < MAIL_START_DAY) m -= 1;                  // still inside the period that started last month
  var start = new Date(y, m - 1, MAIL_START_DAY), end = new Date(y, m, MAIL_START_DAY - 1);
  return { start: start, end: end };
}
function mailYmd_(d) { return Utilities.formatDate(d, MAIL_TZ, 'yyyy-MM-dd'); }
function mailDay_(d) { return Utilities.formatDate(d, MAIL_TZ, 'dd.MM.'); }
function mailFmt_(n, dec) {
  var neg = n < 0, v = Math.abs(n || 0), s = v.toFixed(dec === 0 ? 0 : 2), parts = s.split('.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '’');
  return (neg ? '−' : '') + parts.join('.');
}
function mailEsc_(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

var MAIL_BUCKETS = [['household', 'Household', ['Family Infrastructure']], ['personal', 'Personal Cash', ['Personal Cash']], ['coll', 'Collectibles', ['Collectibles']], ['invest', 'Invested', ['Financial Investing', 'Retirement 3a']]];
function mailPeriodModel_(txs, p) {
  var from = mailYmd_(p.start), to = mailYmd_(p.end), r = { income: 0, subs: {}, list: [] };
  MAIL_BUCKETS.forEach(function (b) { r[b[0]] = 0; });
  txs.forEach(function (tx) {
    var d = String(tx.date).slice(0, 10); if (d < from || d > to) return;
    r.list.push(tx);
    var a = Number(tx.amount) || 0;
    if (tx.type === 'income') { r.income += a; return; }
    var b = MAIL_BUCKETS.filter(function (x) { return x[2].indexOf(tx.category) > -1; })[0], key = b ? b[0] : 'personal', v = tx.type === 'refund' ? -a : a;
    r[key] += v;
    var sk = tx.subcategory || tx.category || 'Other';
    if (key !== 'household' || sk !== 'General Household') r.subs[sk] = (r.subs[sk] || 0) + v;
  });
  r.out = MAIL_BUCKETS.reduce(function (s, b) { return s + r[b[0]]; }, 0);
  r.left = r.income - r.out;
  r.free = r.income - r.household;
  return r;
}

function buildMonthlySummary_(now) {
  var txs = readTable_('Transaction'), p = mailPeriodEndingBefore_(now);
  var prevP = { start: new Date(p.start.getFullYear(), p.start.getMonth() - 1, MAIL_START_DAY), end: new Date(p.start.getFullYear(), p.start.getMonth(), MAIL_START_DAY - 1) };
  var m = mailPeriodModel_(txs, p), prev = mailPeriodModel_(txs, prevP);
  var label = mailDay_(p.start) + ' – ' + mailDay_(p.end) + p.end.getFullYear();
  var savedPct = m.income > 0 ? (m.left - 0) / m.income * 100 : 0;

  // wealth from current account values
  var ents = readTable_('NetWorthEntry'), assets = 0, liab = 0, inv = 0, invCost = 0;
  var invTypes = ['investment_account', 'third_pillar', 'private_pension', 'tcg_investments'];
  ents.forEach(function (e) {
    var rate = (e.currency && e.currency !== 'CHF') ? (Number(e.exchange_rate) || 1) : 1, v = (Number(e.current_value) || 0) * rate;
    if (e.is_liability) liab += v; else assets += v;
    if (invTypes.indexOf(e.account_type) > -1) { inv += v; invCost += (Number(e.total_invested) || 0) * rate; }
  });

  var ink = '#121413', muted = '#5B605C', rule = '#D3D6D2', red = '#C8102E', bg = '#F3F4F2';
  var mono = "'IBM Plex Mono',Menlo,Consolas,monospace", sans = "Archivo,'Helvetica Neue',Arial,sans-serif";
  function num(v, extra) { return '<td style="padding:7px 0;font-family:' + mono + ';text-align:right;white-space:nowrap;' + (extra || '') + '">' + v + '</td>'; }
  function row(label, value, opts) {
    opts = opts || {};
    return '<tr style="' + (opts.top ? 'border-top:' + opts.top + ' solid ' + ink + ';' : '') + '"><td style="padding:7px 0;' + (opts.bold ? 'font-weight:700;' : '') + '">' + label + '</td>' +
      num(value, (opts.bold ? 'font-weight:700;' : '') + (opts.neg ? 'color:' + red + ';' : '')) + '</tr>';
  }
  var subs = Object.keys(m.subs).map(function (k) { return [k, m.subs[k], prev.subs[k] || 0]; }).filter(function (x) { return Math.abs(x[1]) >= 1; }).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 10);
  var cmp = [['Income', 'income'], ['Household', 'household'], ['Personal Cash', 'personal'], ['Collectibles', 'coll'], ['Invested', 'invest'], ['Left over', 'left']];
  var ledger = m.list.slice().sort(function (a, b) { return String(a.date) < String(b.date) ? -1 : 1; });

  var html = '<!doctype html><html><body style="margin:0;padding:24px 12px;background:' + bg + ';color:' + ink + ';font-family:' + sans + ';font-size:14px;line-height:1.45">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:680px;margin:0 auto;border-collapse:collapse">' +
    '<tr><td style="border-bottom:2px solid ' + ink + ';padding-bottom:10px"><span style="font-weight:800;font-size:20px">FlowFin<span style="color:' + red + '">.</span></span>' +
    '<span style="float:right;font-family:' + mono + ';font-size:12px;color:' + muted + ';padding-top:6px">' + label + '</span></td></tr>' +
    '<tr><td style="padding:26px 0 6px"><div style="font-size:12px;font-weight:600;letter-spacing:.12em;text-transform:uppercase">Left over this period</div>' +
    '<div style="font-size:52px;font-weight:800;letter-spacing:-.03em;line-height:1.05;' + (m.left < 0 ? 'color:' + red + ';' : '') + '"><span style="font-size:20px;font-weight:500;color:' + muted + '">CHF </span>' + mailFmt_(m.left) + '</div>' +
    '<div style="color:' + muted + '">' + mailFmt_(savedPct, 0).replace('’', '') + '% of income · previous period ' + mailFmt_(prev.left) + ' · ' + m.list.length + ' transactions</div></td></tr>' +
    // waterfall
    '<tr><td style="padding-top:22px"><div style="border-top:2px solid ' + ink + ';padding-top:10px;font-weight:700;font-size:17px">Where the income went</div>' +
    '<table role="presentation" width="100%" style="border-collapse:collapse;margin-top:6px">' +
    row('Income', mailFmt_(m.income)) + row('Household', '− ' + mailFmt_(m.household)) + row('= Free cash flow', mailFmt_(m.free), { bold: true, top: '1px' }) +
    row('Personal Cash', '− ' + mailFmt_(m.personal)) + row('Collectibles', '− ' + mailFmt_(m.coll)) + row('Invested', '− ' + mailFmt_(m.invest)) +
    row('= Left over', mailFmt_(m.left), { bold: true, top: '2px', neg: m.left < 0 }) + '</table></td></tr>' +
    // comparison
    '<tr><td style="padding-top:22px"><div style="border-top:2px solid ' + ink + ';padding-top:10px;font-weight:700;font-size:17px">Compared with the previous period</div>' +
    '<table role="presentation" width="100%" style="border-collapse:collapse;margin-top:6px"><tr style="font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:' + muted + '"><td style="padding:6px 0"></td><td style="text-align:right">This</td><td style="text-align:right">Previous</td><td style="text-align:right">Change</td></tr>' +
    cmp.map(function (c) {
      var a = m[c[1]], b = prev[c[1]], d = a - b, bad = c[1] === 'income' || c[1] === 'left' ? d < -0.5 : (c[1] !== 'invest' && d > 0.5);
      return '<tr style="border-top:1px solid ' + rule + '"><td style="padding:7px 0' + (c[1] === 'left' ? ';font-weight:700' : '') + '">' + c[0] + '</td>' + num(mailFmt_(a, 0)) + num(mailFmt_(b, 0), 'color:' + muted + ';') +
        num((d >= 0 ? '+' : '') + mailFmt_(d, 0), bad ? 'color:' + red + ';' : '') + '</tr>';
    }).join('') + '</table></td></tr>' +
    // top subcategories
    (subs.length ? '<tr><td style="padding-top:22px"><div style="border-top:2px solid ' + ink + ';padding-top:10px;font-weight:700;font-size:17px">Day-to-day, by subcategory</div>' +
      '<table role="presentation" width="100%" style="border-collapse:collapse;margin-top:6px">' + subs.map(function (x) {
        return '<tr style="border-top:1px solid ' + rule + '"><td style="padding:7px 0">' + mailEsc_(x[0]) + '</td>' + num(mailFmt_(x[1])) + num((x[1] - x[2] >= 0 ? '+' : '') + mailFmt_(x[1] - x[2], 0) + ' vs prev.', 'color:' + muted + ';font-size:12px;padding-left:12px') + '</tr>';
      }).join('') + '</table></td></tr>' : '') +
    // wealth
    (ents.length ? '<tr><td style="padding-top:22px"><div style="border-top:2px solid ' + ink + ';padding-top:10px;font-weight:700;font-size:17px">Wealth</div>' +
      '<table role="presentation" width="100%" style="border-collapse:collapse;margin-top:6px">' + row('Net worth', mailFmt_(assets - liab, 0), { bold: true }) +
      row('Investments', mailFmt_(inv, 0)) + row('Gain on investments', (inv - invCost >= 0 ? '+' : '') + mailFmt_(inv - invCost, 0), { neg: inv - invCost < 0 }) + '</table>' +
      '<div style="color:' + muted + ';font-size:12px;padding-top:4px">From your account values as last updated in FlowFin.</div></td></tr>' : '') +
    // ledger
    '<tr><td style="padding-top:22px"><div style="border-top:2px solid ' + ink + ';padding-top:10px;font-weight:700;font-size:17px">All ' + ledger.length + ' transactions</div>' +
    '<table role="presentation" width="100%" style="border-collapse:collapse;margin-top:6px;font-size:12px">' + ledger.map(function (t) {
      var inflow = t.type === 'income' || t.type === 'refund';
      return '<tr style="border-top:1px solid ' + rule + '"><td style="padding:5px 8px 5px 0;font-family:' + mono + ';color:' + muted + ';white-space:nowrap">' + mailEsc_(String(t.date).slice(8, 10) + '.' + String(t.date).slice(5, 7) + '.') + '</td>' +
        '<td style="padding:5px 8px 5px 0">' + mailEsc_(t.description) + '<span style="color:' + muted + '"> · ' + mailEsc_(t.subcategory || t.category) + '</span></td>' +
        num((inflow ? '+' : '') + mailFmt_(Number(t.amount) || 0), 'padding:5px 0;' + (inflow ? 'color:#1E6B45;' : '')) + '</tr>';
    }).join('') + '</table></td></tr>' +
    '<tr><td style="padding-top:26px;border-bottom:2px solid ' + ink + '"></td></tr>' +
    '<tr><td style="padding-top:10px;font-size:12px;color:' + muted + '"><a href="' + MAIL_APP_URL + '#monthly" style="color:' + ink + '">Open the Monthly page in FlowFin</a> · sent ' + Utilities.formatDate(now, MAIL_TZ, 'dd.MM.yyyy') + '</td></tr>' +
    '</table></body></html>';
  return { subject: 'FlowFin · ' + label + ' · left over CHF ' + mailFmt_(m.left), html: html, left: m.left, label: label };
}

function sendMonthlySummary() {
  var r = buildMonthlySummary_(new Date());
  var to = Session.getEffectiveUser().getEmail();
  MailApp.sendEmail({ to: to, subject: r.subject, htmlBody: r.html, name: 'FlowFin' });
  PropertiesService.getScriptProperties().setProperty('LAST_SUMMARY_EMAIL', JSON.stringify({ at: new Date().toISOString(), period: r.label }));
  return 'Sent: ' + r.subject;
}


// ---------- weekly digest (approved 1.12.2026, mockup "FlowFin Guard, Tables, Digest") ----------
function startWeeklyEmail() {
  stopWeeklyEmail();
  ScriptApp.newTrigger('sendWeeklyDigest').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(7).nearMinute(45).inTimezone(MAIL_TZ).create();
  return 'Weekly email on: Mondays at about 07:45';
}
function stopWeeklyEmail() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'sendWeeklyDigest') ScriptApp.deleteTrigger(t); });
}
function sendWeeklyNow() { return sendWeeklyDigest(true); }

function wkSettings_() { var o = {}; readTable_('Settings').forEach(function (r) { if (r.key) o[r.key] = r.value; }); return o; }
function wkJson_(v, d) { try { return v ? JSON.parse(v) : d; } catch (e) { return d; } }
function wkMidnight_(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
function wkAdd_(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
function wkIsoWeek_(d) { var t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())), day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day); var y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return Math.ceil(((t - y0) / 86400000 + 1) / 7); }

function buildWeeklyDigest_(now) {
  var S = wkSettings_(), txs = readTable_('Transaction'), today = wkMidnight_(now);
  var dow = (today.getDay() + 6) % 7, thisMon = wkAdd_(today, -dow), lastMon = wkAdd_(thisMon, -7), lastSun = wkAdd_(thisMon, -1);
  var wk = mailPeriodModel_(txs, { start: lastMon, end: lastSun }), spent = wk.personal + wk.coll;
  // your usual week: the 8 weeks before
  var usual = 0; for (var i = 1; i <= 8; i++) { var w = mailPeriodModel_(txs, { start: wkAdd_(lastMon, -7 * i), end: wkAdd_(lastSun, -7 * i) }); usual += w.personal + w.coll; } usual /= 8;
  var st = wkJson_(S.digest_state, null);
  // collectibles against this period's cap (the app shares the cap; the spending is counted here)
  var cap = null;
  if (st && st.cap && st.cap.end >= mailYmd_(today) && st.cap.start <= mailYmd_(today)) {
    var cs = new Date(st.cap.start + 'T00:00:00'), ce = new Date(st.cap.end + 'T00:00:00'), used = mailPeriodModel_(txs, { start: cs, end: today }).coll;
    var len = Math.round((ce - cs) / 864e5) + 1, dayN = Math.round((today - cs) / 864e5) + 1;
    cap = { used: used, cap: st.cap.cap, dayN: dayN, len: len, pace: st.cap.cap * dayN / len, pct: st.cap.pct };
  }
  // the week ahead
  var from = mailYmd_(today), to = mailYmd_(wkAdd_(today, 6)), ahead = [], small = { n: 0, a: 0 };
  txs.forEach(function (t) {
    var d = String(t.date).slice(0, 10); if (d < from || d > to || t.type === 'income' || t.type === 'refund') return;
    var a = Number(t.amount) || 0; if (a >= 500) ahead.push({ d: d, n: t.description, a: a }); else { small.n++; small.a += a; }
  });
  readTable_('Subscription').forEach(function (s) {
    var d = String(s.next_renewal || '').slice(0, 10); if (!d || d < from || d > to || (s.status && s.status !== 'active')) return;
    if (ahead.some(function (x) { return x.n === s.name; })) return;
    ahead.push({ d: d, n: s.name + ' (recurring)', a: Number(s.amount) || 0 });
  });
  // ideas: triggers
  var ideas = []; Object.keys(S).forEach(function (k) { if (/^idea_/.test(k)) { var o = wkJson_(S[k], null); if (o) ideas.push(o); } });
  var dated = [], hits = [], close = null, syms = [];
  ideas.forEach(function (o) { var T = o.trigger; if (!T) return; if (T.k === 'date' && T.v >= from && T.v <= to) dated.push(o); if ((T.k === 'below' || T.k === 'above') && o.ticker) syms.push(o.ticker); });
  var px = {}; try { if (syms.length) px = prices_(syms, mailYmd_(wkAdd_(today, -10))); } catch (e) {}
  ideas.forEach(function (o) {
    var T = o.trigger; if (!T) return;
    if (T.k === 'date' && T.v <= mailYmd_(lastSun) && T.v >= mailYmd_(lastMon)) hits.push({ n: o.name, t: 'date reached · ' + T.v.split('-').reverse().slice(0, 2).join('.') + '.' });
    if ((T.k === 'below' || T.k === 'above') && o.ticker) {
      var p = px[String(o.ticker).toUpperCase()], last = p && p.closes && p.closes.length ? p.closes[p.closes.length - 1] : null, lv = Number(T.v);
      if (last === null || !(lv > 0)) return;
      var dist = T.k === 'below' ? (last - lv) / last * 100 : (lv - last) / last * 100;
      if (dist <= 0) hits.push({ n: o.name, t: mailFmt_(last) + (T.k === 'below' ? ' ≤ entry ' : ' ≥ ') + mailFmt_(lv) });
      else if (!close || dist < close.dist) close = { n: o.name, dist: dist };
    }
  });
  // loose ends: owed, duplicates, to review
  var byId = {}; txs.forEach(function (t) { byId[t.id] = t; });
  var owed = { a: 0, n: 0, oldest: null };
  Object.keys(S).forEach(function (k) {
    if (!/^owed_/.test(k)) return; var r = wkJson_(S[k], null), t = byId[k.slice(5)]; if (!r || !t || r.status !== 'open') return;
    var left = (Number(r.amount) || 0) - (r.paid || []).reduce(function (a, p) { return a + (Number(p.amount) || 0); }, 0); if (left <= 0.004) return;
    var days = Math.round((today - new Date(String(t.date).slice(0, 10) + 'T00:00:00')) / 864e5);
    owed.a += left; owed.n++; if (!owed.oldest || days > owed.oldest.days) owed.oldest = { who: r.who || 'Someone', what: t.description, days: days };
  });
  var dupOk = wkJson_(S.dup_ok, []), cut = mailYmd_(wkAdd_(today, -120)), groups = {}, dups = 0;
  txs.forEach(function (t) {
    if (t.type === 'refund' || t.type === 'income' || /(^|,\s*)split(\s*,|$)/.test(String(t.tags || '')) || String(t.date).slice(0, 10) < cut || !(Number(t.amount) > 0)) return;
    var k = String(t.description || '').trim().toLowerCase().replace(/\s+/g, ' ') + '|' + Math.round(Number(t.amount) * 100) + '|' + (t.account || '');
    (groups[k] = groups[k] || []).push(t);
  });
  Object.keys(groups).forEach(function (k) { var g = groups[k]; for (var i = 0; i < g.length; i++) for (var j = i + 1; j < g.length; j++) {
    var a = new Date(String(g[i].date).slice(0, 10) + 'T00:00:00'), b = new Date(String(g[j].date).slice(0, 10) + 'T00:00:00');
    if (Math.abs(a - b) <= (g.length >= 4 ? 3600e3 : 864e5 + 3600e3) && dupOk.indexOf([g[i].id, g[j].id].sort().join('|')) < 0) dups++;
  } });
  var review = st ? Number(st.review) || 0 : 0;

  // ---------- the e-mail ----------
  var ink = '#121413', muted = '#5B605C', rule = '#D3D6D2', red = '#C8102E', green = '#1E6B45', bg = '#F3F4F2';
  var mono = "'IBM Plex Mono',Menlo,Consolas,monospace", sans = "Archivo,'Helvetica Neue',Arial,sans-serif";
  var diff = spent - usual, wkNo = wkIsoWeek_(lastMon);
  var sec = function (title, body) { return '<tr><td style="padding-top:18px"><div style="border-top:1px solid ' + rule + ';padding-top:10px;font-family:' + mono + ';font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:' + muted + '">' + title + '</div>' + body + '</td></tr>'; };
  var li = function (items) { return '<ul style="margin:6px 0 0;padding-left:18px">' + items.map(function (x) { return '<li style="margin:3px 0">' + x + '</li>'; }).join('') + '</ul>'; };
  var dd = function (ymd) { var d = new Date(ymd + 'T00:00:00'); return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] + ' ' + d.getDate() + '.' + (d.getMonth() + 1) + '.'; };
  var aheadItems = ahead.sort(function (a, b) { return a.d < b.d ? -1 : 1; }).map(function (x) { return mailEsc_(x.n) + ' <b style="font-family:' + mono + '">' + mailFmt_(x.a, 0) + '</b> on ' + dd(x.d); });
  if (small.n) aheadItems.push(small.n + ' smaller scheduled payment' + (small.n > 1 ? 's' : '') + ', ' + mailFmt_(small.a));
  dated.forEach(function (o) { aheadItems.push(mailEsc_(o.name) + ': ' + mailEsc_(o.trigger.why || 'idea date') + ' on ' + dd(o.trigger.v)); });
  var loose = [];
  if (owed.n) loose.push('CHF ' + mailFmt_(owed.a, 0) + ' owed to you' + (owed.oldest && owed.oldest.days > 30 ? ' · ' + mailEsc_(owed.oldest.who) + '’s ' + mailEsc_(owed.oldest.what) + ' is ' + owed.oldest.days + ' days old' : ''));
  if (dups) loose.push(dups + ' possible duplicate' + (dups > 1 ? 's' : '') + ' to check');
  if (review) loose.push(review + ' transaction' + (review > 1 ? 's' : '') + ' to review');
  var ideaItems = hits.map(function (h) { return '<b style="color:' + red + '">' + mailEsc_(h.n) + '</b>: trigger hit · ' + mailEsc_(h.t); });
  if (!hits.length) ideaItems.push('No triggers hit' + (close ? ' · closest: ' + mailEsc_(close.n) + ', ' + Math.round(close.dist) + '% away' : ''));
  var capLine = cap ? (cap.used > cap.pace * 1.1 ? 'ahead of pace' : cap.used <= cap.pace ? 'on pace' : 'a little ahead of pace') : '';
  var html = '<!doctype html><html><body style="margin:0;padding:24px 12px;background:' + bg + ';color:' + ink + ';font-family:' + sans + ';font-size:14px;line-height:1.45">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;border-collapse:collapse">' +
    '<tr><td style="border-bottom:2px solid ' + ink + ';padding-bottom:10px"><span style="font-weight:800;font-size:20px">FlowFin<span style="color:' + red + '">.</span></span>' +
    '<span style="float:right;font-family:' + mono + ';font-size:12px;color:' + muted + ';padding-top:6px">week ' + wkNo + ' · ' + mailDay_(lastMon) + ' – ' + mailDay_(lastSun) + '</span></td></tr>' +
    '<tr><td style="padding:20px 0 4px"><div style="font-family:' + mono + ';font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:' + muted + '">Last week, outside household</div>' +
    '<div style="font-family:' + mono + ';font-size:34px">CHF ' + mailFmt_(spent, 0) + '</div>' +
    '<div style="color:' + muted + '">your usual week ' + mailFmt_(usual, 0) + ' · <span style="color:' + (diff > 0 ? red : green) + '">' + mailFmt_(Math.abs(diff), 0) + (diff > 0 ? ' over' : ' under') + '</span></div>' +
    '<table role="presentation" width="100%" style="border-collapse:collapse;margin-top:10px;border-top:1px solid ' + rule + '"><tr>' +
      '<td style="padding:8px 8px 0 0"><div style="font-family:' + mono + ';font-size:18px">' + mailFmt_(wk.personal, 0) + '</div><div style="font-size:12px;color:' + muted + '">personal</div></td>' +
      '<td style="padding:8px 0 0 8px;border-left:1px solid ' + rule + '"><div style="font-family:' + mono + ';font-size:18px">' + mailFmt_(wk.coll, 0) + '</div><div style="font-size:12px;color:' + muted + '">collectibles</div></td>' +
      '<td style="padding:8px 0 0 8px;border-left:1px solid ' + rule + '"><div style="font-family:' + mono + ';font-size:18px">' + mailFmt_(wk.household, 0) + '</div><div style="font-size:12px;color:' + muted + '">household</div></td></tr></table></td></tr>' +
    (cap ? sec('Collectibles this period', '<div style="margin-top:6px">' + mailFmt_(cap.used, 0) + ' of ' + mailFmt_(cap.cap, 0) + ' · day ' + cap.dayN + ' of ' + cap.len + ' · ' + capLine + '</div>' +
      '<div style="position:relative;height:8px;background:#E4E6E3;margin-top:6px"><div style="position:absolute;left:0;top:0;bottom:0;width:' + Math.min(100, cap.cap ? cap.used / cap.cap * 100 : 0).toFixed(1) + '%;background:' + (cap.used > cap.pace ? red : ink) + '"></div>' +
      '<div style="position:absolute;top:-3px;bottom:-3px;width:2px;background:' + ink + ';left:' + Math.min(100, cap.dayN / cap.len * 100).toFixed(1) + '%"></div></div>' +
      '<div style="font-size:12px;color:' + muted + ';margin-top:4px">the line is where you’d be on a straight path to the cap</div>') :
      sec('Collectibles this period', '<div style="margin-top:6px;color:' + muted + '">Open FlowFin once this period so it can share the cap.</div>')) +
    sec('This week', aheadItems.length ? li(aheadItems) : '<div style="margin-top:6px;color:' + muted + '">Nothing scheduled.</div>') +
    (loose.length ? sec('Loose ends', li(loose)) : '') +
    (ideas.length ? sec('Ideas', li(ideaItems)) : '') +
    '<tr><td style="padding-top:22px;border-bottom:2px solid ' + ink + '"></td></tr>' +
    '<tr><td style="padding-top:10px;font-size:12px;color:' + muted + '"><a href="' + MAIL_APP_URL + '" style="color:' + ink + '">Open FlowFin</a> · turn this e-mail off in Settings › E-mails</td></tr>' +
    '</table></body></html>';
  var subject = 'FlowFin · week ' + wkNo + ': CHF ' + mailFmt_(spent, 0) + ' spent' + (cap ? ', collectibles ' + (cap.used > cap.pace ? 'ahead of pace' : 'on pace') : '') + (hits.length ? ' · ' + hits.length + ' trigger' + (hits.length > 1 ? 's' : '') + ' hit' : '');
  return { subject: subject, html: html, spent: spent, usual: usual, cap: cap, ahead: ahead, owed: owed, dups: dups, review: review, hits: hits, off: S.weekly_email === 'off' };
}

function sendWeeklyDigest(force) {
  var r = buildWeeklyDigest_(new Date());
  if (r.off && force !== true) return 'Weekly e-mail is switched off in FlowFin › Settings';
  MailApp.sendEmail({ to: Session.getEffectiveUser().getEmail(), subject: r.subject, htmlBody: r.html, name: 'FlowFin' });
  PropertiesService.getScriptProperties().setProperty('LAST_WEEKLY_EMAIL', new Date().toISOString());
  return 'Sent: ' + r.subject;
}

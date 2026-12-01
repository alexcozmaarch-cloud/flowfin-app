// FlowFin · Exposure: looks through pensions, funds and the broker to asset classes, regions, currencies and companies.
// The mix inside each account comes from Claude (Drive inbox → Settings row exposure_v); the values come from the
// Wealth accounts it matches (month-end values), and from Holdings for the broker. Approved 30.11.2026 (mockup "FlowFin Exposure").
//
// exposure_v = { d, accounts:[{ k, n, match, fallback, src, note, mix }], funds:{ SYM:{ n, mix } }, names:{ TICKER:'Name' } }
// mix = { classes:{ shares, bonds, property, commodities, cash }, regions:{…}, ccy:{…}, co:{ TICKER: % of the account } }
import { chf0, esc, ownShare } from './core.js';
import { positions, posValue } from './holdings.js';
import { setting } from './transactions.js';

var VIEWS = [['classes', 'Asset classes'], ['regions', 'Regions'], ['ccy', 'Currencies'], ['co', 'Companies'], ['acc', 'Accounts']];
var CLASS_N = { shares:'Shares', bonds:'Bonds', property:'Property', commodities:'Commodities', cash:'Cash' };
var SHADES = ['var(--ink)', 'var(--s2)', 'var(--signal)', 'var(--s3)', 'var(--s4)', 'var(--shade)', 'var(--paper)'];

function data() { try { var v = setting('exposure_v', ''); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
function key(t) { return String(t || '').toUpperCase().split('.')[0].split('-')[0]; }   // ALC.SW → ALC, BRK-B → BRK
function acctVal(e) { return (+e.current_value || 0) * ((e.currency && e.currency !== 'CHF') ? (+e.exchange_rate || 1) : 1) * ownShare(e); }

function model() {
  var D = data(); if (!D) return null;
  var out = { d:D.d, total:0, classes:{}, regions:{}, ccy:{}, co:{}, accounts:[], names:D.names || {} };
  function add(map, k, v) { map[k] = (map[k] || 0) + v; }
  function take(name, value, mix, src, note, est) {
    if (!(value > 0) || !mix) return;
    var A = { n:name, v:value, src:src || '', note:note || '', est:!!est, co:{} };
    out.total += value;
    ['classes', 'regions', 'ccy'].forEach(function (g) { var m = mix[g] || {}; Object.keys(m).forEach(function (k) { add(out[g], k, value * m[k] / 100); }); });
    Object.keys(mix.co || {}).forEach(function (t) { var v = value * mix.co[t] / 100, k = key(t); A.co[k] = (A.co[k] || 0) + v; (out.co[k] = out.co[k] || { t:k, v:0, by:{} }).v += v; out.co[k].by[name] = (out.co[k].by[name] || 0) + v; });
    out.accounts.push(A);
  }
  // pensions and other accounts, matched to the Wealth tab by name
  (D.accounts || []).forEach(function (a) {
    var re; try { re = new RegExp(a.match || '^$', 'i'); } catch (e) { re = /^$/; }
    var hit = (DATA.NetWorthEntry || []).filter(function (e) { return re.test([e.institution, e.name, e.account_type].join(' ')); });
    var v = hit.reduce(function (s, e) { return s + acctVal(e); }, 0);
    take(a.n, hit.length ? v : +a.fallback || 0, a.mix, a.src, a.note, !hit.length);
  });
  // the broker: funds are looked through, single shares count as themselves
  var funds = D.funds || {}, bro = { n:'IBKR · your holdings', v:0, co:{} };
  try {
    positions().forEach(function (p) {
      if (!(p.sh > 1e-9)) return; var v = posValue(p), k = key(p.t), f = funds[k];
      if (f) { take((f.n || k) + ' · IBKR', v, f.mix, 'fund look-through', '', true); return; }
      take((p.n || p.t) + ' · IBKR', v, { classes:{ shares:100 }, regions:{ 'Direct shares':100 }, ccy:(function () { var c = {}; c[p.ccy || 'USD'] = 100; return c; })(), co:(function () { var c = {}; c[k] = 100; return c; })() }, 'Holdings', '', false);
    });
  } catch (e) {}
  return out;
}

// what you already own of one company, for the idea page
function ownedFor(ticker) {
  var M = model(); if (!M) return null;
  var c = M.co[key(ticker)]; if (!c) return { total:0, parts:[], all:M.total };
  return { total:c.v, parts:Object.keys(c.by).map(function (n) { return { n:n, v:c.by[n] }; }).sort(function (a, b) { return b.v - a.v; }), all:M.total };
}

function stackHTML(map, total, names) {
  var rows = Object.keys(map).map(function (k) { return { k:k, v:map[k] }; }).filter(function (x) { return x.v >= 0.5; }).sort(function (a, b) { return b.v - a.v; });
  var top = rows.slice(0, 6), rest = rows.slice(6).reduce(function (s, x) { return s + x.v; }, 0); if (rest >= 0.5) top.push({ k:'Other', v:rest });
  return '<div class="ex-stack" role="img" aria-label="' + esc(top.map(function (x) { return (names[x.k] || x.k) + ' ' + Math.round(x.v / total * 100) + '%'; }).join(', ')) + '">' +
    top.map(function (x, i) { return '<i style="width:' + (x.v / total * 100).toFixed(2) + '%;background:' + SHADES[i % SHADES.length] + '"></i>'; }).join('') + '</div>' +
    '<div class="ex-legend">' + top.map(function (x, i) { return '<div><i style="background:' + SHADES[i % SHADES.length] + '"></i>' + esc(names[x.k] || x.k) + '<span class="num">' + chf0(x.v) + ' · ' + Math.round(x.v / total * 100) + '%</span></div>'; }).join('') + '</div>';
}

function exposureHTML() {
  var M = model(), view = UI.exView || 'classes';
  var h = '<section class="card ex-card"><h3>Exposure<span class="r">' + (M ? 'look-through · ' + M.accounts.length + ' account' + (M.accounts.length === 1 ? '' : 's') + ' · as of ' + esc(String(M.d || '').split('-').reverse().slice(0, 2).join('.')) + '.' : 'what you own through everything') + '</span></h3>';
  if (!M || !M.total) return h + '<p class="soon">Send me screenshots of your pension and fund allocations (or the fund names) in the chat: I’ll look through them, and this card shows what you own underneath, by asset class, region, currency and company.</p></section>';
  var T = M.total, shares = M.classes.shares || 0, usd = M.ccy.USD || 0;
  var cos = Object.keys(M.co).map(function (k) { return M.co[k]; }).sort(function (a, b) { return b.v - a.v; }), big = cos[0];
  h += '<div class="ex-hero"><div><b class="num">' + chf0(T) + '</b><span>CHF looked through</span></div><div><b class="num">' + Math.round(shares / T * 100) + '%</b><span>in shares</span></div>' +
    '<div><b class="num">' + Math.round(usd / T * 100) + '%</b><span>in US dollars</span></div>' + (big ? '<div><b class="num">' + chf0(big.v) + '</b><span>largest company · ' + esc(M.names[big.t] || big.t) + '</span></div>' : '') + '</div>';
  h += '<span class="seg2 ex-views" role="radiogroup" aria-label="Exposure view">' + VIEWS.map(function (o) { return '<button role="radio" aria-checked="' + (view === o[0]) + '" class="' + (view === o[0] ? 'on' : '') + '" data-act="exview" data-v="' + o[0] + '">' + o[1] + '</button>'; }).join('') + '</span>';
  if (view === 'classes') h += stackHTML(M.classes, T, CLASS_N);
  else if (view === 'regions') h += stackHTML(M.regions, T, {});
  else if (view === 'ccy') h += stackHTML(M.ccy, T, { CHF:'Swiss franc', USD:'US dollar', EUR:'Euro', GBP:'Pound', JPY:'Yen', Emerging:'Emerging-market currencies' });
  else if (view === 'co') {
    var ideaT = {}; (DATA.Settings || []).forEach(function (r) { if (/^idea_/.test(r.key || '')) try { var o = JSON.parse(r.value); if (o.ticker) ideaT[key(o.ticker)] = 1; } catch (e) {} });
    var accN = M.accounts.map(function (a) { return a.n; });
    h += '<div class="ex-scroll"><table class="ex-tab"><thead><tr><th>Company</th>' + accN.map(function (n) { return '<th>' + esc(n.split(' · ')[0]) + '</th>'; }).join('') + '<th>Total</th></tr></thead><tbody>' +
      cos.slice(0, UI.exAllCo ? 60 : 12).map(function (c) {
        return '<tr' + (ideaT[c.t] ? ' class="idea"' : '') + '><td>' + esc(M.names[c.t] || c.t) + '</td>' + accN.map(function (n) { var v = c.by[n]; return '<td class="num">' + (v ? chf0(v) : '–') + '</td>'; }).join('') +
          '<td class="num"><b>' + chf0(c.v) + '</b><span class="bar" style="width:' + Math.round(c.v / cos[0].v * 60) + 'px"></span></td></tr>';
      }).join('') + '</tbody></table></div>' +
      (cos.length > 12 ? '<button class="linkbtn" data-act="exallco">' + (UI.exAllCo ? 'Show fewer' : 'All ' + cos.length + ' companies') + '</button>' : '') +
      '<p class="soon">Marked <span class="ex-idea">idea</span>: also on your Ideas list. Amounts inside funds are estimates from the funds’ regional weights (about ±20%); a pension’s own top-10 list is used where it shows companies. Companies a fund doesn’t disclose (e.g. Swiss shares in finpension) aren’t counted.</p>';
  } else {
    h += '<div class="ex-acc">' + M.accounts.map(function (a) {
      return '<div><span>' + esc(a.n) + '<small>' + esc(a.note) + '</small></span><span class="num">' + chf0(a.v) + '</span><span><i class="ex-flag' + (a.est ? ' est' : '') + '">' + esc(a.est ? (a.src ? a.src + ' · value estimated' : 'estimated') : a.src) + '</i></span></div>';
    }).join('') + '</div><p class="soon">Values are each account’s latest figure on this page (pounds converted at the rate you entered); the mix inside comes from Claude’s look-through. Send new screenshots when a strategy changes; the monthly broker check refreshes fund data sheets.</p>';
  }
  return h + '</section>';
}

export { exposureHTML, ownedFor, model as exposureModel, key as exposureKey };

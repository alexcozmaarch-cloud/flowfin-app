// FlowFin · Weekly digest e-mail support. The e-mail itself is built and sent by Email.gs in the Sheet's Apps Script
// every Monday morning. A few numbers only the app knows (this period's collectibles cap, how many transactions wait
// for review) are written once a day to Settings row digest_state, which the script reads.
// Settings row weekly_email = 'off' stops the e-mail. Approved 1.12.2026 (mockup "FlowFin Guard, Tables, Digest").
import { esc, today, ymd } from './core.js';
import { saveSetting } from './settings.js';
import { setting } from './transactions.js';
import { behaviourModel } from './behaviour.js';
import { reviewCount } from './nav.js';

function digestState() {
  var m = behaviourModel(), n = m && m.now;
  return { d:ymd(today()), review:reviewCount(),
    cap:n && n.p ? { start:ymd(n.p.start), end:ymd(n.p.end), cap:Math.round(n.cap), pct:n.pct, next:m.nextPct } : null };
}
// once a day, and only when something changed
function writeDigestState() {
  try {
    var cur = setting('digest_state', ''), s = digestState(), old = cur ? JSON.parse(cur) : null;
    if (old && old.d === s.d) return Promise.resolve();
    if (old && JSON.stringify(Object.assign({}, old, { d:'' })) === JSON.stringify(Object.assign({}, s, { d:'' })) && old.d > ymd(new Date(Date.now() - 6 * 864e5))) return Promise.resolve();
    return saveSetting('digest_state', JSON.stringify(s));
  } catch (e) { return Promise.resolve(); }
}

function emailsHTML() {
  var on = setting('weekly_email', 'on') !== 'off', st = null;
  try { st = JSON.parse(setting('digest_state', '') || 'null'); } catch (e) {}
  return '<div class="card"><h3>E-mails<span class="r">sent by your Sheet’s Apps Script</span></h3>' +
    '<div class="rowline"><span><b>Weekly digest</b><small>Mondays about 07:45 · last week’s spending, collectibles against the cap, the week ahead, loose ends, idea triggers</small></span>' +
    '<span class="seg2" role="radiogroup" aria-label="Weekly digest"><button role="radio" aria-checked="' + on + '" class="' + (on ? 'on' : '') + '" data-act="wkmail" data-v="on">On</button><button role="radio" aria-checked="' + !on + '" class="' + (!on ? 'on' : '') + '" data-act="wkmail" data-v="off">Off</button></span></div>' +
    '<div class="rowline"><span><b>Monthly summary</b><small>on the 10th, about the period that just ended · turned on in Apps Script with startMonthlyEmail</small></span><span></span></div>' +
    '<p class="soon" style="margin:8px 0 0">To start the weekly one: in Apps Script, open Email.gs (paste the latest version), choose <b>startWeeklyEmail</b> and press Run once. ' +
    (st ? 'The app last shared its numbers on ' + esc(st.d.split('-').reverse().join('.')) + '.' : '') + '</p></div>';
}

export { digestState, writeDigestState, emailsHTML };

#!/usr/bin/env python3
"""Mechanical shadow of the weekly market scan (Alex, 18 Dec 2026).

The same setup style as the scans, done by rule so it can be compared with the hand-picked signals:
  every Friday close, for each asset, in the trend's direction (close vs the 200-day average, 50-day on the same side),
  no falling knife (no long after a fall of more than 15% in 21 trading days; mirror for shorts),
  entry zone = close - 1.5 ATR +/- 0.25 ATR (mirror for shorts), stop 1.5 ATR beyond the zone,
  target 1 = 1.5 R and target 2 = 3 R from the middle of the zone,
  zone expires after 15 trading days, half off at target 1 and the stop moves to entry,
  time exit after 60 trading days (12 weeks), one open signal per asset.
ATR proxy = 1.25 x the 14-day average absolute daily close change (closes only, as in the scans).
Scored on daily closes. Backtest 1971-2026 (oil, USD/CHF, EUR/USD): +0.13 R a trade, 42% winners; same levels in a
random direction -0.08 R. The live shadow starts on --start; everything is recomputed from the data each run.

Data: the public GitHub datasets (oil-prices, exchange-rates; FRED-based, local currency per USD) plus an optional
--extra CSV (asset,date,close) for days the datasets don't have yet. Nothing personal goes in or out.

Usage: python3 -I tools/mech_signals.py --data <dir with oil-prices/ and exchange-rates/> [--extra recent.csv]
       --start 2026-12-18 --out <file.json>
"""
import argparse, csv, datetime as dt, json, statistics as st

ASSETS = ['WTI oil', 'Brent oil', 'EUR/USD', 'USD/CHF', 'EUR/CHF', 'GBP/USD', 'USD/JPY']

def load(data, extra):
    S = {}
    def add(a, d, v):
        if v and v > 0: S.setdefault(a, {})[d] = v
    for a, f in (('WTI oil', 'wti-daily.csv'), ('Brent oil', 'brent-daily.csv')):
        for r in csv.DictReader(open(f'{data}/oil-prices/data/{f}')):
            try: add(a, r['Date'], float(r['Price']))
            except ValueError: pass
    fx = {}
    for r in csv.DictReader(open(f'{data}/exchange-rates/data/daily.csv')):
        c = r['Country']
        if c in ('Euro', 'Switzerland', 'United Kingdom', 'Japan'):
            try: fx.setdefault(c, {})[r['Date']] = float(r['Exchange rate'])
            except ValueError: pass
    for d, v in fx.get('Euro', {}).items(): add('EUR/USD', d, 1 / v if v else 0)          # file: euros per dollar
    for d, v in fx.get('United Kingdom', {}).items(): add('GBP/USD', d, 1 / v if v else 0)
    for d, v in fx.get('Switzerland', {}).items(): add('USD/CHF', d, v)
    for d, v in fx.get('Japan', {}).items(): add('USD/JPY', d, v)
    for d in set(fx.get('Euro', {})) & set(fx.get('Switzerland', {})):
        if fx['Euro'][d]: add('EUR/CHF', d, fx['Switzerland'][d] / fx['Euro'][d])
    if extra:
        for r in csv.DictReader(open(extra)):
            add(r['asset'], r['date'], float(r['close']))
    return {a: sorted(v.items()) for a, v in S.items()}

def run(series, start):
    out = []
    for a in ASSETS:
        rows = series.get(a, [])
        if len(rows) < 260: continue
        dates = [d for d, _ in rows]; px = [v for _, v in rows]
        busy_until = -1
        for i in range(210, len(px)):
            d = dt.date.fromisoformat(dates[i])
            if dates[i] < start or d.weekday() != 4: continue        # Friday closes from the start date
            if i <= busy_until: continue
            atr = 1.25 * st.mean(abs(px[k] - px[k - 1]) for k in range(i - 13, i + 1))
            ma200, ma50, ch = st.mean(px[i - 199:i + 1]), st.mean(px[i - 49:i + 1]), px[i] / px[i - 21] - 1
            if px[i] > ma200 and ma50 > ma200 and ch > -0.15: s = 1
            elif px[i] < ma200 and ma50 < ma200 and ch < 0.15: s = -1
            else: continue
            mid = px[i] - s * 1.5 * atr; lo, hi = mid - 0.25 * atr, mid + 0.25 * atr
            stop = (lo if s > 0 else hi) - s * 1.5 * atr; risk = abs(mid - stop)
            sig = {'signal_id': f'{dates[i]}-MECH-{a.replace(" ", "").replace("/", "")}', 'issued': dates[i], 'asset': a,
                   'direction': 'Long' if s > 0 else 'Short', 'ref_price': px[i], 'entry_low': lo, 'entry_high': hi, 'entry': mid,
                   'stop': stop, 'target1': mid + s * 1.5 * risk, 'target2': mid + s * 3 * risk, 'atr': atr, 'rules': 'mech',
                   'result': 'Waiting', 'closed': False, 'r': None, 'filled': None, 'closed_on': None}
            # walk forward on closes
            j, end = i + 1, len(px) - 1
            while j <= min(i + 15, end):
                if (s > 0 and px[j] <= hi) or (s < 0 and px[j] >= lo): sig['filled'] = dates[j]; break
                j += 1
            if not sig['filled']:
                if i + 15 <= end: sig.update(result='Expired', closed=True, closed_on=dates[i + 15]); busy_until = i + 15
                else: busy_until = len(px)
                out.append(sig); continue
            k, banked, stp = j, 0.0, stop
            if (px[j] - stp) * s <= 0: sig.update(result='Stopped', closed=True, r=-1.0, closed_on=dates[j]); busy_until = j; out.append(sig); continue
            sig['result'] = 'Open'
            while k <= end and k <= j + 60:
                p = px[k]
                if not banked:
                    if (p - stp) * s <= 0: sig.update(result='Stopped', closed=True, r=-1.0, closed_on=dates[k]); break
                    if (p - sig['target1']) * s >= 0: banked = 0.75; stp = mid; sig['result'] = 'Open – T1 banked'; sig['r_banked'] = 0.75
                else:
                    if (p - sig['target2']) * s >= 0: sig.update(result='Target 2', closed=True, r=2.25, closed_on=dates[k]); break
                    if (p - stp) * s <= 0: sig.update(result='T1 then breakeven', closed=True, r=0.75, closed_on=dates[k]); break
                k += 1
            if not sig['closed'] and k > j + 60 and k - 1 <= end:
                kk = j + 60
                sig.update(result='Time exit', closed=True, r=round(banked + (0.5 if banked else 1) * (px[kk] - mid) * s / risk, 3), closed_on=dates[kk])
            sig['last'] = {'date': dates[min(k, end)], 'price': px[min(k, end)]}
            busy_until = k if sig['closed'] else len(px)
            out.append(sig)
    return out

def stats(sigs):
    t = [s for s in sigs if s['closed'] and s['r'] is not None]
    return {'closed_trades': len(t), 'wins': sum(1 for s in t if s['r'] > 0), 'total_r': round(sum(s['r'] for s in t), 2),
            'avg_r': round(sum(s['r'] for s in t) / len(t), 3) if t else None, 'open': sum(1 for s in sigs if not s['closed']),
            'expired': sum(1 for s in sigs if s['closed'] and s['r'] is None)}

if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--data', required=True); ap.add_argument('--extra'); ap.add_argument('--start', default='2026-12-18'); ap.add_argument('--out', required=True)
    a = ap.parse_args()
    S = load(a.data, a.extra); sigs = run(S, a.start)
    res = {'rules': 'mech (see tools/mech_signals.py)', 'start': a.start, 'data_to': {k: v[-1][0] for k, v in S.items()},
           'signals': sigs, 'stats': stats(sigs)}
    json.dump(res, open(a.out, 'w'), indent=1)
    print(json.dumps({'data_to': res['data_to'], 'stats': res['stats'], 'new_this_run': [s['signal_id'] for s in sigs if s['issued'] == max([x['issued'] for x in sigs] or [''])]}, indent=1))

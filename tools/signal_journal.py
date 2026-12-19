#!/usr/bin/env python3
"""Signal journal and lessons (Alex, 19 Dec 2026: "learn from the winning trades" — and, to avoid survivorship, from the
losers and expired ones too).

Three jobs, all from daily closes, nothing personal in or out:
  journal  For every signal in the tracker, the facts at the moment it was issued (only data up to that day) plus how it
           went: side of the 200-day average vs the trade, distance from it in ATR, the month's move in the trade's
           direction, 50/200 alignment, volatility, setup family, zone and stop distance in ATR, weekday, report type,
           days to fill, days held, and how far it went for (MFE) and against (MAE) in R while open. Fields the scan
           fills by hand (news catalyst, Fed/CPI/jobs in the window, VIX) are kept from earlier runs.
  lessons  Closed signals grouped by each feature: n, winners, average R. Expired signals counted apart.
  history  The same features on every Friday close since the data starts, for a long AND a short trade at the close
           (stop 1.5 ATR + 1.5 ATR beyond, 1.5R / 3R targets, half off at T1, 60-day time exit, v2 scoring), so a lesson
           seen in 20 live trades can be checked on thousands before it becomes a rule. Rules change only as a new
           version (v3) that Alex approves.

Prices: --prices <json> = {"<asset name or alias>": [["YYYY-MM-DD", close], ...]}. build_prices() makes it from the
FlowFin export (want_prices daily series) and the public GitHub datasets (oil-prices, exchange-rates).

Usage:
  signal_journal.py prices  --export "FlowFin ideas (from app).json" --data <dir with oil-prices/, exchange-rates/> --out prices.json
  signal_journal.py journal --signals signals.json --prices prices.json [--old journal.json] --out journal.json
  signal_journal.py lessons --journal journal.json [--history history.json] --out lessons.json
  signal_journal.py history --prices prices.json --out history.json
"""
import argparse, bisect, csv, datetime as dt, json, re, statistics as st, sys

# tracker asset name -> price key (Yahoo symbol in the FlowFin export, or a dataset name)
ALIASES = {
    'gold': 'GC=F', 'xau': 'GC=F', 'silver': 'SI=F', 'copper': 'HG=F', 'wti': 'CL=F', 'brent': 'BZ=F',
    'bitcoin': 'BTC-USD', 'btc': 'BTC-USD', 'ether': 'ETH-USD', 'eth': 'ETH-USD', 'solana': 'SOL-USD', 'sol': 'SOL-USD',
    'eur/usd': 'EURUSD=X', 'usd/chf': 'CHF=X', 'eur/chf': 'EURCHF=X', 'gbp/usd': 'GBPUSD=X', 'usd/jpy': 'JPY=X',
    's&p 500': '^GSPC', 'nasdaq 100': '^NDX', 'dow': '^DJI', 'dax': '^GDAXI', 'smi': '^SSMI', 'nikkei': '^N225',
    'micron': 'MU',
}
CLASS = {'GC=F': 'metal', 'SI=F': 'metal', 'HG=F': 'metal', 'CL=F': 'oil', 'BZ=F': 'oil', 'BTC-USD': 'crypto',
         'ETH-USD': 'crypto', 'SOL-USD': 'crypto', 'EURUSD=X': 'fx', 'CHF=X': 'fx', 'EURCHF=X': 'fx', 'GBPUSD=X': 'fx',
         'JPY=X': 'fx', '^GSPC': 'index', '^NDX': 'index', '^DJI': 'index', '^GDAXI': 'index', '^SSMI': 'index', '^N225': 'index'}
WANT_DAILY = ['GC=F', 'SI=F', 'HG=F', 'CL=F', 'BZ=F', 'BTC-USD', 'ETH-USD', 'SOL-USD', 'EURUSD=X', 'CHF=X',
              'EURCHF=X', 'GBPUSD=X', 'JPY=X', '^GSPC', '^NDX', '^DJI', '^GDAXI', '^SSMI', '^N225', 'MU']


def key_for(asset):
    a = asset.lower()
    for k in sorted(ALIASES, key=len, reverse=True):
        if k in a: return ALIASES[k]
    return None


def family(setup):
    s = (setup or '').lower()
    if re.search(r'breakdown|breakout|reclaim', s): return 'retest of a break'
    if re.search(r'pullback|higher-low|lower-high|retracement|flag', s): return 'pullback in trend'
    if re.search(r'fade|resistance', s): return 'fade at resistance'
    if re.search(r'support|floor|range|200-day', s): return 'buy at support / range floor'
    return 'other'


def build_prices(export, data):
    P = {}
    j = json.load(open(export)) if export else {}
    for k, v in ((j.get('prices') or {}).get('series') or {}).items():
        if '@' in k or v.get('error') or not v.get('dates'): continue
        P[k] = [[d, c] for d, c in zip(v['dates'], v['closes']) if c]
    if data:   # long histories for the history test (FRED-based, local currency per USD)
        for name, f in (('CL=F', 'wti-daily.csv'), ('BZ=F', 'brent-daily.csv')):
            try:
                rows = [[r['Date'], float(r['Price'])] for r in csv.DictReader(open(f'{data}/oil-prices/data/{f}')) if r['Price'] not in ('', '0')]
                P[name] = merge(rows, P.get(name, []))
            except (OSError, ValueError, KeyError): pass
        fx = {}
        try:
            for r in csv.DictReader(open(f'{data}/exchange-rates/data/daily.csv')):
                if r['Country'] in ('Euro', 'Switzerland', 'United Kingdom', 'Japan'):
                    try: fx.setdefault(r['Country'], {})[r['Date']] = float(r['Exchange rate'])
                    except ValueError: pass
        except OSError: pass
        if fx:
            inv = lambda m: [[d, 1 / v] for d, v in sorted(m.items()) if v]
            P['EURUSD=X'] = merge(inv(fx.get('Euro', {})), P.get('EURUSD=X', []))
            P['GBPUSD=X'] = merge(inv(fx.get('United Kingdom', {})), P.get('GBPUSD=X', []))
            P['CHF=X'] = merge([[d, v] for d, v in sorted(fx.get('Switzerland', {}).items())], P.get('CHF=X', []))
            P['JPY=X'] = merge([[d, v] for d, v in sorted(fx.get('Japan', {}).items())], P.get('JPY=X', []))
            eu, ch = fx.get('Euro', {}), fx.get('Switzerland', {})
            P['EURCHF=X'] = merge([[d, ch[d] / eu[d]] for d in sorted(eu) if d in ch and eu[d]], P.get('EURCHF=X', []))
    return P


def merge(old, new):
    m = {d: v for d, v in old}; m.update({d: v for d, v in new})
    return [[d, m[d]] for d in sorted(m)]


class Series:
    def __init__(self, rows):
        self.d = [r[0] for r in rows]; self.p = [float(r[1]) for r in rows]
    def idx(self, day):   # last index on or before day
        return bisect.bisect_right(self.d, day) - 1
    def feat(self, i):
        p = self.p
        if i < 200: return None
        atr = 1.25 * st.mean(abs(p[k] - p[k - 1]) for k in range(i - 13, i + 1))
        ma200, ma50 = st.mean(p[i - 199:i + 1]), st.mean(p[i - 49:i + 1])
        lo20, hi20 = min(p[i - 19:i + 1]), max(p[i - 19:i + 1])
        return {'atr': atr, 'ma200': ma200, 'ma50': ma50, 'ch21': p[i] / p[i - 21] - 1, 'lo20': lo20, 'hi20': hi20, 'px': p[i]}


def features(f, s, px_ref=None):
    """f from Series.feat, s = +1 long / -1 short."""
    px = px_ref if px_ref else f['px']
    side = 1 if px > f['ma200'] else -1
    return {
        'trend': 'with' if side == s else 'against',
        'dist200_atr': round((px - f['ma200']) / f['atr'] * s, 1),
        'ma50_200': 'aligned' if (f['ma50'] > f['ma200']) == (s > 0) else 'not aligned',
        'month_move': round(f['ch21'] * 100 * s, 1),           # % moved in the trade's direction over the last month
        'atr_pct': round(f['atr'] / px * 100, 2),
        'pos20': round((px - f['lo20']) / ((f['hi20'] - f['lo20']) or 1) * 100),   # where in the 20-day range (0 = low)
    }


def bucket(k, v):
    if v is None: return None
    if k == 'dist200_atr': return '< −3' if v < -3 else '−3…0' if v < 0 else '0…3' if v < 3 else '3…6' if v < 6 else '≥ 6'
    if k == 'month_move': return '< −8%' if v < -8 else '−8…−2%' if v < -2 else '−2…+2%' if v <= 2 else '+2…+8%' if v <= 8 else '> +8%'
    if k == 'stop_atr': return '< 1' if v < 1 else '1–2' if v < 2 else '2–3' if v < 3 else '≥ 3'
    if k == 'pos20': return 'bottom third' if v < 33 else 'middle' if v < 67 else 'top third'
    if k == 'atr_pct': return 'calm' if v < 0.8 else 'normal' if v < 1.8 else 'wild'
    return v


def journal(signals, P, old):
    oldby = {j['signal_id']: j for j in (old or [])}
    series = {k: Series(v) for k, v in P.items() if len(v) > 220}
    out = []
    for s in signals:
        sid = s['signal_id']; k = key_for(s.get('asset', '')); d = +1 if str(s.get('direction', '')).lower().startswith('l') else -1
        j = {'signal_id': sid, 'asset': s.get('asset'), 'class': CLASS.get(k, (s.get('asset_class') or '').lower()), 'direction': s.get('direction'),
             'report': 'monthly' if '-M-' in sid else 'weekly', 'rules': s.get('rules'), 'setup': s.get('setup'), 'family': family(s.get('setup')),
             'issued': s.get('issued'), 'weekday': dt.date.fromisoformat(s['issued']).strftime('%a') if s.get('issued') else None,
             'result': s.get('result'), 'r': s.get('r'), 'closed': s.get('closed'), 'filled': s.get('filled')}
        for keep in ('news', 'event_in_window', 'vix', 'note'):      # filled by the scan, kept across runs
            if oldby.get(sid, {}).get(keep) is not None: j[keep] = oldby[sid][keep]
        S = series.get(k)
        if S and s.get('issued'):
            i = S.idx(s['issued'])
            f = S.feat(i) if i >= 0 else None
            if f:
                j.update(features(f, d, float(s.get('ref_price') or f['px'])))
                e = float(s.get('entry') or (float(s['entry_low']) + float(s['entry_high'])) / 2)
                risk = abs(e - float(s['stop'])) or 1e-9
                j['stop_atr'] = round(risk / f['atr'], 1)
                j['zone_atr'] = round((float(s.get('ref_price') or f['px']) - e) * d / f['atr'], 1)   # how far price had to come back
                j['t1_r'] = s.get('r_target1')
                if s.get('filled'):
                    i0 = S.idx(s['filled']); i1 = S.idx(s.get('closed_on') or ('9999' if not s.get('closed') else s['filled']))
                    if s.get('closed') and not s.get('closed_on'): i1 = min(len(S.p) - 1, i0 + 60)
                    path = [(p - e) * d / risk for p in S.p[i0:i1 + 1]] or [0]
                    # without a recorded exit day, end the path where the result says it ended (first close past the stop,
                    # or past target 2), so MAE/MFE describe the trade and not what came after it
                    res = str(s.get('result') or '')
                    cut = None
                    if res.startswith('Stopped'): cut = next((n for n, x in enumerate(path) if x <= -1), None)
                    elif res.startswith('Target 2') and s.get('r_target2'): cut = next((n for n, x in enumerate(path) if x >= float(s['r_target2'])), None)
                    if cut is not None: path = path[:cut + 1]
                    j['mfe_r'] = round(max(path), 2); j['mae_r'] = round(min(path), 2)
                    j['days_to_fill'] = (dt.date.fromisoformat(s['filled']) - dt.date.fromisoformat(s['issued'])).days
                    j['days_held'] = i1 - i0 if s.get('closed') else None
        out.append(j)
    return out


FEATS = ['trend', 'family', 'ma50_200', 'dist200_atr', 'month_move', 'pos20', 'atr_pct', 'stop_atr', 'class', 'direction', 'report', 'weekday', 'event_in_window']


def group(rows, feats=FEATS):
    out = {}
    for f in feats:
        g = {}
        for r in rows:
            b = bucket(f, r.get(f))
            if b is None: continue
            g.setdefault(str(b), []).append(r['r'])
        out[f] = {b: {'n': len(v), 'win': round(sum(1 for x in v if x > 0) / len(v), 2), 'avg_r': round(st.mean(v), 2), 'total_r': round(sum(v), 2)}
                  for b, v in sorted(g.items())}
    return out


def lessons(J, H=None):
    closed = [j for j in J if j.get('closed') and j.get('r') is not None]
    res = {'closed': len(closed), 'expired': sum(1 for j in J if j.get('closed') and j.get('r') is None),
           'winners': [{k: j.get(k) for k in ('signal_id', 'family', 'trend', 'dist200_atr', 'month_move', 'mfe_r', 'r')} for j in closed if j['r'] > 0],
           'near_misses': [{k: j.get(k) for k in ('signal_id', 'family', 'mfe_r', 'r')} for j in closed if j['r'] < 0 and (j.get('mfe_r') or 0) >= 1],
           'live': group(closed), 'note': 'Live groups under ~30 trades are anecdotes; check them against "history" before any rule change.'}
    if H: res['history'] = H.get('groups')
    return res


def history(P):
    """Every Friday close, a long and a short at the close: stop = 3 ATR away (1.5 ATR beyond a 1.5 ATR level), T1 1.5R,
    T2 3R, half off at T1 then stop to entry, 60-day time exit. v2 scoring on closes."""
    rows = []
    for k, v in P.items():
        if len(v) < 400: continue
        S = Series(v); p = S.p
        for i in range(210, len(p) - 61, 1):
            if dt.date.fromisoformat(S.d[i]).weekday() != 4: continue
            f = S.feat(i)
            for s in (1, -1):
                e = p[i]; risk = 3 * f['atr']; stp = e - s * risk; t1, t2 = e + s * 1.5 * risk, e + s * 3 * risk
                banked, r = 0.0, None
                for kk in range(i + 1, i + 61):
                    x = p[kk]
                    # stops fill at the close that crossed them (a gap costs more than 1R); targets fill at their level
                    if not banked:
                        if (x - stp) * s <= 0: r = (x - e) * s / risk; break
                        if (x - t1) * s >= 0: banked = 0.75; stp = e
                    else:
                        if (x - t2) * s >= 0: r = 2.25; break
                        if (x - stp) * s <= 0: r = 0.75 + 0.5 * (x - e) * s / risk; break
                if r is None: r = banked + (0.5 if banked else 1) * (p[i + 60] - e) * s / risk
                ft = features(f, s); ft.update({'r': round(r, 3), 'class': CLASS.get(k, 'other'), 'direction': 'Long' if s > 0 else 'Short', 'stop_atr': 3.0})
                rows.append(ft)
    feats = ['trend', 'ma50_200', 'dist200_atr', 'month_move', 'pos20', 'atr_pct', 'class', 'direction']
    g = group(rows, feats)
    # the combinations the live rules care about
    combo = {}
    for r in rows:
        c = f"{r['trend']} trend · {bucket('pos20', r['pos20'])} of 20-day range"
        combo.setdefault(c, []).append(r['r'])
    g['trend × range position'] = {c: {'n': len(v), 'win': round(sum(1 for x in v if x > 0) / len(v), 2), 'avg_r': round(st.mean(v), 3)} for c, v in sorted(combo.items())}
    return {'trades': len(rows), 'assets': sorted(k for k, v in P.items() if len(v) >= 400), 'groups': g,
            'note': 'Entries at Friday closes in both directions, so the averages show which conditions help or hurt, not a strategy.'}


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('cmd', choices=['prices', 'journal', 'lessons', 'history'])
    for a in ('--export', '--data', '--signals', '--prices', '--old', '--journal', '--history', '--out'): ap.add_argument(a)
    a = ap.parse_args()
    if a.cmd == 'prices': res = build_prices(a.export, a.data)
    elif a.cmd == 'journal':
        S = json.load(open(a.signals)); S = S if isinstance(S, list) else S.get('rows', [])
        old = json.load(open(a.old)) if a.old else None
        res = journal(S, json.load(open(a.prices)), old.get('journal') if isinstance(old, dict) else old)
        res = {'v': 1, 'made': dt.date.today().isoformat(), 'journal': res}
    elif a.cmd == 'lessons':
        J = json.load(open(a.journal)); J = J['journal'] if isinstance(J, dict) else J
        res = lessons(J, json.load(open(a.history)) if a.history else None)
    else: res = history(json.load(open(a.prices)))
    json.dump(res, open(a.out, 'w'), indent=1, ensure_ascii=False)
    print(a.cmd, 'written', a.out, (len(res) if isinstance(res, (list, dict)) else ''))


if __name__ == '__main__':
    main()

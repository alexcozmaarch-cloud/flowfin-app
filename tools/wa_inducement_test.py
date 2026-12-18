"""Waqar Asim's inducement approach as published in two write-ups (fxreplay.com, forex.in.rs), written as fixed rules
(WA-v1, 18.12.2026) so it can be tested. Works on any bar size (1m, 5m, 15m, 1h); bars in UTC.

Windows   Frankfurt/London open 07:00-10:00 London time; early New York 08:00-10:00 New York time.
Levels    previous day high/low and previous week high/low (London days); for New York also the London session
          high/low (07:00 London to 08:00 New York). Asia high/low alone is NOT a level ("usually not enough").
          A level counts only while it is fresh: not traded through earlier that day.
Sweep     price trades through a fresh level inside a window (low below a low = long setup; high above a high = short).
Reclaim   a close back on the other side of the level within 30 minutes.
Displace  within 60 minutes after the reclaim, a candle in the trade's direction whose body is at least 1.5 x the
          average body of the 20 bars before, that also closes beyond every high (long) / low (short) made since
          the sweep (= the structure break).
Entry     A: at that candle's close. B: a limit at the middle of that candle, valid for 60 minutes.
Stop      1 pip beyond the sweep's extreme.
Exits     1R · 3R · BE at 1R then 3R · half at 3R then 10R (rest to breakeven) - each with a time exit at
          21:00 London (intraday) and, for the 3R/10R ones, also a 3-day swing version.
Limits    one trade per window, so at most 2 a day. Costs 1 pip a trade. Stop and target in the same bar = stop.
Baselines the same entries and stops with a coin-flip direction; and the sweep+reclaim alone (no displacement).
"""
import json, math, random, sys
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
import numpy as np
import pandas as pd

PIP = 1e-4; COST = 1 * PIP
LON, NY = ZoneInfo('Europe/London'), ZoneInfo('America/New_York')


def load_csv(path):
    d = pd.read_csv(path)
    tcol = [c for c in d.columns if c.lower() in ('time', 'date', 'datetime', 'timestamp')][0]
    d.index = pd.to_datetime(d[tcol], utc=True); d.columns = [c.lower() for c in d.columns]
    return d[['open', 'high', 'low', 'close']].sort_index()


def day_levels(d):
    """Previous London-day and previous week highs/lows, per London date."""
    lon = d.tz_convert(LON)
    daily = lon.resample('1D').agg({'high': 'max', 'low': 'min'}).dropna()
    weekly = lon.resample('W-FRI').agg({'high': 'max', 'low': 'min'}).dropna()
    out = {}
    for i in range(1, len(daily)):
        day = daily.index[i].date()
        wk = weekly[weekly.index < daily.index[i] - pd.Timedelta(days=daily.index[i].weekday())]
        out[day] = {'PDH': daily.high.iloc[i - 1], 'PDL': daily.low.iloc[i - 1],
                    'PWH': wk.high.iloc[-1] if len(wk) else None, 'PWL': wk.low.iloc[-1] if len(wk) else None}
    return out


def simulate(H, L, C, T, i0, d, entry, stop, mode, end_t):
    """Walk bars after i0. Returns R after costs, or None if still open at the end of the data."""
    risk = abs(entry - stop); cost = COST / risk
    n = len(C); st = stop; banked = 0.0; half = False; be_moved = False
    tgt = {'1R': 1, '3R': 3, 'BE1-3R': 3, 'half3-10R': 3}[mode]
    for j in range(i0 + 1, n):
        if T[j] >= end_t:
            px = C[j - 1]; r = d * (px - entry) / risk
            return (banked + 0.5 * r if half else r) - cost
        hi, lo = H[j], L[j]
        stop_hit = lo <= st if d > 0 else hi >= st
        lvl = entry + d * tgt * risk
        tgt_hit = hi >= lvl if d > 0 else lo <= lvl
        if stop_hit:
            r_stop = d * (st - entry) / risk
            return (banked + 0.5 * r_stop if half else r_stop) - cost
        if mode == 'BE1-3R' and not be_moved and ((hi >= entry + risk) if d > 0 else (lo <= entry - risk)):
            be_moved = True; st = entry
        if tgt_hit:
            if mode == 'half3-10R' and not half:
                half = True; banked = 0.5 * 3; st = entry; tgt = 10; continue
            return (banked + 0.5 * tgt if half else tgt) - cost
    return None


def find_setups(d):
    bar = (d.index[1] - d.index[0]).total_seconds() / 60
    k_rec = max(1, math.ceil(30 / bar)); k_disp = max(1, math.ceil(60 / bar))
    H, L, O, C = d.high.values, d.low.values, d.open.values, d.close.values
    T = d.index.values.astype('datetime64[s]').astype(np.int64)
    body = np.abs(C - O); avgb = pd.Series(body).rolling(20).mean().shift(1).values
    levels = day_levels(d)
    lon_dates = d.index.tz_convert(LON).date
    out = []
    for day in sorted(set(lon_dates)):
        if day not in levels or datetime(day.year, day.month, day.day).weekday() >= 5: continue
        lv0 = levels[day]
        dstart = int(datetime(day.year, day.month, day.day, 0, tzinfo=LON).timestamp())
        wins = [('London', int(datetime(day.year, day.month, day.day, 7, tzinfo=LON).timestamp()), int(datetime(day.year, day.month, day.day, 10, tzinfo=LON).timestamp())),
                ('New York', int(datetime(day.year, day.month, day.day, 8, tzinfo=NY).timestamp()), int(datetime(day.year, day.month, day.day, 10, tzinfo=NY).timestamp()))]
        end_intraday = int(datetime(day.year, day.month, day.day, 21, tzinfo=LON).timestamp())
        ia = np.searchsorted(T, dstart); taken = set()
        for name, ws, we in wins:
            lv = {k: v for k, v in lv0.items() if v is not None}
            if name == 'New York':
                a, b = np.searchsorted(T, wins[0][1]), np.searchsorted(T, ws)
                if b > a: lv['LSH'], lv['LSL'] = H[a:b].max(), L[a:b].min()
            i_ws, i_we = np.searchsorted(T, ws), np.searchsorted(T, we)
            # freshness: levels traded through between midnight and the window start are spent
            pre_h = H[ia:i_ws].max() if i_ws > ia else -1e9; pre_l = L[ia:i_ws].min() if i_ws > ia else 1e9
            fresh = {k: v for k, v in lv.items() if k not in taken and not ((k.endswith('H') and pre_h > v) or (k.endswith('L') and pre_l < v))}
            done = False
            for i in range(i_ws, min(i_we, len(C))):
                if done: break
                for k, v in sorted(fresh.items()):
                    side = 1 if k.endswith('L') else -1      # sweep of a low -> long
                    swept = L[i] < v if side > 0 else H[i] > v
                    if not swept: continue
                    taken.add(k)
                    # reclaim within k_rec bars (same bar counts)
                    ir = next((j for j in range(i, min(i + k_rec + 1, len(C))) if (C[j] > v if side > 0 else C[j] < v)), None)
                    if ir is None: continue
                    rec = {'sess': name, 'level': k, 't_sweep': T[i], 'dir': side, 'end_intraday': end_intraday,
                           'reclaim_i': ir, 'ext': L[i:ir + 1].min() if side > 0 else H[i:ir + 1].max()}
                    rec['ext_reclaim'] = rec['ext']   # what was known at the reclaim close
                    # displacement + structure break
                    idisp = None
                    for j in range(ir, min(ir + k_disp + 1, len(C))):
                        ext = L[i:j + 1].min() if side > 0 else H[i:j + 1].max()
                        big = body[j] >= 1.5 * avgb[j] if not np.isnan(avgb[j]) else False
                        dirok = (C[j] > O[j]) if side > 0 else (C[j] < O[j])
                        brk = (C[j] > H[i:j].max()) if (side > 0 and j > i) else (C[j] < L[i:j].min()) if (side < 0 and j > i) else False
                        if big and dirok and brk:
                            idisp = j; rec['ext'] = ext; break
                    rec['disp_i'] = idisp
                    out.append(rec); done = True; break
    return out, (H, L, O, C, T), k_disp


def trades(setups, arr, k_disp, entry_kind, rng=None, need_disp=True):
    H, L, O, C, T = arr; res = []
    for s in setups:
        if need_disp and s['disp_i'] is None: continue
        i = s['disp_i'] if need_disp else s['reclaim_i']
        d = s['dir'] if rng is None else rng.choice([1, -1])
        if entry_kind == 'A':
            ie, entry = i, C[i]
        else:
            mid = (O[i] + C[i]) / 2; ie = None
            for j in range(i + 1, min(i + k_disp + 1, len(C))):
                if (L[j] <= mid) if s['dir'] > 0 else (H[j] >= mid): ie = j; break
            if ie is None: continue
            entry = mid
        entry += d * COST / 2 * 0   # cost is charged in simulate()
        stop = (s['ext'] if need_disp else s['ext_reclaim']) - s['dir'] * PIP
        if rng is not None: stop = entry - d * abs(entry - stop)
        risk = abs(entry - stop)
        if risk < 1 * PIP: continue
        row = {'sess': s['sess'], 'level': s['level'], 'risk_pips': risk / PIP, 't': int(T[ie])}
        for mode in ('1R', '3R', 'BE1-3R', 'half3-10R'):
            row[mode + ' day'] = simulate(H, L, C, T, ie, d, entry, stop, mode, s['end_intraday'])
            if mode != '1R': row[mode + ' 3d'] = simulate(H, L, C, T, ie, d, entry, stop, mode, int(T[ie]) + 3 * 86400)
        res.append(row)
    return res


def summ(rows, col):
    rs = [r[col] for r in rows if r.get(col) is not None]
    if not rs: return None
    return {'n': len(rs), 'win': round(sum(x > 0 for x in rs) / len(rs), 3), 'avg_r': round(float(np.mean(rs)), 3),
            'total_r': round(float(np.sum(rs)), 1), 'se': round(float(np.std(rs) / math.sqrt(len(rs))), 3)}


def report(d, label=''):
    setups, arr, kd = find_setups(d)
    cols = ['1R day', '3R day', '3R 3d', 'BE1-3R day', 'half3-10R day', 'half3-10R 3d']
    sets = {'A: entry on the displacement close': trades(setups, arr, kd, 'A'),
            'B: limit at the middle of that candle': trades(setups, arr, kd, 'B'),
            'coin flip (A entries and stops)': trades(setups, arr, kd, 'A', rng=random.Random(5)),
            'sweep + reclaim only (no displacement)': trades(setups, arr, kd, 'A', need_disp=False)}
    out = {'label': label, 'bars': len(d), 'from': str(d.index[0])[:10], 'to': str(d.index[-1])[:10],
           'sweeps': len(setups), 'with_displacement': sum(1 for s in setups if s['disp_i'] is not None), 'sets': {}}
    A = sets['A: entry on the displacement close']
    if A: out['median_stop_pips'] = round(float(np.median([r['risk_pips'] for r in A])), 1)
    for k, rows in sets.items(): out['sets'][k] = {c: summ(rows, c) for c in cols}
    out['A_by_session'] = {s: {c: summ([r for r in A if r['sess'] == s], c) for c in ('1R day', '3R day', 'half3-10R day')} for s in ('London', 'New York')}
    out['A_by_year'] = {}
    for r in A: r['y'] = datetime.fromtimestamp(r['t'], timezone.utc).year
    for y in sorted(set(r['y'] for r in A)): out['A_by_year'][y] = {c: summ([r for r in A if r['y'] == y], c) for c in ('1R day', '3R day')}
    return out


if __name__ == '__main__':
    d = load_csv(sys.argv[1])
    if len(sys.argv) > 3: d = d.resample(sys.argv[3]).agg({'open': 'first', 'high': 'max', 'low': 'min', 'close': 'last'}).dropna()
    r = report(d, sys.argv[1]); json.dump(r, open(sys.argv[2], 'w'), indent=1, default=str)
    print(json.dumps({k: r[k] for k in ('bars', 'from', 'to', 'sweeps', 'with_displacement', 'median_stop_pips') if k in r}))
    for k, v in r['sets'].items(): print(k, {c: (x and (x['n'], x['win'], x['avg_r'])) for c, x in v.items()})

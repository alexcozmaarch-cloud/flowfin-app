"""Session-open inducements on EUR/USD: scan 1 hour after the London open and 1 hour after the New York open.

London: reference = the Asian range (00:00 London to the 08:00 London open). New York: reference = the London
session so far (08:00 London to the 08:00 New York open, the FX open). During the first hour after the open, price
trades through one side of the reference range; at the scan (09:00 local) it is back inside -> trade back the other
way. Long if the low was swept, short if the high was swept, skip if both.
Entry at the scan price + half the spread; stop 1 pip past the sweep's extreme; targets 1R and 3R; time exits from
1 hour to 5 days. Costs 1 pip per trade. Same-bar stop and target -> stop.
Baselines: at the same scans every day, (a) trend direction, no sweep needed, (b) coin flip; both with the median
stop of the real signals.
"""
import json, random, statistics, sys
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
import pandas as pd

PIP = 1e-4; COST = 1 * PIP
LON, NY = ZoneInfo('Europe/London'), ZoneInfo('America/New_York')
HOLDS = [1, 2, 3, 4, 6, 8, 12, 24, 48, 72, 120]   # hours
RRS = [1, 3]


def load(path):
    d = pd.read_csv(path, parse_dates=['time']).set_index('time').sort_index()
    d.index = d.index.tz_localize('UTC')
    return d[['open', 'high', 'low', 'close']]


def trend_series(d):
    daily = d['close'].resample('1D').last().dropna()
    sma = daily.rolling(50).mean()
    h4 = d['close'].resample('4h').last().dropna(); e4 = h4.ewm(span=50, adjust=False).mean()
    tD = (daily > sma).astype(int) - (daily < sma).astype(int); tD[sma.isna()] = 0
    t4 = (h4 > e4).astype(int) - (h4 < e4).astype(int)
    # known after the bar closes
    tD.index = tD.index + timedelta(days=1); t4.index = t4.index + timedelta(hours=4)
    return tD, t4


def at(series, t):
    s = series[series.index <= t]
    return int(s.iloc[-1]) if len(s) else 0


def path_result(d, t0, direction, entry, stop, rr, hold_h):
    risk = abs(entry - stop); tgt = entry + direction * rr * risk
    seg = d[(d.index >= t0) & (d.index < t0 + timedelta(hours=hold_h))]
    for ts, b in seg.iterrows():
        if (b.low <= stop) if direction > 0 else (b.high >= stop): return -1 - COST / risk, (ts - t0).total_seconds() / 3600 + 1
        if (b.high >= tgt) if direction > 0 else (b.low <= tgt): return rr - COST / risk, (ts - t0).total_seconds() / 3600 + 1
    if not len(seg): return None, None
    last = seg.iloc[-1]
    if t0 + timedelta(hours=hold_h) > d.index[-1]: return None, None   # still running at the end of the data
    return direction * (last.close - entry) / risk - COST / risk, hold_h


def scans(d):
    days = sorted(set(d.index.tz_convert(LON).date))
    out = []
    for day in days:
        if datetime(day.year, day.month, day.day).weekday() >= 5: continue
        lo_open = datetime(day.year, day.month, day.day, 8, tzinfo=LON).astimezone(timezone.utc)
        ny_open = datetime(day.year, day.month, day.day, 8, tzinfo=NY).astimezone(timezone.utc)
        asia_start = datetime(day.year, day.month, day.day, 0, tzinfo=LON).astimezone(timezone.utc)
        out.append(('London', asia_start, lo_open))
        out.append(('New York', lo_open, ny_open))
    return out


def run(d):
    tD, t4 = trend_series(d)
    sig, base_times = [], []
    for sess, ref_from, opn in scans(d):
        ref = d[(d.index >= ref_from) & (d.index < opn)]
        first = d[(d.index >= opn) & (d.index < opn + timedelta(hours=1))]
        if len(ref) < 3 or not len(first): continue
        scan_t = opn + timedelta(hours=1)
        if not len(d[d.index >= scan_t]): continue
        hi, lo = ref.high.max(), ref.low.min()
        px = first.close.iloc[-1]
        trend = at(tD, scan_t) if at(tD, scan_t) == at(t4, scan_t) else 0
        base_times.append((sess, scan_t, px, trend))
        took_lo, took_hi = first.low.min() < lo, first.high.max() > hi
        if took_lo == took_hi: continue
        dirn = 1 if took_lo else -1
        back = px > lo if dirn > 0 else px < hi
        if not back: continue
        ext = first.low.min() if dirn > 0 else first.high.max()
        entry = px + dirn * COST / 2; stop = ext - dirn * PIP
        if abs(entry - stop) < 2 * PIP: continue
        sig.append({'sess': sess, 't': scan_t, 'dir': dirn, 'entry': entry, 'stop': stop, 'trend': trend,
                    'risk_pips': abs(entry - stop) / PIP})
    return sig, base_times


def table(d, sig, label):
    rows = []
    for rr in RRS:
        for h in HOLDS:
            rs, hits = [], []
            for s in sig:
                r, took = path_result(d, s['t'], s['dir'], s['entry'], s['stop'], rr, h)
                if r is None: continue
                rs.append(r)
            if not rs: continue
            rows.append({'set': label, 'rr': rr, 'hold_h': h, 'n': len(rs), 'win': round(sum(r > 0 for r in rs) / len(rs), 3),
                         'avg_r': round(sum(rs) / len(rs), 3), 'total_r': round(sum(rs), 1)})
    return rows


def time_to_hit(d, sig, rr):
    t_win, t_loss = [], []
    for s in sig:
        r, took = path_result(d, s['t'], s['dir'], s['entry'], s['stop'], rr, 120)
        if r is None or took is None: continue
        if r > rr - 1: t_win.append(took)
        elif r < -0.99: t_loss.append(took)
    q = lambda x: [round(v, 1) for v in statistics.quantiles(x, n=4)] if len(x) >= 4 else x
    return {'rr': rr, 'targets': len(t_win), 'target_hours_q1_med_q3': q(t_win), 'stops': len(t_loss), 'stop_hours_q1_med_q3': q(t_loss)}


def baseline(d, base_times, med_risk, mode, seed=3):
    rng = random.Random(seed); sig = []
    for sess, t, px, trend in base_times:
        dirn = trend if mode == 'trend' else rng.choice([1, -1])
        if dirn == 0: continue
        entry = px + dirn * COST / 2
        sig.append({'sess': sess, 't': t, 'dir': dirn, 'entry': entry, 'stop': entry - dirn * med_risk * PIP})
    return sig


if __name__ == '__main__':
    d = load(sys.argv[1])
    sig, bt = run(d)
    med = statistics.median(s['risk_pips'] for s in sig)
    out = {'bars': len(d), 'from': str(d.index[0]), 'to': str(d.index[-1]), 'scans': len(bt), 'signals': len(sig),
           'by_session': {k: sum(1 for s in sig if s['sess'] == k) for k in ('London', 'New York')},
           'median_stop_pips': round(med, 1), 'rows': []}
    sets = {'all sweeps': sig, 'London': [s for s in sig if s['sess'] == 'London'], 'New York': [s for s in sig if s['sess'] == 'New York'],
            'with trend': [s for s in sig if s['trend'] == s['dir']], 'against trend': [s for s in sig if s['trend'] == -s['dir']],
            'baseline: trend, no sweep': baseline(d, bt, med, 'trend'), 'baseline: coin flip': baseline(d, bt, med, 'coin')}
    for k, v in sets.items(): out['rows'] += table(d, v, k)
    out['time_to_hit'] = [time_to_hit(d, sig, rr) for rr in RRS]
    json.dump(out, open(sys.argv[2], 'w'), indent=1, default=str)
    df = pd.DataFrame(out['rows'])
    print({k: out[k] for k in ('bars', 'from', 'to', 'scans', 'signals', 'by_session', 'median_stop_pips')})
    print(df.pivot_table(index=['set', 'rr'], columns='hold_h', values='avg_r').round(2).to_string())
    print(df[df.hold_h == 24][['set', 'rr', 'n', 'win']].to_string(index=False))
    print(out['time_to_hit'])

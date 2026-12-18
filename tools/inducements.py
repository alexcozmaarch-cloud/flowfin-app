#!/usr/bin/env python3
"""EUR/USD inducement tracker (rules ind-v1, frozen 18.12.2026).

Finds price inducements ("liquidity sweeps") on the 5m, 15m and 1h charts, takes only the ones that agree with
the bigger charts, and scores each one with fixed entry, stop, target and time exit. No hindsight: every check uses
bars that had closed at the time. Plain Python, no packages.

RULES (ind-v1) - do not change them; a new idea becomes ind-v2 and is tracked separately.
  Bias (bigger charts, closed bars only)
    5m and 15m signals: 1h close vs its 50-bar EMA and 4h close vs its 50-bar EMA. Both above = longs only,
    both below = shorts only, otherwise no trades.
    1h signals: 4h close vs its 50-bar EMA and daily close vs its 50-day average, same rule.
  Inducement (long; short is the mirror)
    A swing low = a bar whose low is the lowest of the 3 bars either side (known 3 bars later).
    The newest swing low not yet broken is the level. A bar trades below it and that bar, or the next one,
    closes back above it = the signal. Each level counts once.
  Trade
    Entry at the signal close plus half the spread. Stop below the sweep's lowest point by 0.1 x ATR(14).
    Target 1 = 2R. Hit stop first if both fall in one bar. Time exit after 36 bars (5m), 32 (15m), 48 (1h)
    at that close. Spread and costs 1 pip (0.0001) per round trip, taken off every result.
  Filters
    Signals only 07:00-17:00 UTC (London and New York). One open trade per chart at a time. Stops tighter
    than 2 pips or wider than 4 x ATR are skipped. No news filter in v1 (no free calendar to check against).
  Baselines (same charts, same exits)
    'bias only'  : same bias, entries at random in-session bars, stop = the median stop size of the real signals.
    'coin flip'  : the real signal times and stops, but a random direction.
    If inducements add anything, they beat both.

Usage:
  inducements.py --export "FlowFin ideas (from app).json" [--since 2026-12-18] [--merge last.json] [--out result.json]
  inducements.py --csv1h eurusd_1h.csv            (time,open,high,low,close; tests the 1h rules only)
"""
import argparse, bisect, csv, json, random, statistics, sys
from datetime import datetime, timezone

RULES = 'ind-v1'
FROZEN = '2026-12-18'
PIP = 0.0001
COST = 1.0 * PIP
SESSION = (7, 17)
TIME_EXIT = {'5m': 36, '15m': 32, '1h': 48}
SWING_K = 3
TARGET_R = 2.0


def ema(vals, n):
    out, k, e = [], 2 / (n + 1), None
    for v in vals:
        e = v if e is None else e + k * (v - e)
        out.append(e)
    return out


def sma(vals, n):
    out, s = [], 0.0
    for i, v in enumerate(vals):
        s += v
        if i >= n: s -= vals[i - n]
        out.append(s / n if i >= n - 1 else None)
    return out


def atr(b, n=14):
    tr = [b['h'][0] - b['l'][0]]
    for i in range(1, len(b['t'])):
        tr.append(max(b['h'][i] - b['l'][i], abs(b['h'][i] - b['c'][i - 1]), abs(b['l'][i] - b['c'][i - 1])))
    return ema(tr, n)


def resample(b, secs, step):
    """Group bars of length `step` into bars of `secs` (UTC-aligned). Each new bar is stamped with its close time."""
    out = {'t': [], 'o': [], 'h': [], 'l': [], 'c': [], 'close_t': []}
    cur = None
    for i, t in enumerate(b['t']):
        k = t // secs
        if cur != k:
            cur = k
            out['t'].append(k * secs); out['o'].append(b['o'][i]); out['h'].append(b['h'][i]); out['l'].append(b['l'][i]); out['c'].append(b['c'][i])
            out['close_t'].append(k * secs + secs)
        else:
            out['h'][-1] = max(out['h'][-1], b['h'][i]); out['l'][-1] = min(out['l'][-1], b['l'][i]); out['c'][-1] = b['c'][i]
    return out


def trend(b, n, use_sma=False):
    """List of (close time, +1/-1/0): close above/below its average, known once the bar has closed."""
    m = sma(b['c'], n) if use_sma else ema(b['c'], n)
    ct = b.get('close_t') or [t + (b['t'][1] - b['t'][0] if len(b['t']) > 1 else 0) for t in b['t']]
    res = []
    for i in range(len(b['t'])):
        if m[i] is None or i < n: res.append((ct[i], 0)); continue
        res.append((ct[i], 1 if b['c'][i] > m[i] else -1 if b['c'][i] < m[i] else 0))
    return res


def state_at(tr, t):
    """Trend reading from the newest bar that had closed by time t."""
    keys = [x[0] for x in tr] if not hasattr(tr, '_k') else tr._k
    i = bisect.bisect_right(keys, t) - 1
    return tr[i][1] if i >= 0 else 0


class Trend(list):
    def __init__(self, items):
        super().__init__(items); self._k = [x[0] for x in items]


def bias_fn(a, b):
    ta, tb = Trend(a), Trend(b)
    def f(t):
        x, y = state_at(ta, t), state_at(tb, t)
        return x if x == y and x != 0 else 0
    return f


def in_session(t):
    h = datetime.fromtimestamp(t, timezone.utc).hour
    return SESSION[0] <= h < SESSION[1]


def run_trade(b, i, d, entry, stop, tf):
    """Walk forward from bar i+1. Returns (result in R after costs, exit index, how)."""
    risk = abs(entry - stop)
    tgt = entry + d * TARGET_R * risk
    n = len(b['t'])
    last = min(n - 1, i + TIME_EXIT[tf])
    for j in range(i + 1, last + 1):
        hi, lo = b['h'][j], b['l'][j]
        hit_stop = lo <= stop if d > 0 else hi >= stop
        hit_tgt = hi >= tgt if d > 0 else lo <= tgt
        if hit_stop: return (-1.0 - COST / risk, j, 'stop')
        if hit_tgt: return (TARGET_R - COST / risk, j, 'target')
    if last < i + TIME_EXIT[tf]:
        return (None, last, 'open')
    return (d * (b['c'][last] - entry) / risk - COST / risk, last, 'time')


def find_signals(b, tf, bias):
    n = len(b['t']); a = atr(b)
    swings_lo, swings_hi = [], []   # (index, level, used)
    out, busy_until = [], -1
    for i in range(n):
        # a swing is known SWING_K bars after it formed
        p = i - SWING_K
        if p >= SWING_K:
            win_l = b['l'][p - SWING_K:p + SWING_K + 1]; win_h = b['h'][p - SWING_K:p + SWING_K + 1]
            # a swing is [bar, level, bar where price first went through it, counted]
            if b['l'][p] == min(win_l) and not (swings_lo and swings_lo[-1][1] == b['l'][p]): swings_lo.append([p, b['l'][p], None, False])
            if b['h'][p] == max(win_h) and not (swings_hi and swings_hi[-1][1] == b['h'][p]): swings_hi.append([p, b['h'][p], None, False])
        for s in swings_lo:
            if s[2] is None and s[0] < i and b['l'][i] < s[1]: s[2] = i
        for s in swings_hi:
            if s[2] is None and s[0] < i and b['h'][i] > s[1]: s[2] = i
        if i <= busy_until or i < 30: continue
        t = b['t'][i]
        if not in_session(t): continue
        d = bias(t)
        if d == 0: continue
        lv = None
        pool = swings_lo if d > 0 else swings_hi
        for s in reversed(pool):
            # still whole before this bar or the one before it (that is where the sweep can be)
            if s[3] or s[0] >= i - 1 or (s[2] is not None and s[2] < i - 1): continue
            lv = s; break
        if not lv: continue
        level = lv[1]
        # sweep in this bar or the one before, close back on the right side in this bar
        sw = None
        for j in (i - 1, i):
            if d > 0 and b['l'][j] < level: sw = j if sw is None else sw
            if d < 0 and b['h'][j] > level: sw = j if sw is None else sw
        if sw is None: continue
        back = b['c'][i] > level if d > 0 else b['c'][i] < level
        prev_back = (b['c'][i - 1] > level if d > 0 else b['c'][i - 1] < level) if sw == i - 1 else False
        if not back or prev_back: continue
        lv[3] = True
        ext = min(b['l'][sw:i + 1]) if d > 0 else max(b['h'][sw:i + 1])
        entry = b['c'][i] + d * COST / 2
        stop = ext - d * 0.1 * a[i]
        risk = abs(entry - stop)
        if risk < 2 * PIP or risk > 4 * a[i]: continue
        r, j, how = run_trade(b, i, d, entry, stop, tf)
        out.append({'tf': tf, 't': t, 'dir': 'long' if d > 0 else 'short', 'level': round(level, 5), 'entry': round(entry, 5),
                    'stop': round(stop, 5), 'target': round(entry + d * TARGET_R * risk, 5), 'risk_pips': round(risk / PIP, 1),
                    'r': None if r is None else round(r, 3), 'how': how, 'exit_t': b['t'][j], 'i': i})
        busy_until = j
    return out


def baselines(b, tf, bias, sigs, seed=7):
    rng = random.Random(seed)
    closed = [s for s in sigs if s['r'] is not None]
    if not closed: return {}
    med = statistics.median([s['risk_pips'] for s in closed]) * PIP
    # coin flip: same times and stop size, random direction
    coin = []
    for s in closed:
        d = rng.choice([1, -1]); i = s['i']; entry = b['c'][i] + d * COST / 2; stop = entry - d * s['risk_pips'] * PIP
        r, _, _ = run_trade(b, i, d, entry, stop, tf)
        if r is not None: coin.append(r)
    # bias only: random in-session bars with a bias, same count x5
    cand = [i for i in range(30, len(b['t'])) if in_session(b['t'][i]) and bias(b['t'][i]) != 0]
    bo = []
    for i in rng.sample(cand, min(len(cand), 5 * len(closed))):
        d = bias(b['t'][i]); entry = b['c'][i] + d * COST / 2; stop = entry - d * med
        r, _, _ = run_trade(b, i, d, entry, stop, tf)
        if r is not None: bo.append(r)
    return {'coin_flip': summary(coin), 'bias_only': summary(bo)}


def summary(rs):
    rs = [r for r in rs if r is not None]
    if not rs: return {'n': 0}
    return {'n': len(rs), 'win': round(sum(1 for r in rs if r > 0) / len(rs), 3), 'avg_r': round(sum(rs) / len(rs), 3), 'total_r': round(sum(rs), 2)}


def from_export(path):
    j = json.load(open(path))
    s = (j.get('prices') or {}).get('series') or {}
    get = lambda k: s.get(k) if s.get(k) and not s[k].get('error') else None
    d = get('EURUSD=X')
    daily = None
    if d:
        ts = [int(datetime.strptime(x, '%Y-%m-%d').replace(tzinfo=timezone.utc).timestamp()) for x in d['dates']]
        daily = {'t': ts, 'c': d['closes'], 'close_t': [t + 86400 for t in ts]}
    return {'5m': get('EURUSD=X@5m'), '15m': get('EURUSD=X@15m'), '1h': get('EURUSD=X@1h'), '1d': daily}


def from_csv1h(path):
    b = {'t': [], 'o': [], 'h': [], 'l': [], 'c': []}
    for row in csv.DictReader(open(path)):
        t = row.get('time') or row.get('Time') or row.get('date') or row.get('')
        ts = int(datetime.fromisoformat(t.replace('Z', '')).replace(tzinfo=timezone.utc).timestamp())
        b['t'].append(ts)
        for k, c in (('o', 'open'), ('h', 'high'), ('l', 'low'), ('c', 'close')):
            b[k].append(float(row.get(c) or row.get(c.capitalize())))
    return {'1h': b}


def analyse(data, since=None):
    h1 = data.get('1h'); res = {'rules': RULES, 'frozen': FROZEN, 'timeframes': {}, 'signals': []}
    if not h1: return dict(res, error='no 1h bars')
    h4 = resample(h1, 4 * 3600, 3600)
    dd = data.get('1d') or resample(h1, 86400, 3600)
    t4, tD = trend(h4, 50), trend(dd, 50, use_sma=True)
    h1c = dict(h1, close_t=[t + 3600 for t in h1['t']]); t1 = trend(h1c, 50)
    plan = {'1h': (h1, bias_fn(t4, tD)), '15m': (data.get('15m'), bias_fn(t1, t4)), '5m': (data.get('5m'), bias_fn(t1, t4))}
    for tf, (b, bias) in plan.items():
        if not b or len(b.get('t', [])) < 200: res['timeframes'][tf] = {'n': 0, 'note': 'no bars'}; continue
        sigs = find_signals(b, tf, bias)
        rs = [s['r'] for s in sigs]
        live = [s['r'] for s in sigs if since and datetime.fromtimestamp(s['t'], timezone.utc).strftime('%Y-%m-%d') >= since]
        res['timeframes'][tf] = {'bars': len(b['t']),
                                 'from': datetime.fromtimestamp(b['t'][0], timezone.utc).strftime('%Y-%m-%d'),
                                 'to': datetime.fromtimestamp(b['t'][-1], timezone.utc).strftime('%Y-%m-%d %H:%M'),
                                 'all': summary(rs), 'tracked_since_freeze': summary(live) if since else None,
                                 'open': sum(1 for s in sigs if s['r'] is None), **baselines(b, tf, bias, sigs)}
        for s in sigs:
            s.pop('i', None)
            s['time'] = datetime.fromtimestamp(s.pop('t'), timezone.utc).strftime('%Y-%m-%d %H:%M')
            s['exit'] = datetime.fromtimestamp(s.pop('exit_t'), timezone.utc).strftime('%Y-%m-%d %H:%M')
        res['signals'] += sigs
    res['signals'].sort(key=lambda s: s['time'])
    return res


def merge(prev, res, since):
    """Keep every signal from earlier runs (Yahoo only keeps ~60 days of 5m/15m bars). This run wins where both
    have the same chart and time; totals are recounted from the merged list."""
    if not prev or prev.get('rules') != res['rules']: return res
    seen = {(s['tf'], s['time']): s for s in prev.get('signals', [])}
    for s in res['signals']: seen[(s['tf'], s['time'])] = s
    res['signals'] = sorted(seen.values(), key=lambda s: s['time'])
    for tf, v in res['timeframes'].items():
        mine = [s for s in res['signals'] if s['tf'] == tf]
        if not mine: continue
        v['all'] = summary([s['r'] for s in mine])
        v['tracked_since_freeze'] = summary([s['r'] for s in mine if s['time'][:10] >= since])
        v['open'] = sum(1 for s in mine if s['r'] is None)
        v['first_signal'] = mine[0]['time']
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--export'); ap.add_argument('--csv1h'); ap.add_argument('--since', default=FROZEN); ap.add_argument('--out')
    ap.add_argument('--merge', help="last week's result file; its signals are kept")
    a = ap.parse_args()
    data = from_export(a.export) if a.export else from_csv1h(a.csv1h) if a.csv1h else sys.exit('give --export or --csv1h')
    res = analyse(data, a.since)
    res['run_at'] = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    if a.merge:
        try: res = merge(json.load(open(a.merge)), res, a.since)
        except FileNotFoundError: pass
    txt = json.dumps(res, indent=1)
    if a.out: open(a.out, 'w').write(txt)
    for tf, v in res['timeframes'].items(): print(tf, json.dumps({k: v.get(k) for k in ('bars', 'from', 'to', 'all', 'bias_only', 'coin_flip', 'open')}))


if __name__ == '__main__':
    main()

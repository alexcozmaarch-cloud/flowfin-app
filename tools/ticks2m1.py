"""Turn one year's Dukascopy tick files (from the FX-Data repo, read straight from git, no checkout) into 1-minute
mid-price bars plus the average spread. Usage: ticks2m1.py <repo> <ref> <out.csv>
Tick line: 2022.03.01 00:00:00.128,1.1214,1.12146,2.79,0.90 -> time, price a, price b, volumes. Mid = (a+b)/2."""
import subprocess, sys, io
import numpy as np, pandas as pd

repo, ref, out = sys.argv[1:4]
names = subprocess.run(['git', '-C', repo, 'ls-tree', '-r', '--name-only', ref], capture_output=True, text=True).stdout.split()
names = sorted(n for n in names if n.endswith('_ticks.csv'))
p = subprocess.Popen(['git', '-C', repo, 'cat-file', '--batch'], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
frames = []
for i, n in enumerate(names):
    p.stdin.write(f'{ref}:{n}\n'.encode()); p.stdin.flush()
    hdr = p.stdout.readline().split()
    if len(hdr) < 3 or hdr[1] != b'blob': continue
    size = int(hdr[2]); data = p.stdout.read(size); p.stdout.read(1)
    if not size: continue
    t = pd.read_csv(io.BytesIO(data), header=None, names=['t', 'a', 'b', 'va', 'vb'])
    t['t'] = pd.to_datetime(t['t'], format='%Y.%m.%d %H:%M:%S.%f', utc=True)
    t['mid'] = (t.a + t.b) / 2; t['spr'] = (t.a - t.b).abs()
    g = t.set_index('t').resample('1min')
    bars = g['mid'].ohlc(); bars['spread'] = g['spr'].mean()
    frames.append(bars.dropna())
    if i % 500 == 0: print(i, len(names), n, flush=True)
p.stdin.close()
df = pd.concat(frames).sort_index(); df = df[~df.index.duplicated()]
df.index.name = 'time'
df.round(6).to_csv(out)
print('bars', len(df), df.index[0], df.index[-1], 'median spread pips', round(df.spread.median() * 1e4, 2))

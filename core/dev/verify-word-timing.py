#!/usr/bin/env python3
"""Checks word-level timestamps against the audio itself (no transcript can validate itself).
usage: verify-word-timing.py media words.json
For every word: share of its interval that is actually voiced (RMS energy above floor+9 dB), and the distance from
its start/end to the nearest real voiced/unvoiced edge. Also lists loud audio the words do not cover (missed speech)."""
import sys, json, subprocess, numpy as np
media, wj = sys.argv[1], sys.argv[2]
words = json.load(open(wj))
raw = subprocess.run(['ffmpeg','-v','error','-i',media,'-ac','1','-ar','16000','-f','s16le','-'],capture_output=True,check=True).stdout
x = np.frombuffer(raw, np.int16).astype(np.float32) / 32768
H = 160  # 10 ms hop, 25 ms window
n = max((len(x) - 400) // H + 1, 0)  # every full window, the last one included
db = np.array([20*np.log10(np.sqrt(np.mean(x[i*H:i*H+400]**2)) + 1e-9) for i in range(n)])
live = db[db > -70]; floor = np.percentile(live, 10) if live.size else -70.0  # silent audio: no live frames
voiced = db > max(floor + 9, -55)
edges = (np.flatnonzero(np.diff(voiced.astype(int))) + 1) * 0.01  # diff[i] = change between frame i and i+1: the edge is at frame i+1
cover = np.zeros(n, bool); vs = []; off = []
for w in words:
    a, b = int(w['start']*100), max(int(w['end']*100), int(w['start']*100)+1)
    seg = voiced[a:b]; vs.append(seg.mean() if len(seg) else 0)
    if len(edges): off.append(min(abs(edges - w['start'])))
    cover[max(a-3,0):b+3] = True
vs = np.array(vs); off = np.array(off)
missed = voiced & ~cover
# runs of uncovered voiced audio >= 200 ms
runs, i = [], 0
while i < n:
    if missed[i]:
        j = i
        while j < n and missed[j]: j += 1
        if (j - i) >= 20: runs.append((round(i*.01,2), round(j*.01,2)))
        i = j
    else: i += 1
print(f'words: {len(words)}   noise floor {floor:.1f} dB')
if len(vs): print(f'words >=50% voiced inside their interval: {np.mean(vs>=.5)*100:.1f}%   (<20% voiced: {int((vs<.2).sum())})')
if len(off): print(f'word START to nearest real audio edge: median {np.median(off)*1000:.0f} ms, p90 {np.percentile(off,90)*1000:.0f} ms')
else: print('word START to nearest real audio edge: no voiced/unvoiced edges in the audio')
print(f'loud audio not covered by any word (>=200 ms): {len(runs)} spans {runs[:12]}')
for w, v in zip(words, vs):
    if v < .2: print('  suspicious:', w['word'], w['start'], w['end'], f'{v*100:.0f}% voiced')

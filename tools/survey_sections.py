"""Read cross sections straight from the scan, to check the traced data against.

Usage: python3 -I tools/survey_sections.py tools/survey-traces/old-r21-sections.json <file.las>...

Kept apart from survey_trace.py on purpose: nothing here uses its raster, its
line or its kerbs. A section is a map place and the direction to its left. The
heights are the 20th percentile of the points within `slice` metres along the
road (0.25 if not given; less where a kerb runs askew, which would smear it), for
every 0.1 m across it, in centimetres above the lowest whole metre; null where
there are fewer than 4 points. `kerbs` were read off those heights by eye.
"""
import json, sys

import laspy, numpy as np, pyproj

book = json.load(open(sys.argv[1]))
REACH, STEP = 12, 0.1
east, north = pyproj.Transformer.from_crs(4326, 6676, always_xy=True).transform(138.75, 35.52)
at = np.array([s["at"] for s in book["sections"]])
left = np.array([s["left"] for s in book["sections"]])
half = [s.get("slice", 0.25) for s in book["sections"]]
found = [[] for _ in at]
low, high = at.min(0) - REACH - 1, at.max(0) + REACH + 1
for name in sys.argv[2:]:
    with laspy.open(name) as f:
        for q in f.chunk_iterator(3_000_000):
            x, z = np.asarray(q.x) - east, north - np.asarray(q.y)
            ok = (x > low[0]) & (x < high[0]) & (z > low[1]) & (z < high[1])
            p, y = np.stack([x[ok], z[ok]], 1), np.asarray(q.z)[ok]
            for k, (o, n, u) in enumerate(zip(at, left, half)):
                d = p - o
                w = d @ n
                keep = (abs(d @ [-n[1], n[0]]) < u) & (abs(w) < REACH)
                found[k].append(np.stack([w[keep], y[keep]], 1))
for section, parts in zip(book["sections"], found):
    w, y = np.vstack(parts).T
    bins = np.floor((w + REACH) / STEP).astype(int)
    heights = [np.percentile(y[bins == k], 20) if (bins == k).sum() > 3 else np.nan for k in range(round(2 * REACH / STEP))]
    base = section["base"] = int(np.floor(np.nanmin(heights)))
    section["cm"] = [None if np.isnan(h) else round((h - base) * 100) for h in heights]
head = {k: v for k, v in book.items() if k != "sections"}
rows = ",\n".join(json.dumps(s, ensure_ascii=False, separators=(",", ":")) for s in book["sections"])
open(sys.argv[1], "w").write(json.dumps(head, ensure_ascii=False, indent=1)[:-2] + ',\n "sections": [\n' + rows + "\n]}\n")

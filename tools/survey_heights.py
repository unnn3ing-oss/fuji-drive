"""Road heights at given places, read straight from the road scan.

Usage: python3 -I tools/survey_heights.py tools/survey-traces/south-heights.json <file.las>...

Fills in `cm` for every place in the file: a map position on a road's line and
the direction to its left. The heights are for each of `offsets`, in metres to
the left, in centimetres above `base`: the lower quartile of the scan points
within 0.35 m. A reading is null where there are fewer than 9 points, or where it
stands more than 0.12 m off the running median along the road, which is a car or
a post. The places themselves are the game's own road points (every 3 m).

tools/elevation.py uses the reading at offset 0, or at `w` where a place gives
one because the mapped line leaves the asphalt there.
"""
import json, sys

import laspy, numpy as np, pyproj

book = json.load(open(sys.argv[1]))
offsets, base = book["offsets"], book["base"]
east, north = pyproj.Transformer.from_crs(4326, 6676, always_xy=True).transform(138.75, 35.52)
rows = [row for path in book["paths"].values() for row in path]
at = np.array([row["at"] for row in rows])
left = np.array([row["left"] for row in rows])
spots = at[:, None] + left[:, None] * np.array(offsets)[None, :, None]
found = {}
CELL = 1.0  # a spot is looked for in the cells around it
index = {}
for k, spot in enumerate(spots.reshape(-1, 2)):
    i, j = np.floor(spot / CELL).astype(int)
    for a in (i - 1, i, i + 1):
        for b in (j - 1, j, j + 1):
            index.setdefault((a + 100000) * 1000000 + b + 100000, []).append(k)
keys = np.array(sorted(index))
flat = spots.reshape(-1, 2)
for name in sys.argv[2:]:
    with laspy.open(name) as f:
        for q in f.chunk_iterator(2_000_000):
            p = np.stack([np.asarray(q.x) - east, north - np.asarray(q.y)], 1)
            c = np.floor(p / CELL).astype(np.int64)
            key = (c[:, 0] + 100000) * 1000000 + c[:, 1] + 100000
            order = np.flatnonzero(np.isin(key, keys))
            order = order[np.argsort(key[order], kind="stable")]
            key, p, y = key[order], p[order], np.asarray(q.z)[order]
            starts = np.flatnonzero(np.r_[True, key[1:] != key[:-1]]) if len(key) else []
            for a, b in zip(starts, np.r_[starts[1:], len(key)]) if len(key) else []:
                for k in index[int(key[a])]:
                    near = np.hypot(*(p[a:b] - flat[k]).T) < 0.35
                    if near.any():
                        found.setdefault(k, []).append(y[a:b][near])
heights = np.full(len(flat), np.nan)
for k, parts in found.items():
    y = np.concatenate(parts)
    y = y[(y > base - 10) & (y < base + 20)]
    if len(y) > 8:
        heights[k] = np.percentile(y, 25)
heights = heights.reshape(len(rows), len(offsets))
start = 0
for path in book["paths"].values():
    h = heights[start : start + len(path)]
    out = h.copy()
    for i in range(len(path)):
        # Against the road's own slope, so that a grade is not taken for a car.
        a, b = max(0, i - 4), min(len(path), i + 5)
        for k in range(len(offsets)):
            y, u = h[a:b, k], np.arange(a, b) - i
            ok = ~np.isnan(y)
            if np.isnan(h[i, k]) or ok.sum() < 3:
                continue
            y, u = y[ok], u[ok]
            pairs = [(y[n] - y[m]) / (u[n] - u[m]) for m in range(len(y)) for n in range(m + 1, len(y))]
            if abs(h[i, k] - np.median(y - np.median(pairs) * u)) > 0.12:
                out[i, k] = np.nan
    for row, y in zip(path, out):
        row["cm"] = [None if np.isnan(v) else round((v - base) * 100, 1) for v in y]
    start += len(path)
head = {k: v for k, v in book.items() if k != "paths"}
lines = [
    f'  "{name}": [\n' + ",\n".join("   " + json.dumps(row, separators=(",", ":")) for row in path) + "\n  ]"
    for name, path in book["paths"].items()
]
open(sys.argv[1], "w").write(
    json.dumps(head, ensure_ascii=False, indent=1)[:-2] + ',\n "paths": {\n' + ",\n".join(lines) + "\n }\n}\n"
)

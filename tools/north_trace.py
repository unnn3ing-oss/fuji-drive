"""Trace the junction at the north end of the bridge from the road scan.

Usage: python3 -I tools/north_trace.py <file.las|raster.npz>... --out src/road-data/north-junction.json
       [--raster raster.npz]   keep the 5 cm raster for another run

Takes the hand trace in tools/survey-traces/north-guides.json and moves it onto
the scan: lines to the middle of the bright paint within 0.35 m, kerbs to the
step in height within 0.45 m. All other bright paint on the asphalt (arrows,
letters, hatching, broken lines) becomes polygons read straight from the raster.
Lane middles settle halfway between the paint or kerb on their two sides.
"""
import json, sys

import numpy as np
from scipy import ndimage
from shapely.geometry import LineString, Polygon, box
from shapely.ops import unary_union

X0, Z0, X1, Z1, CELL = 1500, 420, 1720, 670, 0.05
GUIDES = json.load(open("tools/survey-traces/north-guides.json"))
args = sys.argv[1:]
take = lambda flag: args.pop(args.index(flag) + 1) if flag in args else None
out, keep = take("--out"), take("--raster")
files = [a for a in args if not a.startswith("--")]


def raster(names):
    if names[0].endswith(".npz"):
        r = np.load(names[0])
        return r["n"], r["i"], r["y"], r["rgb"]
    import laspy, pyproj

    ox, oy = pyproj.Transformer.from_crs(4326, 6676, always_xy=True).transform(138.75, 35.52)
    shape = (round((Z1 - Z0) / CELL), round((X1 - X0) / CELL))
    low = np.full(shape, np.inf)

    def chunks():
        for name in names:
            with laspy.open(name) as f:
                for q in f.chunk_iterator(4_000_000):
                    x, z = np.asarray(q.x) - ox, oy - np.asarray(q.y)
                    i, j = ((z - Z0) / CELL).astype(int), ((x - X0) / CELL).astype(int)
                    ok = (z >= Z0) & (x >= X0) & (i < shape[0]) & (j < shape[1])
                    yield q, ok, i[ok], j[ok], np.asarray(q.z)[ok]

    for _, _, i, j, y in chunks():
        np.minimum.at(low, (i // 10, j // 10), y)
    n, s, h, rgb = np.zeros(shape), np.zeros(shape), np.zeros(shape), np.zeros((*shape, 3))
    for q, ok, i, j, y in chunks():
        g = y < low[i // 10, j // 10] + 0.12
        i, j = i[g], j[g]
        np.add.at(n, (i, j), 1)
        np.add.at(s, (i, j), np.asarray(q.intensity)[ok][g])
        np.add.at(h, (i, j), y[g])
        for k, c in enumerate(("red", "green", "blue")):
            np.add.at(rgb[..., k], (i, j), np.asarray(q[c])[ok][g] / 256)
    m = np.maximum(n, 1)
    return n, s / m, h / m, rgb / m[..., None]


n, intensity, height, rgb = raster(files)
if keep:
    np.savez(keep, n=n, i=intensity, y=height, rgb=rgb)
seen = n > 0
bright = np.where(seen, intensity, np.nan)


def cell(p):
    p = np.asarray(p, float)
    return ((p[..., 1] - Z0) / CELL).astype(int), ((p[..., 0] - X0) / CELL).astype(int)


def even(pts, step, closed=False):
    p = np.array(pts + [pts[0]] if closed else pts, float)
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    # Rounded through the points, as the real edges are.
    m = np.gradient(p, s, axis=0, edge_order=1)
    if closed:
        m[0] = m[-1] = (p[1] - p[-2]) / (s[1] + s[-1] - s[-2])
    from scipy.interpolate import CubicHermiteSpline

    k = max(2, round(s[-1] / step))
    at = np.linspace(0, s[-1], k + 1)
    q = CubicHermiteSpline(s, p, m)(at)
    return q[:-1] if closed else q


def normals(p, closed):
    t = np.roll(p, -1, 0) - np.roll(p, 1, 0) if closed else np.gradient(p, axis=0)
    t /= np.hypot(*t.T)[:, None]
    return t, np.stack([t[:, 1], -t[:, 0]], 1)


def even_out(v, ok, sigma, closed):
    """A smooth curve through the good readings, bridging the others."""
    if not ok.any():
        return np.zeros(len(v))
    i = np.arange(len(v))
    v = np.interp(i, i[ok], v[ok], period=len(v) if closed else None)
    v = ndimage.median_filter(v, 7, mode="wrap" if closed else "nearest")
    return ndimage.gaussian_filter1d(v, sigma, mode="wrap" if closed else "nearest")


def profile(field, p, t, m, w, half):
    """The field across the line, averaged `half` metres each way along it."""
    along = np.arange(-half, half + 0.01, CELL)
    q = p[:, None, None] + m[:, None, None] * w[None, :, None, None] + t[:, None, None] * along[None, None, :, None]
    i, j = cell(q)
    ok = (i >= 0) & (j >= 0) & (i < seen.shape[0]) & (j < seen.shape[1])
    v = np.where(ok, field[np.clip(i, 0, seen.shape[0] - 1), np.clip(j, 0, seen.shape[1] - 1)], np.nan)
    with np.errstate(all="ignore"):
        import warnings

        warnings.simplefilter("ignore")
        return np.nanmean(v, 2)


def tracked(p, field, reach):
    """The guide moved on to the brightest unbroken line within `reach` metres:
    the best path through the readings that turns little from one to the next."""
    t, m = normals(p, False)
    w = np.arange(-reach, reach + 0.01, CELL)
    v = np.nan_to_num(profile(field, p, t, m, w, 1.0))
    v = ndimage.uniform_filter1d(v, 3, axis=1)
    v = np.clip(v - np.median(v, axis=1)[:, None], 0, None)
    v /= np.percentile(v.max(1), 60)
    v = np.minimum(v, 1.2)
    step = 0.6 * np.abs(w[:, None] - w[None, :]) / CELL
    best, back = v[0], []
    for row in v[1:]:
        score = best[None, :] - step
        back.append(score.argmax(1))
        best = score.max(1) + row
    k = [int(best.argmax())]
    for b in reversed(back):
        k.append(int(b[k[-1]]))
    return p + m * ndimage.gaussian_filter1d(w[k[::-1]], 2)[:, None]


def on_paint(guide, field=bright, least=1500, closed=False):
    """The line moved to the middle of its paint, with where it was found."""
    p = even(guide["pts"], 0.5, closed)
    if "track" in guide:
        p = tracked(p, field, guide["track"])
    for reach in (guide.get("reach", 0.35), 0.2):
        t, m = normals(p, closed)
        w = np.arange(-reach - 0.3, reach + 0.31, CELL)
        v = profile(field, p, t, m, w, 0.3)
        base = np.nanpercentile(v, 30, axis=1)[:, None]
        rise = np.nan_to_num(np.clip(v - base, 0, None))
        inner = np.abs(w) <= reach
        k = np.argmax(np.where(inner, ndimage.uniform_filter1d(rise, 3, axis=1), 0), 1)
        d, ok = np.zeros(len(p)), np.zeros(len(p), bool)
        for i, c in enumerate(k):
            a, b = max(0, c - 3), min(len(w), c + 4)
            mass = rise[i, a:b]
            if mass.max() > least:
                d[i], ok[i] = (mass * w[a:b]).sum() / mass.sum(), True
        p = p + m * even_out(d, ok, 2, closed)[:, None]
    if "smooth" in guide:  # too worn to follow: only its general run
        p = np.vstack([p[:1], ndimage.gaussian_filter1d(p, guide["smooth"], axis=0, mode="nearest")[1:-1], p[-1:]])
    t, m = normals(p, closed)
    w = np.arange(-0.4, 0.41, 0.05)
    v = np.nan_to_num(profile(field, p, t, m, w, 0.15), nan=0)
    v = np.clip(v - np.percentile(v, 25, axis=1)[:, None], 0, None)
    near = np.abs(w) < 0.2
    off = np.where(v[:, near].max(1) > least, (v[:, near] * w[near]).sum(1) / np.maximum(v[:, near].sum(1), 1e-9), np.nan)
    return p, off


def on_step(guide, closed=False):
    """The kerb line moved to where the height jumps."""
    p = even(guide["pts"], 0.4, closed)
    field = np.where(seen, height, np.nan)
    t, m = normals(p, closed)
    w = np.arange(-0.6, 0.61, CELL)
    v = profile(field, p, t, m, w, 0.4)
    d, ok = np.zeros(len(p)), np.zeros(len(p), bool)
    for i, row in enumerate(v):
        good = ~np.isnan(row)
        if good.sum() < 8:
            continue
        # The scan does not see the kerb's face: the jump is across the gap.
        y, u = row[good], w[good]
        g = np.array([np.median(y[k : k + 3]) - np.median(y[max(0, k - 3) : k]) for k in range(2, len(y) - 2)])
        k = int(np.argmax(np.abs(g))) + 2
        if abs(g[k - 2]) > 0.07:
            # The road side of the gap is the kerb's foot.
            foot = u[k - 1] if g[k - 2] > 0 else u[k]
            d[i], ok[i] = foot + (0.05 if g[k - 2] > 0 else -0.05), True
    return p + m * even_out(d, ok, 2, closed)[:, None], ok


tidy = lambda p, tol=0.015: [
    [round(float(a), 2), round(float(b), 2)] for a, b in LineString(p).simplify(tol).coords
]
loop = lambda p, tol=0.015: tidy(np.vstack([p, p[:1]]), tol)[:-1]

lines, found = {}, {}
for name, guide in GUIDES["lines"].items():
    closed = guide.get("closed", False)
    p, off = on_paint(guide, closed=closed) if not closed else (None, None)
    if closed:
        # Sharp corners: each side by itself.
        corners = [0, 2, 4, 5]
        pts = guide["pts"] + [guide["pts"][0]]
        sides = [pts[a : b + 1] for a, b in zip([0, 2, 4], [2, 4, 7])]
        parts = [on_paint({"pts": s}) for s in sides]
        ends = []
        for a, b in zip(parts, parts[1:] + parts[:1]):
            u, v = LineString(np.vstack([a[0][-4] * 2 - a[0][-10], a[0][-4], a[0][-4] + (a[0][-4] - a[0][-8]) * 3])), LineString(
                np.vstack([b[0][3] + (b[0][3] - b[0][7]) * 3, b[0][3]])
            )
            x = u.intersection(v)
            ends.append(np.array(x.coords[0]) if x.geom_type == "Point" else (a[0][-1] + b[0][0]) / 2)
        ring = [np.vstack([[ends[i - 1]], part[0][3:-3], [ends[i]]]) for i, part in enumerate(parts)]
        p = np.vstack([r[:-1] for r in ring])
        off = np.concatenate([part[1] for part in parts])
    lines[name], found[name] = p, off

yellow = (rgb[..., 0] - rgb[..., 2]) / (rgb.mean(-1) + 8)
around = lambda v, k: ndimage.uniform_filter(np.where(seen, v, 0.0), k) / np.maximum(ndimage.uniform_filter(seen * 1.0, k), 0.05)
yellow = np.where(seen, yellow - around(yellow, 41), np.nan) * 1e4
orange = {k: on_paint(g, yellow, 400)[0] if g.get("snap", True) else even(g["pts"], 1) for k, g in GUIDES["orange"].items()}
kerbs = {}
kerb_seen = {}
for name, guide in GUIDES["kerbs"].items():
    kerbs[name], ok = on_step(guide, guide.get("closed", False))
    kerb_seen[name] = round(float(ok.mean()), 2)

# The kerb of the walk along the lake and the upstand under its fence, found as
# steps out from the edge line; to the south-west out from the bridge's.
lake = lines["lake"]
t, m = normals(lake, False)
if (m @ np.array([-0.7, -0.7])).mean() < 0:
    m = -m
field = np.where(seen, height, np.nan)
w = np.arange(0.2, 3.4, CELL)
v = profile(field, lake, t, m, w, 0.4)
base = np.nanmedian(profile(field, lake, t, m, np.arange(0, 0.25, CELL), 0.4), 1)
steps = np.full((len(lake), 2), np.nan)
for i, row in enumerate(v - base[:, None]):
    up = np.flatnonzero(row > 0.1)
    if len(up):
        steps[i, 0] = w[up[0]]
        floor = np.nanmedian(row[up[0] : up[0] + 20])
        high = np.flatnonzero((row > floor + 0.1) & (w > w[up[0]] + 1.4))
        if len(high):
            steps[i, 1] = w[high[0]]
walk = [
    lake + m * even_out(np.nan_to_num(s), ~np.isnan(s), 6, False)[:, None] for s in steps.T
]

# Everything else that is bright on the asphalt.
pad = Polygon(np.vstack([walk[0], np.array(GUIDES["hill"]), GUIDES["plazaRing"][0:2], kerbs["plaza"][::-1]])).buffer(0)
road = pad.buffer(-0.3).union(LineString(lines["lake"]).buffer(0.3))
for more in GUIDES["asphalt"]:
    road = road.union(Polygon(more).buffer(-0.1))
for less in GUIDES["ignore"]:
    road = road.difference(Polygon(less))
for name in ("large", "splitter"):
    road = road.difference(Polygon(kerbs[name]).buffer(0.12))
plaza = Polygon(np.vstack([kerbs["plaza"], np.array(GUIDES["plazaRing"])])).buffer(0)
road = road.difference(plaza.buffer(0.12))
drawn = unary_union([LineString(p).buffer(0.13) for p in orange.values()] + [LineString(np.vstack([p, p[:1]]) if name == "wedge" else p).buffer(0.13) for name, p in lines.items()])
from PIL import Image, ImageDraw


def mask(shape):
    im = Image.new("1", (seen.shape[1], seen.shape[0]))
    d = ImageDraw.Draw(im)
    for g in getattr(shape, "geoms", [shape]):
        to = lambda c: [((x - X0) / CELL, (z - Z0) / CELL) for x, z in c]
        d.polygon(to(g.exterior.coords), fill=1)
        for hole in g.interiors:
            d.polygon(to(hole.coords), fill=0)
    return np.array(im)


blank = np.where(seen, intensity, 0)
back = ndimage.percentile_filter(ndimage.zoom(blank, 0.25, order=1), 35, 25)
back = ndimage.zoom(back, 4, order=1)[: seen.shape[0], : seen.shape[1]]
back = np.pad(back, [(0, seen.shape[0] - back.shape[0]), (0, seen.shape[1] - back.shape[1])], "edge")
smoothed = ndimage.gaussian_filter(blank, 0.8) / np.maximum(ndimage.gaussian_filter(seen * 1.0, 0.8), 0.3)
lit = (smoothed > back + 4200) & mask(road) & ~mask(drawn)
lit = ndimage.binary_closing(lit, iterations=1) & mask(road)
label, count = ndimage.label(lit, np.ones((3, 3)))
shapes = []
for k, (a, b) in enumerate(ndimage.find_objects(label), 1):
    m_ = label[a, b] == k
    area = m_.sum() * CELL**2
    if area < 0.05:
        continue
    runs = []
    for i, row in enumerate(m_):
        edge = np.flatnonzero(np.diff(np.r_[0, row.astype(int), 0]))
        z = Z0 + (a.start + i) * CELL
        runs += [box(X0 + (b.start + s) * CELL, z, X0 + (b.start + e) * CELL, z + CELL) for s, e in edge.reshape(-1, 2)]
    g = unary_union(runs).buffer(0.03).buffer(-0.05).buffer(0.02)
    for part in getattr(g, "geoms", [g]):
        if part.area < 0.07:
            continue
        rect = part.minimum_rotated_rectangle
        if part.area / rect.area > 0.8:
            part = rect  # a bar or a dash
        else:
            part = part.simplify(0.045)
        holes = [h for h in part.interiors if Polygon(h).area > 0.02]
        ring = lambda c: [[round(x, 2), round(z, 2)] for x, z in list(c)[:-1]]
        c = part.centroid
        tint = any(np.hypot(c.x - x, c.y - z) < 2.4 for x, z in GUIDES["orangeShapes"])
        shapes.append([ring(part.exterior.coords)] + [ring(h.coords) for h in holes] + ([{"orange": 1}] if tint else []))

# Lane middles.
walls = [LineString(np.vstack([p, p[:1]]) if k == "wedge" else p) for k, p in lines.items() if not GUIDES["lines"][k].get("broken")]
walls += [LineString(p) for p in orange.values()] + [LineString(walk[0])]
walls += [LineString(np.vstack([kerbs[k], kerbs[k][:1]])) for k in ("large", "splitter")]
walls += [LineString(p) for p in GUIDES["openings"]]
lanes = {}
for name, guide in GUIDES["lanes"].items():
    p = even(guide["pts"], 1)
    for _ in range(4 if guide.get("snap", True) else 0):
        t, m = normals(p, False)
        shift = np.zeros(len(p))
        ok = np.zeros(len(p), bool)
        for i in range(len(p)):
            gaps = []
            for s in (1, -1):
                ray = LineString([p[i], p[i] + m[i] * s * 2.6])
                hits = [LineString([p[i], q]).length for wall in walls for q in [ray.intersection(wall)] if not q.is_empty and q.geom_type == "Point"
                        for q in [np.array(q.coords[0])]]
                gaps.append(min(hits) if hits else np.nan)
            if not np.isnan(gaps).any():
                shift[i], ok[i] = (gaps[0] - gaps[1]) / 2, True
        p = p + m * ndimage.gaussian_filter1d(np.interp(np.arange(len(p)), np.flatnonzero(ok), shift[ok]) if ok.any() else shift, 2)[:, None]
    # A car's width of room beside a nose: metres to the left.
    lanes[name] = p + normals(p, False)[1] * guide.get("shift", 0)

spread = {k: v[~np.isnan(v)] for k, v in found.items()}
every = np.abs(np.concatenate(list(spread.values())))
data = {
    "note": "Written by tools/north_trace.py from tools/survey-traces/north-guides.json. Places are [x, z] in the game's map metres. `shapes` are painted patches read from the scan: an outline, then its holes.",
    "source": GUIDES["source"],
    "precision": {
        "linesToScanM": {"median": round(float(np.median(every)), 3), "p95": round(float(np.percentile(every, 95)), 3)},
        "linesSeen": {k: round(float((~np.isnan(v)).mean()), 2) for k, v in found.items()},
        "kerbsSeen": kerb_seen,
    },
    "unsure": [k for part in ("lines", "orange", "stops") for k, g in GUIDES[part].items() if not g.get("sure", True)],
    "broken": [k for k, g in GUIDES["lines"].items() if g.get("broken")],
    "lines": {k: (loop if k == "wedge" else tidy)(p) for k, p in lines.items()},
    "orange": {k: tidy(p) for k, p in orange.items()},
    "stops": {k: g["pts"] for k, g in GUIDES["stops"].items()},
    "zones": {k: v if v != "wedge" else loop(lines["wedge"]) for k, v in GUIDES["zones"].items()},
    "shapes": shapes,
    "guides": GUIDES["guides"],
    "lanes": {k: tidy(p, 0.02) for k, p in lanes.items()},
    "islands": {k: loop(kerbs[k]) for k in ("large", "splitter")},
    "plaza": tidy(kerbs["plaza"]) + GUIDES["plazaRing"],
    "walk": {"kerb": tidy(walk[0], 0.03), "upstand": tidy(walk[1], 0.03)},
    **{k: GUIDES[k] for k in ("hill", "beds", "standing", "trees", "foot", "wall", "guard")},
}
json.dump(data, open(out, "w"), ensure_ascii=False, separators=(",", ":"))
print(json.dumps(data["precision"]), len(shapes), "shapes")

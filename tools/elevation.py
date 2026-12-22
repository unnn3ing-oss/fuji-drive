"""Road profile and ground heights from the GSI elevation tiles.

Usage: python3 tools/elevation.py <tile cache directory>
Reads public/world.json and writes public/profile.json (road heights along
every path, evenly spaced by arc length) and public/ground.bin (a 15 m grid of
ground heights around the roads, little-endian uint16 decimetres).

The tiles used are dem5a (5 m laser survey, zoom 15), then dem5b, then the
10 m dem (zoom 14). Water has no value and is filled with the lake level.
"""
import io, json, math, pathlib, sys, urllib.error, urllib.request

import numpy as np
import pyproj
from PIL import Image

LAKE = 830.5
STEP = 15  # ground grid, metres
MARGIN = 675  # ground grid beyond the roads
MAX_GRADE = 0.07  # 道路構造令, design speed 40 km/h
FLAT = 18  # level radius at a junction node
# Portals from OpenStreetMap, the same list as src/tunnels.ts.
TUNNELS = [
    [(-2691, 1012), (-2471, 957)],
    [(-2346, 865), (-2018, 763)],
    [(-1582, 773), (-1553, 811)],
    [(500, -293), (673, -361)],
    [(1540, 771), (1511, 727)],
    [(2037, 1482), (2016, 1518)],
]

cache = pathlib.Path(sys.argv[1])
cache.mkdir(parents=True, exist_ok=True)
forward = pyproj.Transformer.from_crs(4326, 6676, always_xy=True)
back = pyproj.Transformer.from_crs(6676, 4326, always_xy=True)
ox, oy = forward.transform(138.75, 35.52)

tiles = {}


def tile(layer, zoom, x, y):
    key = (layer, x, y)
    if key not in tiles:
        path = cache / f"{layer}-{zoom}-{x}-{y}.png"
        if not path.exists():
            url = f"https://cyberjapandata.gsi.go.jp/xyz/{layer}/{zoom}/{x}/{y}.png"
            request = urllib.request.Request(url, headers={"User-Agent": "elevation-profile/1.0"})
            try:
                with urllib.request.urlopen(request, timeout=60) as r:
                    path.write_bytes(r.read())
            except urllib.error.HTTPError as e:
                if e.code != 404:
                    raise
                path.write_bytes(b"")
        data = path.read_bytes()
        if data:
            a = np.asarray(Image.open(io.BytesIO(data)).convert("RGB"), dtype=np.int64)
            v = a @ np.array([65536, 256, 1])
            h = np.where(v > 2**23, v - 2**24, v) * 0.01
            h[v == 2**23] = np.nan
        else:
            h = np.full((256, 256), np.nan)
        tiles[key] = h
    return tiles[key]


def layer_sample(layer, zoom, lon, lat):
    """Bilinear height at each lon, lat; NaN where the layer has no value."""
    size = 256 * 2**zoom
    u = (lon + 180) / 360 * size - 0.5
    v = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * size - 0.5
    i, j = np.floor(u).astype(int), np.floor(v).astype(int)
    total, weight = np.zeros(u.shape), np.zeros(u.shape)
    for di, dj in ((0, 0), (1, 0), (0, 1), (1, 1)):
        a, b = i + di, j + dj
        value = np.full(u.shape, np.nan)
        keys = (a // 256) * 1000000 + b // 256
        for key in np.unique(keys):
            x, y = int(key // 1000000), int(key % 1000000)
            here = keys == key
            value[here] = tile(layer, zoom, x, y)[b[here] % 256, a[here] % 256]
        w = (u - i if di else 1 - (u - i)) * (v - j if dj else 1 - (v - j))
        ok = ~np.isnan(value)
        total[ok] += (w * value)[ok]
        weight[ok] += w[ok]
    return np.where(weight > 0.25, total / np.maximum(weight, 1e-9), np.nan)


def heights(x, z):
    """Altitude at world coordinates (metres east, metres south)."""
    lon, lat = back.transform(x + ox, oy - z)
    h = layer_sample("dem5a_png", 15, lon, lat)
    for layer, zoom in (("dem5b_png", 15), ("dem_png", 14)):
        hole = np.isnan(h)
        if hole.any():
            h[hole] = layer_sample(layer, zoom, lon[hole], lat[hole])
    return h


def curve(points, closed):
    """three.js centripetal CatmullRomCurve3, densely sampled."""
    p = np.array(points, dtype=float)
    n = len(p)
    out = []
    for s in range(n if closed else n - 1):
        p1, p2 = p[s % n], p[(s + 1) % n]
        p0 = p[(s - 1) % n] if closed or s > 0 else 2 * p[0] - p[1]
        p3 = p[(s + 2) % n] if closed or s + 2 < n else 2 * p[-1] - p[-2]
        d0, d1, d2 = (np.sum((b - a) ** 2) ** 0.25 for a, b in ((p0, p1), (p1, p2), (p2, p3)))
        d1 = d1 if d1 > 1e-4 else 1.0
        d0 = d0 if d0 > 1e-4 else d1
        d2 = d2 if d2 > 1e-4 else d1
        t1 = ((p1 - p0) / d0 - (p2 - p0) / (d0 + d1) + (p2 - p1) / d1) * d1
        t2 = ((p2 - p1) / d1 - (p3 - p1) / (d1 + d2) + (p3 - p2) / d2) * d1
        t = np.linspace(0, 1, 200, endpoint=False)[:, None]
        out.append(p1 + t1 * t + (-3 * p1 + 3 * p2 - 2 * t1 - t2) * t**2
                   + (2 * p1 - 2 * p2 + t1 + t2) * t**3)
    out.append((p[:1] if closed else p[-1:]))
    return np.vstack(out)


def even(points, closed, spacing):
    """Points evenly spaced by arc length; a closed path repeats no point."""
    c = curve(points, closed)
    s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(c, axis=0).T))])
    n = int(math.ceil(s[-1] / spacing))
    at = np.linspace(0, s[-1], n + 1)
    if closed:
        at = at[:-1]
    return np.stack([np.interp(at, s, c[:, k]) for k in (0, 1)], 1), s[-1] / n


def filtered(a, closed, fn, half):
    n = len(a)
    index = np.arange(n)[:, None] + np.arange(-half, half + 1)[None, :]
    index = index % n if closed else np.clip(index, 0, n - 1)
    return fn(a[index])


def smooth(a, closed, spacing, sigma):
    half = int(3 * sigma / spacing)
    k = np.exp(-0.5 * (np.arange(-half, half + 1) * spacing / sigma) ** 2)
    k /= k.sum()
    return filtered(a, closed, lambda w: w @ k, half)


def limit(a, closed, spacing, fixed):
    """Spread any grade above the limit over its neighbours."""
    a = a.copy()
    n = len(a)
    most = MAX_GRADE * spacing * 0.98
    for _ in range(4000):
        worst = 0
        for i in range(n if closed else n - 1):
            j = (i + 1) % n
            d = a[j] - a[i]
            excess = abs(d) - most
            if excess <= 1e-4:
                continue
            worst = max(worst, excess)
            move = math.copysign(excess, d)
            if fixed[i] and fixed[j]:
                continue
            share = 0 if fixed[i] else 1 if fixed[j] else 0.5
            a[i] += move * share
            a[j] -= move * (1 - share)
        if worst < 0.002:
            break
    return a


world = json.load(open("public/world.json"))


def measure(points, spacing, closed):
    """Median of three samples across the road, so a ditch or wall is ignored."""
    t = np.roll(points, -1, 0) - np.roll(points, 1, 0)
    if not closed:
        t[0], t[-1] = points[1] - points[0], points[-1] - points[-2]
    t /= np.maximum(np.hypot(*t.T), 1e-9)[:, None]
    across = np.stack([-t[:, 1], t[:, 0]], 1)
    h = np.stack([heights(*(points + across * w).T) for w in (-2.5, 0, 2.5)])
    h = np.where(np.isnan(h), LAKE + 2, h)
    return np.median(h, 0)


ring, step = even(world["road"], True, 5)
raw = measure(ring, step, True)
h = raw.copy()
n = len(h)
# Inside a tunnel the tiles show the mountain, so run straight between portals.
inside = np.zeros(n, bool)
tunnels = []
for portals in TUNNELS:
    a, b = sorted(int(np.argmin(np.hypot(*(ring - p).T))) for p in portals)
    a, b = a - 2, b + 2
    inside[a : b + 1] = True
    h[a : b + 1] = np.linspace(h[a], h[b], b - a + 1)
    tunnels.append((a, b, float((raw[a : b + 1] - h[a : b + 1]).max())))
# A median drops short spikes and stream gaps, then the Gaussian rounds off.
h = filtered(h, True, lambda w: np.median(w, 1), int(25 / step))
h = smooth(h, True, step, 20)
h = np.maximum(h, LAKE + 1.2)
h = limit(h, True, step, np.zeros(n, bool))
h = smooth(h, True, step, 12)


def nearest(points, p):
    d = np.hypot(*(points - p).T)
    i = int(np.argmin(d))
    return i, float(d[i])


def ease(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


nodes = {v["id"]: np.array([v["x"], v["z"]]) for v in world["nodes"]}
# Junctions on the ring are level, at the ring's own height there.
level = {}
for node in ("bridge-north", "bridge-south"):
    i, d = nearest(ring, nodes[node])
    if d >= 10:
        continue
    level[node] = float(h[i])
    away = np.hypot(*(ring - nodes[node]).T)
    w = ease((away - FLAT) / 40)
    h = h * w + level[node] * (1 - w)
    h = limit(h, True, step, away <= FLAT)

bridge, bridge_step = even(world["bridge"], False, 3)
if "bridge-south" not in level:
    level["bridge-south"] = float(heights(*nodes["bridge-south"][:, None])[0])
south = level["bridge-south"]
level["slip-end"] = float(h[nearest(ring, nodes["slip-end"])[0]])

# The bridge approaches, up to the abutments, whose deck heights are measured
# (the same figures as src/network.ts).
pts, s = even(world["bridge"], False, 3)
measured = measure(pts, s, False)
along = np.arange(len(pts)) * s
ends = [nearest(pts, np.array(v))[0] for v in world["abutments"]]
a = measured.copy()
# North: follow the tiles. The ring runs alongside at the same height, so the
# approach cannot be raised away from it.
run = slice(0, ends[0] + 1)
d = along[run]
k = ease((d - FLAT) / 30)
part = smooth(measured[run], False, s, 12) * k + level["bridge-north"] * (1 - k)
j = ease(np.abs(d - along[ends[0]]) / 50)
a[run] = part * j + 837.75 * (1 - j)
# South: a gentle grade, eased in at the junction. The tiles here read the
# wooded mound and the road passing underneath, which made a 0.9 m hump.
run = slice(ends[1], None)
d, L = along[-1] - along[run], along[-1] - along[ends[1]]
t = np.clip((d / L) ** 1.2, 0, 1)
a[run] = level["bridge-south"] + (838.42 - level["bridge-south"]) * t
a[ends[0] : ends[1] + 1] = np.linspace(837.75, 838.42, ends[1] - ends[0] + 1)

paths = {"ring": h, "bridge": a}
edges = {}
for edge in world["edges"]:
    pts, s = even(edge["pts"], False, 4)
    a = smooth(np.maximum(measure(pts, s, False), LAKE + 1.2), False, s, 15)
    # Where a link runs beside the ring the two share one surface.
    close = [nearest(ring, p) for p in pts]
    beside = ease((np.array([d for _, d in close]) - 10) / 20)
    a = a * beside + np.array([h[i] for i, _ in close]) * (1 - beside)
    for node in ("bridge-north", "bridge-south"):
        d = np.hypot(*(pts - nodes[node]).T)
        k = ease((d - FLAT) / 30)
        a = a * k + level[node] * (1 - k)
    fixed = (beside < 0.01) | (np.hypot(*(pts - nodes["bridge-north"]).T) <= FLAT)
    fixed |= np.hypot(*(pts - nodes["bridge-south"]).T) <= FLAT
    fixed[[0, -1]] = True
    paths[edge["id"]] = limit(a, False, s, fixed)

# Ground grid around every road.
everything = np.vstack([ring, bridge] + [even(e["pts"], False, 4)[0] for e in world["edges"]])
west, north = np.floor((everything.min(0) - MARGIN) / STEP) * STEP
east, far = np.ceil((everything.max(0) + MARGIN) / STEP) * STEP
x, z = np.meshgrid(np.arange(west, east + 1, STEP), np.arange(north, far + 1, STEP))
ground = heights(x.ravel(), z.ravel()).reshape(x.shape)
water = float(np.isnan(ground).mean())
ground = np.where(np.isnan(ground), LAKE - 1, ground)
np.round(ground * 10).astype("<u2").tofile("public/ground.bin")

json.dump(
    {
        "grid": {"west": int(west), "north": int(north), "step": STEP,
                 "nx": x.shape[1], "nz": x.shape[0]},
        "south": round(south, 2),
        "paths": {k: [round(float(v), 2) for v in a] for k, a in paths.items()},
    },
    open("public/profile.json", "w"),
    separators=(",", ":"),
)

grade = np.abs(np.roll(h, -1) - h) / step
length = step * n
print(f"ring {length:.0f} m: {h.min():.1f} to {h.max():.1f} m, relief {h.max()-h.min():.1f} m")
print(f"max grade {grade.max()*100:.1f} %, mean {grade.mean()*100:.2f} %,"
      f" climb {np.clip(np.roll(h, -1) - h, 0, None).sum():.0f} m per lap")
diff = np.abs(h - raw)[~inside]
print(f"smoothed profile vs tiles outside tunnels: median {np.median(diff):.2f} m,"
      f" 95% {np.percentile(diff, 95):.2f} m, max {diff.max():.1f} m")
print("tunnels (entry, exit, most rock above road):",
      [(round(float(h[a]), 1), round(float(h[b]), 1), round(c, 1)) for a, b, c in tunnels])
print("nodes", {k: round(v, 2) for k, v in level.items()})
for k, a in paths.items():
    print(k, len(a), round(float(a.min()), 1), round(float(a.max()), 1))
print(f"ground grid {x.shape[1]} x {x.shape[0]}, water or no data {water:.0%}")

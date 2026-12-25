"""Road profile and ground heights from the GSI elevation tiles.

Usage: python3 tools/elevation.py <tile cache directory>
Reads public/world.json and writes public/profile.json (road heights along
every path, evenly spaced by arc length), public/ground.bin (a 15 m grid of
ground heights around the roads, little-endian uint16 decimetres) and
src/road-data/south-crossfall.json and north-crossfall.json (the tilt of the
roads by the two bridge junctions).

The tiles used are dem5a (5 m laser survey, zoom 15), then dem5b, then the
10 m dem (zoom 14). Water has no value and is filled with the lake level.

Around the south end of the bridge, and along its deck, the heights are those of
the road scan instead, from tools/survey-traces/south-heights.json (made by
tools/survey_heights.py). Through the north junction they are those of
north-heights.json.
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


SCAN = json.load(open("tools/survey-traces/south-heights.json"))
NORTH = json.load(open("tools/survey-traces/north-heights.json"))


def along(points, spacing, p):
    """Distance along evenly spaced points to the place nearest p."""
    a, b = points[:-1], points[1:]
    d = b - a
    t = np.clip(((p - a) * d).sum(1) / (d**2).sum(1), 0, 1)
    k = int(np.argmin(np.hypot(*(a + d * t[:, None] - p).T)))
    return float(k + t[k]) * spacing


def scanned(name, points, spacing, scan=SCAN):
    """The scan's road heights as distances along `points` and altitudes."""
    middle = scan["offsets"].index(0)
    found = []
    for place in scan["paths"][name]:
        cm = place["cm"][scan["offsets"].index(place["w"]) if "w" in place else middle]
        if cm is not None:
            found.append((along(points, spacing, np.array(place["at"])), scan["base"] + cm / 100))
    return np.array(sorted(found)).T


def evened(at, s, y):
    """Heights at `at` from readings y at s, with the reading noise taken out."""
    dense = np.arange(min(at[0], s[0]) - 12, max(at[-1], s[-1]) + 12)
    # Beyond the first and last readings the grade there carries on.
    value = np.interp(dense, s, y)
    for end, inner in ((0, 1), (-1, -2)):
        grade = (y[inner] - y[end]) / (s[inner] - s[end])
        past = dense < s[0] if end == 0 else dense > s[-1]
        value[past] = y[end] + grade * (dense[past] - s[end])
    return np.interp(at, dense, smooth(value, False, 1, 3))


nodes = {v["id"]: np.array([v["x"], v["z"]]) for v in world["nodes"]}
# First a level junction at the north end of the bridge, at the ring's own height
# there: what the estimate beyond the scan was made with.
level = {}
for node in ("bridge-north",):
    i, _ = nearest(ring, nodes[node])
    level[node] = float(h[i])
    away = np.hypot(*(ring - nodes[node]).T)
    w = ease((away - FLAT) / 40)
    h = h * w + level[node] * (1 - w)
    h = limit(h, True, step, away <= FLAT)

# Past the south junction the ring falls away at 8 % one way and climbs the
# other, which the smoothing above had flattened. The scan has the road up to
# 45 m from the node. Beyond, where it does not see the road, an estimate: the
# laser survey tiles, which agree with the scan within 0.06 m where both have the
# road, smoothed only lightly and carried on from the scan's last reading. By
# 125 m the tiles are as flat as the smoothed profile, and it takes over.
def splice(node, reach, scan, weight):
    """Puts the scan's heights into the ring around a node, `reach` points each way."""
    scan_s, scan_y = scanned("ring", ring, step, scan)
    i, _ = nearest(ring, nodes[node])
    run = np.arange(i - reach, i + reach + 1)
    at = run * step
    tiles_y = smooth(filtered(raw[run], False, lambda w: np.median(w, 1), 1), False, step, 6)
    first, last = scan_s[0], scan_s[-1]
    gap = [scan_y[k] - np.interp(scan_s[k], at, tiles_y) for k in (0, -1)]
    fade = lambda d: 1 - ease(d / 40)
    rest = tiles_y + np.where(at < first, gap[0] * fade(first - at), gap[1] * fade(at - last))
    outside = (at < first - 2) | (at > last + 2)
    s_all = np.concatenate([at[outside], scan_s])
    order = np.argsort(s_all)
    fine = evened(at, s_all[order], np.concatenate([rest[outside], scan_y])[order])
    h[run] += (fine - h[run]) * weight(at, i * step, first, last)


splice("bridge-south", 40, SCAN, lambda at, node, first, last: 1 - ease((np.abs(at - node) - 95) / 30))
# The north junction likewise, where the scan has the road for 160 m up the
# north-east arm and 195 m down the other way.
splice("bridge-north", 50, NORTH,
       lambda at, node, first, last: 1 - ease(np.maximum(first - at, at - last) / 25))

bridge, bridge_step = even(world["bridge"], False, 3)
scan_s, scan_y = scanned("bridge", bridge, bridge_step)
level["bridge-south"] = south = float(evened(np.array([scan_s[-1]]), scan_s, scan_y)[0])
level["slip-end"] = float(h[nearest(ring, nodes["slip-end"])[0]])

# The bridge: the scan's heights from end to end.
north_s, north_y = scanned("bridge", bridge, bridge_step, NORTH)
beyond = scan_s > north_s[-1] + 2
a = evened(np.arange(len(bridge)) * bridge_step,
           np.concatenate([north_s, scan_s[beyond]]), np.concatenate([north_y, scan_y[beyond]]))

paths = {"ring": h, "bridge": a}
edges = {}
for edge in world["edges"]:
    pts, s = even(edge["pts"], False, 4)
    a = smooth(np.maximum(measure(pts, s, False), LAKE + 1.2), False, s, 15)
    # Where a link runs beside the ring the two share one surface.
    close = [nearest(ring, p) for p in pts]
    beside = ease((np.array([d for _, d in close]) - 10) / 20)
    a = a * beside + np.array([h[i] for i, _ in close]) * (1 - beside)
    for node in level:
        if node == "slip-end":
            continue
        d = np.hypot(*(pts - nodes[node]).T)
        k = ease((d - FLAT) / 30)
        a = a * k + level[node] * (1 - k)
    fixed = (beside < 0.01) | (np.hypot(*(pts - nodes["bridge-north"]).T) <= FLAT)
    fixed |= np.hypot(*(pts - nodes["bridge-south"]).T) <= FLAT
    fixed[[0, -1]] = True
    a = limit(a, False, s, fixed)
    for scan in (SCAN, NORTH):
        if edge["id"] in scan["paths"]:
            a = evened(np.arange(len(pts)) * s, *scanned(edge["id"], pts, s, scan))
    paths[edge["id"]] = a

# The crossfall by the south junction, from the readings 1.5 to 4.5 m either
# side of each place. The game's estimate is level around a junction, and takes
# over where the weight falls to nothing.
falls = {}
for name, (full, none) in {"ring": (32, 45), "bridge": (110, 160), "stub-south": (90, 100)}.items():
    rows = []
    for place in SCAN["paths"][name]:
        p = np.array(place["at"])
        weight = 1 - float(ease((np.hypot(*(p - nodes["bridge-south"])) - full) / (none - full)))
        y = {w: c for w, c in zip(SCAN["offsets"], place["cm"]) if c is not None}
        if weight == 0 or 0 not in y or "w" in place:
            continue
        # The deck's walks begin 3.7 m out.
        reach = (1.5, 3) if name == "bridge" else (1.5, 3, 4.5)
        left, right = ([(y[s * w] - y[0]) / (s * w) for w in reach if s * w in y] for s in (1, -1))
        if left and right:
            left, right = np.median(left), np.median(right)
            rows.append([*p, (right - left) / 2, (left + right) / 2, weight])
    rows = np.array(rows)
    for k in (2, 3):
        rows[:, k] = smooth(filtered(rows[:, k], False, lambda w: np.median(w, 1), 1), False, 3, 6)
    # A road with a hollow line is where two meet: level across.
    rows[:, 2] = np.clip(rows[:, 2], 0, 2)
    if name == "ring":
        # The readings stop before the weight does; let the tilt run out there.
        for end in (0, -1):
            rows[:, 4] *= ease(np.hypot(*(rows[:, :2] - rows[end, :2]).T) / 14)
    falls[name] = [[round(float(v), 2) for v in row] for row in rows]
falls_north = {}
for name in NORTH["paths"]:
    rows = []
    for place in NORTH["paths"][name]:
        y = {w: c for w, c in zip(NORTH["offsets"], place["cm"]) if c is not None}
        # A plane with a ridge through the readings over the lanes.
        w = np.array([v for v in y if abs(v) <= 3])
        if len(w) < 4:
            continue
        fit = np.linalg.lstsq(np.stack([np.ones(len(w)), w, -np.abs(w)], 1), np.array([y[v] for v in w]), rcond=None)[0]
        rows.append([*place["at"], fit[2], fit[1], 1])
    rows = np.array(rows)
    for k in (2, 3):
        rows[:, k] = smooth(filtered(rows[:, k], False, lambda w: np.median(w, 1), 1), False, 3, 6)
    # Level across at the node itself, where the roads run into each other.
    away = np.hypot(*(rows[:, :2] - nodes["bridge-north"]).T)
    rows[:, 2] = np.clip(rows[:, 2], 0, 2) * ease((away - 12) / 30)
    if name in ("ring", "bridge"):
        for end in (0, -1) if name == "ring" else (-1,):
            rows[:, 4] *= ease(np.hypot(*(rows[:, :2] - rows[end, :2]).T) / 45)
    falls_north[name] = [[round(float(v), 2) for v in row] for row in rows]
for side, found, scan in (("south", falls, SCAN), ("north", falls_north, NORTH)):
    json.dump(
        {
            "note": f"Written by tools/elevation.py from tools/survey-traces/{side}-heights.json."
                    " Rows are x, z, crown and superelevation in per cent (as in src/crossfall.ts)"
                    " and the weight against the estimate.",
            "source": scan["source"],
            "paths": found,
        },
        open(f"src/road-data/{side}-crossfall.json", "w"), ensure_ascii=False, separators=(",", ":"),
    )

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
        # Millimetres: a centimetre in 3 m would be a visible change of grade.
        "paths": {k: [round(float(v), 3) for v in a] for k, a in paths.items()},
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

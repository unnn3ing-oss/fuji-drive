"""Draw the painted shapes of the bridge's north junction as clean templates.

Usage: python3 -I tools/north_paint.py <raster.npz>...
       rasters are kept by `north_trace.py --raster`; each may carry its own
       corner as `x0`, `z0`. Later ones only fill what earlier ones miss.
Run after north_trace.py: it writes `shapes`, `guides` and a few lines into
src/road-data/north-junction.json.

What is painted, and roughly where, is read by hand (tools/survey-traces/
north-paint.json). Each arrow, chevron, letter, bar and dash is then a template
moved over the scan until the paint is brightest inside it and darkest around
it. Wear, cracks and holes in the scan therefore never shape an outline.
"""
import json, sys

import numpy as np
from scipy import ndimage, optimize
from shapely import affinity, contains_xy, segmentize, transform
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import unary_union

from smooth_line import clear_of, smooth

DATA = "src/road-data/north-junction.json"
data = json.load(open(DATA))
guide = json.load(open("tools/survey-traces/north-paint.json"))
X0, Z0, X1, Z1, CELL = 1500, 370, 1760, 670, 0.05

# ---- The scan's brightness above the asphalt around it, 0 to 1. ----
shape = (round((Z1 - Z0) / CELL), round((X1 - X0) / CELL))
light, seen = np.zeros(shape), np.zeros(shape)
for name in sys.argv[1:]:
    r = np.load(name)
    i0 = round(((float(r["z0"]) if "z0" in r else 420) - Z0) / CELL)
    j0 = round(((float(r["x0"]) if "x0" in r else 1500) - X0) / CELL)
    v = r["i"]
    ok = (r["n"] > 0) if "n" in r else v > 0
    a, b = max(0, -i0), max(0, -j0)
    h = min(v.shape[0], shape[0] - i0) - a
    w = min(v.shape[1], shape[1] - j0) - b
    at = np.s_[i0 + a : i0 + a + h, j0 + b : j0 + b + w]
    fill = ok[a : a + h, b : b + w] & (seen[at] == 0)
    light[at] = np.where(fill, v[a : a + h, b : b + w], light[at])
    seen[at] = np.maximum(seen[at], fill)
blur = lambda v: ndimage.gaussian_filter(v, 0.6)
light = np.where(seen > 0, blur(light * seen) / np.maximum(blur(seen), 0.1), 0)
back = ndimage.percentile_filter(ndimage.zoom(light, 0.25, order=1), 35, 25)
back = ndimage.zoom(back, 4, order=1)[: shape[0], : shape[1]]
rise = light - back


def sample(p, field, order=1):
    p = np.asarray(p, float)
    return ndimage.map_coordinates(field, [(p[..., 1] - Z0) / CELL - 0.5, (p[..., 0] - X0) / CELL - 0.5], order=order)


# ---- Templates: u metres to the driver's right, v ahead. ----
R = lambda u0, v0, u1, v1: box(u0, v0, u1, v1)
Q = lambda *p: Polygon(p)
bar = lambda a, b, w: LineString([a, b]).buffer(w / 2, cap_style="flat")


def curve(points, w):
    return LineString(points).buffer(w / 2, cap_style="flat", join_style="mitre")


def px(k, du, dv, points):
    """Read off a rectified crop of the scan, `k` pixels to the metre."""
    return [(x / k + du, dv - y / k) for x, y in points]


HEAD = [(-0.23, 2.46), (0.23, 2.46), (0.02, 4.92), (-0.02, 4.92)]
STRAIGHT = unary_union([R(-0.105, 0, 0.105, 2.5), Polygon(HEAD)])
# The head of a right-turn arrow, drawn out for the driver's low eye.
HOOK = px(130, -0.7, 5.2, [(76, 420), (104, 420), (104, 235), (112, 226), (117, 313), (133, 285), (156, 180), (125, 38), (113, 38), (112, 122), (107, 140), (80, 162), (72, 195), (72, 240)])
RIGHT = unary_union([R(-0.105, 0, 0.105, 2.5), Polygon(HOOK).buffer(0)])
BRANCH = px(130, -0.7, 5.2, [(102, 470), (112, 455), (118, 362), (128, 362), (160, 490), (140, 575), (124, 632), (118, 632), (112, 545), (102, 560)])
BRANCH = Polygon([(max(0, u), v) for u, v in BRANCH])
STRAIGHT_RIGHT = unary_union([R(-0.105, 0, 0.105, 2.9), Polygon([(-0.24, 2.77), (0.24, 2.77), (0.02, 4.92), (-0.02, 4.92)]), BRANCH])


def bent():
    """The straight arrow, its line bending right from 1.2 m on."""
    def warp(x, y):
        x, y = np.asarray(x), np.asarray(y)
        return x + 0.054 * np.maximum(0, y - 1.2) ** 2, y
    return transform(segmentize(STRAIGHT, 0.4), warp, interleaved=False)


p1 = lambda *points: px(130, -1.1, 3.2 - 1.6, points)
OI = unary_union([  # 追
    Polygon(p1((77, 25), (103, 25), (103, 68), (77, 68))),
    Polygon(p1((66, 103), (110, 103), (118, 325), (135, 347), (160, 358), (222, 358), (226, 402), (150, 405), (108, 376), (88, 402), (80, 350), (92, 325), (92, 148), (66, 148))),
    Polygon(p1((120, 60), (128, 18), (140, 8), (158, 8), (150, 42), (212, 42), (212, 166), (153, 166), (153, 201), (220, 201), (220, 322), (133, 322)),
            [p1((148, 90), (190, 90), (190, 124), (148, 124)), p1((158, 245), (200, 245), (200, 282), (158, 282))]),
])
m = lambda dv: lambda *points: px(130, -1.1, 3.2 - 1.6 - dv, points)
p2 = m(0)
TOTSU = unary_union([  # 突
    Polygon(p2((400, 8), (425, 8), (425, 58), (485, 58), (485, 135), (461, 135), (461, 98), (361, 98), (361, 135), (339, 135), (339, 58), (400, 58))),
    Polygon(p2((375, 137), (395, 148), (362, 195), (342, 183))),
    Polygon(p2((428, 147), (447, 137), (484, 183), (466, 196))),
    unary_union([Polygon(p2((399, 185), (426, 185), (426, 280), (399, 280))), Polygon(p2((339, 226), (484, 226), (484, 268), (339, 268))),
                 Polygon(p2((399, 262), (418, 290), (364, 385), (342, 378))), Polygon(p2((426, 262), (482, 378), (460, 387), (408, 290)))]),
])
TOTSU = affinity.translate(TOTSU, -294 / 130, 0)
CHUU = unary_union([  # 注
    Polygon(p2((634, 66), (676, 66), (676, 110), (634, 110))), Polygon(p2((634, 148), (676, 148), (676, 190), (634, 190))),
    Polygon(p2((654, 238), (677, 238), (661, 418), (640, 418))),
    unary_union([Polygon(p2(a, b, c, d)) for a, b, c, d in (((722, 30), (748, 30), (748, 400), (722, 400)), ((690, 97), (780, 97), (780, 137), (690, 137)),
        ((690, 236), (780, 236), (780, 280), (690, 280)), ((692, 380), (781, 380), (781, 423), (692, 423)))]),
])
CHUU = affinity.translate(CHUU, -588 / 130, 0)
rect = lambda x0, y0, x1, y1: Polygon(p2((x0, y0), (x1, y0), (x1, y1), (x0, y1)))
I = unary_union([  # 意
    unary_union([rect(998, 10, 1024, 40), rect(940, 32, 1084, 75), rect(975, 70, 1000, 100), rect(1022, 70, 1048, 100), rect(940, 97, 1084, 138)]),
    rect(950, 148, 1073, 310) - rect(977, 194, 1045, 208) - rect(977, 252, 1045, 267),
    Polygon(p2((953, 318), (976, 318), (963, 407), (941, 407))),
    Polygon(p2((984, 318), (1009, 318), (1009, 361), (1086, 361), (1086, 408), (984, 408))), rect(1027, 318, 1049, 351), rect(1062, 318, 1085, 351),
])
I = affinity.translate(I, -882 / 130, 0)
p4 = lambda *points: px(130, -1.2, 5.6, points)
FORTY = unary_union([
    unary_union([Polygon(p4((107, 95), (130, 95), (130, 742), (107, 742))), Polygon(p4((66, 515), (143, 515), (143, 575), (66, 575))), Polygon(p4((107, 95), (125, 95), (87, 515), (66, 515)))]),
    LineString(p4((186, 126), (186, 711))).buffer(0.24, quad_segs=4) - LineString(p4((187, 167), (187, 673))).buffer(0.09, quad_segs=3),
])
FORTY = affinity.translate(FORTY, -(142 / 130 - 1.2), -(5.6 - 418 / 130))
p5 = lambda *points: px(130, -3, 0.6 + 2.65, points)
TOMARE = unary_union([  # 止まれ, only traces of it left; what is missing by the letters' form
    unary_union([Polygon(p5((155, 545), (262, 545), (262, 580), (155, 580))), curve(p5((203, 275), (203, 550)), 0.12), curve(p5((168, 400), (168, 550)), 0.12), Polygon(p5((203, 375), (253, 375), (253, 420), (203, 420)))]),
    unary_union([Polygon(p5((318, 312), (430, 312), (430, 342), (318, 342))), Polygon(p5((325, 385), (436, 385), (436, 415), (325, 415))), curve(p5((388, 265), (388, 560), (365, 562), (350, 545), (350, 485), (365, 465), (388, 465), (420, 495)), 0.13)]),
    unary_union([curve(p5((556, 250), (556, 575)), 0.13), curve(p5((505, 340), (560, 325), (512, 500)), 0.13), curve(p5((556, 385), (585, 305), (604, 330), (604, 520), (640, 560)), 0.13)]),
])


def chevrons(half, slope, thick, pitch, n=3):
    out = []
    for k in range(n):
        v = -k * pitch
        out.append(Polygon([(0, v), (half, v - half * slope), (half, v - half * slope - thick), (0, v - thick), (-half, v - half * slope - thick), (-half, v - half * slope)]))
    return unary_union(out)


# ---- Placing. ----
def place(form, x, z, turn):
    """`turn` is the driver's heading: atan2(dz, dx)."""
    c, s = np.cos(turn), np.sin(turn)
    return affinity.affine_transform(form, [-s, c, c, s, x, z])


def score(form, x, z, turn, grid={}):
    """How much brighter the scan is in the shape than just around it."""
    key = id(form)
    if key not in grid:
        a, b, c, d = form.bounds
        u, v = np.meshgrid(np.arange(a - 0.2, c + 0.2, 0.03), np.arange(b - 0.2, d + 0.2, 0.03))
        inside = contains_xy(form.buffer(-0.02), u, v)
        around = contains_xy(form.buffer(0.14), u, v) & ~contains_xy(form.buffer(0.04), u, v)
        grid[key] = (form, u[inside], v[inside], u[around], v[around])
    _, u, v, p, q = grid[key]
    c, s = np.cos(turn), np.sin(turn)
    def mean(u, v):
        p = np.stack([x - s * u + c * v, z + c * u + s * v], -1)
        ok = sample(p, seen) > 0.9
        return (np.clip(sample(p, rise) / 8000, -0.2, 1) * ok).sum() / max(ok.sum(), 1), ok.mean()
    (a, m_), (b, _) = mean(u, v), mean(p, q)
    return a - b, m_


def settle(form, x, z, turn, reach=0.45, swing=0.12, sides=0.15, step=0.15):
    def cost(q):
        return -score(form, x + q[0], z + q[1], turn + q[2])[0] + 0.02 * (q[0] ** 2 + q[1] ** 2) + 9 * max(0, abs(q[2]) - swing) + 9 * max(0, np.hypot(q[0], q[1]) - np.hypot(reach, sides) - 0.1)
    best = None
    c, s = np.cos(turn), np.sin(turn)
    for along in np.arange(-reach, reach + 0.01, step):
        for side in np.arange(-sides, sides + 0.01, step):
            for spin in (0,) if step == 0.15 else (-0.06, 0, 0.06):
                q = (c * along - s * side, s * along + c * side, spin)
                if best is None or cost(q) < cost(best):
                    best = q
    q = optimize.minimize(cost, best, method="Nelder-Mead", options={"initial_simplex": np.array([best, np.add(best, (0.08, 0, 0)), np.add(best, (0, 0.08, 0)), np.add(best, (0, 0, 0.04))]), "xatol": 0.002, "fatol": 1e-4}).x
    return x + q[0], z + q[1], turn + q[2], *score(form, x + q[0], z + q[1], turn + q[2])


shapes, report = [], []


def ring(c, n=2):
    return [[round(float(x), n), round(float(z), n)] for x, z in list(c)[:-1]]


def add(form, kind, **tags):
    for part in getattr(form, "geoms", [form]):
        if part.area < 0.01:
            continue
        shapes.append([ring(part.exterior.coords)] + [ring(h.coords) for h in part.interiors] + [{"kind": kind, **{k: 1 for k, v in tags.items() if v}}])


def line(name):
    if name == "orange.arm+":  # past its worn end, along the ends of the bars
        return np.array(data["orange"]["arm"] + [[1634.7, 518.6], [1632, 521.6], [1630.2, 523], [1628.8, 524.8], [1627.3, 527.3], [1626.6, 530.9]])
    return np.array(data["orange"][name[7:]] if name.startswith("orange.") else data["lines"][name])


# Lines put right by hand.
for name, pts in guide["lines"].items():
    if name != "note":
        data["lines"][name] = pts
start = guide["orange"]["bridgeFrom"]
bridge = [p for p in data["orange"]["bridge"] if p[0] < start[0] - 0.3]
data["orange"]["bridge"] = [start] + bridge
if data["orange"]["leg"][0][0] < 1610:
    data["orange"]["leg"] = guide["orange"]["legBefore"] + data["orange"]["leg"]
data["guides"] = [g if k == 0 else [start] + [p for p in g if p[0] > start[0] + 1] for k, g in enumerate(data["guides"])]

# Lane middles put right where the paint was read anew.
for name, fix in guide["lanes"].items():
    if name == "note":
        continue
    old = data["lanes"][name]
    if "after" in fix:
        near = min(range(len(old)), key=lambda i: np.hypot(*np.subtract(old[i], fix["after"])))
        data["lanes"][name] = old[: near + 1] + fix["pts"]
    else:  # halfway between the lines on its two sides, eased in and out
        p = LineString(old)
        p = np.array([p.interpolate(s).coords[0] for s in np.arange(0, p.length, 1.5)] + [old[-1]])
        a, b = (LineString(data["lines"][n]) for n in fix["between"])
        middle = np.zeros(p.shape)
        for i, q in enumerate(p):
            u, v = a.interpolate(a.project(Point(q))), b.interpolate(b.project(Point(q)))
            beside = 0.5 < a.project(Point(q)) < a.length - 0.5 and 0.5 < b.project(Point(q)) < b.length - 0.5
            middle[i] = (np.array([(u.x + v.x) / 2, (u.y + v.y) / 2]) - q) if beside else 0
        p = p + ndimage.gaussian_filter1d(middle, 2.5, axis=0, mode="nearest")
        data["lanes"][name] = [[round(float(x), 2), round(float(z), 2)] for x, z in p]

# Arrows.
FORMS = {"straight": STRAIGHT, "right": RIGHT, "left": affinity.scale(RIGHT, -1, 1, origin=(0, 0)), "straight-right": STRAIGHT_RIGHT, "bent": bent()}
for a in guide["arrows"]:
    x, z, t, fit, there = settle(FORMS[a["what"]], *a["at"], np.arctan2(a["way"][1], a["way"][0]))
    add(place(FORMS[a["what"]], x, z, t), "arrow")
    report.append(("arrow " + a["what"], round(x, 2), round(z, 2), round(fit, 2), round(there, 2)))

# Letters.
LETTERS = dict(zip("追突注意", (OI, TOTSU, CHUU, I))) | {"40": FORTY, "止まれ": TOMARE}
for g in guide["glyphs"]:
    if g.get("dropped"):  # not in the photos (north-paint.json)
        continue
    x, z, t, fit, there = *g["at"], np.arctan2(g["way"][1], g["way"][0]), 0, 1
    if not g.get("fixed"):
        x, z, t, fit, there = settle(LETTERS[g["what"]], x, z, t, 0.96, sides=0.48, step=0.12)
    add(place(LETTERS[g["what"]], x, z, t), "letter", orange=g.get("orange"), worn=g.get("worn"))
    report.append(("letter " + g["what"], round(x, 2), round(z, 2), round(fit, 2), round(there, 2)))

# Chevrons: one form for each lane, tried on those seen best, each then placed.
for row in guide["chevrons"]:
    if row.get("dropped"):
        continue
    at = np.array(row["at"], float)
    ways = np.gradient(at, axis=0) * (1 if row["back"] else -1)
    if row["name"] == "leg":
        ways = -np.gradient(at, axis=0)
    whole = [k for k in range(len(at)) if k not in row.get("hidden", [])]
    probe = [settle(chevrons(1.2, 1.7, 0.3, 0.53), *at[k], np.arctan2(ways[k][1], ways[k][0]), 0.72, sides=0.24, step=0.08) for k in whole]
    probe = [p[:3] for p in sorted(probe, key=lambda p: -p[3] * p[4])[:4]]

    def suits(q):
        form = chevrons(*q[:2], 0.3, q[2])
        return np.mean([settle(form, *spot, 0.16, sides=0.16, step=0.08)[3] for spot in probe])

    half, slope, pitch = max(((h, e, p) for h in (1.15, 1.25, 1.35) for e in (1.6, 1.7, 1.8, 1.9) for p in (0.5, 0.53, 0.56)), key=suits)
    CHEVRON = chevrons(half, slope, 0.3, pitch)
    report.append((f"chevrons {row['name']}: {half} m to each side, slope {slope}, {pitch} m apart",))
    ways = np.arctan2(ways[:, 1], ways[:, 0])
    spots = {k: settle(CHEVRON, *at[k], ways[k], 0.72, sides=0.24, step=0.08) for k in whole}
    # They stand evenly along the lane: one caught on a neighbouring stripe is
    # tried again where the others put it.
    for _ in range(3):
        for k in whole:
            rest = sorted((i for i in whole if i != k), key=lambda i: abs(i - k))[:4]
            due = np.array([np.polyval(np.polyfit(rest, [spots[i][j] for i in rest], 2), k) for j in (0, 1, 2)])
            if np.hypot(*(due[:2] - spots[k][:2])) > 0.15:
                spots[k] = settle(CHEVRON, *due, 0.08, sides=0.08, step=0.08)
    for k in whole:
        report.append((f"chevron {row['name']} {k}", *[round(v, 2) for v in spots[k]]))
    spots = {k: v[:3] for k, v in spots.items()}
    known = sorted(spots)
    for k in row.get("hidden", []):  # at the spacing of the two nearest seen
        i, j = sorted(sorted(known, key=lambda i: abs(i - k))[:2])
        spots[k] = tuple(np.array(spots[i]) + (np.array(spots[j]) - spots[i]) * (k - i) / (j - i))
    for k in sorted(spots):
        add(place(CHEVRON, *spots[k]), "chevron")

# Broken lines beside the lane lines, evenly spaced.
def along(pts):
    p = np.array(pts, float)
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    return p, s


for row in guide["dashes"]:
    if row.get("dropped"):
        continue
    p, s = along(row["ref"])
    if s[-1] == 0:
        continue
    fine = np.arange(0, s[-1], 0.05)
    c = np.stack([np.interp(fine, s, p[:, k]) for k in (0, 1)], 1)
    c = ndimage.gaussian_filter1d(c, 20, axis=0, mode="nearest")
    t = np.gradient(c, axis=0)
    t /= np.hypot(*t.T)[:, None]
    m_ = np.stack([-t[:, 1], t[:, 0]], 1)
    near = lambda q: int(np.argmin(np.hypot(*(c - np.array(q)).T)))
    a, b = sorted(near(q) for q in row["range"])
    # `side`: which way off the line the lane lies, for a line run south-west.
    south = c[-1][1] > c[0][1]
    sign = -row["side"][0] if south else row["side"][0]
    w = np.arange(0.05, 0.9, 0.02)
    strip = np.clip(sample(c[:, None] + m_[:, None] * (sign * w)[None, :, None], rise) / 8000, 0, 1)
    ok = sample(c, seen) > 0.9
    # Where across: the offset whose brightness goes on and off the most.
    best = (-9,)
    L, W = 1.0, 0.25
    for o in np.arange(0.17, 0.6, 0.02):
        band = strip[:, np.abs(w - o) < W / 2 - 0.02].mean(1) - 0.5 * strip[:, np.abs(w - o - W / 2 - 0.08) < 0.05].mean(1)
        cum = np.r_[0, np.cumsum(np.where(ok, band, 0))]
        for pitch in np.arange(1.9, 2.1, 0.01):
            for phase in np.arange(0, pitch, 0.05):
                k = a + np.round((phase + np.arange(0, (b - a) * 0.05 - phase - L * 0.5, pitch)) / 0.05).astype(int)
                k = k[k + 20 < len(fine)]
                on = (cum[k + 20] - cum[k]).sum()
                total = cum[min(b + 1, len(cum) - 1)] - cum[a]
                value = (on - (total - on)) / len(k)
                if value > best[0]:
                    best = (value, o, pitch, phase, k)
    _, o, pitch, phase, k = best
    middles = k + 10
    # Each eased on to its own paint, evened out along the row.
    dash = R(-W / 2, -L / 2, W / 2, L / 2)
    moved, fits = [], []
    for i in middles:
        q = c[i] + m_[i] * sign * o
        turn = np.arctan2(t[i][1], t[i][0])
        tries = [(score(dash, *(q + m_[i] * u + t[i] * v), turn)[0], u, v) for u in np.arange(-0.24, 0.25, 0.04) for v in np.arange(-0.2, 0.21, 0.05)]
        f, u, v = max(tries)
        moved.append((u, v)), fits.append(f)
    moved, fits = np.array(moved), np.array(fits)
    good = fits > 0.35 * np.percentile(fits, 80)
    even = [ndimage.gaussian_filter1d(ndimage.median_filter(np.interp(np.arange(len(k)), np.flatnonzero(good), moved[good, j]), 5, mode="nearest"), 2, mode="nearest") for j in (0, 1)]
    for n, i in enumerate(middles):
        q = c[i] + m_[i] * (sign * o + even[0][n]) + t[i] * even[1][n]
        add(place(dash, *q, np.arctan2(t[i][1], t[i][0])), "dash", worn=row.get("worn"))
    report.append((f"dashes {row['name']}: {len(k)}, every {pitch:.2f} m, {o:.2f} m off, seen {good.mean():.2f}", round(float(np.median(fits)), 2)))

# Bars of the hatched zones, their ends on the lines beside them.
def region(left, right):
    p, q = line(left), line(right)
    if np.hypot(*(p[-1] - q[0])) > np.hypot(*(p[-1] - q[-1])):
        q = q[::-1]
    # Only where the two run side by side.
    near = lambda l, e: int(np.argmin(np.hypot(*(l - e).T)))
    a, b = near(q, p[-1]), near(q, p[0])
    q = q[min(a, b) : max(a, b) + 1]
    a, b = near(p, q[-1]), near(p, q[0])
    p = p[min(a, b) : max(a, b) + 1]
    return Polygon(np.vstack([p, q])).buffer(0)


def off_lines(form, names, gap=0.075):
    for name in names:
        p = line(name)
        if name == "wedge":
            p = np.vstack([p, p[:1]])
        form = form.difference(LineString(p).buffer(gap + (0 if not name.startswith("orange") else 0.0)))
    parts = getattr(form, "geoms", [form])
    return max(parts, key=lambda g: g.area)


def measured(x, z, turn, width, least=0.45):
    """Bar through x, z: its middle, heading and how far it runs each way."""
    probe = R(-width / 2, -0.5, width / 2, 0.5)
    x, z, turn, *_ = settle(probe, x, z, turn, 0.15, 0.2)
    c, s = np.cos(turn), np.sin(turn)
    v = np.arange(-4.5, 4.5, 0.05)
    u = np.arange(-width / 2 + 0.05, width / 2 - 0.04, 0.03)
    q = np.stack([x - s * u[:, None] + c * v, z + c * u[:, None] + s * v], -1)
    b = np.clip(sample(q, rise) / 8000, 0, 1).mean(0)
    b[sample(q, seen).mean(0) < 0.6] = 1
    b = ndimage.uniform_filter1d(b, 5)
    mid = len(v) // 2
    hi = next((i for i in range(mid, len(v)) if b[i] < least), len(v) - 1)
    lo = next((i for i in range(mid, 0, -1) if b[i] < least), 0)
    return x, z, turn, v[lo], v[hi]


for zone in guide["bars"]:
    found = []
    for x, z in zone["seeds"]:
        if zone["axis"]:
            turn = np.arctan2(zone["axis"][1], zone["axis"][0])
        else:  # across the band, from the corner's line towards its middle
            turn = np.arctan2(1.0, {True: 1.45, False: 1.0}[x < 1611]) if x < 1613 else np.interp(x, [1613, 1619], [0.75, 1.42])
        found.append(measured(x, z, turn, zone["width"], 0.3 if zone.get("worn") else 0.45))
    turns = np.array([f[2] for f in found])
    if zone["axis"]:
        turns[:] = np.median(turns)
    if "left" in zone:
        room, names = region(zone["left"], zone["right"]), [zone["left"], zone["right"]]
    elif "inside" in zone:
        room, names = Polygon(line(zone["inside"])), [zone["inside"]]
    else:
        room = None
    forms = []
    if room is None:
        lo, hi = np.array([f[3] for f in found]), np.array([f[4] for f in found])
        if zone["axis"]:  # one even border, so the ends run evenly
            x_ = np.arange(len(lo))
            lo = np.polyval(np.polyfit(x_, ndimage.median_filter(lo, 3, mode="nearest"), 3), x_)
    for k, (x, z, _, a, b) in enumerate(found):
        if room is not None:
            strip = place(R(-zone["width"] / 2, -6, zone["width"] / 2, 6), x, z, turns[k])
            form = off_lines(strip & room, names)
        elif zone.get("right"):
            strip = place(R(-zone["width"] / 2, lo[k], zone["width"] / 2, 3), x, z, turns[k])
            # The inner end is cut along the road, as the outer one is.
            q = line(zone["right"])
            j_ = int(np.argmin(np.hypot(*(q - [x, z]).T)))
            j_ = min(max(j_, 1), len(q) - 2)
            d = q[j_ + 1] - q[j_ - 1]
            d = d / np.hypot(*d)
            tip = np.array([x, z]) + np.array([np.cos(turns[k]), np.sin(turns[k])]) * (lo[k] + 0.3)
            right = np.array([-d[1], d[0]])
            if right @ (np.array([x, z]) - tip) < 0:
                right = -right
            half = Polygon([tip - d * 5, tip + d * 5, tip + d * 5 + right * 6, tip - d * 5 + right * 6])
            strip = place(R(-zone["width"] / 2, -3, zone["width"] / 2, 3), x, z, turns[k]) & half
            road = Polygon(np.vstack([q, (q - np.array([1.0, 0.36]) * 3)[::-1]])).buffer(0)
            form = off_lines(strip & road, [zone["right"]])
        else:
            far = Polygon(data["plaza"][::-1]).buffer(0)
            strip = place(R(-zone["width"] / 2, -3, zone["width"] / 2, hi[k]), x, z, turns[k])
            inner = Polygon(np.array(data["lines"]["corner"])).buffer(0)
            form = off_lines(strip & inner, ["corner"])
        forms.append(form)
        add(form.simplify(0.004), "bar", worn=zone.get("worn"))
    report.append((f"bars {zone['name']}", len(forms), "areas", [round(f.area, 2) for f in forms]))

# The nested angles ahead of the large island and at its tip.
for nose in guide["noses"]:
    room = region(nose["left"], nose["right"])
    W = nose["width"]
    turns = []
    long = max(1, len(nose["at"]) - 7)
    for x, z in nose["at"][:long]:  # the long ones show the two headings
        one = []
        for u, v in nose["arms"]:
            far = 1.2 if nose["name"] == "gore" else 0.5
            _, _, t, *_ = settle(R(-W / 2, -far + 0.2, W / 2, far - 0.2), x + u * far, z + v * far, np.arctan2(v, u), 0.05, 0.12)
            one.append(t)
        turns.append(one)
    usual = np.median(np.array(turns), 0)
    turns = [[t[0], usual[1]] for t in turns] + [usual] * (len(nose["at"]) - long)

    def angle(turns, l=9.0):
        """Tip at the outer corner."""
        d = [np.array([np.cos(t), np.sin(t)]) for t in turns]
        return LineString([d[0] * l, (0, 0), d[1] * l]).buffer(W / 2, cap_style="flat", join_style="mitre")

    for (x, z), ways in zip(nose["at"], turns):
        size = 1.6 if nose["name"] == "gore" else 0.7
        form = angle(ways, size)
        local = affinity.affine_transform(form, [0, 1, 1, 0, 0, 0])  # to u, v with heading 0
        px_, pz_, _, fit, _ = settle(local, x, z, 0.0, 0.45, 0.0)
        whole = affinity.translate(angle(ways), px_, pz_) & room
        for island in data["islands"].values():
            whole = whole.difference(Polygon(island).buffer(0.1))
        form = off_lines(whole, [nose["left"], nose["right"]])
        if form.area > 0.15:
            add(form.simplify(0.004), "nose")
        report.append((f"nose {nose['name']}", round(px_, 2), round(pz_, 2), round(fit, 2), round(form.area, 2)))

# Single pieces of line, and the dashes across the junction.
for piece in guide["pieces"]:
    pts = [piece["from"], *piece.get("via", []), piece["to"]]
    form = LineString(pts).buffer(piece["width"] / 2, cap_style="flat", join_style="mitre")
    if "within" in piece:
        room = region(*piece["within"])
        a, b = np.array(pts[0]), np.array(pts[-1])
        d = (b - a) / np.hypot(*(b - a))
        form = off_lines(LineString([a - d * 1.5, b + d * 1.5]).buffer(piece["width"] / 2, cap_style="flat") & room, piece["within"])
        for island in data["islands"].values():
            form = form.difference(Polygon(island).buffer(0.05))
        form = max(getattr(form, "geoms", [form]), key=lambda g: g.area)
    add(form, "piece")
DASH = R(-0.075, -0.5, 0.075, 0.5)
ends = []
for row in guide["guideDashes"]:
    p = np.array(row)
    t = np.gradient(p, axis=0)
    got = [settle(DASH, *q, np.arctan2(v, u), 0.3) for q, (u, v) in zip(p, t)]
    for x, z, turn, fit, there in got:
        add(place(DASH, x, z, turn), "dash")
    report.append(("guide dashes", [round(g[3], 2) for g in got]))
    tip = lambda g, s: [round(g[0] + s * 0.5 * np.cos(g[2]), 2), round(g[1] + s * 0.5 * np.sin(g[2]), 2)]
    ends.append([tip(got[0], -1), *[[round(g[0], 2), round(g[1], 2)] for g in got], tip(got[-1], 1)])
data["guides"] = ends

# Last, so that everything above reads the lines as traced.
# The first 2 m of this one swing 6 degrees, where the trace runs out.
data["orange"]["lanes"] = [p for p in data["orange"]["lanes"] if p[1] > 426.5]
data["orange"] = {k: smooth(v) for k, v in data["orange"].items()}
clear_of(shapes, data["orange"].values())
# The scan shows a second orange line between the two south-west bound lanes of
# the north-east arm. The owner's photos show a white broken one, and the game
# follows the photos: the trace keeps only where it runs.
data["divider"] = data["orange"].pop("lanes")
data["note"] = data["note"].split(" `shapes`")[0] + " `shapes` are templates placed by tools/north_paint.py: an outline, its holes, then what it is."
data["shapes"] = shapes
data["photos"] = (
    "Up the north-east arm past the hatched median the paint follows the owner's street photos over the 2024-01 scan: "
    "one orange centre line, a white broken lane line (`divider`), no chevrons, no broken lines beside them, no lettering "
    "no photo shows. Estimates: where `divider` and the centre line run (still the scan's places; beyond about 165 m from "
    "the junction, the game's road), and the broken line's dash and gap."
)
data.pop("broken", None)
data["lines"].pop("legSplit", None)
json.dump(data, open(DATA, "w"), ensure_ascii=False, separators=(",", ":"))
for r in report:
    print(*r)
print(len(shapes), "shapes")

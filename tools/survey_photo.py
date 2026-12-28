"""Add a traced stretch to the survey where the road scan has gaps.

Usage: python3 -I tools/survey_photo.py <strip.npz> <trace.json> public/ring-survey.json

Carries the stretch that ends where this one begins further on, as one stretch
without a join. The strip comes from tools/survey_strip.py with --lp and
--photo. Lines follow the scan's intensity where it has points and the 25 cm
aerial photo elsewhere, within 0.35 m of the hand trace. Heights are those of
the scan, or of the airborne scan's ground points less their usual difference
(`lpBiasM`). See survey_trace.py for the frame of the result.

Round the museum the paint is not this trace's: tools/museum_paint.mjs lays it
from the scan, and is run at the end when the output is public/ring-survey.json.
"""
import json, pathlib, subprocess, sys, warnings

import numpy as np
from scipy.ndimage import gaussian_filter, median_filter

warnings.simplefilter("ignore")
strip, trace, out = np.load(sys.argv[1]), json.load(open(sys.argv[2])), sys.argv[3]
CELL, REACH, MARGIN = (float(strip[k]) for k in ("cell", "reach", "margin"))
LINE, NORMAL = strip["line"], strip["normal"]
STEP, ROW, FAR, EDGE = 0.5, 2, 10.4, 9.9  # EDGE: a mouth is open out to here
END = trace["to"]
grid = np.arange(0, END + STEP / 2, STEP)
rounded = lambda a, k=2: np.round(np.asarray(a, float), k).tolist()


def smooth(v, sigma, step=STEP):
    r = max(1, int(4 * sigma / step))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) * step / sigma) ** 2)
    return np.convolve(np.pad(v, r, "reflect", reflect_type="odd"), k / k.sum(), "valid")


def fill(s, v, other=0.0):
    ok = ~np.isnan(v)
    return np.interp(s, s[ok], v[ok]) if ok.any() else np.full(len(s), other)


# --- brightness of the ground, against its surroundings ---------------------
count = strip["n"]
scan = np.where(count > 0, np.clip(strip["intensity"], 0, 22000) / 22000, np.nan).astype(np.float32)
photo = strip["photo"].astype(np.float32).mean(2)
flat = gaussian_filter(photo, 30)
spread = np.sqrt(gaussian_filter((photo - flat) ** 2, 30)) + 3
photo = (photo - flat) / spread


def painted(guess, s, reach):
    """Offset of the bright line nearest a guess, or NaN, and what showed it."""
    r = int((s + MARGIN) / CELL)
    lo, hi = int((guess - reach + REACH) / CELL), int((guess + reach + REACH) / CELL)
    if lo < 14 or hi > scan.shape[1] - 14:
        return np.nan, ""
    strips = scan[r - 6 : r + 6]
    if np.mean(~np.isnan(strips[:, lo - 6 : hi + 6])) > 0.35:
        v, half, side, least, kind = np.nanmedian(strips, 0), 1, 5, 0.09, "mms"
    else:
        v, half, side, least, kind = np.median(photo[r - 14 : r + 14], 0), 2, 9, 0.35, "photo"
    best, at = least, None
    for k in range(lo, hi + 1):
        gain = np.nanmean(v[k - half : k + half + 1]) - max(np.nanmean(v[k - side - 1 : k - side + 2]), np.nanmean(v[k + side - 1 : k + side + 2]))
        if gain > best:
            best, at = gain, k
    if at is None:
        return np.nan, ""
    q = np.arange(at - side + 1, at + side)
    u = np.nan_to_num(np.clip(v[q] - np.nanpercentile(v[q], 30), 0, None)) ** 2
    return float((u * ((q + 0.5) * CELL - REACH)).sum() / u.sum()), kind


sources = {}


def refined(name, points, reach=0.35):
    """A hand-traced line moved onto the paint wherever that can be seen."""
    p = np.array(points, float)
    s = np.arange(p[0, 0], p[-1, 0] + 0.01, STEP)
    hand = np.interp(s, *p.T)
    found = [painted(w, a, reach) for a, w in zip(s, hand)]
    off = np.array([f[0] for f in found]) - hand
    for most in (0.2, 0.12):
        off[abs(off - median_filter(fill(s, off), 13, mode="nearest")) > most] = np.nan
    kinds = np.array([f[1] for f in found])[~np.isnan(off)]
    sources[name] = {k: round(float(np.sum(kinds == k)) / len(s), 2) for k in ("mms", "photo")}
    return s, hand + smooth(fill(s, off), 1.5)


def strip_to_map(s, w):
    u = np.clip((np.asarray(s, float) + MARGIN) / 0.5, 0, len(LINE) - 1.001)
    i, f = np.floor(u).astype(int), (u % 1)[..., None]
    p, n = (a[i] * (1 - f) + a[i + 1] * f for a in (LINE, NORMAL))
    return p + n * np.asarray(w, float)[..., None]


def locate(p, line, normal, at):
    p = np.atleast_2d(p)
    i = np.array([np.argmin(np.hypot(*(line - q).T)) for q in p])
    n = normal[i]
    along = ((p - line[i]) * np.stack([-n[:, 1], n[:, 0]], 1)).sum(1)
    return at[i] + along, ((p - line[i]) * n).sum(1)


legacy = np.arange(len(LINE)) * 0.5 - MARGIN

# --- what is there already ---------------------------------------------------
book = json.load(open(out))
base = next(t for t in book["stretches"] if any(q["id"] == trace["after"] for q in t.get("pieces", [{"id": t["id"]}])))
pieces = base.get("pieces") or [{"id": base["id"], "vertices": base["vertices"], "s": [0, base["rows"][-1][-1]], "evidence": base["evidence"], "seen": base["seen"]}]
pieces = pieces[: 1 + next(i for i, q in enumerate(pieces) if q["id"] == trace["after"])]
START = pieces[-1]["s"][1]
before = [r for r in base["rows"] if r[base["columns"].index("s")] <= START + 1e-6]
first = np.array(before[-1][:2])
s0, w0 = (v[0] for v in locate(first, LINE, NORMAL, legacy))

# --- the reference line ------------------------------------------------------
lines = {}
for q in trace["lines"]:
    if q.get("raw"):
        lines[q["name"]] = tuple(np.array(q["points"], float).T)
    else:
        lines[q["name"]] = refined(q["name"], q["points"], q.get("reach", 0.35))
line = np.interp(grid, *np.array(trace["reference"], float).T)
for name, a, b in trace["follow"]:  # the painted centre line, where there is one
    k = (grid >= a) & (grid <= b)
    line[k] = np.interp(grid[k], *lines[name])
line = smooth(line, 3)
at0 = np.clip((grid - s0) / 14, 0, 1)
at0 = at0 * at0 * (3 - 2 * at0)
line = smooth(w0 * (1 - at0) + line * at0, 1.5)
keep = grid > s0 + 1
dense = np.vstack([first, strip_to_map(grid[keep], line[keep])])
# The last metres of the old line go into the smoothing, not to bend there.
tail = np.array([r[:2] for r in before[-8:-1]])
joined = np.vstack([tail, dense])
run = np.r_[0, np.cumsum(np.hypot(*np.diff(joined, axis=0).T))]
even = np.arange(0, run[-1], STEP)
xy = np.stack([smooth(np.interp(even, run, joined[:, k]), 1.5) for k in (0, 1)], 1)
hold = np.clip((even - run[len(tail)]) / 6, 0, 1)[:, None]
xy = np.stack([np.interp(even, run, joined[:, k]) for k in (0, 1)], 1) * (1 - hold) + xy * hold
xy = np.vstack([first, xy[even > run[len(tail)] + 0.25]])
run = START + np.r_[0, np.cumsum(np.hypot(*np.diff(xy, axis=0).T))]
TOTAL = float(np.floor(run[-1]) - 0.001)
tangent = np.gradient(xy, axis=0)
tangent /= np.hypot(*tangent.T)[:, None]
across = np.stack([tangent[:, 1], -tangent[:, 0]], 1)


def ours(points):
    return np.stack(locate(strip_to_map(*np.array(points, float).T), xy, across, run), 1)


def place(s, w):
    p, n = (np.stack([np.interp(s, run, a[:, k]) for k in (0, 1)], -1) for a in (xy, across))
    return p + n * np.asarray(w, float)[..., None]


def curve(points, s):
    """A traced outline as offsets at our stations; it may jump."""
    q = ours(points)
    q[:, 0] = np.maximum.accumulate(q[:, 0] + np.arange(len(q)) * 1e-6)
    return np.interp(s, *q.T)


# --- heights -----------------------------------------------------------------
air = strip["air"].copy()
air[:, 0] -= MARGIN
air[:, 2] -= trace["lpBiasM"]
air = air[np.argsort(air[:, 0])]
Y = np.where(count > 0, strip["y"], np.nan)


def points_near(s, w, ds, dw):
    """Station and offset from a place, and altitude; the scan's if it has any."""
    u, v = (q[0] for q in locate(place(np.array([s]), np.array([w])), LINE, NORMAL, legacy))
    fine = min(ds, 0.5)
    r, c = int((u - fine + MARGIN) / CELL), int((v - dw + REACH) / CELL)
    if c >= 0:
        a = Y[r : r + int(2 * fine / CELL) + 1, c : c + int(2 * dw / CELL) + 1]
        i, j = np.nonzero(~np.isnan(a))
        if len(i) > 0.2 * a.size:
            return np.stack([(r + i + 0.5) * CELL - MARGIN - u, (c + j + 0.5) * CELL - REACH - v, a[i, j]], 1), "mms"
    k = slice(*np.searchsorted(air[:, 0], [u - ds, u + ds]))
    q = air[k]
    q = q[abs(q[:, 1] - v) <= dw]
    return np.stack([q[:, 0] - u, q[:, 1] - v, q[:, 2]], 1), "lp"


def lip(s, w, sign):
    """Height of the kerb's top where the road scan shows it: the airborne points
    miss a kerb that stands above the walk behind it."""
    q, kind = points_near(s, w + sign * 0.1, 0.4, 0.3)
    if kind != "mms":
        return np.nan
    c = np.floor(q[:, 1] / CELL)
    y = q[:, 2] - centre_y(s) - grade(s) * q[:, 0]
    return max(np.median(y[c == k]) for k in np.unique(c) if (c == k).sum() > 4)


fine = np.arange(START, TOTAL + 0.5, 1.0)
levels, kinds = [], []
# Only the road between its lines, not what rises beside a narrow one.
inside = [np.minimum(2.9, abs(curve(trace["road"][k], fine)) - 0.1) for k in ("leftLine", "rightLine")]
for j, s in enumerate(fine):
    q, kind = points_near(s, 0, 3, 2.9)
    q = q[(q[:, 1] < inside[0][j]) & (q[:, 1] > -inside[1][j])]
    m = np.stack([np.ones(len(q)), q[:, 0], np.maximum(q[:, 1], 0), np.minimum(q[:, 1], 0)], 1)
    ok = abs(q[:, 2] - np.median(q[:, 2])) < 0.5
    for _ in range(5):
        f = np.linalg.lstsq(m[ok], q[ok, 2], rcond=None)[0]
        gap = q[:, 2] - m @ f
        ok = abs(gap) < max(0.03, 2.5 * np.median(abs(gap[ok])))
    levels.append([f[0], f[2] * 100, f[3] * 100, np.std(gap[ok])])
    kinds.append(kind)
levels, kinds = np.array(levels), np.array(kinds)
c = base["columns"]
last = before[-1]
join = np.clip((fine - START) / 8, 0, 1)
altitude = smooth(levels[:, 0], 2.5, 1)
altitude = altitude + (last[c.index("altitude")] - altitude[0]) * (1 - join)
slopes = [smooth(levels[:, k], 5, 1) for k in (1, 2)]
slopes = [v + (last[c.index(n)] - v[0]) * (1 - join) for v, n in zip(slopes, ("leftSlope", "rightSlope"))]
centre_y = lambda s: np.interp(s, fine, altitude)
grade = lambda s: (centre_y(s + 2) - centre_y(s - 2)) / 4


def height(s, w, ds=3.0, dw=0.2):
    """Median height of a small patch above the road's centre there, or NaN."""
    q, kind = points_near(s, w, ds, dw)
    if len(q) < 4:
        return np.nan
    return float(np.median(q[:, 2] - grade(s) * q[:, 0]) - centre_y(s))


# --- the road's rows ---------------------------------------------------------
rows = np.append(np.arange(START + ROW, TOTAL - 0.5, ROW), TOTAL)
old = dict(zip(c, last))
column = {"leftSlope": np.interp(rows, fine, slopes[0]), "rightSlope": np.interp(rows, fine, slopes[1])}
for name, points in trace["road"].items():
    p = np.array(points if isinstance(points, list) else [], float)
    if isinstance(points, str):
        p = np.stack(lines[points], 1)
    v = curve(p, np.arange(START, TOTAL + 1.0))
    for other in trace["onPaint"].get(name, []):  # as refined, where painted
        q = ours(np.stack(lines[other], 1))
        k = (np.arange(START, TOTAL + 1.0) >= q[0, 0]) & (np.arange(START, TOTAL + 1.0) <= q[-1, 0])
        v[k] = np.interp(np.arange(START, TOTAL + 1.0)[k], *q.T)
    v = smooth(v, 1.5, 1)
    v = np.interp(rows, np.arange(START, TOTAL + 1.0), v)
    if name in old:  # from the width the old rows end with
        k = np.clip((rows - START) / 12, 0, 1)
        v = old[name] * (1 - k) + v * k
    column[name] = v
for side, sign in (("left", 1), ("right", -1)):
    for name, other in ((side + "In", 0 * rows), (side + "Out", column[side + "Line"])):
        column.setdefault(name, other)
    # The through lane lies between the reference line and the edge line.
    column[side + "Out"] = sign * np.minimum(sign * column[side + "Out"], sign * column[side + "Line"])
    column[side + "In"] = sign * np.maximum(sign * column[side + "In"], 0)
COLUMNS = ["x", "z", "altitude", "leftSlope", "rightSlope", "leftLine", "leftKerb", "rightLine", "rightKerb", "s",
           "leftIn", "leftOut", "rightIn", "rightOut"]
xz = place(rows, 0 * rows)
column |= {"x": xz[:, 0], "z": xz[:, 1], "altitude": centre_y(rows), "s": rows}
digits = {"leftSlope": 2, "rightSlope": 2, "s": 2}
road = np.column_stack([column[k].round(digits.get(k, 3)) for k in COLUMNS]).tolist()
rename = dict(zip(COLUMNS, range(len(COLUMNS))))


def widened(row):
    r = dict(zip(c, row))
    r = {"leftIn": 0, "leftOut": r["leftLine"], "rightIn": 0, "rightOut": r["rightLine"]} | r
    return [r[k] for k in COLUMNS]


# --- beside the road ---------------------------------------------------------
stations = np.arange(np.floor(START) + 1, np.floor(TOTAL) + 1)
within = lambda spans, s: any(a <= s <= b for a, b in spans)
span = lambda q, w=0: rounded(ours([[q[0], w], [q[1], w]])[:, 0])
sides, seen_share = {}, {}
paved = {k: np.interp(stations, rows, column[k + "Kerb"]) for k in ("left", "right")}
plane = {k: np.interp(stations, rows, column[k + "Slope"]) / 100 for k in ("left", "right")}
for side, sign in (("left", 1), ("right", -1)):
    t = trace["sides"][side]
    opened = [span(q, sign * 5) for q in t["open"]]
    walks = [span(q, sign * 5) for q in t["walks"]]
    kerb = sign * np.clip(abs(curve(t["kerb"], stations)), abs(paved[side]) + 0.02, EDGE)
    outer = sign * np.clip(abs(curve(t["outer"], stations)), abs(kerb) + 0.4, FAR - 0.05)
    back = curve(t["back"], stations) if "back" in t else (kerb + outer) / 2
    back = sign * np.clip(abs(back), abs(kerb) + 0.38, abs(outer) - 0.02)
    free = np.array([within(opened, s) for s in stations])
    bed = np.array([within([span(q[:2], sign * 4) for q in trace["verges"].get(side, [])], s) for s in stations])

    # Between the outline's jumps, so that one side's height is not smeared.
    cuts = np.r_[0, np.flatnonzero((abs(np.diff(kerb)) > 0.8) | (np.diff(free.astype(int)) != 0)) + 1, len(stations)]
    runs = [slice(a, b) for a, b in zip(cuts, cuts[1:]) if b > a]

    def measure(w, dw=0.2, away=None):
        v = np.array([height(s, x, dw=dw) for s, x in zip(stations, w)])
        if away is not None:
            v[away] = np.nan
        flat = plane[side] * w
        v[(v < flat - 1.6) | (v > flat + 0.75)] = np.nan
        for q in runs:
            u = v[q]
            m = np.array([np.nanmedian(u[max(0, j - 4) : j + 5]) for j in range(len(u))])
            u[abs(u - m) > 0.12] = np.nan
        return v

    found = {"gutter": measure(kerb - sign * 0.25), "top": measure(kerb + sign * 0.35, away=bed),
             "inner": measure(kerb + sign * 0.6, away=bed), "back": measure(back + sign * 0.1),
             "outer": measure(outer - sign * 0.25), "far": measure(np.full(len(stations), sign * (FAR - 0.1)), 0.35)}
    marks = np.sum([(~np.isnan(found[k])) * 2**i for i, k in enumerate(("top", "inner", "back", "outer", "far"))], 0)
    seen_share[side] = {k: round(float(np.mean(~np.isnan(v))), 2) for k, v in found.items()}
    nodes = {}
    gutter = found["gutter"]
    gutter = np.where(np.isnan(gutter), plane[side] * kerb, gutter)
    def settle(v, base, sigma=1.5):
        out = v.copy()
        for q in runs:
            d = v[q] - base[q]
            out[q] = base[q] + smooth(fill(stations[q], d), sigma, 1) if (~np.isnan(d)).any() else base[q]
        return out

    gutter = settle(gutter, plane[side] * kerb)
    # The kerb's face shows only as a step in the airborne points: a mean of
    # some metres, never more than a whole kerb.
    rise = found["top"] - gutter
    seen = np.array([np.nan if o else lip(s, w, sign) for s, w, o in zip(stations, kerb, free)]) - gutter
    seen[(seen < 0.04) | (seen > 0.24)] = np.nan
    shown = ~np.isnan(seen)
    # Beside a walk the airborne points give the walk, not the kerb. Where the
    # road scan shows it, at both ends, it stands a full kerb above the gutter.
    beside = np.array([within(walks, s) for s in stations])
    rise = np.where(beside, np.fmax(rise, trace["kerbM"]), rise)
    rise = settle(np.where(shown, seen, rise), np.zeros(len(stations)), 1.5 if shown.mean() > 0.9 else 2)
    rise = np.clip(rise, 0, 0.2)
    if t.get("lift") is not None:  # by hand, where shrubs or rails hide it
        for a, b, y in t["lift"]:
            q = span([a, b], sign * 4)
            rise[(stations >= q[0]) & (stations <= q[1])] = y
    rise[free] = 0
    top = gutter + rise
    inner = np.where(bed, top, settle(found["inner"], top))
    back_y = settle(found["back"], inner)
    outer_y = settle(found["outer"], back_y)
    far_y = settle(found["far"], outer_y, 1)
    # Where an outline swings round the nose of a side road the ground under it
    # may drop; spread that over a few metres rather than twist the surface.
    for v in (gutter, top, inner, back_y, outer_y, far_y):
        for _ in range(200):
            d = np.diff(v)
            over = np.sign(d) * np.maximum(abs(d) - 0.15, 0) / 3
            if not over.any():
                break
            v[:-1] += over
            v[1:] -= over
    # Nor a cliff between neighbours a hand's breadth apart.
    inner = np.clip(inner, top - 0.2, top + 0.08)
    sides[side] = {
        "columns": ["kerb", "gutter", "top", "inner", "back", "backHeight", "outer", "outerHeight", "farHeight", "seen"],
        "rows": np.column_stack([kerb.round(2), gutter.round(3), top.round(3), inner.round(3), back.round(2),
                                 back_y.round(3), outer.round(2), outer_y.round(3), far_y.round(3), marks]).tolist(),
        "open": opened, "walks": walks,
        "decks": [], "grey": [span(q, sign * 5) for q in t.get("grey", [])],
        "grass": [span(q, sign * 5) for q in t.get("grass", [])],
        "mouths": [{"side": side, "near": rounded([ours([[a, sign * abs(np.interp(a, *np.array(t["outer"], float).T))]])[0, 0] for a in m["near"]]),
                    "far": rounded([ours([[a, sign * FAR]])[0, 0] for a in m["far"]])} for m in t["mouths"]],
    }

# --- paint -------------------------------------------------------------------
def thin(p, most=0.02):
    """Fewer points for the same line, and never more than 4 m apart."""
    if len(p) < 3:
        return p
    a, b = p[0], p[-1]
    e, q = b - a, p - a
    d = abs(e[0] * q[:, 1] - e[1] * q[:, 0]) / (np.hypot(*e) or 1)
    k = int(np.argmax(d))
    if d[k] < most:
        if np.hypot(*(b - a)) <= 4:
            return np.array([a, b])
        k = len(p) // 2
    return np.vstack([thin(p[: k + 1], most)[:-1], thin(p[k:], most)])


def clipped(p):
    """The part of a polyline inside the drawn sides, cut at their limit and
    not at the last whole point inside it."""
    # How far inside each limit a point is; negative outside.
    room = np.stack([FAR - 0.25 - p[:, 1], FAR - 0.25 + p[:, 1], TOTAL - 0.4 - p[:, 0]], 1)
    out = []
    for i, q in enumerate(p):
        if (room[i] > 0).all():
            out.append(q)
        if i + 1 == len(p):
            break
        # Where the segment crosses a limit while within the others.
        for t in sorted(a / (a - b) for a, b in zip(room[i], room[i + 1]) if (a > 0) != (b > 0)):
            if (room[i] + (room[i + 1] - room[i]) * t > -1e-9).all():
                out.append(q + (p[i + 1] - q) * t)
    return np.array(out) if len(out) > 1 else None


def soften(p, sigma=2.5):
    """A coloured line with its corners rounded off, its ends where they were:
    paint bends, where the points read off the images turn at once."""
    s = np.arange(p[0, 0], p[-1, 0], 0.25)
    s = np.r_[s, p[-1, 0]]
    w = np.interp(s, p[:, 0], p[:, 1])
    k = np.exp(-0.5 * (np.arange(-int(3 * sigma / 0.25), int(3 * sigma / 0.25) + 1) * 0.25 / sigma) ** 2)
    half = len(k) // 2
    # Turned about its ends, the line carries straight on past them.
    wide = np.r_[2 * w[0] - w[half:0:-1], w, 2 * w[-1] - w[-2:-half - 2:-1]]
    return np.stack([s, np.convolve(wide, k / k.sum(), "valid")], 1)


painted_lines = []
for q in trace["lines"]:
    if q.get("draw") is False:
        continue
    s, w = lines[q["name"]]
    for a, b in q.get("on", [[s[0], s[-1]]]):
        k = np.r_[a, s[(s > a + 0.05) & (s < b - 0.05)], b] if not q.get("raw") else None
        p = np.stack([s, w], 1) if q.get("raw") else np.stack([k, np.interp(k, s, w)], 1)
        p = clipped(ours(p))
        if p is not None:
            if "color" in q:
                p = soften(p)
            painted_lines.append({"widthM": q.get("widthM", 0.15), **({"color": q["color"]} if "color" in q else {}),
                                  "points": rounded(thin(p))})


def stripes(q):
    """Bars of a hatched zone: from one border towards the other."""
    a, b = (np.array(q[k], float) for k in ("from", "to"))
    u = np.r_[0, np.cumsum(np.hypot(*np.diff(a, axis=0).T))]
    along = np.array(q["dir"], float) / np.hypot(*q["dir"])
    out = []
    for d in np.arange(q.get("start", 0.6), u[-1], q["pitchM"]):
        p = np.array([np.interp(d, u, a[:, k]) for k in (0, 1)])
        best = None
        for m, n in zip(b, b[1:]):
            e = n - m
            det = along[0] * -e[1] + along[1] * e[0]
            if abs(det) < 1e-9:
                continue
            t = ((m - p)[0] * -e[1] + (m - p)[1] * e[0]) / det
            v = (along[0] * (m - p)[1] - along[1] * (m - p)[0]) / det
            if t > 0.15 and 0 <= v <= 1 and (best is None or t < best):
                best = t
        if best:
            z = clipped(ours(np.array([p + along * best * f for f in np.linspace(0, 1, 9)])))
            if z is not None:
                out.append(rounded(z[[0, -1]]))
    return out


shape = lambda pts: rounded(ours(pts))
zebras = [{"id": z["id"], "barM": z["barM"], "bars": [shape(b) for b in z["bars"]]} for z in trace["zebras"]]
zebras += [{"id": z["id"], "barM": z["barM"], "bars": stripes(z)} for z in trace["hatches"]]
paint = {
    "lines": painted_lines,
    "zebras": zebras,
    "stopLines": [shape(q) for q in trace["stopLines"]],
    "diamonds": shape(trace["diamonds"]),
    "arrows": [{"at": shape([[s, w]])[0], "to": shape([[s + d, w + e]])[0], "ways": ways} for s, w, d, e, ways in trace["arrows"]],
    "areas": [{"color": q["color"], "points": rounded(clipped(ours(q["points"])))} for q in trace["areas"]],
    "texts": [{"text": q["text"], "at": shape([q["at"]])[0], "direction": q["direction"], "sizeM": q["sizeM"]} for q in trace["texts"]],
}

# --- one stretch -------------------------------------------------------------
cut = lambda spans: [q for q in spans if q[0] < START - 0.5]
early = int(np.floor(START)) + 1
data = {k: v for k, v in base.items() if k not in ("evidence", "seen")}
data |= {"id": trace["id"], "vertices": [base["vertices"][0], trace["vertices"][1]], "exactM": [base["exactM"][0], round(TOTAL - trace["blendEndM"] - 3, 1)],
         "blendM": [np.ravel(base["blendM"])[0].item(), trace["blendEndM"]],
         "columns": COLUMNS, "rows": [widened(r) for r in before] + road}
data["paint"] = {k: list(v) for k, v in base["paint"].items() if k not in paint or k in ("zebras", "stopLines", "diamonds")}
data["paint"]["zebras"] = [z for z in data["paint"]["zebras"] if z["bars"][0][0][0] < START]
data["paint"]["stopLines"] = [q for q in data["paint"]["stopLines"] if q[0][0] < START]
data["paint"]["diamonds"] = [q for q in data["paint"]["diamonds"] if q[0] < START]
for k, v in paint.items():
    data["paint"][k] = data["paint"].get(k, []) + v
data["outerLanes"] = [{**q, "s": span(q["s"])} for q in trace["outerLanes"]]
data["sides"], data["mouths"] = {}, [m for m in base["mouths"] if m["near"][0] < START - 1]
for m in data["mouths"]:  # one that ran out at the old end runs on
    for k in ("near", "far"):
        if m[k][1] > START - 1:
            m[k][1] = round(START, 2)
for name, side in sides.items():
    was = base["sides"][name]
    opened = was.get("open") or [[was["kerbEnd"], START]]
    opened = cut(opened)
    opened[-1] = [opened[-1][0], side["open"][0][1]]
    data["mouths"] += side.pop("mouths")
    data["sides"][name] = {"columns": was["columns"], "rows": was["rows"][:early] + side["rows"],
                           "open": opened + side["open"][1:],
                           **{k: cut(was.get(k, [])) + side[k] for k in ("walks", "decks", "grey", "grass")}}
# Where the railing and downhill bank contaminate the lake walk beside
# Aozora market, preserve the kerb and infer the outer edge from the inner paving.
# Retain the unfiltered columns so the estimate can be audited.
if data["id"] == "old-r21-500-577":
    right = data["sides"]["right"]
    saved = []
    for s, row in enumerate(right["rows"]):
        if s < 976 or not any(a <= s <= b for a, b in right["walks"]):
            continue
        saved.append([s, row[7]])
        blend = min(1, (s - 975) / 4)
        target = row[5] - .015 * (row[4]-row[6])
        row[7] = round(row[7] + blend * (target - row[7]), 3)
    right["estimatedWalk"] = {"fall": .015, "originalStationOuter": saved}
data["verges"] = [v for v in base["verges"] if v[0][0] < START]
for name, beds in trace["verges"].items():
    sign = 1 if name == "left" else -1
    col = sides[name]["columns"].index
    for a, b, near, far in beds:
        s = np.arange(a, b + 0.01, (b - a) / max(1, round((b - a) / 3)))
        front, rear = ours(np.stack([s, np.interp(s, *np.array(trace["sides"][name]["kerb"], float).T) + sign * near], 1)), \
            ours(np.stack([s, np.interp(s, *np.array(trace["sides"][name]["kerb"], float).T) + sign * far], 1))
        data["verges"].append(rounded(np.vstack([front, rear[::-1]])))
data["provisional"] = [{**q, "s": span(q["s"])} for q in trace["provisional"]]
by = lambda k: round(float(np.mean(kinds == k)), 2)
pieces.append({"id": trace["piece"], "vertices": trace["vertices"], "s": [START, round(TOTAL, 2)], "evidence": trace["evidence"],
               "seen": {"lines": sources, "heights": {"mms": by("mms"), "lp": by("lp")}, "sides": seen_share},
               "unseen": [{**q, "s": span(q["s"])} for q in trace["unseen"]]})
data["pieces"] = pieces
data["unseen"] = [q for q in base["unseen"] if q["s"][1] < START - 1] + pieces[-1]["unseen"]
data["evidence"] = [{**e, "s": q["s"]} for q in pieces for e in q["evidence"]]
book["stretches"] = [t for t in book["stretches"] if t is not base] + [data]
text = json.dumps(book, ensure_ascii=False, separators=(",", ":"))
open(out, "w").write(text.replace("],[", "],\n[").replace('"stretches"', '\n"stretches"') + "\n")
print(json.dumps({"total": TOTAL, "heights": pieces[-1]["seen"]["heights"], "residual": round(float(np.median(levels[:, 3])), 3), "lines": sources, "sides": seen_share}, ensure_ascii=False))
ROOT = pathlib.Path(__file__).resolve().parent.parent
if pathlib.Path(sys.argv[3]).resolve() == ROOT / "public/ring-survey.json":
    subprocess.run(["node", "tools/museum_paint.mjs"], cwd=ROOT, check=True)

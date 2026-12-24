"""Turn a straightened scan and its hand trace into the game's survey data.

Usage: python3 -I tools/survey_trace.py <strip.npz> <trace.json> src/road-data/ring-survey.json

The paint is found in the ground intensity within 0.35 m of the hand trace, the
kerb in the height, and heights are medians of small patches. Places are then
given in the frame of the surveyed centre line: `s` metres along it from the
first row, `w` metres to its left. Heights beside the road are relative to the
road at the centre line there.
"""
import json, sys, warnings

import numpy as np

warnings.simplefilter("ignore")
strip, trace, out = np.load(sys.argv[1]), json.load(open(sys.argv[2])), sys.argv[3]
CELL, REACH, MARGIN = (float(strip[k]) for k in ("cell", "reach", "margin"))
LINE, NORMAL, LENGTH = strip["line"], strip["normal"], float(strip["length"])
seen = strip["n"] > 0
INTENSITY = np.where(seen, strip["intensity"], np.nan)
HEIGHT = np.where(seen, strip["y"], np.nan)
STEP = 0.5  # metres between raw measurements
ROW = 2  # metres between rows of the road
SIDE = 1  # metres between rows of the roadside
FAR = 10.4  # how far out the mouths are kept
SHRUB = 0.21  # no kerb in the open is higher; beside a planted bed it is leaves
hand = lambda name, s: np.interp(s, *np.array(name).T)


def smooth(v, sigma, step=STEP):
    r = int(4 * sigma / step)
    k = np.exp(-0.5 * (np.arange(-r, r + 1) * step / sigma) ** 2)
    return np.convolve(np.pad(v, r, "reflect", reflect_type="odd"), k / k.sum(), "valid")


def fill(s, v):
    ok = ~np.isnan(v)
    return np.interp(s, s[ok], v[ok])


# --- paint, across the straightened scan -----------------------------------
def painted(guess, s, reach=0.35):
    """Offset of the bright line nearest a guess, or NaN."""
    r = int((s + MARGIN) / CELL)
    v = np.nanmedian(INTENSITY[r - 5 : r + 5], 0)
    best, at = 2500, None
    for k in range(int((guess - reach + REACH) / CELL), int((guess + reach + REACH) / CELL)):
        gain = np.nanmean(v[k - 1 : k + 2]) - max(np.nanmean(v[k - 6 : k - 3]), np.nanmean(v[k + 4 : k + 7]))
        if gain > best:
            best, at = gain, k
    if at is None:
        return np.nan
    q = np.arange(at - 3, at + 4)
    u = np.clip(v[q] - np.nanmin(v[q]), 0, None) ** 2
    return float(np.nansum(u * ((q + 0.5) * CELL - REACH)) / np.nansum(u))


raw = np.arange(-10, LENGTH + 10, STEP)
end = trace["end"]["s"]
lines = {}
for name in ("leftLine", "rightLine", "centre"):
    v = np.array([painted(hand(trace[name], s), s) for s in raw])
    v[raw > end - 1] = np.nan
    # A mark beside the line (a diamond, a zebra bar, a number) is not the line.
    for most in (0.12, 0.12, 0.06, 0.06):
        v[abs(v - smooth(fill(raw, v), 2)) > most] = np.nan
    lines[name] = v
seen_share = {k: float(np.mean(~np.isnan(v[(raw >= 0) & (raw <= end)]))) for k, v in lines.items()}
left, right = (fill(raw, lines[k]) for k in ("leftLine", "rightLine"))
# Between the dashes the centre line keeps its place between the edge lines.
centre = (left + right) / 2 + fill(raw, lines["centre"] - (left + right) / 2)
last = raw <= end
tail = np.polyfit(raw[last][-24:], centre[last][-24:], 1)
centre[~last] = np.polyval(tail, raw[~last]) + centre[last][-1] - np.polyval(tail, raw[last][-1])
centre = smooth(centre, 1.5)


# --- the frame of the centre line ------------------------------------------
def world(s, w):
    u = np.clip((np.asarray(s) + MARGIN) / 0.5, 0, len(LINE) - 1.001)
    i, f = np.floor(u).astype(int), (u % 1)[..., None]
    p, n = (a[i] * (1 - f) + a[i + 1] * f for a in (LINE, NORMAL))
    return p + n * np.asarray(w)[..., None]


dense = world(raw, centre)
run = np.r_[0, np.cumsum(np.hypot(*np.diff(dense, axis=0).T))]
zero = np.interp(0, raw, run)
run -= zero
TOTAL = float(np.interp(LENGTH, raw, run))
tangent = np.gradient(dense, axis=0)
tangent /= np.hypot(*tangent.T)[:, None]
across = np.stack([tangent[:, 1], -tangent[:, 0]], 1)


def place(s, w):
    """World place of the centre-line frame."""
    p, n = (np.stack([np.interp(s, run, a[:, k]) for k in (0, 1)], -1) for a in (dense, across))
    return p + n * np.asarray(w)[..., None]


def locate(p, line, normal, at):
    """Station and offset of world places against a line sampled in order."""
    p = np.atleast_2d(p)
    i = np.array([np.argmin(np.hypot(*(line - q).T)) for q in p])
    n = normal[i]
    along = ((p - line[i]) * np.stack([-n[:, 1], n[:, 0]], 1)).sum(1)
    return at[i] + along, ((p - line[i]) * n).sum(1)


legacy = np.arange(len(LINE)) * 0.5 - MARGIN
ours = lambda pts: np.stack(locate(world(*np.array(pts, float).T), dense, across, run), 1)
rounded = lambda a, k=2: np.round(np.asarray(a, float), k).tolist()


def patch(a, s, w, ds=0.4, dw=0.1):
    """Median of a raster over a small patch in the centre-line frame."""
    u, v = (q[0] for q in locate(place(s, np.asarray(w)), LINE, NORMAL, legacy))
    r = slice(int((u - ds + MARGIN) / CELL), int((u + ds + MARGIN) / CELL) + 1)
    c = slice(int((v - dw + REACH) / CELL), int((v + dw + REACH) / CELL) + 1)
    b = a[r, c]
    return float(np.nanmedian(b)) if np.mean(~np.isnan(b)) > 0.15 else np.nan


# --- the road surface -------------------------------------------------------
fine = np.arange(-8, TOTAL + 8, STEP)
offset = {k: np.interp(fine, run, v - centre) for k, v in (("left", left), ("right", right))}
for k in offset:
    offset[k][fine > end - 1] = offset[k][fine <= end - 1][-1]
    offset[k] = smooth(offset[k], 1)
levels, slopes = [], []
for j, s in enumerate(fine):
    fit = []
    for sign, k in ((1, "left"), (-1, "right")):
        w = np.arange(0.2, abs(offset[k][j]) - 0.1, 0.15) * sign
        y = np.array([patch(HEIGHT, s, v, 0.25, 0.08) for v in w])
        ok = ~np.isnan(y)
        for _ in range(3):  # a car's underside is not the road
            if ok.sum() < 6:
                break
            f = np.polyfit(w[ok], y[ok], 1)
            ok &= abs(y - np.polyval(f, w)) < 0.03
        fit.append(f if ok.sum() >= 6 and abs(f[0]) < 0.09 else (np.nan, np.nan))
    levels.append([fit[0][1], fit[1][1]])
    slopes.append([fit[0][0] * 100, fit[1][0] * 100])
levels, slopes = np.array(levels), np.array(slopes)
altitude = smooth(fill(fine, np.nanmean(levels, 1)), 1.5)
slope = [smooth(fill(fine, slopes[:, k]), 2.5) for k in (0, 1)]


# --- kerbs ------------------------------------------------------------------
def kerb(s, sign, near, far):
    """The first step up going outwards: its place and its height."""
    w = np.arange(near, far, 0.05)
    y = np.array([patch(HEIGHT, s, sign * v, 0.3, 0.026) for v in w])
    for j in range(2, len(w) - 4):
        lift = np.nanmax(y[j : j + 4]) - np.nanmedian(y[max(0, j - 4) : j])
        if lift > 0.025 and y[j + 1] - y[j - 1] > 0.012:
            return w[j], min(lift, 0.22)
    return np.nan, 0.0


kerbs = {}
for side, sign in (("left", 1), ("right", -1)):
    base = abs(offset[side])
    found = np.array([kerb(s, sign, b + 0.35, b + 1.0) for s, b in zip(fine, base)])
    gap = found[:, 0] - base
    gap[abs(gap - np.nanmedian(gap)) > 0.15] = np.nan
    found[np.isnan(gap), 1] = np.where(np.isnan(gap), 0, found[:, 1])[np.isnan(gap)]
    seen_share[side + "Kerb"] = float(np.mean(~np.isnan(gap[(fine >= 0) & (fine <= 326)])))
    kerbs[side] = sign * (base + smooth(fill(fine, gap), 1.5)), found[:, 1], ~np.isnan(gap)

rows = np.append(np.arange(0, TOTAL - 0.5, ROW), TOTAL)
pts = place(rows, np.zeros(len(rows)))
at = lambda v: np.interp(rows, fine, v)
road = np.column_stack([
    pts.round(3), at(altitude).round(3), at(slope[0]).round(2), at(slope[1]).round(2),
    at(offset["left"]).round(3), at(kerbs["left"][0]).round(3),
    at(offset["right"]).round(3), at(kerbs["right"][0]).round(3), rows.round(2),
])

# --- beside the road --------------------------------------------------------
verges = [rounded(ours(v)) for v in trace["verges"]]


def within(p, polygon):
    odd = False
    for (a, b), (c, d) in zip(polygon, polygon[1:] + polygon[:1]):
        if (b > p[1]) != (d > p[1]) and p[0] < (c - a) * (p[1] - b) / (d - b) + a:
            odd = not odd
    return odd


def mouth(m):
    sign = 1 if m["side"] == "left" else -1
    outer = trace["walk"][m["side"]]["outer"]
    near = [ours([[s, hand(outer, s)]])[0][0] for s in m["near"]]
    far = [ours([[s, sign * FAR]])[0][0] for s in m["far"]]
    return {"side": m["side"], "near": rounded(near), "far": rounded(far)}


mouths = [mouth(m) for m in trace["mouths"]]
sides = {}
stations = np.arange(0, TOTAL + 0.01, SIDE)
for side, sign in (("left", 1), ("right", -1)):
    walk = trace["walk"][side]
    edge = np.interp(stations, fine, kerbs[side][0])
    f = ours(trace["flares"][side])
    flare = stations > f[0, 0]
    edge[flare] = np.interp(stations[flare], *f.T)
    # Round a corner the kerb runs askew: nearer samples, along its own normal.
    askew = np.where(flare, np.hypot(1, np.gradient(edge)), 1)
    reach = np.where(flare, 0.12, 0.45)
    kerb_end = float(ours([[trace["kerbEnds"][side], hand(trace["flares"][side], trace["kerbEnds"][side])]])[0, 0])
    curve = lambda name: np.interp(stations, *ours(walk[name]).T)
    outer = curve("outer")
    back = curve("back") if "back" in walk else (edge + outer) / 2
    outer = sign * np.maximum(abs(outer), abs(edge) + 0.4)
    back = sign * np.clip(abs(back), abs(edge) + 0.2, abs(outer) - 0.1)
    centre_y = np.interp(stations, fine, altitude)
    # The gutter's own height, and the step above it, dropped at the driveways.
    # The lowest of three places there, not to touch a kerb traced a little off.
    gutter = np.array([
        np.nanmin([patch(HEIGHT, s, x - sign * u * q, d, 0.06) for u in ((0.12, 0.18, 0.24) if f else (0.12,))])
        for s, x, q, d, f in zip(stations, edge, askew, reach, flare)
    ]) - centre_y
    gutter = fill(stations, gutter)
    bed = np.array([side == "right" and any(within((s, x - 0.65), q) for q in verges) for s, x in zip(stations, edge)])
    nodes, seen_side = [], []
    for name, w in (("top", edge + sign * np.where(flare, 0.09 * askew, 0.16)), ("inner", edge + sign * np.where(flare, 0.45 * askew, 0.65)), ("back", back + sign * (0.3 if side == "right" else 0)),
                    ("outer", outer - sign * 0.2), ("far", np.full(len(edge), sign * FAR))):
        v = np.full(len(stations), np.nan)
        for j, (s, x) in enumerate(zip(stations, w)):
            if name in ("top", "inner", "back") and side == "right" and any(within((s, x), q) for q in verges):
                continue  # shrubs, not the ground
            if name == "far":
                hit = [m for m in mouths if m["side"] == side and m["far"][0] <= s <= m["far"][1]]
                if not hit:
                    continue
            if flare[j] and name == "top":
                # Along the kerb, so that a short raised piece keeps its height.
                u = s + np.arange(-0.2, 0.21, 0.1)
                e = np.interp(u, *f.T) + sign * 0.09 * askew[j]
                v[j] = np.nanmedian([patch(HEIGHT, a, b, 0.05, 0.05) for a, b in zip(u, e)]) - centre_y[j]
                continue
            near = flare[j] and name == "inner"
            v[j] = patch(HEIGHT, s, x, reach[j] if near else 0.45, 0.05 if near else 0.08) - centre_y[j]
        v[(v < gutter - 0.35) | (v > gutter + 0.45)] = np.nan
        if name == "top":
            v[(v > gutter + SHRUB) & bed] = np.nan
        for _ in range(2):  # people, posts and shrubs stand above their neighbours
            m = np.array([np.nanmedian(v[max(0, j - 3) : j + 4]) for j in range(len(v))])
            v[(abs(v - m) > 0.12) & ~(flare & (name == "top"))] = np.nan
        seen_side.append(~np.isnan(v))
        # Between the mouths the far edge is level with the walk, from 3 m off.
        far_from_mouths = np.array([np.isnan(v[max(0, j - 3) : j + 4]).all() for j in range(len(v))])
        if name == "top":  # where hidden, the step stays that of its neighbours
            v = gutter + fill(stations, v - gutter)
            v[stations > kerb_end] = gutter[stations > kerb_end]
        if name == "inner":  # soil behind the kerb, taken as level with it
            v[bed] = nodes[0][bed]
        nodes.append(smooth(fill(stations, v), 0.5, SIDE) if name != "far"
                     else fill(stations, np.where(far_from_mouths, nodes[-1], v)))
        if name == "top":  # round the corners short pieces of kerb stand up
            nodes[-1] = np.where(flare, v, nodes[-1])
    sides[side] = {
        "columns": ["kerb", "gutter", "top", "inner", "back", "backHeight", "outer", "outerHeight", "farHeight", "seen"],
        "rows": np.column_stack([edge.round(2), gutter.round(3), np.maximum(nodes[0], gutter).round(3),
                                 nodes[1].round(3), back.round(2), nodes[2].round(3), outer.round(2),
                                 nodes[3].round(3), nodes[4].round(3), np.sum([m * 2**k for k, m in enumerate(seen_side)], 0)]).tolist(),
        "kerbEnd": round(kerb_end, 2),
        "walks": [rounded(ours([[a, 0], [b, 0]])[:, 0]) for a, b in walk["spans"]],
        "decks": [rounded(ours([[a, sign * 5], [b, sign * 5]])[:, 0]) for a, b in trace["decks"][side]],
        "grey": [rounded(ours([[a, sign * 5], [b, sign * 5]])[:, 0]) for a, b in trace.get("grey", {}).get(side, [])],
    }


# --- broken and solid lines -------------------------------------------------
def runs(name, least=0.5):
    """Stretches of a line that are painted, from the brightness along it."""
    s = np.arange(-3, float(ours([[end, 0]])[0, 0]) + 0.01, 0.1)
    w = np.zeros(len(s)) if name == "centre" else np.interp(s, fine, offset[name])
    on = []
    for a, b in zip(s, w):
        v = [patch(INTENSITY, a, b + d, 0.06, 0.05) for d in (0, -0.3, 0.3)]
        on.append(np.nan if np.isnan(v[0]) else v[0] - np.nanmin(v[1:]) > 2500)
    on = np.array(on, float)
    hidden = [ours([[a, 3], [b, 3]])[:, 0] for a, b in trace["hidden"]["spans"]]
    for a, b in hidden:
        if name == "left":
            on[(s >= a) & (s <= b)] = 1  # a solid line both sides of the car
    on = fill(s, on) > 0.5
    for _ in range(2):  # worn spots and seams
        edges = np.flatnonzero(np.diff(np.r_[0, on.astype(int), 0]))
        for a, b in zip(edges[1:-1:2], edges[2::2]):
            if (b - a) * 0.1 < (0.7 if s[a] < 10 else 1.4 if name == "centre" and s[a] > 285 else 0.7 if name == "centre" else 2.5):
                on[a:b] = True
    edges = np.flatnonzero(np.diff(np.r_[0, on.astype(int), 0]))
    # A mark drawn on its own is not a dash.
    marked = [ours(q)[:, 0] for q in trace["marks"]] if name == "centre" else []
    return [rounded([s[a], s[b - 1] + 0.1]) for a, b in zip(edges[::2], edges[1::2])
            if (b - a) * 0.1 >= least and not any(q.min() - 0.3 < s[a] and s[b - 1] < q.max() + 0.3 for q in marked)]


blue = []
s = np.arange(0, runs("right")[-1][1] - 0.4, 0.1)  # up to where the lines end
bright = np.array([patch(INTENSITY, a, np.interp(a, fine, offset["right"]) + 0.2, 0.06, 0.04)
                   - patch(INTENSITY, a, np.interp(a, fine, offset["right"]) + 0.55, 0.06, 0.04) for a in s])
on = fill(s, bright) > 1500
edges = np.flatnonzero(np.diff(np.r_[0, on.astype(int), 0]))
spans = [[s[a], s[b - 1] + 0.1] for a, b in zip(edges[::2], edges[1::2])]
for a, b in spans:
    if blue and a - blue[-1][1] < 1.5:
        blue[-1][1] = b
    else:
        blue.append([a, b])
blue = [rounded(q) for q in blue if q[1] - q[0] > 2]

shape = lambda pts: rounded(ours(pts))
last_s = float(ours([[end, 0]])[0, 0])
data = {
    "id": trace["id"], "path": "ring", "vertices": trace["vertices"], "blendM": 15,
    "exactM": [15, round(TOTAL - 18, 1)],
    "evidence": [
        {"field": "centre, lines, dashes", "source": "mms", "reference": trace["meshes"], "accuracyM": 0.05,
         "note": "place of the paint in the scan; the scan's own position has not been checked"},
        {"field": "kerb", "source": "mms", "reference": trace["meshes"], "accuracyM": 0.1},
        {"field": "altitude, slopes", "source": "mms", "reference": trace["meshes"], "accuracyM": 0.03},
        {"field": "zebras, stop lines, diamonds, hatching", "source": "mms", "reference": trace["meshes"], "accuracyM": 0.1,
         "note": "read off the intensity image by eye"},
        {"field": "walks, decks, mouths", "source": "mms", "reference": trace["meshes"], "accuracyM": 0.3,
         "note": "outlines read off the images by eye; `seen` marks which heights were measured (1 top, 2 inner, 4 back, 8 outer, 16 far), the rest are filled in between neighbours"},
        {"field": "verges", "source": "mms", "reference": trace["meshes"], "accuracyM": 0.3,
         "note": "outlines read by eye, the side away from the road partly hidden by shrubs"},
        {"field": "verge soil height, kerb and ground beside the verges where `seen` lacks them, corners of the mouths, line under the parked cars", "source": "estimated",
         "reference": "not visible in the scan"},
    ],
    "seen": {k: round(v, 2) for k, v in seen_share.items()},
    "unseen": [{"field": "left line, kerb and walk", "s": rounded(ours([[a, 3], [b, 3]])[:, 0]), "why": "vehicle"}
               for a, b in trace["hidden"]["spans"]]
    + [{"field": "road lines", "s": [round(last_s, 1), round(TOTAL, 1)], "why": "no lines inside the junction"}],
    "columns": ["x", "z", "altitude", "leftSlope", "rightSlope", "leftLine", "leftKerb", "rightLine", "rightKerb", "s"],
    "rows": road.tolist(),
    "paint": {
        "centre": runs("centre"), "left": runs("left"), "right": runs("right"), "blue": blue,
        "curve": shape(trace["curveLine"]), "hatch": [shape(q) for q in trace["hatch"]],
        "zebras": [{"id": z["id"], "barM": z["barM"], "bars": [shape(b) for b in z["bars"]]} for z in trace["crossings"]],
        "stopLines": [shape(q) for q in trace["stopLines"]],
        "diamonds": shape(trace["diamonds"]), "marks": [shape(q) for q in trace["marks"]],
    },
    "sides": sides, "verges": verges, "mouths": mouths,
}
try:
    book = json.load(open(out))
except FileNotFoundError:
    book = {"schemaVersion": 1, "source": "山梨県点群データ（航空LP・MMS） https://www.geospatial.jp/ckan/dataset/yamanashi-pointcloud-2024 (CC BY 4.0)",
            "captured": "2019-2022, exact day unknown", "stretches": []}
book["stretches"] = [t for t in book["stretches"] if t["id"] != data["id"]] + [data]
text = json.dumps(book, ensure_ascii=False, separators=(",", ":"))
open(out, "w").write(text.replace('],[', '],\n[').replace('"stretches"', '\n"stretches"') + "\n")
print(json.dumps({"total": TOTAL, "seen": data["seen"], **data["paint"]}, ensure_ascii=False)[:3000])

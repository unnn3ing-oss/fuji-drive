"""Paint round the museum of art, traced from the prefecture's road scan.

Usage: python3 -I tools/museum_trace.py <scan.las>... [--keep dir]
Then:  node tools/museum_paint.mjs

Reads tools/survey-traces/museum-paint.json (hand-picked guides), moves every
line onto the ridge of the paint in the scan's intensity, smooths it, places
the hatching and chevrons by clean templates whose pitch, angle and width are
measured from the scan, and writes tools/survey-traces/museum-paint-traced.json
in map coordinates, with the raw ridge places it found (`samples`) for
tools/check-museum-paint.mjs. --keep saves the intensity image there. The
scans stay out of version control.
"""
import json, pathlib, sys

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.sparse import diags, identity
from scipy.sparse.linalg import spsolve

ROOT = pathlib.Path(__file__).resolve().parent.parent
X0, Z0, X1, Z1, R = 1820, 200, 2040, 400, 0.05
STEP = 0.25  # metres between the samples a line is fitted on
OUT_STEP = 0.75  # and between those written


def raster(files):
    """Ground intensity, each mesh scaled by its own asphalt's median."""
    import laspy, pyproj
    ox, oy = pyproj.Transformer.from_crs(4326, 6676, always_xy=True).transform(138.75, 35.52)
    W, H = int((X1 - X0) / R), int((Z1 - Z0) / R)
    pts = []
    for k, name in enumerate(files):
        with laspy.open(name) as f:
            for q in f.chunk_iterator(2_000_000):
                x, z = np.asarray(q.x) - ox, oy - np.asarray(q.y)
                m = (x > X0) & (x < X1) & (z > Z0) & (z < Z1)
                if m.any():
                    pts.append(np.stack([x[m], z[m], np.asarray(q.z)[m], np.asarray(q.intensity)[m],
                                         np.full(m.sum(), k)], 1))
    p = np.vstack(pts)
    # The lowest surface in each square metre: the road, not what stands on it.
    key = (p[:, 1] - Z0).astype(int) * 1000 + (p[:, 0] - X0).astype(int)
    order = np.lexsort((p[:, 2], key))
    first = np.r_[True, key[order][1:] != key[order][:-1]]
    low = np.zeros(key.max() + 1)
    low[key[order][first]] = p[order][first, 2]
    p = p[p[:, 2] - low[key] < 0.6]
    i, j = ((p[:, 0] - X0) / R).astype(int), ((p[:, 1] - Z0) / R).astype(int)
    total, n = np.zeros((H, W), np.float32), np.zeros((H, W), np.float32)
    for k in range(len(files)):
        s = p[:, 4] == k
        if not s.any():
            continue
        np.add.at(total, (j[s], i[s]), (p[s, 3] / np.median(p[s, 3])).astype(np.float32))
        np.add.at(n, (j[s], i[s]), 1)
    total, n = gaussian_filter(total, 0.7), gaussian_filter(n, 0.7)
    has = n > 0.05
    return np.where(has, total / np.where(has, n, 1), 0).astype(np.float32), has.astype(np.float32)


def sample(image, p):
    return map_coordinates(image, [(p[..., 1] - Z0) / R - 0.5, (p[..., 0] - X0) / R - 0.5], order=1)


def arc(p):
    return np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]


def resample(p, step):
    s = arc(p)
    t = np.linspace(0, s[-1], max(2, int(np.ceil(s[-1] / step)) + 1))
    return np.stack([np.interp(t, s, p[:, 0]), np.interp(t, s, p[:, 1])], 1)


def spline(points, step):
    """A curve through the guides (centripetal Catmull-Rom)."""
    p = np.array(points, float)
    if len(p) < 3:
        return resample(p, step)
    p = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    out = []
    for a, b, c, d in zip(p, p[1:], p[2:], p[3:]):
        d0, d1, d2 = (np.hypot(*(v - u)) ** 0.5 for u, v in ((a, b), (b, c), (c, d)))
        m1 = ((b - a) / d0 - (c - a) / (d0 + d1) + (c - b) / d1) * d1
        m2 = ((c - b) / d1 - (d - b) / (d1 + d2) + (d - c) / d2) * d1
        t = np.linspace(0, 1, 60, endpoint=False)[:, None]
        out.append(b + m1 * t + (-3 * b + 3 * c - 2 * m1 - m2) * t * t + (2 * b - 2 * c + m1 + m2) * t ** 3)
    out.append(p[-2:-1])
    return resample(np.vstack(out), step)


def normals(p):
    t = np.gradient(p, axis=0)
    t /= np.hypot(*t.T)[:, None]
    return t, np.stack([t[:, 1], -t[:, 0]], 1)


def ridge(v, has, p, reach):
    """Offset of the paint from each sample, and whether it was seen."""
    t, n = normals(p)
    off = np.arange(-0.9, 0.9001, 0.025)
    along = np.arange(-0.3, 0.301, 0.1)
    q = p[:, None, None, :] + n[:, None, None, :] * off[None, :, None, None] + t[:, None, None, :] * along[None, None, :, None]
    h = sample(has, q)
    prof = (sample(v, q) * h).sum(2) / np.maximum(h.sum(2), 1e-6)
    cover = h.mean(2)
    d, seen = np.zeros(len(p)), np.zeros(len(p), bool)
    inner = np.abs(off) <= reach + 1e-9
    for i in range(len(p)):
        ok = cover[i] > 0.4
        if ok.sum() < 20:
            continue
        base = np.percentile(prof[i][ok], 40)
        peak = np.r_[False, (prof[i][1:-1] >= prof[i][:-2]) & (prof[i][1:-1] > prof[i][2:]), False]
        peak &= inner & ok & (prof[i] - base >= max(0.08, 0.18 * base))
        if not peak.any():
            continue
        # Nearer the guide wins: a kerb's bright face lies beside many a line.
        score = np.where(peak, (prof[i] - base) * np.exp(-0.5 * (off / (0.8 * reach)) ** 2), -1)
        k = int(score.argmax())
        a, b, c = prof[i][k - 1 : k + 2]
        d[i] = off[k] + 0.025 * np.clip((a - c) / (2 * (a - 2 * b + c) - 1e-9), -0.5, 0.5)
        seen[i] = True
    return d, seen


def whittaker(q, w, lam, pin=(True, True)):
    """A smooth curve near q: third differences are penalised."""
    n = len(q)
    if n < 5:
        return q
    w = w.copy()
    if pin[0]:
        w[0] = 1e4
    if pin[1]:
        w[-1] = 1e4
    D = diags([-1.0, 3.0, -3.0, 1.0], [0, 1, 2, 3], shape=(n - 3, n))
    A = (diags(w) + lam * (D.T @ D)).tocsc()
    return np.stack([spsolve(A, w * q[:, k]) for k in range(2)], 1)


def inbox(p, boxes):
    out = np.zeros(len(p), bool)
    for x0, z0, x1, z1 in boxes:
        out |= (p[:, 0] >= x0) & (p[:, 0] <= x1) & (p[:, 1] >= z0) & (p[:, 1] <= z1)
    return out


def trace_line(v, has, item):
    guide = spline(item["points"], STEP)
    hidden = inbox(guide, item.get("estimated", []))
    # Once more from where the first pass lands, for guides picked roughly.
    stiff = item.get("stiff", 2e4)
    first, _, _ = pass_line(v, has, guide, hidden, 0.3, stiff)
    fit, seen, samples = pass_line(v, has, resample(first, STEP), inbox(resample(first, STEP), item.get("estimated", [])), 0.2, stiff)
    return fit, seen, samples


def pass_line(v, has, guide, hidden, reach, stiff):
    d, seen = ridge(v, has, guide, reach)
    seen &= ~hidden
    # Drop what strays from its neighbours.
    for _ in range(2):
        s = np.flatnonzero(seen)
        for i in s:
            near = s[np.abs(s - i) <= 8]
            if len(near) < 4 or abs(d[i] - np.median(d[near])) > 0.09:
                seen[i] = False
    s = np.flatnonzero(seen)
    offset = np.interp(np.arange(len(d)), s, d[s]) if len(s) > 3 else np.zeros(len(d))
    # Where unseen for long, ease back to the guide.
    if len(s) > 3:
        gap = np.min(np.abs(np.arange(len(d))[:, None] - s[None, :]), axis=1) * STEP
        offset *= np.clip(1 - (gap - 1.5) / 4, 0, 1)
    offset[hidden] *= 0.3
    q = guide + normals(guide)[1] * offset[:, None]
    q[0], q[-1] = guide[0] + normals(guide)[1][0] * offset[0], guide[-1] + normals(guide)[1][-1] * offset[-1]
    w = np.where(seen, 1.0, 0.08)
    # Stiffer than the scan's scatter; bends of a few metres' radius stay.
    fit = whittaker(q, w, stiff)
    samples = (guide + normals(guide)[1] * d[:, None])[seen]
    return fit, seen, samples


def crossings(p, direction, line):
    """Signed distances from p along direction to where it meets a polyline."""
    a, b = line[:-1], line[1:]
    e = b - a
    det = direction[0] * -e[:, 1] + direction[1] * e[:, 0]
    det = np.where(np.abs(det) < 1e-9, 1e-9, det)
    r = a - p
    t = (r[:, 0] * -e[:, 1] + r[:, 1] * e[:, 0]) / det
    u = (direction[0] * r[:, 1] - direction[1] * r[:, 0]) / det
    return t[(u >= -1e-6) & (u <= 1 + 1e-6)]


def rotate(t, deg):
    c, s = np.cos(np.radians(deg)), np.sin(np.radians(deg))
    return np.array([c * t[0] - s * t[1], s * t[0] + c * t[1]])


def nearest(line, p):
    a, e = line[:-1], np.diff(line, axis=0)
    t = np.clip(((p - a) * e).sum(1) / np.maximum((e * e).sum(1), 1e-12), 0, 1)
    q = a + e * t[:, None]
    return q[np.hypot(*(q - p).T).argmin()]


class Zone:
    def __init__(self, item, lines):
        join = lambda ids: np.vstack([lines[i] if k == 0 else lines[i][1:] for k, i in enumerate(ids)])
        self.a, self.b = join(item["a"]), join(item["b"])
        x0, x1 = item["x"]
        a = resample(self.a, 0.1)
        a = a[(a[:, 0] >= x0) & (a[:, 0] <= x1)]
        mid = np.array([(p + nearest(self.b, p)) / 2 for p in a])
        # Smooth: the bars' directions follow it.
        mid = whittaker(resample(mid, 0.1), np.ones(len(resample(mid, 0.1))), 1e4, (False, False))
        self.mid = mid
        self.s = arc(mid)
        self.t = normals(mid)[0]

    def at(self, s):
        p = np.array([np.interp(s, self.s, self.mid[:, k]) for k in range(2)])
        t = np.array([np.interp(s, self.s, self.t[:, k]) for k in range(2)])
        return p, t / np.hypot(*t)

    def reach(self, p, direction):
        """How far p is from either outline that way."""
        out = []
        for line in (self.a, self.b):
            t = crossings(p, direction, line)
            t = t[(t > -0.05) & (t < 7)]
            if len(t):
                out.append(max(0.0, t.min()))
        return min(out) if out else None

    def arm(self, s, angle):
        p, t = self.at(s)
        d = rotate(t, angle)
        r = self.reach(p, d)
        return None if r is None else np.array([p, p + d * r])

    def shape(self, s, kind, angle):
        if kind == "bars":
            a, b = self.arm(s, angle), self.arm(s, angle + 180)
            if a is None or b is None:
                return None
            return np.array([a[1], b[1]])
        a, b = self.arm(s, angle), self.arm(s, -angle)
        if a is None or b is None:
            return None
        return np.array([a[1], a[0], b[1]])


def score(v, has, shape):
    """How much brighter a bar's place is than the asphalt either side of it."""
    total = cover = 0.0
    for a, b in zip(shape, shape[1:]):
        L = np.hypot(*(b - a))
        if L < 0.45:
            continue
        u = np.arange(0.2, L - 0.2, 0.05) / L
        p = a + (b - a) * u[:, None]
        n = np.array([(b - a)[1], -(b - a)[0]]) / L
        on = p[:, None, :] + n * np.array([-0.12, -0.06, 0, 0.06, 0.12])[None, :, None]
        off = p[:, None, :] + n * np.array([-0.55, -0.45, 0.45, 0.55])[None, :, None]
        h = sample(has, p)
        total += ((sample(v, on).mean(1) - sample(v, off).mean(1)) * h).sum()
        cover += h.sum()
    return (total / cover, cover) if cover >= 4 else (np.nan, 0)


def clear(zone, p, margin=0.2):
    """Which places are clear of the zone's outlines, which are painted too."""
    p = np.atleast_2d(p)
    out = np.ones(len(p), bool)
    for line in (zone.a, zone.b):
        a, e = line[:-1], np.diff(line, axis=0)
        t = np.clip(((p[:, None, :] - a) * e).sum(2) / np.maximum((e * e).sum(1), 1e-12), 0, 1)
        out &= np.hypot(*np.moveaxis(p[:, None, :] - a - e * t[..., None], 2, 0)).min(1) > margin
    return out


def centres(v, has, zone, a, b, reach):
    """The middle of the paint across a straight bar from a to b, place by
    place, and how wide it is there."""
    L = np.hypot(*(b - a))
    u = (b - a) / max(L, 1e-9)
    n = np.array([u[1], -u[0]])
    margin = 0.22 if L > 0.9 else 0.14
    off = np.arange(-0.95, 0.9501, 0.025)
    along = np.array([-0.05, 0, 0.05])
    inner = np.abs(off) <= reach
    found = []
    for t in np.arange(margin, L - margin + 1e-9, 0.08):
        q = a + u * (t + along[:, None, None]) + n * off[None, :, None]
        h = sample(has, q).min(0)
        if h[inner].mean() < 0.6:
            continue
        y = sample(v, q).mean(0)
        base = np.percentile(y[h > 0.5], 30)
        top = np.where(inner & (h > 0.5), y - base, 0).max()
        if top < 0.12:
            continue
        on = (y - base > 0.5 * top) & (h > 0.3)
        edges = np.flatnonzero(np.diff(np.r_[0, on.astype(int), 0]))
        bands = []
        for i, j in zip(edges[::2], edges[1::2]):
            wide = (j - i) * 0.025
            middle = (off[i] + off[j - 1]) / 2
            if 0.17 <= wide <= 0.7 and abs(middle) <= reach and (y[i:j] - base).max() > 0.6 * top:
                bands.append((abs(middle), middle, wide))
        if bands:
            _, middle, wide = min(bands)
            found.append((*(a + u * t + n * middle), wide))
    return np.array(found).reshape(-1, 3)


def straight(found, along):
    """The straight line most of the places lie on, near the direction along."""
    p = found[:, :2]
    best = None
    for i in range(len(p)):
        for j in range(i + 1, len(p)):
            d = p[j] - p[i]
            long = np.hypot(*d)
            if long < 0.35:
                continue
            d /= long
            if abs(d @ along) < np.cos(np.radians(16)):
                continue
            off = np.abs((p - p[i]) @ np.array([d[1], -d[0]]))
            use = off < 0.07
            merit = use.sum() - off[use].sum() * 5
            if best is None or merit > best[0]:
                best = (merit, use)
    if best is None:
        return None
    use = best[1]
    c = p[use].mean(0)
    d = np.linalg.svd(p[use] - c)[2][0]
    if d @ along < 0:
        d = -d
    return c, d, use


def fit_arm(v, has, zone, a, b):
    """The painted line of one bar, or None where too little of it is seen."""
    u = (b - a) / np.hypot(*(b - a))
    first = u
    line = None
    for reach in (0.6, 0.3, 0.2):
        found = centres(v, has, zone, a, b, reach)
        if len(found):
            found = found[clear(zone, found[:, :2])]
        if len(found) < 4:
            return None
        line = straight(found, first)
        if line is None:
            return None
        c, d, use = line
        a, b = c + d * ((a - c) @ d), c + d * ((b - c) @ d)
    L = np.hypot(*(b - a))
    seen = (found[use, :2] - c) @ d
    if use.sum() < 5 or np.ptp(seen) < max(0.35, 0.35 * (L - 0.4)) or use.mean() < 0.55:
        return None
    return c, d, found[use]


def contrast(v, has, zone, a, b, width=0.3):
    """Brightness along a short bar above the asphalt beside it, and how much
    of it the scan has."""
    L = np.hypot(*(b - a))
    u = (b - a) / max(L, 1e-9)
    n = np.array([u[1], -u[0]])
    t = np.arange(min(0.1, L / 4), L - min(0.1, L / 4) + 1e-9, 0.04)
    at = lambda off: a + u * t[:, None, None] + n * np.array(off)[None, :, None]
    on, out = at([-width / 3, 0, width / 3]), at([-width / 2 - 0.22, width / 2 + 0.22])
    h = sample(has, on).min(1) * sample(has, out).max(1) * clear(zone, a + u * t[:, None], 0.17)
    if h.sum() < 5:
        return None, 0
    y = np.minimum(sample(v, on).mean(1) - sample(v, out).min(1), 0.8)
    return float((y * h).sum() / h.sum()), float(h.mean())


def nudge(v, has, zone, lines, arms):
    """A bar too short or faint to fit place by place: move it whole, turning
    each arm a little, to where it is brightest. None where nothing shows."""
    best = None
    steps = np.arange(-0.55, 0.551, 0.05)
    turns = range(-18, 19, 3)
    for dx in steps:
        for dz in steps:
            move = np.array([dx, dz])
            score_, rows = 0.0, []
            for k, (c, d) in enumerate(lines):
                top = None
                for turn in turns:
                    dd = rotate(d, turn)
                    if arms == 1:
                        r = [zone.reach(c + move, dd), zone.reach(c + move, -dd)]
                        if None in r:
                            continue
                        a, b = c + move + dd * r[0], c + move - dd * r[1]
                    else:
                        r = zone.reach(c + move, dd)
                        if r is None:
                            continue
                        a, b = c + move, c + move + dd * r
                    y, seen = contrast(v, has, zone, a, b)
                    if y is not None and seen > 0.6 and (top is None or y - abs(turn) * 0.002 > top[0]):
                        top = (y - abs(turn) * 0.002, dd)
                if top is None:
                    break
                score_ += top[0]
                rows.append((c + move, top[1]))
            if len(rows) == len(lines):
                # Near its neighbours' place unless the paint says otherwise.
                merit = score_ / len(lines) - 0.12 * np.hypot(dx, dz)
                if best is None or merit > best[0]:
                    best = (merit, score_ / len(lines), rows)
    return best[2] if best and best[1] > 0.2 else None


def steady(zone, bars):
    """Bars turn evenly along a zone. One well off that trend was read off
    something else, worn patches mostly: turn it back about its middle."""
    way = np.array([np.arctan2(*(a - b)[::-1]) for (a, b), _ in bars])
    way = np.degrees(np.unwrap(way * 2) / 2)
    i = np.arange(len(bars))
    use = np.ones(len(bars), bool)
    for _ in range(5):
        trend = np.polyval(np.polyfit(i[use], way[use], 3), i)
        off = np.abs(way - trend)
        use = off < max(4, 2.5 * np.median(off))
    out = []
    for k, ((a, b), guessed) in enumerate(bars):
        if not use[k] and abs(way[k] - trend[k]) > 7:
            d = np.array([np.cos(np.radians(trend[k])), np.sin(np.radians(trend[k]))])
            c = (a + b) / 2
            r = [zone.reach(c, d), zone.reach(c, -d)]
            if None not in r:
                a, b, guessed = c + d * r[0], c - d * r[1], True
        out.append((np.array([a, b]), guessed))
    return out


def place_bars(v, has, zone, kind, angle, combs):
    """Each bar of a zone laid on its own paint. The shape and width are the
    template's; a bar with too little paint takes its neighbours' place."""
    arms = 1 if kind == "bars" else 2
    out = [[None] * arms for _ in combs]
    widths, samples = [], []
    seen = [dict() for _ in range(arms)]
    fits = {}
    for i, (s, shape) in enumerate(combs):
        ends = [(shape[1], shape[0])] if kind == "bars" else [(shape[1], shape[0]), (shape[1], shape[2])]
        for k, (a, b) in enumerate(ends):
            fit = fit_arm(v, has, zone, a, b)
            if fit is None:
                continue
            c, d, found = fit
            t = crossings(c, d, zone.mid)
            if not len(t):
                continue
            q = c + d * t[np.abs(t).argmin()]
            j = np.hypot(*(zone.mid - q).T).argmin()
            tangent = zone.t[j]
            turn = np.degrees(np.arctan2(tangent[0] * d[1] - tangent[1] * d[0], tangent @ d))
            fits[i, k] = (c, d, found, zone.s[j] - s, turn)
    # The bars of a zone lie alike: a line at its own angle has caught
    # something else.
    for k in range(arms):
        turns = [f[4] for key, f in fits.items() if key[1] == k]
        usual = np.median(turns) if turns else 0
        for key in [key for key, f in fits.items() if key[1] == k]:
            if abs((fits[key][4] - usual + 180) % 360 - 180) > 11:
                del fits[key]
    for (i, k), (c, d, found, shift, turn) in fits.items():
        seen[k][i] = (shift, turn)
        out[i][k] = (c, d)
        widths += list(found[:, 2])
        samples += list(found[::3, :2])
    # The template's own angle where the zone shows none at all.
    for k in range(arms):
        if not seen[k]:
            seen[k][0] = (0.0, (angle if k == 0 else -angle))
    bars = []
    for i, (s, shape) in enumerate(combs):
        lines, own = [], 0
        for k in range(arms):
            if out[i][k] is not None:
                lines.append(out[i][k])
                own += 1
                continue
            at = sorted(seen[k])
            shift = np.interp(i, at, [seen[k][j][0] for j in at])
            turn = np.interp(i, at, np.unwrap([seen[k][j][1] for j in at], period=360))
            p, t = zone.at(s + shift)
            lines.append((p, rotate(t, turn)))

        def meet(lines):
            """The apex of a chevron whose arms lie on these lines."""
            (c0, d0), (c1, d1) = lines
            det = d0[0] * -d1[1] + d0[1] * d1[0]
            if abs(det) <= 0.1:
                return None
            t = ((c1 - c0)[0] * -d1[1] + (c1 - c0)[1] * d1[0]) / det
            return c0 + d0 * t

        if own < arms:
            start = lines
            if kind == "chevrons":
                apex = meet(lines)
                start = None if apex is None else [(apex, lines[0][1]), (apex, lines[1][1])]
            moved = None if start is None else nudge(v, has, zone, start, arms)
            if moved is not None:
                # What was fitted stays; the rest goes where the paint shows.
                lines = [out[i][k] if out[i][k] is not None else moved[k] for k in range(arms)]
                own = arms
        if kind == "bars":
            c, d = lines[0]
            r = [zone.reach(c, d), zone.reach(c, -d)]
            built = None if None in r else np.array([c + d * r[0], c - d * r[1]])
        else:
            built, apex = None, meet(lines)
            if apex is not None:
                r = [zone.reach(apex, lines[0][1]), zone.reach(apex, lines[1][1])]
                if None not in r:
                    built = np.array([apex + lines[0][1] * r[0], apex, apex + lines[1][1] * r[1]])
        if built is None:
            built, own = shape, 0
        bars.append((built, own == 0))
    if kind == "bars" and len(bars) > 5:
        bars = steady(zone, bars)
    return bars, widths, samples


def fit_arrow(v, has, tail, tip, stem):
    """Lay the 5 m straight-on arrow on the paint near where it was marked."""
    def cells(inside):
        x, y = np.meshgrid(np.arange(-0.7, 0.701, 0.04), np.arange(-0.3, 5.301, 0.04))
        def arrow(grow):
            return ((np.abs(x) <= stem / 2 + grow) & (y >= -grow) & (y <= 3.4)) | (
                (y >= 3.4 - grow) & (y <= 5 + grow) & (np.abs(x) <= 0.4 * (5 - y) / 1.6 + grow))
        m = arrow(0) if inside else arrow(0.24) & ~arrow(0.08)
        return np.stack([x[m], y[m]], 1)

    on, off = cells(True), cells(False)
    head = on[:, 1] > 3.4

    def merit(p):
        u = np.array([np.cos(p[2]), np.sin(p[2])])
        r = np.array([-u[1], u[0]])
        place = lambda q: p[:2] - u * 5 + q[:, :1] * r + q[:, 1:] * u
        a, b = place(on), place(off)
        y = np.where(sample(has, a) > 0.5, sample(v, a), np.nan)
        back = np.nanmedian(np.where(sample(has, b) > 0.5, sample(v, b), np.nan))
        if np.isnan(y[head]).all() or np.isnan(y[~head]).all():
            return -1e9
        # Head and stem count alike: the stem is small and often faint.
        return np.nanmean(np.minimum(y[head] - back, 0.8)) + np.nanmean(np.minimum(y[~head] - back, 0.8))

    u = tip - tail
    best = np.array([*tip, np.arctan2(u[1], u[0])])
    top = merit(best)
    for step, turn, reach in ((0.1, 1.5, 7), (0.04, 0.5, 3), (0.02, 0.25, 2)):
        centre = best.copy()
        for dx in range(-reach, reach + 1):
            for dz in range(-reach, reach + 1):
                for da in range(-3, 4):
                    p = centre + [dx * step, dz * step, np.radians(da * turn)]
                    m = merit(p)
                    if m > top:
                        top, best = m, p
    u = np.array([np.cos(best[2]), np.sin(best[2])])
    return best[:2] - u * 5, best[:2]


def fit_zone(v, has, item, lines):
    zone = Zone(item, lines)
    kind = item["kind"]
    angles = np.arange(30, 151, 2) if kind == "bars" else np.r_[np.arange(25, 76, 2.5), np.arange(105, 156, 2.5)]
    ss = np.arange(0.2, zone.s[-1] - 0.1, 0.05)
    def along(angle):
        """Each place's brightness as a bar at this angle, above its surround."""
        y = []
        for s in ss:
            shape = zone.shape(s, kind, angle)
            y.append(np.nan if shape is None else score(v, has, shape)[0])
        y = np.array(y)
        ok = ~np.isnan(y)
        if ok.sum() < 30:
            return None, ok
        y = np.where(ok, y, np.nanmedian(y))
        return y - gaussian_filter(y, 20), ok

    best = None
    for angle in angles:
        high, ok = along(angle)
        if high is None:
            continue
        # The comb that fits best: pitch and phase together.
        for pitch in np.arange(item["seed"]["pitch"] * 0.75, item["seed"]["pitch"] * 1.3, 0.01):
            z = (high * ok * np.exp(2j * np.pi * ss / pitch)).sum()
            merit = abs(z) / np.sqrt(ok.sum())
            if best is None or merit > best[0]:
                best = (merit, angle, pitch, (np.angle(z) / (2 * np.pi) * pitch) % pitch, high, ok)
    _, angle, pitch, phase, high, ok = best
    # The paint is not quite evenly spaced, which misleads the comb about the
    # angle: take the one at which the bars, each in its own place, are sharpest.
    sharpest = None
    for trial in np.arange(angle - 16, angle + 16.1, 1.0):
        h, fine = along(trial)
        if h is None:
            continue
        peaks = []
        for s in np.arange(phase, zone.s[-1], pitch):
            near = (np.abs(ss - s) < 0.45) & fine
            if near.sum() > 5:
                peaks.append(max(0.0, h[near].max()))
        total = float(np.sum(np.sort(peaks)[len(peaks) // 4 :]))
        if sharpest is None or total > sharpest[0]:
            sharpest = (total, trial, h, fine)
    _, angle, high, ok = sharpest
    # Each bar's own place, near where the comb has it.
    found = []
    for s in np.arange(phase, zone.s[-1], pitch):
        m = (np.abs(ss - s) < pitch * 0.25) & ok
        if m.sum() > 5 and high[m].max() > 0.12:
            found.append((np.round((s - phase) / pitch), ss[m][high[m].argmax()]))
    k = np.array([f[0] for f in found])
    at = np.array([f[1] for f in found])
    use = np.ones(len(k), bool)
    for _ in range(4):
        slope, start = np.polyfit(k[use], at[use], 1)
        off = np.abs(at - (slope * k + start))
        use = off < max(0.15, 2 * np.median(off))
    # Width, from the mean peak across the bars found.
    shifts = np.arange(-pitch / 2, pitch / 2, 0.05)
    stack = np.array([np.interp(start + slope * kk + shifts, ss, np.where(ok, high, 0)) for kk in k[use]])
    mean = np.median(stack, 0)
    floor = np.percentile(mean, 15)
    above = mean > floor + (mean.max() - floor) * 0.5
    width = above.sum() * 0.05 * abs(np.sin(np.radians(angle)))
    width = float(np.clip(round(width / 0.05) * 0.05, 0.35, 0.45))
    bars = []
    for s in np.arange(start % slope, zone.s[-1], slope):
        # Each bar where it is painted; the comb only where none is seen.
        near = (np.abs(ss - s) < 0.5) & ok
        if near.sum() > 5 and high[near].max() > 0.12:
            k = np.flatnonzero(near)[high[near].argmax()]
            if near[max(k - 1, 0)] and near[min(k + 1, len(ss) - 1)]:
                # The middle of the peak's upper half, not its brightest grain.
                floor = high[near].min()
                half = floor + (high[k] - floor) * 0.5
                i = j = k
                while i > 0 and near[i - 1] and high[i - 1] > half:
                    i -= 1
                while j < len(ss) - 1 and near[j + 1] and high[j + 1] > half:
                    j += 1
                s = float((ss[i] + ss[j]) / 2)
        shape = zone.shape(s, kind, angle)
        if shape is None:
            continue
        long = arc(shape)[-1]
        # Only where the zone is wide enough to hold one.
        if long < 0.6 or (kind == "chevrons" and min(np.hypot(*(shape[0] - shape[1])), np.hypot(*(shape[2] - shape[1]))) < 0.2):
            continue
        bars.append((s, shape))
    bars, widths, samples = place_bars(v, has, zone, kind, angle, bars)
    if widths:
        width = float(np.clip(round(float(np.percentile(widths, 65)) / 0.05) * 0.05, 0.35, 0.45))
    info = {"angleDeg": float(angle), "pitchM": round(float(slope), 3), "widthM": width,
            "bars": len(bars), "barsEstimated": sum(e for _, e in bars),
            "residualM": round(float(np.sqrt(np.mean(off[use] ** 2))), 3)}
    return bars, width, info, samples


def main():
    keep = None
    args = sys.argv[1:]
    if "--keep" in args:
        k = args.index("--keep")
        keep = pathlib.Path(args[k + 1])
        args = args[:k] + args[k + 2 :]
    guides = json.loads((ROOT / "tools/survey-traces/museum-paint.json").read_text())
    v, has = raster(args)
    if keep:
        np.save(keep / "v.npy", v)
        np.save(keep / "has.npy", has > 0)
    r2 = lambda p: np.round(p, 3).tolist()
    lines, samples, estimated = {}, {}, {}
    for item in guides["lines"]:
        fit, seen, found = trace_line(v, has, item)
        lines[item["id"]] = fit
        estimated[item["id"]] = round(float(1 - seen.mean()), 2)
        if len(found):
            samples[item["id"]] = r2(found[::4])
    # Lines meeting at a point meet there exactly.
    meet = [("centre-west", -1, "median-nose", 0), ("median-south", -1, "median-nose", -1),
            ("centre-west", None, "median-south", 0), ("gore-east", 0, "gore-west", 0),
            ("gore-west", -1, "gore-base", 0), ("gore-east", -1, "gore-base", -1),
            ("inner-lane", 0, "gore-base", -1), ("centre-137", None, "east-hatch-south", -1),
            ("island-south", None, "curve-inner", 0), ("median-south", None, "south-lane-line", 0), ("south-lane-edge", 0, "gore-south", 0)]
    for a, i, b, j in meet:
        if i is None:
            d = arc(lines[b])
            d = d if j == 0 else d[-1] - d
            move = nearest(lines[a], lines[b][j]) - lines[b][j]
            lines[b] += move * np.clip(1 - d / 2, 0, 1)[:, None]
        else:
            joint = (lines[a][i] + lines[b][j]) / 2
            for line, end in ((lines[a], i), (lines[b], j)):
                # Ease the last two metres onto the joint.
                d = arc(line)
                d = d if end == 0 else d[-1] - d
                line += (joint - line[end]) * np.clip(1 - d / 2, 0, 1)[:, None]
    out = {"note": "Written by tools/museum_trace.py from tools/survey-traces/museum-paint.json and the road scan. Map coordinates.",
           "source": "MMS 08LE7681, 山梨県点群データ (CC BY 4.0)",
           "lines": [{"id": i["id"], "widthM": i["width"], "unseenShare": estimated[i["id"]],
                      "points": r2(resample(lines[i["id"]], OUT_STEP))} for i in guides["lines"]],
           "bars": [], "arrows": [], "zones": {}, "samples": samples, "barSamples": {}}
    for item in guides["dashes"]:
        a, b = np.array(item["from"], float), np.array(item["to"], float)
        u = (b - a) / np.hypot(*(b - a))
        n = np.array([u[1], -u[0]])
        # Shift onto the paint and find where it really begins and ends.
        off = np.arange(-0.2, 0.201, 0.02)
        line = resample(np.array([a, b]), 0.1)
        prof = np.array([sample(v, line + n * o).mean() for o in off])
        d = off[prof.argmax()]
        t = np.arange(-0.6, np.hypot(*(b - a)) + 0.6, 0.05)
        across = np.array([-0.04, 0, 0.04])
        y = sample(v, (a + u * t[:, None] + n * d)[:, None, :] + n * across[None, :, None]).max(1)
        inside = (t > 0.3) & (t < np.hypot(*(b - a)) - 0.3)
        base = np.percentile(np.r_[sample(v, a + u * t[:, None] + n * (d + 0.5)), sample(v, a + u * t[:, None] + n * (d - 0.5))], 50)
        on = y > base + 0.45 * max(0.05, np.percentile(y[inside], 70) - base)
        ends = [0.0, float(np.hypot(*(b - a)))]
        for k, hand in enumerate(ends):
            edges = t[1:][np.diff(on.astype(int)) == (1 if k == 0 else -1)]
            near = edges[np.abs(edges - hand) < 0.45]
            if len(near):
                ends[k] = float(near[np.abs(near - hand).argmin()])
        out["lines"].append({"id": item["id"], "widthM": item["width"], "dash": True,
                             "points": r2(resample(np.array([a + u * ends[0] + n * d, a + u * ends[1] + n * d]), OUT_STEP))})
    for item in guides["zones"]:
        bars, width, info, found = fit_zone(v, has, item, lines)
        out["zones"][item["id"]] = info
        out["barSamples"][item["id"]] = r2(np.array(found))
        for shape, guessed in bars:
            out["bars"].append({"zone": item["id"], "widthM": width, "points": r2(shape), **({"estimated": True} if guessed else {})})
    stem = json.loads((ROOT / "src/road-data/jp-road-markings.json").read_text())["arrowDimensions"]["stemWidthM"]
    for item in guides["arrows"]:
        tail, tip = fit_arrow(v, has, np.array(item["tail"], float), np.array(item["tip"], float), stem)
        u = (tip - tail) / np.hypot(*(tip - tail))
        out["arrows"].append({"id": item["id"], "ways": item["ways"], "at": r2(tip - 5 * u), "to": r2(tip)})
    text = json.dumps(out, ensure_ascii=False, separators=(",", ":"))
    text = text.replace('{"id"', '\n{"id"').replace('{"zone"', '\n{"zone"').replace(',"samples"', ',\n"samples"')
    (ROOT / "tools/survey-traces/museum-paint-traced.json").write_text(text + "\n")
    print(json.dumps(out["zones"], indent=1))
    print(json.dumps(estimated))


main()

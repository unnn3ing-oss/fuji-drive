"""The Route 137 arm and small loop by the museum of art, from the trace and
the prefecture's road scan, into src/road-data/interchange.json.

Usage: python3 -I tools/interchange.py <scan.las or cloud.npy>...
       python3 -I tools/interchange.py --paint

--paint lays only the paint again from the trace, which needs no scan.

Round the museum the paint is not from this trace: tools/museum_paint.mjs lays
it from the scan, and is run at the end of either way.

Reads tools/survey-traces/interchange.json. A .npy holds x, z (map metres) and
altitude in its first three columns. The result is in map coordinates, heights
in the game's units, so it can be edited as it is. The scans stay out of
version control.
"""
import json, pathlib, subprocess, sys
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent
LAKE, WATER_Y = 830.5, -0.36  # as src/network.ts


def cloud(name):
    if name.endswith(".npy"):
        return np.load(name)[:, :3]
    import laspy, pyproj
    ox, oy = pyproj.Transformer.from_crs(4326, 6676, always_xy=True).transform(138.75, 35.52)
    with laspy.open(name) as f:
        return np.vstack([np.stack([np.asarray(q.x) - ox, oy - np.asarray(q.y), np.asarray(q.z)], 1)
                          for q in f.chunk_iterator(2_000_000)])


def inside(p, poly):
    x, z = p[:, 0], p[:, 1]
    hit = np.zeros(len(p), bool)
    for (ax, az), (bx, bz) in zip(poly, np.roll(poly, -1, 0)):
        if az != bz:
            hit ^= ((az > z) != (bz > z)) & (x < ax + (z - az) / (bz - az) * (bx - ax))
    return hit


def resample(line, step, closed=False):
    line = np.vstack([line, line[:1]]) if closed else np.asarray(line)
    out = []
    for a, b in zip(line, line[1:]):
        n = max(1, int(np.ceil(np.hypot(*(b - a)[:2]) / step)))
        out += [a + (b - a) * k / n for k in range(n)]
    if not closed:
        out.append(line[-1])
    return np.array(out)


def triangulate(poly, step=2.0):
    from scipy.spatial import Delaunay, cKDTree
    edge = resample(poly, 1.0, closed=True)
    low, high = poly.min(0), poly.max(0)
    g = np.stack(np.meshgrid(np.arange(low[0], high[0], step), np.arange(low[1], high[1], step)), -1).reshape(-1, 2)
    g = g[inside(g, poly)]
    g = g[cKDTree(edge).query(g)[0] > 0.7]
    p = np.vstack([edge, g])
    tri = Delaunay(p).simplices
    tri = tri[inside(p[tri].mean(1), poly)]
    e1, e2 = p[tri[:, 1]] - p[tri[:, 0]], p[tri[:, 2]] - p[tri[:, 0]]
    cross = e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]
    tri, cross = tri[abs(cross) > 2e-3], cross[abs(cross) > 2e-3]
    # Wound to face up (x east, z south).
    tri[cross > 0] = tri[cross > 0][:, ::-1]
    area = lambda q: abs(np.dot(q[:, 0], np.roll(q[:, 1], 1)) - np.dot(q[:, 1], np.roll(q[:, 0], 1))) / 2
    covered = abs(cross).sum() / 2
    assert abs(covered - area(poly)) < 0.01 * area(poly), (covered, area(poly))
    return p, tri


def painted(trace):
    """The traced paint in map coordinates."""
    origin, end = np.array(trace["axis"], float)
    along = (end - origin) / np.hypot(*(end - origin))
    left = np.array([along[1], -along[0]])

    def place(item, px=None):
        px = np.array(item["px"] if px is None else px, float)
        u = trace["strips"][item["strip"]] + px[:, 0] * trace["res"]
        v = trace["v0"] - px[:, 1] * trace["res"]
        return np.round(origin + u[:, None] * along + v[:, None] * left, 2).tolist()

    def owned(item, bar=False):
        """The strips overlap; each draws only up to where the next begins,
        or what both show is painted twice. None if nothing of it is left."""
        if item["strip"] + 1 >= len(trace["strips"]):
            return item["px"]
        limit = (trace["strips"][item["strip"] + 1] - trace["strips"][item["strip"]]) / trace["res"]
        px = item["px"]
        if bar:
            return px if np.mean([q[0] for q in px]) < limit else None
        out = []
        for i, q in enumerate(px):
            if q[0] <= limit:
                out.append(q)
                continue
            if i:
                a = px[i - 1]
                t = (limit - a[0]) / (q[0] - a[0])
                if t > 0:
                    out.append([limit, a[1] + (q[1] - a[1]) * t])
            break
        return out if len(out) > 1 else None

    # The tunnel paints its own from its mouth on.
    bore = json.loads((ROOT / "src/road-data/oisaka.json").read_text())

    def outside(points):
        p = np.array(points)
        s = (p - bore["origin"]) @ bore["direction"] - bore["bore"][0]
        if (s <= 0).all():
            return points
        i = int(np.argmax(s > 0))
        if i == 0:
            return []
        cut = p[i - 1] + (p[i] - p[i - 1]) * (-s[i - 1] / (s[i] - s[i - 1]))
        return points[:i] + [np.round(cut, 2).tolist()]

    lines = [(q.get("width", 0.15), outside(place(q, px)))
             for part, bar in (("lines", False), ("bars", True), ("chevrons", True))
             for q in trace[part] for px in [owned(q, bar)] if px]
    return {
        "lines": [{"widthM": w, "points": p} for w, p in lines if len(p) > 1],
        "arrows": [dict(zip(("at", "to"), place(q))) for q in trace["arrows"]],
    }


def main():
    from scipy.spatial import cKDTree
    trace = json.loads((ROOT / "tools/survey-traces/interchange.json").read_text())
    pts = np.vstack([cloud(n) for n in sys.argv[1:]])
    o = trace["outline"]
    survey = np.array(trace["survey"])  # x, z, y
    mouth = np.array(o["mouth"])
    poly = np.vstack([survey[:, :2], o["afterSurvey"], mouth[:, :2],
                      o["north"], o["southEast"]])
    low, high = poly.min(0) - 8, poly.max(0) + 8
    pts = pts[((pts[:, :2] > low) & (pts[:, :2] < high)).all(1)]
    tree = cKDTree(pts[:, :2])

    def scanned(p, r=0.8):
        out = []
        for q, near in zip(p, tree.query_ball_point(p, r)):
            if len(near) < 5:
                near = tree.query(q, 30)[1]
            h = pts[near, 2]
            # The road under whatever stood on it.
            h = h[h < np.percentile(h, 5) + 0.3]
            out.append(np.median(h) - LAKE + WATER_Y)
        return np.array(out)

    fixed_tree = cKDTree(resample(survey, 0.5)[:, :2]), resample(survey, 0.5)
    mouth_tree = cKDTree(resample(mouth, 0.5)[:, :2]), resample(mouth, 0.5)

    def heights(p):
        y = scanned(p)
        # Meet the road survey's edge exactly, easing over 3 m.
        for t, line in (fixed_tree, mouth_tree):
            d, i = t.query(p)
            k = np.clip(1 - d / 3, 0, 1)
            y = y + (line[i, 2] - y) * k
        return y

    p, tri = triangulate(poly)
    y = heights(p)
    kerb, back = np.array(trace["walk"]["kerb"]), np.array(trace["walk"]["back"])
    walk, wtri = triangulate(np.vstack([kerb, back[::-1]]), 1.2)
    wy = heights(resample(kerb, 0.5))[cKDTree(resample(kerb, 0.5)).query(walk)[1]] + 0.15

    paint = painted(trace)
    mesh = lambda p, y, t: {"vertices": np.round(np.column_stack([p[:, 0], y, p[:, 1]]), 3).tolist(), "triangles": t.tolist()}
    out = {
        "note": "Written by tools/interchange.py from tools/survey-traces/interchange.json and the road scan. "
                "Map coordinates; vertices are x, height (game units), z. Paint is in x, z and may be edited by hand.",
        "outline": np.round(poly, 2).tolist(),
        # Where the outline runs along the road survey there is no verge.
        "joined": [[0, len(survey) - 1],
                   [len(survey) + len(o["afterSurvey"]) - 1, len(survey) + len(o["afterSurvey"]) + len(mouth)],
                   # Across the tunnel's mouth.
                   [len(poly) - len(o["southEast"]) - 1, len(poly) - len(o["southEast"])]],
        # Stretch of the road survey whose side mouths this paving replaces.
        "takesOver": trace["takesOver"],
        "paving": mesh(p, y, tri),
        "walk": mesh(walk, wy, wtri),
        "kerb": kerb.tolist(),
        "back": back.tolist(),
        "paint": paint,
    }
    (ROOT / "src/road-data/interchange.json").write_text(json.dumps(out, separators=(",", ":")) + "\n")
    print(len(p), "vertices", len(tri), "triangles", "height", y.min() + LAKE - WATER_Y, y.max() + LAKE - WATER_Y)


def repaint():
    trace = json.loads((ROOT / "tools/survey-traces/interchange.json").read_text())
    out = ROOT / "src/road-data/interchange.json"
    data = json.loads(out.read_text())
    data["paint"] = painted(trace)
    out.write_text(json.dumps(data, separators=(",", ":")) + "\n")


repaint() if sys.argv[1:] == ["--paint"] else main()
subprocess.run(["node", "tools/museum_paint.mjs"], cwd=ROOT, check=True)

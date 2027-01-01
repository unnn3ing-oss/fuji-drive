"""The measured alignment of the ring from index 310 to 500: centre line, height,
paved width each side and crossfall every 2 m, from the measurement of
tools/ring_measure.py (tools/survey-traces/ring/). src/ringalign.ts lays the
ring on it.

Usage: python3 -I tools/ring_align.py [public/ring-align.json]

The file runs 16 m past vertex 500, with the measurement there, so that the
survey's own fade (src/survey.ts) starts on the measured road.

The centre of the road is, in this order: the painted centre line, or midway
between the two painted edge lines, or midway between the two kerbs where no
paint was found within 20 m, or else interpolated. Where the measurement lost
the road or a line is worn away, d-guides.json gives the centre read by eye. A paved side changes only
where its kerb is reliable (q=2, not an open forecourt). Nothing else is filled
in but by interpolation, and every row says which it is (BASIS).
"""
import json, pathlib, sys

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent
TRACES = ROOT / "tools/survey-traces/ring"
# From s 6870 to about 7040 (indices 308-316) the real road is two carriageways
# round an island, which the game does not draw: the estimate stays there, and
# the measurement fades in where the road is whole again.
START = 7040
END = 10878  # metres: the survey's start blend is the first 15 m past s 10862.5
BLEND = 60  # metres over which the alignment fades in
TUNNEL = (9533, 9740)  # the Nagasaki tunnel, as the scan shows it
BASIS = ["estimated", "edges", "lines"]
PAVED = 3.7  # the estimated half width
LINES = (4.8, 7.0)  # metres between two edge lines of a two-lane road
HALF = (2.4, 6.5)  # a paved side this road can have
TAPER = 0.1  # metres of width per metre back to the estimate
NEAR = 20  # metres within which paint is preferred to kerbs, by interpolation
ASTRAY = 1.5  # metres between the road's centre and the crown of its cross section
SOFT = 2  # stations (of 2 m) the centre line is smoothed over
STEEP = 0.1  # sideways drift beyond which a cross section is not square


def read(name):
    data = json.load(open(TRACES / f"{name}.json"))
    return [dict(zip(data["columns"], row)) for row in data["rows"]], data["flags"]


def agreeing(value, reach=6, least=4, tolerance=0.2):
    """Values that lie on the line through their neighbours (Theil-Sen)."""
    out = np.full(len(value), np.nan)
    for j in np.flatnonzero(~np.isnan(value)):
        u = np.arange(max(0, j - reach), min(len(value), j + reach + 1))
        u = u[~np.isnan(value[u])]
        if len(u) < least:
            continue
        a, b = np.triu_indices(len(u), 1)
        slope = np.median((value[u[b]] - value[u[a]]) / (u[b] - u[a]))
        off = value[u] - slope * (u - j)
        middle = np.median(off)
        if abs(value[j] - middle) < tolerance and np.sum(abs(off - middle) < tolerance) >= least:
            out[j] = value[j]
    return out


def smooth(v, sigma):
    reach = int(3 * sigma)
    weight = np.exp(-0.5 * (np.arange(-reach, reach + 1) / sigma) ** 2)
    weight /= weight.sum()
    return np.convolve(np.pad(v, reach, mode="reflect", reflect_type="odd"), weight, "valid")


def fill(s, v):
    known = ~np.isnan(v)
    return np.interp(s, s[known], v[known])


def main():
    rows, flags = read("d-west-to-vertex-500")
    after, _ = read("done-vertex-500-577")
    rows += [r for r in after if r["s"] <= END]
    rows = [r for r in rows if r["s"] >= START]
    is_ = lambda r, name: r["flags"] >> flags.index(name) & 1
    get = lambda name: np.array([np.nan if r[name] is None else r[name] for r in rows], float)
    s, x, z, nx, nz = (get(k) for k in ("s", "x", "z", "nx", "nz"))
    left, right, crown = get("left"), get("right"), get("crown")
    count = len(rows)

    # --- the centre line ------------------------------------------------------
    painted, kerbs = np.full(count, np.nan), np.full(count, np.nan)
    for j, r in enumerate(rows):
        pair = None
        if r["leftLine"] is not None and r["rightLine"] is not None:
            if LINES[0] <= r["leftLine"] - r["rightLine"] <= LINES[1]:
                pair = (r["leftLine"] + r["rightLine"]) / 2
        line = r["centreLine"]
        if line is not None and (pair is None or abs(line - pair) < 0.3):
            painted[j] = line
        elif pair is not None:
            painted[j] = pair
        if r["leftQ"] == 2 and r["rightQ"] == 2 and not is_(r, "open") and 5.5 <= r["left"] - r["right"] <= 9:
            kerbs[j] = (r["left"] + r["right"]) / 2
    painted, kerbs = agreeing(painted), agreeing(kerbs)
    centre, basis = painted.copy(), np.where(np.isnan(painted), 0, 2)
    for j in np.flatnonzero(~np.isnan(kerbs)):
        if np.isnan(painted[abs(s - s[j]) <= NEAR]).all():
            centre[j], basis[j] = kerbs[j], 1
    for run in json.load(open(TRACES / "d-guides.json"))["runs"]:
        at, value = np.array(run["points"]).T
        inside = (s >= at[0]) & (s <= at[-1])
        centre[inside] = np.interp(s[inside], at, value)
        basis[inside] = BASIS.index(run["basis"])
    # Smoothed as places on the map, not as offsets: the game's line has corners
    # of its own, and offsets smoothed along it would keep them.
    w = fill(s, centre)
    cx, cz = smooth(x + nx * w, SOFT), smooth(z + nz * w, SOFT)
    w = (cx - x) * nx + (cz - z) * nz
    drift = np.gradient(w, s)

    # --- height and crossfall -------------------------------------------------
    # Where the road is well off the measurement's crown, its cross section and
    # height were read beside the road: they are interpolated there.
    astray = abs(w - crown) > ASTRAY
    slopes = []
    for name in ("leftSlope", "rightSlope"):
        v = get(name)
        v[(abs(drift) > STEEP) | astray] = np.nan
        slopes.append(smooth(fill(s, v), 6))
    # The measured height is at the measurement's crown: on to the new centre.
    altitude = get("altitude") + np.where(w > crown, slopes[0], slopes[1]) / 100 * (w - crown)
    altitude[astray] = np.nan
    altitude = smooth(fill(s, altitude), 2)

    # --- paved width ------------------------------------------------------------
    sides = []
    for sign, name, edge in ((1, "left", left), (-1, "right", right)):
        value = sign * (edge - w) / np.sqrt(1 + drift**2)
        good = np.array([r[name + "Q"] == 2 and not is_(r, "open") and not is_(r, "narrow") for r in rows])
        value[~good | (value < HALF[0]) | (value > HALF[1])] = np.nan
        known = np.flatnonzero(~np.isnan(value))
        out = value.copy()
        for j in np.flatnonzero(np.isnan(value)):
            gap = abs(s[known] - s[j])
            i = np.searchsorted(known, j)
            if 0 < i < len(known) and s[known[i]] - s[known[i - 1]] <= NEAR:
                out[j] = np.interp(s[j], s[known[i - 1 : i + 1]], value[known[i - 1 : i + 1]])
                continue
            # Towards the estimate, no faster than TAPER from any measurement.
            low, high = np.max(value[known] - TAPER * gap), np.min(value[known] + TAPER * gap)
            out[j] = np.clip(PAVED, low, high) if low <= high else np.interp(s[j], s[known], value[known])
        sides.append((smooth(out, 1), np.where(np.isnan(value), 0, 1)))

    table = []
    for j in range(count):
        table.append([
            round(float(s[j]), 1),
            round(float(x[j]), 2), round(float(z[j]), 2),
            round(float(cx[j]), 3), round(float(cz[j]), 3),
            round(float(altitude[j]), 3),
            round(float(slopes[0][j]), 2), round(float(slopes[1][j]), 2),
            round(float(sides[0][0][j]), 2), round(float(sides[1][0][j]), 2),
            int(basis[j]), int(sides[0][1][j]), int(sides[1][1][j]),
        ])
    head = {
        "note": "Generated by tools/ring_align.py; do not edit. From Yamanashi prefecture's road scan (MMS, CC BY 4.0, "
        "captured 2019-2022). (x, z): the measurement's reference line; (cx, cz): the measured road centre. "
        "pavedLeft/Right are metres from it. The basis columns index `basis`; `edges` for a paved side means its "
        "kerb was read, `estimated` that it is interpolated or the game's estimate. The scan's absolute position "
        "inside the tunnel (metres `tunnel` of s) has no satellite fix and is unverified.",
        "vertices": [310, 500],
        "blendM": BLEND,
        "tunnel": TUNNEL,
        "basis": BASIS,
        "columns": ["s", "x", "z", "cx", "cz", "altitude", "leftSlope", "rightSlope", "pavedLeft", "pavedRight",
                    "centreBasis", "leftBasis", "rightBasis"],
    }
    body = ",\n".join(json.dumps(row, separators=(",", ":")) for row in table)
    out = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "public/ring-align.json"
    out.write_text(json.dumps(head, ensure_ascii=False)[:-1] + ',"rows":[\n' + body + "\n]}\n")

    share = lambda b: {BASIS[k]: f"{np.mean(b == k):.0%}" for k in range(len(BASIS))}
    print(count, "rows")
    print("centre", share(basis))
    print("left", share(sides[0][1]), "right", share(sides[1][1]))
    moved = np.abs(w)
    print(f"moved: median {np.median(moved):.2f} m, p90 {np.percentile(moved, 90):.2f}, max {moved.max():.2f} at s {s[moved.argmax()]:.0f}")
    print(f"drift max {np.abs(drift).max():.3f}; slopes {np.min(slopes):.1f}..{np.max(slopes):.1f} %")
    gaps, start = [], None
    for j in range(count + 1):
        if j < count and basis[j] == 0:
            start = j if start is None else start
        elif start is not None:
            if s[j - 1] - s[start] >= 40:
                gaps.append((int(s[start]), int(s[j - 1]), round(float(w[start]), 1), round(float(w[j - 1]), 1)))
            start = None
    print("centre interpolated over 40 m or more (from, to, offset, offset):", gaps)


main()

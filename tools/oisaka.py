"""The 追坂 tunnel on Route 137, from the prefecture's scans, into
src/road-data/oisaka.json.

Usage: python3 -I tools/oisaka.py <road scan .las or .npy>... -- <airborne .las or .npy>...

Road scan meshes 08LE7671, 08LE7672, 08LE7681 (MMS) and the same airborne (LP).
A .npy holds x, z (map metres), altitude, intensity and, for airborne, the
point class. The line starts from OpenStreetMap way 92868925 and is refitted to
the walls. Distances s run from the Kawaguchiko end, offsets w to the left of
travel towards the far end (north-west). The scans stay out of version control.
"""
import json, pathlib, sys
import numpy as np
from scipy import ndimage

ROOT = pathlib.Path(__file__).resolve().parent.parent
LAKE, WATER_Y = 830.5, -0.36  # as src/network.ts
A, B = np.array([2022.9, 240.0]), np.array([2177.3, 132.5])  # OSM ends
ALONG = (B - A) / np.hypot(*(B - A))
LEFT = np.array([ALONG[1], -ALONG[0]])
BEYOND = 40  # metres of road built past the far portal


def cloud(name, air):
    if name.endswith(".npy"):
        return np.load(name)
    import laspy, pyproj
    ox, oy = pyproj.Transformer.from_crs(4326, 6676, always_xy=True).transform(138.75, 35.52)
    out = []
    with laspy.open(name) as f:
        for q in f.chunk_iterator(2_000_000):
            x, z = np.asarray(q.x) - ox, oy - np.asarray(q.y)
            k = (x > 1975) & (x < 2310) & (z > 30) & (z < 280)
            cols = [x[k], z[k], np.asarray(q.z)[k], np.asarray(q.intensity)[k]]
            if air:
                cols.append(np.asarray(q.classification)[k])
            out.append(np.column_stack(cols))
    return np.vstack(out)


def along(p):
    q = p[:, :2] - A
    return q @ ALONG, q @ LEFT


def main():
    cut = sys.argv.index("--")
    scan = np.vstack([cloud(n, False)[:, :4] for n in sys.argv[1:cut]])
    air = np.vstack([cloud(n, True) for n in sys.argv[cut + 1:]])
    u, v = along(scan)
    h, inten = scan[:, 2], scan[:, 3]
    # The road's height along the OSM line, a straight grade through the bore.
    stations, lows = [], []
    for s in range(5, 185, 10):
        k = (np.abs(u - s) < 0.5) & (np.abs(v + 1) < 1)
        low = h[k]
        stations.append(s)
        lows.append(np.median(low[low < np.percentile(low, 3) + 0.3]))
    grade, base = np.polyfit(stations, lows, 1)
    dz = h - (base + grade * u)
    # The bore: a circle at each station, then a straight line through centres.
    fits = []
    for s in range(5, 181, 5):
        k = (np.abs(u - s) < 0.3) & (np.abs(v) < 10) & (dz > 1.5) & (dz < 7)
        M = np.column_stack([2 * v[k], 2 * dz[k], np.ones(k.sum())])
        cv, ch, c0 = np.linalg.lstsq(M, v[k] ** 2 + dz[k] ** 2, rcond=None)[0]
        fits.append((s, cv, ch, np.sqrt(c0 + cv**2 + ch**2)))
    fits = np.array(fits)
    slope, at0 = np.polyfit(fits[:, 0], fits[:, 1], 1)
    centre, radius = np.median(fits[:, 2]), np.median(fits[:, 3])
    w = v - (at0 + slope * u)
    r = np.hypot(w, dz - centre)
    theta = np.degrees(np.arctan2(dz - centre, w))
    # Its ends: where the ceiling over the carriageway is.
    k = (dz > 5) & (dz < 6.8) & (np.abs(w) < 3) & (u > -5) & (u < 200)
    count = np.bincount(((u[k] + 5) / 0.25).astype(int))
    on = np.flatnonzero(count > 40)
    start, end = on[0] * 0.25 - 5, on[-1] * 0.25 - 5
    # Luminaires: what stands proud of the lining, the size of a lamp.
    k = (u > -1) & (u < end + 1) & (radius - r > 0.1) & (radius - r < 0.6) & (theta > 30) & (theta < 150)
    grid = np.zeros((int((end + 3) / 0.1), 300), bool)
    grid[((u[k] + 1) / 0.1).astype(int), ((theta[k] - 30) / 0.4).astype(int)] = True
    lab, _ = ndimage.label(ndimage.binary_closing(grid, iterations=2))
    lamps = {"left": [], "right": []}
    for ds, dt in ndimage.find_objects(lab):
        if 0.3 < (ds.stop - ds.start) * 0.1 < 1.2 and (dt.stop - dt.start) * 0.4 > 2.5:
            at = (dt.start + dt.stop) / 2 * 0.4 + 30
            lamps["left" if at < 90 else "right"].append(
                [round((ds.start + ds.stop) / 2 * 0.1 - 1, 1), round(float(at))])

    start3 = A + LEFT * at0  # the bore's centre line at s = 0
    direction = B - A
    direction = ALONG + LEFT * slope
    direction /= np.hypot(*direction)
    left = np.array([direction[1], -direction[0]])

    # The ground over it and beside it, from the airborne survey.
    ground = air[air[:, 4] == 2]
    q = ground[:, :2] - start3
    gs, gw = q @ direction, q @ left
    across = [-44, -34, -26, -18, -12, -8, -4, 0, 4, 8, 12, 18, 26, 34, 44]
    at = [round(float(start)), *range(8, int(end) - 4, 8), round(float(end), 2)]
    mound = []
    for s in at:
        row = []
        for off in across:
            reach = 3.0
            while True:
                k = (np.abs(gs - s) < reach) & (np.abs(gw - off) < reach)
                if k.sum() > 3 or reach > 12:
                    break
                reach *= 1.5
            road = base + grade * s
            row.append(round(float(np.median(ground[k, 2]) - road), 2) if k.any() else 12.0)
        mound.append([s, row])

    y = lambda s: round(float(base + grade * s - LAKE + WATER_Y), 3)
    out = {
        "note": "Written by tools/oisaka.py from the prefecture's scans (CC BY 4.0). Map coordinates; "
                "s along the bore from the Kawaguchiko end, w to the left (north-west) of travel away "
                "from it, heights over the road. Portal face outlines and cross-section widths are read "
                "off the scan by eye; the near face was not scanned and copies the far one.",
        "origin": [round(float(c), 3) for c in start3],
        "direction": [round(float(c), 6) for c in direction],
        "bore": [float(start), float(end)],
        "length": round(float(end - start), 1),
        "far": float(end + BEYOND),
        "road": {"y0": y(0), "y100": y(100)},
        "radius": round(float(radius), 2),
        "centre": round(float(centre), 2),
        "lamps": lamps,
        "mound": {"across": across, "rows": mound},
    }
    (ROOT / "src/road-data/oisaka.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n")
    print("bore", start, end, "length", end - start, "radius", radius, "centre", centre,
          "drift", at0, slope, "grade", grade, "lamps", len(lamps["left"]), len(lamps["right"]))


main()

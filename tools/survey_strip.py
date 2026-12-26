"""Straighten a road scan along the game's own centreline.

Usage: python3 -I tools/survey_strip.py <from> <to> <out.npz> <scan.las>...
       [--lp <airborne.las>...] [--photo <ortho.tif>...]

<from> and <to> are vertices of `road` in public/world.json. The points (JGD2011
plane rectangular VIII, EPSG:6676) within REACH metres of that stretch are laid
out by distance along it and offset across it (positive to the left, as in
src/network.ts) and averaged into CELL-sized cells: ground intensity, colour,
height, and how much stands above the ground. Where the road scan has gaps, the
airborne scan's ground points (`air`: station, offset, altitude) and the 25 cm
aerial photo (`photo`, laid out in the same cells) go along. The scans and the
output stay out of version control.
"""
import argparse, json, pathlib

import laspy
import numpy as np
import pyproj
from PIL import Image

CELL = 0.05  # metres
REACH = 16  # metres either side
MARGIN = 45  # metres of road kept beyond each end
GROUND = 0.5  # cell in which the lowest points are looked for
ROOT = pathlib.Path(__file__).resolve().parent.parent


def curve(points):
    """three.js centripetal CatmullRomCurve3 through `points`, dense."""
    p = np.asarray(points, float)
    out = []
    for s in range(1, len(p) - 2):
        p0, p1, p2, p3 = p[s - 1 : s + 3]
        d0, d1, d2 = (np.sum((b - a) ** 2) ** 0.25 for a, b in ((p0, p1), (p1, p2), (p2, p3)))
        t1 = ((p1 - p0) / d0 - (p2 - p0) / (d0 + d1) + (p2 - p1) / d1) * d1
        t2 = ((p2 - p1) / d1 - (p3 - p1) / (d1 + d2) + (p3 - p2) / d2) * d1
        t = np.linspace(0, 1, 200, endpoint=False)[:, None]
        out.append(p1 + t1 * t + (-3 * p1 + 3 * p2 - 2 * t1 - t2) * t**2
                   + (2 * p1 - 2 * p2 + t1 + t2) * t**3)
    return np.vstack(out + [p[-2:-1]])


def reference(first, last):
    """Points 0.5 m apart, their left-hand normals, and the station of `first`."""
    road = json.loads((ROOT / "public/world.json").read_text())["road"]
    c = curve(road[first - 6 : last + 7])
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(c, axis=0).T))]
    at = lambda v: s[np.argmin(np.hypot(*(c - road[v]).T))]
    grid = np.arange(at(first) - MARGIN, at(last) + MARGIN, 0.5)
    p = np.stack([np.interp(grid, s, c[:, k]) for k in (0, 1)], 1)
    t = np.gradient(p, axis=0)
    t /= np.hypot(*t.T)[:, None]
    return p, np.stack([t[:, 1], -t[:, 0]], 1), at(last) - at(first)


def read(files, p, n, chunk=2_000_000, bare=False):
    """Yield station, offset, altitude, intensity, colour and pass of points; of
    those classified as ground if `bare`."""
    ox, oy = pyproj.Transformer.from_crs(4326, 6676, always_xy=True).transform(138.75, 35.52)
    low, high = p.min(0) - REACH, p.max(0) + REACH
    for name in files:
        with laspy.open(name) as f:
            for q in f.chunk_iterator(chunk):
                x, z = np.asarray(q.x) - ox, oy - np.asarray(q.y)
                k = (x > low[0]) & (x < high[0]) & (z > low[1]) & (z < high[1])
                if bare:
                    k &= np.asarray(q.classification) == 2
                if not k.any():
                    continue
                v = np.stack([x[k], z[k]], 1)
                best, row = np.full(len(v), 1e9), np.zeros(len(v), int)
                for a in range(0, len(p), 8):  # the nearest of every eighth point
                    d = np.hypot(*(v - p[a]).T)
                    m = d < best
                    best[m], row[m] = d[m], a
                near, v, row = best < REACH + 4, v[best < REACH + 4], row[best < REACH + 4]
                for _ in range(8):  # then walk along to the foot of the normal
                    t = np.stack([-n[row, 1], n[row, 0]], 1)
                    along = ((v - p[row]) * t).sum(1)
                    row = np.clip(row + np.round(along / 0.5).astype(int), 0, len(p) - 1)
                t = np.stack([-n[row, 1], n[row, 0]], 1)
                along = ((v - p[row]) * t).sum(1)
                across = ((v - p[row]) * n[row]).sum(1)
                ok = (abs(along) < 0.6) & (abs(across) < REACH)
                pick = np.flatnonzero(k)[near][ok]
                colour = np.stack([np.asarray(q[c])[pick] for c in ("red", "green", "blue")], 1)
                yield (row[ok] * 0.5 + along[ok], across[ok], np.asarray(q.z)[pick],
                       np.asarray(q.intensity)[pick], colour, np.asarray(q.gps_time)[pick])


def laid(files, p, n):
    """The aerial photo at the middle of every cell, black where there is none."""
    ox, oy = pyproj.Transformer.from_crs(4326, 6676, always_xy=True).transform(138.75, 35.52)
    s, w = (np.arange(int(len(p) // 2 / CELL)) + 0.5) * CELL, (np.arange(int(2 * REACH / CELL)) + 0.5) * CELL - REACH
    u = np.clip(s / 0.5, 0, len(p) - 1.001)
    i, f = np.floor(u).astype(int), (u % 1)[:, None]
    q, m = (a[i] * (1 - f) + a[i + 1] * f for a in (p, n))
    x, z = (q[:, k, None] + m[:, k, None] * w for k in (0, 1))
    out = np.zeros(x.shape + (3,), np.uint8)
    for name in files:
        image = Image.open(name)
        size, (_, _, _, west, north, _) = image.tag_v2[33550][0], image.tag_v2[33922]
        a = np.asarray(image.convert("RGB"), float)
        c, r = (x + ox - west) / size - 0.5, (north - (oy - z)) / size - 0.5
        ok = (c > -0.5) & (r > -0.5) & (c < a.shape[1] - 0.5) & (r < a.shape[0] - 0.5)
        c, r = np.clip(c[ok], 0, a.shape[1] - 1.001), np.clip(r[ok], 0, a.shape[0] - 1.001)
        j, k = c.astype(int), r.astype(int)
        g, h = (c - j)[:, None], (r - k)[:, None]
        out[ok] = (a[k, j] * (1 - g) + a[k, j + 1] * g) * (1 - h) + (a[k + 1, j] * (1 - g) + a[k + 1, j + 1] * g) * h
    return out


def main():
    args = argparse.ArgumentParser()
    args.add_argument("first", type=int)
    args.add_argument("last", type=int)
    args.add_argument("out")
    args.add_argument("scans", nargs="+")
    args.add_argument("--lp", nargs="*", default=[])
    args.add_argument("--photo", nargs="*", default=[])
    args = args.parse_args()
    first, last, out, files = args.first, args.last, args.out, args.scans
    p, n, length = reference(first, last)
    s, w, y, i, c, t = (np.concatenate(a) for a in zip(*read(files, p, n)))
    S, W = len(p) // 2, 2 * REACH
    # The ground in each half-metre cell: its fifth percentile, so that single
    # stray echoes below the road do not count.
    cell = np.clip((s / GROUND).astype(int), 0, int(S / GROUND) - 1) * int(W / GROUND) \
        + ((w + REACH) / GROUND).astype(int)
    order = np.lexsort((y, cell))
    start = np.flatnonzero(np.r_[True, np.diff(cell[order]) > 0])
    count = np.diff(np.r_[start, len(cell)])
    floor = np.full(int(S / GROUND) * int(W / GROUND), np.nan)
    floor[cell[order][start]] = y[order][start + (count * 0.05).astype(int)]
    ground = y < floor[cell] + 0.25
    rows, cols = int(S / CELL), int(W / CELL)
    q = np.clip((s / CELL).astype(int), 0, rows - 1) * cols + ((w + REACH) / CELL).astype(int)
    mean = lambda v, k: np.bincount(q[k], v[k], rows * cols) / np.maximum(np.bincount(q[k], minlength=rows * cols), 1)
    shape = lambda a: a.reshape(rows, cols)
    extra = {}
    if args.lp:
        a = [np.stack([s, w, y], 1) for s, w, y, *_ in read(args.lp, p, n, bare=True)]
        extra["air"] = np.concatenate(a)
    if args.photo:
        extra["photo"] = laid(args.photo, p, n)
    np.savez_compressed(
        out, cell=CELL, reach=REACH, margin=MARGIN, length=length, first=first, last=last,
        line=p, normal=n,
        n=shape(np.bincount(q[ground], minlength=rows * cols)).astype(np.int32),
        intensity=shape(mean(i, ground)).astype(np.float32),
        y=shape(mean(y, ground)),
        rgb=np.stack([shape(mean(c[:, k], ground)) for k in range(3)], 2).astype(np.uint8),
        above=shape(np.bincount(q[~ground], minlength=rows * cols)).astype(np.int32),
        **extra,
    )
    print(f"{len(y)} points, {rows} x {cols} cells, stretch {length:.1f} m, passes "
          f"{1 + int((np.diff(np.sort(t)) > 20).sum())}")


main()

"""Straighten the road scan of the whole ring along the game's centreline, one
mesh at a time, for tools/ring_measure.py.

Usage: python3 -I tools/ring_strip.py <game.json> <meshes.json> <work dir> [--reach m] [mesh...]

`game.json` comes from tools/ring_game.mjs, `meshes.json` lists
[mesh, first road vertex, metres of road, zip bytes]. Each mesh's road scan is
downloaded, laid out by distance along the ring (ALONG cells) and offset to the
left of it (ACROSS cells), and deleted again. A cell keeps the number of ground
points, their mean height and intensity, and how many points stand above them.
The result is <work dir>/strips/<mesh>.npz; meshes already there are skipped.
The scans and the strips stay out of version control.

The game's line is up to some tens of metres off in the tunnels, so the meshes
there are run again with `--reach 60` (named meshes are then redone).
"""
import json, pathlib, shutil, subprocess, sys, time, zipfile

import laspy
import numpy as np
import pyproj
from scipy.spatial import cKDTree

ALONG, ACROSS = 0.25, 0.05  # metres per cell
REACH = 14  # metres either side
WINDOW = 7  # metres above and below the game's road that are kept
GROUND = 0.5  # cell in which the lowest points are looked for
URL = "https://japan-pointcloud.s3.ap-northeast-1.amazonaws.com/Yamanashi/2024/01/MMS/Original/LAS/08/{}/{}/{}.zip"


def main():
    game = json.load(open(sys.argv[1]))
    meshes = json.load(open(sys.argv[2]))
    work = pathlib.Path(sys.argv[3])
    only = sys.argv[4:]
    global REACH
    wide = "--reach" in only
    if wide:
        at = only.index("--reach")
        REACH = float(only[at + 1])
        del only[at : at + 2]
    rows = np.array(game["rows"])
    length = game["length"]
    s, x, z, alt = rows[:, 0], rows[:, 1], rows[:, 2], rows[:, 5]
    fine = np.arange(0, length, 0.1)
    loop = lambda v: np.interp(fine, np.r_[s, length], np.r_[v, v[0]])
    line = np.stack([loop(x), loop(z)], 1)
    tangent = np.roll(line, -5, 0) - np.roll(line, 5, 0)
    tangent /= np.hypot(*tangent.T)[:, None]
    normal = np.stack([tangent[:, 1], -tangent[:, 0]], 1)
    height = loop(alt)
    tree = cKDTree(line)
    ox, oy = pyproj.Transformer.from_crs(4326, 6676, always_xy=True).transform(138.75, 35.52)
    (work / "strips").mkdir(parents=True, exist_ok=True)
    cols = round(2 * REACH / ACROSS)
    total = int(np.ceil(length / ALONG))

    for name, *_ in meshes:
        out = work / "strips" / f"{name}.npz"
        done = out.exists() and (not wide or ("reach" in np.load(out) and float(np.load(out)["reach"]) >= REACH))
        if (only and name not in only) or done:
            continue
        dir = work / "dl" / name
        shutil.rmtree(dir, ignore_errors=True)
        dir.mkdir(parents=True)
        t0 = time.time()
        archive, las = dir / "scan.zip", dir / "scan.las"
        subprocess.run(
            ["curl", "-sS", "--fail", "--retry", "5", "--retry-all-errors", "-o", str(archive),
             URL.format(name[2:4], name[4:6], name)],
            check=True,
        )
        t1 = time.time()
        with zipfile.ZipFile(archive) as packed:
            members = [m for m in packed.infolist() if m.filename.lower().endswith(".las")]
            assert members, f"no LAS in {name}.zip"
            parts = []
            for member in members:  # never under a name taken from the archive
                with packed.open(member) as source, open(las, "wb") as target:
                    shutil.copyfileobj(source, target, 1 << 22)
                parts.append(read(las, tree, line, tangent, normal, height, ox, oy, length))
                las.unlink()
        shutil.rmtree(dir)
        S, W, Y, I = (np.concatenate([p[k] for p in parts]) for k in range(4))
        raster(out, S, W, Y, I, height, total, cols, length)
        took = {"mesh": name, "download": round(t1 - t0, 1), "process": round(time.time() - t1, 1), "points": int(len(S))}
        with open(work / "strips" / "times.jsonl", "a") as log:
            log.write(json.dumps(took) + "\n")
        print(took, flush=True)


def read(las, tree, line, tangent, normal, height, ox, oy, length):
    """Station, offset, altitude and intensity of the points near the ring."""
    found = [[], [], [], []]
    low, high = line.min(0) - REACH - 1, line.max(0) + REACH + 1
    with laspy.open(las) as f:
        for q in f.chunk_iterator(2_000_000):
            x, z = np.asarray(q.x) - ox, oy - np.asarray(q.y)
            ok = (x > low[0]) & (x < high[0]) & (z > low[1]) & (z < high[1])
            p = np.stack([x[ok], z[ok]], 1)
            d, i = tree.query(p, distance_upper_bound=REACH + 0.3, workers=-1)
            near = np.isfinite(d)
            p, i = p[near], i[near]
            v = p - line[i]
            along = i * 0.1 + (v * tangent[i]).sum(1)
            across = (v * normal[i]).sum(1)
            alt = np.asarray(q.z)[ok][near]
            keep = (abs(across) < REACH) & (abs(alt - height[i]) < WINDOW)
            found[0].append((along[keep] % length).astype(np.float32))
            found[1].append(across[keep].astype(np.float32))
            found[2].append((alt[keep] - 800).astype(np.float32))
            found[3].append(np.asarray(q.intensity)[ok][near][keep].astype(np.uint16))
    return [np.concatenate(a) if a else np.zeros(0, np.float32) for a in found]


def raster(out, s, w, y, intensity, height, total, cols, length):
    coarse = np.minimum((s / GROUND).astype(np.int64), int(length / GROUND)) * int(2 * REACH / GROUND + 1) \
        + ((w + REACH) / GROUND).astype(np.int64)
    order = np.lexsort((y, coarse))
    start = np.flatnonzero(np.r_[True, np.diff(coarse[order]) > 0]) if len(y) else np.zeros(0, int)
    count = np.diff(np.r_[start, len(y)])
    floor = y[order][start + (count * 0.05).astype(int)] if len(y) else y
    ground = np.zeros(len(y), bool)
    ground[order] = y[order] < np.repeat(floor, count) + 0.25
    del order
    row = np.minimum((s / ALONG).astype(np.int64), total - 1)
    used, local = np.unique(row, return_inverse=True)
    col = np.clip(((w + REACH) / ACROSS).astype(np.int64), 0, cols - 1)
    q = local * cols + col
    size = len(used) * cols
    n = np.bincount(q[ground], minlength=size)
    ysum = np.bincount(q[ground], y[ground], size)
    isum = np.bincount(q[ground], intensity[ground].astype(float), size)
    above = np.bincount(q[~ground], minlength=size)
    base = np.round(np.interp((used + 0.5) * ALONG, np.arange(len(height)) * 0.1, height) - 800)
    with np.errstate(invalid="ignore"):
        mm = (ysum / n - np.repeat(base, cols)) * 1000
    shape = (len(used), cols)
    temp = out.with_suffix(".tmp.npz")
    np.savez_compressed(
        temp, rows=used, base=base, reach=REACH,
        n=np.minimum(n, 65535).astype(np.uint16).reshape(shape),
        mm=np.where(n > 0, np.nan_to_num(mm), 0).round().astype(np.int16).reshape(shape),
        intensity=(isum / np.maximum(n, 1)).round().astype(np.uint16).reshape(shape),
        above=np.minimum(above, 65535).astype(np.uint16).reshape(shape),
    )
    temp.rename(out)


main()

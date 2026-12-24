"""Read cross sections from the airborne scan and the aerial photo, to check the
traced data against where the road scan has no points.

Usage: python3 -I tools/survey_sections_air.py <sections.json> <ground.las>...
       --photo <ortho.tif>...

Kept apart from survey_strip.py and survey_photo.py on purpose: nothing here uses
their strip, line or kerbs. A section is a map place and the direction to its
left. `cm` is the median height of the airborne ground points within ALONG metres
along the road, for every half metre across it, above the lowest whole metre;
null where there are fewer than 3. `grey` is the photo's brightness for every
0.1 m across, averaged over 1 m along the road. `lines` (middles of painted
lines, metres to the left) were read off that brightness by eye.
"""
import json, sys

import laspy, numpy as np, pyproj
from PIL import Image

cut = sys.argv.index("--photo")
target, scans, photos = sys.argv[1], sys.argv[2:cut], sys.argv[cut + 1 :]
book = json.load(open(target))
REACH, ALONG = 12, 1.0
east, north = pyproj.Transformer.from_crs(4326, 6676, always_xy=True).transform(138.75, 35.52)
at = np.array([s["at"] for s in book["sections"]])
left = np.array([s["left"] for s in book["sections"]])
ahead = np.stack([-left[:, 1], left[:, 0]], 1)
low, high = at.min(0) - REACH - 1, at.max(0) + REACH + 1
found = [[] for _ in at]
for name in scans:
    q = laspy.read(name)
    x, z = np.asarray(q.x) - east, north - np.asarray(q.y)
    ok = (np.asarray(q.classification) == 2) & (x > low[0]) & (x < high[0]) & (z > low[1]) & (z < high[1])
    p, y = np.stack([x[ok], z[ok]], 1), np.asarray(q.z)[ok]
    for k in range(len(at)):
        d = p - at[k]
        keep = (abs(d @ ahead[k]) < ALONG) & (abs(d @ left[k]) < REACH)
        found[k].append(np.stack([d[keep] @ left[k], y[keep]], 1))
grey = np.full((len(at), 20 * REACH), np.nan)
w = (np.arange(20 * REACH) + 0.5) / 10 - REACH
for name in photos:
    image = Image.open(name)
    size, (_, _, _, west, top, _) = image.tag_v2[33550][0], image.tag_v2[33922]
    a = np.asarray(image.convert("L"), float)
    for k in range(len(at)):
        rows = []
        for u in np.linspace(-0.5, 0.5, 9):
            p = at[k] + np.outer(w, left[k]) + u * ahead[k]
            c, r = (p[:, 0] + east - west) / size - 0.5, (top - (north - p[:, 1])) / size - 0.5
            if c.min() < 0 or r.min() < 0 or c.max() >= a.shape[1] - 1 or r.max() >= a.shape[0] - 1:
                break
            i, j = c.astype(int), r.astype(int)
            f, g = c - i, r - j
            rows.append((a[j, i] * (1 - f) + a[j, i + 1] * f) * (1 - g) + (a[j + 1, i] * (1 - f) + a[j + 1, i + 1] * f) * g)
        else:
            grey[k] = np.mean(rows, 0)
for k, section in enumerate(book["sections"]):
    v, y = np.vstack(found[k]).T
    bins = np.floor((v + REACH) * 2).astype(int)
    h = [np.median(y[bins == b]) if (bins == b).sum() > 2 else np.nan for b in range(4 * REACH)]
    base = section["base"] = int(np.floor(np.nanmin(h)))
    section["cm"] = [None if np.isnan(x) else round((x - base) * 100) for x in h]
    section["grey"] = [None if np.isnan(x) else round(x) for x in grey[k]]
head = {k: v for k, v in book.items() if k != "sections"}
rows = ",\n".join(json.dumps(s, ensure_ascii=False, separators=(",", ":")) for s in book["sections"])
open(target, "w").write(json.dumps(head, ensure_ascii=False, indent=1)[:-2] + ',\n "sections": [\n' + rows + "\n]}\n")

import requests, numpy as np, pyproj, io, math
from PIL import Image
from concurrent.futures import ThreadPoolExecutor


def tile(t):
    x, y = t
    r = requests.get(f"https://cyberjapandata.gsi.go.jp/xyz/dem_png/11/{x}/{y}.png")
    r.raise_for_status()
    a = np.asarray(Image.open(io.BytesIO(r.content)).convert("RGB"), dtype=float) @ [
        65536,
        256,
        1,
    ]
    a[a >= 8388608] = 0
    return a / 100


coords = [(x, y) for y in range(806, 811) for x in range(1811, 1816)]
with ThreadPoolExecutor(4) as ex:
    tiles = list(ex.map(tile, coords))
a = np.block([tiles[i : i + 5] for i in range(0, len(tiles), 5)])
ox, oy = pyproj.Transformer.from_crs(4326, 6676, always_xy=True).transform(
    138.75, 35.52
)
x, z = np.meshgrid(np.arange(-30000, 30001, 75), np.arange(-24000, 36001, 75))
lon, lat = pyproj.Transformer.from_crs(6676, 4326, always_xy=True).transform(
    x + ox, oy - z
)
u = ((lon + 180) / 360 * 2048 - 1811) * 256
v = ((1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) * 1024 - 806) * 256
h = a[np.clip(v.astype(int), 0, 1279), np.clip(u.astype(int), 0, 1279)]
print(h.max(), h[320, 400], np.unravel_index(h.argmax(), h.shape))
h.round().astype("<u2").tofile("public/dem.bin")

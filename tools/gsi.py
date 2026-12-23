"""Road lines of the GSI experimental vector tiles, in game coordinates.

Usage: python3 tools/gsi.py <directory of x-y.pbf tiles> [--zoom 16] [--out roads.json]
Fetches nothing. The tiles are layer "road" of
https://cyberjapandata.gsi.go.jp/xyz/experimental_bvmap/{z}/{x}/{y}.pbf
Writes [[ftCode, [[x, z], ...]], ...]: 22xx road edges, 27xx centrelines.
Positions go through the same transform as tools/world.py. Never convert with
metres per degree: that once moved a whole junction about 5 m.
"""
import argparse, glob, json, math, os
import mapbox_vector_tile, pyproj

tr = pyproj.Transformer.from_crs(4326, 6676, always_xy=True)
ox, oy = tr.transform(138.75, 35.52)


def game(zoom, tx, ty, px, py, extent):
    n = 2**zoom
    lon = (tx + px / extent) / n * 360 - 180
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (ty + py / extent) / n))))
    x, y = tr.transform(lon, lat)
    return [round(x - ox, 2), round(oy - y, 2)]


def roads(directory, zoom=16):
    out = []
    for file in sorted(glob.glob(os.path.join(directory, "*.pbf"))):
        tx, ty = map(int, os.path.basename(file)[:-4].split("-"))
        with open(file, "rb") as f:
            tile = mapbox_vector_tile.decode(f.read(), default_options={"y_coord_down": True})
        layer = tile.get("road")
        if not layer:
            continue
        for feature in layer["features"]:
            g = feature["geometry"]
            lines = g["coordinates"] if g["type"] == "MultiLineString" else [g["coordinates"]]
            for line in lines:
                pts = [game(zoom, tx, ty, p[0], p[1], layer["extent"]) for p in line]
                out.append([feature["properties"].get("ftCode"), pts])
    return out


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("directory")
    a.add_argument("--zoom", type=int, default=16)
    a.add_argument("--out", default="roads.json")
    args = a.parse_args()
    found = roads(args.directory, args.zoom)
    if not found:
        raise SystemExit("no road lines: is this a directory of x-y.pbf tiles?")
    with open(args.out, "w") as f:
        json.dump(found, f)
    print(len(found), "road lines ->", args.out)

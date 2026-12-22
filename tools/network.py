"""Rebuild the two bridge junctions in public/world.json from OSM.

Usage: python3 tools/network.py <directory holding the OSM extracts>
Only the north junction of the ring and the bridge path change.
"""
import glob, json, math, sys, xml.etree.ElementTree as ET
import pyproj

tr = pyproj.Transformer.from_crs(4326, 6676, always_xy=True)
ox, oy = tr.transform(138.75, 35.52)
nodes, ways = {}, {}
for file in glob.glob(sys.argv[1] + "/osm*"):
    for e in ET.parse(file).getroot():
        if e.tag == "node":
            x, y = tr.transform(float(e.get("lon")), float(e.get("lat")))
            nodes[e.get("id")] = [round(x - ox, 1), round(oy - y, 1)]
        elif e.tag == "way":
            ways[e.get("id")] = [n.get("ref") for n in e.findall("nd")]

# OSM runs the north junction's one-way legs a few metres off the road as
# surveyed: these follow the centrelines and kerbs of the GSI vector map.
# The ring between the signal and the slip end, the right turn into the slip,
# and the bypass from where it leaves the OSM line.
LEG = [[1618.6, 549.0], [1619.6, 554.2], [1620.6, 559.4], [1621.0, 564.8], [1620.8, 570.5], [1619.3, 575.8], [1616.3, 579.8], [1612.9, 582.4]]
SLIP = [[1622.1, 545.4], [1626.4, 550.4], [1630.2, 555.6], [1631.7, 561.0], [1631.3, 567.0], [1629.4, 573.0], [1625.0, 578.2], [1618.0, 582.2]]
BYPASS = [[1651.6, 527.0], [1645.3, 545.0], [1642.3, 554.0], [1639.9, 560.0], [1637.4, 565.0], [1634.6, 569.6], [1630.8, 574.0], [1625.0, 578.2], [1618.0, 582.2]]


def way(i):
    return [nodes[n] for n in ways[i]]


world = json.load(open("public/world.json"))
road, bridge = world["road"], world["bridge"]
north = way("32881066")[0]
up, through = way("42410783"), way("294192487")
slip_end = up[0]
if north not in road:
    a, b = road.index(through[2]), road.index(slip_end)
    road[a + 1 : b] = [through[1], through[0]] + up[::-1][1:-1]
    bridge = bridge[bridge.index(north) :]
south = bridge[-1]
road[road.index(north) + 1 : road.index(slip_end)] = LEG
bypass = way("109405226")
bypass = bypass[: bypass.index([1657.3, 514.6]) + 1] + BYPASS + [slip_end]


def along(points, distance):
    out = [points[0]]
    for a, b in zip(points, points[1:]):
        d = math.dist(a, b)
        if d >= distance:
            t = distance / d
            out.append([round(a[i] + (b[i] - a[i]) * t, 1) for i in (0, 1)])
            return out
        distance -= d
        out.append(b)
    return out


beyond = way("26186122")
stub = along(beyond[beyond.index(south) :], 40)
world.update(
    road=road,
    bridge=bridge,
    abutments=[way("26186130")[0], way("26186130")[-1]],
    nodes=[
        dict(id="bridge-north", x=north[0], z=north[1], control="signal"),
        dict(id="bridge-south", x=south[0], z=south[1], control="yield"),
        dict(id="slip-end", x=slip_end[0], z=slip_end[1], control="none"),
    ],
    edges=[
        {"id": "slip-south", "from": "bridge-north", "to": "slip-end",
         "pts": [north] + SLIP + [slip_end], "oneway": True, "priority": 1},
        {"id": "stub-south", "from": "bridge-south", "to": None,
         "pts": stub, "oneway": False, "priority": 2},
        # Left-turn slip from the north-east arm straight to the south.
        {"id": "bypass", "from": None, "to": "slip-end",
         "pts": bypass, "oneway": True, "priority": 1},
    ],
)
json.dump(world, open("public/world.json", "w"))

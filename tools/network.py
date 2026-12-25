"""Rebuild the two bridge junctions in public/world.json from OSM.

Usage: python3 tools/network.py <directory holding the OSM extracts>
Only the north junction of the ring, the bend by the museum of art and the
bridge path change.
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
# surveyed. The ring between the signal and the slip end follows the centrelines
# and kerbs of the GSI vector map; the right turn into the slip and the bypass
# run down the middle of their lanes in the road scan (the lanes `slip` and
# `bypass` of src/road-data/north-junction.json, a point every 3 or 6 m).
LEG = [[1620.2, 548], [1623.3, 554.5], [1624.2, 560.5], [1624.0, 566.2], [1622.5, 571.5], [1619.0, 575.2], [1615.2, 578.0]]
SLIP = [[1620.6, 541.6], [1624.8, 543.2], [1628.5, 545.6], [1630.8, 547.5], [1632.9, 549.7], [1634.3, 552.3], [1635, 555.2], [1635.2, 558.2], [1635, 561], [1633.4, 567.1], [1629.3, 571.6], [1624.7, 575.4], [1619.7, 578.7], [1614.7, 582]]
BYPASS = [[1709.9, 425.8], [1706.3, 430.6], [1702.8, 435.5], [1699.5, 440.5], [1696.2, 445.5], [1692.9, 450.5], [1689.7, 455.6], [1686.5, 460.6], [1683.2, 465.7], [1680, 470.8], [1676.8, 475.8], [1673.6, 480.9], [1670.4, 486], [1667.2, 491], [1664.3, 496.3], [1661.8, 501.7], [1659.8, 507.4], [1658, 513.1], [1656, 518.8], [1653.9, 524.4], [1652.1, 530.1], [1650.1, 535.8], [1648.1, 541.4], [1646.1, 547.1], [1643.8, 552.6], [1641, 557.9], [1637.5, 562.8], [1633.4, 567.1], [1629.3, 571.6], [1624.7, 575.4], [1619.7, 578.7], [1614.7, 582]]
# The S-bend of old Route 21 by the museum of art, from the museum's signal to
# Route 137: OSM ways 92868930, 1071372766 and 877534456, both carriageways'
# places where they are divided. Three points were put between to keep the count.
MUSEUM = [
    [1982.2, 132.0], [1988.5, 152.0], [1994.8, 172.0], [1997.7, 182.2], [1999.4, 189.8], [2000.0, 196.8], [1999.5, 202.1],
    [1997.4, 208.2], [1993.8, 213.4], [1989.4, 217.8], [1983.7, 221.3], [1976.4, 224.4], [1963.2, 229.3], [1950.0, 234.2],
    [1944.0, 236.9], [1937.7, 240.3], [1932.2, 244.7], [1927.7, 248.8], [1923.0, 254.5], [1920.8, 260.2], [1919.9, 266.3],
    [1920.0, 273.1], [1921.2, 281.7], [1919.8, 288.5], [1918.7, 294.1], [1916.1, 300.1], [1913.7, 305.2], [1911.2, 309.5],
    [1907.1, 314.4], [1901.7, 319.6], [1889.6, 328.0], [1881.4, 332.5], [1874.2, 337.7], [1863.4, 341.1], [1852.6, 344.5],
    [1835.2, 349.9], [1816.5, 356.0],
]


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
# OSM draws the last 167 m as a chord; the prefecture's road scan has the
# centre line curving up to 1.2 m to the south-east of it.
SOUTH_CURVE = [[1128.8, 1184.5], [1111.4, 1208.9], [1097.0, 1229.3], [1085.1, 1245.5], [1073.1, 1261.5]]
if SOUTH_CURVE[0] not in bridge:
    bridge = bridge[:-1] + SOUTH_CURVE + [south]
road[road.index(north) + 1 : road.index(slip_end)] = LEG
a, b = road.index(MUSEUM[0]), road.index(MUSEUM[-1])
# What the bend replaces is kept: the ring's points outside it are still spaced
# along the old line (src/elevation.ts), so nothing beside them moves.
paced = world.get("paced")
if road[a : b + 1] != MUSEUM:
    assert b - a + 1 == len(MUSEUM), "the counts below hang on it"
    paced = {"from": a, "points": road[a : b + 1]}
    road[a : b + 1] = MUSEUM
bypass = BYPASS + [slip_end]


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
    paced=paced,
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

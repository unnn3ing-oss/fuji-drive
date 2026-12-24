import glob, xml.etree.ElementTree as ET, networkx as nx, pyproj, json, math

tr = pyproj.Transformer.from_crs(4326, 6676, always_xy=True)
ox, oy = tr.transform(138.75, 35.52)
nodes = {}
ways = {}
rels = {}
for file in glob.glob("/tmp/osm138.*"):
    for e in ET.parse(file).getroot():
        id = e.get("id")
        if e.tag == "node":
            x, y = tr.transform(float(e.get("lon")), float(e.get("lat")))
            nodes[id] = (round(x - ox, 1), round(oy - y, 1))
        elif e.tag in ["way", "relation"]:
            tags = {t.get("k"): t.get("v") for t in e.findall("tag")}
            if e.tag == "way":
                ways[id] = (tags, [n.get("ref") for n in e.findall("nd")])
            elif tags.get("name") == "河口湖":
                rels[id] = [(n.get("ref"), n.get("role")) for n in e.findall("member")]
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import linemerge

lake = linemerge(
    [
        LineString([nodes[n] for n in ways[i][1]])
        for i, r in rels["2313174"]
        if r == "outer"
    ]
)
print(lake.bounds, lake.is_ring)
g = nx.Graph()
homes = []
# The museum of art's drive cuts off the S-bend of old Route 21 and is not a
# public road. tools/network.py keeps the bend's own line.
DRIVES = {"1073263844"}
for id, (t, ns) in ways.items():
    if "building" in t and all(n in nodes for n in ns):
        p = Polygon([nodes[n] for n in ns]).centroid
        homes.append([round(p.x), round(p.y)])
    k = t.get("highway")
    if (
        k
        not in [
            "primary",
            "secondary",
            "tertiary",
            "trunk",
            "residential",
            "unclassified",
            "service",
        ]
        or t.get("access") == "private"
        or id in DRIVES
    ):
        continue
    for a, b in zip(ns, ns[1:]):
        if a in nodes and b in nodes:
            d = math.dist(nodes[a], nodes[b])
            g.add_edge(
                a,
                b,
                weight=d
                * (1 + lake.distance(Point(nodes[a])) / 350)
                * dict(service=5, residential=2, unclassified=1.4).get(k, 1),
            )
g = g.subgraph(max(nx.connected_components(g), key=len))
g = g.copy()
full = g.copy()
cuts = []
for a, b in list(g.edges):
    x, z = nodes[a]
    u, v = nodes[b]
    if Polygon(lake).contains(Point((x + u) / 2, (z + v) / 2)):
        g.remove_edge(a, b)
    elif min(x, u) < 0 <= max(x, u) and z > 0:
        cuts.append((a, b))
        g.remove_edge(a, b)
opts = []
for a, b in cuts:
    if nx.has_path(g, a, b):
        p = nx.shortest_path(g, a, b, weight="weight")
        if len(p) > 300:
            opts.append((nx.path_weight(g, p, "weight"), p))
road = [nodes[n] for n in min(opts)[1]]
print(LineString(road).length, list(LineString(road).simplify(180).coords)[:35])
for t, ns in ways.values():
    if t.get("name") in [
        "大石公園",
        "長崎公園",
        "八木崎公園",
        "河口湖美術館",
        "河口湖大橋",
    ]:
        print(t["name"], nodes[ns[0]])
# Join the OSM 707 bridge span to the ring using the shortest available approaches.
ring = min(opts)[1]
span = ways["26186130"][1]
full.remove_edges_from(zip(span, span[1:]))


def approach(endpoint):
    return nx.multi_source_dijkstra(full, ring, target=endpoint, weight="weight")[1]


path = approach(span[0])[:-1] + span + approach(span[-1])[-2::-1]
bridge = [nodes[n] for n in path]
print(LineString(bridge).length, LineString(bridge).intersection(LineString(road)))
json.dump(
    dict(road=road, lake=list(lake.coords), homes=homes, bridge=bridge),
    open("public/world.json", "w"),
)

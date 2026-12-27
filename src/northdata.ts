// The junction at the north end of the bridge (河口湖大橋北), from Yamanashi
// prefecture's road scan (MMS, meshes 08LE7690, 08LE7680 and 08LE7691). The
// places are traced by tools/north_trace.py; do not edit the JSON by hand.
// What the scan does not show is marked "estimate" here and in north.ts.
import SURVEY from "./road-data/north-junction.json" with { type: "json" };
import type { Face } from "./markings";
import type { Point } from "./rules";

/** `worn`: only traces of it are left on the road. */
export type PaintTag = {
  kind: "arrow" | "letter" | "chevron" | "dash" | "bar" | "nose" | "piece";
  orange?: 1;
  worn?: 1;
};
export type PaintShape = PaintTag & { outline: Point[]; holes: Point[][] };

const traced = SURVEY as unknown as {
  lines: Record<string, Point[]>;
  orange: Record<string, Point[]>;
  /** The broken white line between the two south-west bound lanes of the
   * north-east arm: placed by the scan, white after the owner's photos. */
  divider: Point[];
  stops: Record<"northEast" | "leg" | "slip", Point[]>;
  zones: Record<string, Point[]>;
  /** Painted shapes: outline, holes, then what it is (tools/north_paint.py). */
  shapes: (Point[] | PaintTag)[][];
  guides: Point[][];
  lanes: Record<
    | "toNorthEast"
    | "pocket"
    | "toBridge"
    | "ontoBridge"
    | "bypass"
    | "legLeft"
    | "legRight"
    // Across the open middle, by hand between the guides and zones there.
    | "turnRight"
    | "legToNorthEast"
    | "slip"
    | "leg",
    Point[]
  >;
  islands: { large: Point[]; splitter: Point[] };
  plaza: Point[];
  walk: { kerb: Point[]; upstand: Point[] };
  hill: Point[];
  beds: Record<string, Point[]>;
  standing: { what: string; at: Point; reach?: number }[];
  trees: [number, number, number][];
  foot: Point[];
  wall: Point[];
  guard: Point[];
};

const gap = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const closest = (line: Point[], p: Point) =>
  line.reduce((best, q, i) => (gap(q, p) < gap(line[best], p) ? i : best), 0);

const { kerb, upstand } = traced.walk,
  { plaza, hill, stops } = traced;
/** The plaza's edge along the ring leg, from its wide end to the far tip. */
const alongLeg = plaza.slice(closest(plaza, hill[hill.length - 1]));

// Past the scan's ends the kerbs ease into the estimated ones of the bridge
// deck and of Route 137 over about 18 m (estimate), listed from far to near.
const DECK = {
    kerb: [
      [1490.44, 674.36],
      [1491.28, 673.13],
      [1492.94, 670.65],
      [1494.58, 668.14],
      [1496.24, 665.62],
      [1497.95, 663.13],
    ],
    walk: [
      [1488.95, 673.25],
      [1489.8, 672.03],
      [1491.49, 669.57],
      [1493.16, 667.08],
      [1494.85, 664.58],
      [1496.59, 662.1],
    ],
    hillKerb: [
      [1496.46, 678.82],
      [1497.32, 677.62],
      [1499.02, 675.2],
      [1500.73, 672.76],
      [1502.46, 670.33],
    ],
    hillWalk: [
      [1498.03, 679.98],
      [1498.73, 678.67],
      [1500.08, 675.99],
      [1501.36, 673.24],
      [1502.74, 670.54],
    ],
  } as Record<string, Point[]>,
  ROUTE137 = {
    kerb: [
      [1714.69, 406.66],
      [1712.61, 408.91],
      [1710.55, 411.13],
      [1708.49, 413.34],
      [1706.42, 415.61],
      [1704.37, 418.01],
    ],
    walk: [
      [1713, 405.1],
      [1710.88, 407.35],
      [1708.78, 409.56],
      [1706.66, 411.74],
      [1704.5, 414],
      [1702.36, 416.43],
    ],
    hill: [
      [1722.61, 414],
      [1711.53, 426.96],
    ],
  } as Record<string, Point[]>;
const near = (line: Point[]) => [...line].reverse();
// Filter the short kinks in the two independently traced edges at the
// bridge approach. On metre samples two symmetric passes preserve a
// constant grade and tangent. Pin the bridge end and fade into the survey.
export function fairApproach(values: number[]) {
  let line = values;
  for (let pass = 0; pass < 2; pass++) {
    line = line.map((v, i) => {
      const radius = Math.min(4, i, line.length - 1 - i);
      if (!radius || i >= 100) return v;
      let sum = v;
      for (let j = 1; j <= radius; j++) sum += line[i - j] + line[i + j];
      return v + (sum / (2 * radius + 1) - v) * Math.min(1, (100 - i) / 20);
    });
  }
  return line;
}
function approach(line: Point[]): Point[] {
  const samples: Point[] = [];
  let d = 0;
  for (let i = 1; i < line.length; i++) {
    const [x, z] = line[i - 1],
      dx = line[i][0] - x,
      dz = line[i][1] - z;
    const length = Math.hypot(dx, dz);
    for (; d < length; d++)
      samples.push([x + (dx * d) / length, z + (dz * d) / length]);
    d -= length;
    if (samples.length > 104) {
      const xs = fairApproach(samples.map((p) => p[0])),
        zs = fairApproach(samples.map((p) => p[1]));
      return [...xs.map((x, j): Point => [x, zs[j]]), ...line.slice(i)];
    }
  }
  return line;
}
const lakeKerb = approach([...DECK.kerb, ...kerb, ...near(ROUTE137.kerb)]),
  lakeWalk = approach([...DECK.walk, ...upstand, ...near(ROUTE137.walk)]);

/** Metres from the node back to the road point at each approach's stop line. The scan shows no
 * line on the bridge approach; its cars wait short of the wedge (estimate). */
export const NORTH_STOPS = { northEast: 17, leg: 17, bridge: 24 };

export const NORTH = {
  ...traced,
  /** Soil and low growth between the paving and the wall. No tree in the scan. */
  apron: [...hill.filter(([, z]) => z > 556), ...near(traced.wall)],
  /** Everything paved, from kerb to kerb, with what lies under the islands. */
  paving: [
    ...lakeKerb,
    ...ROUTE137.hill,
    ...hill,
    // In under the edge of the ring's own surface.
    ...alongLeg.map((p, i): Point => {
      const [a, b] = [
        alongLeg[Math.max(0, i - 1)],
        alongLeg[Math.min(alongLeg.length - 1, i + 1)],
      ];
      const length = gap(a, b) || 1;
      const u = (b[0] - a[0]) / length,
        v = (b[1] - a[1]) / length;
      return [p[0] + v * 1.3, p[1] - u * 1.3];
    }),
    ...near(DECK.hillKerb),
  ] as Point[],
  /** The carriageway between the mouths of the four roads. */
  pad: [
    ...kerb.slice(
      closest(kerb, [1595, 552.9]),
      closest(kerb, [1624.5, 523.3]) + 1,
    ),
    stops.northEast[1],
    [1632, 534],
    [1630, 539],
    [1633, 545],
    [1637, 552],
    stops.slip[1],
    stops.slip[0],
    [1631, 552],
    [1627, 549.5],
    stops.leg[1],
    stops.leg[0],
    [1611, 552.8],
    [1603.5, 557.5],
  ] as Point[],
  islands: [traced.islands.large, traced.islands.splitter],
  /** The raised corner between the approach and the ring leg. */
  gravel: plaza,
  /** The lake walk: its kerb, and the upstand under the rail. */
  walk: { inner: lakeKerb, outer: lakeWalk },
  /** The short walk from the corner's tip on to the bridge's own. */
  hillWalk: { inner: DECK.hillKerb, outer: DECK.hillWalk },
  /** On the posts the scan shows, but for the last value: metres up. Which face
   * each carries is an estimate after the street photos. */
  signs: [
    ["boardLeft", [1648.2, 518.5], [-0.7, 0.7], -0.6],
    ["noUTurn", [1646.8, 518.4], [-0.7, 0.7], 1],
    ["40", [1646.8, 518.4], [-0.7, 0.7], 0.15],
    ["boardRight", [1630.1, 538.8], [1, -0.4], -0.6],
    ["oneWay", [1608.8, 557.6], [0.9, 0.45], 0],
    ["keepLeft", [1629.7, 564], [0, -1], 0],
    // Read 0.4 m off the kerb, over the road; stood on the island (estimate).
    ["noEntry", [1630.4, 564.3], [0.1, -1], 0],
  ] as [Face, Point, Point, number][],
  /** Signal posts, for the approaches from the north-east, leg and bridge. */
  signals: [
    [1607.6, 558],
    [1615.9, 531.2],
    [1615.9, 531.2],
  ] as Point[],
};

/** Road points from the node over which the scan's lines are drawn, and those
 * after them in which they ease into the lines beyond: up the north-east arm,
 * down the ring leg and down the bridge approach. */
export const TRACED = {
  arm: { traced: 48, eased: 55 },
  leg: { traced: 58, eased: 65 },
  bridge: { traced: 55, eased: 62 },
};
/** Heights above the road: the walk, its upstand, island and corner tops. */
export const WALK_TOP = 0.2,
  UPSTAND_TOP = 0.42,
  ISLAND_TOP = 0.15;

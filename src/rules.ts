// Road rules along the ring, as [x, z] in game metres. Signals, crossings and
// speed limits come from OpenStreetMap (nodes and way tags). Where the map
// records no limit, nothing is posted. The yellow centre line section is read
// from GSI aerial photos and is an estimate.
export type Point = [number, number];
export const SIGNALS: Point[] = [
  [1255, 1632],
  [1982, 131],
  [1842, -172],
  [1023, -640],
];
export const CROSSINGS: Point[] = [
  [2010, 1586],
  [1840, 780],
  [1976, 135],
  [1977, 120],
  [1948, 41],
  [1848, -160],
  [1835, -181],
];
// From, to (in ring order) and the limit in km/h.
export const LIMITS: [Point, Point, number][] = [
  [[830, 1154], [-3138, 1414], 40],
  [[507, -292], [675, -364], 40],
  [[1830, -189], [1976, 135], 50],
  [[1781, 1861], [1254, 1628], 40],
];
// Solid yellow: the town section, and Route 137 from the bridge junction
// through the tunnel (street photos).
export const NO_PASSING: [Point, Point][] = [
  [
    [2050, 733],
    [1413, 1789],
  ],
  [
    [1692, 450],
    [1552, 795],
  ],
];
// The two bridge junctions are traced from the prefecture's road scan: the
// north one in northdata.ts, the south one below.
export { NORTH, NORTH_STOPS } from "./northdata";

// The bridge's centreline from the north node towards the abutment.
const APPROACH: Point[] = [
  [1615.8, 539.8],
  [1603.9, 550.2],
  [1587.3, 567.6],
  [1559, 596.7],
  [1545.2, 611.4],
  [1530.5, 628],
  [1512.5, 651.6],
];
/** The place `d` metres down the approach, `w` metres towards the hill. */
export function northAt(d: number, w: number): Point {
  let i = 0,
    run = 0;
  const step = () =>
    Math.hypot(
      APPROACH[i + 1][0] - APPROACH[i][0],
      APPROACH[i + 1][1] - APPROACH[i][1],
    );
  while (i < APPROACH.length - 2 && run + step() < d) {
    run += step();
    i++;
  }
  const [ax, az] = APPROACH[i],
    [bx, bz] = APPROACH[i + 1],
    length = step(),
    x = (bx - ax) / length,
    z = (bz - az) / length;
  return [ax + x * (d - run) + z * w, az + z * (d - run) - x * w];
}
// The south junction, in metres along (towards the south-west) and across
// (towards the south-east) from its node.
export const SOUTH_AXES = { along: [-0.565, 0.825], across: [0.825, 0.565] };
const TRACED = {
  // Traced from the top-down ground intensity of Yamanashi prefecture's road
  // scan (MMS, mesh 08LE8519). The long edge to the north-west first, then the
  // one to the south-east, back to the far end.
  pad: [
    [-80, -0.9],
    [-72, -1.5],
    [-63, -4],
    [-54, -5.6],
    [-45, -7],
    [-36, -7.9],
    [-27, -8.8],
    [-18, -9],
    [-5, -9.6],
    [3, -9.8],
    [10, -9.6],
    [18, -8],
    [23, -6.5],
    [27, -4.5],
    [27, 4.8],
    [22, 9],
    [19, 12.5],
    [17, 15.8],
    [10, 15.8],
    [8, 13.8],
    [5, 12.4],
    [0, 12],
    [-18, 12.2],
    [-40, 12.3],
    [-48, 11.9],
    [-56, 10.1],
    [-64, 8.4],
    [-72, 7.4],
    [-80, 7.1],
  ] as Point[],
  northWest: 14, // points of the outline on the north-west edge
  // Outlines of the hatched zones, each with the way its stripes lean.
  hatches: [
    // North-west of the bridge approach; its first 13 points are the line
    // along the northbound lane.
    {
      edge: 13,
      lean: -0.8,
      outline: [
        [-68, -0.5],
        [-63, -0.7],
        [-57, -1.1],
        [-50, -1.4],
        [-41, -1.6],
        [-32, -1.8],
        [-27, -1.9],
        [-23, -2.1],
        [-20, -2.6],
        [-19, -3.6],
        [-18.8, -5],
        [-20, -8],
        [-23, -8.2],
        [-36, -7.3],
        [-45, -6.3],
        [-54, -4.9],
        [-63, -3.2],
      ],
    },
    // North-west corner of the junction.
    {
      lean: -0.8,
      outline: [
        [19.3, -3],
        [15, -2.9],
        [10, -2.9],
        [7.6, -2.7],
        [4.5, -3.5],
        [0.8, -5.1],
        [-1.9, -6.7],
        [-4.9, -8.2],
        [3, -9.1],
        [10.4, -8.7],
        [14, -8.2],
        [18.5, -7.2],
      ],
    },
    // South-east of the approach; its first 15 points are the lane's edge.
    {
      edge: 15,
      lean: -0.8,
      outline: [
        [-68, 6.5],
        [-64, 7],
        [-60, 7.6],
        [-56, 8.4],
        [-51, 9.1],
        [-45, 9.6],
        [-37, 9.4],
        [-27, 9.2],
        [-18, 9.1],
        [-6, 8.6],
        [0, 8.5],
        [2, 8.8],
        [3.8, 9.6],
        [5.8, 11],
        [7, 12.2],
        [0, 11.5],
        [-18, 11.7],
        [-40, 11.8],
        [-48, 11.3],
        [-56, 9.7],
        [-64, 8],
      ],
    },
    // The island beside the centre line, pointed at both ends.
    {
      edge: 7,
      lean: 0.8,
      outline: [
        [-66, 3.2],
        [-59, 3.3],
        [-54, 3.4],
        [-50, 3.5],
        [-46, 3.4],
        [-41, 2.75],
        [-35, 1.9],
        [-41, 2.15],
        [-50, 2.5],
        [-59, 3],
      ],
    },
    // Two lozenges inside the junction.
    {
      lean: 0.8,
      outline: [
        [12.9, 0.4],
        [10.4, 2.1],
        [9.2, 2.1],
        [8.1, 0.5],
      ],
    },
    {
      lean: 0.8,
      outline: [
        [-0.1, 2.2],
        [-1.5, 0.8],
        [-7.6, 0.9],
        [-9.4, 2.5],
      ],
    },
  ] as { lean: number; outline: Point[]; edge?: number }[],
  // The orange centre line, continuing the bridge's from its far end.
  centre: [
    [-72, 2.95],
    [-60, 2.6],
    [-45, 1.8],
    [-30, 1.35],
    [-16, 1.2],
  ] as Point[],
  // The road going on south-west of the crossing: orange centre line, the
  // north-west lane's edge line with the bars between it and the kerb, and the
  // two arrows of that lane, tail first.
  beyond: {
    kerbs: [
      [
        [27, -5.8],
        [30.4, -5.05],
        [34.7, -4.3],
        [39.7, -4.1],
      ],
      [
        [39.8, 4.66],
        [35.8, 4.96],
        [31.8, 5.74],
        [27.9, 6.8],
      ],
    ],
    centre: [
      [24.4, 1.63],
      [28.8, 1.57],
      [33.8, 1.49],
      [39.8, 1.4],
    ],
    edge: [
      [26.7, -3.14],
      [31.7, -3.22],
      [35.7, -3.28],
      [39.7, -3.34],
    ],
    bars: [
      [
        [27.6, -5.3],
        [26.98, -4.1],
      ],
      [
        [29.4, -4.6],
        [28.2, -3.22],
      ],
      [
        [31.2, -4.3],
        [30.26, -3.25],
      ],
      [
        [32.9, -4],
        [32.26, -3.25],
      ],
      [
        [34.7, -3.75],
        [34.23, -3.3],
      ],
    ],
    arrows: [
      { ways: "LS", from: [35.05, -1.57], to: [30.13, -1.51] },
      { ways: "R", from: [35.07, 0.12], to: [30.19, 0.46] },
    ],
  } as {
    kerbs: [Point[], Point[]];
    centre: Point[];
    edge: Point[];
    bars: [Point, Point][];
    arrows: { ways: string; from: Point; to: Point }[];
  },
  posts: [
    [
      [-54, -4],
      [-45, -5.3],
      [-36, -6.3],
      [-24, -7.2],
    ],
    [
      [-48, 10.4],
      [-36, 10.6],
      [-18, 10.4],
      [-3, 10],
    ],
  ] as Point[][],
  stopLine: -16, // across the southbound lanes
  northStop: 26.7,
  left: 6.1, // the line parting the left-turn lane from the other
  // The middles of the painted lanes, for the cars: southbound and northbound
  // off and on to the bridge, then along the ring each way, which passes
  // between the two lozenges.
  bridgeLanes: [
    [
      [-76, 4.65],
      [-66, 4.7],
      [-46, 4.7],
      [-34, 4.4],
      [-8, 4.4],
      [2, 3.9],
      [13, 3.5],
      [26, 3.1],
      [36, 3.1],
    ],
    [
      [-76, 1.45],
      [-60, 0.85],
      [-45, 0.2],
      [-30, -0.25],
      [-16, -0.6],
      [0, -0.95],
      [26, -1.05],
      [32, -0.95],
      [52, -0.95],
    ],
  ] as Point[][],
  ringLanes: [
    [
      [18.2, 19.3],
      [15.9, 13.7],
      [14, 9.6],
      [11.2, 5.8],
      [8, 3.2],
      [6.4, 1.2],
      [4.6, -0.7],
      [1.8, -1.9],
      [-1.2, -2.8],
      [-6, -4.9],
      [-13.7, -9.3],
    ],
    [
      [-20.5, -9.8],
      [-12.8, -5],
      [-7.5, -2.1],
      [-4.4, -1.1],
      [-1.6, -0.6],
      [0.9, 0.5],
      [2.6, 1.7],
      [4.4, 3.1],
      [6.9, 5.1],
      [9, 7.2],
      [10.6, 9.8],
      [12.9, 14.9],
      [15.2, 20.5],
    ],
  ] as Point[][],
  sideStop: [-18, 24], // along the ring from the node, south-east and north
  crossing: 21.5,
};

// The kerbs and lane edges are curves: each chain is rounded through its points
// so that no corner shows where two traced segments meet.
const curve = (pts: Point[], step = 1.5) =>
  pts.slice(1).flatMap((b, i) => {
    const a = pts[i],
      before = pts[i - 1] ?? a,
      after = pts[i + 2] ?? b;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    // Slopes per metre along the chain, from the neighbours on either side.
    const slope = (p: Point, q: Point) =>
      [0, 1].map(
        (k) => (q[k] - p[k]) / (Math.hypot(q[0] - p[0], q[1] - p[1]) || 1),
      );
    const m = slope(before, b),
      n = slope(a, after);
    const count = Math.ceil(length / step);
    const out = Array.from({ length: count }, (_, j): Point => {
      const u = j / count,
        v = 1 - u;
      return [0, 1].map(
        (k) =>
          a[k] * v * v * (1 + 2 * u) +
          m[k] * length * u * v * v +
          b[k] * u * u * (3 - 2 * u) -
          n[k] * length * u * u * v,
      ) as Point;
    });
    return i === pts.length - 2 ? [...out, b] : out;
  });
/** The first n points rounded as one chain and the rest as another. */
const chains = (pts: Point[], n: number) => {
  const first = curve(pts.slice(0, n));
  return { first: first.length, points: [...first, ...curve(pts.slice(n))] };
};
// The junction itself, and with the road beyond it, whose kerbs take the place
// of its two last corners.
const core = chains(TRACED.pad, TRACED.northWest);
const paved = chains(
  [
    ...TRACED.pad.slice(0, TRACED.northWest - 1),
    ...TRACED.beyond.kerbs.flat(),
    ...TRACED.pad.slice(TRACED.northWest + 1),
  ],
  TRACED.northWest - 1 + TRACED.beyond.kerbs[0].length,
);
const past = ([t]: Point) => t >= 22;
export const SOUTH = {
  ...TRACED,
  curve,
  pad: paved.points,
  // The same in the two pieces that are paved.
  paving: [
    core.points,
    [...paved.points.filter(past), ...core.points.filter(past).reverse()],
  ],
  northWest: paved.first,
  hatches: TRACED.hatches.map((h) => {
    if (!("edge" in h)) return { ...h, inner: 0 };
    const { first, points } = chains(h.outline, h.edge!);
    return { ...h, outline: points, inner: first };
  }),
};

// Road that runs under the south end of the bridge (OSM way 93395016).
export const LAKESIDE: Point[] = [
  [1067.1, 1083.6],
  [1110.6, 1106.8],
  [1155.5, 1132],
  [1168.4, 1142.1],
  [1170.8, 1147.2],
  [1170.7, 1151.8],
  [1169.6, 1155],
  [1165, 1164.1],
  [1161, 1174.3],
  [1161.7, 1183.2],
  [1169.5, 1228.4],
];

/** Map position of a place given relative to the south junction node. */
export function fromSouth(
  node: { x: number; z: number },
  [t, w]: Point,
): Point {
  const { along: a, across: c } = SOUTH_AXES;
  return [node.x + a[0] * t + c[0] * w, node.z + a[1] * t + c[1] * w];
}

/** Where bridge traffic drives past the south junction: a point of its lane,
 * moved across to the middle of the painted one. */
export function inSouthLane<P extends { x: number; z: number }>(
  node: { x: number; z: number },
  p: P,
  direction: number,
): P {
  const [dx, dz] = [p.x - node.x, p.z - node.z],
    [u, v] = SOUTH_AXES.across,
    t = dx * SOUTH_AXES.along[0] + dz * SOUTH_AXES.along[1],
    w = dx * u + dz * v;
  const lane = SOUTH.bridgeLanes[direction > 0 ? 0 : 1];
  const i = lane.findIndex(([at]) => at > t);
  if (i < 1) return p;
  const [[a, from], [b, to]] = [lane[i - 1], lane[i]];
  // It eases into the estimated lane over 10 m at either end.
  const k = T01(Math.min(t - lane[0][0], lane[lane.length - 1][0] - t) / 10);
  const move = (from + ((to - from) * (t - a)) / (b - a) - w) * k;
  p.x += u * move;
  p.z += v * move;
  return p;
}
const T01 = (v: number) => Math.max(0, Math.min(1, v));

/** Indices from a to b inclusive on a closed path of n points. */
export function span(a: number, b: number, n: number) {
  const out = [];
  for (let i = a; ; i = (i + 1) % n) {
    out.push(i);
    if (i === b) return out;
  }
}

/** Metres from a signal node back to each approach's stop line. */
export function setback(node: number, crossings: number[], n: number) {
  return [1, -1].map((direction) => {
    let metres = 12;
    for (const c of crossings) {
      // Positive when the crossing lies before the node for this direction.
      let before = ((node - c) * direction + n) % n;
      if (before > n / 2) before -= n;
      // The line stays clear of the far edge of a crossing 4 m deep.
      if (before > 0 && before * 3 < 30)
        metres = Math.max(metres, before * 3 + 6);
    }
    return metres;
  });
}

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
// The two bridge junctions, traced from GSI aerial photos (seamlessphoto, zoom
// 18, about 0.5 m a pixel) over the OpenStreetMap centrelines. Every outline
// here is good to a metre or two at best.

/** Metres from the north junction node back to each approach's stop line. */
export const NORTH_STOPS = { northEast: 21, leg: 18, bridge: 24 };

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
/** Extra width on the hill side of the approach, for the right-turn lane. */
export const WIDEN = 3;
export function northShift(d: number) {
  if (d >= 95) return 0;
  const k = Math.min(1, (95 - d) / 25);
  return WIDEN * k * k * (3 - 2 * k);
}
const WIDE = Array.from({ length: 31 }, (_, i) => 6 + (i * 89) / 30);

export const NORTH = {
  // The widening itself, laid as paving beside the bridge's own.
  widen: [
    ...WIDE.map((d) => northAt(d, 3.4)),
    ...WIDE.map((d) => northAt(d, 3.76 + northShift(d))).reverse(),
  ],
  // The gravel island in the corner between the approach and the ring leg:
  // its nose follows the road edges of the GSI vector map.
  gravel: [
    northAt(36, 7),
    [1603.6, 559.9],
    [1608.9, 556.5],
    [1612.6, 555.3],
    [1615.7, 555.6],
    [1619.2, 557.8],
    [1620.5, 560.1],
    [1620.8, 561.6],
    [1620.7, 565.3],
    [1620.2, 567.2],
    [1618.9, 570.5],
    [1614.9, 575.3],
    [1610.2, 578.4],
    [1605.6, 580.8],
  ] as Point[],
  // Carriageway between the mouths of the four roads.
  pad: [
    [1595.4, 552.8],
    [1601.4, 547.5],
    northAt(6, -4.4),
    northAt(0, -5.3),
    northAt(-7, -6),
    [1627.4, 522.8],
    [1632.6, 528],
    [1630, 533],
    [1628, 538.9],
    [1628.8, 542],
    [1634, 548],
    [1631, 551],
    [1627, 549.5],
    [1625.5, 551.5],
    [1620, 551.7],
    [1611, 550.2],
    [1603.5, 554.1],
  ] as Point[],
  // The walk along the lake from the end of the bridge's: its outer edge is
  // the road edge of the GSI vector map, its width the bridge walk's.
  walk: {
    outer: [
      [1594.5, 551.8],
      [1597, 549.3],
      [1599.6, 546.8],
      [1602, 544.2],
      [1604.6, 541.7],
      [1607.1, 539.2],
      [1609.6, 536.6],
      [1612, 534.2],
      [1614.6, 531.7],
      [1617.5, 528.8],
      [1620.1, 526.1],
      [1622.6, 523.4],
      [1625.2, 520.7],
      [1627.9, 518],
      [1630.4, 515.3],
      [1633.1, 512.5],
      [1635.8, 509.6],
      [1638.4, 506.7],
      [1641, 503.8],
      [1643.1, 501.5],
      [1645.2, 499.1],
      [1647.2, 496.7],
      [1649.2, 494.3],
      [1651.7, 491.3],
      [1654.1, 488.3],
      [1656.4, 485.2],
      [1658.8, 482],
      [1660.8, 479.4],
      [1662.8, 476.7],
      [1664.7, 474],
      [1666.7, 471.2],
      [1668.6, 468.5],
    ] as Point[],
    inner: [
      [1595.8, 553.1],
      [1598.3, 550.6],
      [1600.8, 548],
      [1603.3, 545.5],
      [1605.9, 543],
      [1608.2, 540.3],
      [1610.8, 537.8],
      [1613.2, 535.4],
      [1615.7, 532.8],
      [1618.6, 529.9],
      [1621.2, 527.3],
      [1623.8, 524.6],
      [1626.5, 522],
      [1629.2, 519.2],
      [1631.7, 516.5],
      [1634.4, 513.7],
      [1637.1, 510.8],
      [1639.8, 507.9],
      [1642.4, 505],
      [1644.5, 502.7],
      [1646.6, 500.3],
      [1648.6, 497.9],
      [1650.6, 495.5],
      [1653.1, 492.5],
      [1655.5, 489.3],
      [1657.9, 486.3],
      [1660.2, 483.1],
      [1662.2, 480.5],
      [1664.2, 477.8],
      [1666.2, 475],
      [1668.2, 472.3],
      [1670.1, 469.6],
    ] as Point[],
  },
  // Paved, chevron-painted nose between the north-east arm and the bypass,
  // from the point where the two pavements part. The first point is the tip.
  gore: [
    [1669.3, 483.4],
    [1666.8, 486.9],
    [1663.3, 491.8],
    [1659.7, 496.6],
    [1656.1, 501.5],
    [1652.5, 506.3],
    [1648.7, 511.1],
    [1646.8, 513.4],
    [1649, 515],
    [1652, 515.2],
    [1654.2, 513.4],
    [1655.6, 509.6],
    [1658.1, 503.9],
    [1660.9, 498.4],
    [1663.8, 493.1],
    [1666.7, 487.8],
  ] as Point[],
  // The painted line across the foot of the nose.
  goreBase: [
    [1646.8, 513.4],
    [1649, 515],
    [1652, 515.2],
    [1654.2, 513.4],
  ] as Point[],
  // Raised islands: the large triangle and the splitter, their kerbs on the
  // road edges of the GSI vector map. The painted line stands just outside,
  // with asphalt under them so no sliver of grass or gap shows.
  islands: [
    [
      [1648.2, 517.4],
      [1649.4, 518.1],
      [1650, 519],
      [1650.4, 520.7],
      [1650.2, 522.6],
      [1644.7, 539.6],
      [1642, 549.4],
      [1639.5, 554.6],
      [1638.8, 555.3],
      [1638, 555.3],
      [1637.6, 554.9],
      [1636.5, 550.5],
      [1634.6, 547],
      [1628.6, 540.2],
      [1628, 538.9],
      [1628.1, 536.1],
      [1630.2, 533],
      [1635.2, 527.9],
      [1645.2, 518.2],
      [1646.7, 517.5],
    ],
    [
      [1626.6, 551.1],
      [1626.9, 563.7],
      [1625.8, 570.9],
      [1626.3, 571.7],
      [1626.9, 571.8],
      [1630.5, 567.1],
      [1631.8, 564.8],
      [1632.3, 556.7],
      [1631.8, 554.4],
      [1628.4, 549.5],
      [1627, 549.4],
    ],
  ] as Point[][],
  // Asphalt only: the ground between the roads around those islands.
  fill: [
    // The band round the gravel island: outside, then back along its kerb.
    [
      [1611, 544.7],
      [1621, 547.7],
      [1623, 555.7],
      [1622.5, 565.7],
      [1615, 576.7],
      [1609, 575.7],
      [1617.6, 568.7],
      [1620.4, 565.5],
      [1620.5, 561.6],
      [1619, 557.8],
      [1615.5, 555.6],
      [1612.4, 555.3],
      [1608.7, 556.5],
      [1603.5, 559.9],
      northAt(36, 7),
      northAt(36, 5.8),
      northAt(15, 5.8),
    ],
    [
      [1649, 506.7],
      [1637, 520.7],
      [1628, 528.7],
      [1624, 534.7],
      [1627, 540.7],
      [1633, 547.7],
      [1636, 555.7],
      [1639.5, 558.7],
      [1643, 555.7],
      [1646.6, 547.7],
      [1649.8, 538.7],
      [1652.7, 529.7],
      [1655.6, 523.5],
      [1658.6, 515],
      [1653, 509.7],
    ],
    [
      [1621, 541.7],
      [1627, 545.7],
      [1633, 549.7],
      [1637, 554.7],
      [1640, 559.7],
      [1637, 566.7],
      [1632, 572.7],
      [1625, 576.7],
      [1621, 575.7],
      [1624, 566.7],
      [1624, 555.7],
      [1620, 545.7],
    ],
  ] as Point[][],
  // Paint inside the junction, as [metres down the approach, metres towards
  // the hill] for northAt. Shapes from the street photos, placed by the road
  // edges of the GSI vector map and kept clear of the lanes.
  //
  // Hatched wedge between the two streams: its point towards the bridge,
  // straight beside the northbound lane, curved towards the turning traffic.
  // It points out along the centre line of the north-east arm.
  wedge: [
    [-0.6, -0.4],
    [-4, -1.5],
    [-9, -2.1],
    [-15, -2.05],
    [-19, -1.75],
    [-15, -1.25],
    [-10, -0.7],
    [-6, -0.1],
    [-3, 0.4],
  ] as [number, number][],
  // Lake-side edge line, from the end of the bridge's to the ring's.
  lake: [
    [12, -3.25],
    [6, -3.9],
    [0, -4.7],
    [-7, -5.4],
    [-15, -5.35],
  ] as [number, number][],
  // The one edge line round the nose of the gravel island, from the end of the
  // bridge's to the ring leg's.
  corner: [
    [14.7, 6.45],
    [10.5, 8.45],
    [8.9, 11.75],
    [7.9, 15.25],
    [8.9, 16.75],
    [10.5, 19.65],
    [13.2, 22.4],
  ] as [number, number][],
  // The line along the large island: from the north-east arm's edge round its
  // nose. Its south-west side follows the island's kerb.
  nose: [
    [-15, 2.6],
    [-9, 4.4],
  ] as [number, number][],
  // Metres of the bypass, by map z, hatched along its right-hand side.
  strip: [520, 555],
  // Signs on the island noses: face, position, heading of the drivers it faces.
  signs: [
    ["oneWay", [1634, 533.3], [0.9, 0.45]],
    ["oneWay", [1628.8, 552.7], [0.9, 0.45]],
    ["noEntry", [1615.5, 558.2], [0.1, 1]],
  ] as ["oneWay" | "noEntry", Point, Point][],
};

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
    {
      lean: 0.8,
      outline: [
        [8.5, 12],
        [18, 11.8],
        [18.1, 14.2],
        [17, 15.4],
        [10, 15.4],
      ],
    },
    // The island beside the centre line, pointed at both ends.
    {
      edge: 7,
      lean: 0.8,
      outline: [
        [-66, 2.95],
        [-59, 3],
        [-54, 3.1],
        [-50, 3.2],
        [-46, 3.1],
        [-41, 2.4],
        [-35, 1.65],
        [-41, 1.75],
        [-50, 2.1],
        [-59, 2.6],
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
    [-72, 3],
    [-60, 2.6],
    [-45, 1.8],
    [-30, 1.35],
    [-16, 1.2],
  ] as Point[],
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
  northStop: 27.4,
  left: 6.1, // the line parting the left-turn lane from the other
  through: 4.4, // where southbound cars run past the island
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
const paved = chains(TRACED.pad, TRACED.northWest);
export const SOUTH = {
  ...TRACED,
  curve,
  pad: paved.points,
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

/** Metres the southbound car path keeps left of its old line, into the middle
 * of the straight-on lane past the hatched island. */
export function southSwing(
  node: { x: number; z: number },
  p: { x: number; z: number },
) {
  const [dx, dz] = [p.x - node.x, p.z - node.z],
    t = dx * SOUTH_AXES.along[0] + dz * SOUTH_AXES.along[1],
    w = dx * SOUTH_AXES.across[0] + dz * SOUTH_AXES.across[1];
  const k = T01(Math.min((t + 68) / 22, (22 - t) / 28));
  return k * Math.max(0, SOUTH.through - w);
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

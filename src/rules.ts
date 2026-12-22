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
    ...WIDE.map((d) => northAt(d, 3.6)),
    ...WIDE.map((d) => northAt(d, 3.76 + northShift(d))).reverse(),
  ],
  // The gravel island in the corner between the approach and the ring leg.
  gravel: [
    [1613.4, 554],
    [1616.4, 555.6],
    [1618.2, 560.5],
    [1616.8, 567],
    [1612.8, 573.2],
    [1606, 579],
    northAt(33, 7),
    northAt(24, 7),
    northAt(15, 7.1),
  ] as Point[],
  // Carriageway between the mouths of the four roads.
  pad: [
    [1595.4, 552.8],
    [1601.4, 547.5],
    [1613.4, 537],
    [1627.4, 522.8],
    [1632.6, 528],
    [1629, 535.8],
    [1630.2, 540.5],
    [1633, 544],
    [1635.6, 548],
    [1634.2, 552.5],
    [1628.6, 550.2],
    [1627.2, 555],
    [1620.2, 555.5],
    [1617, 551.5],
    [1608, 554.5],
    [1600.5, 558.4],
  ] as Point[],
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
    [1644.8, 515.8],
    [1646, 518.8],
    [1649.3, 519.8],
    [1651.4, 521],
    [1653.4, 515.2],
    [1655.6, 509.6],
    [1658.1, 503.9],
    [1660.9, 498.4],
    [1663.8, 493.1],
    [1666.7, 487.8],
  ] as Point[],
  // The painted line across the foot of the nose.
  goreBase: [
    [1644.8, 515.8],
    [1646, 518.8],
    [1649.3, 519.8],
    [1651.4, 521],
  ] as Point[],
  // Raised islands: the large triangle and the splitter. Their outlines stop a
  // verge short of the lines, with asphalt under them so no sliver of grass or
  // gap shows between kerb and road.
  islands: [
    [
      [1645.3, 516.2],
      [1649.3, 519.8],
      [1650.7, 520.7],
      [1647.8, 529.3],
      [1645.8, 535],
      [1643.9, 540.6],
      [1641.9, 546.2],
      [1639.8, 551.7],
      [1638.6, 554.5],
      [1637.3, 552.3],
      [1635.3, 548],
      [1633.3, 545.3],
      [1631, 543],
      [1628.4, 540.8],
      [1629, 536],
      [1633.9, 527],
      [1638.6, 522.9],
      [1643.2, 518.6],
    ],
    [
      [1628.3, 550.4],
      [1630, 551.3],
      [1631.1, 553.4],
      [1631.9, 555.7],
      [1632.3, 558.5],
      [1632.2, 562.3],
      [1631.2, 565.2],
      [1629.3, 567.8],
      [1628.1, 564.5],
      [1628, 559.8],
      [1627.8, 554],
    ],
  ] as Point[][],
  // Asphalt only: the ground between the roads around those islands.
  fill: [
    // The band round the gravel island.
    [
      [1612, 548.5],
      [1620, 552],
      [1622, 560],
      [1619.5, 570],
      [1612, 579],
      [1606, 579],
      [1612.8, 573.2],
      [1616.8, 567],
      [1618.2, 560.5],
      [1616.4, 555.6],
      [1613.4, 554],
      northAt(15, 7.1),
      northAt(24, 7),
      northAt(36, 7),
      northAt(36, 5.8),
      northAt(20, 5.8),
    ],
    [
      [1646, 511],
      [1634, 525],
      [1625, 533],
      [1621, 539],
      [1626.7, 543.5],
      [1632.6, 549.6],
      [1635.5, 558],
      [1635.2, 563.5],
      [1633, 568.7],
      [1629.5, 573.3],
      [1634.8, 568.8],
      [1639.9, 561.4],
      [1643.6, 553.2],
      [1646.8, 544.8],
      [1649.7, 536.3],
      [1652.6, 527.8],
      [1655.6, 519.3],
      [1650, 514],
    ],
    [
      [1619.3, 546],
      [1622.5, 551],
      [1624, 556.8],
      [1624, 562.8],
      [1622.6, 568.6],
      [1619.8, 573.9],
      [1621, 578.5],
      [1629.5, 573.3],
      [1634.3, 566.2],
      [1635.5, 560.6],
      [1633.9, 552.2],
      [1628.9, 545.3],
    ],
  ] as Point[][],
  // Hatched wedge inside the junction, measured off rectified street photos:
  // straight beside the through lane, curved towards the turning traffic.
  wedge: [
    northAt(18, 0),
    northAt(8, 0),
    northAt(-3, 0),
    northAt(-3, 2.3),
    northAt(3, 2.3),
    northAt(9, 1.8),
    northAt(14, 0.9),
  ] as Point[],
  // Gravel on the hill side of the approach, between its kerb and the ring.
  verge: [
    ...[34, 46, 58, 70, 82, 94, 106, 118, 130].map((d) =>
      northAt(d, 3.9 + northShift(d)),
    ),
    ...[130, 118, 106, 94, 82, 70, 58, 46, 34].map((d) => northAt(d, 12.5)),
  ] as Point[],
  // Edge line and hatched band along island kerbs; `out` picks the island side.
  bands: [
    {
      edge: [
        northAt(36, 6.25),
        northAt(24, 6.25),
        northAt(15, 6.4),
        [1612.2, 552.6],
        [1614.8, 553.4],
        [1617.8, 556.5],
        [1619.3, 560.8],
        [1617.9, 567.3],
        [1613.8, 573.9],
      ],
      out: -1,
    },
  ] as { edge: Point[]; out: number }[],
  // Dashed guide lines: start, control and end of each curve.
  guides: [
    // The two sides of the right turn into the slip, swung wide as painted.
    [northAt(13, 2.7), northAt(-4, 3.5), [1629.8, 545.4]],
    [northAt(16, 5.4), northAt(2, 7), [1627, 549.6]],
    // Left from the ring leg onto the bridge.
    [[1619, 556], [1611, 549], northAt(23, 6.2)],
    // The main road carried across the mouths: its edge and its centre.
    [northAt(13, 6.2), [1618.5, 546], [1629.7, 531.1]],
    [northAt(23, 3), northAt(2, 3.1), [1626.5, 529.8]],
  ] as Point[][],
  lines: [
    [
      [1595.9, 553.8],
      [1601.7, 547.9],
      [1613.7, 537.4],
      [1627.9, 522.8],
    ],
    [northAt(23, 6.3), northAt(13, 6.3), [1617, 553.5], [1620.4, 555.2]],
  ] as Point[][],
  // Metres of the bypass, by map z, hatched along its right-hand side.
  strip: [524, 559],
  // Signs on the island noses: face, position, heading of the drivers it faces.
  signs: [
    ["oneWay", [1631, 537.6], [0.9, 0.45]],
    ["oneWay", [1629.3, 552], [0.9, 0.45]],
    ["noEntry", [1616, 558], [0.1, 1]],
  ] as ["oneWay" | "noEntry", Point, Point][],
};

// The south junction, in metres along (towards the south-west) and across
// (towards the south-east) from its node.
export const SOUTH_AXES = { along: [-0.565, 0.825], across: [0.825, 0.565] };
export const SOUTH = {
  // The long edge to the north-west first, then the one to the south-east.
  pad: [
    [-72, -1.8],
    [-62, -3.5],
    [-55, -4.9],
    [-45, -7.6],
    [-36, -9.2],
    [-22, -9.8],
    [-12, -8.3],
    [-5, -7.4],
    [8, -7.6],
    [18, -6],
    [27, -3.7],
    [27, 3.7],
    [18, 5],
    [6, 9.5],
    [0, 11],
    [-20, 11.4],
    [-28, 8],
    [-40, 3.7],
    // Across the far end; the bridge runs about 1.5 degrees off `along`.
    [-72, 1.9],
  ] as Point[],
  northWest: 11, // points of the outline on the north-west edge
  hatches: [
    // The long zone on the north-west side of the bridge approach, from the
    // GSI aerial photo. Trees hide parts of it; good to a few metres.
    [
      [-69, -1.6],
      [-55, -4.4],
      [-45, -7.1],
      [-36, -8.7],
      [-22, -9.3],
      [-16, -8.5],
      [-18, -3.1],
      [-45, -2.3],
    ],
    [
      [-5, -6.4],
      [1, -3.8],
      [18, -3.8],
      [19, -4.6],
      [8, -7],
    ],
    [
      [-27, 7.4],
      [-20, 10.8],
      [4, 9.8],
      [6, 8.3],
      [-9, 4.2],
      [-22, 4.2],
    ],
  ] as Point[][],
  stopLine: -16, // across the southbound lane
  sideStop: [-18, 24], // along the ring from the node, south-east and north
  crossing: 22,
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

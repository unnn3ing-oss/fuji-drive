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
    [1600.5, 564.2],
    [1605.7, 560.8],
    [1609.4, 559.6],
    [1612.5, 559.9],
    [1616, 562.1],
    [1617.5, 565.9],
    [1617.4, 569.8],
    [1614.6, 573],
    [1610.2, 577.4],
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
    [1629, 535.8],
    [1625, 541],
    [1626, 546],
    [1631, 552],
    [1627, 553],
    [1623.5, 553.8],
    [1622, 556],
    [1617, 556],
    [1608, 554.5],
    [1600.5, 558.4],
  ] as Point[],
  // The walk along the lake from the end of the bridge's: its outer edge is
  // the road edge of the GSI vector map, its width the bridge walk's. Near the
  // node it stands further out, clear of the ring's edge line (the game's ring
  // runs lakeward of the survey there).
  walk: {
    outer: [
      [1594.5, 551.8],
      [1597.1, 549.4],
      [1599.7, 546.9],
      [1602.3, 544.5],
      [1604.9, 542],
      [1607.5, 539.6],
      [1610.1, 537.1],
      [1612.2, 534.4],
      [1614.4, 531.5],
      [1617.3, 528.6],
      [1620, 526.1],
      [1622.9, 523.7],
      [1625.8, 521.3],
      [1628.4, 518.5],
      [1631, 515.8],
      [1633.6, 512.9],
      [1636.3, 510],
      [1638.9, 507.1],
      [1641.5, 504.2],
      [1643.5, 501.8],
      [1645.5, 499.4],
      [1647.5, 497],
      [1649.5, 494.6],
      [1651.9, 491.5],
      [1654.3, 488.4],
      [1656.6, 485.3],
      [1659, 482.2],
      [1660.9, 479.5],
      [1662.9, 476.8],
      [1664.8, 474],
      [1666.8, 471.3],
      [1668.7, 468.6],
    ] as Point[],
    inner: [
      [1595.8, 553.1],
      [1598.4, 550.6],
      [1601, 548.2],
      [1603.6, 545.7],
      [1606.2, 543.3],
      [1608.8, 540.8],
      [1611.4, 538.4],
      [1613.5, 535.7],
      [1615.7, 532.8],
      [1618.6, 529.9],
      [1621.3, 527.4],
      [1624.2, 525],
      [1627.1, 522.6],
      [1629.7, 519.8],
      [1632.3, 517.1],
      [1634.9, 514.2],
      [1637.5, 511.3],
      [1640.2, 508.3],
      [1642.8, 505.4],
      [1644.8, 503],
      [1646.8, 500.5],
      [1648.9, 498.1],
      [1650.9, 495.7],
      [1653.3, 492.6],
      [1655.7, 489.4],
      [1658, 486.3],
      [1660.4, 483.2],
      [1662.3, 480.5],
      [1664.3, 477.8],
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
    [1644.8, 515.8],
    [1646, 518.8],
    [1648.6, 519.4],
    [1649.8, 520.4],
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
    [1648.6, 519.4],
    [1649.8, 520.4],
  ] as Point[],
  // Raised islands: the large triangle and the splitter, their kerbs on the
  // road edges of the GSI vector map. The painted line stands just outside,
  // with asphalt under them so no sliver of grass or gap shows.
  islands: [
    [
      [1643.6, 521.9],
      [1645.4, 521.8],
      [1646.9, 523.3],
      [1647.1, 527],
      [1645.8, 531],
      [1641.5, 543.9],
      [1638.9, 553.7],
      [1636.3, 559],
      [1635.2, 559.7],
      [1634.4, 559.2],
      [1633.3, 554.8],
      [1631.4, 551.3],
      [1625.5, 544.5],
      [1624.9, 543.2],
      [1625, 540.4],
      [1627.1, 537.3],
      [1632, 532.2],
      [1642.1, 522.6],
    ],
    [
      [1623.8, 553.7],
      [1625.2, 553.9],
      [1628.6, 558.7],
      [1629.1, 561],
      [1628.5, 569.1],
      [1627.3, 571.4],
      [1623.7, 576.2],
      [1623.1, 576],
      [1622.6, 575.2],
      [1623.7, 568],
      [1623.4, 555.4],
    ],
  ] as Point[][],
  // Asphalt only: the ground between the roads around those islands.
  fill: [
    // The band round the gravel island: outside, then back along its kerb.
    [
      [1608, 549],
      [1618, 552],
      [1620, 560],
      [1619.5, 570],
      [1612, 581],
      [1606, 580],
      [1614.6, 573],
      [1617.4, 569.8],
      [1617.5, 565.9],
      [1616, 562.1],
      [1612.5, 559.9],
      [1609.4, 559.6],
      [1605.7, 560.8],
      [1600.5, 564.2],
      northAt(36, 7),
      northAt(36, 5.8),
      northAt(15, 5.8),
    ],
    [
      [1646, 511],
      [1634, 525],
      [1625, 533],
      [1621, 539],
      [1624, 545],
      [1630, 552],
      [1633, 560],
      [1636.5, 563],
      [1640, 560],
      [1643.6, 552],
      [1646.8, 543],
      [1649.7, 534],
      [1652.6, 527.8],
      [1655.6, 519.3],
      [1650, 514],
    ],
    [
      [1618, 546],
      [1624, 550],
      [1630, 554],
      [1634, 559],
      [1637, 564],
      [1634, 571],
      [1629, 577],
      [1622, 581],
      [1618, 580],
      [1621, 571],
      [1621, 560],
      [1617, 550],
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
    [20.5, 7.3],
    [16.5, 9.7],
    [14, 13],
    [13, 16.5],
    [14, 18],
    [15.6, 20.9],
    [20.4, 23.35],
    [23.3, 25.1],
  ] as [number, number][],
  // The line along the large island: from the north-east arm's edge round its
  // nose. Its south-west side follows the island's kerb.
  nose: [
    [-15, 2.6],
    [-9, 4.4],
  ] as [number, number][],
  // Metres of the bypass, by map z, hatched along its right-hand side.
  strip: [524, 559],
  // Signs on the island noses: face, position, heading of the drivers it faces.
  signs: [
    ["oneWay", [1631, 537.6], [0.9, 0.45]],
    ["oneWay", [1625.8, 557], [0.9, 0.45]],
    ["noEntry", [1612.5, 562.5], [0.1, 1]],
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

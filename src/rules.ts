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

export const NORTH = {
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
    [1600.2, 558.4],
  ] as Point[],
  // Paved, chevron-painted nose between the north-east arm and the bypass.
  gore: [
    [1663.3, 492.2],
    [1657.9, 499.1],
    [1652.5, 506.3],
    [1646.8, 513.5],
    [1644.8, 515.8],
    [1646, 518.8],
    [1649.3, 519.8],
    [1652.6, 520.8],
    [1654.5, 512.4],
    [1656.9, 506.7],
    [1659.5, 501.2],
    [1662.3, 495.8],
  ] as Point[],
  // Raised islands: the large triangle, the splitter and (as open ground) the
  // wedge between the ring leg and the bridge.
  islands: [
    [
      [1629, 536],
      [1646, 518.8],
      [1649.3, 519.8],
      [1645, 534],
      [1640.5, 550],
      [1639, 554],
      [1637.4, 550.5],
      [1635.6, 546.4],
      [1633, 543],
      [1630.3, 539.8],
    ],
    [
      [1628.6, 550.2],
      [1630.8, 553.6],
      [1632, 558.5],
      [1631.4, 564.5],
      [1629.2, 571.5],
      [1628, 565],
      [1627.6, 556],
    ],
  ] as Point[][],
  // Hatched wedge on the centre line, pointed towards the bridge.
  wedge: [
    [1608.6, 546.4],
    [1616.8, 537.9],
    [1619, 539],
  ] as Point[],
  // Dashed turn guides: start, control and end of each curve.
  guides: [
    [
      [1616, 542.8],
      [1622, 540.2],
      [1629.8, 545.4],
    ],
    [
      [1612.5, 546.6],
      [1620, 544.4],
      [1627, 549.6],
    ],
  ] as Point[][],
  lines: [
    [
      [1595.7, 553.2],
      [1601.7, 547.9],
      [1613.7, 537.4],
      [1627.9, 522.8],
    ],
    [
      [1600.1, 557.9],
      [1608, 554],
      [1617.2, 551],
      [1620.4, 555.2],
    ],
  ] as Point[][],
  // Metres of the bypass, by map z, hatched along its right-hand side.
  strip: [524, 559],
  // Signs on the island noses: face, position, heading of the drivers it faces.
  signs: [
    ["oneWay", [1631, 537.6], [0.9, 0.45]],
    ["oneWay", [1629.3, 552], [0.9, 0.45]],
    ["noEntry", [1618.8, 555.2], [0.1, 1]],
  ] as ["oneWay" | "noEntry", Point, Point][],
};

// The south junction, in metres along (towards the south-west) and across
// (towards the south-east) from its node.
export const SOUTH_AXES = { along: [-0.565, 0.825], across: [0.825, 0.565] };
export const SOUTH = {
  pad: [
    [-40, -3.7],
    [-32, -7],
    [-5, -7.2],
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
  ] as Point[],
  hatches: [
    [
      [-40, -3.9],
      [-35, -6],
      [-28, -6.5],
      [-24, -3.9],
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

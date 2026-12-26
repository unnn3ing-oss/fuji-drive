// Portals of every tunnel on the route, from OpenStreetMap, in ring order.
// tools/elevation.py keeps the same list, to run the road through them.
export const TUNNELS: [number, number][][] = [
  [
    [-2691, 1012],
    [-2471, 957],
  ],
  [
    [-2346, 865],
    [-2018, 763],
  ],
  [
    [-1582, 773],
    [-1553, 811],
  ],
  [
    [500, -293],
    [673, -361],
  ], // Nagasaki tunnel
  [
    [1540, 771],
    [1511, 727],
  ],
  [
    [2037, 1482],
    [2016, 1518],
  ],
];
// The 追坂 tunnel on Route 137 is not on the ring: src/oisaka.ts builds it from
// road-data/oisaka.json, with its own measured heights.

import {
  crossfalls,
  interpolateSlope,
  rise,
  type Crossfall,
} from "./crossfall";
// Road geometry that does not depend on rendering, so Node can test it.
import * as T from "three/webgpu";
import {
  legacyCrossSection,
  northApproach,
  legacySections,
  LEGACY_HALF_WIDTH,
  ROUTE137_NORTH,
  sectionAt,
  type RoadSection,
  type CrossSection,
} from "./crosssection";
import type { Survey } from "./survey";

// Metres above sea level, from the GSI elevation tiles.
export const LAKE = 830.5;
export const WATER_Y = -0.36;

export type Path = {
  id: string;
  pts: T.Vector3[];
  side: T.Vector3[];
  closed: boolean;
  stations: number[]; // cumulative plan metres at each point
  lengthM: number; // includes closing segment if closed
  sections: RoadSection[];
  slopes?: Crossfall[];
  northStation?: number; // Route 137, north bridge junction
  /** Points whose width the player changed (roadedits.ts), and the sections
   * as they were before. */
  edited?: Map<number, { left: number; right: number }>;
  unedited?: RoadSection[];
  survey?: Survey; // stretches laid out from the road scan
  /** The ring only: see `ringPoints` in elevation.ts. */
  beat?: number[];
  rejoin?: number;
  /** The ring as it ran before it was realigned (elevation.ts). */
  before?: T.Vector3[];
};

export const flat = (a: T.Vector3, b: T.Vector3) =>
  Math.hypot(a.x - b.x, a.z - b.z);

export function makePath(id: string, pts: T.Vector3[], closed = false): Path {
  const n = pts.length;
  const side = pts.map((_, i) => {
    const a = pts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)],
      b = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    return b
      .clone()
      .sub(a)
      .setY(0)
      .normalize()
      .applyAxisAngle(new T.Vector3(0, 1, 0), Math.PI / 2);
  });
  const stations = pts.map(() => 0);
  for (let i = 1; i < n; i++) {
    stations[i] = stations[i - 1] + flat(pts[i - 1], pts[i]);
  }
  const lengthM =
    (stations.at(-1) ?? 0) + (closed && n > 1 ? flat(pts[n - 1], pts[0]) : 0);
  const path: Path = {
    id,
    pts,
    side,
    closed,
    stations,
    lengthM,
    sections: legacySections(id, lengthM),
  };
  if (["bridge", "stub-south", "slip-south", "bypass"].includes(id))
    path.slopes = crossfalls(path);
  return path;
}

/**
 * Lay the bridge deck, already lifted to the scanned heights, just over the
 * roads it meets. Returns the distance along it and that of its abutments.
 */
export function raiseDeck(pts: T.Vector3[], abutments: number[][]) {
  const s = [0];
  for (let i = 1; i < pts.length; i++)
    s.push(s[i - 1] + flat(pts[i - 1], pts[i]));
  const at = abutments.map(([x, z]) => {
    let best = 0;
    const p = new T.Vector3(x, 0, z);
    pts.forEach((v, i) => {
      if (flat(v, p) < flat(pts[best], p)) best = i;
    });
    return s[best];
  });
  for (const p of pts) p.y += 0.012;
  return { s, at };
}

/** Nearest road point by map position; height only breaks ties. */
export function nearestRoad(p: T.Vector3, paths: Path[]) {
  let path = paths[0],
    index = 0,
    distance = Infinity,
    score = Infinity;
  let approach: Path | undefined,
    row = 0,
    best = Infinity;
  for (const candidate of paths)
    candidate.pts.forEach((v, i) => {
      const d = flat(v, p),
        value = d + Math.abs(v.y + 0.65 - p.y) * 0.5;
      if (candidate.northStation !== undefined && value < best) {
        approach = candidate;
        row = i;
        best = value;
      }
      if (value < score) {
        score = value;
        distance = d;
        path = candidate;
        index = i;
      }
    });
  // The mapped bypass starts inside the divided approach. Keep the ring's
  // lane identity until the car actually leaves the marked lanes.
  if (path.id === "bypass" && approach && best < 8) {
    const section = sectionAtPoint(approach, row);
    const w = p.clone().sub(approach.pts[row]).dot(approach.side[row]);
    if (section.lanes.length === 3 && laneAtOffset(section, w)) {
      path = approach;
      index = row;
      distance = flat(path.pts[row], p);
    }
  }
  const across = p.clone().sub(path.pts[index]).dot(path.side[index]);
  return {
    path,
    index,
    distance,
    lane: laneAtOffset(sectionAtPoint(path, index), across),
  };
}

export function tolerance(p: T.Vector3, junctions: T.Vector3[]) {
  return junctions.some((j) => flat(j, p) <= 20) ? 18 : 8;
}

/** Deck height under p, or undefined where p is not on the bridge. */
export function deckAt(p: T.Vector3, bridge: Path) {
  let i = 0;
  bridge.pts.forEach((v, k) => {
    if (flat(v, p) < flat(bridge.pts[i], p)) i = k;
  });
  const q = bridge.pts[i];
  const across =
    (p.x - q.x) * bridge.side[i].x + (p.z - q.z) * bridge.side[i].z;
  const edge = Math.abs(roadEdge(bridge, i, across < 0 ? -1 : 1, true));
  return flat(p, q) < Math.max(7, edge + 1.3) && Math.abs(across) < edge + 0.1
    ? q.y + rise(bridge.slopes?.[i], across)
    : undefined;
}

/** Whether a roadside post at p stands clear of every carriageway. */
export function clearOfRoads(p: T.Vector3, paths: Path[], margin = 4.2) {
  return paths.every((path) => path.pts.every((q) => flat(q, p) >= margin));
}

/** Guard rail pieces at a lateral offset, left open where roads meet. */
export function railSegments(
  bridge: Path,
  offset: number | ((i: number) => number),
  others: Path[],
  junctions: T.Vector3[],
  radii: number[] = [],
) {
  const out: [T.Vector3, T.Vector3][] = [];
  const at = (i: number) =>
    roadPoint(bridge, i, typeof offset === "number" ? offset : offset(i));
  for (let i = 0; i < bridge.pts.length - 1; i++) {
    const a = at(i),
      b = at(i + 1);
    const open = [a, b].some(
      (p) =>
        junctions.some((j, k) => flat(j, p) < (radii[k] ?? 16)) ||
        others.some((o) =>
          o.pts.some((q) => flat(q, p) < 4 && Math.abs(q.y - p.y) < 1.5),
        ),
    );
    if (!open) out.push([a, b]);
  }
  return out;
}

export const STOP_LINE = 12; // metres before the junction node

/** Cross section at a plan-distance station, including the closed-ring seam. */
export function crossSectionAt(path: Path, s: number) {
  const row = sectionAt(path.sections, s, path.closed);
  if (!row) return undefined;
  const base = row.crossSection;
  const section =
    path.northStation === undefined || row.surveyed
      ? base
      : northApproach(base, northDistance(path, s));
  if (!path.slopes) return section;
  if (path.closed && (s < 0 || s >= path.lengthM))
    s = ((s % path.lengthM) + path.lengthM) % path.lengthM;
  let lo = 0,
    hi = path.stations.length;
  while (hi - lo > 1) {
    const mid = (hi + lo) >> 1;
    if (path.stations[mid] <= s) lo = mid;
    else hi = mid;
  }
  const start = path.stations[lo],
    end = path.stations[hi] ?? path.lengthM;
  const slope =
    s === start
      ? path.slopes[lo]
      : interpolateSlope(
          path.slopes[lo],
          path.slopes[hi] ?? path.slopes[0],
          (s - start) / (end - start || 1),
        );
  return { ...section, ...slope };
}

export function northDistance(
  path: Pick<Path, "northStation" | "lengthM">,
  s: number,
) {
  const n = path.lengthM;
  return (((path.northStation! - s) % n) + n) % n;
}

export function laneAtOffset(section: CrossSection, w: number) {
  let left = laneLeftEdge(section);
  for (const lane of section.lanes) {
    const right = left - lane.widthM;
    if (w <= left && w > right) return lane;
    left = right;
  }
}

/** Cross section supplying a sampled road row. */
export function sectionAtPoint(path: Path, i: number): CrossSection {
  const section = crossSectionAt(path, path.stations[i]);
  if (!section)
    throw new Error("Missing cross section: " + path.id + " at " + i);
  return section;
}

/** Metres along the north-east arm at which Route 137 is two lanes again. */
export const ROUTE_WIDTH_END = ROUTE137_NORTH.wideToM + ROUTE137_NORTH.taperM;

/** How far the player moved the kerb of a side (1 left, -1 right) outwards at
 * point i, for what stands beside it to move as far. */
export function edgeShift(
  path: Pick<Path, "pts"> & Partial<Pick<Path, "edited">>,
  i: number,
  side: number,
) {
  if (!path.edited) return 0;
  const n = path.pts.length,
    w = path.edited.get(((i % n) + n) % n);
  return w ? (side > 0 ? w.left : w.right) - LEGACY_HALF_WIDTH : 0;
}

/** Signed extent of the base pavement or bridge deck with sidewalks. */
export function roadEdge(
  path: Path,
  i: number,
  side: number,
  includeWalk = false,
) {
  const section = sectionAtPoint(path, i);
  const left = side > 0;
  let width = left ? section.pavedLeftM : section.pavedRightM;
  if (includeWalk)
    for (const element of left ? section.leftSide : section.rightSide)
      if (element.type === "sidewalk") width += element.widthM;
  return side * width;
}

/** Leftmost driving lane in the requested direction, in path coordinates. */
export function laneCenter(
  section: CrossSection,
  direction: number,
  laneId?: string,
): number | undefined {
  let edge = laneLeftEdge(section);
  let center: number | undefined;
  for (const lane of section.lanes) {
    if (
      (!laneId || lane.id === laneId) &&
      (lane.type === "driving" || lane.type === "shared") &&
      (lane.direction === "both" ||
        lane.direction === (direction > 0 ? "forward" : "backward"))
    ) {
      center = edge - lane.widthM / 2;
      if (direction > 0) break;
    }
    edge -= lane.widthM;
  }
  return center;
}

function laneLeftEdge(section: CrossSection) {
  return (
    section.pavedLeftM -
    section.leftSide
      .filter((e) => e.type === "shoulder" || e.type === "paved-margin")
      .reduce((sum, e) => sum + e.widthM, 0)
  );
}

/** Boundary of opposing driving lanes, or the first same-direction divider. */
export function laneDividerAt(path: Path, i: number): number | undefined {
  const section = sectionAtPoint(path, i);
  let edge = laneLeftEdge(section),
    first: number | undefined;
  for (let j = 0; j < section.lanes.length - 1; j++) {
    const a = section.lanes[j],
      b = section.lanes[j + 1];
    edge -= a.widthM;
    if (a.type !== "driving" || b.type !== "driving") continue;
    if (a.direction !== b.direction) return edge;
    first ??= edge;
  }
  return first;
}

export function laneAtPoint(
  path: Pick<Path, "pts" | "side"> & Partial<Path>,
  i: number,
  direction: number,
  laneId?: string,
) {
  const section =
    path.sections && path.stations
      ? crossSectionAt(path as Path, path.stations[i])
      : undefined;
  return section ? laneCenter(section, direction, laneId) : undefined;
}

/** Position on the transverse row shared by paint, asphalt and physics. */
export function roadPoint(
  path: Pick<Path, "pts" | "side"> & Partial<Path>,
  i: number,
  offset: number,
) {
  const p = path.pts[i].clone().addScaledVector(path.side[i], offset);
  const slope =
    path.slopes?.[i] ??
    (path.sections && path.stations
      ? sectionAt(path.sections, path.stations[i], path.closed)?.crossSection
      : undefined);
  p.y += rise(slope, offset);
  return p;
}

// Keep the original nine transverse pavement samples (including the centre)
// so rendering and physics use identical triangles across every road row.
const PAVEMENT_OFFSETS = [-3.7, -2.55, -1.7, -0.85, 0, 0.85, 1.7, 2.55, 3.7];

export function pavementOffsets(path: Path, i: number) {
  // Route 137 has its own overlapping strip for both mesh and collider.
  const section = sectionAt(
    path.sections,
    path.stations[i],
    path.closed,
  )!.crossSection;
  return PAVEMENT_OFFSETS.map(
    (w) => (w * (w < 0 ? section.pavedRightM : section.pavedLeftM)) / 3.7,
  );
}

/** Legacy scalar widths for consumers of the symmetric base paving. */
export const HALF: Record<string, number> = {
  "slip-south": legacyCrossSection("slip-south").pavedLeftM,
  lakeside: legacyCrossSection("lakeside").pavedLeftM,
};
export const half = (
  path: Pick<Path, "id"> & Partial<Pick<Path, "sections">>,
) =>
  path.sections?.[0]?.crossSection.pavedLeftM ??
  HALF[path.id] ??
  legacyCrossSection(path.id).pavedLeftM;

/** Distance in plan from p to the centreline, between points included. */
export function offLine(p: T.Vector3, path: Path) {
  const { pts, closed } = path,
    n = pts.length;
  let best = Infinity;
  for (let i = 0; i < n - (closed ? 0 : 1); i++) {
    const a = pts[i],
      b = pts[(i + 1) % n];
    if (Math.abs(a.x - p.x) > best + 40 || Math.abs(a.z - p.z) > best + 40)
      continue;
    const u = b.x - a.x,
      v = b.z - a.z;
    const t = Math.min(
      1,
      Math.max(0, ((p.x - a.x) * u + (p.z - a.z) * v) / (u * u + v * v || 1)),
    );
    best = Math.min(best, Math.hypot(p.x - a.x - u * t, p.z - a.z - v * t));
  }
  return best;
}

export function inPolygon(x: number, z: number, polygon: number[][]) {
  let odd = false;
  polygon.forEach(([a, b], i) => {
    const [c, d] = polygon[(i + 1) % polygon.length];
    if (b > z !== d > z && x < ((c - a) * (z - b)) / (d - b) + a) odd = !odd;
  });
  return odd;
}

/** Whether p lies on the carriageway of a road other than its own. */
export function onOtherRoad(p: T.Vector3, own: Path, paths: Path[]) {
  return paths.some((path) => {
    if (path === own) return false;
    // Most paths have a single symmetric base section. Only sectioned or
    // asymmetric paths need the more detailed lateral-width query.
    const base = path.sections[0]?.crossSection;
    if (path.sections.length === 1 && base.pavedLeftM === base.pavedRightM)
      return offLine(p, path) < base.pavedLeftM - 0.05;
    if (!surfaces.has(path)) surfaces.set(path, roadway([path]));
    return surfaces.get(path)!(p.x, p.z, -0.05);
  });
}
const surfaces = new WeakMap<Path, ReturnType<typeof roadway>>();

/** Direction of travel at point i of a path, in plan. */
export function headingAt(path: Path, i: number, direction: number) {
  const { pts, closed } = path,
    n = pts.length;
  const at = (k: number) =>
    pts[closed ? (k + n) % n : Math.min(n - 1, Math.max(0, k))];
  return at(i + direction)
    .clone()
    .sub(at(i - direction))
    .setY(0)
    .normalize();
}

/**
 * Whether a place is on a carriageway or a junction surface, or within
 * `margin` of one. Built once, then quick to ask.
 */
export function roadway(paths: Path[], areas: number[][][] = [], size = 16) {
  type Piece = {
    a: T.Vector3;
    b: T.Vector3;
    aLeft: number;
    bLeft: number;
    aRight: number;
    bRight: number;
  };
  const cells = new Map<string, Piece[]>();
  const put = (piece: Piece) => {
    const { a, b } = piece;
    const i = Math.floor((a.x + b.x) / 2 / size),
      j = Math.floor((a.z + b.z) / 2 / size);
    for (let u = i - 1; u <= i + 1; u++)
      for (let v = j - 1; v <= j + 1; v++) {
        if (!cells.has(u + "," + v)) cells.set(u + "," + v, []);
        cells.get(u + "," + v)!.push(piece);
      }
  };
  for (const path of paths) {
    const n = path.pts.length;
    for (let i = 0; i < n - (path.closed ? 0 : 1); i++) {
      const next = (i + 1) % n;
      put({
        a: path.pts[i],
        b: path.pts[next],
        aLeft: roadEdge(path, i, 1),
        bLeft: roadEdge(path, next, 1),
        aRight: -roadEdge(path, i, -1),
        bRight: -roadEdge(path, next, -1),
      });
    }
  }
  // The outline of a junction surface, as lines without width.
  const edges = areas.map((o) =>
    o.map(([x, z], i): [T.Vector3, T.Vector3] => {
      const [u, v] = o[(i + 1) % o.length];
      return [new T.Vector3(x, 0, z), new T.Vector3(u, 0, v)];
    }),
  );
  // The bounds of each outline: most places asked about are far from all.
  const bounds = areas.map((o) => {
    const box = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
    for (const [x, z] of o) {
      box.x0 = Math.min(box.x0, x);
      box.x1 = Math.max(box.x1, x);
      box.z0 = Math.min(box.z0, z);
      box.z1 = Math.max(box.z1, z);
    }
    return box;
  });
  const beyond = (x: number, z: number, k: number, margin: number) => {
    const { x0, x1, z0, z1 } = bounds[k],
      m = Math.max(0, margin);
    return x < x0 - m || x > x1 + m || z < z0 - m || z > z1 + m;
  };
  const from = (x: number, z: number, a: T.Vector3, b: T.Vector3) => {
    const u = b.x - a.x,
      v = b.z - a.z;
    const t = Math.min(
      1,
      Math.max(0, ((x - a.x) * u + (z - a.z) * v) / (u * u + v * v || 1)),
    );
    return Math.hypot(x - a.x - u * t, z - a.z - v * t);
  };
  const onPiece = (x: number, z: number, piece: Piece, margin: number) => {
    const { a, b, aLeft, bLeft, aRight, bRight } = piece;
    const u = b.x - a.x,
      v = b.z - a.z;
    const t = T.MathUtils.clamp(
      ((x - a.x) * u + (z - a.z) * v) / (u * u + v * v || 1),
      0,
      1,
    );
    const left = (x - a.x) * v - (z - a.z) * u >= 0;
    const width = left
      ? T.MathUtils.lerp(aLeft, bLeft, t)
      : T.MathUtils.lerp(aRight, bRight, t);
    return Math.hypot(x - a.x - u * t, z - a.z - v * t) < width + margin;
  };
  return (x: number, z: number, margin = 0) =>
    (cells.get(Math.floor(x / size) + "," + Math.floor(z / size)) ?? []).some(
      (piece) => onPiece(x, z, piece, margin),
    ) ||
    areas.some(
      (o, k) =>
        !beyond(x, z, k, margin) &&
        (inPolygon(x, z, o) ||
          (margin > 0 && edges[k].some(([a, b]) => from(x, z, a, b) < margin))),
    );
}

/**
 * Japanese placement: stop line before the junction, square to the road; signal
 * head on the far side over the approaching lane; pole on the near verge of
 * that far side, never within 4.3 m of a lane-carrying centreline.
 */
export function signalSite(
  from: T.Vector3, // road centreline at the stop line
  junction: T.Vector3,
  paths: Path[],
  heading?: T.Vector3, // direction of travel there
  paved: (x: number, z: number) => boolean = () => false,
) {
  const dir = (heading ?? junction.clone().sub(from)).clone();
  dir.setY(0).normalize();
  const left = dir.clone().applyAxisAngle(new T.Vector3(0, 1, 0), Math.PI / 2);
  const stop = from.clone().addScaledVector(left, 1.62);
  const headAt = (beyond: number) =>
    junction.clone().addScaledVector(dir, beyond).addScaledVector(left, 1.62);
  const onRoad = (p: T.Vector3) => paths.some((path) => offLine(p, path) < 4.5);
  const beyonds = [];
  for (let b = STOP_LINE; b >= 4; b--) if (onRoad(headAt(b))) beyonds.push(b);
  if (!beyonds.length) beyonds.push(4);
  const clear = (p: T.Vector3) =>
    !paved(p.x, p.z) && paths.every((path) => offLine(p, path) >= 4.3);
  // Verge on the driver's left first, then the right.
  for (const sign of [1, -1])
    for (const beyond of beyonds) {
      const head = headAt(beyond);
      for (let arm = 3; arm <= 14; arm += 0.5) {
        const pole = head.clone().addScaledVector(left, arm * sign);
        if (clear(pole)) return { dir, stop, head, pole, arm: arm * sign };
      }
    }
  throw new Error("no verge for a signal pole near " + junction.x.toFixed(0));
}

export type Approach = {
  from: T.Vector3; // centreline at the stop line
  node: T.Vector3;
  heading: T.Vector3;
  width: number; // of the stop line
  across: number; // its centre, towards the driver's left
  onBridge: boolean; // runs on the crossing phase, against the main road
};

/** Every approach that stops at a signal: the north junction and the ring. */
export function signalApproaches(
  ring: Path,
  bridge: Path,
  north: T.Vector3,
  at: number, // ring point of the north junction
  stops: { northEast: number; leg: number; bridge: number },
  signals: { index: number; setback: number[] }[],
): Approach[] {
  const n = ring.pts.length;
  const make = (
    path: Path,
    i: number,
    direction: number,
    node: T.Vector3,
    extra: Partial<Approach> = {},
  ): Approach => ({
    from: path.pts[path.closed ? (i + n) % n : i],
    node,
    heading: headingAt(path, i, direction),
    width: 3.1,
    across: 1.62,
    onBridge: false,
    ...extra,
  });
  const back = (metres: number) => Math.round(metres / 3);
  return [
    make(ring, at - back(stops.northEast), 1, north),
    // One way northbound, two lanes.
    make(ring, at + back(stops.leg), -1, north, {
      width: 6.4,
      across: 0,
      onBridge: true,
    }),
    // Two lanes: straight on, and the one waiting to turn right.
    make(bridge, back(stops.bridge), -1, north, { width: 0, across: 0 }),
    ...signals.flatMap(({ index, setback }) =>
      [1, -1].map((direction, k) =>
        make(
          ring,
          index - direction * back(setback[k]),
          direction,
          ring.pts[index],
        ),
      ),
    ),
  ];
}

/**
 * Girder depth along the deck: shallow at mid-span and the abutments, deep
 * over the piers, as the arched soffit appears in street photos.
 */
export function girderDepth(d: number, supports: number[]) {
  const last = supports.length - 1;
  let i = 0;
  while (i < last - 1 && d > supports[i + 1]) i++;
  const u = Math.min(
    1,
    Math.max(0, (d - supports[i]) / (supports[i + 1] - supports[i])),
  );
  const near = u < 0.5 ? i : i + 1;
  const reach = near === 0 || near === last ? 0 : (2 * u - 1) ** 2;
  return 1.3 + 2.7 * reach;
}

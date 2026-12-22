// Road geometry that does not depend on rendering, so Node can test it.
import * as T from "three/webgpu";

// Heights in metres above sea level, from the GSI elevation tiles.
export const LAKE = 830.5;
export const ABUTMENTS = [837.75, 838.42];
export const WATER_Y = -0.36;
const FLAT = 20; // level run beside each junction before the ramp starts

export type Path = {
  id: string;
  pts: T.Vector3[];
  side: T.Vector3[];
  closed: boolean;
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
  return { id, pts, side, closed };
}

/** Raise the bridge path to the measured deck heights. */
export function raiseDeck(
  pts: T.Vector3[],
  abutments: number[][],
  measured = false, // the approaches already carry surveyed heights
) {
  const s = [0];
  for (let i = 1; i < pts.length; i++)
    s.push(s[i - 1] + flat(pts[i - 1], pts[i]));
  const total = s[s.length - 1];
  const at = abutments.map(([x, z]) => {
    let best = 0;
    const p = new T.Vector3(x, 0, z);
    pts.forEach((v, i) => {
      if (flat(v, p) < flat(pts[best], p)) best = i;
    });
    return s[best];
  });
  const [north, south] = ABUTMENTS.map((h) => h - LAKE + WATER_Y);
  const ease = (t: number) => {
    const u = Math.min(1, Math.max(0, t));
    return u * u * (3 - 2 * u);
  };
  pts.forEach((p, i) => {
    const d = s[i];
    if (measured && (d < at[0] || d > at[1])) {
      p.y += 0.012;
      return;
    }
    p.y =
      0.012 +
      (d < at[0]
        ? north * ease((d - FLAT) / (at[0] - FLAT))
        : d > at[1]
          ? south * ease((total - FLAT - d) / (total - FLAT - at[1]))
          : north +
            ((south - north) * (d - at[0])) / (at[1] - at[0]) +
            CAMBER * Math.sin((Math.PI * (d - at[0])) / (at[1] - at[0])) ** 2);
  });
  return { s, at };
}

/** Nearest road point by map position; height only breaks ties. */
export function nearestRoad(p: T.Vector3, paths: Path[]) {
  let path = paths[0],
    index = 0,
    distance = Infinity,
    score = Infinity;
  for (const candidate of paths)
    candidate.pts.forEach((v, i) => {
      const d = flat(v, p),
        value = d + Math.abs(v.y + 0.65 - p.y) * 0.5;
      if (value < score) {
        score = value;
        distance = d;
        path = candidate;
        index = i;
      }
    });
  return { path, index, distance };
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
  return flat(p, q) < 7 && Math.abs(across) < 5.8 ? q.y : undefined;
}

/** Whether a roadside post at p stands clear of every carriageway. */
export function clearOfRoads(p: T.Vector3, paths: Path[], margin = 4.2) {
  return paths.every((path) => path.pts.every((q) => flat(q, p) >= margin));
}

/** Guard rail pieces at a lateral offset, left open where roads meet. */
export function railSegments(
  bridge: Path,
  offset: number,
  others: Path[],
  junctions: T.Vector3[],
  radii: number[] = [],
) {
  const out: [T.Vector3, T.Vector3][] = [];
  const at = (i: number) =>
    bridge.pts[i].clone().addScaledVector(bridge.side[i], offset);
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

/** Half width of each road's carriageway. */
export const HALF: Record<string, number> = {
  "slip-south": 2.75, // one lane
  lakeside: 2.5,
};
export const half = (path: Path) => HALF[path.id] ?? 3.7;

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
  return paths.some(
    (path) => path !== own && offLine(p, path) < half(path) - 0.05,
  );
}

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
  const cells = new Map<string, [T.Vector3, T.Vector3, number][]>();
  const put = (a: T.Vector3, b: T.Vector3, width: number) => {
    const i = Math.floor((a.x + b.x) / 2 / size),
      j = Math.floor((a.z + b.z) / 2 / size);
    for (let u = i - 1; u <= i + 1; u++)
      for (let v = j - 1; v <= j + 1; v++) {
        if (!cells.has(u + "," + v)) cells.set(u + "," + v, []);
        cells.get(u + "," + v)!.push([a, b, width]);
      }
  };
  for (const path of paths) {
    const n = path.pts.length;
    for (let i = 0; i < n - (path.closed ? 0 : 1); i++)
      put(path.pts[i], path.pts[(i + 1) % n], half(path));
  }
  // The outline of a junction surface, as lines without width.
  const edges = areas.map((o) =>
    o.map(([x, z], i): [T.Vector3, T.Vector3] => {
      const [u, v] = o[(i + 1) % o.length];
      return [new T.Vector3(x, 0, z), new T.Vector3(u, 0, v)];
    }),
  );
  const from = (x: number, z: number, a: T.Vector3, b: T.Vector3) => {
    const u = b.x - a.x,
      v = b.z - a.z;
    const t = Math.min(
      1,
      Math.max(0, ((x - a.x) * u + (z - a.z) * v) / (u * u + v * v || 1)),
    );
    return Math.hypot(x - a.x - u * t, z - a.z - v * t);
  };
  return (x: number, z: number, margin = 0) =>
    (cells.get(Math.floor(x / size) + "," + Math.floor(z / size)) ?? []).some(
      ([a, b, width]) => from(x, z, a, b) < width + margin,
    ) ||
    areas.some(
      (o, k) =>
        inPolygon(x, z, o) ||
        (margin > 0 && edges[k].some(([a, b]) => from(x, z, a, b) < margin)),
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
    make(bridge, back(stops.bridge), -1, north, { width: 6.2, across: 0 }),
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

export const CAMBER = 1.8; // crest above the straight line between abutments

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

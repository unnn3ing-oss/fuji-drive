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
) {
  const out: [T.Vector3, T.Vector3][] = [];
  const at = (i: number) =>
    bridge.pts[i].clone().addScaledVector(bridge.side[i], offset);
  for (let i = 0; i < bridge.pts.length - 1; i++) {
    const a = at(i),
      b = at(i + 1);
    const open = [a, b].some(
      (p) =>
        junctions.some((j) => flat(j, p) < 16) ||
        others.some((o) =>
          o.pts.some((q) => flat(q, p) < 4 && Math.abs(q.y - p.y) < 1.5),
        ),
    );
    if (!open) out.push([a, b]);
  }
  return out;
}

export const STOP_LINE = 12; // metres before the junction node

/**
 * Japanese placement: stop line before the junction, signal head on the far
 * side over the approaching lane, pole on the near verge of that far side.
 */
export function signalSite(
  from: T.Vector3, // road centreline STOP_LINE metres before the junction
  junction: T.Vector3,
  paths: Path[],
) {
  const dir = junction.clone().sub(from).setY(0).normalize();
  const left = dir.clone().applyAxisAngle(new T.Vector3(0, 1, 0), Math.PI / 2);
  const stop = from.clone().addScaledVector(left, 1.62);
  const headAt = (beyond: number) =>
    junction.clone().addScaledVector(dir, beyond).addScaledVector(left, 1.62);
  const onRoad = (p: T.Vector3) =>
    paths.some((path) => path.pts.some((q) => flat(q, p) < 4.5));
  let beyond = STOP_LINE;
  while (beyond > 4 && !onRoad(headAt(beyond))) beyond--;
  const head = headAt(beyond);
  let arm = 3;
  const pole = () => head.clone().addScaledVector(left, arm);
  while (
    arm < 14 &&
    paths.some((path) => path.pts.some((p) => flat(p, pole()) < 4.3))
  )
    arm += 0.5;
  return { dir, stop, head, pole: pole(), arm };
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

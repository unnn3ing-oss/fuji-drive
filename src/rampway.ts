// Lower deck of the museum interchange. Keep both surfaces at the crossing:
// queries from above the bridge must never snap down onto the ramp.
import * as T from "three/webgpu";
import { ramp, halfWidth as W, boxModel } from "./underpass";

export const start = 50,
  finish = 272;
const smooth = T.MathUtils.smoothstep;

// Blend LP to the existing surveyed verges at the fork and merge.
// Offsets estimated from the difference between their rendered sections.
export function deck(s: number, w = 0, h = 0) {
  const entry = smooth(s, 50, 62) * (1 - smooth(s, 68, 84));
  const exit = smooth(s, 242, 262) * (1 - smooth(s, 264, 272));
  return ramp(
    s,
    w,
    h +
      entry * (0.125 - 0.013 * w) +
      exit * (0.065 + 0.025 * w) -
      0.04 * (1 - smooth(s, 50, 54)),
  );
}
// The painted fork starts on the existing survey before the new deck.
// Include the shared approach only for the vehicle's off-road check.
const approach = 40;
const points = Array.from({ length: finish - approach + 1 }, (_, i) =>
  deck(approach + i),
);
export function locateRamp(x: number, z: number, includeFork = false) {
  if (x < 1870 || x > 2036 || z < 154 || z > 360) return;
  let best = 20 ** 2,
    station = 0,
    offset = 0;
  const first = includeFork ? 1 : start - approach + 1;
  for (let i = first; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    const u = b.x - a.x,
      v = b.z - a.z,
      dx = x - a.x,
      dz = z - a.z;
    if (Math.abs(dx) > 22 || Math.abs(dz) > 22) continue;
    const l = u * u + v * v,
      t = (dx * u + dz * v) / l;
    if ((i === first && t < 0) || (i === points.length - 1 && t > 1)) return;
    const f = T.MathUtils.clamp(t, 0, 1);
    const d = (dx - f * u) ** 2 + (dz - f * v) ** 2;
    if (d >= best) continue;
    best = d;
    station = approach + i - 1 + f;
    offset = (dx * v - dz * u) / Math.sqrt(l);
  }
  if (!station) return;
  return { s: station, w: offset, y: deck(station, offset).y };
}

// Keep a walking camera inside the wing walls without blocking the
// overlying route. Farther out the player can still explore the bank.
export function atRampWall(p: T.Vector3) {
  const q = locateRamp(p.x, p.z);
  return (
    q &&
    q.s >= 76 &&
    q.s <= 244 &&
    p.y < q.y + 4.6 &&
    Math.abs(Math.abs(q.w) - W) < 0.35
  );
}

export function rampFloor(p: T.Vector3, includeFork = false) {
  const q = locateRamp(p.x, p.z, includeFork);
  if (q && Math.abs(q.w) <= (q.s < start ? 1.9 : W) && p.y < q.y + 4.6)
    return q.y;
}

// Cut the shared terrain below the lane, allowing for the diagonal of a
// 3.75 m terrain cell. The walls and banks finish the edges of the cutting.
export function cutLand(x: number, z: number, y: number) {
  const q = locateRamp(x, z);
  if (!q) return y;
  const k = smooth(q.s, 51, 66) * (1 - smooth(q.s, 259, 271));
  return T.MathUtils.lerp(
    y,
    Math.min(y, q.y - 0.32 + Math.max(0, Math.abs(q.w) - 7) * 1.1),
    k,
  );
}

export function buildRamp(asphalt: T.Material) {
  const group = boxModel(deck);
  const floor = group.getObjectByName("ramp") as T.Mesh;
  floor.material = asphalt;
  const walls: { p: T.Vector3; angle: number; length: number }[] = [];
  for (const side of [-1, 1]) {
    for (let s = 76; s < 244; s += 2) {
      const a = deck(s, side * (W + 0.06), 0.44),
        b = deck(s + 2, side * (W + 0.06), 0.44);
      walls.push({
        p: a.clone().lerp(b, 0.5),
        angle: Math.atan2(b.x - a.x, b.z - a.z),
        length: a.distanceTo(b) + 0.03,
      });
    }
  }
  return { group, walls, floor: floor.geometry };
}

// Already at the correct elevation. Appending after followPaving keeps
// the interchange drape from moving this deck onto the upper carriageway.
export function withRamp(
  base: { vertices: Float32Array; triangles: Uint32Array },
  floor: T.BufferGeometry,
) {
  const pos = floor.getAttribute("position"),
    ids = floor.index!.array;
  const vertices = new Float32Array(base.vertices.length + pos.count * 3);
  vertices.set(base.vertices);
  vertices.set(pos.array, base.vertices.length);
  const triangles = new Uint32Array(base.triangles.length + ids.length);
  triangles.set(base.triangles);
  for (let i = 0; i < ids.length; i++)
    triangles[base.triangles.length + i] = ids[i] + base.vertices.length / 3;
  return { vertices, triangles };
}

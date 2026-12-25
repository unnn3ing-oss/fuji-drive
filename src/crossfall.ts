import { MathUtils } from "three/webgpu";
import type { Vector3 } from "three/webgpu";
import type { Path } from "./network";
import { JP_ROAD_STRUCTURE } from "./roadstandards";
import NORTH_FALL from "./road-data/north-crossfall.json" with { type: "json" };
import SOUTH_FALL from "./road-data/south-crossfall.json" with { type: "json" };

export type Crossfall = {
  crownPercent: number;
  superelevationPercent: number; // positive raises the left edge
};

const crown = JP_ROAD_STRUCTURE.crossSlopePercent.standardPavement.max;
// Game estimates, not surveyed cant, but for the roads at both ends of the
// bridge (measured, below). Blend out the crown before full bank.
// A 3 m row spacing is used by both the ring and the bridge.
export function crossfalls(path: Path, junctions: Vector3[] = []): Crossfall[] {
  const { pts, side, stations, lengthM, closed } = path;
  const n = pts.length;
  const row = (i: number) =>
    closed ? ((i % n) + n) % n : MathUtils.clamp(i, 0, n - 1);
  const span = Math.min(
    n,
    Math.max(1, Math.round((15 * (closed ? n : n - 1)) / (lengthM || 1))),
  );
  const curve = pts.map((p, i) => {
    if (!closed) return 0;
    const a = pts[row(i - span)],
      b = pts[row(i + span)];
    const before = p.clone().sub(a).setY(0);
    const after = b.clone().sub(p).setY(0);
    const run = (before.length() + after.length()) / 2;
    if (!run) return 0;
    // Positive curvature turns left, so the left edge must be lower.
    const k = after.normalize().sub(before.normalize()).dot(side[i]) / run;
    return -Math.sign(k) * MathUtils.smoothstep(Math.abs(k), 1 / 400, 1 / 75);
  });
  const measured = measuredFall(path);
  return pts.map((p, i) => {
    let sum = 0,
      weights = 0;
    for (let j = -2 * span; j <= 2 * span; j++) {
      const weight = 2 * span + 1 - Math.abs(j);
      sum += curve[row(i + j)] * weight;
      weights += weight;
    }
    const bank = sum / weights;
    // Keep shared junction slabs, bridge mouths and slip-road joins level.
    const fade = closed
      ? junctions.reduce((scale, c, j) => {
          const distance = Math.hypot(p.x - c.x, p.z - c.z);
          const start = j === 0 ? 140 : 50;
          return Math.min(
            scale,
            MathUtils.smoothstep(distance, start, start + 50),
          );
        }, 1)
      : MathUtils.smoothstep(
          Math.min(stations[i], lengthM - stations[i]),
          110,
          160,
        );
    const slope = {
      crownPercent: crown * (1 - Math.abs(bank)) * fade,
      superelevationPercent: 4 * bank * fade,
    };
    const scan = measured?.(p);
    return scan ? interpolateSlope(slope, scan, scan.weight) : slope;
  });
}

/**
 * The crossfall read from the road scan around the bridge's two junctions, at
 * rows [x, z, crown, superelevation, weight] along a road. The roads cross at
 * narrow angles there, and only with their real tilt do they form one surface.
 */
export function measuredFall({ id }: Pick<Path, "id">) {
  const pairs = [NORTH_FALL, SOUTH_FALL].flatMap(({ paths }) => {
    const rows = (paths as Record<string, number[][]>)[id] ?? [];
    return rows.slice(1).map((row, i) => [rows[i], row]);
  });
  if (!pairs.length) return undefined;
  return (p: Vector3): (Crossfall & { weight: number }) | undefined => {
    let best = 3,
      found: number[] | undefined;
    for (const [a, b] of pairs) {
      const u = b[0] - a[0],
        v = b[1] - a[1];
      const t = MathUtils.clamp(
        ((p.x - a[0]) * u + (p.z - a[1]) * v) / (u * u + v * v),
        0,
        1,
      );
      const d = Math.hypot(p.x - a[0] - u * t, p.z - a[1] - v * t);
      if (d >= best) continue;
      best = d;
      found = a.map((value, k) => MathUtils.lerp(value, b[k], t));
    }
    return (
      found && {
        crownPercent: found[2],
        superelevationPercent: found[3],
        weight: found[4],
      }
    );
  };
}

export function rise(slope: Crossfall | undefined, w: number) {
  return slope
    ? (slope.superelevationPercent * w - slope.crownPercent * Math.abs(w)) / 100
    : 0;
}

// Local +X is the vehicle's right, opposite a forward path's +side.
export function roadRoll(
  slope: Crossfall | undefined,
  w: number,
  direction: number,
) {
  return Math.atan(
    (direction * (rise(slope, w - 0.75) - rise(slope, w + 0.75))) / 1.5,
  );
}

export function interpolateSlope(
  a: Crossfall,
  b: Crossfall,
  t: number,
): Crossfall {
  return {
    crownPercent: MathUtils.lerp(a.crownPercent, b.crownPercent, t),
    superelevationPercent: MathUtils.lerp(
      a.superelevationPercent,
      b.superelevationPercent,
      t,
    ),
  };
}

// The small map's arithmetic, with no imports and no DOM, so Node can check it
// (tools/check-minimap.mjs). World x is east, z is south, metres.

export const MODES = ["near", "whole", "hidden"] as const;
export type MapMode = (typeof MODES)[number];
/** From the centre of the near view to its rim. */
export const NEAR_M = 200;

export const parseMode = (stored: string | null | undefined): MapMode =>
  MODES.find((m) => m === stored) ?? "near";
export const nextMode = (mode: MapMode): MapMode =>
  MODES[(MODES.indexOf(mode) + 1) % MODES.length]!;

export type Circle = { x: number; z: number; radius: number };
/** A circle round the points' bounding box, so it fits however it is turned. */
export function around(points: readonly (readonly [number, number])[]): Circle {
  let x0 = Infinity,
    z0 = Infinity,
    x1 = -Infinity,
    z1 = -Infinity;
  for (const [x, z] of points) {
    x0 = Math.min(x0, x);
    z0 = Math.min(z0, z);
    x1 = Math.max(x1, x);
    z1 = Math.max(z1, z);
  }
  const x = (x0 + x1) / 2,
    z = (z0 + z1) / 2;
  let radius = 0;
  for (const [px, pz] of points)
    radius = Math.max(radius, Math.hypot(px - x, pz - z));
  return { x, z, radius };
}

function unit(fx: number, fz: number): [number, number] {
  const l = Math.hypot(fx, fz);
  return l > 1e-9 ? [fx / l, fz / l] : [0, -1];
}

/**
 * World metres to a square of `size` pixels, turned so that the heading
 * (fx, fz) points up. `matrix` is what canvas's setTransform takes. The near
 * view is centred on the player, the whole view on `whole`.
 */
export function view(
  mode: "near" | "whole",
  player: { x: number; z: number; fx: number; fz: number },
  whole: Circle,
  size: number,
) {
  const [fx, fz] = unit(player.fx, player.fz),
    centre = mode === "near" ? player : whole,
    scale = size / 2 / (mode === "near" ? NEAR_M : whole.radius * 1.04);
  // Screen right is the world's (-fz, fx); screen down is (-fx, -fz).
  const a = -fz * scale,
    b = -fx * scale,
    c = fx * scale,
    d = -fz * scale;
  const matrix = [
    a,
    b,
    c,
    d,
    size / 2 - a * centre.x - c * centre.z,
    size / 2 - b * centre.x - d * centre.z,
  ] as const;
  return {
    scale,
    matrix,
    at: (x: number, z: number): [number, number] => [
      a * x + c * z + matrix[4],
      b * x + d * z + matrix[5],
    ],
  };
}

/** Where north lies from the middle of the map: a screen direction. */
export function north(fx: number, fz: number): [number, number] {
  const [x, z] = unit(fx, fz);
  return [-x, z];
}

/**
 * Cut a road into what is open and what is in a tunnel. `tunnels` are pairs of
 * point indices, portal to portal. Neighbouring pieces share their end point,
 * so nothing is left out and no road is added.
 */
export function split<P>(
  points: readonly P[],
  tunnels: readonly (readonly [number, number])[],
  closed: boolean,
) {
  const all = closed ? [...points, points[0]!] : [...points],
    inside = (i: number) => tunnels.some(([a, b]) => i >= a && i < b);
  const open: P[][] = [],
    covered: P[][] = [];
  for (let i = 0; i < all.length - 1; i++) {
    const list = inside(i) ? covered : open;
    if (i > 0 && inside(i - 1) === inside(i)) list.at(-1)!.push(all[i + 1]!);
    else list.push([all[i]!, all[i + 1]!]);
  }
  return { open, covered };
}

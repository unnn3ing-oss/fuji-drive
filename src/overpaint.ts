// Paint under paint: what lies beneath a cover is cut away, seen from above.
// Flat geometry only, with no DOM, for the game, the editor and node alike.
import * as T from "three/webgpu";

type P = [number, number];
/** A piece of a triangle, as corners in its barycentric coordinates and on the
 * ground. */
type Corner = { at: P; w: [number, number, number] };

/** Smaller than this is nothing: 0.01 mm². */
const LEAST = 1e-8;
const CELL = 2; // m

const area = (poly: { at: P }[]) =>
  poly.reduce((sum, { at: [x, z] }, i) => {
    const [u, v] = poly[(i + 1) % poly.length].at;
    return sum + x * v - u * z;
  }, 0) / 2;

/** The parts of a convex piece to either side of the line a-b. */
function split(poly: Corner[], a: P, b: P) {
  const side = ({ at: [x, z] }: Corner) =>
    (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]);
  const left: Corner[] = [],
    right: Corner[] = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length],
      u = side(p),
      v = side(q);
    if (u >= 0) left.push(p);
    if (u <= 0) right.push(p);
    if ((u > 0 && v < 0) || (u < 0 && v > 0)) {
      const t = u / (u - v),
        mix = (m: number, n: number) => m + (n - m) * t;
      const cut: Corner = {
        at: [mix(p.at[0], q.at[0]), mix(p.at[1], q.at[1])],
        w: [mix(p.w[0], q.w[0]), mix(p.w[1], q.w[1]), mix(p.w[2], q.w[2])],
      };
      left.push(cut);
      right.push(cut);
    }
  });
  return { left, right };
}

/** A convex piece less a triangle wound so that its inside is to the left. */
function less(poly: Corner[], cover: P[]) {
  const out: Corner[][] = [];
  let rest = poly;
  for (let i = 0; i < 3; i++) {
    const { left, right } = split(rest, cover[i], cover[(i + 1) % 3]);
    if (Math.abs(area(right)) > LEAST) out.push(right);
    rest = left;
    if (Math.abs(area(rest)) <= LEAST) return [poly]; // They do not meet.
  }
  return out;
}

/**
 * Takes the triangles of a cover; the function given back cuts them out of a
 * geometry, keeping every attribute. `spare` says by its first corner which
 * triangle is left whole.
 */
export function cutter(covers: T.BufferGeometry[]) {
  type Cover = { t: P[]; box: [number, number, number, number] };
  const cells = new Map<number, Cover[]>();
  const span = (values: number[]): [number, number] => [
    Math.floor(Math.min(...values) / CELL),
    Math.floor(Math.max(...values) / CELL),
  ];
  const each = ([x0, z0, x1, z1]: number[], act: (key: number) => void) => {
    const [i0, i1] = span([x0, x1]),
      [j0, j1] = span([z0, z1]);
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) act(i * 100000 + j);
  };
  const boxOf = (corners: P[]): Cover["box"] => {
    const xs = corners.map((p) => p[0]),
      zs = corners.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
  };
  for (const g of covers) {
    const p = g.getAttribute("position");
    for (let i = 0; i < p.count; i += 3) {
      const t = [0, 1, 2].map((k): P => [p.getX(i + k), p.getZ(i + k)]);
      const turn = area(t.map((at) => ({ at })));
      if (Math.abs(turn) <= LEAST) continue;
      if (turn < 0) t.reverse();
      const cover = { t, box: boxOf(t) };
      each(cover.box, (key) => {
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key)!.push(cover);
      });
    }
  }

  return (
    geometry: T.BufferGeometry,
    spare: (vertex: number) => boolean = () => false,
  ) => {
    if (!cells.size) return geometry;
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    const names = Object.keys(flat.attributes),
      from = names.map((n) => flat.getAttribute(n) as T.BufferAttribute),
      to: number[][] = names.map(() => []);
    const position = flat.getAttribute("position");
    const corner = (i: number, k: number): Corner => ({
      at: [position.getX(i + k), position.getZ(i + k)],
      w: [+(k === 0), +(k === 1), +(k === 2)],
    });
    const copy = (i: number) =>
      from.forEach((a, n) => {
        const size = a.itemSize;
        for (let j = i * size; j < (i + 3) * size; j++) to[n].push(a.array[j]);
      });
    for (let i = 0; i < position.count; i += 3) {
      const x = [0, 1, 2].map((k) => position.getX(i + k)),
        z = [0, 1, 2].map((k) => position.getZ(i + k)),
        box = [Math.min(...x), Math.min(...z), Math.max(...x), Math.max(...z)];
      const near = new Set<Cover>();
      if (!spare(i))
        each(box, (key) =>
          cells.get(key)?.forEach((c) => {
            if (
              c.box[0] < box[2] &&
              c.box[2] > box[0] &&
              c.box[1] < box[3] &&
              c.box[3] > box[1]
            )
              near.add(c);
          }),
        );
      if (!near.size) {
        copy(i);
        continue;
      }
      const whole = [0, 1, 2].map((k) => corner(i, k));
      let pieces = [whole];
      for (const cover of near)
        pieces = pieces.flatMap((piece) => less(piece, cover.t));
      if (pieces.length === 1 && pieces[0] === whole) {
        copy(i);
        continue;
      }
      for (const piece of pieces)
        for (let k = 2; k < piece.length; k++)
          for (const { w } of [piece[0], piece[k - 1], piece[k]])
            from.forEach((a, n) => {
              for (let c = 0; c < a.itemSize; c++)
                to[n].push(
                  // A corner of the triangle itself is copied, not summed.
                  w[0] === 1 || w[1] === 1 || w[2] === 1
                    ? a.getComponent(i + w.indexOf(1), c)
                    : w[0] * a.getComponent(i, c) +
                        w[1] * a.getComponent(i + 1, c) +
                        w[2] * a.getComponent(i + 2, c),
                );
            });
    }
    const out = new T.BufferGeometry();
    names.forEach((name, n) =>
      out.setAttribute(
        name,
        new T.Float32BufferAttribute(to[n], from[n].itemSize),
      ),
    );
    return out;
  };
}

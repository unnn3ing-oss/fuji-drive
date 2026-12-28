// A built-in line as a path of few anchors: smooth where the line is smooth,
// a corner where it turns at once, never more than about 3 cm from the line.
// No DOM.
import { add, controls, dist, flatten, mul, sub, unit } from "./anchor/geometry";
import type { Vec } from "./anchor/geometry";
import type { Anchor } from "./anchor/model";
import { deviation, fit } from "./anchor/shape";
import type { Curve, P } from "./paintdata";

/** With the 1 cm the curve is sampled to (paintdata.ts), 3 cm in all. */
export const TOLERANCE = 0.019;
const CORNER = 0.35; // rad: a sharper turn than this at a point is a corner

const round = (v: number) => Math.round(v * 1000) / 1000;
const turn = (a: Vec, b: Vec, c: Vec) => {
  const u = sub(b, a),
    v = sub(c, b);
  return Math.abs(
    Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]),
  );
};
/** The way the line goes at b: that of the circle through the three. */
function heading(a: Vec, b: Vec, c: Vec): Vec {
  const u = sub(b, a),
    v = sub(c, b),
    l = Math.hypot(...u),
    m = Math.hypot(...v);
  return unit(add(mul(u, m / l), mul(v, l / m))) ?? unit(sub(c, a))!;
}

export function fitLine(points: P[], prefix: string): Curve {
  const all = points
    .map(([x, z]): Vec => [round(x), round(z)])
    .filter((p, i, a) => !i || dist(p, a[i - 1]) > 0.005);
  const closed = all.length > 3 && dist(all[0], all.at(-1)!) < 0.01;
  if (closed) all.pop();
  const n = all.length,
    at = (i: number) => all[((i % n) + n) % n];
  const corner = (i: number) =>
    (closed || (i > 0 && i < n - 1)) &&
    turn(at(i - 1), at(i), at(i + 1)) > CORNER;
  /** The direction of travel on leaving (side 1) or arriving at (-1) i. */
  const way = (i: number, side: number): Vec => {
    const chord = unit(sub(at(i + side), at(i)))!;
    if (corner(i)) return mul(chord, side);
    if (closed || (i > 0 && i < n - 1))
      return heading(at(i - 1), at(i), at(i + 1));
    // At an end the circle through the next two, mirrored in the chord.
    if (n < 3 || corner(i + side)) return mul(chord, side);
    const next = heading(at(i), at(i + side), at(i + 2 * side));
    const along = unit(sub(at(i + side), at(i)))!,
      d = next[0] * along[0] + next[1] * along[1];
    const mirrored = sub(mul(along, 2 * Math.abs(d)), mul(next, side));
    return mul(unit(mirrored) ?? along, side);
  };

  /** The segment from point i to point j, if one does. */
  const piece = (i: number, j: number) => {
    const line = Array.from({ length: j - i + 1 }, (_, k) => at(i + k)),
      a = at(i),
      b = at(j);
    if (deviation(line, [a, b], TOLERANCE) <= TOLERANCE)
      return { out: null, in: null };
    if (j - i < 2 && dist(a, b) < 1) return null;
    const c = fit(line, way(i, 1), mul(way(j, -1), -1));
    const sampled = flatten(c, 0.001).map((s) => s.p);
    return deviation(line, sampled, TOLERANCE) <= TOLERANCE
      ? { out: sub(c[1], a), in: sub(c[2], b) }
      : null;
  };

  const last = closed ? n : n - 1;
  // A closed one starts at a corner, if it has one.
  const first = closed ? Math.max(0, all.findIndex((_, i) => corner(i))) : 0;
  const nodes: number[] = [first],
    segments: { out: Vec | null; in: Vec | null }[] = [];
  const end = first + last;
  for (let i = first; i < end;) {
    // As far as the next corner at most, and at least one point on.
    let most = i + 1;
    while (most < end && !corner(most)) most++;
    let low = i + 1,
      found = piece(i, low),
      high = most + 1;
    for (let step = 2; found && i + step <= most; step *= 2) {
      const tried = piece(i, i + step);
      if (!tried) {
        high = i + step;
        break;
      }
      [low, found] = [i + step, tried];
    }
    while (found && high - low > 1) {
      const mid = Math.floor((low + high) / 2),
        tried = piece(i, mid);
      if (tried) [low, found] = [mid, tried];
      else high = mid;
    }
    // Where even one step will not do, it is run straight: it is exact there.
    segments.push(found ?? { out: null, in: null });
    nodes.push(low);
    i = low;
  }
  // A closed path has at least three anchors.
  if (closed)
    while (segments.length < 3) {
      const k = nodes.findIndex((v, i) => i && v - nodes[i - 1] > 1);
      if (k < 0) break;
      const mid = Math.floor((nodes[k - 1] + nodes[k]) / 2);
      nodes.splice(k, 0, mid);
      segments.splice(
        k - 1,
        1,
        piece(nodes[k - 1], mid) ?? { out: null, in: null },
        piece(mid, nodes[k + 1]) ?? { out: null, in: null },
      );
    }
  if (closed) nodes.pop();

  const handle = (v: Vec | null): Vec | null =>
    v && Math.hypot(...v) > 0.002 ? [v[0], v[1]] : null;
  const anchors = nodes.map((node, k): Anchor => {
    const before = closed || k ? segments.at(k - 1)! : null,
      after = closed || k < segments.length ? segments[k] : null;
    const a = handle(before?.in ?? null),
      b = handle(after?.out ?? null);
    const u = a && unit(a),
      v = b && unit(b);
    const mode =
      !a && !b
        ? "corner"
        : (u && v && Math.hypot(u[0] + v[0], u[1] + v[1]) <= 1e-6) ||
            (!closed && (k === 0 || k === nodes.length - 1))
          ? "smooth"
          : "broken";
    return {
      id: `${prefix}.${k}`,
      p: [...at(node)] as Vec,
      in: a,
      out: b,
      mode,
    };
  });
  return { closed, anchors };
}

/** The points a fitted or drawn curve goes through, closely. */
export const along = ({ closed, anchors }: Curve): Vec[] =>
  anchors
    .slice(closed ? 0 : 1)
    .flatMap((b, i) =>
      flatten(controls(anchors.at(closed ? i - 1 : i)!, b), 0.001).map(
        (s) => s.p,
      ),
    );

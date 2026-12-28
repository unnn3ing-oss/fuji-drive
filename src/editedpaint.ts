// The curves painted in place of the built-in lines they edit, on the surface
// each line was painted on.
import type * as T from "three/webgpu";
import { paintEdits, pointsOf, type EditLine } from "./paintedits";
import { orangeCover } from "./paintdraw";
import { paintData } from "./northpaint";
import { roadPaint } from "./roadpaint";
import { densify, type BaseLine, type P, type Painted } from "./paintrecord";

/**
 * The height of paint that takes `base`'s place: the line's own height at the
 * nearest place, and from there as its surface rises and falls. It stays on the
 * deck it was on, whatever lies above or below.
 */
export function editedHeight(base: BaseLine) {
  const { trail, surface } = base;
  return (x: number, z: number) => {
    let best = Infinity,
      at: [number, number, number] = trail[0];
    for (let i = 1; i < trail.length; i++) {
      const [ax, ay, az] = trail[i - 1],
        [bx, by, bz] = trail[i],
        u = bx - ax,
        v = bz - az,
        t = Math.max(
          0,
          Math.min(1, ((x - ax) * u + (z - az) * v) / (u * u + v * v || 1)),
        ),
        d = Math.hypot(x - ax - u * t, z - az - v * t);
      if (d < best)
        [best, at] = [d, [ax + u * t, ay + (by - ay) * t, az + v * t]];
    }
    const here = surface?.(x, z),
      there = surface?.(at[0], at[2]);
    // Far from its road the surface may be another's: stay level.
    return here === undefined ||
      there === undefined ||
      Math.abs(here - there) > 3
      ? at[1]
      : at[1] + here - there;
  };
}

/** The stretch of a line from `from` to `to` metres along it. */
export function cut(points: P[], from: number, to: number): P[] {
  const out: P[] = [];
  let run = 0;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]],
      span = Math.hypot(b[0] - a[0], b[1] - a[1]),
      at = (s: number): P => {
        const t = (s - run) / span;
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      };
    if (span && run + span > from && run < to) {
      if (!out.length) out.push(at(Math.max(from, run)));
      out.push(at(Math.min(to, run + span)));
    }
    run += span;
  }
  return out;
}

export function paintLine(
  paint: ReturnType<typeof roadPaint>,
  l: EditLine,
  points = pointsOf(l),
) {
  const { width, color, dash, gap, phase, spans } = l;
  if (spans)
    for (const [from, to] of spans) {
      const piece = cut(densify(points, 1), from, to);
      if (piece.length > 1) paint.line(piece, { width, color });
    }
  else paint.line(points, { width, color, dash, gap, phase });
}

/** One geometry per edited line that is painted. */
export function editedPaint(painted: Painted): T.BufferGeometry[] {
  const out: T.BufferGeometry[] = [];
  const edits = paintEdits().edits;
  for (const [id, base] of painted.taken) {
    if (!edits[id].lines.length) continue;
    const paint = roadPaint(editedHeight(base), 0);
    for (const l of edits[id].lines) paintLine(paint, l);
    // The data file's orange lines lie over these too.
    const geometry = orangeCover(paintData())(paint.geometry());
    geometry.userData.line = id;
    out.push(geometry);
  }
  return out;
}

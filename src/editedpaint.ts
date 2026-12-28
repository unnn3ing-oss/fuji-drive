// The curves painted in place of the built-in lines they edit, on the surface
// each line was painted on.
import type * as T from "three/webgpu";
import { paintEdits, pointsOf, type EditLine } from "./paintedits";
import { orangeCover } from "./paintdraw";
import { paintData } from "./northpaint";
import { roadPaint } from "./roadpaint";
import {
  densify,
  type BaseLine,
  type P,
  type Painted,
  type Surface,
} from "./paintrecord";

/**
 * The height of paint that takes `base`'s place: the line's own height at the
 * nearest place, and from there as its surface rises and falls. It stays on the
 * deck it was on, whatever lies above or below.
 */
export function editedHeight(base: BaseLine, general?: Surface) {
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
    // The line's own surface, or where that gives out (off the end of its
    // road) the road and ground of the map. Never a throw, and never another
    // deck: far from the old height, stay level.
    for (const under of [surface, general]) {
      const here = ask(under, x, z),
        there = ask(under, at[0], at[2]);
      if (
        here !== undefined &&
        there !== undefined &&
        Math.abs(here - there) <= 3
      )
        return at[1] + here - there;
    }
    return at[1];
  };
}
function ask(surface: Surface | undefined, x: number, z: number) {
  try {
    const y = surface?.(x, z);
    return Number.isFinite(y) ? y : undefined;
  } catch {
    return undefined;
  }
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

/** The light the line's surroundings leave on its paint at a place. */
function shadeOf({ trail, shades }: BaseLine, x: number, z: number) {
  let best = Infinity,
    shade = 1;
  trail.forEach(([u, , v], i) => {
    const d = (x - u) ** 2 + (z - v) ** 2;
    if (d < best) [best, shade] = [d, shades![i]];
  });
  return shade;
}

/**
 * One geometry per edited line that is painted, its `look` as the line's. One
 * that fails is noted in `broken` and drawn as it was: no edit may keep the
 * game from starting.
 */
export function editedPaint(
  painted: Painted,
  general?: Surface,
): T.BufferGeometry[] {
  const out: T.BufferGeometry[] = [];
  const edits = paintEdits().edits;
  const draw = (base: BaseLine, lines: (EditLine | undefined)[]) => {
    const paint = roadPaint(editedHeight(base, general), 0);
    for (const l of lines)
      if (l) paintLine(paint, l);
      else paint.line(base.points, base);
    // The data file's orange lines lie over these too.
    const geometry = orangeCover(paintData())(paint.geometry());
    if (base.shades) {
      const p = geometry.getAttribute("position"),
        c = geometry.getAttribute("color");
      for (let i = 0; i < p.count; i++) {
        const k = shadeOf(base, p.getX(i), p.getZ(i));
        c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k);
      }
    }
    if (base.look) geometry.computeVertexNormals();
    geometry.userData.line = base.id;
    geometry.userData.look = base.look;
    return geometry;
  };
  for (const [id, base] of painted.taken) {
    if (!edits[id].lines.length) continue;
    try {
      out.push(draw(base, edits[id].lines));
    } catch (e) {
      console.warn(`標線修改無法繪製，照原樣畫：${id}`, e);
      painted.broken.push(id);
      out.push(draw(base, [undefined]));
    }
  }
  return out;
}

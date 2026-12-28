// The built-in markings in the editor's picture: drawn as they were painted,
// found under the pointer, and taken up into the drawing to be changed.
import type { Edits } from "./paintedits";
import type { Line, P, PaintData } from "./paintdata";
import { linesOf, pristine } from "./paintwork";
import type { BaseLine, BaseShape, Painted } from "./paintrecord";
import { cut } from "./editedpaint";

type Box = [number, number, number, number]; // x0, z0, x1, z1
const boxOf = (points: P[], more = 0): Box => {
  const xs = points.map((p) => p[0]),
    zs = points.map((p) => p[1]);
  return [
    Math.min(...xs) - more,
    Math.min(...zs) - more,
    Math.max(...xs) + more,
    Math.max(...zs) + more,
  ];
};
const meets = (a: Box, b: Box) =>
  a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
export const css = (hex: number) => "#" + hex.toString(16).padStart(6, "0");

/** A line or its measured dashes as a canvas path. */
function pathOf(points: P[], spans?: [number, number][]) {
  const path = new Path2D();
  for (const part of spans
    ? spans.map(([a, b]) => cut(points, a, b))
    : [points])
    part.forEach(([x, z], i) => (i ? path.lineTo(x, z) : path.moveTo(x, z)));
  return path;
}
/** Strokes a line as it is painted, never thinner than a pixel and a bit. */
export function stroke(
  g: CanvasRenderingContext2D,
  path: Path2D,
  l: { width: number; dash?: number; gap?: number; phase?: number },
  color: string,
  scale: number,
  spans?: unknown,
) {
  g.strokeStyle = color;
  g.lineWidth = Math.max(l.width, 1.2 / scale);
  // Dashes too small to be seen apart are drawn through.
  const dashed = !!l.dash && !spans && (l.dash + l.gap!) * scale > 3;
  if (dashed) {
    g.setLineDash([l.dash!, l.gap!]);
    g.lineDashOffset = l.phase ?? 0;
  }
  g.stroke(path);
  if (dashed) g.setLineDash([]);
}

/** Where a line is, for the list of places and names. */
export const SOURCES: Record<string, string> = {
  "ring/centre": "環湖中央線",
  "ring/lane": "環湖車道線",
  "ring/no-passing": "環湖超車禁止中央線",
  "ring/edge-left": "環湖邊線",
  "ring/edge-right": "環湖邊線",
  "bridge/edge": "大橋邊線",
  "bridge/centre": "大橋中央線",
  "survey/centre": "實測路段中央線",
  "survey/left": "實測路段邊線",
  "survey/right": "實測路段邊線",
  "survey/blue": "實測路段淡藍線",
  "survey/curve": "實測路段岔路線",
  "survey/line": "實測路段標線",
  "survey/stop": "停止線",
  "museum/loop": "美術館支道標線",
  "oisaka/tunnel": "追坂隧道標線",
  "ramp/edge": "下穿匝道邊線",
  "south/hatch": "南端導流帶外框",
  "south/line": "南端路口標線",
  "south/dash": "南端車道虛線",
  "south/stop": "停止線",
  "south/ring-stop": "停止線",
  "south/edge": "南端路口邊線",
  "south/beyond": "南端以南標線",
};
export const nameOf = (id: string) => SOURCES[id.split(":")[0]] ?? "原有標線";

export class BaseLayer {
  lines = new Map<string, BaseLine>();
  private boxes = new Map<string, Box>();
  private paths = new Map<string, Path2D>();
  private shapes: { s: BaseShape; box: Box; path: Path2D }[];
  /** The lines taken up, each as it stood before any change. */
  taken = new Map<string, { line: Line; fp: string }>();

  constructor(painted: Painted) {
    for (const l of painted.lines) {
      this.lines.set(l.id, l);
      this.boxes.set(l.id, boxOf(l.points, l.width));
    }
    this.shapes = painted.shapes.map((s) => {
      const path = pathOf(s.outline);
      path.closePath();
      return { s, box: boxOf(s.outline), path };
    });
  }

  /** Whether an edit can be applied: its line is there, as it was. */
  applies(edits: Edits, id: string) {
    return this.lines.get(id)?.fp === edits.edits[id].fp;
  }
  /** The entries that cannot, which are kept and never touched. */
  conflicts(edits: Edits) {
    return Object.keys(edits.edits)
      .filter((id) => !this.applies(edits, id))
      .map((id) => ({
        id,
        why: this.lines.has(id) ? "原標線已改變" : "找不到原標線",
      }));
  }
  take(id: string) {
    let held = this.taken.get(id);
    if (!held) {
      const base = this.lines.get(id)!;
      this.taken.set(id, (held = { line: pristine(base), fp: base.fp }));
    }
    return held.line;
  }
  /** The pieces that meet this one, of a line split for its length. */
  neighbours(id: string) {
    const prev = this.lines.get(id)?.prev;
    return [
      ...(prev ? [prev] : []),
      ...[...this.lines.values()].filter((l) => l.prev === id).map((l) => l.id),
    ];
  }
  /**
   * A drawing with these edits of the built-in lines in place of any it has:
   * every line taken up is in it, changed or as it was. A line whose edit does
   * not apply is let go (though the drawing had it, from another set of edits):
   * it is shown as painted, and the edit stays as it is.
   */
  compose(data: PaintData, edits: Edits): PaintData {
    for (const id in edits.edits)
      if (this.applies(edits, id)) this.take(id);
      else this.taken.delete(id);
    return {
      ...data,
      lines: [
        ...data.lines.filter((l) => !l.base),
        ...[...this.taken].flatMap(([id, { line }]) =>
          edits.edits[id] ? linesOf(id, edits.edits[id]) : [line],
        ),
      ],
    };
  }

  /** The nearest line not yet taken up within `reach` metres. */
  near(at: P, reach: number, locked: Edits) {
    let best: BaseLine | undefined,
      least = reach;
    for (const [id, l] of this.lines) {
      const box = this.boxes.get(id)!;
      if (
        this.taken.has(id) ||
        (locked.edits[id] && !this.applies(locked, id)) ||
        !meets(box, [
          at[0] - reach,
          at[1] - reach,
          at[0] + reach,
          at[1] + reach,
        ])
      )
        continue;
      for (let i = 1; i < l.points.length; i++) {
        const [ax, az] = l.points[i - 1],
          u = l.points[i][0] - ax,
          v = l.points[i][1] - az,
          t = Math.max(
            0,
            Math.min(
              1,
              ((at[0] - ax) * u + (at[1] - az) * v) / (u * u + v * v || 1),
            ),
          ),
          d = Math.hypot(at[0] - ax - u * t, at[1] - az - v * t) - l.width / 2;
        if (d < least) [best, least] = [l, d];
      }
    }
    return best;
  }
  /** Lines not yet taken up that lie in a box of the map. */
  inside(view: Box, locked: Edits) {
    return [...this.lines.keys()].filter((id) => {
      const b = this.boxes.get(id)!;
      return (
        !this.taken.has(id) &&
        !(locked.edits[id] && !this.applies(locked, id)) &&
        b[0] >= view[0] &&
        b[1] >= view[1] &&
        b[2] <= view[2] &&
        b[3] <= view[3]
      );
    });
  }
  /** The points of the lines near a box, to snap to. */
  around(view: Box) {
    return [...this.lines]
      .filter(([id]) => !this.taken.has(id) && meets(this.boxes.get(id)!, view))
      .map(([, l]) => l.points);
  }

  /** The shapes and the lines not taken up, those in view. */
  draw(g: CanvasRenderingContext2D, view: Box, scale: number) {
    for (const { s, box, path } of this.shapes) {
      if (!meets(box, view)) continue;
      if (s.char) {
        if (scale < 2) continue;
        const [a, b, c] = s.outline;
        g.save();
        g.translate((box[0] + box[2]) / 2, (box[1] + box[3]) / 2);
        g.rotate(Math.atan2(b[1] - a[1], b[0] - a[0]));
        g.scale(
          Math.hypot(b[0] - a[0], b[1] - a[1]) / 100,
          Math.hypot(c[0] - b[0], c[1] - b[1]) / 100,
        );
        g.fillStyle = css(s.color);
        g.font = `bold ${s.char.length > 1 ? 60 : 90}px sans-serif`;
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.fillText(s.char, 0, 0);
        g.restore();
      } else {
        g.fillStyle = css(s.color);
        g.fill(path);
      }
    }
    for (const [id, l] of this.lines) {
      if (this.taken.has(id) || !meets(this.boxes.get(id)!, view)) continue;
      let path = this.paths.get(id);
      if (!path) this.paths.set(id, (path = pathOf(l.points, l.spans)));
      stroke(g, path, l, css(l.color), scale, l.spans);
    }
  }
}

export const linePath = pathOf;

// What lies beside the ring where it was surveyed: gutters, kerbs, walks,
// planted beds and the mouths of side roads and drives, with the paint read
// off the road scan. Shapes only, so Node can test them; world.ts gives them
// their materials. The heights are those of riseAt in survey.ts, which also
// carries the car, the walker and the ground below.
import { INTERCHANGE } from "./interchange";
import * as T from "three/webgpu";
import type { Path } from "./network";
import { LINES, WHITE, YELLOW, roadPaint } from "./roadpaint";
import { claimPieces, shape } from "./paintrecord";
import type { Point } from "./rules";
import {
  edgeLineAt,
  lengthOf,
  nearSurvey,
  onSurvey,
  onSurveyCurve,
  placeAt,
  riseAt,
  sideNodes,
  sideStations,
  stationsOf,
  type Mouth,
  type SideName,
  type SideNodes,
  type Stretch,
} from "./survey";

export const SIDES: SideName[] = ["left", "right"];
const { lerp } = T.MathUtils;
const within = (spans: number[][], s: number) =>
  spans.some(([a, b]) => s >= a && s <= b);

type Vertex = { p: T.Vector3; u: number; v: number };
/** Triangles with metres along and across the road for a texture. */
function sheet() {
  const position: number[] = [],
    uv: number[] = [];
  function face(a: Vertex, b: Vertex, c: Vertex) {
    const area = b.p.clone().sub(a.p).cross(c.p.clone().sub(a.p)).length();
    if (area < 1e-6) return;
    for (const { p, u, v } of [a, b, c]) {
      position.push(p.x, p.y, p.z);
      uv.push(u, v);
    }
  }
  return {
    face,
    quad(a: Vertex, b: Vertex, c: Vertex, d: Vertex) {
      face(a, b, c);
      face(a, c, d);
    },
    geometry(tile = 1) {
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
      g.setAttribute(
        "uv",
        new T.Float32BufferAttribute(
          uv.map((v) => v / tile),
          2,
        ),
      );
      // The asphalt's material multiplies by a colour for each vertex.
      g.setAttribute(
        "color",
        new T.Float32BufferAttribute(new Array(position.length).fill(0.95), 3),
      );
      g.computeVertexNormals();
      return g;
    },
  };
}

/** The outline of a mouth: `out` from 0 at the walk to 1 at its far end. */
function mouthPoint(
  path: Path,
  stretch: Stretch,
  m: Mouth,
  t: number,
  out: number,
  under = 0, // metres back towards the road
) {
  const near = lerp(m.near[0], m.near[1], t),
    far = lerp(m.far[0], m.far[1], t);
  const s = Math.max(0, Math.min(lengthOf(stretch), lerp(near, far, out)));
  const place = placeAt(path, stretch, s);
  const { outer, far: end } = sideNodes(path, place, m.side);
  const w = lerp(outer[0], end[0], out) - (m.side === "left" ? under : -under);
  return { p: onSurvey(path, place, w), u: s, v: w };
}
/** Parts of the way along a mouth: every metre, and every row of the walk. */
function mouthSteps({ near: [a, b], far: [c, d] }: Mouth) {
  const askew = Math.max(Math.abs(c - a), Math.abs(d - b)) > 3;
  const n = Math.ceil(Math.max(1, b - a, d - c) * (askew ? 2 : 1));
  const out = Array.from({ length: n + 1 }, (_, i) => i / n);
  for (let s = Math.ceil(a); s < b; s++) out.push((s - a) / (b - a));
  return out
    .sort((p, q) => p - q)
    .filter((t, i, all) => !i || t - all[i - 1] > 1e-6);
}

/** With an index, as the colliders expect. */
function indexed(g: T.BufferGeometry) {
  g.setIndex([...Array(g.getAttribute("position").count).keys()]);
  return g;
}

export function sidewalkGeometry(path: Path) {
  const parts = {
    gutter: sheet(),
    kerb: sheet(),
    pavers: sheet(),
    grey: sheet(),
    asphalt: sheet(),
    bed: sheet(),
  };
  const GUTTER = 0.5; // metres wide, as in the scan
  const SKIRT = 0.6; // reaches below the ground beside a walk
  for (const { stretch } of path.survey?.runs ?? []) {
    const stations = sideStations(path, stretch);
    const drop = (v: Vertex, by = SKIRT): Vertex => ({
      p: v.p.clone().setY(v.p.y - by),
      u: v.u,
      v: v.v + by,
    });
    // A skirt starts just below its edge, not to show through at the seam.
    const sunk = (v: Vertex) => drop(v, 0.01);
    /**
     * A surface facing up, whichever side of the road it is on, split along
     * the same diagonal as the colliders.
     */
    const lay = (
      list: ReturnType<typeof sheet>,
      left: boolean,
      a: Vertex,
      b: Vertex,
      c: Vertex,
      d: Vertex,
    ) => (left ? list.quad(b, c, d, a) : list.quad(c, b, a, d));

    for (const name of SIDES) {
      const side = stretch.sides[name],
        left = name === "left";
      const rows = stations.map((s) => {
        const place = placeAt(path, stretch, s),
          nodes = sideNodes(path, place, name);
        const at = Object.fromEntries(
          Object.entries(nodes).map(([key, [w, y]]) => [
            key,
            { p: onSurvey(path, place, w, y), u: s, v: w },
          ]),
        ) as Record<keyof SideNodes, Vertex>;
        // The concrete gutter lies on the asphalt, along the kerb.
        // It bends with the paving's edge, not to dip under it.
        const across = Math.abs(nodes.foot[0]) - Math.abs(nodes.edge[0]);
        const [rim, fold, lip] = [0, Math.min(across, GUTTER), GUTTER].map(
          (inside) => {
            const w = nodes.foot[0] - (left ? inside : -inside);
            const p = onSurvey(path, place, w);
            p.y += 0.012; // under the paint
            return { p, u: s, v: w };
          },
        );
        return { s, nodes, at, rim, fold, lip };
      });
      rows.slice(1).forEach((b, i) => {
        const a = rows[i],
          s = (a.s + b.s) / 2;
        const strip = (
          list: ReturnType<typeof sheet>,
          from: keyof SideNodes,
          to: keyof SideNodes,
        ) => {
          // Grass continues the pattern of the land around it.
          const [p, q, r, o] = [a.at[from], b.at[from], b.at[to], a.at[to]].map(
            (v) => (list === parts.bed ? { ...v, u: v.p.x, v: v.p.z } : v),
          );
          lay(list, left, p, q, r, o);
        };
        const walk = within(side.walks, s);
        // Where the kerb swings away into another road there is no gutter.
        const wide = Math.abs(a.nodes.foot[0] - a.nodes.edge[0]) > 0.3;
        // Past the kerb's end the side road's own asphalt runs through.
        const open = within(side.open, s),
          grass = within(side.grass, s);
        strip(wide || open ? parts.asphalt : parts.gutter, "edge", "foot");
        if (!open) {
          lay(parts.gutter, left, a.lip, b.lip, b.fold, a.fold);
          lay(parts.gutter, left, a.fold, b.fold, b.rim, a.rim);
        }
        strip(parts.kerb, "foot", "top");
        const floor = grass
          ? parts.bed
          : !walk || open
            ? parts.asphalt
            : within(side.decks, s) || within(side.grey, s)
              ? parts.grey
              : parts.pavers;
        strip(
          (walk || wide) && !open ? parts.kerb : parts.asphalt,
          "top",
          "kerb",
        );
        strip(floor, "kerb", "inner");
        strip(floor, "inner", "back");
        strip(floor, "back", "outer");
        lay(
          parts.kerb,
          left,
          sunk(a.at.outer),
          sunk(b.at.outer),
          drop(b.at.outer),
          drop(a.at.outer),
        );
      });
      // The ends of the stretch, down to the ground.
      for (const [row, first] of [
        [rows[0], true],
        [rows.at(-1)!, false],
      ] as const) {
        const line = Object.values(row.at).slice(0, -1); // up to the outer edge
        line.slice(1).forEach((b, i) => {
          const a = line[i];
          lay(parts.kerb, left === first, a, b, drop(b), drop(a));
        });
      }
    }

    // What the interchange paves is not paved again as a side road; grass lies
    // under it, and shows where its paving stops short.
    const drawn = stretch.mouths.flatMap((m): Mouth[] => {
      for (const { side, from, to } of INTERCHANGE.takesOver) {
        if (m.side !== side || m.near[0] < from || m.near[0] >= to) continue;
        if (m.near[1] <= to) return [];
        return [{ ...m, near: [to, m.near[1]], far: [to, m.far[1]] }];
      }
      return [m];
    });
    // Between the mouths, grass as wide as they are: what grows or stands there
    // was not traced.
    const lawns = SIDES.flatMap((side) => {
      const own = drawn
          .filter((m) => m.side === side)
          .sort((a, b) => a.near[0] - b.near[0]),
        end = [lengthOf(stretch), lengthOf(stretch)];
      return [...own, undefined].map((next, i): Mouth & { grass: true } => {
        const from = i ? [own[i - 1].near[1], own[i - 1].far[1]] : [0, 0],
          to = next ? [next.near[0], next.far[0]] : end;
        return {
          side,
          grass: true,
          near: [from[0], Math.max(from[0], to[0])],
          far: [from[1], Math.max(from[1], to[1])],
        };
      });
    });
    for (const m of [...drawn, ...lawns]) {
      const list = "grass" in m ? parts.bed : parts.asphalt;
      const along = mouthSteps(m),
        steps = along.length - 1,
        left = m.side === "left",
        // More rows where it runs off askew, to stay on the land's shape.
        skew = Math.max(...[0, 1].map((k) => Math.abs(m.far[k] - m.near[k]))),
        count = Math.min(12, Math.max(4, Math.ceil(skew * 1.5))),
        rows = [0, ...Array.from({ length: count + 1 }, (_, j) => j / count)],
        OUT = rows.length - 1;
      const grid = along.map((t) =>
        rows.map((out, j) => {
          // The near edge tucks under the walk's, whose corners lie elsewhere.
          const v = mouthPoint(path, stretch, m, t, out, j ? 0 : 0.15);
          if (j < 2) v.p.y -= 0.008;
          // Continues the pattern of the land around it.
          return "grass" in m ? { p: v.p, u: v.p.x, v: v.p.z } : v;
        }),
      );
      for (let i = 0; i < steps; i++) {
        for (let j = 0; j < OUT; j++)
          lay(
            list,
            left,
            grid[i][j],
            grid[i + 1][j],
            grid[i + 1][j + 1],
            grid[i][j + 1],
          );
        const [a, b] = [grid[i][OUT], grid[i + 1][OUT]];
        lay(list, left, a, b, drop(b), drop(a));
      }
      for (const [row, first] of [
        [grid[0], true],
        [grid[steps], false],
      ] as const)
        for (let j = 0; j < OUT; j++)
          lay(
            list,
            left === first,
            row[j],
            row[j + 1],
            drop(row[j + 1]),
            drop(row[j]),
          );
    }

    // Planted beds between the kerb and the walk, level with the kerb. Their
    // soil could not be seen for the shrubs, so that height is an estimate.
    for (const outline of stretch.verges) {
      const rim: { s: number; w: number }[] = [];
      outline.forEach(([s, w], i) => {
        const [u, v] = outline[(i + 1) % outline.length],
          n = Math.ceil(Math.hypot(u - s, v - w));
        for (let k = 0; k < n; k++)
          rim.push({ s: lerp(s, u, k / n), w: lerp(w, v, k / n) });
      });
      const raised = ([s, w]: number[]) => {
        const place = placeAt(path, stretch, s),
          name = w > 0 ? "left" : "right";
        const { kerb, inner, back } = sideNodes(path, place, name);
        // The planting comes right up to the kerb; the traced edge lay a
        // little off it.
        let across = w + place.shift;
        if (Math.abs(across - kerb[0]) < 0.4) across = kerb[0];
        const low = riseAt(path, place, across),
          high = 0.03 + Math.max(low, kerb[1], inner[1], back[1]);
        const at = (y: number) => ({
          p: onSurvey(path, place, across, y),
          u: s,
          v: w,
        });
        return { top: at(high), foot: at(low - 0.05) };
      };
      const points = rim.map(({ s, w }) => raised([s, w]));
      const clockwise = T.ShapeUtils.isClockWise(
        rim.map(({ s, w }) => new T.Vector2(s, w)),
      );
      // Metre by metre, so that a long bed follows the road up and down.
      const [low, high] = [Math.min, Math.max].map((f) =>
        f(...rim.map((r) => r.s)),
      );
      for (let from = Math.floor(low); from < high; from++) {
        const piece = slice(outline, 0, from, from + 1);
        if (piece.length < 3) continue;
        const flat = piece.map(([s, w]) => new T.Vector2(s, w)),
          tops = piece.map((q) => raised(q).top);
        for (const [a, b, c] of T.ShapeUtils.triangulateShape(flat, [])) {
          // Offsets grow to the left, stations ahead: anticlockwise faces up.
          const [p, q, r] = [a, b, c].map((k) => tops[k]);
          const up =
            (q.p.z - p.p.z) * (r.p.x - p.p.x) -
              (q.p.x - p.p.x) * (r.p.z - p.p.z) >
            0;
          if (up) parts.bed.face(p, q, r);
          else parts.bed.face(p, r, q);
        }
      }
      points.forEach((a, i) => {
        const b = points[(i + 1) % points.length];
        if (clockwise) parts.kerb.quad(a.top, b.top, b.foot, a.foot);
        else parts.kerb.quad(b.top, a.top, a.foot, b.foot);
      });
    }
  }
  return {
    gutter: parts.gutter.geometry(3),
    kerb: parts.kerb.geometry(3),
    pavers: parts.pavers.geometry(1.6),
    grey: parts.grey.geometry(1.6),
    asphalt: parts.asphalt.geometry(3),
    bed: indexed(parts.bed.geometry()),
  };
}

/** Map outlines of the walks with the road between them, and of the mouths. */
export function walkAreas(path: Path): number[][][] {
  const out: number[][][] = [];
  for (const { stretch } of path.survey?.runs ?? []) {
    const edge = (name: SideName) =>
      stationsOf(stretch).map((s) => {
        const place = placeAt(path, stretch, s);
        const { x, z } = onSurvey(
          path,
          place,
          sideNodes(path, place, name).outer[0],
          0,
        );
        return [x, z];
      });
    out.push([...edge("left"), ...edge("right").reverse()]);
    for (const m of stretch.mouths)
      out.push(
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ].map(([t, o]) => {
          const { x, z } = mouthPoint(path, stretch, m, t, o).p;
          return [x, z];
        }),
      );
  }
  return out;
}

const PALE_BLUE = 0x9ccbe0;
// Coloured paving, tints matched by eye to the aerial photo.
const PAVING: Record<string, number> = { red: 0x8d6058, blue: 0x9fbccb };
/** The part of a polygon of [s, w] between two values of one of them. */
function slice(polygon: number[][], axis: number, from: number, to: number) {
  for (const [at, sign] of [
    [from, 1],
    [to, -1],
  ])
    polygon = polygon.flatMap((a, i) => {
      const b = polygon[(i + 1) % polygon.length],
        u = (a[axis] - at) * sign,
        v = (b[axis] - at) * sign;
      const cross = a.map((c, k) => lerp(c, b[k], u / (u - v)));
      return [...(u >= 0 ? [a] : []), ...(u >= 0 !== v >= 0 ? [cross] : [])];
    });
  return polygon;
}
/** Points no more than a metre apart, for paint to follow the road. */
const fine = (points: number[][]) =>
  points.flatMap((a, i) => {
    if (!i) return [a];
    const b = points[i - 1],
      n = Math.max(1, Math.ceil(Math.hypot(a[0] - b[0], a[1] - b[1])));
    return Array.from({ length: n }, (_, k) =>
      a.map((v, c) => lerp(b[c], v, (k + 1) / n)),
    );
  });
/** The paint of the surveyed stretches, dash by dash as measured. */
export function surveyPaint(path: Path) {
  // Every place drawn is in a stretch, on the road or beside it.
  const height = (x: number, z: number) => {
    const near = nearSurvey(path, x, z);
    if (!near) throw new Error(`paint off the surveyed road at ${x},${z}`);
    return near.y;
  };
  const paint = roadPaint(height, 0.023),
    paving = roadPaint(height, 0.014);
  for (const { stretch } of path.survey?.runs ?? []) {
    const { paint: data } = stretch,
      total = lengthOf(stretch);
    // Through a join the paint keeps its place on the road, which runs off
    // the surveyed line there.
    const at = ([s, w]: number[]): Point => {
      const { x, z } = onSurveyCurve(path, placeAt(path, stretch, s), w);
      return [x, z];
    };
    const along = (from: number, to: number, w: (s: number) => number) => {
      const steps = Math.max(1, Math.ceil(to - from));
      return Array.from({ length: steps + 1 }, (_, k) => {
        const s = lerp(from, to, k / steps);
        return at([s, w(s)]);
      });
    };
    const edge = (sign: number) => (s: number) => {
      const { i, j, t } = placeAt(path, stretch, s);
      return lerp(edgeLineAt(path, i, sign), edgeLineAt(path, j, sign), t);
    };
    const lift = (x: number, z: number) => height(x, z) + 0.023;
    paint.tag("survey/shape");
    const lines = (
      name: string,
      spans: number[][],
      w: (s: number) => number,
      style: { width: number; color?: number },
    ) => {
      const kept = spans
        .map(([a, b]) => [Math.max(0, a), Math.min(total, b)])
        .filter(([a, b]) => b - a > 0.05);
      const gone = claimPieces(
        name,
        kept.map(([a, b]) => ({
          points: along(a, b, w),
          width: style.width,
          color: style.color ?? WHITE,
        })),
        lift,
        // A row of dashes is claimed as the line under them all.
        (i, j) => along(kept[i][0], kept[j][1], w),
      );
      kept.forEach(([a, b], i) => {
        if (!gone[i]) paint.line(along(a, b, w), style, "claimed");
      });
    };
    lines("survey/centre", data.centre, () => 0, {
      width: LINES.centre.width,
    });
    lines("survey/left", data.left, edge(1), { width: LINES.edge.width });
    lines("survey/right", data.right, edge(-1), { width: LINES.edge.width });
    // What these mark was not checked; probably where bicycles ride.
    lines("survey/blue", data.blue, (s) => edge(-1)(s) + 0.2, {
      width: 0.18,
      color: PALE_BLUE,
    });
    paint.tag("survey/curve");
    paint.line(data.curve.map(at), { width: LINES.edge.width });
    paint.tag("survey/shape");
    for (const shape of [...data.hatch, ...data.marks])
      paint.polygon(shape.map(at), WHITE);
    for (const { barM, bars } of data.zebras)
      for (const bar of bars)
        paint.line(fine(bar).map(at), { width: barM }, "bar");
    const painted = data.lines.map(({ points, widthM, color }) => ({
      points: fine(points).map(at),
      width: widthM,
      color: color === "yellow" ? YELLOW : WHITE,
    }));
    const gone = claimPieces("survey/line", painted, lift);
    painted.forEach(({ points, width, color }, i) => {
      if (!gone[i]) paint.line(points, { width, color }, "claimed");
    });
    for (const { at: tail, to, ways } of data.arrows) {
      const [p, q] = [at(tail), at(to)];
      paint.arrow(p, [q[0] - p[0], q[1] - p[1]], ways);
    }
    for (const { points, color } of data.areas) {
      const [low, high] = [Math.min, Math.max].map((f) =>
        f(...points.map((p) => p[0])),
      );
      for (let s = Math.floor(low); s < high; s++)
        for (const [from, to] of [
          [-11, 0],
          [0, 11],
        ]) {
          const piece = slice(slice(points, 0, s, s + 1), 1, from, to);
          paving.polygon(piece.map(at), PAVING[color]);
        }
    }
    paint.tag("survey/stop");
    for (const [a, b] of data.stopLines) paint.stopLine(at(a), at(b));
    paint.tag("survey/shape");
    for (const [s, w] of data.diamonds) {
      const [p, q] = [at([s - 1, w]), at([s + 1, w])];
      paint.diamond(at([s, w]), [q[0] - p[0], q[1] - p[1]]);
    }
  }
  return { paint: paint.geometry(), paving: paving.geometry() };
}

/** The characters painted on the surveyed stretches, one square each. */
export function surveyLetters(path: Path) {
  return (path.survey?.runs ?? []).flatMap(({ stretch }) =>
    stretch.paint.texts.flatMap(({ text, at, direction, sizeM }) => {
      const pitch = sizeM[1] / text.length;
      return [...text].map((char, k) => {
        const s = at[0] + direction * ((text.length - 1) / 2 - k) * pitch;
        // Seen by the driver: top left, top right, bottom left, bottom right.
        const corners = [1, -1].flatMap((up) =>
          [1, -1].map((left) =>
            onSurvey(
              path,
              placeAt(path, stretch, s + (direction * up * pitch * 0.85) / 2),
              at[1] + (direction * left * sizeM[0]) / 2,
            ),
          ),
        );
        shape(
          "survey/letter",
          [0, 1, 3, 2].map((k) => [corners[k].x, corners[k].z]),
          WHITE,
          char,
        );
        return { char, corners };
      });
    }),
  );
}

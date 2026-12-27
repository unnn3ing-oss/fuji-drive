// Road paint from the data of paintdata.ts, for the game, the editor's canvas
// and its warnings alike.
import { cutter } from "./overpaint";
import { LINES, WHITE, WORN, YELLOW, roadPaint, snapLines } from "./roadpaint";
import {
  SHORTEST,
  lengthOf,
  type Line,
  type P,
  type PaintData,
} from "./paintdata";
import { Color, type BufferGeometry } from "three/webgpu";

type Height = (x: number, z: number) => number;

const HEX = { white: WHITE, orange: YELLOW, worn: WORN };
// The joining cannot take a line of no length: such are passed over.
const pieces = (line: P[]) =>
  line
    .slice(1)
    .map((b, i): [P, P] => [line[i], b])
    .filter((piece) => lengthOf(piece) > 1e-6);
const byWidth = (lines: Line[]) => {
  const out = new Map<number, P[][]>();
  for (const l of lines) {
    if (lengthOf(l.points) < SHORTEST) continue;
    if (!out.has(l.width)) out.set(l.width, []);
    out.get(l.width)!.push(l.points);
  }
  return out;
};

/** The three layers of the paint as the data has it, one over another. */
function draw(data: PaintData, height: Height) {
  const traced = roadPaint(height, 0.035),
    faded = roadPaint(height, 0.03),
    edge = roadPaint(height, 0.024);
  const plain = data.lines.filter((l) => !l.role && !l.dash);
  // Ends of solid lines that meet, each other or the side of another, are
  // joined.
  for (const [width, lines] of byWidth(
    plain.filter((l) => l.color === "white"),
  ))
    for (const stroke of snapLines(lines, 0.3))
      traced.line(stroke, { width, color: WHITE });
  for (const l of data.lines) {
    if (l.dash) continue;
    if (l.role === "zone")
      traced.line(l.points, { width: l.width, color: HEX[l.color] });
    else if (l.color === "worn" && l.role !== "edge")
      faded.line(l.points, { width: l.width, color: WORN });
  }
  for (const [width, lines] of byWidth(
    plain.filter((l) => l.color === "orange" && !l.curve),
  ))
    for (const stroke of snapLines(lines.flatMap(pieces), 0.01))
      traced.line(stroke, { width, color: YELLOW });
  // A curve is one smooth stroke already.
  for (const l of plain)
    if (l.color === "orange" && l.curve && lengthOf(l.points) >= SHORTEST)
      traced.line(l.points, { width: l.width, color: YELLOW });
  for (const l of data.lines)
    if (l.dash)
      (l.color === "worn" ? faded : traced).line(l.points, {
        width: l.width,
        dash: l.dash,
        gap: l.gap,
        color: HEX[l.color],
      });
  for (const { outline, holes, color } of data.shapes)
    (color === "worn" ? faded : traced).polygon(outline, HEX[color], holes);
  for (const h of data.hatches)
    traced.hatch(h.outline, [Math.sin(h.heading), -Math.cos(h.heading)], {
      angle: h.angle,
      width: h.width,
      pitch: h.pitch,
      border: LINES.edge.width,
    });
  for (const l of data.lines) {
    if (l.dash) continue;
    if (l.role === "stop")
      traced.line(l.points, { width: l.width, color: HEX[l.color] });
    if (l.role === "edge")
      edge.line(l.points, { width: l.width, color: HEX[l.color] });
  }
  return {
    traced: traced.geometry(),
    faded: faded.geometry(),
    edge: edge.geometry(),
  };
}

/**
 * Orange is always on top: the footprint of the data's orange lines, and of
 * those going on outside the area. The function given back cuts it out of white
 * or worn paint. Orange figures are lettering, not lines, and cover nothing.
 */
export function orangeCover(data: PaintData) {
  const lines = data.lines.filter((l) => l.color === "orange"),
    outside = data.outside.filter((l) => l.color === "orange");
  // Edits leave what they do not touch as it was, so the footprint of the same
  // orange lines is kept.
  const same = (a: unknown[], b: unknown[]) =>
    a.length === b.length && a.every((item, i) => item === b[i]);
  if (last && same(last.lines, lines) && same(last.outside, outside))
    return last.cover;
  const { traced, edge } = draw(
    {
      ...data,
      lines: [
        ...lines,
        ...outside.map((l, i) => ({ ...l, id: `outside-${i}` })),
      ],
      shapes: [],
      hatches: [],
    },
    () => 0,
  );
  const cut = cutter([traced, edge]);
  const amber = new Color(YELLOW);
  const cover = (geometry: BufferGeometry) => {
    const color = geometry.getAttribute("color");
    // The orange itself is left as it is.
    return cut(
      geometry,
      color &&
        ((i) =>
          Math.abs(color.getX(i) - amber.r) < 1e-3 &&
          Math.abs(color.getY(i) - amber.g) < 1e-3),
    );
  };
  last = { lines, outside, cover };
  return cover;
}
let last:
  | {
      lines: unknown[];
      outside: unknown[];
      cover: (geometry: BufferGeometry) => BufferGeometry;
    }
  | undefined;

/**
 * `traced`: the junction's paint. `faded`: older paint under it. `edge`: the
 * edge lines running on along the roads. Texts are not here: they are sheets.
 * What orange covers of the others is cut away.
 */
export function buildPaint(data: PaintData, height: Height) {
  const { traced, faded, edge } = draw(data, height),
    cut = orangeCover(data);
  return { traced: cut(traced), faded: cut(faded), edge: cut(edge) };
}

// Road paint from the data of paintdata.ts, for the game, the editor's canvas
// and its warnings alike.
import { LINES, WHITE, WORN, YELLOW, roadPaint, snapLines } from "./roadpaint";
import {
  SHORTEST,
  lengthOf,
  type Line,
  type P,
  type PaintData,
} from "./paintdata";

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

/**
 * `traced`: the junction's paint. `faded`: older paint under it. `edge`: the
 * edge lines running on along the roads. Texts are not here: they are sheets.
 */
export function buildPaint(data: PaintData, height: Height) {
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
    plain.filter((l) => l.color === "orange"),
  ))
    for (const stroke of snapLines(lines.flatMap(pieces), 0.01))
      traced.line(stroke, { width, color: YELLOW });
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

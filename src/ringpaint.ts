// The ring's own lines: centre, lane and edge lines, where no survey and no
// junction paints its own. For the game and the editor alike (paintcollect.ts).
import type * as T from "three/webgpu";
import {
  flat,
  inPolygon,
  laneDividerAt,
  onOtherRoad,
  roadPoint,
  type Path,
} from "./network";
import { ringCovered, ringSpans, roadPaintData } from "./northpaint";
import { orangeCover } from "./paintdraw";
import { LINES, roadPaint } from "./roadpaint";
import { NO_PASSING, span } from "./rules";
import { edgeLineAt, inSurvey, lengthOf } from "./survey";

export function ringPaint({
  ring,
  paths,
  centers,
  areas,
  r137,
  crossings,
  closest,
}: {
  ring: Path;
  paths: Path[];
  centers: T.Vector3[];
  /** Where junctions and the like paint, or nothing does. */
  areas: number[][][];
  r137: { owns: (p: T.Vector3) => boolean };
  /** Ring points of the crossings. */
  crossings: number[];
  closest: (p: any) => number;
}) {
  const { pts } = ring,
    n = pts.length,
    spans = ringSpans(ring);
  const junction = (p: T.Vector3) =>
    centers.some((c, i) => flat(c, p) < [14, 12, 8][i]);
  // Centre line: white dashes, solid yellow where passing across is banned.
  const banned = new Set(
    NO_PASSING.flatMap(([from, to]) =>
      span(
        closest({ x: from[0], y: 0, z: from[1] }),
        closest({ x: to[0], y: 0, z: to[1] }),
        n,
      ),
    ),
  );
  const leg = span(closest(centers[0]), closest(centers[2]), n);
  // One way north between the junction and the slip end: a lane line.
  for (const i of leg) banned.delete(i);
  // The surveyed paint takes over at the very start of its stretch.
  const unsurveyed = (i: number) =>
    !inSurvey(ring, i) &&
    !(ring.survey.rows[i]?.s > 0 && !inSurvey(ring, i + 1));
  /** Whether point i lies inside a stretch, short of its far end. */
  const inside = (i: number) => {
    const row = ring.survey.rows[i];
    return !!row && row.s > 0 && row.s < lengthOf(row.stretch);
  };
  const upTo = (i: number) => {
    const [a, b] = [ring.survey.rows[i], ring.survey.rows[(i + 1) % n]];
    return a && b && a.s < 0 && b.s > 0 ? -a.s / (b.s - a.s) : 1;
  };
  const clear = (i) =>
    !junction(pts[i]) &&
    !areas.some((o) => inPolygon(pts[i].x, pts[i].z, o)) &&
    !ringCovered(spans, 0, i) &&
    !r137.owns(pts[i]) &&
    unsurveyed(i) &&
    crossings.every((c) => Math.min((c - i + n) % n, (i - c + n) % n) > 1);
  const markingsMesh = roadPaint(() => 0, 0.023);
  const divider = (i: number) => laneDividerAt(ring, i);
  const central = (i: number) => divider(i) ?? 0;
  const visible = (i: number) =>
    clear(i) && divider(i) !== undefined && divider((i + 1) % n) !== undefined;
  const oneWay = new Set(leg);
  markingsMesh.tag("ring/centre");
  markingsMesh.pathLine(
    ring,
    central,
    LINES.centre,
    (i) => visible(i) && !banned.has(i) && !oneWay.has(i),
    upTo,
  );
  markingsMesh.tag("ring/lane");
  markingsMesh.pathLine(
    ring,
    central,
    LINES.laneShort,
    (i) => visible(i) && oneWay.has(i),
  );
  markingsMesh.tag("ring/no-passing");
  markingsMesh.pathLine(
    ring,
    central,
    LINES.noPassing,
    (i) => visible(i) && banned.has(i),
    upTo,
  );
  // Edge lines stop at junction outlines and where another road joins.
  for (let s of [-1, 1]) {
    const edge = (i: number) => edgeLineAt(ring, i, s);
    const open = pts.map((p, i) => {
      const q = roadPoint(ring, i, edge(i));
      return (
        !onOtherRoad(q, ring, paths) &&
        !areas.some((o) => inPolygon(q.x, q.z, o))
      );
    });
    markingsMesh.tag(s > 0 ? "ring/edge-left" : "ring/edge-right");
    markingsMesh.pathLine(
      ring,
      edge,
      LINES.edge,
      (i) =>
        open[i] &&
        open[(i + 1) % n] &&
        // In the data file's area (northpaint.ts).
        !(i >= spans.far && i < spans.to) &&
        // Past the far end of a stretch the lake-side line carries straight on.
        (s < 0
          ? !inSurvey(ring, i) && !(inside(i) && !inSurvey(ring, i + 1))
          : unsurveyed(i)),
      upTo,
    );
  }
  // The data file's orange lines lie on top of everything (paintdraw.ts).
  return orangeCover(roadPaintData(ring))(markingsMesh.geometry());
}

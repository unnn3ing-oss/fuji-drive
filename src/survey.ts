// Stretches of the ring laid out from the prefecture's road scan, its airborne
// scan and its aerial photos, by tools/survey_trace.py and survey_photo.py, and
// loaded with the map from public/ring-survey.json. A place in a stretch is `s`
// metres along its reference line from its first vertex, which is the painted
// centre line where there is one, and `w` metres to the left of it. Over
// `blendM` metres at both ends the survey fades into the estimated road, so
// everything outside a stretch stays exactly as it was. No rendering here, so
// Node can test it.
import * as T from "three/webgpu";
import { rise, type Crossfall } from "./crossfall";
import { alignedSection, type Aligned } from "./ringalign";
import {
  LEGACY_HALF_WIDTH,
  type CrossSection,
  type Evidence,
  type LaneSpec,
  type RoadSection,
  northApproach,
} from "./crosssection";
import { LAKE, WATER_Y, northDistance, roadEdge, type Path } from "./network";

export type SideName = "left" | "right";
export type Side = {
  rows: number[][]; // every metre, in the order of `columns`
  open: number[][]; // without a kerb, at the mouths of side roads
  walks: number[][];
  grass: number[][]; // no walk behind the edge of the road
  decks: number[][]; // paved in grey, on the small bridges
  grey: number[][];
};
export type Mouth = { side: SideName; near: number[]; far: number[] };
/** One painted line; without a colour it is white. */
export type PaintedLine = {
  widthM: number;
  color?: string;
  points: number[][];
};
export type RoadText = {
  text: string; // its first character lies farthest from the driver
  at: number[]; // the middle
  direction: number; // of the traffic that reads it, along the ring or against
  sizeM: number[]; // across and along
};
export type Stretch = {
  id: string;
  blendM: number[]; // metres of the join at the start and at the end
  exactM: number[]; // where the survey counts in full
  evidence: (Evidence & { s?: number[] })[];
  rows: number[][]; // in the order of ROW
  paint: {
    centre: number[][];
    left: number[][];
    right: number[][];
    blue: number[][];
    curve: number[][];
    hatch: number[][][];
    zebras: { id: string; barM: number; bars: number[][][] }[];
    stopLines: number[][][];
    diamonds: number[][];
    marks: number[][][];
    lines: PaintedLine[];
    arrows: { at: number[]; to: number[]; ways: string }[];
    areas: { color: string; points: number[][] }[]; // coloured paving
    texts: RoadText[];
  };
  /** Lanes outside the through lane to drive in; others are for turning. */
  outerLanes: (Pick<LaneSpec, "id" | "type"> & {
    side: SideName;
    s: number[];
  })[];
  /** What the game needs there for now and the real road does not have. */
  provisional: { field: string; s: number[]; why: string }[];
  sides: Record<SideName, Side>;
  verges: number[][][];
  mouths: Mouth[];
};

// Columns of a stretch's rows.
const ROW = {
  x: 0,
  z: 1,
  altitude: 2,
  leftSlope: 3, // per cent, the height gained per metre to the left
  rightSlope: 4,
  leftLine: 5,
  leftKerb: 6,
  rightLine: 7,
  rightKerb: 8,
  s: 9,
  leftIn: 10, // the southbound through lane, between these
  leftOut: 11,
  rightIn: 12, // and the northbound one
  rightOut: 13,
};
const EDGE_LINE = LEGACY_HALF_WIDTH - 0.4; // of the estimated road

/** Where a ring point lies in a stretch. */
export type SurveyRow = {
  stretch: Stretch;
  s: number;
  k: number; // weight of the survey against the estimate
  shift: number; // offset of the surveyed centre line from the point
};
export type Survey = {
  rows: (SurveyRow | undefined)[];
  runs: { stretch: Stretch; from: number; to: number }[]; // ring points
};

const { lerp, clamp, smoothstep } = T.MathUtils;
export const lengthOf = (stretch: Stretch) => stretch.rows.at(-1)![ROW.s];

/** Every metre of a stretch, as its walks were measured. */
export function stationsOf(stretch: Stretch) {
  const total = lengthOf(stretch);
  return [...Array(Math.floor(total) + 1).keys(), total];
}

/** Where the sides of a surveyed road are cut across: every metre, and at the
 * ring's own points, where the paving's edge turns. A walk laid straight past
 * one leaves a sliver open beside it. */
export function sideStations(path: Path, stretch: Stretch) {
  const total = lengthOf(stretch);
  return [
    ...stationsOf(stretch),
    ...path.survey!.rows.flatMap((row) =>
      row?.stretch === stretch && row.s > 0 && row.s < total ? [row.s] : [],
    ),
  ]
    .sort((a, b) => a - b)
    .filter((s, i, all) => !i || s - all[i - 1] > 0.02);
}

/** Values of a table at s, whose key column is evenly rising. */
function sample(rows: number[][], s: number, key: number | undefined) {
  const at = (i: number) => (key === undefined ? i : rows[i][key]);
  let lo = 0,
    hi = rows.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (at(mid) <= s) lo = mid;
    else hi = mid;
  }
  const t = clamp((s - at(lo)) / (at(hi) - at(lo)), 0, 1);
  return rows[lo].map((v, i) => lerp(v, rows[hi][i], t));
}

/** The surveyed road at a station. */
export function surveyed(stretch: Stretch, s: number) {
  const v = sample(stretch.rows, s, ROW.s);
  return Object.fromEntries(
    Object.entries(ROW).map(([name, i]) => [name, v[i]]),
  ) as Record<keyof typeof ROW, number>;
}

/** Station and offset of a map place; stations run on past both ends. */
export function locate(stretch: Stretch, x: number, z: number) {
  const { rows } = stretch;
  let best = { s: 0, w: 0, gap: Infinity, nx: 0, nz: 0 };
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1],
      b = rows[i],
      u = b[0] - a[0],
      v = b[1] - a[1],
      long = Math.hypot(u, v);
    let t = ((x - a[0]) * u + (z - a[1]) * v) / (long * long);
    if (i > 1) t = Math.max(0, t);
    if (i < rows.length - 1) t = Math.min(1, t);
    const dx = x - a[0] - u * t,
      dz = z - a[1] - v * t,
      gap = Math.hypot(dx, dz);
    if (gap >= best.gap) continue;
    const nx = v / long,
      nz = -u / long;
    best = {
      s: lerp(a[ROW.s], b[ROW.s], t),
      w: dx * nx + dz * nz,
      gap,
      nx,
      nz,
    };
  }
  return best;
}

/** Move the ring's points onto the surveyed line and height, in place. */
export function surveyRing(pts: T.Vector3[], stretches: Stretch[]): Survey {
  const rows: Survey["rows"] = pts.map(() => undefined);
  const runs: Survey["runs"] = [];
  for (const stretch of stretches) {
    const total = lengthOf(stretch),
      near: number[] = [];
    pts.forEach((p, i) => {
      const { s, w, nx, nz } = locate(stretch, p.x, p.z);
      // Two points past each end, so a place on it lies between points.
      if (Math.abs(w) > 6 || s < -7 || s > total + 7) return;
      const [start, end] = stretch.blendM;
      const k = Math.min(
        smoothstep(s, 0, start),
        smoothstep(total - s, 0, end),
      );
      p.x -= nx * w * k;
      p.z -= nz * w * k;
      const y = surveyed(stretch, s).altitude - LAKE + WATER_Y;
      p.y = lerp(p.y, y, k);
      rows[i] = { stretch, s, k, shift: -w * (1 - k) };
      near.push(i);
    });
    // A stretch never holds the ring's first point.
    if (near.length)
      runs.push({ stretch, from: near[0], to: near[near.length - 1] });
  }
  return { rows, runs };
}

/** The surveyed crossfall in place of the estimate, faded at the ends. */
export function surveySlopes(estimate: Crossfall[], survey: Survey) {
  return estimate.map((slope, i): Crossfall => {
    const row = survey.rows[i];
    if (!row?.k) return slope;
    const { leftSlope, rightSlope } = surveyed(row.stretch, row.s);
    return {
      crownPercent: lerp(
        slope.crownPercent,
        (rightSlope - leftSlope) / 2,
        row.k,
      ),
      superelevationPercent: lerp(
        slope.superelevationPercent,
        (leftSlope + rightSlope) / 2,
        row.k,
      ),
    };
  });
}

/**
 * The base section cut open, with one section for each point that is surveyed
 * or on the measured alignment.
 */
export function surveySections(
  path: Path,
  survey: Survey,
  aligned: (Aligned | undefined)[] = [],
): RoadSection[] {
  const [base] = path.sections;
  const out: RoadSection[] = [];
  let from = 0;
  path.pts.forEach((_, i) => {
    const row = survey.rows[i],
      measured = aligned[i];
    if (!row?.k && !measured) return;
    const startS = path.stations[i];
    if (from < startS)
      out.push({
        ...base,
        id: base.id + ":" + out.length,
        startS: from,
        endS: startS,
      });
    from = path.stations[i + 1] ?? path.lengthM;
    const own = measured
      ? alignedSection(base.crossSection, measured)
      : base.crossSection;
    out.push({
      ...base,
      id: `${row?.k ? row.stretch.id : "align"}:${i}`,
      startS,
      endS: from,
      crossSection: row?.k
        ? blended(northApproach(own, northDistance(path, startS)), row)
        : own,
      evidence: row?.k
        ? row.stretch.evidence.filter(
            ({ s }) => !s || (row.s >= s[0] && row.s <= s[1]),
          )
        : [
            {
              field: "alignment",
              source: "mms",
              reference: "public/ring-align.json",
            },
          ],
      surveyed: !!row?.k,
    });
  });
  out.push({ ...base, startS: from });
  return out;
}

function blended(base: CrossSection, { stretch, s, k }: SurveyRow) {
  const v = surveyed(stretch, s);
  const old = (id: string) => base.lanes.find((l) => l.id === id)?.widthM ?? 0;
  const mix = (estimate: number, line: number) =>
    lerp(estimate, Math.abs(line), k);
  const outer = (side: SideName) =>
    stretch.outerLanes.find(
      (l) => l.side === side && s >= l.s[0] && s <= l.s[1],
    ) ?? { id: side + "-outer", type: "turn" as const };
  // Outwards from the reference line on either side.
  const [left, right] = (["left", "right"] as const).map((side) => {
    const lane = side === "left" ? "forward" : "backward",
      name = outer(side),
      through = old(lane);
    const at = [
      mix(0, v[`${side}In`]),
      mix(through, v[`${side}Out`]),
      mix(through + old(name.id), v[`${side}Line`]),
    ];
    const lanes: LaneSpec[] = [
      { id: side + "-inner", type: "turn" as const, widthM: at[0] },
      { id: lane, type: "driving" as const, widthM: at[1] - at[0] },
      { id: name.id, type: name.type, widthM: at[2] - at[1] },
    ].map((l) => ({ ...l, direction: lane }));
    const paved = mix(
      side === "left" ? base.pavedLeftM : base.pavedRightM,
      v[`${side}Kerb`],
    );
    return {
      paved,
      lanes: lanes.filter((l) => l.widthM > 1e-3),
      margin: [{ type: "paved-margin" as const, widthM: paved - at[2] }],
    };
  });
  return {
    ...base,
    pavedLeftM: left.paved,
    pavedRightM: right.paved,
    lanes: [...left.lanes.reverse(), ...right.lanes],
    leftSide: left.margin,
    rightSide: right.margin,
  };
}

/** A station between two ring points. */
export type Place = {
  i: number;
  j: number;
  t: number;
  s: number;
  k: number;
  shift: number;
  stretch: Stretch;
};
export function between(
  survey: Survey | undefined,
  i: number,
  j: number,
  t: number,
): Place | undefined {
  const a = survey?.rows[i],
    b = survey?.rows[j];
  if (!a || !b || a.stretch !== b.stretch) return;
  const total = lengthOf(a.stretch);
  let s = lerp(a.s, b.s, t);
  // The end of a line drawn at the very end may lie a hair outside.
  if (s < -0.3 || s > total + 0.3) return;
  s = clamp(s, 0, total);
  return {
    i,
    j,
    t,
    s,
    k: lerp(a.k, b.k, t),
    shift: lerp(a.shift, b.shift, t),
    stretch: a.stretch,
  };
}

/** The ring points either side of a station. */
export function placeAt(path: Path, stretch: Stretch, s: number): Place {
  const { rows, runs } = path.survey!;
  const run = runs.find((r) => r.stretch.id === stretch.id)!;
  let lo = run.from,
    hi = run.to;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (rows[mid]!.s <= s) lo = mid;
    else hi = mid;
  }
  const a = rows[lo]!,
    b = rows[hi]!,
    t = clamp((s - a.s) / (b.s - a.s), 0, 1);
  return {
    i: lo,
    j: hi,
    t,
    s,
    k: lerp(a.k, b.k, t),
    shift: lerp(a.shift, b.shift, t),
    stretch,
  };
}

const slab = (path: Path, { i, j, t }: Place, w: number) =>
  lerp(rise(path.slopes?.[i], w), rise(path.slopes?.[j], w), t);

/**
 * The cross profile outwards from the edge of the paving on one side, as
 * [offset from the ring point, height above the road's centre]: edge, foot and
 * top of the kerb, its back, the walk, its outer edge, and the far end of the
 * mouths.
 */
export function sideNodes(path: Path, place: Place, side: SideName) {
  const sign = side === "left" ? 1 : -1,
    { i, j, t, k, shift, s } = place;
  const edge = lerp(roadEdge(path, i, sign), roadEdge(path, j, sign), t),
    level = slab(path, place, edge);
  const [kerb, gutter, top, inner, back, backY, outer, outerY, farY] = sample(
    place.stretch.sides[side].rows,
    s,
    undefined,
  );
  // Through a join the walk keeps its height above the edge of the road.
  const drop = (1 - k) * (level - gutter);
  let last = Math.abs(edge);
  const out = (w: number, least = 0) =>
    sign * (last = Math.max(last + least, sign * (w + shift)));
  const foot = out(kerb);
  const flush = Math.abs(foot - edge) < 0.03;
  return {
    edge: [edge, level],
    foot: [foot, flush ? level : gutter + drop],
    top: [foot, Math.max(top + drop, flush ? level : -9)],
    kerb: [out(kerb, 0.2), top + drop],
    inner: [out(kerb, 0.15), inner + drop],
    back: [out(back, 0.05), backY + drop],
    outer: [out(outer, 0.05), outerY + drop],
    far: [sign * Math.max(last + 0.05, 10.4), farY + drop],
  };
}
export type SideNodes = ReturnType<typeof sideNodes>;

/** Height above the road's centre at an offset, off the paving as well. */
export function riseAt(path: Path, place: Place, w: number) {
  const nodes = sideNodes(path, place, w < 0 ? "right" : "left");
  if (Math.abs(w) <= Math.abs(nodes.edge[0])) return slab(path, place, w);
  let [a, y] = nodes.edge;
  for (const [b, v] of Object.values(nodes)) {
    if (Math.abs(w) <= Math.abs(b))
      return b === a ? v : lerp(y, v, (w - a) / (b - a));
    [a, y] = [b, v];
  }
  return y;
}

/** The place `w` metres left of the road's centre at a station. */
export function onSurvey(
  path: Path,
  place: Place,
  w: number,
  y = riseAt(path, place, w),
) {
  const { i, j, t } = place;
  const p = path.pts[i].clone().addScaledVector(path.side[i], w),
    q = path.pts[j].clone().addScaledVector(path.side[j], w);
  p.lerp(q, t);
  p.y = lerp(path.pts[i].y, path.pts[j].y, t) + y;
  return p;
}

/**
 * As `onSurvey`, for paint: the ring's points are 3 m apart, and a line laid
 * straight from one to the next shows each of them on a bend. This follows the
 * curve through them, at most a few centimetres off the chord.
 */
export function onSurveyCurve(path: Path, place: Place, w: number) {
  const { i, j, t } = place,
    n = path.pts.length;
  const p = onSurvey(path, place, w, 0);
  const a = path.pts[(i - 1 + n) % n],
    b = path.pts[i],
    c = path.pts[j],
    d = path.pts[(j + 1) % n];
  // Catmull-Rom less the chord itself.
  const bow = (k: "x" | "z") => {
    const ends = ((1 - t) * (c[k] - a[k]) - t * (d[k] - b[k])) / 2;
    return t * (1 - t) * (ends - (c[k] - b[k]) * (1 - 2 * t));
  };
  p.x += bow("x");
  p.z += bow("z");
  return p;
}

/**
 * The surveyed row a map place lies on, with its offset from the road's centre
 * and the height there. `i` is a ring point near it, if one is known.
 */
export function nearSurvey(path: Path, x: number, z: number, i?: number) {
  const { pts, side, survey } = path;
  for (const run of survey?.runs ?? []) {
    let near = i;
    if (near === undefined) {
      let best = 40;
      for (let k = run.from; k <= run.to; k++) {
        const d = Math.hypot(pts[k].x - x, pts[k].z - z);
        if (d < best) [best, near] = [d, k];
      }
    }
    if (near === undefined || near < run.from || near > run.to) continue;
    for (const a of [near, near - 1]) {
      const b = a + 1;
      if (a < run.from || b > run.to) continue;
      // Between the two rows, by the distance to each.
      const u = (x - pts[a].x) * -side[a].z + (z - pts[a].z) * side[a].x,
        v = (x - pts[b].x) * -side[b].z + (z - pts[b].z) * side[b].x;
      if (u < -1e-3 || v > 1e-3) continue;
      const t = clamp(u / (u - v), 0, 1);
      const place = between(survey, a, b, t);
      if (!place) continue;
      const w = lerp(
        (x - pts[a].x) * side[a].x + (z - pts[a].z) * side[a].z,
        (x - pts[b].x) * side[b].x + (z - pts[b].z) * side[b].z,
        t,
      );
      const base = lerp(pts[a].y, pts[b].y, t);
      return { place, w, base, y: base + riseAt(path, place, w) };
    }
  }
}

/** Whether the ring from point i to the next lies wholly in a stretch. */
export function inSurvey(path: Path, i: number) {
  const n = path.pts.length;
  const row = path.survey?.rows[((i % n) + n) % n],
    next = path.survey?.rows[(((i + 1) % n) + n) % n];
  return (
    !!row && !!next && row.s >= 0 && next.s <= lengthOf(row.stretch) + 1e-6
  );
}

/** Offset of the painted edge line, estimated or surveyed. */
export function edgeLineAt(path: Path, i: number, sign: number) {
  const row = path.survey?.rows[i];
  if (!row?.k) return roadEdge(path, i, sign) - sign * 0.4;
  const v = surveyed(row.stretch, row.s);
  return (
    sign * lerp(EDGE_LINE, Math.abs(sign > 0 ? v.leftLine : v.rightLine), row.k)
  );
}

/**
 * Metres from a surveyed stop line to the signal at ring point `node`, for
 * traffic along the ring (1) or against it (-1), if there is one within 30 m.
 */
export function surveyedStop(path: Path, node: number, direction: number) {
  const { x, z } = path.pts[node];
  for (const { stretch } of path.survey?.runs ?? []) {
    const { s, gap } = locate(stretch, x, z);
    if (gap > 6) continue;
    for (const [[a, w]] of stretch.paint.stopLines) {
      const before = (s - a) * direction;
      // Traffic keeps left: its line lies on its own side.
      if (before > 0 && before < 30 && Math.max(w * direction, 0) > 1)
        return before;
    }
  }
}

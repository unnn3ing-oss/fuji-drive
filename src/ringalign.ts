// The ring's alignment where it has been measured but not yet traced: centre
// line, height, paved width and crossfall every 2 m, from tools/ring_align.py
// and loaded with the map from public/ring-align.json. The ring's points move
// onto it before the survey is laid (survey.ts), whose fade then starts on the
// measured road. The paint is still the estimate's, following the new line. No
// rendering here, so Node can test it.
import * as T from "three/webgpu";
import { interpolateSlope, type Crossfall } from "./crossfall";
import { LEGACY_HALF_WIDTH, type CrossSection } from "./crosssection";
import { LAKE, WATER_Y } from "./network";

export type Align = {
  blendM: number; // of the fade in at the first row
  columns: string[];
  rows: number[][];
};
/** What a ring point takes from the alignment; the weight fades in. */
export type Aligned = {
  k: number;
  leftSlope: number; // per cent, the height gained per metre to the left
  rightSlope: number;
  pavedLeft: number; // already weighted
  pavedRight: number;
};

const { lerp, clamp, smoothstep } = T.MathUtils;
const REACH = 2; // metres from the reference line a point of the ring may lie

/**
 * Move the points of the estimated ring onto the measured road, in place. The
 * end needs no fade: the survey takes over there (the file runs 16 m into it).
 */
export function alignRing(
  pts: T.Vector3[],
  align: Align,
): (Aligned | undefined)[] {
  const at = (name: string) => align.columns.indexOf(name);
  const S = at("s"),
    X = at("x"),
    Z = at("z");
  const { rows } = align;
  const xs = rows.map((r) => r[X]),
    zs = rows.map((r) => r[Z]);
  const box = [
    Math.min(...xs) - REACH,
    Math.max(...xs) + REACH,
    Math.min(...zs) - REACH,
    Math.max(...zs) + REACH,
  ];
  return pts.map((p) => {
    if (p.x < box[0] || p.x > box[1] || p.z < box[2] || p.z > box[3]) return;
    let best = REACH,
      found: [number, number] | undefined;
    for (let i = 1; i < rows.length; i++) {
      const u = xs[i] - xs[i - 1],
        v = zs[i] - zs[i - 1],
        t = ((p.x - xs[i - 1]) * u + (p.z - zs[i - 1]) * v) / (u * u + v * v);
      // A little over, for a point abreast of a bend in the line.
      if (t < -0.05 || t > 1.05) continue;
      const gap = Math.hypot(p.x - xs[i - 1] - u * t, p.z - zs[i - 1] - v * t);
      if (gap < best) [best, found] = [gap, [i, clamp(t, 0, 1)]];
    }
    if (!found) return;
    const [i, t] = found;
    const value = (name: string) =>
      lerp(rows[i - 1][at(name)], rows[i][at(name)], t);
    const s = lerp(rows[i - 1][S], rows[i][S], t);
    const k = smoothstep(s - rows[0][S], 0, align.blendM);
    p.x = lerp(p.x, value("cx"), k);
    p.z = lerp(p.z, value("cz"), k);
    p.y = lerp(p.y, value("altitude") - LAKE + WATER_Y, k);
    return {
      k,
      leftSlope: value("leftSlope"),
      rightSlope: value("rightSlope"),
      pavedLeft: lerp(LEGACY_HALF_WIDTH, value("pavedLeft"), k),
      pavedRight: lerp(LEGACY_HALF_WIDTH, value("pavedRight"), k),
    };
  });
}

/** The measured crossfall in place of the estimate. */
export function alignSlopes(
  estimate: Crossfall[],
  aligned: (Aligned | undefined)[],
) {
  return estimate.map((slope, i): Crossfall => {
    const a = aligned[i];
    return a
      ? interpolateSlope(
          slope,
          {
            crownPercent: (a.rightSlope - a.leftSlope) / 2,
            superelevationPercent: (a.leftSlope + a.rightSlope) / 2,
          },
          a.k,
        )
      : slope;
  });
}

/** The base section at the measured widths, with lanes that fit them. */
export function alignedSection(base: CrossSection, a: Aligned): CrossSection {
  const side = (paved: number, lane: CrossSection["lanes"][number]) => {
    const widthM = Math.min(lane.widthM, paved - 0.1);
    return {
      lane: { ...lane, widthM },
      margin: [{ type: "paved-margin" as const, widthM: paved - widthM }],
    };
  };
  const left = side(a.pavedLeft, base.lanes[0]),
    right = side(a.pavedRight, base.lanes[1]);
  return {
    ...base,
    pavedLeftM: a.pavedLeft,
    pavedRightM: a.pavedRight,
    lanes: [left.lane, right.lane],
    leftSide: left.margin,
    rightSide: right.margin,
  };
}

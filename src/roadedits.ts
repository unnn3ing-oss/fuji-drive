// Lays the player's road widths (roadeditsdata.ts) onto the ring's cross
// sections: the one place it is done. Paving, collision, edge lines, AI lanes,
// reset and the small map all ask the sections, so they follow. Only the
// ordinary ring road may be widened or narrowed; everything built or measured
// round a particular place is refused. No rendering, so Node can test it.
import * as T from "three/webgpu";
import {
  emptyEdits,
  validate,
  type RoadEdit,
  type RoadEdits,
  type XZ,
} from "./roadeditsdata";
import PROJECT from "./road-data/road-edits.json" with { type: "json" };
import MUSEUM from "../tools/survey-traces/museum-paint.json" with { type: "json" };
import { LEGACY_HALF_WIDTH, type CrossSection, type RoadSection } from "./crosssection";
import { flat, inPolygon, northDistance, ROUTE_WIDTH_END, type Path } from "./network";
import { CROSSINGS, LAKESIDE, SIGNALS } from "./rules";
import { TUNNELS } from "./tunnels";
import { laid as interchange } from "./interchange";
import * as tunnel from "./oisaka";

/** Half widths of the paving, metres from the centre line. Narrower, a lane
 * (the half width less its 0.46 m margin) would not take the AI's widest car
 * between the lines; wider is not a two-lane road any more. */
export const MIN_HALF = 2.8,
  MAX_HALF = 5,
  /** The most an edge may move in per metre of road. */
  MAX_TAPER = 0.25,
  SHORTEST = 15,
  LONGEST = 1000;
export const BASE_HALF = LEGACY_HALF_WIDTH;

export type Problem = {
  id: string;
  /** `conflict`: the road it was drawn on has changed. */
  kind: "conflict" | "reject";
  why: string;
  p?: XZ;
};

let chosen: RoadEdits | undefined;
/** The widths the game builds with: a draft's, or else the project's. */
export const roadEdits = () => (chosen ??= validate(PROJECT));
export const useRoadEdits = (data: RoadEdits | undefined) => (chosen = data);

/** What the road is laid among, to tell where it may not be touched. */
export type Around = {
  links: Path[];
  centers: T.Vector3[];
  bridge: number[][];
};

/** Says of a ring point why its width may not be changed, or nothing. */
export function zones(ring: Path, { links, centers, bridge }: Around) {
  const n = ring.pts.length;
  const at = (x: number, z: number) => new T.Vector3(x, 0, z);
  const nearest = (p: T.Vector3) =>
    ring.pts.reduce((b, q, i) => (flat(q, p) < flat(ring.pts[b], p) ? i : b), 0);
  const curve = (line: number[][]) => {
    const c = new T.CatmullRomCurve3(line.map(([x, z]) => at(x, z)));
    return c.getSpacedPoints(Math.ceil(c.getLength() / 3));
  };
  const others = [...links.flatMap((l) => l.pts), ...curve(bridge), ...curve(LAKESIDE)];
  const marks = [...SIGNALS, ...CROSSINGS].map(([x, z]) => at(x, z));
  const bores = TUNNELS.map((portals) =>
    portals.map(([x, z]) => nearest(at(x, z))).sort((a, b) => a - b),
  );
  const surveyed = ring.survey?.rows ?? [];
  return (i: number): string | undefined => {
    const p = ring.pts[i];
    if (i < 3 || i > n - 4) return "環線接頭（里程 0）";
    for (let k = i - 4; k <= i + 4; k++)
      if (surveyed[(k + n) % n]) return "實測重建路段（照車載掃描）";
    if (
      inPolygon(p.x, p.z, MUSEUM.area) ||
      interchange.range(p.x, p.z) ||
      tunnel.range(p.x, p.z)
    )
      return "美術館交流道、追坂隧道一帶";
    if (centers[0] && flat(p, centers[0]) < 190) return "大橋北端路口與漸變段";
    if (
      ring.northStation !== undefined &&
      northDistance(ring, ring.stations[i]) < ROUTE_WIDTH_END + 30
    )
      return "國道 137 號加寬與接近段";
    if (centers[1] && flat(p, centers[1]) < 90) return "大橋南端路口";
    if (centers[2] && flat(p, centers[2]) < 60) return "路口與漸變段";
    if (marks.some((q) => flat(p, q) < 40)) return "號誌或斑馬線前後";
    if (bores.some(([a, b]) => i >= a - 10 && i <= b + 10))
      return "隧道與洞口前後";
    if (others.some((q) => flat(p, q) < 16))
      return "靠近其他道路（大橋、連接道、湖畔路）";
  };
}

/** The ring point at an end of a stretch, if it is still where it was. */
function endAt(ring: Path, [x, z]: XZ) {
  const p = new T.Vector3(x, 0, z);
  const i = ring.pts.reduce(
    (b, q, k) => (flat(q, p) < flat(ring.pts[b], p) ? k : b),
    0,
  );
  return flat(ring.pts[i], p) < 1.5 ? i : undefined;
}

/** Where a stretch lies on this road, or why it no longer does. */
export function locateEdit(ring: Path, edit: RoadEdit) {
  const a = endAt(ring, edit.from),
    b = endAt(ring, edit.to);
  if (a === undefined || b === undefined)
    return { why: "起點或終點已不在環線上" };
  if (b <= a || b - a + 1 !== edit.base.length)
    return { why: "原道路已改變（點數不同）" };
  const moved = edit.base.some(
    ([x, z], k) => Math.hypot(ring.pts[a + k].x - x, ring.pts[a + k].z - z) > 0.3,
  );
  if (moved || Math.abs(ring.stations[b] - ring.stations[a] - edit.length) > 1)
    return { why: "原道路已改變（位置不同）" };
  return { a, b };
}

/** The half widths `s` metres into a stretch: from the road's own at both
 * ends, easing from each handle to the next. */
export function widthsAt(edit: Pick<RoadEdit, "handles" | "length">, s: number) {
  const knots = [
    { at: 0, left: BASE_HALF, right: BASE_HALF },
    ...edit.handles,
    { at: edit.length, left: BASE_HALF, right: BASE_HALF },
  ];
  let i = 1;
  while (i < knots.length - 1 && knots[i].at < s) i++;
  const [a, b] = [knots[i - 1], knots[i]];
  const t = T.MathUtils.smoothstep(s, a.at, b.at);
  return {
    left: T.MathUtils.lerp(a.left, b.left, t),
    right: T.MathUtils.lerp(a.right, b.right, t),
  };
}

/** A new stretch between two ring points, at the road's own width, with a
 * handle where the ease at each end is done and about every 25 m between. */
export function makeEdit(ring: Path, id: string, a: number, b: number): RoadEdit {
  [a, b] = [Math.min(a, b), Math.max(a, b)];
  const mm = (v: number) => Math.round(v * 1000) / 1000;
  const length = mm(ring.stations[b] - ring.stations[a]);
  const ease = Math.min(12, length / 3),
    spans = Math.max(1, Math.round((length - 2 * ease) / 25));
  const at = (i: number): XZ => [mm(ring.pts[i].x), mm(ring.pts[i].z)];
  return {
    id,
    from: at(a),
    to: at(b),
    handles: Array.from({ length: spans + 1 }, (_, k) => ({
      at: mm(ease + ((length - 2 * ease) * k) / spans),
      left: BASE_HALF,
      right: BASE_HALF,
    })),
    base: Array.from({ length: b - a + 1 }, (_, k) => at(a + k)),
    length,
    evidence: "推定",
  };
}

/** What is wrong with a stretch's own numbers. */
function limits(edit: RoadEdit) {
  if (edit.length < SHORTEST) return `路段短於 ${SHORTEST} m`;
  if (edit.length > LONGEST) return `路段長於 ${LONGEST} m`;
  let last = { at: 0, left: BASE_HALF, right: BASE_HALF };
  for (const h of [
    ...edit.handles,
    { at: edit.length, left: BASE_HALF, right: BASE_HALF },
  ]) {
    if (h.at <= last.at) return "控制點順序有誤或超出路段";
    for (const side of ["left", "right"] as const) {
      const name = side === "left" ? "左" : "右";
      if (h[side] < MIN_HALF)
        return `${name}側寬度 ${h[side].toFixed(2)} m 小於下限 ${MIN_HALF} m（AI 車放不下）`;
      if (h[side] > MAX_HALF)
        return `${name}側寬度 ${h[side].toFixed(2)} m 超過上限 ${MAX_HALF} m`;
      // Smoothstep is steepest half way, at 1.5 times the mean.
      if ((1.5 * Math.abs(h[side] - last[side])) / (h.at - last.at) > MAX_TAPER)
        return `${name}側在里程 ${h.at.toFixed(0)} m 附近變寬太急（每公尺超過 ${MAX_TAPER} m）`;
    }
    last = h;
  }
}

/** The cross section with its kerbs at these half widths: the margins stay,
 * so the lanes and edge lines go with the kerbs and the middle stays put. */
export function widened(
  base: CrossSection,
  { left, right }: { left: number; right: number },
): CrossSection {
  const margin = (side: CrossSection["leftSide"]) =>
    side.reduce((sum, e) => sum + e.widthM, 0);
  return {
    ...base,
    pavedLeftM: left,
    pavedRightM: right,
    lanes: base.lanes.map((lane) => ({
      ...lane,
      widthM:
        lane.direction === "forward"
          ? left - margin(base.leftSide)
          : right - margin(base.rightSide),
    })),
  };
}

/** Cuts the ring's sections open and gives each changed point its own. */
export function applyRoadEdits(
  ring: Path,
  around: Around,
  data: RoadEdits,
): Problem[] {
  const problems: Problem[] = [];
  delete ring.edited;
  delete ring.unedited;
  if (!data.edits.length) return problems;
  const blocked = zones(ring, around);
  const widths = new Map<number, { left: number; right: number }>();
  const taken: [number, number][] = [];
  for (const edit of data.edits) {
    const no = (kind: Problem["kind"], why: string, p = edit.from) =>
      problems.push({ id: edit.id, kind, why, p });
    const place = locateEdit(ring, edit);
    if ("why" in place) {
      no("conflict", place.why!);
      continue;
    }
    const { a, b } = place as { a: number; b: number };
    let why = limits(edit),
      where = edit.from;
    for (let i = a; !why && i <= b; i++) {
      why = blocked(i);
      if (why) why = `不可編輯：${why}`;
      where = [ring.pts[i].x, ring.pts[i].z];
    }
    if (!why && taken.some(([u, v]) => a < v && b > u))
      why = "與另一段覆寫重疊";
    if (why) {
      no("reject", why, where);
      continue;
    }
    taken.push([a, b]);
    for (let i = a + 1; i < b; i++) {
      const w = widthsAt(edit, ring.stations[i] - ring.stations[a]);
      if (Math.abs(w.left - BASE_HALF) + Math.abs(w.right - BASE_HALF) > 1e-6)
        widths.set(i, w);
    }
  }
  if (!widths.size) return problems;
  const out: RoadSection[] = [];
  const rows = [...widths.keys()].sort((a, b) => a - b);
  let k = 0;
  for (const section of ring.sections) {
    let from = section.startS;
    const piece = (startS: number, endS: number, more?: Partial<RoadSection>) =>
      out.push({ ...section, id: `${section.id}@${startS}`, startS, endS, ...more });
    while (k < rows.length && ring.stations[rows[k]] < section.endS) {
      const i = rows[k++],
        start = ring.stations[i],
        end = ring.stations[i + 1];
      if (from < start) piece(from, start);
      piece(start, end, {
        crossSection: widened(section.crossSection, widths.get(i)!),
        evidence: [
          {
            field: "crossSection",
            source: "estimated",
            reference: "src/road-data/road-edits.json",
            note: "推定",
          },
        ],
      });
      from = end;
    }
    if (from < section.endS) piece(from, section.endS);
  }
  ring.unedited = ring.sections;
  ring.sections = out;
  ring.edited = widths;
  return problems;
}
export { emptyEdits };

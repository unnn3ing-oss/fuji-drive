import { cutLand } from "./rampway";
import * as tunnel from "./oisaka";
import { laid as museum, followPaving } from "./interchange";
import { crossfalls, rise } from "./crossfall";
import {
  lengthOf,
  nearSurvey,
  onSurvey,
  placeAt,
  sideNodes,
  sideStations,
  surveyRing,
  surveySections,
  surveySlopes,
  type Stretch,
} from "./survey";
import { alignRing, alignSlopes, type Align } from "./ringalign";
import { northGround } from "./junction";
import { fromSouth, SOUTH } from "./rules";
// Road heights and the ground around them, from tools/elevation.py. No
// rendering here, so Node can test it.
import * as T from "three/webgpu";
import { inPolygon } from "./network";
import {
  LAKE,
  WATER_Y,
  flat,
  roadEdge,
  roadPoint,
  pavementOffsets,
  deckAt,
  makePath,
  type Path,
} from "./network";

export type Profile = {
  grid: {
    west: number;
    north: number;
    step: number;
    nx: number;
    nz: number;
  };
  south: number; // altitude at the south end of the bridge approach
  paths: Record<string, number[]>;
};

/** Game height of an altitude: the lake surface sits at WATER_Y. */
export const toY = (altitude: number) => altitude - LAKE + WATER_Y;

export const VERGE = 9; // level ground either side of a road centreline
const WALKS = [10.4, 21]; // a surveyed profile ends, and the land takes over
const SQUARE = 5.4; // across the smallest square of the ground
const REACH = 600, // beyond this from any road the land fades to lake level
  PAD = 12, // a junction is level this far from its node, plus the verge
  FLOOR = -0.45; // the base plane far from the roads

/** Give points evenly spaced along a path the heights measured along it. */
export function lift(pts: T.Vector3[], heights: number[], closed = false) {
  const last = closed ? heights.length : heights.length - 1;
  // By distance on an open path: three.js spaces the points of a curve with one
  // long piece, as the bridge is, unevenly near its corners. The ring's are even
  // (roadNetwork).
  const s = [0];
  for (let i = 1; i < pts.length; i++)
    s.push(s[i - 1] + flat(pts[i - 1], pts[i]));
  pts.forEach((p, i) => {
    const u = (closed ? i / pts.length : s[i] / s.at(-1)!) * last,
      k = Math.min(Math.floor(u), last - 1),
      f = u - k;
    p.y = toY(heights[k] * (1 - f) + heights[(k + 1) % heights.length] * f);
  });
}

/**
 * The ring's points, about 3 m apart. Where a stretch of `road` was replaced,
 * `paced` holds what it replaced: the points outside stay exactly where they
 * were on the old line, so the trees, poles and paint counted from them do not
 * move. `beat` is each point's number on the old line, by which those are
 * counted, and `rejoin` the first point past the replaced stretch.
 */
export function ringPoints(
  road: number[][],
  paced?: { from: number; points: number[][] },
) {
  const curveOf = (line: number[][]) => {
    const c = new T.CatmullRomCurve3(
      line.map(([x, z]) => new T.Vector3(x, 0, z)),
      true,
    );
    c.arcLengthDivisions = 16000;
    return c;
  };
  const curve = curveOf(road);
  if (!paced) {
    const pts = curve.getSpacedPoints(Math.round(curve.getLength() / 3));
    pts.pop();
    const beat = pts.map((_, i) => i);
    return { curve, pts, beat, rejoin: undefined, before: undefined };
  }
  const old = [...road];
  old.splice(paced.from, paced.points.length, ...paced.points);
  const before = curveOf(old),
    count = Math.round(before.getLength() / 3);
  const t = Array.from({ length: count }, (_, i) =>
    before.getUtoTmapping(i / count, 0),
  );
  // A piece of the curve leans on a point before and after its own two.
  const first = t.findIndex((v) => v * road.length > paced.from - 2),
    past = t.findIndex(
      (v) => v * road.length > paced.from + paced.points.length + 1,
    );
  const lengths = curve.getLengths();
  const along = (v: number) => {
    const at = v * curve.arcLengthDivisions,
      i = Math.min(Math.floor(at), lengths.length - 2);
    return lengths[i] + (lengths[i + 1] - lengths[i]) * (at - i);
  };
  const from = along(t[first - 1]),
    to = along(t[past]),
    steps = Math.round((to - from) / 3),
    total = lengths[lengths.length - 1];
  const pts = [
    ...t.slice(0, first).map((v) => curve.getPoint(v)),
    ...Array.from({ length: steps - 1 }, (_, k) =>
      curve.getPointAt((from + ((to - from) * (k + 1)) / steps) / total),
    ),
    ...t.slice(past).map((v) => curve.getPoint(v)),
  ];
  const rejoin = first + steps - 1;
  return {
    curve,
    pts,
    beat: pts.map((_, i) => (i < rejoin ? i : i + past - rejoin)),
    rejoin,
    before: t.map((v) => before.getPoint(v)),
  };
}

/**
 * The ring and link roads with their measured heights, and the junction nodes.
 * The bridge deck is raised separately, from these heights at its ends.
 */
export function roadNetwork(
  map: {
    road: number[][];
    paced?: { from: number; points: number[][] };
    nodes: { x: number; z: number }[];
    edges: { id: string; pts: number[][] }[];
  },
  profile: Profile,
  stretches: Stretch[], // none for the estimated road alone
  align: Align,
) {
  const vec = ([x, z]: number[]) => new T.Vector3(x, 0, z);
  const { curve, pts, beat, rejoin, before } = ringPoints(
    map.road,
    map.paced,
  );
  lift(pts, profile.paths.ring, true);
  // The estimated crossfall is that of the road before the survey, so that it
  // stays the same right up to a surveyed stretch.
  const estimated = makePath(
    "ring",
    pts.map((p) => p.clone()),
    true,
  );
  // The ring as it would be without the measured alignment.
  const unaligned = pts.map((p) => p.clone());
  surveyRing(unaligned, stretches);
  // Measured first, so that the survey's fade starts on the measured road.
  const aligned = alignRing(pts, align);
  const survey = surveyRing(pts, stretches);
  const ring = makePath("ring", pts, true);
  ring.aligned = aligned;
  ring.unaligned = unaligned;
  ring.survey = survey;
  ring.beat = beat;
  ring.rejoin = rejoin;
  ring.before = before;
  const node = vec([map.nodes[0].x, map.nodes[0].z]);
  const north = pts.reduce(
    (best, p, i) => (flat(p, node) < flat(pts[best], node) ? i : best),
    0,
  );
  ring.northStation = ring.stations[north];
  ring.sections = surveySections(ring, survey, aligned);
  const links = map.edges.map((edge) => {
    const c = new T.CatmullRomCurve3(edge.pts.map(vec));
    const points = c.getSpacedPoints(Math.ceil(c.getLength() / 3));
    lift(points, profile.paths[edge.id]);
    return makePath(edge.id, points);
  });
  // The roads slope through both bridge junctions as scanned. The south one's
  // node is off the ring.
  const centers = map.nodes.map((node, i) => {
    const c = vec([node.x, node.z]);
    c.y =
      i === 1
        ? toY(profile.south)
        : pts.reduce((a, b) => (flat(b, c) < flat(a, c) ? b : a)).y;
    return c;
  });
  ring.slopes = surveySlopes(
    alignSlopes(crossfalls(estimated, centers), aligned),
    survey,
  );
  const bypass = links.find(({ id }) => id === "bypass");
  if (bypass) leave(ring, bypass);
  return { curve, ring, links, centers };
}

/**
 * The bypass leaves the ring where the scan ends and the ring's own height is
 * half an estimate: over its first points it eases off the ring's surface.
 */
function leave(ring: Path, link: Path) {
  const COUNT = 8;
  link.pts.slice(0, COUNT).forEach((p, i) => {
    const k = ring.pts.reduce(
      (best, q, j) => (flat(q, p) < flat(ring.pts[best], p) ? j : best),
      0,
    );
    const q = ring.pts[k],
      slope = ring.slopes![k],
      own = link.slopes![i];
    const w = (p.x - q.x) * ring.side[k].x + (p.z - q.z) * ring.side[k].z,
      t = T.MathUtils.smoothstep(i, 0, COUNT);
    p.y = T.MathUtils.lerp(q.y + rise(slope, w), p.y, t);
    // On its left the ring falls by its lean less its crown.
    own.superelevationPercent = T.MathUtils.lerp(
      slope.superelevationPercent - slope.crownPercent,
      own.superelevationPercent,
      t,
    );
  });
}

/** The nearest of a set of points, quick to ask for many nearby places. */
function nearby<P extends { x: number; z: number; i: number }>(
  points: P[],
  size: number,
  reach: number,
) {
  const key = (i: number, j: number) => i * 100000 + j;
  const cells = new Map<number, P[]>();
  for (const p of points) {
    const k = key(Math.floor(p.x / size), Math.floor(p.z / size));
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k)!.push(p);
  }
  // For each cell, every point that can be the nearest to a place inside it.
  const lists = new Map<number, P[]>(),
    diagonal = size * Math.SQRT2;
  function list(i: number, j: number) {
    const x = (i + 0.5) * size,
      z = (j + 0.5) * size;
    const found: [number, P][] = [];
    let least = reach + diagonal;
    const look = (a: number, b: number) => {
      for (const p of cells.get(key(a, b)) ?? []) {
        const d = Math.hypot(p.x - x, p.z - z);
        if (d < least + diagonal) found.push([d, p]);
        if (d < least) least = d;
      }
    };
    // Outwards ring by ring, until nothing further out can matter.
    look(i, j);
    for (let r = 1; (r - 1.5) * size <= least + diagonal; r++) {
      for (let a = i - r; a <= i + r; a++) {
        look(a, j - r);
        look(a, j + r);
      }
      for (let b = j - r + 1; b < j + r; b++) {
        look(i - r, b);
        look(i + r, b);
      }
    }
    // Far from the roads every sixth point is as good as all of them.
    const far = least > 120;
    return found
      .filter(([d, p]) => d < least + diagonal && !(far && p.i % 6))
      .map(([, p]) => p);
  }
  return (x: number, z: number, within = reach) => {
    const i = Math.floor(x / size),
      j = Math.floor(z / size);
    let near = lists.get(key(i, j));
    if (!near) lists.set(key(i, j), (near = list(i, j)));
    let best = within,
      found: P | undefined;
    for (const p of near) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < best) {
        best = d;
        found = p;
      }
    }
    return { distance: best, point: found };
  };
}

/** Point in polygon, testing only the edges that cross that 20 m band. */
function inside(ring: number[][]) {
  const bands = new Map<number, number[][]>();
  ring.forEach(([x, z], i) => {
    const [u, v] = ring[(i + 1) % ring.length];
    for (
      let b = Math.floor(Math.min(z, v) / 20);
      b <= Math.floor(Math.max(z, v) / 20);
      b++
    ) {
      if (!bands.has(b)) bands.set(b, []);
      bands.get(b)!.push([x, z, u, v]);
    }
  });
  return (x: number, z: number) => {
    let odd = false;
    for (const [a, b, c, d] of bands.get(Math.floor(z / 20)) ?? [])
      if (b > z !== d > z && x < ((c - a) * (z - b)) / (d - b) + a) odd = !odd;
    return odd;
  };
}

type RoadPoint = { x: number; z: number; path: Path; i: number };

// Sparse 2 m grid from tools/roadside.py. Missing corners contribute
// the original terrain, so the transition also works across gaps.
function roadsideTerrain(data: Int16Array) {
  if (data.length % 4) throw new Error("Invalid roadside grid");
  const offsets = new Map<number, number>();
  for (let i = 0; i < data.length; i += 4)
    offsets.set(data[i] * 65536 + data[i + 1], i);
  return (x: number, z: number, base: number) => {
    const u = x / 2,
      v = z / 2,
      i = Math.floor(u),
      j = Math.floor(v);
    let y = base;
    for (let a = i; a <= i + 1; a++)
      for (let b = j; b <= j + 1; b++) {
        const k = offsets.get(a * 65536 + b);
        if (k === undefined) continue;
        const weight =
          ((1 - Math.abs(u - a)) * (1 - Math.abs(v - b)) * data[k + 3]) / 1000;
        y += weight * (toY(data[k + 2] / 10) - base);
      }
    return Math.max(y, WATER_Y + 0.15);
  };
}

export function groundModel(
  grid: Profile["grid"],
  heights: Uint16Array, // decimetres of altitude, row by row from the north
  paths: Path[],
  bridge: Path | undefined,
  nodes: T.Vector3[],
  lake: number[][],
  under: number[][] = [], // a road passing below a bridge approach
  roadside?: Int16Array,
) {
  const detail = roadside && roadsideTerrain(roadside);
  const inLake = inside(lake);
  /** The land as surveyed, ignoring the roads. */
  function survey(x: number, z: number) {
    const u = (x - grid.west) / grid.step,
      v = (z - grid.north) / grid.step;
    if (u < 0 || v < 0 || u >= grid.nx - 1 || v >= grid.nz - 1) return FLOOR;
    const i = Math.floor(u),
      j = Math.floor(v),
      a = u - i,
      b = v - j;
    const at = (i: number, j: number) => heights[j * grid.nx + i] / 10;
    return toY(
      (1 - b) * ((1 - a) * at(i, j) + a * at(i + 1, j)) +
        b * ((1 - a) * at(i, j + 1) + a * at(i + 1, j + 1)),
    );
  }
  /** Survey with water cut out: land stays dry and the lake stays open. */
  function natural(x: number, z: number) {
    const y = survey(x, z);
    // Only the island stands above the water inside the lake outline.
    if (inLake(x, z)) return y > toY(LAKE + 2) ? y : WATER_Y - 1.6;
    return Math.max(y, WATER_Y + 0.15);
  }
  const roads: RoadPoint[] = [],
    decks: RoadPoint[] = [];
  for (const path of paths)
    path.pts.forEach((p, i) => {
      // A bridge span standing clear of the land does not shape the ground.
      const raised = path === bridge && p.y - natural(p.x, p.z) > 1.5;
      (raised ? decks : roads).push({ x: p.x, z: p.z, path, i });
    });
  const road = nearby(roads, 30, REACH),
    deck = nearby(decks, 20, 7);

  const cells = new Map<number, RoadPoint[]>();
  for (const p of roads) {
    const k = Math.floor(p.x / VERGE) * 100000 + Math.floor(p.z / VERGE);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k)!.push(p);
  }
  /** The lowest road whose verge reaches this far. */
  function lowest(x: number, z: number) {
    let y = Infinity;
    const i = Math.floor(x / VERGE),
      j = Math.floor(z / VERGE);
    for (let a = i - 1; a <= i + 1; a++)
      for (let b = j - 1; b <= j + 1; b++)
        for (const p of cells.get(a * 100000 + b) ?? [])
          if (Math.hypot(p.x - x, p.z - z) < VERGE)
            y = Math.min(y, p.path.pts[p.i].y);
    return y;
  }

  function fromUnder(x: number, z: number) {
    let best = Infinity;
    for (let i = 1; i < under.length; i++) {
      const [a, b] = under[i - 1],
        [c, e] = under[i],
        u = c - a,
        v = e - b;
      if (Math.abs(x - a) > 80 || Math.abs(z - b) > 80) continue;
      const t = Math.min(
        1,
        Math.max(0, ((x - a) * u + (z - b) * v) / (u * u + v * v)),
      );
      best = Math.min(best, Math.hypot(x - a - u * t, z - b - v * t));
    }
    return best;
  }

  // The last answer: a caller often asks for the road and then the height.
  let last: { x: number; z: number; near: Near } | undefined;
  type Near = { distance: number; y: number } | undefined;
  /** Distance to the nearest road centreline and the road height there. */
  function nearest(x: number, z: number, reach = REACH): Near {
    if (reach !== REACH) return search(x, z, reach);
    if (!last || last.x !== x || last.z !== z)
      last = { x, z, near: search(x, z, reach) };
    return last.near;
  }
  function search(x: number, z: number, reach: number): Near {
    const { point, distance } = road(x, z, reach);
    if (!point) return undefined;
    const { pts, closed } = point.path,
      n = pts.length;
    let d = distance,
      y = pts[point.i].y;
    for (const step of [-1, 1]) {
      let k = point.i + step;
      if (closed) k = (k + n) % n;
      if (k < 0 || k >= n) continue;
      const a = pts[point.i],
        b = pts[k],
        u = b.x - a.x,
        v = b.z - a.z;
      const t = Math.min(
        1,
        Math.max(0, ((x - a.x) * u + (z - a.z) * v) / (u * u + v * v || 1)),
      );
      const across = Math.hypot(x - a.x - u * t, z - a.z - v * t);
      if (across <= d) {
        d = across;
        const w = T.MathUtils.clamp(
          (((x - a.x) * v - (z - a.z) * u) / (Math.hypot(u, v) || 1)) * step,
          -7,
          7,
        );
        const slopes = point.path.slopes;
        y = T.MathUtils.lerp(
          a.y + rise(slopes?.[point.i], w),
          b.y + rise(slopes?.[k], w),
          t,
        );
      }
    }
    for (const node of nodes) {
      const k = Math.max(0, Math.hypot(x - node.x, z - node.z) - PAD);
      if (k < d && Math.abs(node.y - y) < 1) {
        d = k; // the roads slope through it, so the height stays theirs
      }
    }
    return { distance: d, y };
  }

  /**
   * Height of the visible ground: level beside roads, then the real land. It
   * has no steps, so meshes that sample it cannot tear.
   */
  // The south junction's paving is wider than the level verge of a road, so
  // the land stays under it and its walks.
  const south = nodes[1] && SOUTH.pad.map((p) => fromSouth(nodes[1], p));
  const bySouth = (x: number, z: number) =>
    south &&
    Math.hypot(x - nodes[1].x, z - nodes[1].z) < 100 &&
    (inPolygon(x, z, south) ||
      south.some(([ax, az], i) => {
        const [bx, bz] = south[(i + 1) % south.length],
          u = bx - ax,
          v = bz - az;
        const t = Math.min(
          1,
          Math.max(0, ((x - ax) * u + (z - az) * v) / (u * u + v * v || 1)),
        );
        return Math.hypot(x - ax - u * t, z - az - v * t) < 5;
      }));
  // The north junction's paving and walk, where the bridge meets the ring.
  const north =
    bridge && paths[0].northStation !== undefined
      ? northGround(paths)
      : undefined;
  /** The ring's surveyed cross profile at a place. */
  const onRing = (x: number, z: number, reach: number) => {
    const { point } = road(x, z, reach);
    return point?.path.survey?.rows[point.i]
      ? nearSurvey(point.path, x, z, point.i)
      : undefined;
  };
  /**
   * Under a surveyed road and its walks the ground keeps below everything
   * drawn within a ground square's length, and rises to the land further out.
   */
  function besideWalks(x: number, z: number, land: number) {
    const here = onRing(x, z, WALKS[1] + 1);
    if (!here) return land;
    const { path, i } = road(x, z, WALKS[1] + 1).point!;
    const out = Math.abs(here.w),
      { stretch } = here.place;
    let low = here.y;
    // The profile bends at its nodes, so its lowest places are among them.
    for (let ds = -5; ds <= 5; ds++) {
      const s = T.MathUtils.clamp(here.place.s + ds, 0, lengthOf(stretch)),
        at = placeAt(path, stretch, s);
      for (const name of ["left", "right"] as const)
        for (const [w, y] of Object.values(sideNodes(path, at, name)))
          if (Math.abs(w - here.w) < SQUARE)
            low = Math.min(low, onSurvey(path, at, w, y).y);
    }
    return T.MathUtils.lerp(
      low - 0.06,
      land,
      T.MathUtils.smoothstep(out, WALKS[0] + SQUARE, WALKS[1]),
    );
  }
  /** `bare` leaves out what the interchange and tunnel do to the land. */
  function height(x: number, z: number, bare = false) {
    const near = nearest(x, z);
    let y: number;
    if (!near) y = inLake(x, z) ? natural(x, z) : FLOOR;
    else {
      const { distance: d, y: r } = near;
      let land = natural(x, z);
      // Fade before the 30 m woodland threshold so the seeded trees stay put.
      if (detail && d > VERGE && d < 30 && !inLake(x, z))
        land = T.MathUtils.lerp(land, detail(x, z, land), Math.min(1, (30 - d) / 4));
      if (d > 400 && !inLake(x, z))
        land += (FLOOR - land) * Math.min(1, (d - 400) / (REACH - 400));
      const out = Math.max(0, d - VERGE);
      // A cutting starts as a steep 3 m bank beyond a level verge; a fill
      // falls at a steady slope.
      const most =
        r -
        0.08 +
        Math.min(Math.max(0, out - 3.5) * 1.5, 3) +
        Math.max(0, out - 5.5) * 0.8;
      const least = r - 0.08 - out * 0.6;
      y = Math.min(most, Math.max(least, land));
    }
    // Where two roads pass at different heights the ground takes the lower,
    // so neither is buried. The step is drawn as the higher road's bank.
    const low = lowest(x, z);
    if (near && low < near.y - 0.1) y = Math.min(y, low - 0.08);
    // Cut away the fill where that road goes under.
    const d = fromUnder(x, z);
    if (d < 14) y = Math.min(y, natural(x, z) + Math.max(0, d - 6) * 0.8);
    // Round the interchange, then under the surveyed road, then again below
    // its paving, which may lie lower than that road.
    const range = bare ? undefined : (museum.range(x, z) ?? tunnel.range(x, z));
    if (range) y = T.MathUtils.clamp(y, ...range);
    y = besideWalks(x, z, y);
    if (range) y = Math.min(y, range[1]);
    const over = deck(x, z);
    if (over.point) y = Math.min(y, over.point.path.pts[over.point.i].y - 0.6);
    if (near && bySouth(x, z)) y = Math.min(y, near.y - 0.1);
    const laid = north?.under(x, z);
    if (laid !== undefined) y = Math.min(y, laid - 0.3);
    return bare ? y : cutLand(x, z, y);
  }

  /** What a walker stands on: the deck, the road or the ground. */
  function surface(p: T.Vector3) {
    const laid = north?.top(p.x, p.z);
    if (laid !== undefined) return laid;
    const on = bridge && deckAt(p, bridge);
    if (on !== undefined) return on;
    const paving = museum.top(p.x, p.z) ?? tunnel.top(p.x, p.z);
    if (paving !== undefined) return paving;
    const walk = onRing(p.x, p.z, WALKS[0] + 1);
    if (walk && Math.abs(walk.w) <= WALKS[0]) return walk.y;
    const near = nearest(p.x, p.z, 40);
    return near && near.distance <= VERGE ? near.y : height(p.x, p.z);
  }
  return {
    height,
    natural,
    survey,
    nearest,
    surface,
    inLake,
    laid: museum,
    tunnel,
  };
}

export type GroundModel = ReturnType<typeof groundModel>;

/** Collision surface of the bridge: road and both sidewalks in one ribbon. */
export function deckCollider(path: Path) {
  const { pts } = path;
  const vertices: number[] = [],
    triangles: number[] = [];
  pts.forEach((p, i) => {
    const offsets = [
      roadEdge(path, i, -1, true),
      ...pavementOffsets(path, i),
      roadEdge(path, i, 1, true),
    ];
    for (const w of offsets) vertices.push(...roadPoint(path, i, w).toArray());
    if (i)
      connectRows(
        vertices,
        triangles,
        (i - 1) * offsets.length,
        i * offsets.length,
        offsets.length,
      );
  });
  return {
    vertices: new Float32Array(vertices),
    triangles: new Uint32Array(triangles),
  };
}

function connectRows(
  vertices: number[],
  triangles: number[],
  a: number,
  b: number,
  count: number,
) {
  // A verge can taper to zero beside another road; omit its zero-width face.
  const distinct = (i: number, j: number) =>
    vertices[i * 3] !== vertices[j * 3] ||
    vertices[i * 3 + 1] !== vertices[j * 3 + 1] ||
    vertices[i * 3 + 2] !== vertices[j * 3 + 2];
  for (let j = 0; j < count - 1; j++) {
    if (distinct(a + j, a + j + 1)) triangles.push(a + j, b + j, a + j + 1);
    if (distinct(b + j, b + j + 1)) triangles.push(a + j + 1, b + j, b + j + 1);
  }
}

/** Asks a surface for its height at a place, undefined off it. */
function surfaceAt(slab: T.BufferGeometry) {
  const p = slab.getAttribute("position").array,
    index = slab.index!.array,
    size = 8;
  // The triangles over each square of the map.
  const cells = new Map<number, number[]>();
  const cell = (x: number, z: number) =>
    Math.floor(x / size) * 100000 + Math.floor(z / size);
  for (let k = 0; k < index.length; k += 3) {
    const [a, b, c] = [index[k] * 3, index[k + 1] * 3, index[k + 2] * 3];
    const low = (o: number) => Math.min(p[a + o], p[b + o], p[c + o]),
      high = (o: number) => Math.max(p[a + o], p[b + o], p[c + o]);
    for (let x = Math.floor(low(0) / size); x <= high(0) / size; x++)
      for (let z = Math.floor(low(2) / size); z <= high(2) / size; z++) {
        const key = x * 100000 + z;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key)!.push(a, b, c);
      }
  }
  return (x: number, z: number) => {
    const over = cells.get(cell(x, z));
    if (!over) return undefined;
    for (let k = 0; k < over.length; k += 3) {
      const a = over[k],
        b = over[k + 1],
        c = over[k + 2];
      const u = p[b] - p[a],
        v = p[b + 2] - p[a + 2],
        s = p[c] - p[a],
        t = p[c + 2] - p[a + 2],
        d = u * t - v * s;
      if (!d) continue;
      const m = ((x - p[a]) * t - (z - p[a + 2]) * s) / d,
        n = ((z - p[a + 2]) * u - (x - p[a]) * v) / d;
      if (m >= 0 && n >= 0 && m + n <= 1)
        return p[a + 1] * (1 - m - n) + p[b + 1] * m + p[c + 1] * n;
    }
  };
}

/**
 * How far to each side of every path point its level strip may reach: 10 m,
 * but never over another road at a different height, where it would stand as
 * an invisible step. Where it stops short for that reason, `ramp` slopes it to
 * the other road's edge, so a wheel over the kerb cannot hang the car up.
 */
function reaches(
  paths: Path[],
  others: Path[],
  pavings: ReturnType<typeof surfaceAt>[] = [], // wide junction surfaces
) {
  type Piece = { a: T.Vector3; b: T.Vector3; path: Path; i: number };
  const cells = new Map<string, Piece[]>();
  for (const path of [...paths, ...others]) {
    const n = path.pts.length;
    for (let i = 0; i < n - (path.closed ? 0 : 1); i++) {
      const a = path.pts[i],
        b = path.pts[(i + 1) % n],
        key = Math.floor(a.x / 32) + "," + Math.floor(a.z / 32);
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key)!.push({ a, b, path, i });
    }
  }
  return paths.map((path) =>
    path.pts.map((p, k) => {
      const i = Math.floor(p.x / 32),
        j = Math.floor(p.z / 32),
        near: Piece[] = [];
      for (let u = -1; u <= 1; u++)
        for (let v = -1; v <= 1; v++)
          for (const piece of cells.get(i + u + "," + (j + v)) ?? []) {
            const gap = flat(piece.a, p),
              steps = Math.abs(piece.i - k);
            // Its own pieces too, but only where the road doubles back and
            // the strip would fold over.
            if (
              gap < 20 &&
              (piece.path !== path || (steps > 1 && gap < steps * 2.4))
            )
              near.push(piece);
          }
      const { side } = path;
      const beside = pavings.filter((paving) =>
        [-9, -5, 0, 5, 9].some(
          (w) => paving(p.x + side[k].x * w, p.z + side[k].z * w) !== undefined,
        ),
      );
      return [-1, 1].map((sign) => {
        const step = 0.25;
        // The other road lying under or over a place `w` out, with `margin`.
        const other = (w: number, margin: number) => {
          const q = p.clone().addScaledVector(path.side[k], w * sign);
          // Also a row's length on and back, as the strip is straight between.
          for (const paving of beside)
            for (const on of [0, -3, 3]) {
              const y = paving(
                q.x - path.side[k].z * on,
                q.z + path.side[k].x * on,
              );
              // The verge goes on at the road's own tilt.
              const own = p.y + rise(path.slopes?.[k], w * sign);
              if (
                y !== undefined &&
                Math.max(Math.abs(y - p.y), Math.abs(y - own)) > 0.04
              )
                return y;
            }
          for (const { a, b, path: road, i } of near) {
            const x = b.x - a.x,
              z = b.z - a.z;
            const t = Math.min(
              1,
              Math.max(
                0,
                ((q.x - a.x) * x + (q.z - a.z) * z) / (x * x + z * z || 1),
              ),
            );
            const d = Math.hypot(q.x - a.x - x * t, q.z - a.z - z * t);
            const side = (q.x - a.x) * z - (q.z - a.z) * x >= 0 ? 1 : -1;
            const bridge = road.id === "bridge";
            const next = (i + 1) % road.pts.length;
            const wide = Math.abs(
              T.MathUtils.lerp(
                roadEdge(road, i, side, bridge),
                roadEdge(road, next, side, bridge),
                t,
              ),
            );
            const y = a.y + (b.y - a.y) * t;
            if (d < wide + margin && Math.abs(y - p.y) > 0.04) return y;
          }
        };
        const base = Math.abs(roadEdge(path, k, sign));
        // A surveyed road has its own surfaces beside it.
        const row = path.survey?.rows[k];
        if (row && row.s >= 0 && row.s <= lengthOf(row.stretch))
          return { w: sign * base, ramp: undefined };
        let w = base;
        while (w < 10 && other(w + step, 0.3) === undefined) w += step;
        let ramp: { w: number; y: number } | undefined;
        for (let u = w + step; w < 10 && u <= w + 4 && !ramp; u += step) {
          const y = other(u, 0);
          if (y !== undefined) ramp = { w: sign * u, y: y - 0.01 };
        }
        return { w: sign * Math.max(base, Math.min(w, 10)), ramp };
      });
    }),
  );
}

/**
 * Collision surfaces that carry the car: a banked strip along each road and a
 * disc at each junction.
 */
export function roadColliders(
  paths: Path[],
  nodes: T.Vector3[],
  slabs: T.BufferGeometry[] = [], // junction outlines wider than the strips
  others: Path[] = [], // roads with colliders of their own: the bridge
) {
  const vertices: number[] = [],
    triangles: number[] = [];
  const push = (p: T.Vector3) => vertices.push(p.x, p.y, p.z) / 3 - 1;
  // The roads tilt and climb away from the bridge junctions' paving, so their
  // verges stop short of it.
  const pavings = slabs
    .filter((slab) => !slab.userData.unseen)
    .map(surfaceAt)
    .filter((paving) =>
      nodes.some((node) => paving(node.x, node.z) !== undefined),
    );
  const reach = reaches(paths, others, pavings);
  for (const [k, path] of paths.entries()) {
    const { pts, side, closed } = path;
    const base = vertices.length / 3;
    const count = 2 + pavementOffsets(path, 0).length;
    pts.forEach((p, i) => {
      for (const w of [
        reach[k][i][0].w,
        ...pavementOffsets(path, i),
        reach[k][i][1].w,
      ])
        push(roadPoint(path, i, w));
    });
    // All rows must exist before connectRows checks for collapsed edges.
    pts.forEach((_, i) => {
      const next = i + 1 < pts.length ? i + 1 : closed ? 0 : -1;
      if (next < 0) return;
      connectRows(
        vertices,
        triangles,
        base + i * count,
        base + next * count,
        count,
      );
    });
    // The sloped fillers, wound to face up like the strip.
    pts.forEach((p, i) => {
      const next = i + 1 < pts.length ? i + 1 : closed ? 0 : -1;
      if (next < 0) return;
      for (const s of [0, 1]) {
        const ramps = [i, next].map((j) => reach[k][j][s].ramp);
        if (!ramps[0] && !ramps[1]) continue;
        const edge = s ? count - 1 : 0;
        const [a, b] = [i, next].map((j) => base + j * count + edge);
        const [c, d] = [i, next].map((j, e) => {
          const ramp = ramps[e];
          if (!ramp) return base + j * count + edge;
          const q = pts[j].clone().addScaledVector(side[j], ramp.w);
          return push(q.setY(ramp.y));
        });
        const quad = s ? [a, b, c, c, b, d] : [c, d, a, a, d, b];
        for (let t = 0; t < 6; t += 3)
          if (new Set(quad.slice(t, t + 3)).size === 3)
            triangles.push(...quad.slice(t, t + 3));
      }
    });
  }
  // Beside a surveyed road its gutters, kerbs, walks and mouths, as drawn.
  for (const path of paths)
    for (const { stretch } of path.survey?.runs ?? [])
      for (const name of ["left", "right"] as const) {
        const base = vertices.length / 3;
        let count = 0;
        const stations = sideStations(path, stretch);
        for (const s of stations) {
          const place = placeAt(path, stretch, s);
          const row = Object.values(sideNodes(path, place, name));
          // From the right to the left, as in the strips.
          if (name === "right") row.reverse();
          for (const [w, y] of row) push(onSurvey(path, place, w, y));
          count = row.length;
        }
        for (let k = 1; k < stations.length; k++)
          connectRows(
            vertices,
            triangles,
            base + (k - 1) * count,
            base + k * count,
            count,
          );
      }
  // The level strips stop at the last points outside a survey. Carry them on
  // to where the surveyed sides begin, at its very ends.
  for (const [k, path] of paths.entries())
    for (const { stretch } of path.survey?.runs ?? [])
      for (const s of [0, lengthOf(stretch)]) {
        const place = placeAt(path, stretch, s),
          { i, j, t } = place;
        const far = s ? j : i; // the point outside
        for (const [e, sign] of [-1, 1].entries()) {
          const limit = reach[k][far][e].w;
          const outside = [roadEdge(path, far, sign), limit].map((w) =>
            roadPoint(path, far, w),
          );
          const edge = T.MathUtils.lerp(
            roadEdge(path, i, sign),
            roadEdge(path, j, sign),
            t,
          );
          const cut = [edge, limit].map((w) =>
            roadPoint(path, i, w).lerp(roadPoint(path, j, w), t),
          );
          const base = vertices.length / 3;
          // From the right to the left and onwards, as in the strips.
          for (const row of s ? [cut, outside] : [outside, cut])
            for (const p of sign < 0 ? row.reverse() : row) push(p);
          connectRows(vertices, triangles, base, base + 2, 2);
        }
      }
  for (const node of nodes) {
    // Just under the road strips, to fill the corners between them. The north
    // junction and the slip end beside it are paved right across.
    if (node !== nodes[1]) continue;
    // The roads slope through the south junction, so this follows them.
    const near = [...paths, ...others].flatMap((path) =>
      path.pts.filter((p) => flat(p, node) < 40),
    );
    const at = (r: number, k: number) => {
      const p = new T.Vector3(
        node.x + r * Math.cos((k * Math.PI) / 12),
        Infinity,
        node.z + r * Math.sin((k * Math.PI) / 12),
      );
      const nearest = Math.min(...near.map((q) => flat(p, q)));
      for (const q of near)
        if (flat(p, q) < nearest + 4) p.y = Math.min(p.y, q.y - 0.05);
      return push(p);
    };
    let inner = Array.from({ length: 24 }, () => -1).fill(at(0, 0));
    for (const r of [5.25, 10.5, 15.75, 21]) {
      const rim = inner.map((_, k) => at(r, k));
      rim.forEach((a, k) => {
        const l = (k + 1) % 24;
        triangles.push(inner[k], rim[l], a);
        if (r > 5.25) triangles.push(inner[k], inner[l], rim[l]);
      });
      inner = rim;
    }
  }
  for (const slab of slabs) {
    const base = vertices.length / 3,
      p = slab.getAttribute("position");
    for (let i = 0; i < p.count; i++)
      push(new T.Vector3(p.getX(i), p.getY(i) - 0.01, p.getZ(i)));
    for (const i of slab.index!.array) triangles.push(base + i);
  }
  // On the interchange the car rides what is drawn, not the wide verges laid
  // for the roads around it.
  return followPaving(vertices, triangles);
}

/** Grade between successive points, as rise over run. */
export function steepest(pts: T.Vector3[], closed = false) {
  let worst = 0;
  for (let i = closed ? 0 : 1; i < pts.length; i++) {
    const a = pts[(i - 1 + pts.length) % pts.length];
    worst = Math.max(worst, Math.abs(pts[i].y - a.y) / (flat(a, pts[i]) || 1));
  }
  return worst;
}

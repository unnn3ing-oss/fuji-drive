// Simplifying, smoothing, fitted removal, fillets and offsets. Like cut.ts,
// each takes a document and gives a new one, or says why not. No DOM.
import {
  add,
  controls,
  dist,
  flatten,
  len,
  mul,
  pointAt,
  segmentDistance,
  sub,
  tangentAt,
  unit,
  type Cubic,
  type Vec,
} from "./geometry";
import * as M from "./model";
import { hold, settle, type Result } from "./cut";
import { replacePath } from "./ops";
import type { Anchor, Doc, Mode, Path } from "./model";

const no = (doc: Doc, error: string): Result => ({ doc, ids: [], error });
const metres = (v: number) => `${+v.toFixed(3)} m`;
const positive = (v: number) => Number.isFinite(v) && v > 0;
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Vec, b: Vec) => a[0] * b[1] - a[1] * b[0];
const rotate = (v: Vec, a: number): Vec => [
  v[0] * Math.cos(a) - v[1] * Math.sin(a),
  v[0] * Math.sin(a) + v[1] * Math.cos(a),
];
/** A handle too short to have a direction is no handle. */
const handle = (v: Vec): Vec | null => (len(v) > 1e-9 ? v : null);

// --- Lines of points -------------------------------------------------------

/** A curve as points close enough to stand for it. A straight run is its two
 * ends only, so that what was drawn can be kept and measured against. */
const sample = (c: Cubic, fine = 0.001): Vec[] =>
  flatten(c, fine).map((x) => x.p);
/** The same line with no two points far apart. */
function dense(line: Vec[], step = 0.25): Vec[] {
  const out: Vec[] = [line[0]];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1],
      b = line[i],
      n = Math.max(1, Math.min(2000, Math.ceil(dist(a, b) / step)));
    for (let k = 1; k <= n; k++) out.push(add(a, mul(sub(b, a), k / n)));
  }
  return out;
}
/** How far a place is from a line, looked for no further than `reach`: the
 * pieces are filed by where they lie, so a long line costs no more. */
function finder(line: Vec[], reach: number) {
  const size = Math.max(reach, 1),
    cells = new Map<string, [Vec, Vec][]>();
  const fine = dense(line, size);
  for (let i = 1; i < fine.length; i++) {
    const a = fine[i - 1],
      b = fine[i];
    for (
      let x = Math.floor(Math.min(a[0], b[0]) / size);
      x <= Math.floor(Math.max(a[0], b[0]) / size);
      x++
    )
      for (
        let z = Math.floor(Math.min(a[1], b[1]) / size);
        z <= Math.floor(Math.max(a[1], b[1]) / size);
        z++
      ) {
        const key = `${x},${z}`;
        cells.get(key)?.push([a, b]) ?? cells.set(key, [[a, b]]);
      }
  }
  return (q: Vec) => {
    let best = Infinity;
    for (
      let x = Math.floor((q[0] - reach) / size);
      x <= Math.floor((q[0] + reach) / size);
      x++
    )
      for (
        let z = Math.floor((q[1] - reach) / size);
        z <= Math.floor((q[1] + reach) / size);
        z++
      )
        for (const [a, b] of cells.get(`${x},${z}`) ?? [])
          best = Math.min(best, segmentDistance(q, a, b));
    return best;
  };
}
/** The larger of the two one-way distances. Past `limit` it is only said to
 * be past it. */
export function deviation(a: Vec[], b: Vec[], limit = Infinity) {
  let most = 0;
  for (const [from, to] of [
    [a, b],
    [b, a],
  ]) {
    const all = Number.isFinite(limit)
      ? finder(to, limit)
      : (q: Vec) => {
          let best = Infinity;
          for (let i = 1; i < to.length; i++)
            best = Math.min(best, segmentDistance(q, to[i - 1], to[i]));
          return best;
        };
    for (const q of dense(from)) {
      most = Math.max(most, all(q));
      if (most > limit) return most;
    }
  }
  return most;
}

/** The way a segment leaves its start, and the way back from its end. */
const leaving = (c: Cubic) =>
  unit(sub(c[1], c[0])) ?? unit(sub(c[2], c[0])) ?? unit(sub(c[3], c[0]))!;
const arriving = (c: Cubic) =>
  unit(sub(c[2], c[3])) ?? unit(sub(c[1], c[3])) ?? unit(sub(c[0], c[3]))!;

/** The cubic through a line of points that keeps the given directions at both
 * ends: least squares for the two handle lengths, with the places of the
 * points along the curve bettered a few times. */
export function fit(line: Vec[], out: Vec, back: Vec): Cubic {
  // Evenly spread, and no more than the two lengths need.
  const all = dense(line),
    every = Math.max(1, Math.ceil(all.length / 200)),
    points = all.filter((_, i) => i % every === 0 || i === all.length - 1);
  const p0 = points[0],
    p3 = points[points.length - 1],
    third = dist(p0, p3) / 3;
  const run = [0];
  for (let i = 1; i < points.length; i++)
    run.push(run[i - 1] + dist(points[i - 1], points[i]));
  const at = run.map((r) => r / (run[run.length - 1] || 1));
  const make = (a: number, b: number): Cubic => [
    p0,
    add(p0, mul(out, a)),
    add(p3, mul(back, b)),
    p3,
  ];
  let best = make(third, third),
    error = Infinity;
  for (let round = 0; round < 12; round++) {
    let aa = 0,
      ab = 0,
      bb = 0,
      ar = 0,
      br = 0;
    points.forEach((q, i) => {
      const t = at[i],
        s = 1 - t,
        b1 = 3 * s * s * t,
        b2 = 3 * s * t * t,
        x = mul(out, b1),
        y = mul(back, b2),
        r = sub(q, add(mul(p0, s * s * s + b1), mul(p3, b2 + t * t * t)));
      aa += dot(x, x);
      ab += dot(x, y);
      bb += dot(y, y);
      ar += dot(x, r);
      br += dot(y, r);
    });
    const d = aa * bb - ab * ab;
    let a = (ar * bb - br * ab) / d,
      b = (br * aa - ar * ab) / d;
    if (!(a > 1e-9 && b > 1e-9 && Number.isFinite(a + b))) a = b = third;
    const c = make(a, b);
    let worst = 0;
    points.forEach((q, i) => {
      // One step of Newton toward the nearest place on the curve.
      const t = at[i],
        f = sub(pointAt(c, t), q),
        v = tangentAt(c, t),
        w = sub(tangentAt(c, Math.min(1, t + 1e-6)), v),
        slope = dot(v, v) + dot(f, mul(w, 1e6));
      if (Math.abs(slope) > 1e-12)
        at[i] = Math.max(0, Math.min(1, t - dot(f, v) / slope));
      worst = Math.max(worst, dist(pointAt(c, at[i]), q));
    });
    if (worst < error) [best, error] = [c, worst];
  }
  return best;
}

// --- Taking anchors out ----------------------------------------------------

/** A segment as it now is, with the pieces of the drawn line it stands for. */
type Source = { line: Vec[]; straight: boolean };
const sourceOf = (path: Path, i: number): Source => {
  const [a, b] = M.ends(path, i);
  return {
    line: sample(controls(a, b)),
    straight: !a.out && !b.in,
  };
};
/** Anchors with data this editor does not know are places of their own. */
const KNOWN = ["id", "p", "in", "out", "mode", "locked"];
const foreign = (a: Anchor) => Object.keys(a).some((k) => !KNOWN.includes(k));
/** Where another anchor lies, on this path or another, the line meets. */
const junction = (doc: Doc, a: Anchor) =>
  M.anchorsOf(doc).some((x) => x.id !== a.id && dist(x.p, a.p) <= M.CLOSEST);
const same = (a: Vec | null, b: Vec | null) =>
  a === b || (!!a && !!b && dist(a, b) <= 1e-9);
/** Too long a run of points to be worth trying as one curve. */
const LONGEST = 4000;

/** The path without anchor `i`, its neighbours joined by one segment that
 * stays within `tolerance` of the line first drawn. */
function without(
  path: Path,
  sources: Source[],
  i: number,
  tolerance: number,
) {
  const n = path.anchors.length,
    before = (i + n - 1) % n,
    after = (i + 1) % n;
  const one = sources[before],
    two = sources[i];
  const line = [...one.line, ...two.line.slice(1)];
  if (line.length > LONGEST) return;
  const a = hold(path.anchors[before]),
    b = hold(path.anchors[after]);
  const first = controls(a, path.anchors[i]),
    last = controls(path.anchors[i], b),
    ends: Cubic = [a.p, a.p, b.p, b.p];
  let out: Vec | null = null,
    back: Vec | null = null,
    far = one.straight && two.straight
      ? deviation(line, sample(controls({ ...a, out: null }, { ...b, in: null })), tolerance)
      : Infinity;
  const straight = far <= tolerance;
  if (!straight) {
    const c = fit(line, leaving(first), arriving(last));
    far = deviation(line, sample(c), tolerance);
    if (far > tolerance) return;
    out = handle(sub(c[1], ends[0]));
    back = handle(sub(c[2], ends[3]));
  }
  // A locked neighbour keeps its handles.
  if ((a.locked && !same(a.out, out)) || (b.locked && !same(b.in, back)))
    return;
  const anchors = path.anchors.slice();
  anchors[before] = { ...a, out };
  anchors[after] = { ...b, in: back };
  anchors.splice(i, 1);
  const rest = sources.slice();
  // What the new segment stands for is still the line first drawn.
  rest[before] = { line, straight };
  rest.splice(i, 1);
  return {
    path: settle({ ...path, anchors }, [a.id, b.id]),
    sources: rest,
    far,
    touched: [a.id, b.id],
  };
}

const removable = (doc: Doc, path: Path, i: number) => {
  const a = path.anchors[i];
  if (a.locked) return "鎖定點不能刪除，請先解除鎖定";
  if (junction(doc, a)) return "這個點是路口（另有錨點疊在這裡），不能移除";
  if (M.isStart(path, i) || M.isEnd(path, i)) return "開放路徑的端點不能這樣刪除";
  if (path.closed && path.anchors.length <= 3) return "閉合路徑至少要 3 點";
  if (foreign(a)) return `錨點 ${a.id} 帶有編輯器不認得的資料，刪除會遺失`;
};

/** Takes one anchor out, fitting its two segments with one. */
export function removeFitted(
  doc: Doc,
  id: string,
  tolerance: number,
): Result {
  if (!positive(tolerance)) return no(doc, "最大偏差需大於 0");
  const found = M.locate(doc, id);
  if (!found) return no(doc, "請先選一個錨點");
  const { path, index } = found,
    why = removable(doc, path, index);
  if (why) return no(doc, why);
  const sources = Array.from({ length: M.segments(path) }, (_, i) =>
    sourceOf(path, i),
  );
  const made = without(path, sources, index, tolerance);
  if (!made)
    return no(doc, `無法在 ${metres(tolerance)} 內保住原形，維持原路徑`);
  return {
    doc: replacePath(doc, made.path),
    ids: made.touched,
    note: `移除 1 點，最大偏差 ${metres(made.far)}`,
  };
}

/** Takes out every anchor the shape can do without. Ends, locked anchors,
 * junctions and anchors with other data stay. */
export function simplify(
  doc: Doc,
  pathIds: string[],
  tolerance: number,
): Result {
  if (!positive(tolerance)) return no(doc, "最大偏差需大於 0");
  const chosen = doc.paths.filter((p) => pathIds.includes(p.id));
  if (!chosen.length) return no(doc, "請先選取要簡化的路徑");
  let next = doc,
    removed = 0,
    far = 0;
  const touched = new Set<string>(),
    stuck = new Set<string>();
  for (const original of chosen) {
    let path = original,
      sources = Array.from({ length: M.segments(path) }, (_, i) =>
        sourceOf(path, i),
      );
    for (let again = true; again; ) {
      again = false;
      // Every other one in a pass, so that the points kept spread evenly.
      for (let i = 0; i < path.anchors.length; i++) {
        const id = path.anchors[i].id;
        // What could not go is not tried again until a neighbour has changed.
        if (stuck.has(id) || removable(doc, path, i)) continue;
        const made = without(path, sources, i, tolerance);
        if (!made) {
          stuck.add(id);
          continue;
        }
        ({ path, sources } = made);
        far = Math.max(far, made.far);
        for (const end of made.touched) {
          touched.add(end);
          stuck.delete(end);
        }
        removed++;
        again = true;
      }
    }
    if (path !== original) next = replacePath(next, path);
  }
  if (!removed) return no(doc, `在 ${metres(tolerance)} 內沒有可以移除的點`);
  const left = new Set(M.anchorsOf(next).map((a) => a.id));
  return {
    doc: next,
    ids: [...touched].filter((id) => left.has(id)),
    note: `移除 ${removed} 點，最大偏差 ${metres(far)}`,
  };
}

// --- Smoothing -------------------------------------------------------------

/** Rounds the anchors lying inside the selection. Those at its edges, and all
 * beyond, are left as they are, so the line leaves it the way it did. */
export function smooth(
  doc: Doc,
  ids: string[],
  tolerance: number,
): Result {
  if (!positive(tolerance)) return no(doc, "最大偏移需大於 0");
  const chosen = new Set(ids);
  let next = doc,
    far = 0;
  const done: string[] = [];
  for (const path of doc.paths) {
    const n = path.anchors.length;
    const inside = path.anchors.flatMap((a, i) => {
      if (M.isStart(path, i) || M.isEnd(path, i) || a.locked) return [];
      const all = [(i + n - 1) % n, i, (i + 1) % n].every((k) =>
        chosen.has(path.anchors[k].id),
      );
      return all ? [i] : [];
    });
    if (!inside.length) continue;
    const anchors = path.anchors.slice();
    for (const i of inside) {
      const made = M.autoHandles(path, i);
      if (!made.in || !made.out) continue;
      // A neighbour with no handle on this side takes its way from ours: it
      // is given one along the way it runs now, or else we are left alone.
      const held: [number, Anchor][] = [];
      let blocked = false;
      for (const [k, side, seg] of [
        [(i + n - 1) % n, "out", (i + n - 1) % n],
        [(i + 1) % n, "in", i],
      ] as const) {
        const a = anchors[k];
        if (inside.includes(k) || a[side] || M.isStart(path, k) || M.isEnd(path, k))
          continue;
        if (a.locked) blocked = true;
        else {
          const c = controls(...M.ends(path, seg)),
            way = side === "out" ? leaving(c) : arriving(c),
            far = dist(c[0], c[3]) / 3;
          held.push([k, { ...a, [side]: mul(way, far), mode: "broken" }]);
        }
      }
      if (blocked) continue;
      for (const [k, a] of held) anchors[k] = M.reconcile(a, path, k);
      anchors[i] = { ...anchors[i], ...made, mode: "smooth" };
    }
    const changed = { ...path, anchors };
    for (let i = 0; i < M.segments(path); i++) {
      const [a, b] = M.ends(path, i),
        [x, y] = M.ends(changed, i);
      if (a === x && b === y) continue;
      far = Math.max(
        far,
        deviation(sample(controls(a, b)), sample(controls(x, y))),
      );
    }
    if (JSON.stringify(anchors) !== JSON.stringify(path.anchors)) {
      next = replacePath(next, changed);
      done.push(
        ...inside
          .filter((i) => anchors[i] !== path.anchors[i])
          .map((i) => path.anchors[i].id),
      );
    }
  }
  if (!done.length)
    return no(doc, "選取區內部沒有可平滑的點（至少要連續選 3 點）");
  if (far > tolerance)
    return no(
      doc,
      `最大偏移 ${metres(far)}，超過上限 ${metres(tolerance)}`,
    );
  return { doc: next, ids: done, note: `最大偏移 ${metres(far)}` };
}

// --- Fillet ----------------------------------------------------------------

/** Rounds the corner between two straight segments with an arc. */
export function fillet(doc: Doc, id: string, radius: number): Result {
  if (!positive(radius)) return no(doc, "半徑需大於 0");
  const found = M.locate(doc, id);
  if (!found) return no(doc, "請先選一個轉角錨點");
  const { path, index, anchor } = found,
    n = path.anchors.length;
  if (M.isStart(path, index) || M.isEnd(path, index))
    return no(doc, "端點不是轉角");
  if (anchor.locked) return no(doc, "鎖定點不能做圓角，請先解除鎖定");
  if (foreign(anchor))
    return no(doc, `錨點 ${id} 帶有編輯器不認得的資料，無法做圓角`);
  if (junction(doc, anchor)) return no(doc, "路口的點不能做圓角");
  const prev = path.anchors[(index + n - 1) % n],
    next = path.anchors[(index + 1) % n];
  if (prev.out || anchor.in || anchor.out || next.in)
    return no(doc, "只支援兩段直線之間的轉角；曲線圓角尚未實作");
  const u = unit(sub(anchor.p, prev.p))!,
    v = unit(sub(next.p, anchor.p))!,
    turn = Math.atan2(cross(u, v), dot(u, v)),
    size = Math.abs(turn);
  if (size < 1e-3) return no(doc, "兩段幾乎成一直線，沒有轉角可做");
  if (size > Math.PI - 1e-3) return no(doc, "兩段幾乎折返，無法做圓角");
  const half = Math.tan(size / 2),
    reach = Math.min(dist(prev.p, anchor.p), dist(anchor.p, next.p)),
    most = (reach - 2 * M.CLOSEST) / half,
    d = radius * half;
  if (radius > most)
    return no(
      doc,
      `線段太短，這個轉角的半徑上限是 ${Math.floor(most * 100) / 100} m`,
    );
  const way = Math.sign(turn),
    from = sub(anchor.p, mul(u, d)),
    to = add(anchor.p, mul(v, d)),
    centre = add(from, mul(rotate(u, (way * Math.PI) / 2), radius)),
    pieces = Math.ceil(size / (Math.PI / 2) - 1e-9),
    step = size / pieces,
    k = (4 / 3) * Math.tan(step / 4) * radius;
  let holder = doc;
  const made: Anchor[] = [];
  for (let j = 0; j <= pieces; j++) {
    const a = way * step * j,
      t = rotate(u, a),
      p =
        j === 0
          ? from
          : j === pieces
            ? to
            : add(centre, rotate(sub(from, centre), a));
    const node: Anchor = {
      id: j ? M.freeId(holder, "n") : id,
      p,
      in: j ? mul(t, -k) : null,
      out: j < pieces ? mul(t, k) : null,
      mode: j && j < pieces ? "smooth" : "broken",
    };
    made.push(node);
    // Numbered one at a time, so that each sees those already taken.
    if (j)
      holder = {
        ...holder,
        paths: [...holder.paths, { id: "_", closed: false, anchors: [node] }],
      };
  }
  const anchors = path.anchors.slice();
  anchors.splice(index, 1, ...made);
  return {
    doc: replacePath(doc, { ...path, anchors }),
    ids: made.map((a) => a.id),
    note: `半徑 ${metres(radius)}，切點距轉角 ${metres(d)}`,
  };
}

// --- Offset ----------------------------------------------------------------

/** How far an outer corner may be run out, in offsets. */
const MITRE = 4;
/** How closely an offset curve follows the true one, in metres. */
const CLOSE = 0.01;
type Piece = {
  c: Cubic;
  straight: boolean;
  /** The way it runs at its two ends. */
  from: Vec;
  to: Vec;
};
/** Left of a way (dx, dz) on this map is (dz, -dx). */
const leftOf = (t: Vec): Vec => [t[1], -t[0]];
const wayAt = (c: Cubic, t: number): Vec =>
  unit(tangentAt(c, t)) ?? (t < 0.5 ? leaving(c) : mul(arriving(c), -1));

/** The curve `d` to the left of `c`, as one or more cubics. Nothing if it
 * would fold back on itself. */
function beside(c: Cubic, d: number, a = 0, b = 1, depth = 0): Cubic[] | undefined {
  const steps = 48,
    places: Vec[] = [],
    source: Vec[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = a + ((b - a) * i) / steps,
      p = pointAt(c, t);
    source.push(p);
    places.push(add(p, mul(leftOf(wayAt(c, t)), d)));
  }
  // Where the curve turns tighter than the distance, the offset runs backward.
  for (let i = 1; i <= steps; i++)
    if (
      dot(sub(places[i], places[i - 1]), sub(source[i], source[i - 1])) < -1e-12
    )
      return;
  const made = fit(places, wayAt(c, a), mul(wayAt(c, b), -1));
  if (deviation(places, sample(made), CLOSE) <= CLOSE) return [made];
  if (depth >= 8) return;
  const m = (a + b) / 2,
    first = beside(c, d, a, m, depth + 1),
    second = first && beside(c, d, m, b, depth + 1);
  return second && [...first!, ...second];
}

/** Whether a line of points meets itself anywhere but neighbour to neighbour. */
function crosses(line: Vec[], closed: boolean) {
  const n = line.length - 1,
    boxes = Array.from({ length: n }, (_, i) => ({
      i,
      x0: Math.min(line[i][0], line[i + 1][0]),
      x1: Math.max(line[i][0], line[i + 1][0]),
    })).sort((a, b) => a.x0 - b.x0);
  for (let k = 0; k < n; k++)
    for (let m = k + 1; m < n && boxes[m].x0 <= boxes[k].x1; m++) {
      const i = boxes[k].i,
        j = boxes[m].i,
        gap = Math.abs(i - j);
      if (gap <= 1 || (closed && gap === n - 1)) continue;
      const a = line[i],
        u = sub(line[i + 1], a),
        b = line[j],
        v = sub(line[j + 1], b),
        d = cross(u, v),
        w = sub(b, a);
      if (Math.abs(d) <= 1e-12) continue;
      const x = cross(w, v) / d,
        y = cross(w, u) / d;
      if (x >= 0 && x <= 1 && y >= 0 && y <= 1) return true;
    }
  return false;
}

/** An arc about a corner, from `from`, turning by `turn` radians. */
function around(centre: Vec, from: Vec, turn: number, way: Vec): Piece[] {
  const arm = sub(from, centre),
    count = Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-9),
    step = turn / count,
    k = (4 / 3) * Math.tan(Math.abs(step) / 4) * len(arm);
  return Array.from({ length: count }, (_, j) => {
    const p = add(centre, rotate(arm, step * j)),
      q = add(centre, rotate(arm, step * (j + 1))),
      a = rotate(way, step * j),
      b = rotate(way, step * (j + 1));
    return {
      c: [p, add(p, mul(a, k)), sub(q, mul(b, k)), q] as Cubic,
      straight: false,
      from: a,
      to: b,
    };
  });
}

/** One path moved `d` to its left, or why it cannot be. */
function offsetPath(path: Path, d: number): { pieces: Piece[] } | string {
  const groups: Piece[][] = [];
  for (let i = 0; i < M.segments(path); i++) {
    const [a, b] = M.ends(path, i),
      c = controls(a, b),
      straight = !a.out && !b.in;
    if (straight) {
      const t = unit(sub(b.p, a.p))!,
        by = mul(leftOf(t), d),
        p = add(a.p, by),
        q = add(b.p, by);
      groups.push([
        { c: controls({ p, out: null }, { p: q, in: null }), straight, from: t, to: t },
      ]);
    } else {
      const made = beside(c, d);
      if (!made) return "偏移量大於彎道半徑，路線會反折";
      groups.push(
        made.map((x) => ({
          c: x,
          straight: false,
          from: leaving(x),
          to: mul(arriving(x), -1),
        })),
      );
    }
  }
  // Where two segments meet at an angle, their offsets part or overlap.
  const rounds: Piece[][] = [];
  const count = path.closed ? groups.length : groups.length - 1;
  for (let i = 0; i < count; i++) {
    const before = groups[i][groups[i].length - 1],
      after = groups[(i + 1) % groups.length][0];
    if (dist(before.c[3], after.c[0]) <= M.CLOSEST) {
      after.c = [before.c[3], after.c[1], after.c[2], after.c[3]];
      continue;
    }
    if (!before.straight || !after.straight)
      return "曲線之間的尖角偏移尚未實作，請先把該點改為平滑";
    const u = before.to,
      v = after.from,
      s = cross(u, v);
    if (Math.abs(s) < 1e-9) return "路線原地折返，無法偏移";
    const x = cross(sub(after.c[0], before.c[0]), v) / s,
      meet = add(before.c[0], mul(u, x)),
      corner = path.anchors[(i + 1) % path.anchors.length].p;
    // Turning away from the side offset to leaves a gap: the outer corner.
    const outer = dot(sub(after.c[0], before.c[3]), u) > 0;
    if (outer && dist(meet, corner) > MITRE * Math.abs(d)) {
      rounds[i] = around(corner, before.c[3], Math.atan2(s, dot(u, v)), u);
      continue;
    }
    before.c = controls({ p: before.c[0], out: null }, { p: meet, in: null });
    after.c = controls({ p: meet, out: null }, { p: after.c[3], in: null });
  }
  for (const [piece] of groups.filter((g) => g[0].straight))
    if (dot(sub(piece.c[3], piece.c[0]), piece.from) <= M.CLOSEST)
      return "偏移量太大，轉角處的線段會反折";
  const pieces = groups.flatMap((g, i) => [...g, ...(rounds[i] ?? [])]);
  const line = pieces.flatMap((p, i) =>
    flatten(p.c, CLOSE)
      .slice(i ? 1 : 0)
      .map((x) => x.p),
  );
  if (crosses(line, path.closed)) return "偏移後的路線會自交";
  // No part of the result may come nearer the path than the distance asked.
  const source = Array.from({ length: M.segments(path) }, (_, i) =>
    sample(controls(...M.ends(path, i))),
  ).flat();
  const near = finder(source, Math.abs(d));
  for (const piece of pieces)
    for (const q of dense(sample(piece.c)))
      if (near(q) < Math.abs(d) - 3 * CLOSE)
        return "偏移後的路線會和原線重疊或自交";
  return { pieces };
}

/** A new path beside each one chosen: left for a positive distance. */
export function offset(doc: Doc, pathIds: string[], d: number): Result {
  if (!Number.isFinite(d) || Math.abs(d) < M.CLOSEST)
    return no(doc, "請輸入不為 0 的偏移距離");
  const chosen = doc.paths.filter((p) => pathIds.includes(p.id));
  if (!chosen.length) return no(doc, "請先選取要偏移的路徑");
  let next = doc;
  const ids: string[] = [];
  // One look at what is taken, so that naming thousands stays quick.
  const taken = new Set(M.anchorsOf(doc).map((a) => a.id));
  let number = 0;
  const free = () => {
    do number++;
    while (taken.has(`n${number}`));
    return `n${number}`;
  };
  for (const path of chosen) {
    const made = offsetPath(path, d);
    if (typeof made === "string") return no(doc, made);
    const { pieces } = made,
      total = path.closed ? pieces.length : pieces.length + 1;
    const copy: Path = {
      id: M.freeId(next, "p"),
      closed: path.closed,
      anchors: [],
    };
    for (let i = 0; i < total; i++) {
      const after = pieces[i % pieces.length],
        before = pieces[(i + pieces.length - 1) % pieces.length];
      const open = !path.closed,
        leads = !open || i < pieces.length,
        follows = !open || i > 0;
      const p = leads ? after.c[0] : before.c[3];
      const out = leads && !after.straight ? handle(sub(after.c[1], p)) : null,
        back = follows && !before.straight ? handle(sub(before.c[2], p)) : null;
      const mode: Mode =
        !out && !back
          ? "corner"
          : out && back && len(add(unit(out)!, unit(back)!)) <= 1e-6
            ? "smooth"
            : "broken";
      const id = free();
      copy.anchors.push({ id, p, in: back, out, mode });
      ids.push(id);
    }
    next = { ...next, paths: [...next.paths, copy] };
  }
  return {
    doc: next,
    ids,
    note: `向${d > 0 ? "左" : "右"} ${metres(Math.abs(d))}，原路徑保留`,
  };
}

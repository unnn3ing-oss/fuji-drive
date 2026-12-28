// Every change to a road draft. Each takes a document and gives a new one (or
// the same one, when nothing is to change); nothing is altered in place.
import {
  add,
  controls,
  dist,
  len,
  mul,
  split,
  sub,
  unit,
  type Vec,
} from "./geometry";
import {
  autoHandles,
  crowded,
  CLOSEST,
  ends,
  freeId,
  hasSide,
  isEnd,
  isStart,
  locate,
  other,
  reconcile,
  refit,
  trim,
  validate,
  type Anchor,
  type Doc,
  type Mode,
  type Path,
  type Side,
} from "./model";

export const replacePath = (doc: Doc, path: Path): Doc => ({
  ...doc,
  paths: doc.paths.map((p) => (p.id === path.id ? path : p)),
});
const setAnchor = (path: Path, i: number, a: Anchor): Path => ({
  ...path,
  anchors: path.anchors.map((x, k) => (k === i ? a : x)),
});
const neighbours = (path: Path, i: number) => {
  const n = path.anchors.length;
  return [i - 1, i, i + 1]
    .map((k) => (path.closed ? (k + n) % n : k))
    .flatMap((k) => (path.anchors[k] ? [path.anchors[k].id] : []));
};
const nonZero = (v: Vec | null, least = 1e-9) =>
  v && len(v) > least ? v : null;

/** Sets one handle by hand. The other side follows according to the mode,
 * unless `unlink`; a handle of no length is taken away. */
export function setHandle(
  doc: Doc,
  id: string,
  side: Side,
  value: Vec | null,
  unlink = false,
): Doc {
  const found = locate(doc, id);
  if (!found || !hasSide(found.path, found.index, side)) return doc;
  const { path, index, anchor } = found,
    mate = other(side),
    paired = hasSide(path, index, mate);
  const a: Anchor = { ...anchor, [side]: nonZero(value) };
  let mode: Mode =
    anchor.mode === "auto"
      ? "smooth"
      : anchor.mode === "corner"
        ? "broken"
        : anchor.mode;
  if (unlink || !a[side]) mode = "broken";
  const v = a[side];
  if (v && paired && mode === "symmetric") a[mate] = mul(v, -1);
  if (v && paired && mode === "smooth" && a[mate])
    a[mate] = mul(unit(v)!, -len(a[mate]!));
  a.mode = !a.in && !a.out ? "corner" : mode;
  return replacePath(doc, setAnchor(path, index, a));
}

/** Changes an anchor's mode, making the handles agree with it. `prefer` is
 * the side last worked on, whose direction is kept. */
export function setMode(doc: Doc, id: string, mode: Mode, prefer?: Side): Doc {
  const found = locate(doc, id);
  if (!found) return doc;
  const { path, index, anchor } = found;
  let a: Anchor = { ...anchor, mode };
  if (mode === "corner") a.in = a.out = null;
  else if (mode === "auto") {
    Object.assign(a, autoHandles(path, index));
    if (!a.in && !a.out) a.mode = "corner";
  } else if (mode === "smooth" || mode === "symmetric") {
    const fit = autoHandles(path, index);
    const can = (s: Side) => hasSide(path, index, s);
    if (!a.in && !a.out) {
      a.in = fit.in;
      a.out = fit.out;
      if (mode === "symmetric" && a.in && a.out) {
        const k = Math.min(len(a.in), len(a.out));
        a.in = mul(unit(a.in)!, k);
        a.out = mul(unit(a.out)!, k);
      }
    } else {
      const from: Side =
        prefer && anchor[prefer] ? prefer : anchor.out ? "out" : "in";
      const out = mul(unit(anchor[from]!)!, from === "out" ? 1 : -1);
      const have = [anchor.in, anchor.out].flatMap((v) => (v ? [len(v)] : []));
      for (const s of ["in", "out"] as const) {
        if (!can(s)) a[s] = null;
        else {
          const own =
            mode === "symmetric"
              ? Math.min(...have)
              : len(anchor[s] ?? fit[s] ?? anchor[from]!);
          a[s] = mul(out, s === "out" ? own : -own);
        }
      }
    }
    if (!a.in && !a.out) a.mode = "corner";
  }
  if (
    a.mode === anchor.mode &&
    JSON.stringify([a.in, a.out]) === JSON.stringify([anchor.in, anchor.out])
  )
    return doc;
  return replacePath(doc, setAnchor(path, index, a));
}

/** Moves anchors together; their handles go with them, and only the automatic
 * anchors touched are set anew. */
export function moveAnchors(doc: Doc, ids: Iterable<string>, by: Vec): Doc {
  if (!by[0] && !by[1]) return doc;
  const moving = new Set(ids);
  let changed = false;
  const paths = doc.paths.map((path) => {
    if (!path.anchors.some((a) => moving.has(a.id))) return path;
    changed = true;
    const touched = new Set<string>();
    path.anchors.forEach((a, i) => {
      if (moving.has(a.id)) for (const n of neighbours(path, i)) touched.add(n);
    });
    return refit(
      {
        ...path,
        anchors: path.anchors.map((a) =>
          moving.has(a.id) ? { ...a, p: add(a.p, by) } : a,
        ),
      },
      touched,
    );
  });
  return changed ? { ...doc, paths } : doc;
}

/** Why a document may not be committed, if it may not: nothing is taken that
 * could not be loaded again. */
export function fault(doc: Doc): string | undefined {
  try {
    validate(doc);
  } catch (e: any) {
    return e.message;
  }
}

export function removePaths(doc: Doc, ids: string[]): Doc {
  const paths = doc.paths.filter((p) => !ids.includes(p.id));
  return paths.length === doc.paths.length ? doc : { ...doc, paths };
}

/** Copies of whole paths, with ids of their own, after the originals. */
export function duplicate(doc: Doc, ids: string[]) {
  let next = doc;
  const made: string[] = [];
  for (const path of doc.paths.filter((p) => ids.includes(p.id))) {
    const copy: Path = { ...structuredClone(path), id: freeId(next, "p") };
    // Numbered one at a time, so that each sees those already taken.
    const anchors: Anchor[] = [];
    for (const a of copy.anchors) {
      const id = freeId(
        { ...next, paths: [...next.paths, { ...copy, anchors }] },
        "n",
      );
      // A copy is free to be moved, whatever its original is.
      const { locked: _, ...free } = a;
      anchors.push({ ...free, id });
    }
    next = { ...next, paths: [...next.paths, { ...copy, anchors }] };
    made.push(copy.id);
  }
  return { doc: next, ids: made };
}

// --- Inserting and deleting ------------------------------------------------

/** What an insertion was, so that taking it straight out again can give back
 * exactly what was there. Kept with the undo history, never in the file. */
export type Born = {
  path: string;
  before: [Anchor, Anchor];
  after: [Anchor, Anchor, Anchor];
};

/** Splits segment `seg` at t. The shape does not change. */
export function insertAt(doc: Doc, pathId: string, seg: number, t: number) {
  const path = doc.paths.find((p) => p.id === pathId)!;
  const [a, b] = ends(path, seg),
    i = seg,
    j = (seg + 1) % path.anchors.length;
  const straight = !a.out && !b.in;
  const [left, right] = split(controls(a, b), t),
    s = left[3];
  const handle = (to: Vec, from: Vec) =>
    straight ? null : nonZero(sub(to, from));
  // An automatic anchor is held as it stands, or the new neighbour would move
  // its handles.
  const freeze = (x: Anchor, k: number): Anchor =>
    x.mode === "auto" ? reconcile({ ...x, mode: "smooth" }, path, k) : x;
  const born: Anchor = {
    id: freeId(doc, "n"),
    p: s,
    in: handle(left[2], s),
    out: handle(right[1], s),
    mode: "corner",
  };
  if (born.in || born.out)
    born.mode =
      born.in && born.out && len(add(unit(born.in)!, unit(born.out)!)) < 1e-6
        ? "smooth"
        : "broken";
  const a2 = reconcile({ ...freeze(a, i), out: handle(left[1], a.p) }, path, i);
  const b2 = reconcile({ ...freeze(b, j), in: handle(right[2], b.p) }, path, j);
  const anchors = path.anchors.slice();
  anchors[i] = a2;
  anchors[j] = b2;
  anchors.splice(seg + 1, 0, born);
  return {
    doc: replacePath(doc, { ...path, anchors }),
    id: born.id,
    born: {
      path: path.id,
      before: [a, b],
      after: [a2, born, b2],
    } as Born,
  };
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Takes out an anchor just inserted and untouched since, giving back the
 * segment exactly. Nothing if it is no longer as it was made. */
function restore(doc: Doc, id: string, born?: Born): Doc | undefined {
  const found = locate(doc, id);
  if (!born || !found || found.path.id !== born.path) return;
  const { path, index } = found,
    n = path.anchors.length,
    i = (index + n - 1) % n,
    j = (index + 1) % n;
  if (
    !same([path.anchors[i], path.anchors[index], path.anchors[j]], born.after)
  )
    return;
  const anchors = path.anchors.slice();
  anchors[i] = born.before[0];
  anchors[j] = born.before[1];
  anchors.splice(index, 1);
  const back = { ...path, anchors };
  // The record holds only while what it gives back is still sound: enough
  // points for the path as it now is, and automatic handles that still agree
  // with neighbours that may have moved. Else the general rule applies.
  try {
    validate({ ...doc, paths: [back] });
  } catch {
    return;
  }
  return replacePath(doc, back);
}

/** Deletes anchors. All are checked first: if any path would be left with too
 * few points, nothing is deleted. */
/** Whether two paths are pieces of one line, to be treated as joined where
 * their ends lie together. */
export type Joined = (a: string, b: string) => boolean;
const MEET = 0.05; // m

/** The end anchors of joined paths that lie where this end anchor does. */
export function twins(doc: Doc, id: string, joined?: Joined): string[] {
  const found = joined && locate(doc, id);
  if (!found) return [];
  const { path, anchor, index } = found;
  if (path.closed || (index && index !== path.anchors.length - 1)) return [];
  return doc.paths.flatMap((q) =>
    q === path || q.closed || !joined(path.id, q.id)
      ? []
      : [q.anchors[0], q.anchors[q.anchors.length - 1]]
          .filter((b) => dist(b.p, anchor.p) < MEET)
          .map((b) => b.id),
  );
}

/**
 * The anchors from one to another along their line, both included; the shorter
 * way round a closed path. Null unless both are on the same line: one path, or
 * pieces joined end to end, then with the run of each piece in `parts`.
 */
export function between(doc: Doc, a: string, b: string, joined?: Joined) {
  const from = locate(doc, a),
    to = locate(doc, b);
  if (!from || !to || a === b) return null;
  if (from.path !== to.path) return across(doc, a, b, joined);
  const { path } = from,
    n = path.anchors.length;
  const walk = (i: number, j: number) => {
    const ids = [path.anchors[i].id];
    let long = 0;
    while (i !== j) {
      const next = (i + 1) % n;
      long += dist(path.anchors[i].p, path.anchors[next].p);
      ids.push(path.anchors[(i = next)].id);
    }
    return { ids, long };
  };
  let [i, j] = [from.index, to.index];
  if (!path.closed && i > j) [i, j] = [j, i];
  let run = walk(i, j);
  if (path.closed) {
    const back = walk(j, i);
    if (back.long < run.long) run = back;
  }
  return {
    path: path.id,
    ids: run.ids,
    parts: [{ path: path.id, ids: run.ids }],
  };
}

function across(doc: Doc, a: string, b: string, joined?: Joined) {
  if (!joined) return null;
  const from = locate(doc, a)!,
    to = locate(doc, b)!;
  if (from.path.closed || to.path.closed) return null;
  const length = (anchors: Path["anchors"]) =>
    anchors.reduce((d, x, i) => (i ? d + dist(anchors[i - 1].p, x.p) : 0), 0);
  // Piece by piece onwards, then backwards.
  const ways = [true, false].flatMap((on) => {
    const parts: { path: string; ids: string[] }[] = [];
    let path = from.path,
      part = on
        ? path.anchors.slice(from.index)
        : path.anchors.slice(0, from.index + 1),
      long = 0;
    const seen = new Set<string>();
    for (;;) {
      parts.push({ path: path.id, ids: part.map((x) => x.id) });
      long += length(part);
      seen.add(path.id);
      const end = path.anchors[on ? path.anchors.length - 1 : 0].p;
      const next = doc.paths.find(
        (q) =>
          !q.closed &&
          !seen.has(q.id) &&
          joined(path.id, q.id) &&
          dist(q.anchors[on ? 0 : q.anchors.length - 1].p, end) < MEET,
      );
      if (!next) return [];
      path = next;
      if (path === to.path) break;
      part = path.anchors;
    }
    const last = on
      ? path.anchors.slice(0, to.index + 1)
      : path.anchors.slice(to.index);
    parts.push({ path: path.id, ids: last.map((x) => x.id) });
    return [{ parts, long: long + length(last) }];
  });
  const best = ways.sort((x, y) => x.long - y.long)[0];
  return (
    best && {
      path: from.path.id,
      ids: best.parts.flatMap((p) => p.ids),
      parts: best.parts,
    }
  );
}

/**
 * deleteAnchors() where paths are pieces of one line: an anchor at a joint is
 * taken out of the line as a whole, and the pieces go on meeting, at the next
 * anchor along. Only where neither piece can spare one does the joint move to
 * the middle of what is left.
 */
export function deleteJoined(
  doc: Doc,
  ids: string[],
  born: Record<string, Born> = {},
  joined?: Joined,
): ReturnType<typeof deleteAnchors> {
  const gone = new Set(ids);
  for (;;) {
    // A joint with an anchor to go, its pieces in the order they run.
    let joint: [Path, Path] | undefined;
    for (const id of gone) {
      for (const twin of twins(doc, id, joined)) {
        const one = locate(doc, id)!,
          two = locate(doc, twin)!;
        const [a, b] = one.index ? [one, two] : [two, one];
        if (a.index && !b.index) joint = [a.path, b.path];
        if (joint) break;
      }
      if (joint) break;
    }
    if (!joint) break;
    const [a, b] = joint,
      at = a.anchors[a.anchors.length - 1],
      from = b.anchors[0];
    const whole: Path = {
      ...a,
      anchors: [
        ...a.anchors.slice(0, -1),
        { ...at, out: from.out, mode: "broken" },
        ...b.anchors.slice(1),
      ],
    };
    const without = {
      ...doc,
      paths: doc.paths.flatMap((p) => (p === a ? [whole] : p === b ? [] : [p])),
    };
    const r = deleteAnchors(without, [at.id]);
    if (r.error) return r;
    gone.delete(at.id);
    gone.delete(from.id);
    // Where the two now meet: an anchor of the second piece, else of the
    // first, else a new one half way.
    let out = r.doc,
      line = locate(out, a.anchors[0].id)!.path,
      k = a.anchors.length - 1;
    if (b.anchors.length < 3) {
      if (a.anchors.length > 2) k--;
      else {
        const half = insertAt(out, line.id, 0, 0.5);
        [out, k] = [half.doc, 1];
        line = locate(out, half.id)!.path;
      }
    }
    const meet = line.anchors[k];
    const first: Path = {
        ...line,
        anchors: [
          ...line.anchors.slice(0, k),
          { ...meet, id: at.id, out: null, mode: "broken" },
        ],
      },
      second: Path = {
        ...b,
        anchors: [
          { ...meet, in: null, mode: "broken" },
          ...line.anchors.slice(k + 1),
        ],
      };
    doc = {
      ...out,
      paths: out.paths.flatMap((p) => (p === line ? [first, second] : [p])),
    };
  }
  return deleteAnchors(doc, [...gone], born);
}

/** Takes away the line between the first and last of a run of anchors (as
 * between() gives it): what is left on either side of it stays, so an open path
 * becomes up to two, and a closed one opens. */
export function cutRun(doc: Doc, pathId: string, run: string[]): Doc {
  const path = doc.paths.find((p) => p.id === pathId);
  if (!path) return doc;
  const n = path.anchors.length,
    index = (id: string) => path.anchors.findIndex((a) => a.id === id),
    i = index(run[0]),
    j = index(run[run.length - 1]);
  const open = (anchors: Path["anchors"], id: string): Path =>
    trim({ ...path, id, closed: false, anchors });
  let left: Path[];
  if (path.closed) {
    const rest = Array.from(
      { length: ((i - j + n) % n) + 1 },
      (_, k) => path.anchors[(j + k) % n],
    );
    left = [open(rest, path.id)];
  } else {
    const head = path.anchors.slice(0, i + 1),
      tail = path.anchors.slice(j);
    left = [head, tail]
      .filter((part) => part.length > 1)
      .map((part, k) => open(part, k ? freeId(doc, "p") : path.id));
  }
  return {
    ...doc,
    paths: doc.paths.flatMap((p) =>
      p === path ? left.filter((q) => q.anchors.length > 1) : [p],
    ),
  };
}

export function deleteAnchors(
  doc: Doc,
  ids: string[],
  born: Record<string, Born> = {},
): { doc: Doc; error?: string; exact?: boolean } {
  const gone = new Set(ids);
  if (!gone.size) return { doc };
  if (ids.length === 1) {
    const back = restore(doc, ids[0], born[ids[0]]);
    if (back) return { doc: back, exact: true };
  }
  const paths: Path[] = [];
  for (const path of doc.paths) {
    const kept = path.anchors.filter((a) => !gone.has(a.id));
    if (kept.length === path.anchors.length) {
      paths.push(path);
      continue;
    }
    const least = path.closed ? 3 : 2;
    if (kept.length < least)
      return {
        doc,
        error: `${path.closed ? "閉合" : "開放"}路徑至少要 ${least} 點；刪除整條請用路徑選取（V）`,
      };
    const touched = new Set<string>();
    path.anchors.forEach((a, i) => {
      if (gone.has(a.id)) for (const n of neighbours(path, i)) touched.add(n);
    });
    // The survivors keep their handles; only an open end loses the side that
    // no longer leads anywhere.
    let next = trim({ ...path, anchors: kept });
    next = refit(next, touched);
    next = {
      ...next,
      anchors: next.anchors.map((a, i) =>
        touched.has(a.id) ? reconcile(a, next, i) : a,
      ),
    };
    if (crowded(next) >= 0)
      return {
        doc,
        error: `刪除後相鄰錨點距離會小於 ${CLOSEST} 公尺`,
      };
    paths.push(next);
  }
  return { doc: { ...doc, paths } };
}

// --- Dragging the curve itself ---------------------------------------------

export const EDGE = 0.05;
/** Bends segment `seg` so that its point at t moves by `by`, both ends fixed.
 * The anchors at its ends become independent; their other sides stay. */
export function dragSegment(
  doc: Doc,
  pathId: string,
  seg: number,
  t: number,
  by: Vec,
): Doc {
  if ((!by[0] && !by[1]) || t < EDGE || t > 1 - EDGE) return doc;
  const path = doc.paths.find((p) => p.id === pathId)!;
  const [a, b] = ends(path, seg),
    i = seg,
    j = (seg + 1) % path.anchors.length;
  const c = controls(a, b);
  const u = 3 * (1 - t) * (1 - t) * t,
    v = 3 * (1 - t) * t * t,
    d = u * u + v * v;
  const p1 = add(c[1], mul(by, u / d)),
    p2 = add(c[2], mul(by, v / d));
  const out = nonZero(sub(p1, a.p)),
    into = nonZero(sub(p2, b.p));
  const anchors = path.anchors.slice();
  anchors[i] = {
    ...a,
    out,
    mode: !out && !a.in ? "corner" : "broken",
  };
  anchors[j] = {
    ...b,
    in: into,
    mode: !into && !b.out ? "corner" : "broken",
  };
  return replacePath(doc, { ...path, anchors });
}

// --- The pen ----------------------------------------------------------------

/** A point laid by the pen; `drag` is the handle pulled from it, pointing the
 * way the drawing goes. `back` overrides the side behind, once unlinked. */
export type Laid = { p: Vec; drag: Vec | null; back?: Vec | null };
const behind = (l: Laid) =>
  l.back !== undefined ? l.back : l.drag ? mul(l.drag, -1) : null;
const laidMode = (l: Laid): Mode =>
  l.back !== undefined ? "broken" : l.drag ? "symmetric" : "corner";

/** A new open path from its first two points. */
export function startPath(doc: Doc, first: Laid, second: Laid) {
  if (dist(first.p, second.p) < CLOSEST) return;
  const id = freeId(doc, "p"),
    a: Anchor = {
      id: freeId(doc, "n"),
      p: first.p,
      in: null,
      out: nonZero(first.drag),
      mode: first.drag ? laidMode(first) : "corner",
    };
  const holder: Doc = {
    ...doc,
    paths: [...doc.paths, { id, closed: false, anchors: [a] }],
  };
  const b: Anchor = {
    id: freeId(holder, "n"),
    p: second.p,
    in: nonZero(behind(second)),
    out: null,
    mode: "corner",
  };
  if (b.in) b.mode = laidMode(second);
  const path: Path = { id, closed: false, anchors: [a, b] };
  return {
    doc: { ...doc, paths: [...doc.paths, path] },
    path: id,
    id: b.id,
  };
}

/** The end drawn on from, given the handle waiting there. Only the side that
 * was not drawn yet changes; an automatic end holds it instead of its own. */
const carried = (a: Anchor, fwd: Side, pending: Vec | null): Anchor => ({
  ...a,
  mode: pending && a.mode === "auto" ? "smooth" : a.mode,
  [fwd]: nonZero(pending),
});

/** Adds a point at the end of an open path, or before its start, which keeps
 * the direction the path already has. `pending` is the handle waiting at the
 * end being drawn from. */
export function extend(
  doc: Doc,
  pathId: string,
  atStart: boolean,
  pending: Vec | null,
  point: Laid,
) {
  const path = doc.paths.find((p) => p.id === pathId)!,
    fwd: Side = atStart ? "in" : "out",
    bwd = other(fwd),
    end = atStart ? 0 : path.anchors.length - 1,
    old = path.anchors[end];
  if (dist(old.p, point.p) < CLOSEST) return;
  const made: Anchor = {
    id: freeId(doc, "n"),
    p: point.p,
    in: null,
    out: null,
    mode: "corner",
  };
  made[bwd] = nonZero(behind(point));
  if (made[bwd]) made.mode = laidMode(point);
  const anchors = path.anchors.slice();
  anchors[end] = carried(old, fwd, pending);
  if (atStart) anchors.unshift(made);
  else anchors.push(made);
  let next: Path = { ...path, anchors };
  // The old end is now in the middle, or the automatic one next to it moved.
  const k = atStart ? 1 : anchors.length - 2;
  next = refit(next, new Set([old.id]));
  next = setAnchor(next, k, reconcile(next.anchors[k], next, k));
  return { doc: replacePath(doc, next), id: made.id };
}

/** Joins an open path's two ends. `atStart` says which end is being drawn
 * from; the other one may have had handles pulled from it. */
export function closePath(
  doc: Doc,
  pathId: string,
  atStart: boolean,
  pending: Vec | null,
  onto: Laid,
): Doc | undefined {
  const path = doc.paths.find((p) => p.id === pathId)!,
    n = path.anchors.length;
  if (path.closed || n < 3) return;
  const fwd: Side = atStart ? "in" : "out",
    bwd = other(fwd),
    end = atStart ? 0 : n - 1,
    far = atStart ? n - 1 : 0;
  const anchors = path.anchors.slice();
  anchors[end] = carried(anchors[end], fwd, pending);
  // A first point pulled out as smooth kept only the side that led anywhere;
  // the other, its mirror, is given back as the path closes onto it.
  const first = anchors[far];
  if (
    !onto.drag &&
    (first.mode === "symmetric" || first.mode === "smooth") &&
    !first[bwd] &&
    first[fwd]
  )
    anchors[far] = { ...first, [bwd]: mul(first[fwd]!, -1) };
  if (onto.drag) {
    const t: Anchor = { ...anchors[far], mode: laidMode(onto) };
    t[bwd] = nonZero(behind(onto));
    t[fwd] = nonZero(onto.drag);
    anchors[far] = t;
  }
  let next: Path = { ...path, closed: true, anchors };
  if (crowded(next) >= 0) return;
  next = refit(next, new Set([anchors[end].id, anchors[far].id]));
  for (const k of [end, far])
    next = setAnchor(next, k, reconcile(next.anchors[k], next, k));
  return replacePath(doc, next);
}

export { isEnd, isStart };

// Scissors, reversing, joining and locking. Like ops.ts, each takes a document
// and gives a new one; `error` says why nothing was done. No DOM.
import { dist } from "./geometry";
import * as M from "./model";
import { insertAt, replacePath } from "./ops";
import type { Anchor, Doc, Path } from "./model";

/** What an operation gives: the new draft, and the anchors it is about. */
export type Result = {
  doc: Doc;
  ids: string[];
  error?: string;
  /** Anchors of paths turned round, whose two handles have changed places. */
  turned?: string[];
  /** What to tell of the result before it is taken up. */
  note?: string;
};
const no = (doc: Doc, error: string): Result => ({ doc, ids: [], error });

/** A point within this of the other end is the same point, in metres. */
export const MERGE = 0.001;

/** Keys this editor knows. Anything else may depend on a path's direction,
 * which cannot then be carried through a turn-round or a join. */
const PATH_KEYS = ["id", "closed", "anchors"],
  ANCHOR_KEYS = ["id", "p", "in", "out", "mode", "locked"];
const unknown = (path: Path) => [
  ...Object.keys(path).filter((k) => !PATH_KEYS.includes(k)),
  ...path.anchors.flatMap((a) =>
    Object.keys(a).filter((k) => !ANCHOR_KEYS.includes(k)),
  ),
];
const unmapped = (path: Path) =>
  `路徑 ${path.id} 帶有編輯器不認得的資料（${[...new Set(unknown(path))].join("、")}），無法對應方向`;

/** An automatic anchor held as it stands, so that a new neighbour, or the
 * lack of one, does not move its handles. */
export const hold = (a: Anchor): Anchor =>
  a.mode !== "auto"
    ? a
    : { ...a, mode: a.in || a.out ? "smooth" : "corner" };
/** At the anchors worked on, each mode says no more than the handles bear
 * out. The others are left as they were read. */
export const settle = (path: Path, ids: string[]): Path => ({
  ...path,
  anchors: path.anchors.map((a, i) =>
    ids.includes(a.id) ? M.reconcile(a, path, i) : a,
  ),
});

export type Place = { anchor: string } | { path: string; seg: number; t: number };
/** Cuts at an anchor, or on a segment. An open path becomes two; a closed one
 * is opened there. The two new ends lie together but are two points. */
export function cut(doc: Doc, at: Place): Result {
  let from = doc,
    id: string;
  if ("anchor" in at) id = at.anchor;
  else ({ doc: from, id } = insertAt(doc, at.path, at.seg, at.t));
  const found = M.locate(from, id);
  if (!found) return no(doc, "找不到要剪的位置");
  const { path, index } = found,
    n = path.anchors.length;
  if (found.anchor.locked) return no(doc, "鎖定點不能剪開，請先解除鎖定");
  if (M.isStart(path, index) || M.isEnd(path, index))
    return no(doc, "開放路徑的端點不能再剪");
  const anchors = path.anchors.slice();
  anchors[index] = hold(anchors[index]);
  const here = anchors[index],
    twin: Anchor = { ...here, id: M.freeId(from, "n") },
    ends = [here.id, twin.id];
  let paths: Path[];
  if (path.closed) {
    const turned = [...anchors.slice(index), ...anchors.slice(0, index)];
    turned[0] = { ...here, in: null };
    turned.push({ ...twin, out: null });
    paths = [settle({ ...path, closed: false, anchors: turned }, ends)];
  } else {
    paths = [
      settle(
        {
          ...path,
          anchors: [...anchors.slice(0, index), { ...here, out: null }],
        },
        ends,
      ),
      settle(
        {
          ...path,
          id: M.freeId(from, "p"),
          anchors: [{ ...twin, in: null }, ...anchors.slice(index + 1, n)],
        },
        ends,
      ),
    ];
  }
  return {
    doc: {
      ...from,
      paths: from.paths.flatMap((p) => (p.id === path.id ? paths : [p])),
    },
    ids: [here.id, twin.id],
  };
}

const turned = (path: Path): Path => ({
  ...path,
  anchors: path.anchors
    .map((a) => ({ ...a, in: a.out, out: a.in }))
    .reverse(),
});

/** Turns whole paths round: the order, and which handle leads. */
export function reverse(doc: Doc, pathIds: string[]): Result {
  const chosen = doc.paths.filter((p) => pathIds.includes(p.id));
  if (!chosen.length) return no(doc, "請先選取要反轉的路徑或其上的錨點");
  const stuck = chosen.find((p) => unknown(p).length);
  if (stuck) return no(doc, unmapped(stuck));
  const ids = chosen.flatMap((p) => p.anchors.map((a) => a.id));
  return {
    doc: {
      ...doc,
      paths: doc.paths.map((p) => (pathIds.includes(p.id) ? turned(p) : p)),
    },
    ids,
    turned: ids,
  };
}

/** Joins two ends of open paths. Ends that touch become one point; others get
 * a straight line between them. The two ends of one path close it. */
export function join(doc: Doc, a: string, b: string): Result {
  const x = M.locate(doc, a),
    y = M.locate(doc, b);
  const end = (f: NonNullable<typeof x>) =>
    M.isStart(f.path, f.index) || M.isEnd(f.path, f.index);
  if (!x || !y || a === b || !end(x) || !end(y))
    return no(doc, "接合要選兩個不同的開放端點");
  const touching = dist(x.anchor.p, y.anchor.p) <= MERGE;

  /** The one of two touching points that stays: the locked one, if any. */
  const stays = (last: Anchor, first: Anchor) =>
    first.locked && !last.locked ? first : last;
  /** Why the other may not go: it carries what would go with it. */
  const lostBy = (last: Anchor, first: Anchor) => {
    const gone = stays(last, first) === last ? first : last,
      keys = Object.keys(gone).filter((k) => !ANCHOR_KEYS.includes(k));
    if (keys.length)
      return `錨點 ${gone.id} 帶有編輯器不認得的資料（${keys.join("、")}），合併會遺失`;
  };
  /** The one point left where two touched. */
  const merged = (last: Anchor, first: Anchor): Anchor => {
    const keep = stays(last, first),
      into = last.in,
      out = first.out;
    const opposed =
      into &&
      out &&
      dist(
        [into[0] / Math.hypot(...into), into[1] / Math.hypot(...into)],
        [-out[0] / Math.hypot(...out), -out[1] / Math.hypot(...out)],
      ) <= 1e-6;
    return {
      ...keep,
      in: into,
      out,
      mode: opposed ? "smooth" : into || out ? "broken" : "corner",
    };
  };

  if (x.path === y.path) {
    const list = x.path.anchors.slice(),
      n = list.length;
    list[0] = hold(list[0]);
    list[n - 1] = hold(list[n - 1]);
    let kept = list;
    if (touching) {
      if (n < 4) return no(doc, "合併首尾後閉合路徑不足 3 點");
      const lost = lostBy(list[n - 1], list[0]);
      if (lost) return no(doc, lost);
      const one = merged(list[n - 1], list[0]);
      kept = [one, ...list.slice(1, n - 1)];
    } else if (n < 3) return no(doc, "閉合路徑至少要 3 點");
    const path = settle(
      { ...x.path, closed: true, anchors: kept },
      touching ? [kept[0].id] : [a, b],
    );
    return {
      doc: replacePath(doc, path),
      ids: touching ? [kept[0].id] : [a, b],
    };
  }

  // Which goes first: an end followed by a start, turning a path round only
  // when both are ends or both are starts, and then the later one.
  const order = doc.paths.indexOf(x.path) < doc.paths.indexOf(y.path),
    [early, late] = order ? [x, y] : [y, x];
  const isLast = (f: typeof early) => M.isEnd(f.path, f.index);
  let head = early.path,
    tail = late.path,
    flipped: Path | undefined;
  if (isLast(early) && isLast(late)) {
    flipped = late.path;
    tail = turned(late.path);
  } else if (!isLast(early) && !isLast(late)) {
    flipped = late.path;
    [head, tail] = [turned(late.path), early.path];
  } else if (!isLast(early)) [head, tail] = [late.path, early.path];
  if (flipped && unknown(flipped).length) return no(doc, unmapped(flipped));
  if (unknown(late.path).length) return no(doc, unmapped(late.path));

  const front = head.anchors.slice(),
    rear = tail.anchors.slice(),
    last = hold(front[front.length - 1]),
    first = hold(rear[0]);
  front[front.length - 1] = last;
  rear[0] = first;
  let anchors = [...front, ...rear];
  const lost = touching && lostBy(last, first);
  if (lost) return no(doc, lost);
  if (touching)
    anchors = [...front.slice(0, -1), merged(last, first), ...rear.slice(1)];
  // The earlier path keeps its id and place.
  const worked = touching
    ? [anchors[front.length - 1].id]
    : [last.id, first.id];
  const path = settle({ ...early.path, closed: false, anchors }, worked);
  return {
    doc: {
      ...doc,
      paths: doc.paths.flatMap((p) =>
        p.id === early.path.id ? [path] : p.id === late.path.id ? [] : [p],
      ),
    },
    ids: worked,
    turned: flipped?.anchors.map((a) => a.id),
  };
}

/** Locks or frees anchors. A locked one is held as it stands: an automatic
 * one would otherwise follow its neighbours. */
export function setLock(doc: Doc, ids: string[], locked: boolean): Doc {
  let changed = false;
  const paths = doc.paths.map((path) => ({
    ...path,
    anchors: path.anchors.map((a) => {
      if (!ids.includes(a.id) || !!a.locked === locked) return a;
      changed = true;
      if (locked) return { ...hold(a), locked: true };
      const { locked: _, ...free } = a;
      return free;
    }),
  }));
  return changed ? { ...doc, paths } : doc;
}

/** Why a change may not be made, if it moves, removes or reshapes a locked
 * anchor. `exact` marks a split or its undoing, which changes handles but not
 * the shape; `turned` names anchors whose two sides have changed places. */
export function lockFault(
  before: Doc,
  after: Doc,
  exact = false,
  turned: string[] = [],
): string | undefined {
  const now = new Map(M.anchorsOf(after).map((a) => [a.id, a]));
  const sides = (a: Anchor, swap: boolean) =>
    JSON.stringify(swap ? [a.out, a.in] : [a.in, a.out]);
  for (const a of M.anchorsOf(before)) {
    if (!a.locked) continue;
    const b = now.get(a.id);
    if (
      !b ||
      b.p[0] !== a.p[0] ||
      b.p[1] !== a.p[1] ||
      (!exact &&
        (b.mode !== a.mode ||
          sides(a, turned.includes(a.id)) !== sides(b, false)))
    )
      return `錨點 ${a.id} 已鎖定，不能移動、刪除或改形；請先解除鎖定`;
  }
}

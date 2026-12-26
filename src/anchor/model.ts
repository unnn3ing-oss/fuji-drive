// The road draft: paths of anchors on the XZ plane, its JSON form and checks.
// Height stays with the game's own profile; none is kept here. No DOM.
import { add, dist, len, mul, sub, unit, type Vec } from "./geometry";

export type Mode = "corner" | "broken" | "smooth" | "symmetric" | "auto";
export type Side = "in" | "out";
export type Anchor = {
  id: string;
  p: Vec;
  /** Handles, relative to p. */
  in: Vec | null;
  out: Vec | null;
  mode: Mode;
  /** Held where it is: not moved, deleted or reshaped. */
  locked?: boolean;
};
export type Path = { id: string; closed: boolean; anchors: Anchor[] };
export type Doc = {
  schemaVersion: 1;
  units: "m";
  plane: "XZ";
  paths: Path[];
};

export const MODES: Mode[] = [
  "corner",
  "broken",
  "smooth",
  "symmetric",
  "auto",
];
export const MODE_NAMES: Record<Mode, string> = {
  corner: "尖角",
  broken: "獨立",
  smooth: "平滑",
  symmetric: "對稱",
  auto: "自動",
};
/** Neighbours may not be closer than this, in metres. */
export const CLOSEST = 0.001;
export const other = (side: Side): Side => (side === "in" ? "out" : "in");

export const empty = (): Doc => ({
  schemaVersion: 1,
  units: "m",
  plane: "XZ",
  paths: [],
});

/** The bend used for trying the tools and for the tests. */
export const sample = (): Doc => ({
  schemaVersion: 1,
  units: "m",
  plane: "XZ",
  paths: [
    {
      id: "bend",
      closed: false,
      anchors: [
        { id: "a", p: [0, 0], in: null, out: [0, 10], mode: "broken" },
        { id: "b", p: [10, 0], in: [0, 10], out: null, mode: "broken" },
      ],
    },
  ],
});

export const anchorsOf = (doc: Doc) => doc.paths.flatMap((p) => p.anchors);
export function locate(doc: Doc, id: string) {
  for (const path of doc.paths) {
    const index = path.anchors.findIndex((a) => a.id === id);
    if (index >= 0) return { path, index, anchor: path.anchors[index] };
  }
}
export function freeId(doc: Doc, stem: "p" | "n") {
  const used = new Set(
    (stem === "p" ? doc.paths : anchorsOf(doc)).map((i) => i.id),
  );
  let n = 1;
  while (used.has(stem + n)) n++;
  return stem + n;
}

/** How many segments a path has. */
export const segments = (path: Path) =>
  path.closed ? path.anchors.length : path.anchors.length - 1;
export const ends = (path: Path, i: number) =>
  [path.anchors[i], path.anchors[(i + 1) % path.anchors.length]] as const;
export const isStart = (path: Path, i: number) => !path.closed && i === 0;
export const isEnd = (path: Path, i: number) =>
  !path.closed && i === path.anchors.length - 1;
/** Whether an anchor has that side at all: an open path's ends have one. */
export const hasSide = (path: Path, i: number, side: Side) =>
  side === "in" ? !isStart(path, i) : !isEnd(path, i);

/** The handles of an automatic anchor: along the line from the one before to
 * the one after, each a third of its own chord long. */
export function autoHandles(path: Path, i: number) {
  const n = path.anchors.length,
    p = path.anchors[i].p;
  const prev = path.closed || i > 0 ? path.anchors[(i + n - 1) % n].p : null,
    next = path.closed || i < n - 1 ? path.anchors[(i + 1) % n].p : null;
  // Should the two neighbours fall together, one side gives the direction.
  const dir =
    (prev && next && unit(sub(next, prev))) ||
    (next && unit(sub(next, p))) ||
    (prev && unit(sub(p, prev)));
  return {
    in: dir && prev && dist(p, prev) ? mul(dir, -dist(p, prev) / 3) : null,
    out: dir && next && dist(p, next) ? mul(dir, dist(next, p) / 3) : null,
  };
}

const opposite = (a: Vec, b: Vec, tolerance = 1e-6) => {
  const u = unit(a),
    v = unit(b);
  return !!u && !!v && len(add(u, v)) <= tolerance;
};
/** The mode that the handles as they are can still be called. */
export function reconcile(a: Anchor, path: Path, i: number): Anchor {
  if (a.mode === "auto" || a.mode === "broken") return a;
  if (!a.in && !a.out)
    return a.mode === "corner" ? a : { ...a, mode: "corner" };
  if (a.mode === "corner") return { ...a, mode: "broken" };
  if (a.in && a.out) {
    if (!opposite(a.in, a.out)) return { ...a, mode: "broken" };
    if (a.mode === "symmetric" && Math.abs(len(a.in) - len(a.out)) > 1e-9)
      return { ...a, mode: "smooth" };
    return a;
  }
  // One side only is right at an open end, and nowhere else.
  return isStart(path, i) || isEnd(path, i) ? a : { ...a, mode: "broken" };
}

/** An open path's ends keep only the side that leads somewhere. */
export function trim(path: Path): Path {
  if (path.closed) return path;
  const anchors = path.anchors.slice(),
    n = anchors.length;
  if (anchors[0]?.in) anchors[0] = { ...anchors[0], in: null };
  if (anchors[n - 1]?.out) anchors[n - 1] = { ...anchors[n - 1], out: null };
  return { ...path, anchors };
}

/** Sets the automatic anchors among `ids` anew. */
export function refit(path: Path, ids: Set<string>): Path {
  let changed = false;
  const anchors = path.anchors.map((a, i): Anchor => {
    if (a.mode !== "auto" || !ids.has(a.id)) return a;
    changed = true;
    const made = autoHandles(path, i);
    return made.in || made.out
      ? { ...a, ...made }
      : { ...a, ...made, mode: "corner" };
  });
  return changed ? { ...path, anchors } : path;
}

/** The first pair of neighbours closer than allowed, if any. */
export function crowded(path: Path) {
  for (let i = 0; i < segments(path); i++) {
    const [a, b] = ends(path, i);
    if (dist(a.p, b.p) < CLOSEST) return i;
  }
  return -1;
}

// --- JSON ------------------------------------------------------------------

const MOST_ANCHORS = 20000,
  /** No map of this game reaches this far, in metres. */
  FAR = 1e5,
  /** A handle shorter than this has no direction to speak of. */
  SHORTEST = 1e-9;

/** Checks a draft as read from a file and returns a copy of it. Keys the
 * editor does not know are kept as they are. */
export function validate(input: any): Doc {
  const fail = (where: string, why: string): never => {
    throw new Error(`${where}：${why}`);
  };
  const object = (v: any) => v && typeof v === "object" && !Array.isArray(v);
  if (!object(input)) fail("文件", "必須是 JSON 物件");
  const v = input.schemaVersion;
  if (v !== 1)
    fail(
      "schemaVersion",
      typeof v === "number" && v > 1
        ? `版本 ${v} 比這個編輯器新，拒絕載入`
        : "不認得的版本（需要 1）",
    );
  if (input.units !== "m") fail("units", "單位必須是 m");
  if (input.plane !== "XZ") fail("plane", "平面必須是 XZ");
  if (!Array.isArray(input.paths)) fail("paths", "必須是陣列");
  const pathIds = new Set<string>(),
    anchorIds = new Set<string>();
  let total = 0;
  const vector = (x: any, where: string) => {
    if (
      !Array.isArray(x) ||
      x.length !== 2 ||
      !x.every((n) => Number.isFinite(n))
    )
      fail(where, "需為兩個有限數值");
    if (x.some((n: number) => Math.abs(n) > FAR))
      fail(where, `超出範圍（±${FAR} 公尺）`);
  };
  input.paths.forEach((path: any, i: number) => {
    const at = `paths[${i}]`;
    if (!object(path)) fail(at, "必須是物件");
    if (typeof path.id !== "string" || !path.id)
      fail(`${at}.id`, "需為非空字串");
    if (pathIds.has(path.id)) fail(`${at}.id`, `重複的路徑 ID「${path.id}」`);
    pathIds.add(path.id);
    if (typeof path.closed !== "boolean")
      fail(`${at}.closed`, "需為 true 或 false");
    if (!Array.isArray(path.anchors)) fail(`${at}.anchors`, "必須是陣列");
    const least = path.closed ? 3 : 2;
    if (path.anchors.length < least)
      fail(
        `${at}.anchors`,
        `${path.closed ? "閉合" : "開放"}路徑至少 ${least} 點`,
      );
    total += path.anchors.length;
    if (total > MOST_ANCHORS) fail(`${at}.anchors`, "錨點太多");
    path.anchors.forEach((a: any, j: number) => {
      const here = `${at}.anchors[${j}]`;
      if (!object(a)) fail(here, "必須是物件");
      if (typeof a.id !== "string" || !a.id) fail(`${here}.id`, "需為非空字串");
      if (anchorIds.has(a.id)) fail(`${here}.id`, `重複的錨點 ID「${a.id}」`);
      anchorIds.add(a.id);
      vector(a.p, `${here}.p`);
      for (const side of ["in", "out"] as const) {
        if (a[side] === null) continue;
        vector(a[side], `${here}.${side}`);
        if (len(a[side]) < SHORTEST)
          fail(`${here}.${side}`, "長度為 0 或過小的把手應寫成 null");
        if (!hasSide(path, j, side))
          fail(`${here}.${side}`, "開放路徑端點的這一側沒有線段，應為 null");
      }
      if (!MODES.includes(a.mode)) fail(`${here}.mode`, "不認得的模式");
      if (a.locked !== undefined && typeof a.locked !== "boolean")
        fail(`${here}.locked`, "需為 true 或 false");
    });
    const close = crowded(path);
    if (close >= 0)
      fail(`${at}.anchors[${close}]`, `與下一點距離小於 ${CLOSEST} 公尺`);
    path.anchors.forEach((a: Anchor, j: number) => {
      const here = `${at}.anchors[${j}]`;
      const end = isStart(path, j) || isEnd(path, j);
      if (a.mode === "corner" && (a.in || a.out)) fail(here, "尖角不可有把手");
      if (a.mode === "smooth" || a.mode === "symmetric") {
        if (!a.in && !a.out) fail(here, "平滑或對稱點需要把手");
        if (!end && !(a.in && a.out))
          fail(here, "中間的平滑或對稱點需要兩側把手");
        if (a.in && a.out) {
          if (!opposite(a.in, a.out, 1e-4)) fail(here, "兩側把手未反向共線");
          if (a.mode === "symmetric" && Math.abs(len(a.in) - len(a.out)) > 1e-4)
            fail(here, "對稱點兩側長度不同");
        }
      }
      if (a.mode === "auto") {
        const made = autoHandles(path, j);
        for (const side of ["in", "out"] as const) {
          const x = a[side],
            y = made[side];
          if (!x !== !y || (x && y && dist(x, y) > 1e-3))
            fail(`${here}.${side}`, "與自動模式依鄰點算出的把手不一致");
        }
      }
    });
  });
  return structuredClone(input) as Doc;
}

export const serialise = (doc: Doc) => JSON.stringify(doc, null, 2) + "\n";

export function parse(text: string): Doc {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e: any) {
    throw new Error(`JSON 格式錯誤：${e.message}`);
  }
  return validate(data);
}

// --- The draft kept on this device ----------------------------------------

export const DRAFT_KEY = "fuji-drive:road-anchors:v1:world-ring";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
/** `exported` is the text last written out as a file, to tell the two apart. */
/** `at` is when it was stored, to tell it from a newer project file. */
export type Saved = { doc: Doc; exported: string; at?: number };
export const saveDraft = (storage: Store, value: Saved, key = DRAFT_KEY) =>
  storage.setItem(key, JSON.stringify(value));
/** The stored draft: nothing, the draft, or why it cannot be used. */
export function readDraft(
  storage: Pick<Store, "getItem">,
  key = DRAFT_KEY,
): { saved?: Saved; error?: string } {
  try {
    const text = storage.getItem(key);
    if (!text) return {};
    const value = JSON.parse(text);
    return {
      saved: {
        doc: validate(value.doc),
        exported: String(value.exported),
        ...(Number.isFinite(value.at) ? { at: value.at } : {}),
      },
    };
  } catch (e: any) {
    return { error: e.message };
  }
}

// The painted markings of the north junction and Route 137's north-east arm, as
// data in map metres ([x, z]: x east, z south): src/road-data/north-paint.json.
// The game draws from it (paintdraw.ts) and the editor (?edit) changes it.
// Everything here is free of the DOM, so node can check it.
import MARKINGS from "./road-data/jp-road-markings.json" with { type: "json" };
import { controls, flatten } from "./anchor/geometry";
import * as A from "./anchor/model";

export type P = [number, number];
export type Color = "white" | "orange" | "worn";
/** `zone`: the outline of a hatched zone. `edge`: a road's edge line, running
 * on beyond the traced junction. `stop`: a stop line. */
export type Line = {
  id: string;
  color: Color;
  width: number;
  dash?: number;
  gap?: number;
  role?: "zone" | "edge" | "stop";
  points: P[];
  /** Anchors and handles, where it was drawn with them: `points` follow. */
  curve?: Curve;
  group?: string;
  added?: boolean;
  /** The built-in line this takes the place of (paintedits.ts): kept with the
   * edits, never in the data file. */
  base?: string;
  /** Of such a line: its dashes' start, their measured places, and a colour
   * that is none of the three. */
  phase?: number;
  spans?: [number, number][];
  tint?: number;
  /** A line of the data file held as a curve since a point of it was wanted:
   * in the editor only. */
  picked?: boolean;
};
export type Curve = { closed: boolean; anchors: A.Anchor[] };
export type Shape = {
  id: string;
  kind: "arrow" | "letter" | "chevron" | "dash" | "bar" | "nose" | "piece";
  color: Color;
  outline: P[];
  holes?: P[][];
  group?: string;
  added?: boolean;
};
/** A character drawn on a sheet. `angle` turns it as three.js rotateY does. */
export type Text = {
  id: string;
  char: string;
  at: P;
  angle: number;
  width: number;
  length: number;
  group?: string;
  added?: boolean;
};
/** A hatched zone drawn from its outline. `heading` is the way of travel, in
 * radians clockwise from north; `angle` is that of the stripes to it. */
export type Hatch = {
  id: string;
  outline: P[];
  heading: number;
  angle: number;
  width: number;
  pitch: number;
  group?: string;
  added?: boolean;
};
export type PaintData = {
  version: 1;
  lines: Line[];
  shapes: Shape[];
  texts: Text[];
  hatches: Hatch[];
  /** The two dashed lines of the right turn; their dashes are `shapes`. */
  guides: P[][];
  /** What lies just outside the area: shown in the editor, never changed. */
  outside: { color: Color; width: number; points: P[] }[];
};
export type Item = Line | Shape | Text | Hatch;
const COLLECTIONS = ["lines", "shapes", "texts", "hatches"] as const;

/** Where the file's own markings lie: the north junction and Route 137. */
const AREA = { x0: 1400, z0: 250, x1: 1960, z1: 760 };
/** Whether an item goes in the layer of its own (addedpaint.ts): drawn anew,
 * or taken out of the area the built-in paint can be laid in. */
export function drawnApart(item: any): boolean {
  if (item.added) return true;
  const places: P[] = item.points ?? item.outline ?? [item.at];
  return places.some(
    ([x, z]) => x < AREA.x0 || x > AREA.x1 || z < AREA.z0 || z > AREA.z1,
  );
}
/** The map box everything must lie in: all of the game's map. */
export const BOUNDS = { x0: -7000, z0: -3100, x1: 4200, z1: 4000 };

// --- Reading and writing -------------------------------------------------

const mm = (v: number) => Math.round(v * 1000) / 1000;
const point = ([x, z]: P): P => [mm(x), mm(z)];
const fine = (v: number) => Math.round(v * 1e9) / 1e9;

function fail(what: string): never {
  throw new Error(`標線資料有誤：${what}`);
}
const list = (v: unknown, what: string, most: number): any[] => {
  if (!Array.isArray(v) || v.length > most) fail(what);
  return v as any[];
};
const num = (v: unknown, from: number, to: number, what: string): number => {
  if (typeof v !== "number" || !(v >= from && v <= to)) fail(what);
  return v as number;
};
const word = (v: unknown, what: string): string => {
  if (typeof v !== "string" || !v || v.length > 60) fail(what);
  return v as string;
};
const oneOf = <T extends string>(v: unknown, all: T[], what: string): T => {
  if (!all.includes(v as T)) fail(what);
  return v as T;
};
const spot = (v: unknown, what: string): P => {
  if (!Array.isArray(v) || v.length !== 2) fail(what);
  const [x, z] = v as number[];
  return [
    num(x, BOUNDS.x0, BOUNDS.x1, `${what} 超出範圍`),
    num(z, BOUNDS.z0, BOUNDS.z1, `${what} 超出範圍`),
  ];
};
const places = (v: unknown, least: number, what: string): P[] => {
  const all = list(v, what, 2000);
  if (all.length < least) fail(`${what} 點數不足`);
  return all.map((p) => spot(p, what));
};
const COLORS: Color[] = ["white", "orange", "worn"];

/** Metres along a line. One shorter than this cannot be drawn. */
export const SHORTEST = 0.01;
export const lengthOf = (points: P[]) =>
  points
    .slice(1)
    .reduce(
      (sum, [x, z], i) => sum + Math.hypot(x - points[i][0], z - points[i][1]),
      0,
    );

/** The data if it is well formed, with unknown keys dropped; else throws. */
export function validate(v: any): PaintData {
  if (!v || v.version !== 1) fail("版本");
  const ids = new Set<string>();
  const id = (value: unknown) => {
    const name = word(value, "id");
    if (ids.has(name)) fail(`id 重複 ${name}`);
    ids.add(name);
    return name;
  };
  // `added` marks what was drawn anew: the road survey leaves it where it is.
  const group = (o: any) => ({
    ...(o.group === undefined ? {} : { group: word(o.group, "group") }),
    ...(o.added ? { added: true } : {}),
  });
  const data: PaintData = {
    version: 1,
    lines: list(v.lines, "lines", 3000)
      .filter((l) => l?.base === undefined)
      .map((l): Line => {
        const out: Line = {
          id: id(l.id),
          color: oneOf(l.color, COLORS, "顏色"),
          width: num(l.width, 0.05, 1, "線寬"),
          ...group(l),
          points: l.curve === undefined ? places(l.points, 2, "線") : [],
        };
        if (l.curve !== undefined) {
          out.curve = curveOf(l.curve);
          out.points = places(sample(out.curve), 2, "曲線");
        }
        if (lengthOf(out.points) < SHORTEST) fail("長度為零的線");
        if (l.dash !== undefined || l.gap !== undefined) {
          out.dash = num(l.dash, 0.1, 50, "虛線長");
          out.gap = num(l.gap, 0.1, 50, "虛線間隔");
        }
        if (l.role !== undefined)
          out.role = oneOf(l.role, ["zone", "edge", "stop"], "role");
        return out;
      }),
    shapes: list(v.shapes, "shapes", 3000).map((s): Shape => ({
      id: id(s.id),
      kind: oneOf(
        s.kind,
        ["arrow", "letter", "chevron", "dash", "bar", "nose", "piece"],
        "圖形種類",
      ),
      color: oneOf(s.color, COLORS, "顏色"),
      outline: places(s.outline, 3, "圖形"),
      ...(s.holes === undefined
        ? {}
        : {
            holes: list(s.holes, "holes", 20).map((h) => places(h, 3, "孔")),
          }),
      ...group(s),
    })),
    texts: list(v.texts, "texts", 300).map((t): Text => {
      const char = word(t.char, "字");
      if ([...char].length !== 1) fail("一個文字物件只能有一個字");
      return {
        id: id(t.id),
        char,
        at: spot(t.at, "字"),
        angle: num(t.angle, -100, 100, "角度"),
        width: num(t.width, 0.2, 10, "字寬"),
        length: num(t.length, 0.2, 10, "字長"),
        ...group(t),
      };
    }),
    hatches: list(v.hatches, "hatches", 100).map((h): Hatch => ({
      id: id(h.id),
      outline: places(h.outline, 3, "導流帶"),
      heading: num(h.heading, -100, 100, "方向"),
      angle: num(h.angle, -1.5, 1.5, "斜角"),
      width: num(h.width, 0.05, 2, "條寬"),
      pitch: num(h.pitch, 0.3, 10, "間距"),
      ...group(h),
    })),
    guides: list(v.guides, "guides", 20).map((g) => places(g, 2, "導引線")),
    outside: list(v.outside, "outside", 100).map((l) => ({
      color: oneOf(l.color, COLORS, "顏色"),
      width: num(l.width, 0.05, 1, "線寬"),
      points: places(l.points, 2, "區外線"),
    })),
  };
  return data;
}

// --- Curves ----------------------------------------------------------------

const asDoc = (paths: A.Path[]): A.Doc => ({ ...A.empty(), paths });
/** A curve as read from a file, its anchors checked as the draft's are. */
function curveOf(v: any): Curve {
  if (typeof v?.closed !== "boolean") fail("曲線");
  const [path] = A.validate(
    asDoc([{ id: "p1", closed: v.closed, anchors: v.anchors }]),
  ).paths;
  if (path.anchors.length < 2) fail("曲線點數不足");
  for (const a of path.anchors) spot(a.p, "曲線");
  return { closed: path.closed, anchors: path.anchors };
}

/** The points along a curve, within 1 cm of it unless that takes too many. */
export function sample({ closed, anchors }: Curve): P[] {
  const path = { id: "p1", closed, anchors };
  for (let tolerance = 0.01; ; tolerance *= 2) {
    const out: P[] = [point(anchors[0].p)];
    for (let i = 0; i < A.segments(path); i++) {
      const [a, b] = A.ends(path, i);
      // A straight run needs only its end.
      const along =
        !a.out && !b.in ? [b.p] : flatten(controls(a, b), tolerance).slice(1);
      for (const s of along) {
        const p = point("p" in s ? s.p : s),
          last = out.at(-1)!;
        if (p[0] !== last[0] || p[1] !== last[1]) out.push(p);
      }
    }
    if (out.length <= 2000 || tolerance > 1) return out;
  }
}

/** The lines drawn as curves, as the anchor tools take them: a line's id is
 * its path's. */
export const curvePaths = (data: PaintData): A.Path[] =>
  data.lines.flatMap((l) =>
    l.curve ? [{ id: l.id, ...structuredClone(l.curve) }] : [],
  );

export type Look = Pick<Line, "color" | "width" | "dash" | "gap">;
/** Metres along a line to the place on it nearest p. */
function along(points: P[], p: A.Anchor["p"]) {
  let best = Infinity,
    found = 0,
    run = 0;
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1],
      u = points[i][0] - ax,
      v = points[i][1] - az,
      l = Math.hypot(u, v),
      t = Math.max(
        0,
        Math.min(1, ((p[0] - ax) * u + (p[1] - az) * v) / (l * l || 1)),
      ),
      d = Math.hypot(p[0] - ax - u * t, p[1] - az - v * t);
    if (d < best) [best, found] = [d, run + l * t];
    run += l;
  }
  return found;
}
/**
 * The drawing with its curves as the anchor tools now have them: changed ones
 * resampled, those gone removed, and new ones given `look`. The same drawing
 * if nothing changed.
 */
export function setCurves(
  data: PaintData,
  paths: A.Path[],
  look: Look = { color: "white", width: 0.15 },
): PaintData {
  const byId = new Map(paths.map((p) => [p.id, p]));
  let changed = false;
  const lines = data.lines.flatMap((line): Line[] => {
    if (!line.curve) return [line];
    const path = byId.get(line.id);
    byId.delete(line.id);
    if (!path) {
      changed = true;
      return [];
    }
    const curve = { closed: path.closed, anchors: path.anchors };
    if (JSON.stringify(curve) === JSON.stringify(line.curve)) return [line];
    changed = true;
    const points = sample(curve);
    return points.length > 1
      ? [{ ...line, curve: structuredClone(curve), points }]
      : [];
  });
  let next = { ...data, lines };
  const byPath = (id: string) =>
    new Set(paths.find((p) => p.id === id)!.anchors.map((a) => a.id));
  /** The look of the line a new path was cut from: the one still there that
   * shares most places with it (pieces of one line share their ends). */
  const parent = (path: A.Path): Partial<Line> | undefined => {
    const places = new Set(path.anchors.map((a) => `${point(a.p)}`));
    const shared = (l: Line) =>
      l.curve?.anchors.filter((a) => places.has(`${point(a.p)}`)).length ?? 0;
    const [from] = data.lines
      .filter((l) => shared(l) && paths.some((other) => other.id === l.id))
      .sort((a, b) => shared(b) - shared(a));
    if (!from) return;
    // A piece of an existing line only if that line gave something up: a new
    // line drawn from one of its points is the drawer's own.
    if (from.base || from.picked) {
      const left = byPath(from.id);
      if (from.curve!.anchors.every((a) => left.has(a.id))) return;
    }
    const look = {
      color: from.color,
      width: from.width,
      ...(from.dash ? { dash: from.dash, gap: from.gap } : {}),
      // A piece of an existing line is still one.
      ...(from.picked ? { picked: true, role: from.role } : {}),
    };
    if (!from.base) return look;
    // A piece of a built-in line stays one, its dashes where they were.
    const start = along(from.points, path.anchors[0].p);
    return {
      ...look,
      base: from.base,
      ...(from.tint === undefined ? {} : { tint: from.tint }),
      ...(from.dash
        ? { phase: ((from.phase ?? 0) + start) % (from.dash + from.gap!) }
        : {}),
      ...(from.spans
        ? {
            spans: from.spans
              .map(([a, b]): [number, number] => [
                Math.max(0, mm(a - start)),
                mm(b - start),
              ])
              .filter(([a, b]) => b - a > 0.05),
          }
        : {}),
    };
  };
  for (const path of byId.values()) {
    const curve = structuredClone({
        closed: path.closed,
        anchors: path.anchors,
      }),
      points = sample(curve);
    if (points.length < 2 || lengthOf(points) < SHORTEST) continue;
    changed = true;
    // The line goes by its path's name, so that the tools keep hold of it.
    const id = find(next, path.id) ? freeId(next, "line") : path.id;
    const from = parent(path);
    next = {
      ...next,
      lines: [
        ...next.lines,
        {
          id,
          ...((from ?? look) as Look),
          ...(from?.base ? {} : { added: true }),
          curve,
          points,
        },
      ],
    };
  }
  return changed ? next : data;
}

/** Straight lines among `ids` become curves of corners, point for point. */
export function toCurve(data: PaintData, ids: string[]): PaintData {
  const taken = new Set(
    curvePaths(data)
      .flatMap((p) => p.anchors)
      .map((a) => a.id),
  );
  let n = 0;
  const next = () => {
    do n++;
    while (taken.has(`n${n}`));
    return `n${n}`;
  };
  return only(data, ids, (line) => {
    if (!line.points || line.curve) return line;
    const round =
      line.points.length > 3 &&
      line.points[0][0] === line.points.at(-1)[0] &&
      line.points[0][1] === line.points.at(-1)[1];
    const at: P[] = round ? line.points.slice(0, -1) : line.points;
    const anchors = at
      .filter(
        (p, i) =>
          !i ||
          Math.hypot(p[0] - at[i - 1][0], p[1] - at[i - 1][1]) >= A.CLOSEST,
      )
      .map((p) => ({
        id: next(),
        p: [...p],
        in: null,
        out: null,
        mode: "corner",
      }));
    return { ...line, curve: { closed: round, anchors } };
  });
}

/** Copies of items, moved by (dx, dz): new ids, their groups their own. */
export function duplicate(
  data: PaintData,
  ids: string[],
  dx: number,
  dz: number,
  from: PaintData = data,
) {
  let next = data;
  const made: string[] = [],
    groups = new Map<string, string>(),
    anchors = new Set(
      curvePaths(data)
        .flatMap((p) => p.anchors)
        .map((a) => a.id),
    );
  let n = 0;
  for (const key of COLLECTIONS)
    for (const item of (from[key] as Item[]).filter((i) =>
      ids.includes(i.id),
    )) {
      const copy: any = {
        ...structuredClone(item),
        id: freeId(next, "points" in item ? "line" : "item"),
        added: true,
      };
      // A copy of a built-in line is a line of one's own.
      for (const own of ["base", "phase", "spans", "tint", "picked"])
        delete copy[own];
      if (item.group) {
        if (!groups.has(item.group))
          groups.set(item.group, freeId(next, "group"));
        copy.group = groups.get(item.group);
      }
      for (const a of copy.curve?.anchors ?? []) {
        do n++;
        while (anchors.has(`n${n}`));
        a.id = `n${n}`;
        anchors.add(a.id);
      }
      next = { ...next, [key]: [...(next[key] as Item[]), copy] };
      made.push(copy.id);
    }
  return { data: translate(next, made, dx, dz), ids: made };
}

/** The data file's part of a drawing: without the edits of built-in lines. */
export const northOf = (data: PaintData): PaintData =>
  data.lines.some((l) => l.base)
    ? { ...data, lines: data.lines.filter((l) => !l.base) }
    : data;

/** One item to a line, so that changes read well in a diff. */
export function serialise(data: PaintData): string {
  const block = (key: keyof PaintData) => {
    const all = data[key] as unknown[];
    return all.length
      ? `"${key}": [\n${all.map((v) => JSON.stringify(v)).join(",\n")}\n]`
      : `"${key}": []`;
  };
  data = northOf(data);
  const blocks = [...COLLECTIONS, "guides" as const, "outside" as const].map(
    block,
  );
  return `{\n"version": 1,\n${blocks.join(",\n")}\n}\n`;
}

// --- The draft kept in the browser ---------------------------------------

export const DRAFT = "fuji-paint-draft";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The draft, if there is one that can be read and drawn by `build`; `broken`
 * if something is stored that cannot. */
export function readDraft(
  storage: Pick<Store, "getItem">,
  build: (data: PaintData) => unknown,
): { data?: PaintData; broken?: boolean } {
  let text: string | null;
  try {
    text = storage.getItem(DRAFT);
  } catch {
    return {};
  }
  if (!text) return {};
  try {
    const data = validate(JSON.parse(text));
    build(data);
    return { data };
  } catch {
    return { broken: true };
  }
}
export const loadDraft = (storage: Pick<Store, "getItem">) =>
  readDraft(storage, () => {}).data;
export const saveDraft = (storage: Store, data: PaintData) =>
  storage.setItem(DRAFT, serialise(validate(data)));
export const clearDraft = (storage: Store) => storage.removeItem(DRAFT);

// --- Edits: each gives a new drawing and leaves the old one --------------

export const itemsOf = (data: PaintData): Item[] =>
  COLLECTIONS.flatMap((key) => data[key] as Item[]);
export const find = (data: PaintData, id: string) =>
  itemsOf(data).find((i) => i.id === id);

/** The data with every item passed through `change`; null drops it. */
function each(data: PaintData, change: (item: any) => any): PaintData {
  const out: any = { ...data };
  for (const key of COLLECTIONS)
    out[key] = (data[key] as Item[]).map(change).filter(Boolean);
  return out;
}
const only = (data: PaintData, ids: string[], change: (item: any) => any) => {
  const chosen = new Set(ids);
  return each(data, (item) => (chosen.has(item.id) ? change(item) : item));
};
/** Every place of an item passed through `move`. */
function moved(item: any, move: (p: P) => P) {
  const out = { ...item };
  const all = (points: P[]) => points.map((p) => point(move(p)));
  if (out.curve) {
    out.curve = {
      closed: out.curve.closed,
      anchors: out.curve.anchors.map((a: A.Anchor) => {
        const p = point(move(a.p)),
          // A handle goes as its end does, turned with it.
          handle = (h: P | null) => {
            if (!h) return null;
            const to = move([a.p[0] + h[0], a.p[1] + h[1]]),
              at = move(a.p);
            // Finer than places: the two sides must stay in one line.
            return [fine(to[0] - at[0]), fine(to[1] - at[1])] as P;
          };
        return { ...a, p, in: handle(a.in), out: handle(a.out) };
      }),
    };
    out.points = sample(out.curve);
  } else if (out.points) out.points = all(out.points);
  if (out.outline) out.outline = all(out.outline);
  if (out.holes) out.holes = out.holes.map(all);
  if (out.at) out.at = point(move(out.at));
  return out;
}

export const translate = (
  data: PaintData,
  ids: string[],
  dx: number,
  dz: number,
) => only(data, ids, (i) => moved(i, ([x, z]) => [x + dx, z + dz]));

/** Turns items clockwise, seen from above with north up, about `centre`. */
export function rotate(data: PaintData, ids: string[], by: number, centre: P) {
  const c = Math.cos(by),
    s = Math.sin(by),
    turn = (v: number) => Math.round(v * 1e5) / 1e5;
  return only(data, ids, (item) => {
    const out = moved(item, ([x, z]) => [
      centre[0] + (x - centre[0]) * c - (z - centre[1]) * s,
      centre[1] + (x - centre[0]) * s + (z - centre[1]) * c,
    ]);
    if ("angle" in out && out.at) out.angle = turn(out.angle - by);
    if ("heading" in out) out.heading = turn(out.heading + by);
    return out;
  });
}

export const remove = (data: PaintData, ids: string[]) =>
  only(data, ids, () => null);

/** The point lists of an item: a shape's outline is first, then its holes. */
export const rings = (item: any): P[][] =>
  item.points
    ? [item.points]
    : item.outline
      ? [item.outline, ...(item.holes ?? [])]
      : [];
const closed = (points: P[]) =>
  points.length > 2 &&
  points[0][0] === points.at(-1)![0] &&
  points[0][1] === points.at(-1)![1];

function edit(
  data: PaintData,
  id: string,
  ring: number,
  change: (points: P[], item: any) => P[] | undefined,
) {
  const item = find(data, id),
    points = item && rings(item)[ring];
  // A curve's points are sampled from it: they are not edited one by one.
  const next = points && !(item as Line).curve && change(points, item);
  if (!next) return data;
  return only(data, [id], (i) =>
    i.points
      ? { ...i, points: next }
      : ring === 0
        ? { ...i, outline: next }
        : {
            ...i,
            holes: i.holes.map((h: P[], k: number) =>
              k === ring - 1 ? next : h,
            ),
          },
  );
}

export const movePoint = (
  data: PaintData,
  id: string,
  ring: number,
  index: number,
  to: P,
) =>
  edit(data, id, ring, (points, item) => {
    const out = [...points];
    out[index] = point(to);
    // A closed line stays closed.
    if (item.points && closed(points)) {
      if (index === 0) out[out.length - 1] = out[0];
      if (index === out.length - 1) out[0] = out[index];
    }
    return out;
  });

export const insertPoint = (
  data: PaintData,
  id: string,
  ring: number,
  after: number,
  at: P,
) =>
  edit(data, id, ring, (points) => [
    ...points.slice(0, after + 1),
    point(at),
    ...points.slice(after + 1),
  ]);

export const deletePoint = (
  data: PaintData,
  id: string,
  ring: number,
  index: number,
) =>
  edit(data, id, ring, (points, item) => {
    const left = points.filter((_, i) => i !== index);
    if (item.points)
      return left.length >= 2 && lengthOf(left) >= SHORTEST ? left : undefined;
    return left.length >= 3 ? left : undefined;
  });

/** A free id: `name-new-1`, `name-new-2`, ... */
export function freeId(data: PaintData, name: string) {
  const taken = new Set(itemsOf(data).flatMap((i) => [i.id, i.group ?? ""]));
  let k = 1;
  while (taken.has(`${name}-new-${k}`)) k++;
  return `${name}-new-${k}`;
}

// --- Templates ------------------------------------------------------------

export const TEMPLATES = [
  { id: "arrow-S", label: "直行箭頭" },
  { id: "arrow-L", label: "左轉箭頭" },
  { id: "arrow-R", label: "右轉箭頭" },
  { id: "arrow-LS", label: "直行＋左轉箭頭" },
  { id: "arrow-SR", label: "直行＋右轉箭頭" },
  { id: "arrow-LR", label: "左右轉箭頭" },
  { id: "chevron", label: "人字導流標記" },
  { id: "text", label: "路面文字" },
  { id: "bar", label: "白色橫條" },
  { id: "stop", label: "停止線" },
  { id: "hatch", label: "導流帶（斜紋）" },
] as const;
export type TemplateId = (typeof TEMPLATES)[number]["id"];

/** A 5 m arrow in one piece, x to the right and y forward from its tail.
 * After arrowPolygons() in roadpaint.ts; the turn arrows alone are stretched
 * to 5 m (shape unverified). */
export function arrowOutline(ways: string): P[] {
  const h = MARKINGS.arrowDimensions.stemWidthM / 2,
    straight = ways.includes("S"),
    top = straight ? 3.4 : 2.2,
    low = 1.9 + (0.4 * h) / 0.45,
    high = 2.2 + (0.35 * h) / 0.45;
  /** A branch to side s, from its upper meeting with the stem to its lower. */
  const branch = (s: number): P[] => [
    [s * h, straight ? high : 2.2],
    [s * 0.45, 2.55],
    [s * 0.45, 3.05],
    [s * 0.95, 2.55],
    [s * 0.45, 1.95],
    [s * 0.45, 2.3],
    [s * h, low],
  ];
  const out: P[] = [
    [-h, 0],
    [h, 0],
  ];
  if (ways.includes("R")) out.push(...branch(1).reverse());
  if (straight) out.push([h, top], [0.4, top], [0, 5], [-0.4, top], [-h, top]);
  else if (!ways.includes("R")) out.push([h, top]);
  if (ways.includes("L")) out.push(...branch(-1));
  else if (!straight) out.push([-h, top]);
  const stretch = straight ? 1 : 5 / 3.05;
  return out.map(([x, y]) => [x, y * stretch]);
}

/** Places a template at `at`, facing `heading` (radians clockwise from north,
 * the way its driver goes). */
export function place(
  data: PaintData,
  template: TemplateId,
  at: P,
  heading: number,
  text = "止まれ",
): { data: PaintData; ids: string[] } {
  const f: P = [Math.sin(heading), -Math.cos(heading)],
    r: P = [-f[1], f[0]];
  const to = ([x, y]: P): P =>
    point([at[0] + r[0] * x + f[0] * y, at[1] + r[1] * x + f[1] * y]);
  const out = { ...data };
  const shape = (kind: Shape["kind"], local: P[]) => {
    const id = freeId(data, kind);
    out.shapes = [
      ...data.shapes,
      { id, kind, color: "white", outline: local.map(to) },
    ];
    return [id];
  };
  let ids: string[];
  if (template.startsWith("arrow-")) {
    // Centred on the place clicked.
    ids = shape(
      "arrow",
      arrowOutline(template.slice(6)).map(([x, y]) => [x, y - 2.5]),
    );
  } else if (template === "chevron") {
    ids = shape("chevron", [
      [-1.2, -1.2],
      [0, 0.3],
      [1.2, -1.2],
      [1.2, -0.3],
      [0, 1.2],
      [-1.2, -0.3],
    ]);
  } else if (template === "bar") {
    ids = shape("bar", [
      [-0.225, -1.5],
      [0.225, -1.5],
      [0.225, 1.5],
      [-0.225, 1.5],
    ]);
  } else if (template === "stop") {
    const id = freeId(data, "stop");
    out.lines = [
      ...data.lines,
      {
        id,
        color: "white",
        width: 0.45,
        role: "stop",
        points: [to([-1.5, 0]), to([1.5, 0])],
      },
    ];
    ids = [id];
  } else if (template === "hatch") {
    const id = freeId(data, "hatch");
    out.hatches = [
      ...data.hatches,
      {
        id,
        outline: [to([-1.5, -5]), to([1.5, -5]), to([1.5, 5]), to([-1.5, 5])],
        heading: Math.round(heading * 1e5) / 1e5,
        angle: 0.7854,
        width: 0.45,
        pitch: 1.4,
      },
    ];
    ids = [id];
  } else {
    const chars = [...text].filter((c) => c.trim()).slice(0, 20),
      group = freeId(data, "text");
    ids = chars.map((_, k) => `${group}-${k + 1}`);
    out.texts = [
      ...data.texts,
      // The first character lies farthest from its driver.
      ...chars.map((char, k) => ({
        id: ids[k],
        char,
        at: to([0, ((chars.length - 1) / 2 - k) * 3.1]),
        angle: Math.round(-heading * 1e5) / 1e5,
        width: 1.5,
        length: 2.4,
        group,
      })),
    ];
  }
  return { data: out, ids };
}

/** The corners of a character's sheet. */
export function textCorners({ at, angle, width, length }: Text): P[] {
  const c = Math.cos(angle),
    s = Math.sin(angle);
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([u, v]) => {
    const x = (u * width) / 2,
      z = (v * length) / 2;
    return [at[0] + x * c + z * s, at[1] - x * s + z * c];
  });
}

// --- Undo -----------------------------------------------------------------

export type History<T = PaintData> = { past: T[]; now: T; next: T[] };
export const history = <T = PaintData>(now: T): History<T> => ({
  past: [],
  now,
  next: [],
});
export const commit = <T>(h: History<T>, now: T): History<T> =>
  now === h.now ? h : { past: [...h.past.slice(-199), h.now], now, next: [] };
export const undo = <T>(h: History<T>): History<T> =>
  h.past.length
    ? {
        past: h.past.slice(0, -1),
        now: h.past.at(-1)!,
        next: [h.now, ...h.next],
      }
    : h;
export const redo = <T>(h: History<T>): History<T> =>
  h.next.length
    ? { past: [...h.past, h.now], now: h.next[0], next: h.next.slice(1) }
    : h;

// --- The picture underneath ----------------------------------------------

/** Turned, scaled and moved (never mirrored): u = a x - b y + tx, and
 * v = b x + a y + ty. */
export type Transform = { a: number; b: number; tx: number; ty: number };
export const apply = ({ a, b, tx, ty }: Transform, [x, y]: P): P => [
  a * x - b * y + tx,
  b * x + a * y + ty,
];
/** The transform taking p1 to q1 and p2 to q2. */
export function align(p1: P, p2: P, q1: P, q2: P): Transform | undefined {
  const x = p2[0] - p1[0],
    y = p2[1] - p1[1],
    u = q2[0] - q1[0],
    v = q2[1] - q1[1],
    d = x * x + y * y;
  if (d < 1e-9 || u * u + v * v < 1e-9) return;
  const a = (u * x + v * y) / d,
    b = (v * x - u * y) / d;
  return {
    a,
    b,
    tx: q1[0] - a * p1[0] + b * p1[1],
    ty: q1[1] - b * p1[0] - a * p1[1],
  };
}

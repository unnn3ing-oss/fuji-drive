// Changes to the built-in markings: src/road-data/paint-edits.json, made with
// the editor (?edit). Each entry names a line (paintrecord.ts) by its id and
// form, and gives the curves painted in its place; none, and it is gone.
// No DOM.
import FILE from "./road-data/paint-edits.json" with { type: "json" };
import { sample, validate as validPaint, type Curve } from "./paintdata";

export type EditLine = {
  /** As in paint: 0xf1f0e8. */
  color: number;
  width: number;
  dash?: number;
  gap?: number;
  phase?: number;
  spans?: [number, number][];
} & Curve;
export type Edit = { fp: string; lines: EditLine[] };
export type Edits = { version: 1; edits: Record<string, Edit> };

function fail(what: string): never {
  throw new Error(`原有標線修改資料有誤：${what}`);
}
const num = (v: unknown, from: number, to: number, what: string): number => {
  if (typeof v !== "number" || !(v >= from && v <= to)) fail(what);
  return v as number;
};

function lineOf(l: any, k: number): EditLine {
  // The curve is checked as a drawn line's is.
  const [checked] = validPaint({
    version: 1,
    lines: [
      {
        id: `e${k}`,
        color: "white",
        width: l?.width,
        curve: { closed: l?.closed, anchors: l?.anchors },
      },
    ],
    shapes: [],
    texts: [],
    hatches: [],
    guides: [],
    outside: [],
  }).lines;
  const out: EditLine = {
    color: num(l.color, 0, 0xffffff, "顏色"),
    width: checked.width,
    closed: checked.curve!.closed,
    anchors: checked.curve!.anchors,
  };
  if (l.dash !== undefined) {
    out.dash = num(l.dash, 0.1, 50, "虛線長");
    out.gap = num(l.gap, 0.1, 50, "虛線間隔");
    out.phase = num(l.phase ?? 0, -1e4, 1e4, "虛線起點");
  }
  if (l.spans !== undefined) {
    if (!Array.isArray(l.spans) || l.spans.length > 500) fail("虛線段");
    out.spans = l.spans.map((s: any) => [
      num(s?.[0], -1e4, 1e4, "虛線段"),
      num(s?.[1], -1e4, 1e4, "虛線段"),
    ]);
  }
  return out;
}

export function validate(v: any): Edits {
  if (!v || v.version !== 1 || !v.edits || typeof v.edits !== "object")
    fail("版本");
  const ids = Object.keys(v.edits);
  if (ids.length > 2000) fail("筆數太多");
  const edits: Record<string, Edit> = {};
  for (const id of ids.sort()) {
    const e = v.edits[id];
    if (
      id.length > 60 ||
      typeof e?.fp !== "string" ||
      e.fp.length > 20 ||
      !Array.isArray(e.lines) ||
      e.lines.length > 100
    )
      fail(id);
    edits[id] = { fp: e.fp, lines: e.lines.map(lineOf) };
  }
  return { version: 1, edits };
}

/** One entry to a line, so that changes read well in a diff. */
export function serialise({ edits }: Edits) {
  const rows = Object.keys(edits)
    .sort()
    .map((id) => `${JSON.stringify(id)}: ${JSON.stringify(edits[id])}`);
  return `{\n"version": 1,\n"edits": {${
    rows.length ? `\n${rows.join(",\n")}\n` : ""
  }}\n}\n`;
}

export const DRAFT_EDITS = "fuji-paint-edits-draft";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export function readEdits(storage: Pick<Store, "getItem">): {
  data?: Edits;
  broken?: boolean;
} {
  let text: string | null;
  try {
    text = storage.getItem(DRAFT_EDITS);
  } catch {
    return {};
  }
  if (!text) return {};
  try {
    return { data: validate(JSON.parse(text)) };
  } catch {
    return { broken: true };
  }
}
export const saveEdits = (storage: Store, data: Edits) =>
  storage.setItem(DRAFT_EDITS, serialise(validate(data)));
export const clearEdits = (storage: Store) => storage.removeItem(DRAFT_EDITS);

export const fileEdits = () => validate(FILE);
let current: Edits | undefined;
/** Draws with other edits than the file's: the browser's draft. */
export function usePaintEdits(edits: Edits) {
  current = edits;
}
/** The file's, or none if it cannot be read: the game starts either way. */
export function soundFileEdits(): Edits {
  try {
    return fileEdits();
  } catch (e) {
    console.warn(e);
    return { version: 1, edits: {} };
  }
}
export const paintEdits = () => (current ??= soundFileEdits());

/** The draft after a save. Without the built-in lines loaded there is nothing
 * to say about it, and it is left as it is. */
export function keepEdits(
  storage: Pick<Store, "setItem" | "removeItem">,
  loaded: boolean,
  own: boolean,
  edits: Edits,
) {
  if (!loaded) return;
  if (own) storage.setItem(DRAFT_EDITS, serialise(validate(edits)));
  else storage.removeItem(DRAFT_EDITS);
}

/** The points of an edited line. */
export const pointsOf = (l: Curve) => sample(l);

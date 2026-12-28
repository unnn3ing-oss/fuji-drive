// The player's own road widths on the ordinary ring road
// (src/road-data/road-edits.json, or a draft in this browser): their JSON form
// and checks of it. No imports, so that the dev server's save can read it too.
// roadedits.ts lays them onto the road.

export type XZ = [number, number];
/** The paving's half widths from the centre line, so many metres along. */
export type WidthHandle = { at: number; left: number; right: number };
export type RoadEdit = {
  id: string;
  /** The two ends, places on the ring's centre line. */
  from: XZ;
  to: XZ;
  handles: WidthHandle[];
  /** The ring's points from `from` to `to` as they were, and the length along
   * them: a fingerprint to tell whether the road has changed since. */
  base: XZ[];
  length: number;
  /** Widths given by the player are estimates, never measurements. */
  evidence: "推定";
};
export type RoadEdits = { version: 1; edits: RoadEdit[] };

export const DRAFT = "fuji-road-edits-draft";
/** A draft that cannot be read is set aside here, not written over. */
export const ASIDE = "fuji-road-edits-draft-unreadable";
export const emptyEdits = (): RoadEdits => ({ version: 1, edits: [] });

function fail(why: string): never {
  throw new Error(`路寬資料有誤：${why}`);
}
const finite = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n);
function point(v: unknown, what: string): XZ {
  if (
    !Array.isArray(v) ||
    v.length !== 2 ||
    !v.every(finite) ||
    v.some((n) => Math.abs(n) > 20000)
  )
    fail(`${what}不是座標`);
  return [v[0], v[1]];
}

/** A sound copy with only the fields there should be; throws otherwise.
 * Whether the widths may be driven is for roadedits.ts to say. */
export function validate(data: any): RoadEdits {
  if (data?.version !== 1) fail("版本不是 1");
  if (!Array.isArray(data.edits) || data.edits.length > 100)
    fail("edits 不是清單，或超過 100 段");
  const ids = new Set<string>();
  const edits = data.edits.map((e: any): RoadEdit => {
    if (typeof e?.id !== "string" || !e.id || ids.has(e.id))
      fail("路段代號空白或重複");
    ids.add(e.id);
    if (e.evidence !== "推定") fail(`${e.id} 沒有標明推定`);
    if (!Array.isArray(e.handles) || !e.handles.length || e.handles.length > 100)
      fail(`${e.id} 控制點數量有誤`);
    const handles = e.handles.map((h: any): WidthHandle => {
      if (![h?.at, h?.left, h?.right].every(finite)) fail(`${e.id} 控制點有誤`);
      if (h.at < 0 || h.at > 20000) fail(`${e.id} 控制點位置有誤`);
      if (Math.min(h.left, h.right) <= 0 || Math.max(h.left, h.right) > 20)
        fail(`${e.id} 左右路緣交叉或寬度不合理`);
      return { at: h.at, left: h.left, right: h.right };
    });
    if (!Array.isArray(e.base) || e.base.length < 2 || e.base.length > 1000)
      fail(`${e.id} 沒有原道路指紋`);
    if (!(finite(e.length) && e.length > 0 && e.length < 20000))
      fail(`${e.id} 長度有誤`);
    return {
      id: e.id,
      from: point(e.from, `${e.id} 起點`),
      to: point(e.to, `${e.id} 終點`),
      handles,
      base: e.base.map((p: unknown) => point(p, `${e.id} 指紋`)),
      length: e.length,
      evidence: "推定",
    };
  });
  return { version: 1, edits };
}

export const serialise = (data: RoadEdits) =>
  JSON.stringify(validate(data), null, 1) + "\n";

/** The draft in this browser; `broken` when there is one that cannot be read. */
export function readDraft(store: { getItem(key: string): string | null }) {
  let text: string | null = null;
  try {
    text = store.getItem(DRAFT);
    if (text === null) return { data: undefined, broken: false, text };
    return { data: validate(JSON.parse(text)), broken: false, text };
  } catch {
    return { data: undefined, broken: true, text };
  }
}

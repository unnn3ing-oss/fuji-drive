// The player's own stretches of AI lanes (src/road-data/ai-routes.json, or a
// draft in this browser): their JSON form and checks. No imports, so that the
// dev server's save can read it too. airoutes.ts lays them onto the lanes.

export type XZ = [number, number];
export type RouteAnchor = {
  id: string;
  p: XZ;
  /** Bezier handles, relative to p. */
  in: XZ | null;
  out: XZ | null;
  mode: "corner" | "broken" | "smooth" | "symmetric" | "auto";
};
/** One stretch of one lane, between two places on the map. */
export type Route = {
  id: string;
  lane: string;
  from: XZ;
  to: XZ;
  /** The curve driven instead; its ends are `from` and `to`. */
  anchors: RouteAnchor[];
  /** The stretch it replaced, a place every 2 m, and its length in the lane's
   * own metres: a fingerprint to tell whether the lane has changed since. */
  base: XZ[];
  length: number;
};
export type Routes = { version: 1; routes: Route[] };

export const DRAFT = "fuji-ai-routes-draft";
/** A draft that cannot be read is set aside here, not written over. */
export const ASIDE = "fuji-ai-routes-draft-unreadable";
export const emptyRoutes = (): Routes => ({ version: 1, routes: [] });

const MODES = ["corner", "broken", "smooth", "symmetric", "auto"];
function fail(why: string): never {
  throw new Error(`AI 路線資料有誤：${why}`);
}
function point(v: unknown, what: string): XZ {
  if (
    !Array.isArray(v) ||
    v.length !== 2 ||
    !v.every((n) => typeof n === "number" && Number.isFinite(n)) ||
    v.some((n) => Math.abs(n) > 20000)
  )
    fail(`${what}不是座標`);
  return [v[0], v[1]];
}

/** A sound copy with only the fields there should be; throws otherwise. */
export function validate(data: any): Routes {
  if (data?.version !== 1) fail("版本不是 1");
  if (!Array.isArray(data.routes) || data.routes.length > 100)
    fail("routes 不是清單，或超過 100 段");
  const ids = new Set<string>();
  const routes = data.routes.map((r: any): Route => {
    if (typeof r?.id !== "string" || !r.id || ids.has(r.id))
      fail("路段代號空白或重複");
    ids.add(r.id);
    if (typeof r.lane !== "string" || !r.lane) fail(`${r.id} 沒有車道`);
    const from = point(r.from, `${r.id} 起點`),
      to = point(r.to, `${r.id} 終點`);
    if (!Array.isArray(r.anchors) || r.anchors.length < 2)
      fail(`${r.id} 錨點少於 2 個`);
    if (r.anchors.length > 200) fail(`${r.id} 錨點太多`);
    const used = new Set<string>();
    const anchors = r.anchors.map((a: any): RouteAnchor => {
      if (typeof a?.id !== "string" || used.has(a.id))
        fail(`${r.id} 錨點代號重複`);
      used.add(a.id);
      if (!MODES.includes(a.mode)) fail(`${r.id} 錨點型態不明`);
      return {
        id: a.id,
        p: point(a.p, `${r.id} 錨點`),
        in: a.in === null ? null : point(a.in, `${r.id} 把手`),
        out: a.out === null ? null : point(a.out, `${r.id} 把手`),
        mode: a.mode,
      };
    });
    const apart = (a: XZ, b: XZ) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (apart(anchors[0].p, from) > 0.01 || apart(anchors.at(-1)!.p, to) > 0.01)
      fail(`${r.id} 曲線兩端不在起訖點上`);
    if (!Array.isArray(r.base) || r.base.length < 2 || r.base.length > 4000)
      fail(`${r.id} 沒有原路線指紋`);
    if (!(typeof r.length === "number" && r.length > 0 && r.length < 20000))
      fail(`${r.id} 長度有誤`);
    return {
      id: r.id,
      lane: r.lane,
      from,
      to,
      anchors,
      base: r.base.map((p: unknown) => point(p, `${r.id} 指紋`)),
      length: r.length,
    };
  });
  return { version: 1, routes };
}

export const serialise = (data: Routes) =>
  JSON.stringify(validate(data), null, 1) + "\n";

type Store = {
  getItem(key: string): string | null;
  setItem?(key: string, value: string): void;
};
/** The draft in this browser; `broken` when there is one that cannot be read. */
export function readDraft(store: Store) {
  let text: string | null = null;
  try {
    text = store.getItem(DRAFT);
    if (text === null) return { data: undefined, broken: false, text };
    return { data: validate(JSON.parse(text)), broken: false, text };
  } catch {
    return { data: undefined, broken: true, text };
  }
}

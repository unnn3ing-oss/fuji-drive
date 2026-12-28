// What the pointer and the keys do to a road draft. Positions come in as
// canvas CSS pixels. No DOM: the page draws what this holds.
import * as H from "../paintdata";
import { toScreen, toWorld, type View } from "../editorview";
import {
  add,
  constrain,
  controls,
  dist,
  len,
  mul,
  near,
  nearest,
  sub,
  type Vec,
} from "./geometry";
import * as X from "./cut";
import * as M from "./model";
import * as O from "./ops";
import * as S from "./shape";
import { findSnap, type Snap } from "./snap";

export type Tool =
  "path" | "direct" | "pen" | "insert" | "remove" | "convert" | "scissors";
export type Mods = { shift: boolean; alt: boolean };
export type PenState = { path: string; atStart: boolean; pending: Vec | null };
/** One step of the history: the draft and what was chosen in it. */
export type State = {
  doc: M.Doc;
  anchors: string[];
  paths: string[];
  pen: PenState | null;
  born: Record<string, O.Born>;
};
export type Hit = {
  handle?: { id: string; side: M.Side };
  anchor?: string;
  segment?: { path: string; seg: number; t: number; p: Vec };
};

type Intent =
  | { k: "pan"; cx: number; cz: number }
  | { k: "anchor"; id: string; click: "only" | "off" | "keep" }
  | { k: "handle"; id: string; side: M.Side }
  | {
      k: "segment";
      path: string;
      seg: number;
      t: number;
      dead?: boolean;
      /** Shift: a click adds its ends to what is chosen, or takes them out. */
      toggle?: boolean;
      /** The pen's: let go without a drag, it puts a point in instead. */
      insert?: Hit["segment"];
    }
  | { k: "marquee"; union: boolean }
  | {
      k: "paths";
      primary: string;
      path: string;
      click: "only" | "off" | "keep";
    }
  | { k: "pen"; at: Vec; mirror: Vec | null; laid?: O.Laid }
  | { k: "close"; at: Vec; mirror: Vec | null; anchor: string }
  | {
      k: "resume";
      path: string;
      atStart: boolean;
      anchor: string;
      v?: Vec | null;
    }
  | { k: "convert"; id: string };
/** An operation shown but not yet made. */
export type Pending = { doc: M.Doc; label: string; ids: string[] };
/** An operation that takes a number, which may be changed while it shows. */
export type Kind = "simplify" | "smooth" | "remove" | "fillet" | "offset";
export const KINDS: Record<
  Kind,
  { name: string; field: string; start: number }
> = {
  simplify: { name: "簡化", field: "最大偏差 (m)", start: 0.05 },
  smooth: { name: "平滑", field: "最大偏移 (m)", start: 0.5 },
  remove: { name: "擬合刪點", field: "最大偏差 (m)", start: 0.05 },
  fillet: { name: "圓角", field: "半徑 (m)", start: 2 },
  offset: { name: "偏移", field: "距離 (m，正值向左)", start: 3 },
};
export type Drag = {
  start: Vec;
  world: Vec;
  last: Vec;
  base: M.Doc;
  moved: boolean;
  intent: Intent;
};

/** Screen reaches in CSS px: handle, anchor, segment. */
export const REACH = { handle: 7, anchor: 8, segment: 6 };
export const THRESHOLD = 3;

export class Controller {
  history: H.History<State>;
  view: View = { cx: 5, cz: 5, scale: 8 };
  size: Vec = [800, 600];
  tool: Tool = "pen";
  drag: Drag | null = null;
  preview: M.Doc | null = null;
  pending:
    | (Pending & {
        exact: boolean;
        turned?: string[];
        values: Partial<State>;
      })
    | null = null;
  /** The pen's first point, not yet part of any path. */
  first: O.Laid | null = null;
  hover: Hit = {};
  cursor: Vec = [0, 0];
  /** The pointer is not over the drawing: keys show nothing under it. */
  private away = true;
  message = "";
  error = false;
  space = false;
  snapOn = true;
  snapPaused = false;
  grid = true;
  /** The parallel, perpendicular, extension, equal and tangent lines. */
  guides = true;
  snap: Snap | null = null;
  /** Lines shown beside the draft, to snap to but never changed. */
  also: M.Path[] = [];
  /** The numbered operation open, whether or not it could be shown. */
  op: { kind: Kind; value: number } | null = null;
  private lastSide = new Map<string, M.Side>();
  /** On the paths this says yes to, Shift+click on a second point chooses the
   * whole run between the two, and Delete then takes that run away. */
  ranges?: (path: string) => boolean;
  /** Paths that are pieces of one line: their meeting ends are chosen and
   * moved together, and a run goes on from one into the next. */
  joined?: O.Joined;
  /** Paths the pen passes over, as if they were not there. */
  locked?: (path: string) => boolean;
  /** The point a run would start from, and the run chosen. */
  private lead: string | null = null;
  private run: ReturnType<typeof O.between> = null;
  /** What the drag under way was last refused for. */
  private refusal = "";
  private nudging = false;

  constructor(doc: M.Doc = M.empty()) {
    this.history = H.history<State>({
      doc,
      anchors: [],
      paths: [],
      pen: null,
      born: {},
    });
  }

  get state() {
    return this.history.now;
  }
  /** What is to be shown: the drag under way, else the operation waiting to
   * be taken up, else what is committed. */
  get doc() {
    return this.preview ?? this.pending?.doc ?? this.state.doc;
  }
  say(message: string, error = false) {
    this.message = message;
    this.error = error;
  }
  /** Changes what is chosen. Choosing is not a step of the history. */
  private choose(values: Partial<State>) {
    if (values.anchors && this.joined)
      values = {
        ...values,
        anchors: [
          ...new Set(
            values.anchors.flatMap((id) => [
              id,
              ...O.twins(this.state.doc, id, this.joined),
            ]),
          ),
        ],
      };
    this.history = { ...this.history, now: { ...this.state, ...values } };
  }
  /** Puts away what was being shown. */
  private drop() {
    this.pending = null;
    this.op = null;
  }
  /** Takes a new draft into the history, if it may be. `exact` marks a split,
   * which leaves the shape beside a locked anchor as it was. */
  commit(
    doc: M.Doc,
    values: Partial<State> = {},
    exact = false,
    turned?: string[],
  ) {
    this.preview = null;
    this.drop();
    this.nudging = false;
    if (doc !== this.state.doc) this.snap = null;
    if (doc === this.state.doc) {
      this.choose(values);
      return true;
    }
    const why = O.fault(doc) ?? X.lockFault(this.state.doc, doc, exact, turned);
    if (why) {
      this.say(`無法套用。${why}`, true);
      return false;
    }
    this.history = H.commit(this.history, { ...this.state, ...values, doc });
    // What was under the pointer may be gone; the next move looks again.
    this.hover = {};
    return true;
  }

  // --- Coordinates and picking ----------------------------------------------

  screen(p: Vec): Vec {
    return toScreen(this.view, ...this.size, p);
  }
  world(s: Vec): Vec {
    return toWorld(this.view, ...this.size, s);
  }
  /** The path that wins when two are equally near. */
  private activePath() {
    const s = this.state;
    return (
      s.pen?.path ??
      s.paths[0] ??
      (s.anchors[0] && M.locate(s.doc, s.anchors[0])?.path.id)
    );
  }
  /** Which anchors show their handles. */
  handleOwners() {
    return this.tool === "path" ? [] : this.state.anchors;
  }
  hit(s: Vec): Hit {
    const doc = this.state.doc,
      hit: Hit = {},
      active = this.activePath();
    if (this.tool === "direct" || this.tool === "convert") {
      let best = REACH.handle;
      for (const id of this.handleOwners()) {
        const a = M.locate(doc, id)?.anchor;
        for (const side of ["in", "out"] as const) {
          if (!a?.[side]) continue;
          const d = dist(s, this.screen(add(a.p, a[side]!)));
          if (d <= best) [best, hit.handle] = [d, { id, side }];
        }
      }
    }
    // Later paths are drawn on top; the active one goes before all.
    const order = doc.paths
      .filter((p) => !(this.tool === "pen" && this.locked?.(p.id)))
      .reverse()
      .sort((a, b) => Number(b.id === active) - Number(a.id === active));
    let best = Infinity;
    for (const path of order)
      for (const a of path.anchors) {
        const d = dist(s, this.screen(a.p));
        if (d <= REACH.anchor && d < best - 1e-9)
          [best, hit.anchor] = [d, a.id];
      }
    const q = this.world(s),
      reach = REACH.segment / this.view.scale;
    best = Infinity;
    for (const path of order)
      for (let seg = 0; seg < M.segments(path); seg++) {
        const c = controls(...M.ends(path, seg));
        if (!near(c, q, reach)) continue;
        const n = nearest(c, q, 0.25 / this.view.scale);
        if (n.d <= reach && n.d < best - 1e-9)
          [best, hit.segment] = [n.d, { path: path.id, seg, t: n.t, p: n.p }];
      }
    return hit;
  }

  // --- Snapping -------------------------------------------------------------

  /** A place for a point, snapped. `moving` anchors are not snapped to. */
  private place(
    at: Vec,
    mods: Mods,
    origin: Vec | null,
    moving: Set<string> = new Set(),
    base: M.Doc = this.state.doc,
    from: { p: Vec; straight: boolean }[] = [],
  ): Vec {
    const ray =
      mods.shift && origin
        ? { origin, to: add(origin, constrain(sub(at, origin))) }
        : null;
    const free = ray ? ray.to : at;
    if (!this.snapOn || this.snapPaused) {
      this.snap = null;
      return free;
    }
    const seen = this.also.length
      ? { ...base, paths: [...base.paths, ...this.also] }
      : base;
    this.snap = findSnap(seen, free, {
      scale: this.view.scale,
      grid: this.grid,
      moving,
      origin: ray ? ray.origin : null,
      held: this.snap,
      guides: this.guides,
      from,
    });
    return this.snap ? this.snap.p : free;
  }

  // --- The pointer ----------------------------------------------------------

  /** Where the pen's next segment would run from. */
  private penFrom() {
    const end = this.penEnd(),
      on = this.penPath();
    // An automatic end is bent anew by the point added after it.
    const auto =
      on && on.path.anchors.at(on.pen.atStart ? 0 : -1)!.mode === "auto";
    return end ? [{ p: end.p, straight: !end.handle && !auto }] : [];
  }
  /** The anchors beside one being moved, which stay where they are. */
  private beside(base: M.Doc, id: string, moving: Set<string>) {
    const { path, index, anchor } = M.locate(base, id)!,
      n = path.anchors.length;
    return (["in", "out"] as const).flatMap((side) => {
      if (!M.hasSide(path, index, side)) return [];
      const a = path.anchors[(index + (side === "in" ? n - 1 : 1)) % n];
      if (moving.has(a.id)) return [];
      // An automatic neighbour's handle follows the move: not to go by.
      const theirs = a[M.other(side)];
      return [
        {
          p: a.p,
          // An automatic neighbour will take handles whatever it has now.
          straight: !anchor[side] && !theirs && a.mode !== "auto",
        },
      ];
    });
  }
  private penPath() {
    const pen = this.state.pen;
    const path = pen && this.state.doc.paths.find((p) => p.id === pen.path);
    return path && !path.closed ? { pen: pen!, path } : null;
  }
  /** The point the pen draws on from. */
  penEnd(): { p: Vec; handle: Vec | null } | null {
    const on = this.penPath();
    if (on)
      return {
        p: on.path.anchors.at(on.pen.atStart ? 0 : -1)!.p,
        handle: on.pen.pending,
      };
    return this.first ? { p: this.first.p, handle: this.first.drag } : null;
  }

  down(s: Vec, mods: Mods) {
    if (this.drag) return;
    this.drop();
    this.nudging = false;
    this.say("");
    // The pen lays its point where its preview showed it, hold and all.
    if (this.tool !== "pen") this.snap = null;
    const world = this.world(s);
    const begin = (intent: Intent) => {
      this.drag = {
        start: s,
        world,
        last: s,
        base: this.state.doc,
        moved: false,
        intent,
      };
    };
    if (this.space)
      return begin({ k: "pan", cx: this.view.cx, cz: this.view.cz });
    const hit = this.hit(s);
    this[`press_${this.tool}`](s, mods, hit, begin);
  }

  private press_direct(
    s: Vec,
    mods: Mods,
    hit: Hit,
    begin: (i: Intent) => void,
  ) {
    const chosen = this.state.anchors;
    if (hit.handle) return begin({ k: "handle", ...hit.handle });
    if (hit.anchor) {
      const on = chosen.includes(hit.anchor);
      const between =
        mods.shift && !on && this.lead && chosen.includes(this.lead)
          ? O.between(this.state.doc, this.lead, hit.anchor, this.joined)
          : null;
      const run = between && this.ranges?.(between.path) ? between : null;
      this.run = run;
      this.lead = hit.anchor;
      if (run) {
        this.choose({ anchors: [...new Set([...chosen, ...run.ids])] });
        return begin({ k: "anchor", id: hit.anchor, click: "keep" });
      }
      if (!on)
        this.choose({
          anchors: mods.shift ? [...chosen, hit.anchor] : [hit.anchor],
        });
      return begin({
        k: "anchor",
        id: hit.anchor,
        click: !on ? "keep" : mods.shift ? "off" : "only",
      });
    }
    if (hit.segment) {
      const { path, seg, t } = hit.segment;
      return begin({ k: "segment", path, seg, t, toggle: mods.shift });
    }
    begin({ k: "marquee", union: mods.shift });
  }

  /** The chosen less one point, which at a joint is two anchors. */
  private without(chosen: string[], id: string) {
    const gone = [id, ...O.twins(this.state.doc, id, this.joined)];
    return chosen.filter((x) => !gone.includes(x));
  }

  private press_path(s: Vec, mods: Mods, hit: Hit, begin: (i: Intent) => void) {
    const found = hit.anchor ? M.locate(this.state.doc, hit.anchor) : undefined;
    const id = found?.path.id ?? hit.segment?.path;
    if (!id) return begin({ k: "marquee", union: mods.shift });
    const chosen = this.state.paths,
      on = chosen.includes(id);
    if (!on) this.choose({ paths: mods.shift ? [...chosen, id] : [id] });
    // The group goes by one point: the anchor pressed, or else the nearest.
    const path = this.state.doc.paths.find((p) => p.id === id)!,
      q = this.world(s);
    const primary =
      found?.anchor.id ??
      path.anchors.reduce((a, b) => (dist(b.p, q) < dist(a.p, q) ? b : a)).id;
    begin({
      k: "paths",
      primary,
      path: id,
      click: !on ? "keep" : mods.shift ? "off" : "only",
    });
  }

  private press_pen(s: Vec, mods: Mods, hit: Hit, begin: (i: Intent) => void) {
    const doc = this.state.doc,
      on = this.penPath(),
      end = this.penEnd();
    if (on && on.path.anchors.length >= 3) {
      const far = on.path.anchors.at(on.pen.atStart ? -1 : 0)!;
      if (dist(s, this.screen(far.p)) <= REACH.anchor)
        return begin({ k: "close", at: far.p, mirror: null, anchor: far.id });
    }
    if (hit.anchor) {
      const found = M.locate(doc, hit.anchor)!;
      this.first = null;
      const atStart = M.isStart(found.path, found.index);
      if (atStart || M.isEnd(found.path, found.index))
        return begin({
          k: "resume",
          path: found.path.id,
          atStart,
          anchor: hit.anchor,
        });
      this.choose({ anchors: [hit.anchor], pen: null });
      return;
    }
    if (hit.segment) {
      // A handle's tip lying on the curve is not the curve.
      if (this.onHandle(s)) return this.insert(hit.segment);
      this.snap = null;
      const { path, seg, t } = hit.segment;
      return begin({ k: "segment", path, seg, t, insert: hit.segment });
    }
    if (this.first && dist(s, this.screen(this.first.p)) <= REACH.anchor)
      return;
    const at = this.place(
      this.world(s),
      mods,
      end?.p ?? null,
      new Set(),
      this.state.doc,
      this.penFrom(),
    );
    begin({ k: "pen", at, mirror: null });
  }

  /** Whether a place is on the tip of a handle that is being shown. */
  private onHandle(s: Vec) {
    return this.handleOwners().some((id) => {
      const a = M.locate(this.state.doc, id)?.anchor;
      return (["in", "out"] as const).some(
        (side) =>
          a?.[side] && dist(s, this.screen(add(a.p, a[side]!))) <= REACH.handle,
      );
    });
  }
  /** The segment the pen is bending, or would bend if dragged from here. */
  penBend(): { path: string; seg: number } | null {
    if (this.tool !== "pen") return null;
    if (this.drag)
      return this.drag.intent.k === "segment" && !this.drag.intent.dead
        ? this.drag.intent
        : null;
    const { anchor, segment } = this.hover;
    return segment &&
      !this.space &&
      !anchor &&
      segment.t >= O.EDGE &&
      segment.t <= 1 - O.EDGE &&
      !this.onHandle(this.cursor)
      ? segment
      : null;
  }

  private insert(segment: NonNullable<Hit["segment"]>) {
    const made = O.insertAt(
      this.state.doc,
      segment.path,
      segment.seg,
      segment.t,
    );
    this.commit(
      made.doc,
      {
        anchors: [made.id],
        paths: [],
        born: { ...this.state.born, [made.id]: made.born },
      },
      true,
    );
  }

  private press_insert(s: Vec, mods: Mods, hit: Hit) {
    // A press on a point that is there chooses it.
    if (hit.anchor) this.choose({ anchors: [hit.anchor] });
    else if (hit.segment) this.insert(hit.segment);
  }

  private press_remove(s: Vec, mods: Mods, hit: Hit) {
    if (hit.anchor) this.deleteAnchors([hit.anchor]);
  }

  private press_scissors(s: Vec, mods: Mods, hit: Hit) {
    const at = hit.anchor ? { anchor: hit.anchor } : hit.segment;
    if (at) this.propose(X.cut(this.state.doc, at), "剪開", true);
  }

  private press_convert(
    s: Vec,
    mods: Mods,
    hit: Hit,
    begin: (i: Intent) => void,
  ) {
    if (hit.handle) return begin({ k: "handle", ...hit.handle });
    if (!hit.anchor) return;
    this.choose({ anchors: [hit.anchor] });
    begin({ k: "convert", id: hit.anchor });
  }

  /** The handle pulled out while laying a point; Alt leaves the side behind
   * where it was. */
  private pulled(
    intent: { mirror: Vec | null },
    by: Vec,
    mods: Mods,
    at: Vec,
  ): O.Laid {
    let drag: Vec | null = mods.shift ? constrain(by) : by;
    if (len(drag) * this.view.scale < 2) drag = null;
    if (!mods.alt) {
      intent.mirror = drag && mul(drag, -1);
      return { p: at, drag };
    }
    return { p: at, drag, back: intent.mirror };
  }

  leave() {
    this.away = true;
    this.hover = {};
    this.snap = null;
  }
  move(s: Vec, mods: Mods) {
    this.cursor = s;
    this.away = false;
    const drag = this.drag;
    if (!drag) {
      this.hover = this.hit(s);
      // The pen and its snapping show where a press would lay the point.
      if (this.tool === "pen" && !this.space)
        this.place(
          this.world(s),
          mods,
          this.penEnd()?.p ?? null,
          new Set(),
          this.state.doc,
          this.penFrom(),
        );
      else this.snap = null;
      return;
    }
    drag.last = s;
    if (!drag.moved) {
      if (dist(s, drag.start) < THRESHOLD) return;
      drag.moved = true;
      const i = drag.intent;
      if (i.k === "segment" && (i.t < O.EDGE || i.t > 1 - O.EDGE)) {
        i.dead = true;
        this.say("太靠近端點，無法拖曲線，請改拖端點", true);
      }
    }
    this.apply(s, mods);
  }

  /** Makes the preview anew from the state at the press and the whole way the
   * pointer has gone since; nothing is added up move by move. */
  private apply(s: Vec, mods: Mods) {
    const drag = this.drag!,
      i = drag.intent,
      base = drag.base;
    // Screen travel over scale: exact, whatever the view's centre.
    const by = mul(sub(s, drag.start), 1 / this.view.scale);
    if (i.k === "pan") {
      this.view.cx = i.cx - by[0];
      this.view.cz = i.cz - by[1];
    } else if (i.k === "anchor") {
      const moving = new Set(this.state.anchors),
        p0 = M.locate(base, i.id)!.anchor.p;
      const to = this.place(
        add(p0, by),
        mods,
        p0,
        moving,
        base,
        this.beside(base, i.id, moving),
      );
      this.preview = O.moveAnchors(base, moving, sub(to, p0));
    } else if (i.k === "paths") {
      let doc = base,
        ids = this.state.paths,
        primary = i.primary;
      if (mods.alt) {
        const copy = O.duplicate(base, ids),
          from = base.paths.filter((p) => ids.includes(p.id)),
          k = from.findIndex((p) => p.id === i.path),
          j = from[k].anchors.findIndex((a) => a.id === i.primary);
        doc = copy.doc;
        ids = copy.ids;
        primary = doc.paths.find((p) => p.id === ids[k])!.anchors[j].id;
      }
      const moving = new Set(
          doc.paths
            .filter((p) => ids.includes(p.id))
            .flatMap((p) => p.anchors.map((a) => a.id)),
        ),
        p0 = M.locate(doc, primary)!.anchor.p;
      // A copy leaves its original where it is, to be snapped to.
      const to = this.place(add(p0, by), mods, p0, moving, doc);
      const moved = O.moveAnchors(doc, moving, sub(to, p0));
      this.preview = moved === doc ? base : moved;
    } else if (i.k === "handle") {
      const a = M.locate(base, i.id)!.anchor;
      let v = add(a[i.side]!, by);
      if (mods.shift) v = constrain(v);
      const zero = len(v) * this.view.scale < 2;
      this.preview = O.setHandle(base, i.id, i.side, zero ? null : v, mods.alt);
    } else if (i.k === "segment") {
      if (!i.dead)
        this.preview = O.dragSegment(
          base,
          i.path,
          i.seg,
          i.t,
          mods.shift ? constrain(by) : by,
        );
    } else if (i.k === "pen") {
      const laid = this.pulled(i, by, mods, i.at),
        on = this.penPath();
      i.laid = laid;
      this.preview = on
        ? (O.extend(base, on.path.id, on.pen.atStart, on.pen.pending, laid)
            ?.doc ?? base)
        : this.first
          ? (O.startPath(base, this.first, laid)?.doc ?? base)
          : base;
    } else if (i.k === "close") {
      const on = this.penPath()!;
      this.preview =
        O.closePath(
          base,
          on.path.id,
          on.pen.atStart,
          on.pen.pending,
          this.pulled(i, by, mods, i.at),
        ) ?? base;
    } else if (i.k === "resume") {
      // Only the handle waiting at the end is pulled: what is drawn stays.
      const v = mods.shift ? constrain(by) : by;
      i.v = len(v) * this.view.scale < 2 ? null : v;
    } else if (i.k === "convert") {
      this.preview = this.converted(base, i.id, by, mods);
    }
    // A locked anchor is not seen to move either.
    const why = this.preview && X.lockFault(base, this.preview);
    if (why) {
      this.preview = base;
      this.say(why, true);
    } else if (this.preview && this.message === this.refusal) this.say("");
    this.refusal = why || "";
  }

  private converted(base: M.Doc, id: string, by: Vec, mods: Mods) {
    const { path, index, anchor } = M.locate(base, id)!;
    let v: Vec | null = mods.shift ? constrain(by) : by;
    if (len(v) * this.view.scale < 2) v = null;
    const a: M.Anchor = { ...anchor };
    if (mods.alt) {
      const side: M.Side = M.hasSide(path, index, "out") ? "out" : "in";
      a[side] = v;
      a.mode = a.in || a.out ? "broken" : "corner";
    } else {
      a.out = v && M.hasSide(path, index, "out") ? v : null;
      a.in = v && M.hasSide(path, index, "in") ? mul(v, -1) : null;
      a.mode = v ? "symmetric" : "corner";
    }
    return O.replacePath(base, {
      ...path,
      anchors: path.anchors.map((x, k) => (k === index ? a : x)),
    });
  }

  up(s: Vec, mods: Mods) {
    const drag = this.drag;
    if (!drag) return;
    if (dist(s, drag.start) >= THRESHOLD || drag.moved) this.move(s, mods);
    const i = drag.intent,
      next = this.preview,
      moved = drag.moved;
    this.drag = null;
    this.preview = null;
    this.snap = null;
    const chosen = this.state.anchors;
    if (i.k === "pan") return;
    if (i.k === "anchor") {
      if (moved) this.commit(next!);
      else if (i.click === "only") this.choose({ anchors: [i.id] });
      else if (i.click === "off")
        this.choose({ anchors: this.without(chosen, i.id) });
    } else if (i.k === "paths") {
      if (moved) {
        // Copies are what is chosen afterwards.
        const made = next!.paths
          .filter((p) => !drag.base.paths.some((q) => q.id === p.id))
          .map((p) => p.id);
        this.commit(next!, made.length ? { paths: made } : {});
      } else if (i.click === "only") this.choose({ paths: [i.path] });
      else if (i.click === "off")
        this.choose({
          paths: this.state.paths.filter((x) => x !== i.path),
        });
    } else if (i.k === "handle") {
      if (moved && next && next !== drag.base && this.commit(next))
        this.lastSide.set(i.id, i.side);
    } else if (i.k === "segment") {
      if (moved) {
        if (!i.dead) this.commit(next!);
      } else if (i.insert) this.insert(i.insert);
      else {
        const path = drag.base.paths.find((p) => p.id === i.path)!;
        const ends = M.ends(path, i.seg).map((a) => a.id);
        if (!i.toggle) this.choose({ anchors: ends });
        else
          this.choose({
            anchors: ends.every((id) => chosen.includes(id))
              ? chosen.filter((id) => !ends.includes(id))
              : [...new Set([...chosen, ...ends])],
          });
      }
    } else if (i.k === "marquee") {
      if (!moved) {
        // A click on nothing clears, unless Shift keeps what is chosen.
        if (!i.union)
          this.choose(this.tool === "path" ? { paths: [] } : { anchors: [] });
        return;
      }
      const x = [drag.start[0], s[0]].sort((a, b) => a - b),
        y = [drag.start[1], s[1]].sort((a, b) => a - b);
      const inside = (a: M.Anchor) => {
        const [u, v] = this.screen(a.p);
        return u >= x[0] && u <= x[1] && v >= y[0] && v <= y[1];
      };
      if (this.tool === "path") {
        // With Shift the box adds the paths that lie wholly in it.
        if (i.union)
          this.choose({
            paths: [
              ...new Set([
                ...this.state.paths,
                ...drag.base.paths
                  .filter((p) => p.anchors.every(inside))
                  .map((p) => p.id),
              ]),
            ],
          });
        return;
      }
      const ids = M.anchorsOf(drag.base)
        .filter(inside)
        .map((a) => a.id);
      this.choose({
        anchors: i.union ? [...new Set([...chosen, ...ids])] : ids,
      });
    } else if (i.k === "pen") {
      this.laid(i.laid ?? { p: i.at, drag: null });
    } else if (i.k === "close") {
      const on = this.penPath()!;
      const made =
        next ??
        O.closePath(drag.base, on.path.id, on.pen.atStart, on.pen.pending, {
          p: i.at,
          drag: null,
        });
      if (made && made !== drag.base)
        this.commit(made, { pen: null, anchors: [i.anchor], paths: [] });
      else this.say("無法閉合：相鄰錨點太近", true);
    } else if (i.k === "resume") {
      const same =
        this.state.pen?.path === i.path && this.state.pen.atStart === i.atStart;
      // A handle pulled from a locked end would reshape it.
      if (moved && i.v && M.locate(drag.base, i.anchor)?.anchor.locked) {
        i.v = null;
        this.say("鎖定點不能拉出把手", true);
      }
      const pen: PenState = {
        path: i.path,
        atStart: i.atStart,
        pending: moved ? (i.v ?? null) : same ? this.state.pen!.pending : null,
      };
      this.choose({ pen, anchors: [i.anchor], paths: [] });
    } else if (i.k === "convert") {
      if (moved) this.commit(next!);
      else this.commit(O.setMode(drag.base, i.id, "corner"));
    }
  }

  /** A point the pen has let go of. */
  private laid(point: O.Laid) {
    const on = this.penPath(),
      doc = this.state.doc;
    if (on) {
      const made = O.extend(
        doc,
        on.path.id,
        on.pen.atStart,
        on.pen.pending,
        point,
      );
      if (!made) return this.say("距離上一點太近", true);
      this.commit(made.doc, {
        anchors: [made.id],
        paths: [],
        pen: { ...on.pen, pending: point.drag },
      });
    } else if (this.first) {
      const made = O.startPath(doc, this.first, point);
      if (!made) return this.say("距離上一點太近", true);
      this.first = null;
      this.commit(made.doc, {
        anchors: [made.id],
        paths: [],
        pen: { path: made.path, atStart: false, pending: point.drag },
      });
    } else {
      this.first = point;
      this.choose({ anchors: [], paths: [], pen: null });
    }
  }

  /** Gives up the drag or the operation under way; nothing of it is kept. */
  cancel() {
    if (this.pending || this.op) {
      this.drop();
      return true;
    }
    if (!this.drag) return false;
    const i = this.drag.intent;
    if (i.k === "pan") {
      this.view.cx = i.cx;
      this.view.cz = i.cz;
    }
    this.drag = null;
    this.preview = null;
    this.snap = null;
    return true;
  }
  /** Shift or Alt went down or up during a drag. */
  modifiers(mods: Mods) {
    if (this.drag?.moved) this.apply(this.drag.last, mods);
    // With nothing held down, the pen shows where a press would now land.
    else if (!this.drag && !this.away && this.tool === "pen")
      this.move(this.cursor, mods);
  }
  /** Snapping was paused or switched during a drag. */
  resnap(mods: Mods) {
    this.snap = null;
    if (this.drag?.moved) this.apply(this.drag.last, mods);
    else if (!this.away) this.move(this.cursor, mods);
  }

  // --- Commands -------------------------------------------------------------

  private endPen() {
    const had = !!(this.first || this.state.pen);
    this.first = null;
    if (had) this.snap = null;
    if (this.state.pen) this.choose({ pen: null });
    return had;
  }
  setTool(tool: Tool) {
    this.cancel();
    this.snap = null;
    this.say("");
    if (tool !== this.tool) this.endPen();
    this.tool = tool;
  }
  escape() {
    if (this.cancel()) return;
    if (this.endPen()) return;
    this.choose({ anchors: [], paths: [] });
  }
  finish() {
    if (this.pending) return this.apply_pending();
    this.cancel();
    this.endPen();
  }

  // --- Operations shown first, then taken up ---------------------------------

  /** Shows what an operation would give. Nothing changes until `finish`. */
  propose(r: X.Result, label: string, exact = false) {
    this.cancel();
    this.endPen();
    if (r.error) return this.say(r.error, true);
    const why =
      O.fault(r.doc) ?? X.lockFault(this.state.doc, r.doc, exact, r.turned);
    if (why) return this.say(`無法套用。${why}`, true);
    this.say("");
    this.pending = {
      doc: r.doc,
      label: r.note ? `${label}：${r.note}` : label,
      ids: r.ids,
      exact,
      turned: r.turned,
      // The path tool keeps whole paths chosen.
      values:
        this.tool === "path"
          ? {
              anchors: [],
              paths: r.doc.paths
                .filter((p) => p.anchors.some((a) => r.ids.includes(a.id)))
                .map((p) => p.id),
            }
          : { anchors: r.ids, paths: [] },
    };
  }
  private apply_pending() {
    const p = this.pending!;
    this.say("");
    this.commit(p.doc, p.values, p.exact, p.turned);
  }
  /** The paths chosen, whole or by a point on them. */
  private chosenPaths() {
    const s = this.state;
    return this.tool === "path"
      ? s.paths
      : [
          ...new Set(s.anchors.map((id) => M.locate(s.doc, id)?.path.id)),
        ].filter((x): x is string => !!x);
  }
  /** Shows a numbered operation on what is chosen, worked out anew from what
   * is committed each time. */
  ask(kind: Kind, value = KINDS[kind].start) {
    const doc = this.state.doc,
      paths = this.chosenPaths(),
      points = this.tool === "path" ? [] : this.state.anchors;
    this.cancel();
    this.endPen();
    let r: X.Result;
    if (kind === "simplify") r = S.simplify(doc, paths, value);
    else if (kind === "offset") r = S.offset(doc, paths, value);
    else if (kind === "smooth") r = S.smooth(doc, points, value);
    else if (points.length !== 1)
      return this.say(`${KINDS[kind].name}要先用直接選取（A）選一個錨點`, true);
    else
      r =
        kind === "fillet"
          ? S.fillet(doc, points[0], value)
          : S.removeFitted(doc, points[0], value);
    this.propose(r, KINDS[kind].name);
    this.op = { kind, value };
  }
  reverse() {
    this.propose(X.reverse(this.state.doc, this.chosenPaths()), "反轉路徑");
  }
  join() {
    const ids = this.tool === "path" ? [] : this.state.anchors;
    if (ids.length !== 2)
      return this.say("接合要先用直接選取（A）選好兩個開放端點", true);
    this.propose(X.join(this.state.doc, ids[0], ids[1]), "接合");
  }
  setLock(ids: string[], locked: boolean) {
    this.commit(X.setLock(this.state.doc, ids, locked));
  }
  private travel(move: typeof H.undo) {
    // A drag under way is given up first, and that is all.
    if (this.cancel()) return;
    this.nudging = false;
    if (this.first) {
      this.first = this.snap = null;
      return;
    }
    this.history = move(this.history);
    this.hover = {};
    this.snap = null;
    if (this.tool !== "pen" && this.state.pen) this.choose({ pen: null });
    this.say("");
  }
  undo() {
    this.travel(H.undo);
  }
  redo() {
    this.travel(H.redo);
  }
  /** After points are gone: the pen forgets what went with them. */
  private penAfter(doc: M.Doc): PenState | null {
    const on = this.penPath();
    if (!on) return null;
    const path = doc.paths.find((p) => p.id === on.path.id);
    if (!path) return null;
    const end = (p: M.Path) => p.anchors.at(on.pen.atStart ? 0 : -1)!.id;
    return end(path) === end(on.path) ? on.pen : { ...on.pen, pending: null };
  }
  /** The run chosen with Shift, if just that is still chosen. */
  /** The anchor pressed last: a run goes from it. */
  get leading() {
    return this.lead;
  }
  chosenRun() {
    const { run } = this,
      chosen = this.state.anchors;
    return run &&
      chosen.length === run.ids.length &&
      run.ids.every((id) => chosen.includes(id))
      ? run
      : null;
  }
  deleteAnchors(ids: string[]) {
    const r = O.deleteJoined(this.state.doc, ids, this.state.born, this.joined);
    if (r.error) return this.say(r.error, true);
    this.commit(r.doc, { anchors: [], pen: this.penAfter(r.doc) }, r.exact);
  }
  remove() {
    // With a preview showing, the key only drops it.
    const shown = !!(this.pending || this.op);
    this.cancel();
    if (shown) return;
    if (this.tool === "path") {
      const doc = O.removePaths(this.state.doc, this.state.paths);
      this.commit(doc, { paths: [], anchors: [], pen: this.penAfter(doc) });
    } else if (this.first) this.first = this.snap = null;
    else if (this.chosenRun()) {
      const doc = this.run!.parts.reduce(
        (doc, part) =>
          part.ids.length > 1 ? O.cutRun(doc, part.path, part.ids) : doc,
        this.state.doc,
      );
      this.run = null;
      this.commit(doc, { anchors: [], pen: null }, true);
    } else this.deleteAnchors(this.state.anchors);
  }
  private selected() {
    return this.tool === "path"
      ? this.state.doc.paths
          .filter((p) => this.state.paths.includes(p.id))
          .flatMap((p) => p.anchors.map((a) => a.id))
      : this.state.anchors;
  }
  /** Arrow keys. One held down is one step of the history. */
  nudge(by: Vec, repeat: boolean) {
    if (this.drag) return;
    // With a preview showing, the key only drops it.
    if (this.pending || this.op) {
      this.drop();
      return;
    }
    const doc = O.moveAnchors(this.state.doc, this.selected(), by);
    if (doc === this.state.doc) return;
    if (repeat && this.nudging) {
      const why = O.fault(doc) ?? X.lockFault(this.state.doc, doc);
      if (why) return this.say(`無法套用。${why}`, true);
      this.choose({ doc });
      this.snap = null;
      this.history = { ...this.history, next: [] };
    } else if (this.commit(doc)) this.nudging = true;
  }
  nudgeEnd() {
    this.nudging = false;
  }
  /** Replaces the whole draft, as one step. */
  load(doc: M.Doc) {
    this.cancel();
    this.first = null;
    // A whole new draft: the old one's locks do not bind it.
    this.history = H.commit(this.history, {
      doc,
      anchors: [],
      paths: [],
      pen: null,
      born: {},
    });
    this.nudging = false;
    this.hover = {};
  }

  // --- The properties panel ---------------------------------------------------

  setPosition(id: string, p: Vec) {
    const a = M.locate(this.state.doc, id)!.anchor;
    this.commit(O.moveAnchors(this.state.doc, [id], sub(p, a.p)));
  }
  setHandle(id: string, side: M.Side, v: Vec | null) {
    if (this.commit(O.setHandle(this.state.doc, id, side, v)))
      this.lastSide.set(id, side);
  }
  setMode(ids: string[], mode: M.Mode) {
    this.commit(
      ids.reduce(
        (doc, id) => O.setMode(doc, id, mode, this.lastSide.get(id)),
        this.state.doc,
      ),
    );
  }
  shift(ids: string[], by: Vec) {
    this.commit(O.moveAnchors(this.state.doc, ids, by));
  }
}

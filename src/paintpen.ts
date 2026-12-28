// The anchor tools of the road editor, at work on the curves of the markings.
// The controller (anchor/controller.ts) does the drawing and editing; here its
// draft is kept in step with the marking data, and shown over the map. The
// marking editor's history is the one that counts.
import { Controller, type Tool } from "./anchor/controller";
import { controls, type Vec } from "./anchor/geometry";
import * as M from "./anchor/model";
import * as P from "./paintdata";

const INK = "#45d7ff",
  SNAP = "#ff4fd8",
  /** Straight lines this near the middle of the view are snapped to. */
  NEAR = 150;

export class PaintPen {
  c = new Controller();
  /** What the draft was last made from or written to. */
  private seen = "";

  constructor() {
    this.c.grid = false;
  }

  /** Takes up the drawing's curves if they are not what is held: after undo,
   * import or an edit made with the other tools. */
  sync(data: P.PaintData) {
    const paths = P.curvePaths(data),
      text = JSON.stringify(paths);
    if (text === this.seen) return;
    this.seen = text;
    const { pen, anchors } = this.c.state;
    this.c.load({ ...M.empty(), paths });
    const doc = this.c.doc;
    // Drawing goes on from the same end if it is still there.
    const path = pen && doc.paths.find((p) => p.id === pen.path),
      end = path && path.anchors.at(pen!.atStart ? 0 : -1)!;
    // The handle that was waiting went with the point it belonged to: the
    // end's own is the mirror of the side it has.
    const side = end && (pen!.atStart ? end.out : end.in),
      waiting: Vec | null =
        side && (end!.mode === "smooth" || end!.mode === "symmetric")
          ? [-side[0], -side[1]]
          : null;
    this.c.history.now = {
      ...this.c.state,
      pen: path ? { ...pen!, pending: waiting } : null,
      anchors: anchors.filter((id) => M.locate(doc, id)),
    };
  }

  /** The drawing with what the tools have done; the same one if nothing. */
  result(data: P.PaintData, look: P.Look) {
    return P.setCurves(data, this.c.state.doc.paths, look);
  }
  /** As it will be, while a drag is under way. */
  preview(data: P.PaintData, look: P.Look) {
    return P.setCurves(data, this.c.doc.paths, look);
  }
  taken(data: P.PaintData) {
    this.seen = JSON.stringify(P.curvePaths(data));
  }
  /** The drawing refused what the tools made: go back to it. */
  refused(data: P.PaintData) {
    this.seen = "";
    this.sync(data);
  }

  /** The straight lines near the view, to snap to. */
  surroundings(data: P.PaintData, built: P.P[][] = []) {
    const { cx, cz } = this.c.view;
    const near = ([x, z]: P.P) => Math.hypot(x - cx, z - cz) < NEAR;
    this.c.also = [
      ...data.lines.filter((l) => !l.curve),
      ...data.outside,
      ...built.map((points) => ({ points })),
    ]
      .map((l, i): M.Path => ({
        id: `also${i}`,
        closed: false,
        anchors: (l.points as P.P[]).filter(near).map((p, k) => ({
          id: `also${i}-${k}`,
          p,
          in: null,
          out: null,
          mode: "corner",
        })),
      }))
      .filter((path) => path.anchors.length > 1);
  }

  /** Chooses no anchor. */
  release() {
    this.c.history.now = { ...this.c.state, anchors: [] };
  }

  use(tool: Tool) {
    this.c.setTool(tool);
  }

  /** Paths, anchors, handles, the line being drawn and the snapping guides, in
   * screen sizes. */
  draw(g: CanvasRenderingContext2D) {
    const c = this.c,
      at = (p: Vec) => c.screen(p);
    const bezier = (path: M.Path) => {
      for (let i = 0; i < M.segments(path); i++) {
        const [a, b] = M.ends(path, i),
          [p0, p1, p2, p3] = controls(a, b);
        if (!i) g.moveTo(...at(p0));
        g.bezierCurveTo(...at(p1), ...at(p2), ...at(p3));
      }
    };
    const square = ([x, y]: Vec, on: boolean) => {
      g.fillStyle = on ? "#ffd24a" : INK;
      const r = on ? 5 : 3.5;
      g.fillRect(x - r, y - r, 2 * r, 2 * r);
    };
    const handle = (from: Vec, to: Vec) => {
      g.beginPath();
      g.moveTo(...at(from));
      g.lineTo(...at(to));
      g.stroke();
      g.beginPath();
      g.arc(...at(to), 3.5, 0, 7);
      g.fillStyle = INK;
      g.fill();
    };
    g.strokeStyle = INK;
    g.lineWidth = 1;
    for (const path of c.doc.paths) {
      g.beginPath();
      bezier(path);
      g.stroke();
      for (const a of path.anchors)
        square(at(a.p), c.state.anchors.includes(a.id));
    }
    for (const id of c.handleOwners()) {
      const a = M.locate(c.doc, id)?.anchor;
      if (a)
        for (const v of [a.in, a.out])
          if (v) handle(a.p, [a.p[0] + v[0], a.p[1] + v[1]]);
    }
    const end = c.tool === "pen" ? c.penEnd() : null;
    if (end) {
      if (c.first) square(at(end.p), true);
      if (end.handle)
        handle(end.p, [end.p[0] + end.handle[0], end.p[1] + end.handle[1]]);
      if (!c.drag) {
        const to = c.snap?.p ?? c.world(c.cursor),
          out: Vec = end.handle
            ? [end.p[0] + end.handle[0], end.p[1] + end.handle[1]]
            : end.p;
        g.setLineDash([5, 4]);
        g.beginPath();
        g.moveTo(...at(end.p));
        g.bezierCurveTo(...at(out), ...at(to), ...at(to));
        g.stroke();
        g.setLineDash([]);
      }
    }
    if (c.drag?.intent.k === "marquee" && c.drag.moved) {
      g.setLineDash([4, 3]);
      g.strokeRect(
        ...c.drag.start,
        c.drag.last[0] - c.drag.start[0],
        c.drag.last[1] - c.drag.start[1],
      );
      g.setLineDash([]);
    }
    if (c.snap) {
      g.strokeStyle = SNAP;
      for (const [a, b] of c.snap.guides) {
        g.beginPath();
        g.moveTo(...at(a));
        g.lineTo(...at(b));
        g.stroke();
      }
      const [x, y] = at(c.snap.p);
      g.beginPath();
      g.arc(x, y, 5, 0, 7);
      g.stroke();
      g.fillStyle = SNAP;
      g.font = "12px system-ui";
      g.fillText(c.snap.label, x + 9, y - 7);
    }
  }
}

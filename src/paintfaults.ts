// The editor's live warnings: the rules of tools/check-visual.mjs section 7,
// on the paint as it would be drawn, seen from above. Keep the two alike. The
// one addition is `gap`: two orange ends facing each other 6 to 50 cm apart.
import { textCorners, type P, type PaintData } from "./paintdata";
import { buildPaint } from "./paintdraw";

export type Fault = { kind: "overlap" | "step" | "crack" | "gap"; at: P };
type Triangle = [P, P, P];

const d = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Whether any of the triangles lies over a place. */
function stack(triangles: Triangle[]) {
  const cells = new Map<number, Triangle[]>();
  for (const t of triangles) {
    const xs = t.map((q) => q[0]),
      zs = t.map((q) => q[1]);
    for (let i = Math.floor(Math.min(...xs)); i <= Math.max(...xs); i++)
      for (let j = Math.floor(Math.min(...zs)); j <= Math.max(...zs); j++) {
        const key = i * 100000 + j;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key)!.push(t);
      }
  }
  return (x: number, z: number) =>
    (cells.get(Math.floor(x) * 100000 + Math.floor(z)) ?? []).some(
      ([a, b, c]) => {
        const det =
          (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
        if (Math.abs(det) < 1e-9) return false;
        const u =
            ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (z - c[1])) / det,
          w = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (z - c[1])) / det;
        return u >= -1e-6 && w >= -1e-6 && 1 - u - w >= -1e-6;
      },
    );
}

/** The triangles of the lines, orange ones apart. Orange figures are lettering,
 * not lines, and are left out of both. */
function inked(data: PaintData) {
  const { traced, faded, edge } = buildPaint(
    { ...data, shapes: data.shapes.filter((s) => s.color !== "orange") },
    () => 0,
  );
  const orange: Triangle[] = [],
    white: Triangle[] = [];
  for (const g of [traced, faded, edge]) {
    const p = g.getAttribute("position"),
      c = g.getAttribute("color");
    for (let i = 0; i < p.count; i += 3) {
      const t = [0, 1, 2].map(
        (k): P => [p.getX(i + k), p.getZ(i + k)],
      ) as Triangle;
      const isOrange =
        c.getX(i) > 0.6 &&
        c.getY(i) > 0.2 &&
        c.getY(i) < 0.55 &&
        c.getZ(i) < 0.15;
      (isOrange ? orange : white).push(t);
    }
    g.dispose();
  }
  for (const text of data.texts) {
    const [a, b, c, e] = textCorners(text);
    white.push([a, b, c], [a, c, e]);
  }
  return { orange, white };
}

export function paintFaults(data: PaintData): Fault[] {
  const { orange, white } = inked(data);
  // The stubs beyond the area go on from where its lines end.
  const outside = inked({
    ...data,
    shapes: [],
    texts: [],
    hatches: [],
    lines: data.outside
      .filter((l) => l.color === "orange")
      .map((l, i) => ({ ...l, id: `outside-${i}` })),
  }).orange;
  orange.push(...outside);
  const ink = stack(orange),
    faults: Fault[] = [];
  const fault = (kind: Fault["kind"], at: P) => {
    if (!faults.some((f) => f.kind === kind && d(f.at, at) < 3))
      faults.push({ kind, at: [+at[0].toFixed(2), +at[1].toFixed(2)] });
  };

  // Nothing lies on an orange line's middle: paint may abut one, never reach it.
  const under = (x: number, z: number) =>
    [-0.05, 0.05].every((u) => ink(x + u, z) && ink(x, z + u));
  const hits = new Map<string, { at: P; count: number }>();
  for (const t of white) {
    const long = Math.max(...[0, 1, 2].map((i) => d(t[(i + 1) % 3], t[i])));
    const n = Math.min(80, Math.ceil(long / 0.05));
    for (let i = 0; i < n; i++)
      for (let j = 0; i + j < n; j++) {
        const [x, z] = [0, 1].map(
          (k) =>
            t[0][k] +
            ((t[1][k] - t[0][k]) * (i + 1 / 3) +
              (t[2][k] - t[0][k]) * (j + 1 / 3)) /
              n,
        );
        if (!under(x, z)) continue;
        // The traced tip of one hatch bar on the bridge approach.
        if (Math.hypot(x - 1570.9, z - 586.2) < 0.9) continue;
        const key = `${Math.round(x / 3)} ${Math.round(z / 3)}`;
        const hit = hits.get(key) ?? { at: [x, z] as P, count: 0 };
        hit.count++;
        hits.set(key, hit);
      }
  }
  for (const { at, count } of hits.values())
    if (count > 3) fault("overlap", at);

  // Where one piece of an orange line takes over from another.
  const key = (p: P) => `${p[0].toFixed(3)} ${p[1].toFixed(3)}`;
  const sides = new Map<string, { a: P; b: P; c: P; count: number }>();
  for (const t of orange)
    for (let i = 0; i < 3; i++) {
      const [a, b, c] = [t[i], t[(i + 1) % 3], t[(i + 2) % 3]];
      const name = [key(a), key(b)].sort().join();
      const side = sides.get(name) ?? { a, b, c, count: 0 };
      side.count++;
      sides.set(name, side);
    }
  /** The orange across a place, as runs of metres along `n`. */
  const across = ([x, z]: P, [u, v]: P) => {
    const runs: P[] = [];
    for (let w = -0.4; w <= 0.4; w += 0.002) {
      if (!ink(x + u * w, z + v * w)) continue;
      const last = runs.at(-1);
      if (last && w - last[1] < 0.003) last[1] = w;
      else runs.push([w, w]);
    }
    return runs;
  };
  const tips: { m: P; t: P }[] = [];
  for (const { a, b, c, count } of sides.values()) {
    const wide = d(a, b);
    if (count > 1 || wide < 0.1 || wide > 0.34) continue;
    const m: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const n: P = [(b[0] - a[0]) / wide, (b[1] - a[1]) / wide];
    let t: P = [-n[1], n[0]];
    if ((c[0] - m[0]) * t[0] + (c[1] - m[1]) * t[1] > 0) t = [-t[0], -t[1]];
    // The third corner of a long thin triangle lies well along the line.
    if (Math.abs((c[0] - m[0]) * t[0] + (c[1] - m[1]) * t[1]) < 0.02) continue;
    const own = (runs: P[]) => runs.find(([p, q]) => p < 0.02 && q > -0.02);
    const on = (s: number) => across([m[0] + t[0] * s, m[1] + t[1] * s], n);
    const before = own(on(-0.02));
    if (!before) continue;
    if (!ink(m[0] + t[0] * 0.05, m[1] + t[1] * 0.05)) tips.push({ m, t });
    const middle = ([p, q]: P) => (p + q) / 2;
    // Another piece goes on from here, at once or within a short gap.
    for (const gap of [0.02, 0.3]) {
      const after = on(gap);
      if (!after.length) continue;
      const same = own(after);
      if (!same || Math.abs(middle(same) - middle(before)) > 0.02)
        fault("step", m);
    }
    // Nor is there a crack across it.
    if (on(0.06).length && [0.004, 0.012].some((s) => !own(on(s))))
      fault("crack", m);
  }
  for (const [i, one] of tips.entries())
    for (const two of tips.slice(i + 1)) {
      const apart = d(one.m, two.m);
      if (apart < 0.06 || apart > 0.5) continue;
      const ahead =
        ((two.m[0] - one.m[0]) * one.t[0] + (two.m[1] - one.m[1]) * one.t[1]) /
        apart;
      if (
        ahead > 0.9 &&
        one.t[0] * two.t[0] + one.t[1] * two.t[1] < -0.9
      )
        fault("gap", one.m);
    }
  return faults;
}

// Cubic curves on the game's XZ plane, in metres. No DOM, no drawing: the
// editor's picture, its picking, its preview and its tests all go through here.

export type Vec = [number, number];
/** A.p, A.p+A.out, B.p+B.in, B.p */
export type Cubic = [Vec, Vec, Vec, Vec];

export const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1]];
export const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1]];
export const mul = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k];
export const len = (a: Vec) => Math.hypot(a[0], a[1]);
export const dist = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const lerp = (a: Vec, b: Vec, t: number): Vec => [
  (1 - t) * a[0] + t * b[0],
  (1 - t) * a[1] + t * b[1],
];
export const unit = (a: Vec): Vec | null => {
  const l = len(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l] : null;
};

/** The segment from anchor A to anchor B. With no handle at all it is a
 * straight line run at an even pace; with one, still a cubic. */
export function controls(
  a: { p: Vec; out: Vec | null },
  b: { p: Vec; in: Vec | null },
): Cubic {
  if (!a.out && !b.in)
    return [a.p, lerp(a.p, b.p, 1 / 3), lerp(a.p, b.p, 2 / 3), b.p];
  return [a.p, a.out ? add(a.p, a.out) : a.p, b.in ? add(b.p, b.in) : b.p, b.p];
}

export function pointAt([p0, p1, p2, p3]: Cubic, t: number): Vec {
  const s = 1 - t,
    a = s * s * s,
    b = 3 * s * s * t,
    c = 3 * s * t * t,
    d = t * t * t;
  return [
    a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
    a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
  ];
}
export function tangentAt([p0, p1, p2, p3]: Cubic, t: number): Vec {
  const s = 1 - t;
  return [0, 1].map(
    (i) =>
      3 * s * s * (p1[i] - p0[i]) +
      6 * s * t * (p2[i] - p1[i]) +
      3 * t * t * (p3[i] - p2[i]),
  ) as Vec;
}

/** De Casteljau: the two pieces either side of t. */
export function split([p0, p1, p2, p3]: Cubic, t: number): [Cubic, Cubic] {
  const q0 = lerp(p0, p1, t),
    q1 = lerp(p1, p2, t),
    q2 = lerp(p2, p3, t),
    r0 = lerp(q0, q1, t),
    r1 = lerp(q1, q2, t),
    s = lerp(r0, r1, t);
  return [
    [p0, q0, r0, s],
    [s, r1, q2, p3],
  ];
}

export function segmentDistance(p: Vec, a: Vec, b: Vec) {
  return dist(p, lerp(a, b, segmentParam(p, a, b)));
}
function segmentParam(p: Vec, a: Vec, b: Vec) {
  const u = b[0] - a[0],
    v = b[1] - a[1],
    d = u * u + v * v;
  return d > 1e-24
    ? Math.max(0, Math.min(1, ((p[0] - a[0]) * u + (p[1] - a[1]) * v) / d))
    : 0;
}

export type Sample = { t: number; p: Vec };
/** Points along the curve, halved until both inner controls of every piece are
 * within `tolerance` of its chord. Depth is limited, so it always ends. */
export function flatten(c: Cubic, tolerance: number): Sample[] {
  const out: Sample[] = [{ t: 0, p: c[0] }];
  const walk = (k: Cubic, a: number, b: number, depth: number) => {
    if (
      depth >= 16 ||
      (depth >= 1 &&
        segmentDistance(k[1], k[0], k[3]) <= tolerance &&
        segmentDistance(k[2], k[0], k[3]) <= tolerance)
    ) {
      out.push({ t: b, p: k[3] });
      return;
    }
    const [l, r] = split(k, 0.5),
      m = (a + b) / 2;
    walk(l, a, m, depth + 1);
    walk(r, m, b, depth + 1);
  };
  walk(c, 0, 1, 0);
  return out;
}

/** The box of the control points, which holds the whole curve. */
export function near(c: Cubic, q: Vec, reach: number) {
  for (const i of [0, 1])
    if (
      q[i] < Math.min(c[0][i], c[1][i], c[2][i], c[3][i]) - reach ||
      q[i] > Math.max(c[0][i], c[1][i], c[2][i], c[3][i]) + reach
    )
      return false;
  return true;
}

/** The nearest point of the curve: flattened first, then narrowed down in
 * every piece that could hold it, ends compared. */
export function nearest(c: Cubic, q: Vec, tolerance: number) {
  const samples = flatten(c, tolerance);
  const chords = samples.slice(1).map((s, i) => ({
    a: samples[i].t,
    b: s.t,
    d: segmentDistance(q, samples[i].p, s.p),
  }));
  const least = Math.min(...chords.map((k) => k.d));
  let best = { t: 0, d: dist(q, c[0]) };
  const offer = (t: number) => {
    const d = dist(q, pointAt(c, t));
    if (d < best.d) best = { t, d };
  };
  offer(1);
  for (const k of chords) {
    if (k.d > least + 2 * tolerance) continue;
    let a = k.a,
      b = k.b;
    for (let i = 0; i < 60; i++) {
      const u = a + (b - a) / 3,
        v = b - (b - a) / 3;
      if (dist(q, pointAt(c, u)) < dist(q, pointAt(c, v))) b = v;
      else a = u;
    }
    offer((a + b) / 2);
    offer(k.a);
  }
  return { ...best, p: pointAt(c, best.t) };
}

// Five-point Gauss-Legendre.
const GAUSS = [
  [0, 0.5688888888888889],
  [-0.5384693101056831, 0.4786286704993665],
  [0.5384693101056831, 0.4786286704993665],
  [-0.906179845938664, 0.2369268850561891],
  [0.906179845938664, 0.2369268850561891],
];
/** Length from 0 to t. */
export function arcLength(c: Cubic, t = 1) {
  let total = 0;
  const n = 8;
  for (let k = 0; k < n; k++) {
    const half = t / n / 2,
      mid = (k * t) / n + half;
    for (const [x, w] of GAUSS)
      total += w * half * len(tangentAt(c, mid + half * x));
  }
  return total;
}
/** The parameter half way along by length. */
export function halfway(c: Cubic) {
  const half = arcLength(c) / 2;
  let a = 0,
    b = 1;
  for (let i = 0; i < 40; i++) {
    const m = (a + b) / 2;
    if (arcLength(c, m) < half) a = m;
    else b = m;
  }
  return (a + b) / 2;
}

/** Where two curves cross: found on the flattened pieces, then corrected on
 * the curves themselves. Pieces lying along each other give nothing. */
export function intersections(a: Cubic, b: Cubic, tolerance: number): Vec[] {
  const s = flatten(a, tolerance),
    r = flatten(b, tolerance),
    found: Vec[] = [];
  for (let i = 1; i < s.length; i++)
    for (let j = 1; j < r.length; j++) {
      const p = s[i - 1].p,
        u = sub(s[i].p, p),
        q = r[j - 1].p,
        v = sub(r[j].p, q),
        d = u[0] * v[1] - u[1] * v[0];
      if (Math.abs(d) <= 1e-9 * len(u) * len(v)) continue;
      const w = sub(q, p),
        x = (w[0] * v[1] - w[1] * v[0]) / d,
        y = (w[0] * u[1] - w[1] * u[0]) / d;
      if (x < -0.01 || x > 1.01 || y < -0.01 || y > 1.01) continue;
      let t = s[i - 1].t + x * (s[i].t - s[i - 1].t),
        h = r[j - 1].t + y * (r[j].t - r[j - 1].t);
      for (let k = 0; k < 20; k++) {
        const f = sub(pointAt(a, t), pointAt(b, h)),
          m = tangentAt(a, t),
          n = tangentAt(b, h),
          det = m[1] * n[0] - m[0] * n[1];
        if (Math.abs(det) < 1e-12) break;
        t += (f[0] * n[1] - f[1] * n[0]) / det;
        h += (f[0] * m[1] - f[1] * m[0]) / det;
        t = Math.max(0, Math.min(1, t));
        h = Math.max(0, Math.min(1, h));
      }
      const at = pointAt(a, t);
      if (
        dist(at, pointAt(b, h)) < 1e-6 &&
        !found.some((f) => dist(f, at) < 1e-4)
      )
        found.push(at);
    }
  return found;
}

/** The move held to the nearest 45°. */
export function constrain(v: Vec): Vec {
  const step = Math.PI / 4,
    a = Math.round(Math.atan2(v[1], v[0]) / step),
    d: Vec = [Math.cos(a * step), Math.sin(a * step)];
  // Exact along the axes and diagonals.
  const e = d.map((x) => (Math.abs(x) < 1e-9 ? 0 : x)) as Vec,
    k = v[0] * e[0] + v[1] * e[1];
  return mul(e, k);
}

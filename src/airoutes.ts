// AI routes that leave the ring's own points: for now the way south past the
// museum of art. The old route 21 curve there is one way north, so southbound
// cars take the ramp under Route 137 and join it going south-west.
import * as T from "three/webgpu";
import { deck, locateRamp } from "./rampway";

// Where the ring lane is left (it still lies on the ramp's lane there), and a
// place between it and the first surveyed point of the deck.
const FORK = [1990.5, 146.5],
  MIDWAY = [1996, 161];
// The deck's data, in metres along the ramp. The lane stays on it past the
// chevron gore and only then eases right, into Route 137.
const FIRST = 40,
  LAST = 284,
  GORE = 290;

/** Parts a southbound ring lane at the fork: what stays of it, and the lane by
 * the ramp, which ends where the ring lane did. Nothing on other roads. */
export function rampRoute(pts: T.Vector3[]) {
  const gap = (p: T.Vector3) => Math.hypot(p.x - FORK[0], p.z - FORK[1]);
  const fork = pts.reduce((b, p, i) => (gap(p) < gap(pts[b]) ? i : b), 0);
  if (gap(pts[fork]) > 3) return;
  const way = pts.slice(fork, fork + 4).map((p) => p.clone());
  const from = way.at(-1)!,
    onto = deck(FIRST),
    mid = new T.Vector3(MIDWAY[0], 0, MIDWAY[1]);
  const near = Math.hypot(mid.x - from.x, mid.z - from.z),
    far = Math.hypot(onto.x - mid.x, onto.z - mid.z);
  mid.y = T.MathUtils.lerp(from.y, onto.y, near / (near + far));
  way.push(mid);
  for (let s = FIRST; s <= LAST; s += 4) way.push(deck(s));
  // On a little beyond the data, then in one curve to the ring lane's end.
  const last = deck(LAST),
    ahead = last.clone().sub(deck(LAST - 4)),
    heading = ahead.clone().setY(0).normalize();
  const gore = last.clone().addScaledVector(heading, GORE - LAST);
  const end = pts.at(-1)!,
    final = end.clone().sub(pts.at(-2)!),
    arrival = final.clone().setY(0).normalize();
  const span = Math.hypot(end.x - gore.x, end.z - gore.z);
  // It turns off the ramp's heading in good time: the left edge line of the
  // merged road begins just beyond.
  const curve = new T.CubicBezierCurve3(
    gore,
    gore.clone().addScaledVector(heading, 0.2 * span),
    end.clone().addScaledVector(arrival, -0.4 * span),
    end.clone(),
  );
  const closing = [
    last,
    ...curve.getSpacedPoints(Math.ceil(curve.getLength() / 3)),
  ];
  // Heights run on with the deck's grade into the ring lane's.
  const run = [0];
  for (let i = 1; i < closing.length; i++)
    run.push(
      run[i - 1] +
        Math.hypot(
          closing[i].x - closing[i - 1].x,
          closing[i].z - closing[i - 1].z,
        ),
    );
  const length = run.at(-1)!,
    grade = (v: T.Vector3) => (v.y / Math.hypot(v.x, v.z)) * length;
  const m0 = grade(ahead),
    m1 = grade(final);
  closing.forEach((p, i) => {
    const t = run[i] / length,
      u = 1 - t;
    p.y =
      last.y * u * u * (1 + 2 * t) +
      end.y * t * t * (3 - 2 * t) +
      m0 * t * u * u -
      m1 * t * t * u;
  });
  way.push(...closing.slice(1));
  return { before: pts.slice(0, fork + 1), ramp: way };
}

/** How a car on the ramp's lane leans with the deck; nothing off it. */
export function rampRoll(p: T.Vector3) {
  const q = locateRamp(p.x, p.z, true);
  if (!q || q.s < FIRST || Math.abs(q.w) > 2) return;
  // Positive w is left, and the cars run with s.
  return Math.atan((deck(q.s, q.w - 0.75).y - deck(q.s, q.w + 0.75).y) / 1.5);
}

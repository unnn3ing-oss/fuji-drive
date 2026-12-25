"""Take the small kinks out of a traced line, keeping close to its points.

Used by north_paint.py for the orange lines: the scan's worn paint moves a
trace a few centimetres from side to side, which shows as a wiggle from the
driver's seat.
"""
import numpy as np

STEP = 0.25  # m between the points worked on
STIFF = 2.0  # m: wiggles shorter than about six times this are evened out
MOST = 0.05  # m: no traced point ends up farther than this from the line


def smooth(points):
    """The line through `points`, its ends fixed, as [x, z] pairs."""
    p = np.array(points, float)
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    n = max(3, round(s[-1] / STEP))
    at = np.linspace(0, s[-1], n + 1)
    q = np.stack([np.interp(at, s, p[:, k]) for k in (0, 1)], 1)
    bend = np.diff(np.eye(n + 1), 3, axis=0)
    bend = (STIFF / (s[-1] / n)) ** 6 * bend.T @ bend
    hold = np.ones(n + 1)
    hold[[0, -1]] = 1e9
    # The traced points themselves: where each falls between the worked ones.
    f = np.clip(s / (s[-1] / n), 0, n - 1e-9)
    i, f = f.astype(int), f % 1
    for _ in range(40):
        out = np.linalg.solve(np.diag(hold) + bend, hold[:, None] * q)
        off = np.hypot(*(out[i] * (1 - f[:, None]) + out[i + 1] * f[:, None] - p).T)
        if off.max() <= MOST:
            break
        # Hold it closer to the line wherever it has strayed.
        for k in np.flatnonzero(off > MOST):
            j = np.argmin(np.abs(at - s[k]))
            hold[max(0, j - 2) : j + 3] *= 1.6
    return tidy(out)


def tidy(p, tol=0.004):
    """Fewer points: those no farther than `tol` from the line are left out."""
    keep, spans = {0, len(p) - 1}, [(0, len(p) - 1)]
    while spans:
        a, b = spans.pop()
        if b - a < 2:
            continue
        u = p[b] - p[a]
        v = p[a + 1 : b] - p[a]
        off = np.abs(u[0] * v[:, 1] - u[1] * v[:, 0]) / np.hypot(*u)
        k = int(off.argmax())
        # A point every 3 m at most, for the lines that follow the trace.
        if off[k] > tol or np.hypot(*u) > 3:
            k = a + 1 + (k if off[k] > tol else (b - a) // 2 - 1)
            keep.add(k)
            spans += [(a, k), (k, b)]
    return [[round(float(x), 3), round(float(z), 3)] for x, z in p[sorted(keep)]]


CLEAR = 0.095  # m from the middle of an orange line to the edge of a dash


def clear_of(shapes, lines):
    """Dashes the smoothed lines now touch, moved off them a few centimetres."""
    moved = 0
    for shape in shapes:
        tag = next(p for p in shape if isinstance(p, dict))
        if tag["kind"] != "dash":
            continue
        ring = np.array(shape[0], float)
        for line in lines:
            a, u = np.array(line[:-1], float), np.diff(np.array(line, float), axis=0)
            # The nearest of the outline's corners to the line, and its foot.
            v = ring[:, None] - a
            t = np.clip((v * u).sum(2) / (u * u).sum(1), 0, 1)
            away = v - u * t[..., None]
            d = np.hypot(*away.T).T
            i, k = np.unravel_index(d.argmin(), d.shape)
            if d[i, k] >= CLEAR:
                continue
            side = ring.mean(0) - (a[k] + u[k] * t[i, k])
            normal = np.array([-u[k, 1], u[k, 0]]) / np.hypot(*u[k])
            normal *= np.sign(normal @ side)
            ring += normal * (CLEAR - normal @ away[i, k])
            shape[0] = [[round(float(x), 2), round(float(z), 2)] for x, z in ring]
            moved += 1
    return moved

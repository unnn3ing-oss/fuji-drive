"""Road height, crossfall and edges every 2 m along the whole ring, from the
strips of tools/ring_strip.py. Nothing the game uses is written.

Usage: python3 -I tools/ring_measure.py <game.json> <work dir> <out.json> [--seed m]

At each station the cells within HALF metres along the road are reduced to one
cross profile (height against the game's road, and intensity). The road is
followed outwards from a seed near the game's centreline for as long as the next
points lie on the line through the last metre; it ends at the first step up (a
kerb; over TALL, something standing there), step down, ragged ground or gap.
An edge counts only if the stations around it agree. Nothing is filled in: what
could not be read is null and flagged.

`--seed` moves the first guess sideways, to test how much the result depends on
the game's line.
"""
import json, pathlib, sys, warnings

import numpy as np

warnings.simplefilter("ignore")
ALONG, ACROSS = 0.25, 0.05  # as in ring_strip.py
REACH = 60  # the widest strips; narrower ones are padded
EVERY = 2.0  # metres between stations
HALF = 0.75  # metres along the road either side of a station
COLS = round(2 * REACH / ACROSS)
W = [(c + 0.5) * ACROSS - REACH for c in range(COLS)]  # offsets, positive to the left
UP, DOWN, TALL = 0.03, 0.04, 0.30  # metres against the line through the road
RAGGED = 0.012  # metres of scatter that asphalt does not have
JITTER = 0.006  # the same, from one cell to the next
GAP = 10  # cells without points that end the road
KINDS = ["kerb", "drop", "rough", "tall", "gap", "limit"]
AGREE = 6  # stations either side that an edge is compared with
FARTHEST = 35  # metres the road is looked for off the game's line (the tunnels: 31)


def load(work, total):
    n = np.zeros((total, COLS), np.float32)
    ysum, isum = np.zeros_like(n), np.zeros_like(n)
    for file in sorted(pathlib.Path(work, "strips").glob("08??????.npz")):
        d = np.load(file)
        rows = d["rows"]
        if not len(rows):
            continue
        k = d["n"].astype(np.float32)
        pad = (COLS - k.shape[1]) // 2
        cols = slice(pad, COLS - pad)
        n[rows, cols] += k
        ysum[rows, cols] += k * (d["mm"] / 1000 + d["base"][:, None]).astype(np.float32)
        isum[rows, cols] += k * d["intensity"]
    return n, ysum, isum


def track(h, start, sign):
    """Follow the road from column `start`; (offset of its end, kind, step).

    In plain Python: on twenty points at a time it is much faster than numpy.
    """
    known = [c for c in range(start - 10 * sign, start + sign, sign) if h[c] == h[c]]
    c, gap = start + sign, 0
    while 8 < c < COLS - 9:
        if h[c] != h[c]:
            gap += 1
            if gap > GAP:
                return W[c - gap * sign], "gap", 0.0
            c += sign
            continue
        gap = 0
        if len(known) >= 6:
            f = line(h, known[-20:])
            # How far each of the next cells stands above that line.
            r = [h[m] - f[0] * W[m] - f[1] for m in range(c, c + 10 * sign, sign)]
            near = sorted(v for v in r[:4] if v == v)
            if len(near) >= 2:
                lift = (near[(len(near) - 1) // 2] + near[len(near) // 2]) / 2
                if lift > UP:
                    top = max(v for v in r if v == v)
                    return W[face(h, f, c, sign, 1)], "tall" if top > TALL else "kerb", min(top, 2)
                if lift < -DOWN:
                    # A gutter dips just before its kerb: that kerb is the edge.
                    for m in range(c, c + 14 * sign, sign):
                        if 0 <= m < COLS and h[m] - f[0] * W[m] - f[1] > UP - 0.01:
                            return W[m], "kerb", h[m] - f[0] * W[m] - f[1]
                    return W[face(h, f, c, sign, -1)], "drop", min(v for v in r if v == v)
            far = [v for v in r if v == v]
            # The middle change from cell to cell: one step alone does not count.
            if len(far) >= 7 and jitter(far) > JITTER:
                # A gutter before a kerb is ragged too: then the kerb is the edge.
                for m in range(c, c + 12 * sign, sign):
                    if not 8 < m < COLS - 9:
                        break
                    if all(h[k] - f[0] * W[k] - f[1] > UP for k in (m, m + sign)):
                        top = max(v for v in (h[k] - f[0] * W[m] - f[1] for k in range(m, m + 8 * sign, sign)) if v == v)
                        if top < TALL:
                            return W[face(h, f, m, sign, 1)], "kerb", top
                return W[c], "rough", 0.0
        known.append(c)
        c += sign
    return W[min(max(c, 0), COLS - 1)], "limit", 0.0


def line(h, cells):
    """(slope, height at offset 0) of the line through cells, strays left out."""
    use = cells
    for again in (True, True, False):
        k = len(use)
        u, v = sum(W[c] for c in use) / k, sum(h[c] for c in use) / k
        var = sum((W[c] - u) ** 2 for c in use)
        a = sum((W[c] - u) * (h[c] - v) for c in use) / var if var else 0.0
        b = v - a * u
        if not again:
            break
        off = [abs(h[c] - a * W[c] - b) for c in cells]
        limit = max(0.015, sorted(off)[int(0.7 * (len(off) - 1))])
        use = [c for c, d in zip(cells, off) if d <= limit]
        if len(use) < 4:
            use = cells
    return a, b


def jitter(v):
    turn = sorted(b - a for a, b in zip(v, v[1:]))
    middle = turn[len(turn) // 2]
    return sorted(abs(t - middle) for t in turn)[len(turn) // 2]


def face(h, f, c, sign, way):
    """Back from where a step was seen to where it begins."""
    rise = lambda m: way * (h[m] - f[0] * W[m] - f[1])
    for _ in range(6):
        if not rise(c - sign) >= 0.012:
            break
        c -= sign
    for _ in range(4):  # or on, if it had not begun yet
        if not rise(c) < 0.012:
            break
        c += sign
    return c


def section(h, seed):
    """The widest road surface through the places near the seed."""
    best = None
    values = h.tolist()
    for d in (0, -1, 1, -2, 2):
        c = int((seed + d + REACH) / ACROSS)
        if not 20 < c < COLS - 20 or np.isnan(h[c - 10 : c + 11]).mean() > 0.3:
            continue
        here = h[c - 10 : c + 11]
        x = np.arange(21)
        ok = ~np.isnan(here)
        if np.std(here[ok] - np.polyval(np.polyfit(x[ok], here[ok], 2), x[ok])) > RAGGED:
            continue
        if np.isnan(h[c]):
            c = c - 10 + int(np.flatnonzero(ok)[np.argmin(abs(np.flatnonzero(ok) - 10))])
        left, right = track(values, c, 1), track(values, c, -1)
        # Wider wins, up to a road's width, but not for being far from where
        # the road is expected: a forecourt is wide too.
        score = min(left[0] - right[0], 7.5) - abs(d)
        if best is None or score > best[0]:
            best = score, left, right
        if d == 0 and 5.5 < left[0] - right[0] < 9:
            break  # an ordinary road, reached from where it is expected
    return best and best[1:]


def paint(i, low, high):
    """Offsets of bright lines between two places."""
    found = []
    for c in range(max(7, int((low + REACH) / ACROSS)), min(COLS - 8, int((high + REACH) / ACROSS))):
        v = np.nanmean(i[c - 1 : c + 2])
        gain = v - max(np.nanmean(i[c - 6 : c - 3]), np.nanmean(i[c + 4 : c + 7]))
        if gain > 2500 and v == max(np.nanmean(i[k - 1 : k + 2]) for k in range(c - 3, c + 4)):
            if not found or W[c] - found[-1] > 0.25:
                found.append(float(W[c]))
    return found


def straight(h, low, high):
    """Height line fitted between two offsets, leaving out what stands on it."""
    w = np.array(W)
    c = np.flatnonzero((w > low) & (w < high) & ~np.isnan(h))
    if len(c) < 16:
        return None
    ok = np.ones(len(c), bool)
    for tolerance in (0.04, 0.02, 0.015):
        f = np.polyfit(w[c][ok], h[c][ok], 1)
        keep = abs(h[c] - np.polyval(f, w[c])) < tolerance
        if keep.sum() < 12:
            return None
        ok = keep
    return f


def main():
    game = json.load(open(sys.argv[1]))
    seed = float(sys.argv[sys.argv.index("--seed") + 1]) if "--seed" in sys.argv else 0.0
    rows = np.array(game["rows"])
    length = game["length"]
    total = int(np.ceil(length / ALONG))
    n, ysum, isum = load(sys.argv[2], total)
    game_at = lambda s, k: np.interp(s % length, np.r_[rows[:, 0], length], np.r_[rows[:, k], rows[0, k]])
    level = game_at((np.arange(total) + 0.5) * ALONG, 5) - 800
    stations = np.arange(0, length, EVERY)
    count = len(stations)

    def profile(s, drift):
        """The cross profile at a station of a road that drifts sideways by
        `drift` metres per metre of the game's line."""
        r = np.arange(int(np.floor((s - HALF) / ALONG)), int(np.ceil((s + HALF) / ALONG)))
        shift = np.round((((r + 0.5) * ALONG - s) * drift) / ACROSS).astype(int)
        r %= total
        k = n[r]
        # Each row against the game's road there, which takes out the grade.
        h = np.where(k > 0, ysum[r] / k - level[r][:, None], np.nan)
        i = np.where(k > 0, isum[r] / k, np.nan)
        if shift.any():
            h = np.stack([np.roll(a, -d) for a, d in zip(h, shift)])
            i = np.stack([np.roll(a, -d) for a, d in zip(i, shift)])
        have = (~np.isnan(h)).mean(0)
        h = np.where(have >= 0.3, np.nanmedian(h, 0), np.nan)
        # one empty cell between two full ones is only sparse sampling
        hole = np.isnan(h[1:-1]) & ~np.isnan(h[:-2]) & ~np.isnan(h[2:])
        h[1:-1][hole] = ((h[:-2] + h[2:]) / 2)[hole]
        three = np.stack([np.r_[h[:1], h[:-1]], h, np.r_[h[1:], h[-1:]]])
        h = np.where(np.isnan(h), np.nan, np.nanmedian(three, 0))
        there = k[k > 0]
        return h.astype(np.float32), np.nanmean(i, 0).astype(np.float32), float(np.median(there)) if len(there) else 0.0

    profiles, shine, density = map(list, zip(*(profile(s, 0) for s in stations)))
    ring = lambda a, j, r: a[(np.arange(j - r, j + r + 1)) % count]
    columns = np.array(W)

    def covered(j, middle):
        return float(np.mean(~np.isnan(profiles[j][abs(columns - middle) < 2.5])))

    def ordinary(f, middle, within):
        return (f is not None and 4.5 < f[0][0] - f[1][0] < 11 and f[0][1] != "limit" and f[1][1] != "limit"
                and abs((f[0][0] + f[1][0]) / 2 - middle) < within)

    # --- where the road runs ------------------------------------------------
    # Near the game's line where it agrees with it; from there the road is
    # followed station by station, however far off the line it goes.
    first = [section(h, seed) if covered(j, seed) > 0.35 else None for j, h in enumerate(profiles)]
    middle = np.array([(f[0][0] + f[1][0]) / 2 if ordinary(f, seed, 2.5) else np.nan for f in first])
    sure = np.full(count, np.nan)
    for j in range(count):
        near = ring(middle, j, 4)
        if np.sum(abs(near - middle[j]) < 0.3) >= 6:
            sure[j] = middle[j]

    # Where the first look was not sure, every flat stretch across is a
    # candidate; the road is the chain of them that runs on most steadily.
    def candidates(j):
        if not np.isnan(sure[j]):
            return [(float(sure[j]), 7.3)]
        h = profiles[j]
        values, found = h.tolist(), {}
        for seed_ in np.arange(-FARTHEST, FARTHEST, 1.2):
            c = int((seed_ + REACH) / ACROSS)
            here = h[c - 10 : c + 11]
            ok = ~np.isnan(here)
            if not ok[10] or ok.mean() < 0.8 or any(a <= seed_ <= b for a, b in found):
                continue
            x = np.arange(21)[ok]
            if np.std(here[ok] - np.polyval(np.polyfit(x, here[ok], 2), x)) > RAGGED:
                continue
            left, right = track(values, c, 1), track(values, c, -1)
            if "limit" not in (left[1], right[1]) and 4.5 < left[0] - right[0] < 12.5:
                found[right[0], left[0]] = True
        return [((a + b) / 2, b - a) for a, b in found]

    states = [candidates(j) for j in range(count)]
    NONE, STEEPEST = 1.6, 1.5  # cost of no road; metres sideways per station
    total_, back = [], []
    for j, here in enumerate(states):
        cost = [min(0.3 * abs(w - 7.3), 1.0) + 0.01 * abs(m) for m, w in here] + [NONE]
        if not j:
            total_.append(cost)
            back.append([0] * len(cost))
            continue
        before = states[j - 1]
        row, link = [], []
        for k, c in enumerate(cost):
            ways_ = []
            for i, t in enumerate(total_[-1]):
                if k < len(here) and i < len(before):
                    jump = abs(here[k][0] - before[i][0])
                    ways_.append(t + (jump if jump <= STEEPEST else 1e6))
                else:
                    ways_.append(t + (0.4 if (k < len(here)) != (i < len(before)) else 0))
            i = int(np.argmin(ways_))
            row.append(ways_[i] + c)
            link.append(i)
        total_.append(row)
        back.append(link)
    path = np.full(count, np.nan)
    k = int(np.argmin(total_[-1]))
    for j in range(count - 1, -1, -1):
        if k < len(states[j]):
            path[j] = states[j][k][0]
        k = back[j][k]
    # On an ordinary road the middles found at the first look, smoothed, are the
    # better guess. The chain takes over where the road runs well off the game's
    # line, if it can be followed there from near the line without a jump: a car
    # park or a side road starts beside it. Where the game's road is itself from
    # the scan, its line is kept.
    firm_ = np.flatnonzero(~np.isnan(sure))
    usual = np.interp(np.arange(count), firm_, sure[firm_])
    usual = np.array([np.median(ring(usual, j, 6)) for j in range(count)])
    run_, joined, last = [], np.zeros(count, bool), None
    for j in range(count + 1):
        on = j < count and not np.isnan(path[j])
        if on and (last is None or (j - last <= 3 and abs(path[j] - path[last]) <= STEEPEST * (j - last))):
            run_.append(j)
            last = j
        elif on or j == count:
            if any(abs(path[k]) < 2 for k in run_):
                joined[run_] = True
            run_, last = ([j], j) if on else ([], None)
    known = np.flatnonzero(joined)
    chain = np.interp(np.arange(count), known, path[known])
    chain = np.array([np.median(ring(chain, j, 3)) for j in range(count)])
    near_ = np.array([ring(joined, j, 2).any() for j in range(count)])
    measured_ = np.array([any(a - 1 <= game_at(s, 10) <= b for a, b in game["surveyed"]) for s in stations])
    away = (abs(chain) > 2.5) & (abs(chain - usual) > 1.2) & ~measured_ & near_
    # Not at the bridge junctions, where other roads run alongside, and not for
    # a few stations on their own, which is a side road or a car park.
    away &= np.array([all(np.hypot(game_at(s, 1) - x, game_at(s, 2) - z) > 150 for x, z, _ in game["nodes"]) for s in stations])
    wide_ = np.array([np.sum(ring(away.astype(int), j, 5)) for j in range(count)])
    away &= wide_ >= 7
    smooth = np.where(away, chain, usual)
    weight = np.exp(-0.5 * (np.arange(-8, 9) / 4) ** 2)
    course = np.array([np.sum(ring(smooth, j, 8) * weight) for j in range(count)]) / weight.sum()
    drift = (np.roll(smooth, -3) - np.roll(smooth, 3)) / (6 * EVERY)
    for j, s in enumerate(stations):
        if abs(drift[j]) > 0.03:
            profiles[j], shine[j], _ = profile(s, float(np.clip(drift[j], -0.6, 0.6)))
    cover = [covered(j, smooth[j]) for j in range(count)]
    found = [section(h, w) if c > 0.35 else None for h, w, c in zip(profiles, smooth, cover)]

    # --- agreement along the road -------------------------------------------
    offsets, kinds, steps, quality = (np.full((count, 2), np.nan) for _ in range(4))
    for j, f in enumerate(found):
        if f is None:
            continue
        for k in range(2):
            offsets[j, k], kinds[j, k], steps[j, k] = f[k][0], KINDS.index(f[k][1]), f[k][2]
    for k in range(2):
        firm = np.where(kinds[:, k] <= 3, offsets[:, k] - course, np.nan)
        for j in range(count):
            quality[j, k] = 0
            if np.isnan(firm[j]):
                continue
            # Against the line through the neighbours (Theil-Sen), so that an
            # edge running aslant of the game's road still agrees with itself.
            near = ring(firm, j, AGREE)
            u = np.flatnonzero(~np.isnan(near))
            if len(u) < 6:
                continue
            v = near[u]
            a, b = np.triu_indices(len(u), 1)
            slope = np.median((v[b] - v[a]) / (u[b] - u[a]))
            off = v - slope * u
            off -= np.median(off)
            own = abs(off[u == AGREE][0])
            close = np.sum(abs(off) < 0.2) / len(near)
            loose = np.sum(abs(off) < 0.3) / len(near)
            if kinds[j, k] == KINDS.index("tall"):  # a wall, if it goes on
                quality[j, k] = 1 if close >= 0.8 and own < 0.15 else 0
            elif close >= 0.65 and own < 0.2 and kinds[j, k] <= 1:
                quality[j, k] = 2
            elif loose >= 0.5 and own < 0.3:
                quality[j, k] = 1

    out = []
    for j, s in enumerate(stations):
        h, i, f = profiles[j], shine[j], found[j]
        row = {"s": round(float(s), 1), "vertex": round(float(game_at(s, 10)), 2)}
        if abs(game_at(s, 10) - game_at(s - 0.5, 10)) > 100:
            row["vertex"] = 0.0
        flags = []
        gl, gr = float(game_at(s, 6)), float(game_at(s, 7))
        if cover[j] <= 0.35 or f is None:
            flags.append("unscanned" if cover[j] <= 0.35 else "no-surface")
            out.append(row | {"flags": flags, "cover": round(cover[j], 2)})
            continue
        left, right = offsets[j]
        wide = left - right
        if density[j] < 3:
            flags.append("sparse")
        if wide > 10.5 or "limit" in (f[0][1], f[1][1]):
            flags.append("open")
        if wide < 4.5:
            flags.append("narrow")
        if any(np.hypot(game_at(s, 1) - x, game_at(s, 2) - z) < 45 for x, z, _ in game["nodes"]):
            flags.append("junction")
        lines = paint(i, right - 0.1, left + 0.1)
        q = quality[j]
        mid = (left + right) / 2 if q.min() > 0 else None
        centre = [w for w in lines if mid is not None and abs(w - mid) < 1.0]
        crown = min(centre, key=lambda w: abs(w - mid)) if centre else mid if mid is not None else float(np.clip(smooth[j], right + 1.5, left - 1.5)) if wide > 3 else (left + right) / 2
        fits = straight(h, crown + 0.15, min(left - 0.35, crown + 3.6)), straight(h, max(right + 0.35, crown - 3.6), crown - 0.15)
        game_slope = float(game_at(s, 8)), float(game_at(s, 9))
        # Heights against the game's road at its own centreline.
        heights = [np.polyval(f_, crown) for f_ in fits if f_ is not None]
        rise = None
        if heights:
            at_crown = float(np.mean(heights))
            fit = fits[0] if 0 >= crown else fits[1]
            fit = fit if fit is not None else next(x for x in fits if x is not None)
            at_game = at_crown + (np.polyval(fit, 0) - np.polyval(fit, crown)) if right + 0.2 < 0 < left - 0.2 else None
            rise = at_crown, at_game
        else:
            flags.append("no-height")
        alt = float(game_at(s, 5))
        num = lambda v, d=2: None if v is None or not np.isfinite(v) else round(float(v), d)
        on_left = [w for w in lines if crown + 1.5 < w < min(left - 0.1, crown + 6)]
        on_right = [w for w in lines if max(right + 0.1, crown - 6) < w < crown - 1.5]
        row |= {
            "left": num(left), "leftKind": f[0][1], "leftStep": num(f[0][2]), "leftQ": int(q[0]),
            "right": num(right), "rightKind": f[1][1], "rightStep": num(f[1][2]), "rightQ": int(q[1]),
            "crown": num(crown), "drift": num(drift[j], 3),
            "alt": num(None if rise is None else alt + rise[0], 3),
            "dAlt": num(None if rise is None or rise[1] is None else rise[1], 3),
            "leftSlope": num(None if fits[0] is None else fits[0][0] * 100),
            "rightSlope": num(None if fits[1] is None else fits[1][0] * 100),
            "lines": [num(max(on_left) if on_left else None), num(crown if centre else None), num(min(on_right) if on_right else None)],
            "cover": round(cover[j], 2), "flags": flags,
        }
        out.append(row)
    json.dump({"every": EVERY, "length": length, "stations": out}, open(sys.argv[3], "w"), separators=(",", ":"))
    both = np.mean([r.get("leftQ", 0) > 0 and r.get("rightQ", 0) > 0 for r in out])
    print(len(out), "stations,", f"{both:.0%} with both edges")


main()

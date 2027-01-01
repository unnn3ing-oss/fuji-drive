"""Figures and pictures of the ring measurement (tools/ring_measure.py).

Usage:
  python3 -I tools/ring_report.py export <game.json> <measure.json> <out dir>
  python3 -I tools/ring_report.py stats <game.json> <out dir>
  python3 -I tools/ring_report.py map <game.json> <out dir> <out.png>
  python3 -I tools/ring_report.py close <game.json> <work dir> <measure.json> <out.png> <s>...

`close` draws 60 m of the scan around each station, straightened along the
game's ring: ground intensity seen from above (the direction of increasing s to
the right, the road's left at the top), with the height steps tinted; the game's
paved edges in blue, the measured edges in green (agreeing with their
neighbours), yellow (fair) or red (rejected).
"""
import json, sys, warnings

import numpy as np
from PIL import Image, ImageDraw

sys.dont_write_bytecode = True
warnings.simplefilter("ignore")
ALONG, ACROSS, REACH = 0.25, 0.05, 60
COLS = round(2 * REACH / ACROSS)
COLOURS = [(255, 40, 40), (255, 210, 0), (40, 255, 80)]


def strips(work, first, count, total):
    import pathlib

    n = np.zeros((count, COLS), np.float32)
    mm, light = np.zeros_like(n), np.zeros_like(n)
    want = (first + np.arange(count)) % total
    for file in sorted(pathlib.Path(work, "strips").glob("08??????.npz")):
        d = np.load(file)
        rows = d["rows"]
        _, here, there = np.intersect1d(want, rows, return_indices=True)
        if not len(here):
            continue
        k = d["n"][there].astype(np.float32)
        pad = (COLS - k.shape[1]) // 2
        cols = slice(pad, COLS - pad)
        n[here, cols] += k
        mm[here, cols] += k * (d["mm"][there] / 1000 + d["base"][there][:, None])
        light[here, cols] += k * d["intensity"][there]
    with np.errstate(invalid="ignore"):
        return n, mm / n, light / n


def close(args):
    game, work, measured, out, *places = args
    game = json.load(open(game))
    rows, length = np.array(game["rows"]), game["length"]
    stations = json.load(open(measured))["stations"]
    total = int(np.ceil(length / ALONG))
    SPAN, HALF, K = 60, 11, 4  # metres along, metres either side, pixels per 5 cm row
    wide, tall = SPAN * 20, HALF * 40
    img = Image.new("RGB", (wide, (tall + 26) * len(places)), "white")
    draw = ImageDraw.Draw(img)
    for panel, place in enumerate(places):
        s0 = float(place) - SPAN / 2
        first, count = int(round(s0 / ALONG)), int(SPAN / ALONG)
        n, y, light = strips(work, first, count, total)
        # The view follows the road where that runs well off the game's line.
        crowns = [r["crown"] for r in stations if abs(r["s"] - float(place)) < SPAN / 2 and r.get("crown") is not None]
        mid = float(np.round(np.median(crowns))) if crowns else 0.0
        mid = mid if abs(mid) > 3 else 0.0
        cols = slice(int(round((REACH + mid - HALF) / ACROSS)), int(round((REACH + mid + HALF) / ACROSS)))
        light, y = light[:, cols].T[::-1], y[:, cols].T[::-1]
        grey = np.clip(np.nan_to_num(light) / 45000, 0, 1) ** 0.6 * 255
        rgb = np.stack([grey] * 3, 2)
        # Steps across the road: where the height changes by over 3 cm in 15 cm.
        step = np.zeros(y.shape, bool)
        step[1:-2] = np.abs(y[3:] - y[:-3]) > 0.035
        rgb[step] = rgb[step] * 0.3 + np.array([255, 120, 0]) * 0.7
        rgb[np.isnan(light)] = (70, 0, 90)
        top = panel * (tall + 26) + 26
        img.paste(Image.fromarray(rgb.astype(np.uint8)).resize((wide, tall), Image.NEAREST), (0, top))
        xy = lambda s, w: ((s - s0) * 20, top + (HALF + mid - w) * 20)
        at = lambda s, col: float(np.interp(s % length, rows[:, 0], rows[:, col]))
        grid = np.arange(s0, s0 + SPAN, 0.5)
        for sign, col in ((1, 6), (-1, 7)):
            points = [xy(s, sign * at(s, col)) for s in grid]
            if top <= min(p[1] for p in points) and max(p[1] for p in points) <= top + tall:
                draw.line(points, fill=(40, 140, 255), width=2)
        for row in stations:
            s = row["s"]
            if not s0 <= s < s0 + SPAN:
                continue
            for side in ("left", "right"):
                if row.get(side) is not None and abs(row[side] - mid) < HALF:
                    x, v = xy(s, row[side])
                    draw.ellipse([x - 4, v - 4, x + 4, v + 4], fill=COLOURS[row[side + "Q"]], outline="black")
        draw.text(
            (4, top - 20),
            f"s {float(place):.0f} m (vertex {at(float(place), 10):.0f})   {s0:.0f} - {s0 + SPAN:.0f} m, {mid - HALF:+.0f}..{mid + HALF:+.0f} m across;"
            " blue: game; green/yellow/red: measured edge (good/fair/rejected); orange: height step; purple: no scan",
            fill="black",
        )
    img.save(out)


# --- the compact data -------------------------------------------------------
COLUMNS = ["s", "vertex", "x", "z", "nx", "nz", "left", "right", "leftQ", "rightQ", "leftKind", "rightKind",
           "crown", "altitude", "dAltitude", "leftSlope", "rightSlope", "leftLine", "centreLine", "rightLine",
           "drift", "cover", "flags"]
KINDS = ["kerb", "drop", "rough", "tall", "gap", "limit"]
FLAGS = ["unscanned", "no-surface", "sparse", "open", "narrow", "junction", "no-height"]
NOTE = ("Measured road every 2 m along the game's ring, by tools/ring_measure.py from Yamanashi prefecture's road scan "
        "(MMS, CC BY 4.0, captured 2019-2022). s and (x, z) are on the game's centreline of the time, (nx, nz) points left; "
        "left, right, crown and the lines are metres to the left of it. q: 2 agrees with its neighbours, 1 fair, 0 rejected "
        "(do not use). leftKind/rightKind index `kinds`; flags is a bit set of `flags`. altitude is at the crown, "
        "dAltitude is scan less game at the game's centreline, slopes are per cent gained per metre to the left. "
        "drift is how far the road moves sideways per metre of s: where it is not 0, a width is (left - right) / sqrt(1 + drift^2). "
        "null: not read; nothing is filled in.")
# The four release stretches, as ring stations; vertices 500-577 are done.
PARTS = [
    ("a-north-bridge-to-funatsu-to-south", [(11908.5, 15446)]),
    ("b-south-bridge-to-katsuyama", [(15446, 1e9), (0, 2536)]),
    ("c-katsuyama-to-west", [(2536, 6900)]),
    ("d-west-to-vertex-500", [(6900, 10862.5)]),
    ("done-vertex-500-577", [(10862.5, 11908.5)]),
]


def export(args):
    game, measured, out = args
    game = json.load(open(game))
    rows = np.array(game["rows"])
    stations = json.load(open(measured))["stations"]
    import pathlib

    out = pathlib.Path(out)
    out.mkdir(parents=True, exist_ok=True)
    table = []
    for r in stations:
        i = int(round(r["s"] * 2))
        kind = lambda side: KINDS.index(r[side + "Kind"]) if side + "Kind" in r else None
        lines = r.get("lines") or [None] * 3
        table.append([
            r["s"], round(float(rows[i, 10]), 2), *(round(float(v), 2) for v in rows[i, 1:3]),
            *(round(float(v), 4) for v in rows[i, 3:5]),
            r.get("left"), r.get("right"), r.get("leftQ", 0), r.get("rightQ", 0), kind("left"), kind("right"),
            r.get("crown"), r.get("alt"), r.get("dAlt"), r.get("leftSlope"), r.get("rightSlope"),
            *[None if v in (None, []) else v for v in lines],
            r.get("drift"), r["cover"], sum(1 << FLAGS.index(f) for f in r["flags"]),
        ])
    for name, spans in PARTS:
        part = [row for a, b in spans for row in table if a <= row[0] < b]
        head = json.dumps({"note": NOTE, "columns": COLUMNS, "kinds": KINDS, "flags": FLAGS}, ensure_ascii=False)
        body = ",\n".join(json.dumps(row, separators=(",", ":")) for row in part)
        (out / f"{name}.json").write_text(head[:-1] + ',"rows":[\n' + body + "\n]}\n")
        print(name, len(part))


# --- figures ----------------------------------------------------------------
SPOTS = [("大石公園", -384, -321), ("長崎公園", 684, -382), ("美術館", 1836, 69), ("船津", 1650, 1770),
         ("八木崎", 537, 1027), ("勝山", -1870, 2020), ("大橋北口", 1615.8, 539.8), ("大橋南口", 1052.1, 1289.5)]
TUNNELS = [(4980, 5219), (5378, 5725), (6324, 6373), (9533, 9740), (12394, 12448), (13901, 13944)]


def load(game, data):
    import pathlib

    game = json.load(open(game))
    rows = np.array(game["rows"])
    table = []
    for file in sorted(pathlib.Path(data).glob("*.json")):
        d = json.load(open(file))
        for row in d["rows"]:
            r = dict(zip(d["columns"], row))
            i = int(round(r["s"] * 2))
            r["part"] = file.stem
            r["gl"], r["gr"] = rows[i, 6], rows[i, 7]
            r["slopes"] = rows[i, 8], rows[i, 9]
            r["flags"] = [f for k, f in enumerate(FLAGS) if r["flags"] >> k & 1]
            north = np.hypot(r["x"] - 1615.8, r["z"] - 539.8)
            south = np.hypot(r["x"] - 1052.1, r["z"] - 1289.5)
            # Where the game draws paving of its own over the ring's.
            r["custom"] = bool(north < 180 or south < 60)
            r["done"] = 10862.5 <= r["s"] < 11908.5
            if r["altitude"] is None:
                r["grade"] = "X"
            elif r["leftQ"] == 2 and r["rightQ"] == 2:
                r["grade"] = "A"
            elif r["leftQ"] and r["rightQ"]:
                r["grade"] = "B"
            else:
                r["grade"] = "C"
            if r["grade"] in "AB":
                r["width"] = (r["left"] - r["right"]) / np.hypot(1, r["drift"] or 0)
                r["dWidth"] = r["width"] - r["gl"] - r["gr"]
                r["shift"] = (r["left"] + r["right"]) / 2 - (r["gl"] - r["gr"]) / 2
                r["edge"] = max(abs(r["left"] - r["gl"]), abs(r["right"] + r["gr"]))
            table.append(r)
    return sorted(table, key=lambda r: r["s"])


def near(r):
    name, x, z = min(SPOTS, key=lambda p: np.hypot(r["x"] - p[1], r["z"] - p[2]))
    return f"{name} {np.hypot(r['x'] - x, r['z'] - z):.0f} m"


def dist(values):
    v = np.array([x for x in values if x is not None], float)
    if not len(v):
        return "-"
    return (f"n={len(v)} 中位 {np.median(v):+.2f},絕對值中位 {np.median(abs(v)):.2f},"
            f"p90 {np.percentile(abs(v), 90):.2f},p95 {np.percentile(abs(v), 95):.2f}")


def runs(table, test):
    out, a = [], None
    for i, r in enumerate(table + [None]):
        on = r is not None and test(r)
        if on and a is None:
            a = i
        if not on and a is not None:
            out.append(table[a:i])
            a = None
    return out


def stats(args):
    table = load(*args)
    n = len(table)
    free = [r for r in table if not r["custom"] and not r["done"]]
    print("stations", n)
    for g in "ABCX":
        print(g, sum(r["grade"] == g for r in table), f"{np.mean([r['grade'] == g for r in table]):.0%}")
    for f in FLAGS:
        print("flag", f, sum(f in r["flags"] for r in table))
    ab = [r for r in free if r["grade"] in "AB" and "open" not in r["flags"]]
    a = [r for r in ab if r["grade"] == "A"]
    for name, sel in (("A", a), ("A+B", ab)):
        print(name, "width", dist(r["width"] for r in sel))
        print(name, "dWidth", dist(r["dWidth"] for r in sel))
        print(name, "centre shift", dist(r["shift"] for r in sel))
        print(name, "left edge diff", dist(r["left"] - r["gl"] for r in sel))
        print(name, "right edge diff (out +)", dist(-r["right"] - r["gr"] for r in sel))
        for t in (0.3, 1.0):
            print(name, f"edge off by more than {t}", f"{np.mean([r['edge'] > t for r in sel]):.0%}")
    height = [r for r in table if r["dAltitude"] is not None and not r["done"]]
    print("dAlt", dist(r["dAltitude"] for r in height))
    for t in (0.1, 0.3, 0.5, 1.0):
        print(f"dAlt beyond {t}: {sum(abs(r['dAltitude']) > t for r in height) * 2} m")
    both = [r for r in height if r["leftSlope"] is not None and r["rightSlope"] is not None and not r["custom"]]
    for k, side in enumerate(("leftSlope", "rightSlope")):
        print(side, "measured - game", dist(r[side] - r["slopes"][k] for r in both))
    bank = [(r["leftSlope"] + r["rightSlope"]) / 2 for r in both]
    est = [(r["slopes"][0] + r["slopes"][1]) / 2 for r in both]
    crown = [(r["rightSlope"] - r["leftSlope"]) / 2 for r in both]
    print("superelevation measured", dist(bank), "| game", dist(est), "| diff", dist(np.subtract(bank, est)))
    print("crown measured", dist(crown), "corr super", np.corrcoef(bank, est)[0, 1].round(2))

    print("\n## gaps (no height)")
    for run in runs(table, lambda r: r["grade"] == "X"):
        if len(run) < 5:
            continue
        a_, b = run[0], run[-1]
        mid = (a_["s"] + b["s"]) / 2
        tunnel = any(p - 5 <= mid <= q + 5 for p, q in TUNNELS)
        print(f"| {a_['vertex']:.0f}–{b['vertex']:.0f} | {a_['s']:.0f}–{b['s']:.0f} | {len(run) * 2} | {'隧道內' if tunnel else ''} | {near(run[len(run) // 2])} | {'done' if a_['done'] else ''}")
    short = sum(len(r) for r in runs(table, lambda r: r["grade"] == "X") if len(r) < 5)
    print("short gaps total m", short * 2)

    print("\n## per km")
    for k in range(17):
        sel = [r for r in table if k * 1000 <= r["s"] < (k + 1) * 1000]
        if not sel:
            continue
        pct = lambda g: f"{np.mean([r['grade'] == g for r in sel]):.0%}"
        med = lambda key: (lambda v: f"{np.median(v):+.2f}" if v else "-")([r[key] for r in sel if r.get(key) is not None and not r["custom"]])
        width = [r["width"] for r in sel if r["grade"] in "AB" and "open" not in r["flags"]]
        print(f"| {k}–{k + 1} | {sel[0]['vertex']:.0f}–{sel[-1]['vertex']:.0f} | {near(sel[len(sel) // 2])} | {pct('A')} | {pct('B')} | {pct('C')} | {pct('X')} | {np.median(width) if width else float('nan'):.2f} | {med('shift')} | {med('dAltitude')} |")

    print("\n## parts")
    for name, _ in PARTS:
        sel = [r for r in table if r["part"] == name]
        pct = lambda g: f"{np.mean([r['grade'] == g for r in sel]):.0%}"
        good = [r for r in sel if r["grade"] in "AB" and "open" not in r["flags"] and not r["custom"]]
        print(f"{name}: {len(sel) * 2} m, vertices {sel[0]['vertex']:.0f}..{sel[-1]['vertex']:.0f}, A {pct('A')} B {pct('B')} C {pct('C')} X {pct('X')}, "
              f"open {np.mean(['open' in r['flags'] for r in sel]):.0%}, |shift| {np.median([abs(r['shift']) for r in good]):.2f}, "
              f"|dW| {np.median([abs(r['dWidth']) for r in good]):.2f}, |dAlt| {np.median([abs(r['dAltitude']) for r in sel if r['dAltitude'] is not None]):.2f}")

    # The worst places: medians over 20 m, at least 200 m apart.
    def worst(key, pool, count=8):
        found = []
        for i in range(0, n - 10):
            sel = [r for r in table[i : i + 10] if r in pool[1]]
            if len(sel) >= 7:
                v = np.median([r[key] for r in sel])
                found.append((abs(v), v, sel[len(sel) // 2]))
        found.sort(key=lambda t: -t[0])
        picked = []
        for _, v, r in found:
            if all(abs(r["s"] - q["s"]) > 250 for _, q in picked):
                picked.append((v, r))
            if len(picked) == count:
                break
        print(f"\n## worst {key}")
        for v, r in picked:
            print(f"| {r['vertex']:.0f} | {r['s']:.0f} | {near(r)} | {v:+.2f} |")

    class Pool:
        def __init__(self, sel):
            self.ids = {id(r) for r in sel}

        def __contains__(self, r):
            return id(r) in self.ids

    worst("shift", (None, Pool(a)))
    worst("dWidth", (None, Pool(a)))
    worst("dAltitude", (None, Pool(height)))


def map_(args):
    from PIL import ImageFont

    table = load(*args[:2])
    out = args[2]
    font = ImageFont.truetype("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc", 22)
    K, X0, Z0 = 0.34, -3300, -800
    W, H = int(5700 * K), int(3000 * K)
    img = Image.new("RGB", (W, H * 2), "white")
    draw = ImageDraw.Draw(img)
    grade = {"A": (30, 160, 60), "B": (140, 200, 60), "C": (240, 160, 0), "X": (150, 0, 170)}

    def deviation(r):
        if r["grade"] == "X":
            return (150, 0, 170)
        if r["custom"] or r["done"]:
            return (60, 110, 220)
        if "edge" not in r or "open" in r["flags"]:
            return (175, 175, 175)
        e = r["edge"]
        return (30, 160, 60) if e <= 0.3 else (230, 200, 0) if e <= 0.7 else (240, 120, 0) if e <= 1.5 else (220, 20, 20)

    for panel, (colour, title, legend) in enumerate((
        (lambda r: grade[r["grade"]], "量測可信度（每 2 m）",
         [("A 兩側路緣可靠＋高程", grade["A"]), ("B 兩側尚可", grade["B"]), ("C 只有高程或單側", grade["C"]), ("X 無掃描／無路面", grade["X"])]),
        (deviation, "路緣與遊戲的差距（兩側取大者）",
         [("≤0.3 m", (30, 160, 60)), ("0.3–0.7", (230, 200, 0)), ("0.7–1.5", (240, 120, 0)), (">1.5", (220, 20, 20)),
          ("路緣不可靠／開放鋪面", (175, 175, 175)), ("遊戲已用掃描或自訂鋪面", (60, 110, 220)), ("無掃描", (150, 0, 170))]),
    )):
        y0 = panel * H
        xy = lambda x, z: ((x - X0) * K, y0 + (z - Z0) * K)
        for r in table:
            x, y = xy(r["x"], r["z"])
            draw.ellipse([x - 4, y - 4, x + 4, y + 4], fill=colour(r))
        for name, x, z in SPOTS:
            px, py = xy(x, z)
            draw.text((px + 8, py - 12), name, fill=(0, 0, 0), font=font)
        for v in range(0, 788, 50):
            r = min(table, key=lambda r: abs(r["vertex"] - v))
            px, py = xy(r["x"], r["z"])
            draw.ellipse([px - 3, py - 3, px + 3, py + 3], fill="black")
            draw.text((px - 14, py + 5), str(v), fill=(90, 90, 90), font=font)
        draw.text((10, y0 + 8), title + "　（北在上；黑點為頂點編號）", fill="black", font=font)
        for k, (text, c) in enumerate(legend):
            draw.rectangle([12, y0 + 44 + k * 28, 34, y0 + 60 + k * 28], fill=c)
            draw.text((42, y0 + 40 + k * 28), text, fill="black", font=font)
    draw.line([(0, H), (W, H)], fill="black", width=2)
    img.save(out)


if __name__ == "__main__":
    {"close": close, "export": export, "stats": stats, "map": map_}[sys.argv[1]](sys.argv[2:])

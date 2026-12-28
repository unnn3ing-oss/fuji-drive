// The built-in markings as the editor holds them. A line that is taken up
// becomes a curve among the drawn lines, marked with `base`; the edits are read
// back from what has become of those. No DOM.
import type { Edit, EditLine, Edits } from "./paintedits";
import {
  northOf,
  sample,
  type Color,
  type Line,
  type P,
  type PaintData,
} from "./paintdata";
import { fitLine } from "./paintfit";
import type { BaseLine } from "./paintrecord";
import { WHITE, WORN, YELLOW } from "./roadpaint";

const COLORS: [number, Color][] = [
  [WHITE, "white"],
  [YELLOW, "orange"],
  [WORN, "worn"],
];
const colorOf = (hex: number): Pick<Line, "color" | "tint"> => {
  const named = COLORS.find(([c]) => c === hex);
  return named ? { color: named[1] } : { color: "white", tint: hex };
};
export const hexOf = (l: Line) =>
  l.tint ?? COLORS.find(([, name]) => name === l.color)![0];

function lineOf(id: string, base: string, l: EditLine): Line {
  const curve = { closed: l.closed, anchors: structuredClone(l.anchors) };
  return {
    id,
    base,
    ...colorOf(l.color),
    width: l.width,
    ...(l.dash ? { dash: l.dash, gap: l.gap, phase: l.phase ?? 0 } : {}),
    ...(l.spans ? { spans: l.spans } : {}),
    curve,
    points: sample(curve),
  };
}

/** A built-in line as it stands: the curve fitted to it. */
export function pristine(base: BaseLine): Line {
  return lineOf(base.id, base.id, {
    color: base.color,
    width: base.width,
    ...(base.dash
      ? { dash: base.dash, gap: base.gap, phase: base.phase ?? 0 }
      : {}),
    ...(base.spans ? { spans: base.spans } : {}),
    ...fitLine(base.points, base.id),
  });
}

/**
 * The data file's own straight lines are held as curves of the very same
 * points, corner to corner, while the anchor tools are at them. Without a
 * handle one is still a straight line, and is written as one.
 */
export function holder() {
  const hold = (line: Line): Line => ({
    ...line,
    curve: {
      closed: false,
      anchors: line.points.map((p, i) => ({
        id: `f.${line.id}.${i}`,
        p: [p[0], p[1]] as P,
        in: null,
        out: null,
        mode: "corner" as const,
      })),
    },
    picked: true,
    points: line.points,
  });
  const form = (line: Line): Line => {
    if (!line.picked) return line;
    const { picked, curve, ...rest } = line;
    const { anchors, closed } = curve!;
    if (anchors.some((a) => a.in || a.out)) return { ...rest, curve };
    const points = anchors.map((a): P => [a.p[0], a.p[1]]);
    return { ...rest, points: closed ? [...points, points[0]] : points };
  };
  return {
    hold,
    /** The drawing with no line held any more: for the other tools. */
    release: (data: PaintData): PaintData =>
      data.lines.some((l) => l.picked)
        ? { ...data, lines: data.lines.map(form) }
        : data,
    /** The data file's part of a drawing, as it is to be written and drawn. */
    plain(data: PaintData): PaintData {
      return { ...data, lines: northOf(data).lines.map(form) };
    },
  };
}

/** The pieces from one to another of a line split for its length, both ends
 * included, the shorter way round; null if they are not of one line. */
export function chain(
  lines: ReadonlyMap<string, { prev?: string }>,
  a: string,
  b: string,
): string[] | null {
  const next = new Map<string, string>();
  for (const [id, l] of lines) if (l.prev) next.set(l.prev, id);
  const walk = (step: (id: string) => string | undefined) => {
    const seen = [a];
    for (let id: string | undefined = a; id !== b;) {
      id = step(id!);
      if (!id || seen.includes(id)) return null;
      seen.push(id);
    }
    return seen;
  };
  const ways = [
    walk((id) => next.get(id)),
    walk((id) => lines.get(id)?.prev),
  ].filter((w) => w !== null);
  return ways.sort((x, y) => x.length - y.length)[0] ?? null;
}

/** The lines an edit leaves, as the editor holds them. */
export const linesOf = (id: string, edit: Edit) =>
  edit.lines.map((l, k) => lineOf(k ? `${id}#${k + 1}` : id, id, l));

export function editLine(l: Line): EditLine {
  const { closed, anchors } = l.curve!;
  return {
    color: hexOf(l),
    width: l.width,
    ...(l.dash ? { dash: l.dash, gap: l.gap, phase: l.phase ?? 0 } : {}),
    ...(l.spans && l.dash ? { spans: l.spans } : {}),
    closed,
    anchors,
  };
}

const form = (lines: Line[]) => JSON.stringify(lines.map(editLine));

/**
 * The edits a drawing stands for. `taken`: the built-in lines taken up, each as
 * it stood before. `stored`: the edits already held, those for lines not taken
 * up (and those that could not be applied) being kept as they are.
 */
export function editsOf(
  data: PaintData,
  taken: Map<string, { line: Line; fp: string }>,
  stored: Edits,
): Edits {
  const mine = new Map<string, Line[]>();
  for (const l of data.lines)
    if (l.base) mine.set(l.base, [...(mine.get(l.base) ?? []), l]);
  const edits: Record<string, Edit> = { ...stored.edits };
  for (const [id, { line, fp }] of taken) {
    const lines = mine.get(id) ?? [];
    if (lines.length === 1 && form(lines) === form([line])) delete edits[id];
    else edits[id] = { fp, lines: lines.map(editLine) };
  }
  return { version: 1, edits };
}

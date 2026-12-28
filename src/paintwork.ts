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
 * The data file's own straight lines, held as curves once a point of one is
 * wanted. One left in the form it was taken in is written as it was.
 */
export function holder() {
  const originals = new Map<string, P[]>();
  return {
    hold(line: Line): Line {
      const curve = fitLine(line.points, `f.${line.id}`);
      originals.set(JSON.stringify(curve), line.points);
      return { ...line, curve, picked: true, points: sample(curve) };
    },
    /** The data file's part of a drawing, as it is to be written and drawn. */
    plain(data: PaintData): PaintData {
      return {
        ...data,
        lines: northOf(data).lines.map((line) => {
          if (!line.picked) return line;
          const { picked, curve, ...rest } = line;
          const points = originals.get(JSON.stringify(curve));
          return points ? { ...rest, points } : { ...rest, curve };
        }),
      };
    },
  };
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

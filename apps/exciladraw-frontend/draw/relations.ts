import { LINE_HEIGHT, hitTest, linePoints, mapPoint, outline, pointInBounds, shapeBounds } from "./geometry";
import { moveShape } from "./path";
import { newShapeId, type Bounds, type LinearShape, type Point, type Shape, type TextFont, type TextShape } from "./types";

/* How shapes hang together: labels inside boxes, arrows attached to boxes, and
   groups. Everything here is a pure function over shapes; the board decides
   when to call it. */

export type Measure = (text: string, fontSize: number, font?: TextFont) => number;

/** Space kept between an arrow's tip and the box it points at. */
const BIND_GAP = 5;
const LABEL_PADDING = 8;

export const isLinear = (shape: Shape): shape is LinearShape => shape.type === "line" || shape.type === "arrow";
export const isBox = (shape: Shape): shape is Extract<Shape, { type: "rect" | "diamond" | "circle" }> =>
    shape.type === "rect" || shape.type === "diamond" || shape.type === "circle";

/* ── copying ───────────────────────────────────────────────────────────── */

/** Copies with fresh ids, keeping labels, arrows and groups wired to the copies. */
export function cloneShapes(shapes: Shape[], dx: number, dy: number): Shape[] {
    const ids = new Map<string, string>();
    const groups = new Map<string, string>();
    // ids can repeat in a hand-edited file, so each shape gets its own
    const fresh = shapes.map((shape) => {
        const id = newShapeId();
        ids.set(shape.id, id);
        return id;
    });
    return shapes.map((shape, i) => {
        const copy = { ...moveShape(shape, dx, dy), id: fresh[i]! } as Shape;
        if (copy.groups) {
            copy.groups = copy.groups.map((group) => {
                if (!groups.has(group)) groups.set(group, newShapeId());
                return groups.get(group)!;
            });
        }
        if (copy.type === "text" && copy.containerId) relink(copy, "containerId", ids);
        if (isLinear(copy)) {
            relink(copy, "startId", ids);
            relink(copy, "endId", ids);
        }
        return copy;
    });
}

function relink<K extends string>(shape: { [key in K]?: string }, key: K, ids: Map<string, string>) {
    const target = shape[key];
    if (!target) return;
    const next = ids.get(target);
    if (next) shape[key] = next as (typeof shape)[K];
    // the box was not copied along with it, so the link would dangle
    else delete shape[key];
}

/* ── labels ────────────────────────────────────────────────────────────── */

/** Breaks text to a width at spaces, and inside a word only when it must. */
export function wrapText(text: string, width: number, measure: (line: string) => number): string {
    return text.split("\n").map((paragraph) => {
        if (measure(paragraph) <= width) return paragraph;
        const lines: string[] = [];
        let line = "";
        for (const word of paragraph.split(" ")) {
            const attempt = line ? `${line} ${word}` : word;
            if (measure(attempt) <= width) { line = attempt; continue; }
            if (line) lines.push(line);
            line = word;
            while (line.length > 1 && measure(line) > width) {
                let cut = line.length - 1;
                while (cut > 1 && measure(line.slice(0, cut)) > width) cut--;
                lines.push(line.slice(0, cut));
                line = line.slice(cut);
            }
        }
        lines.push(line);
        return lines.join("\n");
    }).join("\n");
}

/** The room a label has inside its shape. */
function innerSize(container: Shape) {
    const b = shapeBounds(container);
    const share = container.type === "diamond" ? 0.5 : container.type === "circle" ? Math.SQRT1_2 : 1;
    return { width: (b.maxX - b.minX) * share - LABEL_PADDING * 2, height: (b.maxY - b.minY) * share - LABEL_PADDING * 2, share };
}

export function middleOf(line: LinearShape): Point {
    const points = linePoints(line);
    const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y));
    let left = lengths.reduce((a, b) => a + b, 0) / 2;
    for (let i = 0; i < lengths.length; i++) {
        if (left > lengths[i]!) { left -= lengths[i]!; continue; }
        const a = points[i]!, b = points[i + 1]!, t = lengths[i] ? left / lengths[i]! : 0;
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    return points[0]!;
}

/**
 * Wraps and centres a label in its shape. A box too short for its text comes
 * back taller, so a label is never cut off or left hanging out.
 */
export function fitLabel(container: Shape, label: TextShape, measure: Measure): { container: Shape; label: TextShape } {
    const width = (text: string) => measure(text, label.fontSize, label.font);
    const source = label.raw ?? label.text;
    const text = isLinear(container) ? source : wrapText(source, Math.max(innerSize(container).width, label.fontSize), width);
    const lines = text.split("\n");
    const size = { width: Math.max(...lines.map(width), 0), height: lines.length * label.fontSize * (label.lineHeight ?? LINE_HEIGHT) };

    let box = container;
    if (!isLinear(container)) {
        const inner = innerSize(container);
        if (size.height > inner.height && isBox(container)) {
            const grow = (size.height - inner.height) / inner.share;
            box = container.type === "circle"
                ? { ...container, centerY: container.centerY + grow / 2, radiusY: Math.abs(container.radiusY) + grow / 2 }
                : { ...container, y: shapeBounds(container).minY, height: Math.abs(container.height) + grow };
        }
    }
    const b = shapeBounds(box);
    const center = isLinear(box) ? middleOf(box) : { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
    const align = label.align ?? "center";
    const x = isLinear(box) || align === "center" ? center.x - size.width / 2
        : align === "left" ? b.minX + LABEL_PADDING : b.maxX - LABEL_PADDING - size.width;
    return {
        container: box,
        label: { ...label, text, raw: source, align, width: size.width, x, y: center.y - size.height / 2 }
    };
}

/* ── arrows ────────────────────────────────────────────────────────────── */

const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;

/** Where the line from `inside` towards `outside` leaves a shape. */
function exitPoint(shape: Shape, inside: Point, outside: Point): Point | null {
    const d = { x: outside.x - inside.x, y: outside.y - inside.y };
    if (shape.type === "circle") {
        const rx = Math.abs(shape.radiusX) || 1, ry = Math.abs(shape.radiusY) || 1;
        const o = { x: (inside.x - shape.centerX) / rx, y: (inside.y - shape.centerY) / ry };
        const v = { x: d.x / rx, y: d.y / ry };
        const a = v.x * v.x + v.y * v.y, b = 2 * (o.x * v.x + o.y * v.y), c = o.x * o.x + o.y * o.y - 1;
        const root = b * b - 4 * a * c;
        if (!a || root < 0) return null;
        const t = (-b + Math.sqrt(root)) / (2 * a);
        return t >= 0 && t <= 1 ? { x: inside.x + d.x * t, y: inside.y + d.y * t } : null;
    }
    const corners = shape.type === "rect" || shape.type === "diamond" ? outline(shape) : null;
    if (!corners) return null;
    let best: number | null = null;
    corners.forEach((a, i) => {
        const b = corners[(i + 1) % corners.length]!;
        const edge = { x: b.x - a.x, y: b.y - a.y };
        const denominator = cross(d, edge);
        if (!denominator) return;
        const offset = { x: a.x - inside.x, y: a.y - inside.y };
        const t = cross(offset, edge) / denominator, u = cross(offset, d) / denominator;
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1 && (best === null || t > best)) best = t;
    });
    return best === null ? null : { x: inside.x + d.x * best, y: inside.y + d.y * best };
}

/** Rests a tip just outside a shape, on the line coming from `from`. */
function restOutside(shape: Shape, anchor: Point, from: Point): Point {
    const exit = exitPoint(shape, anchor, from);
    if (!exit) return anchor;
    const length = Math.hypot(from.x - exit.x, from.y - exit.y);
    if (length <= BIND_GAP) return exit;
    return { x: exit.x + ((from.x - exit.x) / length) * BIND_GAP, y: exit.y + ((from.y - exit.y) / length) * BIND_GAP };
}

/** The topmost box near a point that an arrow end could attach to. */
export function bindTarget(shapes: Shape[], point: Point, reach: number, skip?: Set<string>): Shape | null {
    let best: Shape | null = null;
    let bestArea = Infinity;
    for (const shape of shapes) {
        if (!isBox(shape) || skip?.has(shape.id) || !hitTest(shape, point, reach, true)) continue;
        const b = shapeBounds(shape);
        const area = (b.maxX - b.minX) * (b.maxY - b.minY);
        // boxes often sit inside a lane or an outline; the smallest is the one meant
        if (area < bestArea) { best = shape; bestArea = area; }
    }
    return best;
}

type End = "start" | "end";
const endPoint = (line: LinearShape, end: End): Point =>
    end === "start" ? { x: line.startX, y: line.startY } : { x: line.endX, y: line.endY };
const neighbour = (line: LinearShape, end: End): Point => {
    const points = linePoints(line);
    return end === "start" ? points[1]! : points[points.length - 2]!;
};
const withEnd = (line: LinearShape, end: End, p: Point): LinearShape =>
    end === "start" ? { ...line, startX: p.x, startY: p.y } : { ...line, endX: p.x, endY: p.y };

/** Attaches the named ends to whatever they are resting on, or lets them go. */
export function attachEnds(line: LinearShape, shapes: Shape[], reach: number, ends: End[] = ["start", "end"]): LinearShape {
    if (line.type !== "arrow") return line;
    let next: LinearShape = line;
    const targets = { start: undefined as Shape | undefined, end: undefined as Shape | undefined };
    for (const end of ends) {
        const target = bindTarget(shapes, endPoint(line, end), reach) ?? undefined;
        targets[end] = target;
        const key = end === "start" ? "startId" : "endId";
        next = { ...next };
        if (target) next[key] = target.id;
        else delete next[key];
    }
    // an arrow drawn wholly inside one box belongs to the drawing in it
    if (next.startId && next.startId === next.endId) {
        next = { ...next };
        delete next.startId;
        delete next.endId;
        return next;
    }
    for (const end of ends) {
        const target = targets[end];
        const tip = endPoint(next, end);
        if (target && hitTest(target, tip, 0, true)) next = withEnd(next, end, restOutside(target, tip, neighbour(next, end)));
    }
    return next;
}

/**
 * Moves an arrow's end along with the box it is attached to. The tip keeps its
 * place on the box, unless that would drag the line across the box, in which
 * case it moves round to the side now facing the other end.
 */
export function followBox(line: LinearShape, end: End, from: Bounds, box: Shape): LinearShape {
    const to = shapeBounds(box);
    const tip = mapPoint(endPoint(line, end), from, to);
    let next = withEnd(line, end, tip);
    const other = neighbour(next, end);
    const center = { x: (to.minX + to.maxX) / 2, y: (to.minY + to.maxY) / 2 };
    const toward = { x: tip.x + (other.x - tip.x) * 0.02, y: tip.y + (other.y - tip.y) * 0.02 };
    const enters = pointInBounds(toward, to, -1) || (exitPoint(box, center, other) !== null && crosses(box, tip, other));
    if (enters && !pointInBounds(other, to, 0)) next = withEnd(next, end, restOutside(box, center, other));
    return next;
}

function crosses(box: Shape, a: Point, b: Point) {
    // sampled rather than solved: this only has to notice a line through a box
    for (let t = 0.05; t < 1; t += 0.05) {
        const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        if (hitTest(box, p, -2, true)) return true;
    }
    return false;
}

/* ── knock-on edits ────────────────────────────────────────────────────── */

/**
 * Given shapes that just changed, works out what else has to change with them:
 * labels re-centre in their boxes and attached arrows follow.
 */
export function followers(all: Iterable<Shape>, before: Map<string, Shape>, changed: Map<string, Shape>, measure: Measure): Map<string, Shape> {
    const result = new Map(changed);
    const labels: TextShape[] = [];
    const lines: LinearShape[] = [];
    for (const shape of all) {
        if (changed.has(shape.id)) continue;
        if (shape.type === "text" && shape.containerId) labels.push(shape);
        else if (isLinear(shape) && (shape.startId || shape.endId)) lines.push(shape);
    }
    const refit = (label: TextShape, container: Shape) => {
        const fitted = fitLabel(container, label, measure);
        result.set(label.id, fitted.label);
        if (fitted.container !== container) result.set(container.id, fitted.container);
    };
    for (const label of labels) {
        const container = result.get(label.containerId!);
        if (container && !isLinear(container)) refit(label, container);
    }
    for (const original of lines) {
        let line = original;
        for (const end of ["start", "end"] as const) {
            const id = end === "start" ? original.startId : original.endId;
            const box = id ? result.get(id) : undefined;
            const old = id ? before.get(id) : undefined;
            if (box && old) line = followBox(line, end, shapeBounds(old), box);
        }
        if (line !== original) result.set(line.id, line);
    }
    // an arrow's own label rides at its middle, wherever that ended up
    for (const label of labels) {
        const line = result.get(label.containerId!);
        if (line && isLinear(line)) refit(label, line);
    }
    return result;
}

/* ── groups ────────────────────────────────────────────────────────────── */

export const topGroup = (shape: Shape) => shape.groups?.[shape.groups.length - 1];

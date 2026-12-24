import rough from "roughjs";
import type { Drawable, Options } from "roughjs/bin/core";
import { isClosed, linePoints, shapeBounds, translateShape } from "./geometry";
import { DEFAULT_STYLE, type Arrowhead, type LegacyShapeFields, type Point, type Shape, type ShapeStyle } from "./types";

/**
 * The outline of a shape as SVG path data, measured from its own top left
 * corner. The canvas and the SVG export both draw from this, so the two can
 * never disagree about what a stroke looks like.
 */
export type ShapePaths = {
    x: number;
    y: number;
    stroke: string;
    /** Flat colour behind the outline. */
    fill: string;
    /** Hatching, drawn with thin strokes of the fill colour. */
    hatch: string;
    /** Arrowheads. Kept apart because they stay solid on a dashed line. */
    heads: string;
    solidHeads: string;
};

const generator = rough.generator();

/** The wobble comes from the id, so a shape looks the same on every screen. */
function seedOf(id: string) {
    let hash = 7;
    for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
    return (hash & 0x7fffffff) || 1;
}

function options(shape: Shape, style: ShapeStyle, width: number, height: number, continuous: boolean): Options {
    let roughness = style.roughness ?? 0;
    // the same wobble that looks relaxed on a big box makes a tiny one illegible
    const longest = Math.max(width, height);
    if (longest < 20 || (Math.min(width, height) < 15 && !continuous)) roughness /= longest < 10 ? 3 : 2;
    const dashed = style.strokeStyle !== "solid";
    return {
        seed: seedOf(shape.id),
        roughness,
        strokeWidth: style.strokeWidth,
        // two passes of dashes never line up, so a dashed outline gets one
        disableMultiStroke: dashed,
        preserveVertices: continuous || roughness < 2,
        fillStyle: style.fillStyle ?? "solid",
        fillWeight: Math.max(0.5, style.strokeWidth / 2),
        hachureGap: Math.max(4, style.strokeWidth * 4),
        ...(style.fillColor !== "transparent" && { fill: "#000" })
    };
}

function split(drawable: Drawable) {
    const parts = { stroke: "", fill: "", hatch: "" };
    for (const set of drawable.sets) {
        const d = generator.opsToPath(set, 2);
        if (set.type === "path") parts.stroke += d;
        else if (set.type === "fillPath") parts.fill += d;
        else parts.hatch += d;
    }
    return parts;
}

export function cornerRadius(style: ShapeStyle, width: number, height: number) {
    return style.edges === "round" ? Math.min(32, Math.abs(width) / 4, Math.abs(height) / 4) : 0;
}

function boxPath(w: number, h: number, r: number) {
    return r
        ? `M${r} 0L${w - r} 0Q${w} 0 ${w} ${r}L${w} ${h - r}Q${w} ${h} ${w - r} ${h}L${r} ${h}Q0 ${h} 0 ${h - r}L0 ${r}Q0 0 ${r} 0Z`
        : `M0 0L${w} 0L${w} ${h}L0 ${h}Z`;
}

function diamondPath(w: number, h: number, rounded: boolean) {
    const cx = w / 2, cy = h / 2;
    if (!rounded) return `M${cx} 0L${w} ${cy}L${cx} ${h}L0 ${cy}Z`;
    const x = Math.min(cx / 4, 24), y = x * (h / (w || 1));
    return `M${cx + x} ${y}L${w - x} ${cy - y}Q${w} ${cy} ${w - x} ${cy + y}L${cx + x} ${h - y}Q${cx} ${h} ${cx - x} ${h - y}L${x} ${cy + y}Q0 ${cy} ${x} ${cy - y}L${cx - x} ${y}Q${cx} 0 ${cx + x} ${y}Z`;
}

function polyline(points: Point[], close = false) {
    return points.map((p, i) => `${i ? "L" : "M"}${p.x} ${p.y}`).join("") + (close ? "Z" : "");
}

/** A curve that passes through every point (Catmull–Rom, as cubic béziers). */
export function smoothPath(points: Point[]) {
    if (points.length < 3) return polyline(points);
    let d = `M${points[0]!.x} ${points[0]!.y}`;
    for (let i = 0; i < points.length - 1; i++) {
        const [p0, p1, p2, p3] = [points[i - 1] ?? points[i]!, points[i]!, points[i + 1]!, points[i + 2] ?? points[i + 1]!];
        d += `C${p1.x + (p2.x - p0.x) / 6} ${p1.y + (p2.y - p0.y) / 6} ${p2.x - (p3.x - p1.x) / 6} ${p2.y - (p3.y - p1.y) / 6} ${p2.x} ${p2.y}`;
    }
    return d;
}

/**
 * Smooths a freehand stroke by running a quadratic curve through the midpoint
 * of each pair of samples. Pointer samples are coarse enough that joining them
 * with straight segments makes every stroke look faceted.
 */
export function pencilPath(points: Point[]) {
    const first = points[0];
    if (!first) return "";
    let d = `M ${first.x} ${first.y}`;
    for (let i = 1; i < points.length - 1; i++) {
        const current = points[i]!, next = points[i + 1]!;
        d += ` Q ${current.x} ${current.y} ${(current.x + next.x) / 2} ${(current.y + next.y) / 2}`;
    }
    const last = points[points.length - 1]!;
    return points.length > 1 ? `${d} L ${last.x} ${last.y}` : d;
}

function headPath(kind: Arrowhead, tip: Point, from: Point, style: ShapeStyle) {
    if (kind === "none") return { open: "", solid: "" };
    const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
    const reach = Math.hypot(tip.x - from.x, tip.y - from.y);
    const sketched = (style.roughness ?? 0) > 0;
    // a short arrow should not be swallowed by its own head
    const length = Math.min(sketched ? 18 + style.strokeWidth * 3 : 18 + style.strokeWidth * 2, Math.max(6, reach * 0.4));
    const at = (turn: number, size = length) => ({ x: tip.x - size * Math.cos(angle + turn), y: tip.y - size * Math.sin(angle + turn) });
    const spread = sketched ? Math.PI / 8 : Math.PI / 7;
    if (kind === "dot") {
        const r = Math.max(3, length / 4);
        const c = at(0, r);
        return { open: "", solid: `M${c.x - r} ${c.y}A${r} ${r} 0 1 0 ${c.x + r} ${c.y}A${r} ${r} 0 1 0 ${c.x - r} ${c.y}Z` };
    }
    if (kind === "bar") {
        const a = at(Math.PI / 2, length / 2), b = at(-Math.PI / 2, length / 2);
        return { open: polyline([a, b]), solid: "" };
    }
    const a = at(-spread), b = at(spread);
    if (kind === "triangle") return { open: "", solid: polyline([tip, a, b], true) };
    return { open: polyline([a, tip, b]), solid: "" };
}

function build(shape: Shape): ShapePaths {
    const style = { ...DEFAULT_STYLE, ...shape.style };
    const legacy = shape as unknown as LegacyShapeFields;
    const sketched = (style.roughness ?? 0) > 0;
    const hatched = style.fillColor !== "transparent" && (style.fillStyle ?? "solid") !== "solid";
    const none = { stroke: "", fill: "", hatch: "", heads: "", solidHeads: "" };

    switch (shape.type) {
        case "rect":
        case "diamond": {
            const b = shapeBounds(shape);
            const w = b.maxX - b.minX, h = b.maxY - b.minY;
            const round = style.edges === "round";
            const d = shape.type === "rect" ? boxPath(w, h, cornerRadius(style, w, h)) : diamondPath(w, h, round && sketched);
            if (!sketched && !hatched) return { ...none, x: b.minX, y: b.minY, stroke: d, fill: d };
            const o = options(shape, style, w, h, round);
            const drawable = round ? generator.path(d, o)
                : shape.type === "rect" ? generator.rectangle(0, 0, w, h, o)
                    : generator.polygon([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]], o);
            return { ...none, x: b.minX, y: b.minY, ...split(drawable) };
        }
        case "circle": {
            const rx = Math.abs(shape.radiusX ?? legacy.radius ?? 0);
            const ry = Math.abs(shape.radiusY ?? legacy.radius ?? 0);
            const x = shape.centerX - rx, y = shape.centerY - ry;
            if (!sketched && !hatched) {
                const d = `M0 ${ry}A${rx} ${ry} 0 1 1 ${rx * 2} ${ry}A${rx} ${ry} 0 1 1 0 ${ry}Z`;
                return { ...none, x, y, stroke: d, fill: d };
            }
            return { ...none, x, y, ...split(generator.ellipse(rx, ry, rx * 2, ry * 2, { ...options(shape, style, rx * 2, ry * 2, false), curveFitting: 1 })) };
        }
        case "line":
        case "arrow": {
            const x = shape.startX, y = shape.startY;
            const points = linePoints(shape).map((p) => ({ x: p.x - x, y: p.y - y }));
            const curved = style.edges === "round" && points.length > 2;
            const closed = isClosed(shape);
            const b = shapeBounds(shape);
            let body = { stroke: "", fill: "", hatch: "" };
            if (sketched || (closed && hatched)) {
                const o = options(shape, style, b.maxX - b.minX, b.maxY - b.minY, true);
                if (!closed) delete o.fill;
                const pairs = points.map((p) => [p.x, p.y] as [number, number]);
                body = split(curved ? generator.curve(pairs, o) : closed ? generator.polygon(pairs, o) : generator.linearPath(pairs, o));
            } else {
                body.stroke = curved ? smoothPath(points) : polyline(points, closed);
                if (closed) body.fill = body.stroke;
            }
            const last = points.length - 1;
            const end = headPath(shape.endHead ?? (shape.type === "arrow" ? "arrow" : "none"), points[last]!, points[last - 1]!, style);
            const start = headPath(shape.startHead ?? "none", points[0]!, points[1]!, style);
            return { x, y, ...body, heads: end.open + start.open, solidHeads: end.solid + start.solid };
        }
        case "pencil": {
            let points = shape.points ?? [];
            if (!points.length && legacy.startX !== undefined) {
                points = [
                    { x: legacy.startX, y: legacy.startY ?? 0 },
                    { x: legacy.endX ?? 0, y: legacy.endY ?? 0 }
                ];
            }
            const origin = points[0] ?? { x: 0, y: 0 };
            if (points.length < 2) return { ...none, x: origin.x, y: origin.y };
            return { ...none, x: origin.x, y: origin.y, stroke: pencilPath(points.map((p) => ({ x: p.x - origin.x, y: p.y - origin.y }))) };
        }
        case "text":
            return { ...none, x: shape.x, y: shape.y };
    }
}

export type CompiledPaths = {
    x: number;
    y: number;
    stroke: Path2D | null;
    fill: Path2D | null;
    hatch: Path2D | null;
    heads: Path2D | null;
    solidHeads: Path2D | null;
};

const cache = new WeakMap<Shape, CompiledPaths>();
const coarseCache = new WeakMap<Shape, CompiledPaths>();

export const shapePaths = build;

function compile(paths: ShapePaths): CompiledPaths {
    const path = (d: string) => (d ? new Path2D(d) : null);
    return {
        x: paths.x, y: paths.y,
        stroke: path(paths.stroke), fill: path(paths.fill), hatch: path(paths.hatch),
        heads: path(paths.heads), solidHeads: path(paths.solidHeads)
    };
}

/**
 * The same paths ready for the canvas. Built once, then reused every frame.
 * `coarse` asks for clean lines instead of hand-drawn ones: from far enough
 * away the wobble is thinner than a pixel, and leaving it out is several times
 * less work on a board with everything in view.
 */
export function compiledPaths(shape: Shape, coarse = false): CompiledPaths {
    const plain = coarse && (shape.style?.roughness ?? 0) > 0 && (shape.style?.fillStyle ?? "solid") === "solid";
    const from = plain ? coarseCache : cache;
    let compiled = from.get(shape);
    if (!compiled) {
        compiled = compile(build(plain ? { ...shape, style: { ...shape.style!, roughness: 0 } } : shape));
        from.set(shape, compiled);
    }
    return compiled;
}

/**
 * Shifts a shape and hands its finished paths to the copy. Paths are measured
 * from the shape's own corner, so moving one never means redrawing it.
 */
export function moveShape<T extends Shape>(shape: T, dx: number, dy: number): T {
    const moved = translateShape(shape, dx, dy);
    for (const store of [cache, coarseCache]) {
        const compiled = store.get(shape);
        if (compiled) store.set(moved, { ...compiled, x: compiled.x + dx, y: compiled.y + dy });
    }
    return moved;
}

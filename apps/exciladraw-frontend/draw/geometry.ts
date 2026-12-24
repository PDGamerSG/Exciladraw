import type { Bounds, LinearShape, Point, Shape } from "./types";

export const LINE_HEIGHT = 1.25;

/** Every point of a line or arrow, ends included. */
export function linePoints(shape: LinearShape): Point[] {
    const start = { x: shape.startX, y: shape.startY };
    const end = { x: shape.endX, y: shape.endY };
    return shape.mid?.length ? [start, ...shape.mid, end] : [start, end];
}

export function isClosed(shape: LinearShape) {
    return (shape.mid?.length ?? 0) >= 2 && Math.hypot(shape.startX - shape.endX, shape.startY - shape.endY) < 1;
}

function boundsOfPoints(points: Point[]): Bounds {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of points) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
    }
    return { minX, minY, maxX, maxY };
}

function measureBounds(shape: Shape): Bounds {
    switch (shape.type) {
        case "rect":
        case "diamond": {
            const minX = Math.min(shape.x, shape.x + shape.width);
            const minY = Math.min(shape.y, shape.y + shape.height);
            return {
                minX,
                minY,
                maxX: minX + Math.abs(shape.width),
                maxY: minY + Math.abs(shape.height)
            };
        }
        case "circle":
            return {
                minX: shape.centerX - Math.abs(shape.radiusX),
                minY: shape.centerY - Math.abs(shape.radiusY),
                maxX: shape.centerX + Math.abs(shape.radiusX),
                maxY: shape.centerY + Math.abs(shape.radiusY)
            };
        case "line":
        case "arrow":
            return boundsOfPoints(linePoints(shape));
        case "text": {
            const lines = shape.text.split("\n");
            // text set before widths were stored falls back to a rough guess,
            // which is close enough for hit testing a click on a label
            const width = shape.width
                ?? Math.max(...lines.map((line) => line.length), 0) * shape.fontSize * 0.55;
            return {
                minX: shape.x,
                minY: shape.y,
                maxX: shape.x + width,
                maxY: shape.y + lines.length * shape.fontSize * (shape.lineHeight ?? LINE_HEIGHT)
            };
        }
        case "pencil":
            return boundsOfPoints(shape.points);
    }
}

// shapes are immutable, so a box measured once stays right for as long as the
// object lives; panning a large board would otherwise re-measure every stroke
const boundsCache = new WeakMap<Shape, Bounds>();

/** The axis-aligned box a shape occupies, ignoring stroke width. */
export function shapeBounds(shape: Shape): Bounds {
    let bounds = boundsCache.get(shape);
    if (!bounds) {
        bounds = measureBounds(shape);
        boundsCache.set(shape, bounds);
    }
    return bounds;
}

export function boundsOf(shapes: Iterable<Shape>): Bounds | null {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const shape of shapes) {
        const b = shapeBounds(shape);
        if (b.minX < minX) minX = b.minX;
        if (b.minY < minY) minY = b.minY;
        if (b.maxX > maxX) maxX = b.maxX;
        if (b.maxY > maxY) maxY = b.maxY;
    }
    if (!Number.isFinite(minX)) return null;
    return { minX, minY, maxX, maxY };
}

export function boundsIntersect(a: Bounds, b: Bounds) {
    return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

export function pointInBounds(p: Point, b: Bounds, pad: number) {
    return p.x >= b.minX - pad && p.x <= b.maxX + pad
        && p.y >= b.minY - pad && p.y <= b.maxY + pad;
}

/** Distance from a point to the segment ab, used for every line-ish hit test. */
export function distanceToSegment(p: Point, a: Point, b: Point) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    if (lengthSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
    let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function nearPolyline(p: Point, points: Point[], tolerance: number, close = false) {
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]!;
        const b = points[i]!;
        if (distanceToSegment(p, a, b) <= tolerance) return true;
    }
    if (close && points.length > 2) {
        return distanceToSegment(p, points[points.length - 1]!, points[0]!) <= tolerance;
    }
    return false;
}

/** The corners of a box or diamond's outline, clockwise. */
export function outline(shape: Extract<Shape, { type: "rect" | "diamond" }>): Point[] {
    const b = shapeBounds(shape);
    if (shape.type === "rect") {
        return [
            { x: b.minX, y: b.minY },
            { x: b.maxX, y: b.minY },
            { x: b.maxX, y: b.maxY },
            { x: b.minX, y: b.maxY }
        ];
    }
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    return [
        { x: cx, y: b.minY },
        { x: b.maxX, y: cy },
        { x: cx, y: b.maxY },
        { x: b.minX, y: cy }
    ];
}

/**
 * Whether a click lands on a shape. Outlined shapes are only hit near their
 * edge — clicking the hollow middle of a big rectangle should select whatever
 * is behind it, the way every other drawing tool behaves — while a filled
 * shape is hit anywhere inside it. `solid` treats a hollow shape as filled,
 * which is how a box carrying a label is picked up.
 */
export function hitTest(shape: Shape, point: Point, tolerance: number, solid = false): boolean {
    const bounds = shapeBounds(shape);
    if (!pointInBounds(point, bounds, tolerance)) return false;
    const filled = solid || (shape.style !== undefined && shape.style.fillColor !== "transparent");

    switch (shape.type) {
        case "rect":
            return filled || nearPolyline(point, outline(shape), tolerance, true);
        case "diamond": {
            if (filled) {
                const cx = (bounds.minX + bounds.maxX) / 2;
                const cy = (bounds.minY + bounds.maxY) / 2;
                const rx = (bounds.maxX - bounds.minX) / 2 + tolerance;
                const ry = (bounds.maxY - bounds.minY) / 2 + tolerance;
                if (rx <= 0 || ry <= 0) return false;
                return Math.abs(point.x - cx) / rx + Math.abs(point.y - cy) / ry <= 1;
            }
            return nearPolyline(point, outline(shape), tolerance, true);
        }
        case "circle": {
            const rx = Math.abs(shape.radiusX);
            const ry = Math.abs(shape.radiusY);
            if (rx === 0 || ry === 0) return true;
            const d = Math.hypot((point.x - shape.centerX) / rx, (point.y - shape.centerY) / ry);
            if (filled) return d <= 1 + tolerance / Math.min(rx, ry);
            return Math.abs(d - 1) <= tolerance / Math.min(rx, ry);
        }
        case "line":
        case "arrow":
            return nearPolyline(point, linePoints(shape), tolerance);
        case "text":
            return true;
        case "pencil":
            return nearPolyline(point, shape.points, tolerance);
    }
}

/** A copy of the shape shifted by (dx, dy). Shapes are treated as immutable. */
export function translateShape<T extends Shape>(shape: T, dx: number, dy: number): T;
export function translateShape(shape: Shape, dx: number, dy: number): Shape {
    const move = (p: Point) => ({ x: p.x + dx, y: p.y + dy });
    switch (shape.type) {
        case "rect":
        case "diamond":
        case "text":
            return { ...shape, x: shape.x + dx, y: shape.y + dy };
        case "circle":
            return { ...shape, centerX: shape.centerX + dx, centerY: shape.centerY + dy };
        case "line":
        case "arrow":
            return {
                ...shape,
                startX: shape.startX + dx,
                startY: shape.startY + dy,
                endX: shape.endX + dx,
                endY: shape.endY + dy,
                ...(shape.mid && { mid: shape.mid.map(move) })
            };
        case "pencil":
            return { ...shape, points: shape.points.map(move) };
    }
}

/** Carries a point from its place in one box to the same place in another. */
export function mapPoint(p: Point, from: Bounds, to: Bounds): Point {
    const width = from.maxX - from.minX;
    const height = from.maxY - from.minY;
    return {
        x: width ? to.minX + ((p.x - from.minX) / width) * (to.maxX - to.minX) : p.x + to.minX - from.minX,
        y: height ? to.minY + ((p.y - from.minY) / height) * (to.maxY - to.minY) : p.y + to.minY - from.minY
    };
}

/** A copy of the shape stretched the way `from` was stretched into `to`. */
export function resizeShape(shape: Shape, from: Bounds, to: Bounds): Shape {
    const map = (p: Point) => mapPoint(p, from, to);
    switch (shape.type) {
        case "rect":
        case "diamond": {
            const b = shapeBounds(shape);
            const a = map({ x: b.minX, y: b.minY });
            const c = map({ x: b.maxX, y: b.maxY });
            return { ...shape, x: Math.min(a.x, c.x), y: Math.min(a.y, c.y), width: Math.abs(c.x - a.x), height: Math.abs(c.y - a.y) };
        }
        case "circle": {
            const b = shapeBounds(shape);
            const a = map({ x: b.minX, y: b.minY });
            const c = map({ x: b.maxX, y: b.maxY });
            return {
                ...shape, centerX: (a.x + c.x) / 2, centerY: (a.y + c.y) / 2,
                radiusX: Math.abs(c.x - a.x) / 2, radiusY: Math.abs(c.y - a.y) / 2
            };
        }
        case "line":
        case "arrow": {
            const start = map({ x: shape.startX, y: shape.startY });
            const end = map({ x: shape.endX, y: shape.endY });
            return {
                ...shape, startX: start.x, startY: start.y, endX: end.x, endY: end.y,
                ...(shape.mid && { mid: shape.mid.map(map) })
            };
        }
        case "text": {
            const b = shapeBounds(shape);
            const height = from.maxY - from.minY;
            const scale = Math.max(0.05, height ? Math.abs((to.maxY - to.minY) / height) : 1);
            const at = map({ x: b.minX, y: b.minY });
            const far = map({ x: b.maxX, y: b.maxY });
            return {
                ...shape, x: Math.min(at.x, far.x), y: Math.min(at.y, far.y),
                fontSize: shape.fontSize * scale, width: (b.maxX - b.minX) * scale
            };
        }
        case "pencil":
            return { ...shape, points: shape.points.map(map) };
    }
}

import { boundsOf, isClosed, linePoints, shapeBounds } from "./geometry";
import { DEFAULT_STYLE, newShapeId, type Arrowhead, type Bounds, type Point, type Shape, type ShapeStyle, type TextFont } from "./types";

/* Reading and writing Excalidraw's own format, both the `.excalidraw` file and
   what it puts on the clipboard, so drawings move between the two freely. */

type Element = Record<string, unknown> & { id: string; type: string };

export type ExcalidrawScene = { type: "excalidraw" | "excalidraw/clipboard"; elements: unknown[] };

export function isExcalidraw(data: unknown): data is ExcalidrawScene {
    if (!data || typeof data !== "object") return false;
    const { type, elements } = data as Record<string, unknown>;
    return (type === "excalidraw" || type === "excalidraw/clipboard") && Array.isArray(elements);
}

const number = (value: unknown, fallback = 0) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
const color = (value: unknown) => (typeof value === "string" && /^#[0-9a-f]{3,8}$/i.test(value) ? value : "transparent");
const id = (value: unknown) => (typeof value === "string" && value.length > 0 && value.length <= 64 ? value : undefined);

// Excalidraw's font ids: Virgil and Excalifont are the handwritten ones
const FONTS: Record<number, TextFont> = { 1: "hand", 5: "hand", 7: "hand", 3: "mono", 8: "mono" };

function styleOf(e: Element): ShapeStyle {
    const fill = e.fillStyle === "hachure" || e.fillStyle === "zigzag" ? "hachure" : e.fillStyle === "cross-hatch" ? "cross-hatch" : "solid";
    return {
        strokeColor: color(e.strokeColor),
        fillColor: color(e.backgroundColor),
        strokeWidth: Math.min(64, Math.max(0, number(e.strokeWidth, 1))),
        strokeStyle: e.strokeStyle === "dashed" || e.strokeStyle === "dotted" ? e.strokeStyle : "solid",
        edges: e.roundness || e.strokeSharpness === "round" ? "round" : "sharp",
        opacity: Math.min(100, Math.max(0, number(e.opacity, 100))),
        roughness: Math.min(3, Math.max(0, number(e.roughness, 1))),
        fillStyle: fill,
        paperInk: "both"
    };
}

function headOf(value: unknown): Arrowhead {
    if (value === null || value === undefined) return "none";
    const kind = String(value);
    if (kind.startsWith("triangle") || kind.startsWith("diamond")) return "triangle";
    if (kind === "dot" || kind.startsWith("circle")) return "dot";
    return kind === "bar" ? "bar" : "arrow";
}

function pointsOf(e: Element): Point[] {
    if (!Array.isArray(e.points)) return [];
    const x = number(e.x), y = number(e.y);
    return e.points.flatMap((p) => (Array.isArray(p) ? [{ x: x + number(p[0]), y: y + number(p[1]) }] : []));
}

/** Converts a scene, reporting how many elements have no equivalent here. */
export function fromExcalidraw(scene: ExcalidrawScene): { shapes: Shape[]; skipped: number } {
    const shapes: Shape[] = [];
    let skipped = 0;
    const live = scene.elements.filter((e): e is Element =>
        !!e && typeof e === "object" && typeof (e as Element).type === "string" && !(e as Element).isDeleted);
    const present = new Set(live.map((e) => e.id));
    const linked = (value: unknown) => {
        const target = id(value);
        return target && present.has(target) ? target : undefined;
    };

    for (const e of live) {
        const groups = Array.isArray(e.groupIds) ? e.groupIds.flatMap((g) => id(g) ?? []).slice(0, 16) : [];
        const base = { id: id(e.id) ?? newShapeId(), style: styleOf(e), ...(groups.length && { groups }) };
        const x = number(e.x), y = number(e.y), width = number(e.width), height = number(e.height);
        switch (e.type) {
            case "rectangle":
                shapes.push({ type: "rect", ...base, x, y, width, height });
                break;
            case "diamond":
                shapes.push({ type: "diamond", ...base, x, y, width, height });
                break;
            case "ellipse":
                shapes.push({ type: "circle", ...base, centerX: x + width / 2, centerY: y + height / 2, radiusX: Math.abs(width / 2), radiusY: Math.abs(height / 2) });
                break;
            case "line":
            case "arrow": {
                const points = pointsOf(e);
                const start = points[0], end = points[points.length - 1];
                if (!start || !end || points.length < 2) { skipped++; break; }
                const startId = linked((e.startBinding as { elementId?: unknown } | null)?.elementId);
                const endId = linked((e.endBinding as { elementId?: unknown } | null)?.elementId);
                const mid = points.slice(1, -1).slice(0, 1000);
                shapes.push({
                    type: e.type, ...base,
                    startX: start.x, startY: start.y, endX: end.x, endY: end.y,
                    ...(mid.length && { mid }),
                    startHead: headOf(e.startArrowhead), endHead: headOf(e.endArrowhead),
                    ...(startId && { startId }), ...(endId && { endId })
                });
                break;
            }
            case "freedraw": {
                const points = pointsOf(e).slice(0, 5000);
                if (points.length < 2) { skipped++; break; }
                shapes.push({ type: "pencil", ...base, points });
                break;
            }
            case "text": {
                if (typeof e.text !== "string" || !e.text) break;
                const containerId = linked(e.containerId);
                const raw = typeof e.originalText === "string" ? e.originalText.slice(0, 5000) : undefined;
                shapes.push({
                    type: "text", ...base, x, y, width,
                    text: e.text.slice(0, 5000), fontSize: Math.max(1, number(e.fontSize, 20)),
                    font: FONTS[number(e.fontFamily)] ?? "sans",
                    align: e.textAlign === "center" || e.textAlign === "right" ? e.textAlign : "left",
                    lineHeight: Math.min(4, Math.max(0.5, number(e.lineHeight, 1.25))),
                    ...(containerId && { containerId, ...(raw && { raw }) })
                });
                break;
            }
            default:
                skipped++;
        }
    }
    return { shapes, skipped };
}

/** The reverse trip, for opening a board in Excalidraw. */
export function toExcalidraw(shapes: Shape[]) {
    const attached = new Map<string, { id: string; type: string }[]>();
    const attach = (target: string | undefined, entry: { id: string; type: string }) => {
        if (target) attached.set(target, [...(attached.get(target) ?? []), entry]);
    };
    for (const shape of shapes) {
        if (shape.type === "text") attach(shape.containerId, { id: shape.id, type: "text" });
        if (shape.type === "arrow") {
            attach(shape.startId, { id: shape.id, type: "arrow" });
            attach(shape.endId, { id: shape.id, type: "arrow" });
        }
    }

    const elements = shapes.map((shape, index) => {
        const style = { ...DEFAULT_STYLE, ...shape.style };
        const b = shapeBounds(shape);
        const base = {
            id: shape.id, x: b.minX, y: b.minY, width: b.maxX - b.minX, height: b.maxY - b.minY, angle: 0,
            // the board's default chalk is invisible on Excalidraw's white page
            strokeColor: /^#e3e[37](e8|f0)$/i.test(style.strokeColor) ? "#1e1e1e" : style.strokeColor,
            backgroundColor: style.fillColor, fillStyle: style.fillStyle ?? "solid",
            strokeWidth: style.strokeWidth, strokeStyle: style.strokeStyle, roughness: style.roughness ?? 0,
            opacity: style.opacity, groupIds: shape.groups ?? [], frameId: null,
            roundness: style.edges === "round" ? { type: shape.type === "rect" ? 3 : 2 } : null,
            seed: index + 1, version: 1, versionNonce: index + 1, isDeleted: false,
            boundElements: attached.get(shape.id) ?? [], updated: 1, link: null, locked: false
        };
        switch (shape.type) {
            case "rect": return { ...base, type: "rectangle" };
            case "diamond": return { ...base, type: "diamond" };
            case "circle": return { ...base, type: "ellipse" };
            case "text":
                return {
                    ...base, type: "text", text: shape.text, originalText: shape.raw ?? shape.text, fontSize: shape.fontSize,
                    fontFamily: shape.font === "hand" ? 5 : shape.font === "mono" ? 8 : 6, textAlign: shape.align ?? "left",
                    verticalAlign: shape.containerId ? "middle" : "top", containerId: shape.containerId ?? null,
                    lineHeight: shape.lineHeight ?? 1.25, autoResize: true
                };
            case "pencil": {
                const origin = shape.points[0]!;
                return { ...base, x: origin.x, y: origin.y, type: "freedraw", points: shape.points.map((p) => [p.x - origin.x, p.y - origin.y]), pressures: [], simulatePressure: true };
            }
            case "line":
            case "arrow": {
                const bind = (target?: string) => (target ? { elementId: target, focus: 0, gap: 5 } : null);
                const head = (kind: Arrowhead) => (kind === "none" ? null : kind);
                return {
                    ...base, x: shape.startX, y: shape.startY, type: shape.type,
                    points: linePoints(shape).map((p) => [p.x - shape.startX, p.y - shape.startY]),
                    startBinding: bind(shape.startId), endBinding: bind(shape.endId),
                    startArrowhead: head(shape.startHead ?? "none"),
                    endArrowhead: head(shape.endHead ?? (shape.type === "arrow" ? "arrow" : "none")),
                    lastCommittedPoint: null, elbowed: false, ...(shape.type === "line" && { polygon: isClosed(shape) })
                };
            }
        }
    });
    return { type: "excalidraw", version: 2, source: "exciladraw", elements, appState: { viewBackgroundColor: "#ffffff", gridSize: 20 }, files: {} };
}

/* ── splitting a crowded canvas ────────────────────────────────────────── */

const near = (a: Bounds, b: Bounds, gap: number) =>
    a.minX - gap <= b.maxX && a.maxX + gap >= b.minX && a.minY - gap <= b.maxY && a.maxY + gap >= b.minY;

/**
 * Separates one long canvas into the diagrams people actually drew on it.
 * Shapes closer than `gap`, or tied together by an arrow, label or group,
 * belong to the same diagram.
 */
export function splitDiagrams(shapes: Shape[], gap = 120): Shape[][] {
    const parent = shapes.map((_, i) => i);
    const find = (i: number): number => {
        while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]!; }
        return i;
    };
    const join = (a: number, b: number) => { parent[find(a)] = find(b); };

    const index = new Map(shapes.map((shape, i) => [shape.id, i]));
    const groups = new Map<string, number>();
    shapes.forEach((shape, i) => {
        const links = shape.type === "text" ? [shape.containerId] : shape.type === "arrow" || shape.type === "line" ? [shape.startId, shape.endId] : [];
        for (const link of links) {
            const target = link ? index.get(link) : undefined;
            if (target !== undefined) join(i, target);
        }
        for (const group of shape.groups ?? []) {
            const first = groups.get(group);
            if (first === undefined) groups.set(group, i); else join(i, first);
        }
    });

    const order = shapes.map((shape, i) => ({ i, b: shapeBounds(shape) })).sort((a, b) => a.b.minX - b.b.minX);
    order.forEach((a, n) => {
        for (let m = n + 1; m < order.length && order[m]!.b.minX <= a.b.maxX + gap; m++) {
            if (near(a.b, order[m]!.b, gap)) join(a.i, order[m]!.i);
        }
    });

    const clusters = new Map<number, Shape[]>();
    shapes.forEach((shape, i) => {
        const root = find(i);
        const cluster = clusters.get(root);
        if (cluster) cluster.push(shape); else clusters.set(root, [shape]);
    });
    return [...clusters.values()].flatMap(unstack);
}

/**
 * Pulls apart diagrams that were pasted on top of one another. A paste keeps
 * its shapes together in drawing order, headed by its title, so a pile is cut
 * at each title, but only when nothing links one part to the next.
 */
function unstack(shapes: Shape[]): Shape[][] {
    const sizes = shapes.map((shape) => (shape.type === "text" && !shape.containerId ? shape.fontSize : 0));
    const largest = Math.max(...sizes);
    const starts = sizes.flatMap((size, i) => (size === largest ? [i] : []));
    if (largest < 28 || starts.length < 2 || starts[0] !== 0) return [shapes];

    const parts = starts.map((start, i) => shapes.slice(start, starts[i + 1]));
    const boxes = parts.map((part) => boundsOf(part)!);
    const piled = parts.every((part, i) => part.length > 5 && boxes.some((box, j) => j !== i && near(boxes[i]!, box, 0)));
    const partOf = new Map(parts.flatMap((part, i) => part.map((shape) => [shape.id, i] as const)));
    const separate = parts.every((part, i) => part.every((shape) => {
        const links = shape.type === "text" ? [shape.containerId] : shape.type === "arrow" ? [shape.startId, shape.endId] : [];
        return links.every((link) => !link || partOf.get(link) === undefined || partOf.get(link) === i);
    }));
    return piled && separate ? parts : [shapes];
}

/** The heading of a diagram: its biggest text, highest first. */
export function titleOf(shapes: Shape[]): string {
    const texts = shapes.flatMap((s) => (s.type === "text" && /[\p{L}\p{N}]/u.test(s.text) ? [s] : []))
        .sort((a, b) => b.fontSize - a.fontSize || a.y - b.y);
    return texts[0]?.text.replace(/\s+/g, " ").trim().slice(0, 80) ?? "";
}

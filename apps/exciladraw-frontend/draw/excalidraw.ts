import { boundsOf, shapeBounds } from "./geometry";
import type { Bounds, Shape } from "./types";

// the format itself is shared with the server, which takes and returns it too
export { fromExcalidraw, isExcalidraw, toExcalidraw, type ExcalidrawScene } from "@repo/common/excalidraw";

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

/**
 * Diagrams as text. Reads the flowchart part of Mermaid, lays it out, and turns
 * it into ordinary editable shapes; and reads a drawing back as the same text.
 * The board uses it for "Diagram from text", and agents use it to draw without
 * working out a single coordinate.
 */
import dagre from "@dagrejs/dagre";
import type { Shape, ShapeStyle } from "./types";

type TextShape = Extract<Shape, { type: "text" }>;
type ArrowShape = Extract<Shape, { type: "arrow" }>;
type BoxShape = Extract<Shape, { type: "rect" | "diamond" | "circle" }>;
type Point = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };

export type DiagramNode = { id: string; text: string; shape: "rect" | "round" | "diamond" | "circle"; dashed?: boolean; group?: string };
export type DiagramEdge = { from: string; to: string; label?: string; dashed?: boolean; thick?: boolean; startHead?: boolean; endHead?: boolean };
export type DiagramGroup = { id: string; title: string; parent?: string };
export type Diagram = { title?: string; direction: "LR" | "RL" | "TB" | "BT"; nodes: DiagramNode[]; edges: DiagramEdge[]; groups: DiagramGroup[] };

export const MAX_DIAGRAM_NODES = 400;
const MAX_TEXT = 100_000;

/** The problem is always the reader's to fix, so it names the line it is on. */
export class DiagramError extends Error {}

/* ── reading text ──────────────────────────────────────────────────────── */

const ID = /^[\p{L}\p{N}_]+(?:[.-][\p{L}\p{N}_]+)*/u;

// longest opener first, or "((" would be taken for "("
const BRACKETS: [string, string, DiagramNode["shape"]][] = [
    ["(((", ")))", "circle"], ["((", "))", "circle"], ["([", "])", "round"], ["[[", "]]", "rect"], ["[(", ")]", "round"],
    ["{{", "}}", "diamond"], ["[/", "/]", "rect"], ["[\\", "\\]", "rect"], ["{", "}", "diamond"], ["[", "]", "rect"], ["(", ")", "round"], [">", "]", "rect"]
];

const LINK_WITH_TEXT = /^(<)?(--|==|-\.)\s+(.+?)\s+(-{2,}>?|={2,}>?|\.+->?)/;
const LINK = /^(<|[ox](?=[-=]))?(-{2,}|={2,}|-\.+-|-)(>|[ox](?=\s))?/;
const IGNORED = /^(style|classDef|class|linkStyle|click|direction|accTitle|accDescr)\b/;

function clean(text: string) {
    return text.trim().replace(/^"([\s\S]*)"$/, "$1").replace(/^`([\s\S]*)`$/, "$1")
        .replace(/<br\s*\/?>/gi, "\n").replace(/\\n/g, "\n").replace(/&quot;|#quot;/g, '"').replace(/&amp;/g, "&").trim();
}

export function parseDiagram(source: string): Diagram {
    if (source.length > MAX_TEXT) throw new DiagramError("This text is too long for one diagram. Split it into smaller ones.");
    const diagram: Diagram = { direction: "TB", nodes: [], edges: [], groups: [] };
    const nodes = new Map<string, DiagramNode>();
    const open: DiagramGroup[] = [];
    let lines = source.replace(/\r\n?/g, "\n").split("\n");

    // a pasted code block still has its fence round it
    const fence = lines.findIndex((line) => /^\s*```/.test(line));
    if (fence >= 0) {
        const end = lines.findIndex((line, i) => i > fence && /^\s*```/.test(line));
        lines = lines.map((line, i) => (i > fence && (end < 0 || i < end) ? line : ""));
    }

    let frontmatter = false;
    let started = false;
    lines.forEach((raw, index) => {
        const fail = (message: string): never => { throw new DiagramError(`Line ${index + 1}: ${message}`); };
        const line = raw.trim();
        if (!line) return;
        if (line === "---" && (frontmatter || !started)) { frontmatter = !frontmatter; started = true; return; }
        const title = /^(?:%%\s*)?title:\s*(.+)$/i.exec(line);
        if (title && (frontmatter || line.startsWith("%%") || !diagram.nodes.length)) { diagram.title = clean(title[1]!); return; }
        if (frontmatter || line.startsWith("%%")) return;
        started = true;

        const header = /^(?:flowchart|graph)(?:-elk)?(?:\s+(TB|TD|BT|LR|RL))?\s*;?$/i.exec(line);
        if (header) { diagram.direction = (header[1]?.toUpperCase().replace("TD", "TB") ?? "TB") as Diagram["direction"]; return; }
        if (/^(sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|pie|journey|mindmap|timeline|gitGraph)/.test(line)) {
            fail(`only flowcharts can be drawn, not ${line.split(/\s/)[0]}. Start with "flowchart LR".`);
        }
        if (IGNORED.test(line)) return;

        const group = /^subgraph\s+(.+)$/.exec(line);
        if (group) {
            const named = /^([^\s[]+)\s*\[(.+)\]$/.exec(group[1]!.trim());
            const id = named ? named[1]! : clean(group[1]!);
            const entry: DiagramGroup = { id, title: clean(named ? named[2]! : group[1]!), ...(open.length && { parent: open[open.length - 1]!.id }) };
            diagram.groups.push(entry);
            open.push(entry);
            return;
        }
        if (/^end;?$/.test(line)) { if (!open.pop()) fail('"end" without a "subgraph".'); return; }

        let rest = line.replace(/;$/, "");
        const readNode = (): string => {
            const id = ID.exec(rest)?.[0];
            if (!id) return fail(`expected a box name at "${rest.slice(0, 30)}". Write it like  api[API server].`);
            rest = rest.slice(id.length);
            let node = nodes.get(id);
            const isGroup = !node && diagram.groups.some((g) => g.id === id);
            if (!node && !isGroup) {
                if (nodes.size >= MAX_DIAGRAM_NODES) fail(`more than ${MAX_DIAGRAM_NODES} boxes. Split this into smaller diagrams.`);
                node = { id, text: id, shape: "rect" };
                nodes.set(id, node);
                diagram.nodes.push(node);
            }
            if (node && open.length && !node.group) node.group = open[open.length - 1]!.id;
            const bracket = BRACKETS.find(([start]) => rest.startsWith(start));
            if (bracket && node) {
                const [start, close, shape] = bracket;
                // a quoted label may contain the closing bracket
                const quoted = new RegExp(`^\\s*"[^"]*"\\s*`).exec(rest.slice(start.length));
                const end = rest.indexOf(close, start.length + (quoted?.[0].length ?? 0));
                if (end < 0) fail(`"${start}" is never closed. Add "${close}" after the label.`);
                node.text = clean(rest.slice(start.length, end)) || id;
                node.shape = shape;
                rest = rest.slice(end + close.length);
            }
            const style = /^:::(\w+)/.exec(rest);
            if (style) {
                if (node && /dash|planned|optional/i.test(style[1]!)) node.dashed = true;
                rest = rest.slice(style[0].length);
            }
            rest = rest.trimStart();
            return id;
        };
        const readNodes = () => {
            const ids = [readNode()];
            while (rest.startsWith("&")) { rest = rest.slice(1).trimStart(); ids.push(readNode()); }
            return ids;
        };

        let from = readNodes();
        while (rest) {
            let label = "", startMark = "", body = "", endMark = "";
            const wordy = LINK_WITH_TEXT.exec(rest);
            const plain = wordy ? null : LINK.exec(rest);
            if (wordy) {
                [, startMark = "", body = "", label = ""] = wordy;
                endMark = wordy[4]!.endsWith(">") ? ">" : "";
                rest = rest.slice(wordy[0].length);
            } else if (plain && (plain[2] !== "-" || plain[3] === ">")) {
                [, startMark = "", body = "", endMark = ""] = plain;
                rest = rest.slice(plain[0].length);
                const piped = /^\s*\|([^|]*)\|/.exec(rest);
                if (piped) { label = piped[1]!; rest = rest.slice(piped[0].length); }
            } else {
                fail(`expected an arrow such as --> at "${rest.slice(0, 30)}".`);
            }
            rest = rest.trimStart();
            if (!rest) fail("this arrow points at nothing. Name a box after it.");
            const to = readNodes();
            for (const a of from) {
                for (const b of to) {
                    diagram.edges.push({
                        from: a, to: b, ...(clean(label) && { label: clean(label) }),
                        ...(body.includes(".") && { dashed: true }), ...(body.startsWith("==") && { thick: true }),
                        startHead: startMark === "<", endHead: endMark !== ""
                    });
                }
            }
            from = to;
        }
    });
    if (open.length) throw new DiagramError(`The group "${open[open.length - 1]!.title}" is never closed. Add a line saying "end".`);
    if (!diagram.nodes.length) throw new DiagramError('There is nothing to draw yet. Try:  flowchart LR\n  a[Start] --> b[Finish]');
    return diagram;
}

/* ── measuring ─────────────────────────────────────────────────────────── */

// Excalifont's advance widths for the printable ASCII range, in fiftieths of
// the font size. The server has no canvas to measure with
const WIDTHS = "0k0g0j13101a100b0m0k0q0s0d0l0e0s0x0l0z0u0t0v0w0s0w0v0d0f0s0s0s0n150y120v130z0x130t0r0s0v0r120w120z12110v17110u130v0s160o0t0p0q0y0u0t0s0p0u0r0p0s0s0c0g0r0b0x0q0u0r0r0l0r0s0r0q0z0u0r0t0p0f0r0x";
const LINE = 1.25;

export function textWidth(text: string, fontSize: number) {
    let widest = 0;
    for (const line of text.split("\n")) {
        let width = 0;
        for (const char of line) {
            const at = (char.codePointAt(0)! - 32) * 2;
            width += at >= 0 && at < WIDTHS.length ? parseInt(WIDTHS.slice(at, at + 2), 36) / 50 : 0.8;
        }
        widest = Math.max(widest, width);
    }
    return widest * fontSize;
}

function wrap(text: string, max: number, fontSize: number) {
    return text.split("\n").map((paragraph) => {
        const lines: string[] = [];
        let line = "";
        for (const word of paragraph.split(" ")) {
            const attempt = line ? `${line} ${word}` : word;
            if (line && textWidth(attempt, fontSize) > max) { lines.push(line); line = word; } else line = attempt;
        }
        return [...lines, line].join("\n");
    }).join("\n");
}

/* ── drawing ───────────────────────────────────────────────────────────── */

const FONT = 20;
const GAP = 6;
const PEN: ShapeStyle = { strokeColor: "#e3e7f0", fillColor: "transparent", strokeWidth: 2, strokeStyle: "solid", edges: "round", opacity: 100, roughness: 1, fillStyle: "solid" };

const centre = (b: Box): Point => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

export function boxOf(shape: BoxShape): Box {
    if (shape.type === "circle") {
        return { x: shape.centerX - Math.abs(shape.radiusX), y: shape.centerY - Math.abs(shape.radiusY), width: Math.abs(shape.radiusX) * 2, height: Math.abs(shape.radiusY) * 2 };
    }
    return { x: Math.min(shape.x, shape.x + shape.width), y: Math.min(shape.y, shape.y + shape.height), width: Math.abs(shape.width), height: Math.abs(shape.height) };
}

/** Where a line from the middle of a box towards a point leaves its outline. */
function edgePoint(box: Box, kind: BoxShape["type"], toward: Point, gap = GAP): Point {
    const c = centre(box);
    const dx = toward.x - c.x, dy = toward.y - c.y;
    const length = Math.hypot(dx, dy);
    if (!length) return c;
    const rx = box.width / 2 || 1, ry = box.height / 2 || 1;
    const t = kind === "circle" ? 1 / Math.hypot(dx / rx, dy / ry)
        : kind === "diamond" ? 1 / (Math.abs(dx) / rx + Math.abs(dy) / ry)
            : Math.min(dx ? rx / Math.abs(dx) : Infinity, dy ? ry / Math.abs(dy) : Infinity);
    const reach = Math.min(1, t + gap / length);
    return { x: c.x + dx * reach, y: c.y + dy * reach };
}

function label(id: string, text: string, at: Point, fontSize: number, extra: Partial<TextShape> = {}): TextShape {
    const width = textWidth(text, fontSize);
    return {
        type: "text", id, text, fontSize, font: "hand", align: "center", lineHeight: LINE, width,
        x: at.x - width / 2, y: at.y - (text.split("\n").length * fontSize * LINE) / 2, style: { ...PEN, edges: "sharp" }, ...extra
    };
}

const newId = () => globalThis.crypto.randomUUID();

/** Lays a parsed diagram out and draws it, starting from the origin. */
export function drawDiagram(diagram: Diagram): Shape[] {
    const graph = new dagre.graphlib.Graph({ multigraph: true, compound: true });
    graph.setGraph({ rankdir: diagram.direction, nodesep: 50, ranksep: 80, edgesep: 24 });

    const used = new Set(diagram.nodes.flatMap((node) => node.group ?? []));
    const keep = new Set<string>();
    for (const id of used) for (let g = diagram.groups.find((x) => x.id === id); g; g = diagram.groups.find((x) => x.id === g!.parent)) keep.add(g.id);
    const groups = diagram.groups.filter((group) => keep.has(group.id));
    for (const group of groups) graph.setNode(`g:${group.id}`, { width: 0, height: 0 });
    for (const group of groups) if (group.parent) graph.setParent(`g:${group.id}`, `g:${group.parent}`);

    const texts = new Map<string, string>();
    for (const node of diagram.nodes) {
        const text = wrap(node.text, node.shape === "diamond" ? 150 : 230, FONT);
        texts.set(node.id, text);
        const width = textWidth(text, FONT), height = text.split("\n").length * FONT * LINE;
        const roomy = node.shape === "diamond" ? 2 : node.shape === "circle" ? 1.42 : 1;
        graph.setNode(`n:${node.id}`, {
            width: Math.max(node.shape === "rect" || node.shape === "round" ? 150 : 110, (width + 34) * roomy),
            height: Math.max(70, (height + 30) * (roomy > 1 ? roomy * 0.92 : 1))
        });
        if (node.group && keep.has(node.group)) graph.setParent(`n:${node.id}`, `g:${node.group}`);
    }

    // dagre cannot tie an edge to a group, so one that names a group is drawn
    // to the first box inside it
    const inside = (id: string): string | undefined => diagram.nodes.find((n) => n.group === id)?.id
        ?? groups.filter((g) => g.parent === id).map((g) => inside(g.id)).find(Boolean);
    const known = new Set(diagram.nodes.map((n) => n.id));
    const edges = diagram.edges.flatMap((edge, i) => {
        const from = known.has(edge.from) ? edge.from : inside(edge.from), to = known.has(edge.to) ? edge.to : inside(edge.to);
        if (!from || !to) return [];
        const width = edge.label ? textWidth(edge.label, 16) + 16 : 0;
        graph.setEdge(`n:${from}`, `n:${to}`, { width, height: edge.label ? 24 : 0, labelpos: "c" }, `e${i}`);
        return [{ ...edge, from, to, name: `e${i}` }];
    });
    dagre.layout(graph);

    const shapes: Shape[] = [];
    const ids = new Map<string, string>();
    const boxes = new Map<string, Box>();
    const at = (key: string): Box => {
        const n = graph.node(key) as unknown as { x: number; y: number; width: number; height: number };
        return { x: n.x - n.width / 2, y: n.y - n.height / 2, width: n.width, height: n.height };
    };
    for (const node of diagram.nodes) {
        ids.set(node.id, newId());
        boxes.set(node.id, at(`n:${node.id}`));
    }

    // outlines go first, so everything else is drawn over them
    for (const group of groups) {
        const b = at(`g:${group.id}`);
        const title = label(newId(), group.title, { x: 0, y: 0 }, 18, { align: "left" });
        const width = Math.max(b.width + 8, title.width! + 32);
        const box = { x: b.x - 4, y: b.y - 26, width, height: b.height + 32 };
        shapes.push({ type: "rect", id: newId(), ...box, style: { ...PEN, strokeWidth: 1 } }, { ...title, x: box.x + 16, y: box.y + 12 });
    }

    const kinds = new Map(diagram.nodes.map((n) => [n.id, n.shape === "diamond" ? "diamond" : n.shape === "circle" ? "circle" : "rect"] as const));
    const labels: Shape[] = [];
    for (const edge of edges) {
        const a = boxes.get(edge.from)!, b = boxes.get(edge.to)!;
        const route = (graph.edge(`n:${edge.from}`, `n:${edge.to}`, edge.name) as unknown as { points: Point[]; x?: number; y?: number });
        const others = [...boxes].filter(([id]) => id !== edge.from && id !== edge.to).map(([, box]) => box);
        const twin = edges.some((e) => e !== edge && ((e.from === edge.from && e.to === edge.to) || (e.from === edge.to && e.to === edge.from)));
        const start = edgePoint(a, kinds.get(edge.from)!, centre(b)), end = edgePoint(b, kinds.get(edge.to)!, centre(a));
        // a straight arrow reads best, as long as nothing stands in its way
        const straight = edge.from !== edge.to && !twin && !others.some((box) => crosses(start, end, box));
        const mid = straight ? [] : route.points.slice(1, -1);
        const first = mid[0] ?? centre(b), last = mid[mid.length - 1] ?? centre(a);
        const p = straight ? start : edgePoint(a, kinds.get(edge.from)!, first), q = straight ? end : edgePoint(b, kinds.get(edge.to)!, last);
        const id = newId();
        const arrow: ArrowShape = {
            type: "arrow", id, startX: p.x, startY: p.y, endX: q.x, endY: q.y, ...(mid.length && { mid }),
            startHead: edge.startHead ? "arrow" : "none", endHead: edge.endHead === false ? "none" : "arrow",
            startId: ids.get(edge.from)!, endId: ids.get(edge.to)!,
            style: { ...PEN, strokeStyle: edge.dashed ? "dashed" : "solid", strokeWidth: edge.thick ? 4 : 2 }
        };
        shapes.push(arrow);
        if (edge.label) {
            const middle = straight ? { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } : { x: route.x ?? (p.x + q.x) / 2, y: route.y ?? (p.y + q.y) / 2 };
            labels.push(label(newId(), edge.label, middle, 16, { containerId: id, raw: edge.label }));
        }
    }

    for (const node of diagram.nodes) {
        const id = ids.get(node.id)!, b = boxes.get(node.id)!, text = texts.get(node.id)!;
        const style: ShapeStyle = { ...PEN, strokeStyle: node.dashed ? "dashed" : "solid" };
        shapes.push(node.shape === "circle"
            ? { type: "circle", id, centerX: b.x + b.width / 2, centerY: b.y + b.height / 2, radiusX: b.width / 2, radiusY: b.height / 2, style }
            : { type: node.shape === "diamond" ? "diamond" : "rect", id, ...b, style });
        shapes.push(label(newId(), text, centre(b), FONT, { containerId: id, raw: node.text }));
    }
    shapes.push(...labels);

    if (diagram.title) {
        const bounds = boundsOfShapes(shapes)!;
        shapes.push(label(newId(), diagram.title, { x: bounds.x + bounds.width / 2, y: bounds.y - 56 }, 32));
    }
    return shapes;
}

export const diagramFromText = (text: string) => drawDiagram(parseDiagram(text));

function crosses(a: Point, b: Point, box: Box, margin = 8) {
    // clips the segment against the box, one side at a time
    let near = 0, far = 1;
    for (const [from, delta, low, high] of [
        [a.x, b.x - a.x, box.x - margin, box.x + box.width + margin],
        [a.y, b.y - a.y, box.y - margin, box.y + box.height + margin]
    ] as const) {
        if (!delta) { if (from < low || from > high) return false; continue; }
        const t1 = (low - from) / delta, t2 = (high - from) / delta;
        near = Math.max(near, Math.min(t1, t2));
        far = Math.min(far, Math.max(t1, t2));
    }
    return near < far;
}

/* ── reading a drawing back ────────────────────────────────────────────── */

const isBox = (s: Shape): s is BoxShape => s.type === "rect" || s.type === "diamond" || s.type === "circle";
const contains = (outer: Box, p: Point) => p.x > outer.x && p.x < outer.x + outer.width && p.y > outer.y && p.y < outer.y + outer.height;
const area = (b: Box) => b.width * b.height;

function textBox(shape: TextShape): Box {
    return { x: shape.x, y: shape.y, width: shape.width ?? textWidth(shape.text, shape.fontSize), height: shape.text.split("\n").length * shape.fontSize * (shape.lineHeight ?? LINE) };
}

export function boundsOfShapes(shapes: Shape[]): Box | null {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const add = (x: number, y: number) => { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); };
    for (const s of shapes) {
        if (s.type === "pencil") s.points.forEach((p) => add(p.x, p.y));
        else if (s.type === "line" || s.type === "arrow") { add(s.startX, s.startY); add(s.endX, s.endY); s.mid?.forEach((p) => add(p.x, p.y)); }
        else { const b = s.type === "text" ? textBox(s) : boxOf(s); add(b.x, b.y); add(b.x + b.width, b.y + b.height); }
    }
    return Number.isFinite(minX) ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : null;
}

/** What is on a board, worked out from where things sit: boxes, groups, arrows. */
export function outlineOf(shapes: Shape[]) {
    const boxes = shapes.filter(isBox).map((shape) => ({ shape, box: boxOf(shape) })).sort((a, b) => area(a.box) - area(b.box));
    const texts = shapes.filter((s): s is TextShape => s.type === "text");
    const arrows = shapes.filter((s): s is ArrowShape => s.type === "arrow");
    const arrowIds = new Set(arrows.map((a) => a.id));
    const holds = new Set(boxes.filter(({ box, shape }) => boxes.some((o) => o.shape !== shape && area(o.box) < area(box) && contains(box, { x: o.box.x, y: o.box.y }) && contains(box, { x: o.box.x + o.box.width, y: o.box.y + o.box.height }))).map(({ shape }) => shape.id));

    const labels = new Map<string, TextShape[]>();
    const loose: TextShape[] = [];
    for (const text of texts) {
        const owner = text.containerId ?? boxes.find(({ box }) => contains(box, centre(textBox(text))))?.shape.id;
        if (owner) labels.set(owner, [...(labels.get(owner) ?? []), text]); else loose.push(text);
    }
    const textOf = (id: string) => (labels.get(id) ?? []).sort((a, b) => a.y - b.y).map((t) => t.raw ?? t.text).join("\n");

    const nearest = (p: Point) => boxes.filter(({ shape }) => !holds.has(shape.id)).map(({ shape, box }) => {
        const dx = Math.max(box.x - p.x, 0, p.x - box.x - box.width), dy = Math.max(box.y - p.y, 0, p.y - box.y - box.height);
        return { id: shape.id, distance: Math.hypot(dx, dy) };
    }).sort((a, b) => a.distance - b.distance).find((x) => x.distance < 40)?.id;

    const byId = new Set(boxes.map(({ shape }) => shape.id));
    const nodes = boxes.filter(({ shape }) => !holds.has(shape.id));
    const groups = boxes.filter(({ shape }) => holds.has(shape.id));
    const links = arrows.map((arrow) => ({
        arrow, label: arrowIds.has(arrow.id) ? textOf(arrow.id) : "",
        from: arrow.startId && byId.has(arrow.startId) ? arrow.startId : nearest({ x: arrow.startX, y: arrow.startY }),
        to: arrow.endId && byId.has(arrow.endId) ? arrow.endId : nearest({ x: arrow.endX, y: arrow.endY })
    }));
    const groupOf = (box: Box, self: string) => groups.find((g) => g.shape.id !== self && area(g.box) > area(box) && contains(g.box, centre(box)))?.shape.id;
    return { nodes, groups, links, loose, textOf, groupOf };
}

/** The same drawing as Mermaid text, for reading rather than for redrawing. */
export function textFromDiagram(shapes: Shape[]): string {
    const { nodes, groups, links, loose, textOf, groupOf } = outlineOf(shapes);
    const ordered = [...nodes].sort((a, b) => Math.round((a.box.y - b.box.y) / 40) || a.box.x - b.box.x);
    const names = new Map<string, string>();
    ordered.forEach(({ shape }, i) => names.set(shape.id, `n${i + 1}`));
    groups.forEach(({ shape }, i) => names.set(shape.id, `g${i + 1}`));

    const quote = (text: string) => `"${text.replace(/"/g, "#quot;").replace(/\s*\n\s*/g, "<br>")}"`;
    const node = ({ shape }: (typeof nodes)[number]) => {
        const text = quote(textOf(shape.id) || " ");
        const name = names.get(shape.id)!;
        const body = shape.type === "diamond" ? `{${text}}` : shape.type === "circle" ? `((${text}))` : `[${text}]`;
        return `${name}${body}${shape.style?.strokeStyle === "dashed" ? ":::dashed" : ""}`;
    };
    const joined = links.filter((l) => l.from && l.to);
    const across = joined.reduce((n, { arrow }) => n + (Math.abs(arrow.endX - arrow.startX) > Math.abs(arrow.endY - arrow.startY) ? 1 : -1), 0);
    const title = [...loose].sort((a, b) => b.fontSize - a.fontSize || a.y - b.y).find((t) => t.fontSize >= 26);

    const out = [`flowchart ${across > 0 ? "LR" : "TB"}`];
    if (title) out.push(`  %% title: ${title.text.replace(/\n/g, " ")}`);
    for (const g of groups) {
        const members = ordered.filter((n) => groupOf(n.box, n.shape.id) === g.shape.id);
        if (!members.length) continue;
        out.push(`  subgraph ${names.get(g.shape.id)}[${quote(textOf(g.shape.id) || " ")}]`, ...members.map((n) => `    ${node(n)}`), "  end");
    }
    out.push(...ordered.filter((n) => !groupOf(n.box, n.shape.id)).map((n) => `  ${node(n)}`));
    for (const { arrow, label: text, from, to } of joined) {
        const dashed = arrow.style?.strokeStyle === "dashed";
        const none = arrow.endHead === "none";
        const line = dashed ? (none ? "-.-" : "-.->") : none ? "---" : "-->";
        const both = arrow.startHead && arrow.startHead !== "none" ? "<" : "";
        out.push(`  ${names.get(from!)} ${both}${line}${text ? `|${quote(text)}|` : ""} ${names.get(to!)}`);
    }
    out.push(...loose.filter((t) => t !== title).map((t) => `  %% note: ${t.text.replace(/\n/g, " ")}`));
    const unread = links.length - joined.length + shapes.filter((s) => s.type === "pencil" || s.type === "line").length;
    if (unread) out.push(`  %% ${unread} other line${unread === 1 ? "" : "s"} not shown here`);
    return out.join("\n");
}

/* ── small edits that leave the layout alone ───────────────────────────── */

export type DiagramEdit =
    | { op: "set_text"; find: string; text: string }
    | { op: "remove"; find: string }
    | { op: "connect"; from: string; to: string; label?: string; dashed?: boolean }
    | { op: "disconnect"; from: string; to: string }
    | { op: "add_box"; text: string; near?: string; side?: "right" | "left" | "above" | "below"; shape?: "rect" | "diamond" | "circle"; dashed?: boolean };

const plain = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** Applies edits in order. `find` is the text in a box, or a part only it has. */
export function editDiagram(shapes: Shape[], edits: DiagramEdit[]): Shape[] {
    let current = [...shapes];
    for (const edit of edits) {
        const { nodes, groups, loose, textOf } = outlineOf(current);
        const all = [...nodes, ...groups];
        const findBox = (query: string) => {
            const q = plain(query);
            const named = all.map((n) => ({ ...n, text: plain(textOf(n.shape.id)) }));
            const hits = named.filter((n) => n.text === q);
            const matches = hits.length ? hits : named.filter((n) => q && n.text.includes(q));
            if (matches.length === 1) return matches[0]!;
            const list = named.map((n) => n.text).filter(Boolean).slice(0, 30).map((t) => `"${t}"`).join(", ");
            throw new DiagramError(matches.length ? `"${query}" matches ${matches.length} boxes. Use more of the text.` : `No box says "${query}". The boxes are: ${list || "none"}.`);
        };
        const replace = (next: Shape) => { current = current.map((s) => (s.id === next.id ? next : s)); };

        switch (edit.op) {
            case "set_text": {
                const note = loose.find((t) => plain(t.text) === plain(edit.find));
                if (note) {
                    const width = textWidth(edit.text, note.fontSize);
                    replace({ ...note, text: edit.text, width, x: note.align === "center" ? note.x + ((note.width ?? width) - width) / 2 : note.x });
                    break;
                }
                const { shape, box } = findBox(edit.find);
                const old = current.find((s): s is TextShape => s.type === "text" && s.containerId === shape.id)
                    ?? current.find((s): s is TextShape => s.type === "text" && contains(box, centre(textBox(s))));
                const fontSize = old?.fontSize ?? FONT;
                const share = shape.type === "diamond" ? 0.5 : shape.type === "circle" ? Math.SQRT1_2 : 1;
                const text = wrap(edit.text, box.width * share - 16, fontSize);
                const needed = (text.split("\n").length * fontSize * LINE + 16) / share;
                const grown = { ...box, height: Math.max(box.height, needed) };
                if (grown.height > box.height) {
                    replace(shape.type === "circle" ? { ...shape, centerY: grown.y + grown.height / 2, radiusY: grown.height / 2 } : { ...shape, y: grown.y, height: grown.height });
                }
                const fresh = label(old?.id ?? newId(), text, centre(grown), fontSize, { containerId: shape.id, raw: edit.text });
                if (old) replace({ ...fresh, font: old.font, lineHeight: old.lineHeight, style: old.style }); else current.push(fresh);
                break;
            }
            case "remove": {
                const note = loose.find((t) => plain(t.text) === plain(edit.find));
                if (note) { current = current.filter((s) => s !== note); break; }
                const { shape, box } = findBox(edit.find);
                const gone = new Set([shape.id, ...current.flatMap((s) => (s.type === "arrow" && (s.startId === shape.id || s.endId === shape.id) ? [s.id] : []))]);
                const isGroup = groups.some((g) => g.shape.id === shape.id);
                current = current.filter((s) => !gone.has(s.id) && !(s.type === "text" && ((s.containerId && gone.has(s.containerId)) || (!isGroup && !s.containerId && contains(box, centre(textBox(s)))))));
                break;
            }
            case "connect": {
                const a = findBox(edit.from), b = findBox(edit.to);
                const p = edgePoint(a.box, a.shape.type, centre(b.box)), q = edgePoint(b.box, b.shape.type, centre(a.box));
                const id = newId();
                current.push({
                    type: "arrow", id, startX: p.x, startY: p.y, endX: q.x, endY: q.y, startHead: "none", endHead: "arrow",
                    startId: a.shape.id, endId: b.shape.id, style: { ...PEN, strokeStyle: edit.dashed ? "dashed" : "solid" }
                });
                if (edit.label) current.push(label(newId(), edit.label, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, 16, { containerId: id, raw: edit.label }));
                break;
            }
            case "disconnect": {
                const a = findBox(edit.from).shape.id, b = findBox(edit.to).shape.id;
                const gone = new Set(outlineOf(current).links.filter((l) => (l.from === a && l.to === b) || (l.from === b && l.to === a)).map((l) => l.arrow.id));
                if (!gone.size) throw new DiagramError(`No arrow joins "${edit.from}" and "${edit.to}".`);
                current = current.filter((s) => !gone.has(s.id) && !(s.type === "text" && s.containerId && gone.has(s.containerId)));
                break;
            }
            case "add_box": {
                const kind = edit.shape ?? "rect";
                const share = kind === "diamond" ? 2 : kind === "circle" ? 1.42 : 1;
                const text = wrap(edit.text, 230 / share, FONT);
                const size = { width: Math.max(150, (textWidth(text, FONT) + 34) * share), height: Math.max(70, (text.split("\n").length * FONT * LINE + 30) * share) };
                const anchor = edit.near ? findBox(edit.near).box : boundsOfShapes(current) ?? { x: 0, y: 0, width: 0, height: 0 };
                const side = edit.side ?? "right";
                const step = { right: [1, 0], left: [-1, 0], above: [0, -1], below: [0, 1] }[side] as [number, number];
                const c = centre(anchor);
                let box: Box = { ...size, x: c.x + step[0] * (anchor.width / 2 + 80 + size.width / 2) - size.width / 2, y: c.y + step[1] * (anchor.height / 2 + 60 + size.height / 2) - size.height / 2 };
                // slides along until it has a clear spot
                const taken = nodes.map((n) => n.box);
                for (let i = 0; i < 60 && taken.some((t) => box.x < t.x + t.width + 20 && box.x + box.width + 20 > t.x && box.y < t.y + t.height + 20 && box.y + box.height + 20 > t.y); i++) {
                    box = { ...box, x: box.x + step[0] * 40, y: box.y + step[1] * 40 };
                }
                const id = newId();
                const style: ShapeStyle = { ...PEN, strokeStyle: edit.dashed ? "dashed" : "solid" };
                current.push(kind === "circle"
                    ? { type: "circle", id, centerX: box.x + box.width / 2, centerY: box.y + box.height / 2, radiusX: box.width / 2, radiusY: box.height / 2, style }
                    : { type: kind, id, ...box, style }, label(newId(), text, centre(box), FONT, { containerId: id, raw: edit.text }));
                break;
            }
        }
    }
    return current;
}

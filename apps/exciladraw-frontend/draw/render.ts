import { BOARD_PALETTES, displayStyle, displayColor, type BoardTheme } from "./theme";
import { LINE_HEIGHT, linePoints, shapeBounds } from "./geometry";
import { compiledPaths } from "./path";
import { DEFAULT_STYLE, type Bounds, type LinearShape, type Point, type Shape, type ShapeStyle, type TextFont, type TextShape } from "./types";

/** Grid spacings we step through as you zoom, so lines never crowd together. */
const GRID_STEPS = [10, 20, 50, 100, 250, 500, 1000, 2500];

function gridSpacing(zoom: number) {
    // aim for a cell roughly 20 screen pixels wide at the current zoom
    const target = 20 / zoom;
    return GRID_STEPS.find((step) => step >= target) ?? GRID_STEPS[GRID_STEPS.length - 1]!;
}

export function drawGrid(
    ctx: CanvasRenderingContext2D,
    viewport: Bounds,
    zoom: number,
    theme: BoardTheme = "dark"
) {
    const spacing = gridSpacing(zoom);
    const startX = Math.floor(viewport.minX / spacing) * spacing;
    const startY = Math.floor(viewport.minY / spacing) * spacing;

    ctx.save();
    ctx.lineWidth = 1 / zoom;
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    // every fifth line is drawn brighter, which keeps a sense of scale while
    // panning without needing a second, denser grid
    for (const major of [false, true]) {
        ctx.strokeStyle = major ? BOARD_PALETTES[theme].majorGrid : BOARD_PALETTES[theme].grid;
        ctx.beginPath();
        for (let x = startX; x <= viewport.maxX; x += spacing) {
            if ((Math.round(x / spacing) % 5 === 0) !== major) continue;
            ctx.moveTo(x, viewport.minY);
            ctx.lineTo(x, viewport.maxY);
        }
        for (let y = startY; y <= viewport.maxY; y += spacing) {
            if ((Math.round(y / spacing) % 5 === 0) !== major) continue;
            ctx.moveTo(viewport.minX, y);
            ctx.lineTo(viewport.maxX, y);
        }
        ctx.stroke();
    }
    ctx.restore();
}

/** Dash lengths scale with the stroke, so a thick dashed line still reads as one. */
const SOLID: number[] = [];
export function dashPattern(style: ShapeStyle): number[] {
    const w = Math.max(1, style.strokeWidth);
    if (style.strokeStyle === "dashed") return style.roughness ? [8, 8 + w] : [w * 4, w * 4];
    if (style.strokeStyle === "dotted") return style.roughness ? [1.5, 6 + w] : [w * 0.5, w * 3];
    return SOLID;
}

// canvas' font parser does not resolve CSS variables, so the board resolves
// the page's computed family once and hands the literal stack over here
let sansFamily = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';

export function setFontFamily(family: string) {
    if (family?.trim()) sansFamily = family;
}

export function fontStack(font: TextFont = "sans") {
    if (font === "hand") return `Excalifont, "Comic Sans MS", cursive, ${sansFamily}`;
    if (font === "mono") return 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    return sansFamily;
}

export function fontFor(fontSize: number, font?: TextFont) {
    return `${fontSize}px ${fontStack(font)}`;
}

// ascent and descent as a fraction of the font size. The caret overlay is an
// ordinary textarea, and centring the glyphs in the line the way CSS does is
// what stops text jumping when editing ends
const METRICS: Record<TextFont, [number, number]> = {
    hand: [0.886, 0.374],
    sans: [0.969, 0.241],
    mono: [0.93, 0.24]
};

export function baselineOffset(font: TextFont = "sans", lineHeight = LINE_HEIGHT) {
    const [ascent, descent] = METRICS[font];
    return (lineHeight - ascent - descent) / 2 + ascent;
}

/** Below this scale the hand-drawn wobble is too fine to see. */
const COARSE_BELOW = 0.45;

/** Below this many device pixels a glyph is a smudge, so a bar stands in. */
const LEGIBLE_PX = 2.5;

function drawText(ctx: CanvasRenderingContext2D, shape: TextShape, color: string, scale: number, backdrop?: string) {
    const lines = shape.text.split("\n");
    const lineHeight = shape.fontSize * (shape.lineHeight ?? LINE_HEIGHT);
    const bounds = shapeBounds(shape);
    const align = shape.align ?? "left";
    const x = align === "center" ? (bounds.minX + bounds.maxX) / 2 : align === "right" ? bounds.maxX : shape.x;

    if (backdrop) {
        ctx.fillStyle = backdrop;
        ctx.fillRect(bounds.minX - 4, bounds.minY, bounds.maxX - bounds.minX + 8, bounds.maxY - bounds.minY);
    }
    ctx.fillStyle = color;

    if (shape.fontSize * scale < LEGIBLE_PX) {
        const opacity = ctx.globalAlpha;
        ctx.globalAlpha = opacity * 0.45;
        lines.forEach((line, i) => {
            if (!line) return;
            const width = Math.min(bounds.maxX - bounds.minX, line.length * shape.fontSize * 0.5);
            const left = align === "center" ? x - width / 2 : align === "right" ? x - width : x;
            ctx.fillRect(left, shape.y + i * lineHeight + lineHeight * 0.3, width, shape.fontSize * 0.5);
        });
        ctx.globalAlpha = opacity;
        return;
    }

    ctx.font = fontFor(shape.fontSize, shape.font);
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = align;
    const baseline = shape.y + baselineOffset(shape.font, shape.lineHeight) * shape.fontSize;
    lines.forEach((line, i) => ctx.fillText(line, x, baseline + i * lineHeight));
}

const styles = { light: new WeakMap<Shape, ShapeStyle>(), dark: new WeakMap<Shape, ShapeStyle>() };

/** A shape's colours for this theme, worked out once per shape. */
function styleFor(shape: Shape, theme: BoardTheme) {
    let style = styles[theme].get(shape);
    if (!style) {
        style = displayStyle({ ...DEFAULT_STYLE, ...shape.style }, theme);
        styles[theme].set(shape, style);
    }
    return style;
}

/**
 * Paints one shape. `scale` is device pixels per board unit, which decides how
 * much detail is worth drawing. Every property that matters is set here rather
 * than restored afterwards: a save and restore per shape is measurable once a
 * board holds a few thousand of them.
 */
export function drawShape(
    ctx: CanvasRenderingContext2D,
    shape: Shape,
    theme: BoardTheme = "dark",
    scale = 1,
    backdrop?: string
) {
    const style = styleFor(shape, theme);
    ctx.globalAlpha = style.opacity / 100;

    if (shape.type === "text") {
        drawText(ctx, shape, style.strokeColor, scale, backdrop);
        return;
    }

    const paths = compiledPaths(shape, scale < COARSE_BELOW);
    ctx.translate(paths.x, paths.y);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (style.fillColor !== "transparent") {
        if (paths.fill) {
            ctx.fillStyle = style.fillColor;
            ctx.fill(paths.fill, "evenodd");
        }
        if (paths.hatch) {
            ctx.setLineDash([]);
            ctx.strokeStyle = style.fillColor;
            ctx.lineWidth = Math.max(0.5, style.strokeWidth / 2);
            ctx.stroke(paths.hatch);
        }
    }

    if (style.strokeColor !== "transparent" && style.strokeWidth > 0) {
        ctx.strokeStyle = style.strokeColor;
        ctx.lineWidth = style.strokeWidth;
        ctx.setLineDash(dashPattern(style));
        if (paths.stroke) ctx.stroke(paths.stroke);
        if (paths.heads || paths.solidHeads) {
            ctx.setLineDash([]);
            if (paths.heads) ctx.stroke(paths.heads);
            if (paths.solidHeads) {
                ctx.fillStyle = style.strokeColor;
                ctx.fill(paths.solidHeads);
                ctx.stroke(paths.solidHeads);
            }
        }
    }
    ctx.translate(-paths.x, -paths.y);
}

export type HandleId = "nw" | "ne" | "sw" | "se" | "n" | "s" | "e" | "w";

/** Where the eight resize handles sit around a selection, in board units. */
export function handlePositions(b: Bounds, zoom: number): [HandleId, Point][] {
    const pad = 6 / zoom;
    const x0 = b.minX - pad, x1 = b.maxX + pad, y0 = b.minY - pad, y1 = b.maxY + pad;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    return [
        ["nw", { x: x0, y: y0 }], ["ne", { x: x1, y: y0 }], ["sw", { x: x0, y: y1 }], ["se", { x: x1, y: y1 }],
        ["n", { x: cx, y: y0 }], ["s", { x: cx, y: y1 }], ["e", { x: x1, y: cy }], ["w", { x: x0, y: cy }]
    ];
}

/** The box and handles around the current selection. */
export function drawSelection(
    ctx: CanvasRenderingContext2D,
    boxes: Bounds[],
    zoom: number,
    theme: BoardTheme = "dark"
) {
    if (!boxes.length) return;
    const pad = 6 / zoom;

    ctx.save();
    ctx.setLineDash([]);
    ctx.strokeStyle = BOARD_PALETTES[theme].accent;
    ctx.lineWidth = 1 / zoom;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    // a few shapes each get an outline, to show which ones are in. for a whole
    // diagram that is only clutter, and the box around it says enough
    const each = boxes.length > 1 && boxes.length <= 12;
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    for (const b of boxes) {
        if (each) ctx.rect(b.minX - pad, b.minY - pad, b.maxX - b.minX + pad * 2, b.maxY - b.minY + pad * 2);
        minX = Math.min(minX, b.minX); minY = Math.min(minY, b.minY);
        maxX = Math.max(maxX, b.maxX); maxY = Math.max(maxY, b.maxY);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.strokeRect(minX - pad, minY - pad, maxX - minX + pad * 2, maxY - minY + pad * 2);

    const handle = 4 / zoom;
    ctx.fillStyle = BOARD_PALETTES[theme].background;
    for (const [id, p] of handlePositions({ minX, minY, maxX, maxY }, zoom)) {
        // the side handles work without being drawn; four dots are enough
        if (id.length === 1) continue;
        ctx.beginPath();
        ctx.roundRect(p.x - handle, p.y - handle, handle * 2, handle * 2, handle / 2);
        ctx.fill();
        ctx.stroke();
    }
    ctx.restore();
}

/** A selected line shows its ends and bends instead of a box. */
export function drawLineHandles(ctx: CanvasRenderingContext2D, shape: LinearShape, zoom: number, theme: BoardTheme = "dark") {
    ctx.save();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1.5 / zoom;
    ctx.strokeStyle = BOARD_PALETTES[theme].accent;
    ctx.fillStyle = BOARD_PALETTES[theme].background;
    const points = linePoints(shape);
    for (const p of points) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 5 / zoom, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
    }
    // dragging a midpoint bends the line there
    ctx.fillStyle = BOARD_PALETTES[theme].accent;
    ctx.globalAlpha = 0.6;
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]!, b = points[i]!;
        if (Math.hypot(b.x - a.x, b.y - a.y) * zoom < 40) continue;
        ctx.beginPath();
        ctx.arc((a.x + b.x) / 2, (a.y + b.y) / 2, 3.5 / zoom, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

/** Outlines the box an arrow will attach to if it is let go here. */
export function drawBindTarget(ctx: CanvasRenderingContext2D, bounds: Bounds, zoom: number, theme: BoardTheme = "dark") {
    const pad = 4 / zoom;
    ctx.save();
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.7;
    ctx.strokeStyle = BOARD_PALETTES[theme].accent;
    ctx.lineWidth = 2 / zoom;
    ctx.beginPath();
    ctx.roundRect(bounds.minX - pad, bounds.minY - pad, bounds.maxX - bounds.minX + pad * 2, bounds.maxY - bounds.minY + pad * 2, 8 / zoom);
    ctx.stroke();
    ctx.restore();
}

/** The translucent rectangle dragged out to select several shapes at once. */
export function drawMarquee(ctx: CanvasRenderingContext2D, box: Bounds, zoom: number, theme: BoardTheme = "dark") {
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    ctx.fillStyle = `${BOARD_PALETTES[theme].accent}18`;
    ctx.strokeStyle = BOARD_PALETTES[theme].accent;
    ctx.lineWidth = 1 / zoom;
    const w = box.maxX - box.minX;
    const h = box.maxY - box.minY;
    ctx.fillRect(box.minX, box.minY, w, h);
    ctx.strokeRect(box.minX, box.minY, w, h);
    ctx.restore();
}

// the pen tray, so a collaborator's cursor is coloured like the ink they draw with
const PEER_COLORS = ["#a78bfa", "#4ade80", "#60a5fa", "#ff8fb1", "#fbbf24", "#ff6b6b"];

export function peerColor(userId: string) {
    let hash = 0;
    for (let i = 0; i < userId.length; i++) {
        hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
    }
    return PEER_COLORS[hash % PEER_COLORS.length]!;
}

/**
 * Another person's pointer. Drawn at a fixed screen size so a collaborator's
 * cursor stays readable however far you are zoomed out.
 */
export function drawCursor(
    ctx: CanvasRenderingContext2D,
    x: number, y: number,
    name: string,
    color: string,
    zoom: number,
    theme: BoardTheme = "dark"
) {
    const s = 1 / zoom;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);

    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 17);
    ctx.lineTo(4.4, 12.8);
    ctx.lineTo(10.5, 12.2);
    ctx.closePath();
    ctx.fillStyle = displayColor(color, theme);
    ctx.strokeStyle = BOARD_PALETTES[theme].background;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fill();

    if (name) {
        ctx.font = fontFor(11);
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        const label = name.length > 18 ? `${name.slice(0, 17)}…` : name;
        const width = ctx.measureText(label).width;
        ctx.fillStyle = displayColor(color, theme);
        ctx.beginPath();
        ctx.roundRect(11, 15, width + 12, 19, 6);
        ctx.fill();
        ctx.fillStyle = BOARD_PALETTES[theme].background;
        ctx.fillText(label, 17, 19);
    }
    ctx.restore();
}

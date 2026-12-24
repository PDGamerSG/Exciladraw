import { shapeBounds } from "./geometry";
import { drawShape } from "./render";
import type { BoardTheme } from "./theme";
import type { TextShape } from "./types";

const SIZE = 4096;
const GAP = 2;

type Slot = { x: number; y: number; width: number; height: number };

/**
 * Pictures of labels, for the length of one zoom. Zooming asks for every letter
 * at a size nobody has drawn before, on every frame, and that is what makes a
 * crowded board stutter. Pictures taken beforehand, while nothing is happening,
 * only have to be stretched; the real letters come back the moment it stops.
 */
export class TextSprites {
    private canvas: HTMLCanvasElement | null = null;
    private slots = new Map<TextShape, Slot>();

    get ready() { return this.canvas !== null; }

    /** From this close the pictures look soft, and few labels are left in view. */
    outgrown(scale: number) { return scale > this.scale * 8; }

    matches(theme: BoardTheme, scale: number) { return this.ready && this.theme === theme && this.scale === scale; }

    take(texts: TextShape[], theme: BoardTheme, scale: number) {
        this.clear();
        // rows of similar height waste the least room
        const sized = texts.map((shape) => {
            const b = shapeBounds(shape);
            return { shape, b, width: Math.ceil((b.maxX - b.minX) * scale) + GAP * 2, height: Math.ceil((b.maxY - b.minY) * scale) + GAP * 2 };
        }).sort((a, b) => b.height - a.height);

        const width = Math.min(SIZE, Math.max(1024, ...sized.map((s) => s.width)));
        let x = 0, y = 0, row = 0;
        const placed: { shape: TextShape; minX: number; minY: number; slot: Slot }[] = [];
        for (const { shape, b, width: w, height: h } of sized) {
            if (w > width) continue;
            if (x + w > width) { x = 0; y += row; row = 0; }
            // whatever does not fit is simply lettered as usual
            if (y + h > SIZE) break;
            placed.push({ shape, minX: b.minX, minY: b.minY, slot: { x, y, width: w, height: h } });
            x += w;
            row = Math.max(row, h);
        }

        // reserving more than is needed is itself a visible pause
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = Math.max(1, y + row);
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        for (const { shape, minX, minY, slot } of placed) {
            ctx.setTransform(scale, 0, 0, scale, slot.x + GAP - minX * scale, slot.y + GAP - minY * scale);
            drawShape(ctx, shape, theme, scale);
            this.slots.set(shape, slot);
        }
        this.canvas = canvas;
        this.scale = scale;
        this.theme = theme;
    }

    private scale = 1;
    private theme: BoardTheme = "dark";

    /** Draws the picture of a label, or says there is none. */
    draw(ctx: CanvasRenderingContext2D, shape: TextShape): boolean {
        const slot = this.canvas && this.slots.get(shape);
        if (!slot) return false;
        const b = shapeBounds(shape), pad = GAP / this.scale;
        ctx.globalAlpha = 1;
        ctx.drawImage(this.canvas!, slot.x, slot.y, slot.width, slot.height, b.minX - pad, b.minY - pad, slot.width / this.scale, slot.height / this.scale);
        return true;
    }

    clear() {
        // giving the memory back at once matters on phones
        if (this.canvas) this.canvas.width = this.canvas.height = 0;
        this.canvas = null;
        this.slots.clear();
    }
}

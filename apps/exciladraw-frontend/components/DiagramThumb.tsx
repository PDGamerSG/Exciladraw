"use client";

import { useEffect, useRef, useState } from "react";
import { readCache, writeCache } from "@/draw/cache";
import { boundsOf } from "@/draw/geometry";
import { drawShape } from "@/draw/render";
import { BOARD_PALETTES, type BoardTheme } from "@/draw/theme";
import type { Shape } from "@/draw/types";
import { fetchContents, type Room } from "@/lib/rooms";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

/** Boards already read since the page loaded, so scrolling back is free. */
const seen = new Map<number, { shapes: Shape[]; revision?: string }>();

/** Fits a drawing into a canvas, using the same code that draws the board. */
export function paintPreview(canvas: HTMLCanvasElement, shapes: Shape[], theme: BoardTheme, padding = 16) {
    const ctx = canvas.getContext("2d");
    const bounds = boundsOf(shapes);
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = canvas.width = Math.round(canvas.clientWidth * dpr);
    const height = canvas.height = Math.round(canvas.clientHeight * dpr);
    ctx.fillStyle = BOARD_PALETTES[theme].background;
    ctx.fillRect(0, 0, width, height);
    if (!bounds) return;
    const pad = padding * dpr;
    const scale = Math.min((width - pad * 2) / (bounds.maxX - bounds.minX || 1), (height - pad * 2) / (bounds.maxY - bounds.minY || 1), 1.2 * dpr);
    ctx.setTransform(scale, 0, 0, scale, width / 2 - ((bounds.minX + bounds.maxX) / 2) * scale, height / 2 - ((bounds.minY + bounds.maxY) / 2) * scale);
    for (const shape of shapes) drawShape(ctx, shape, theme, scale);
}

/** A small live picture of a diagram. */
export function DiagramThumb({ room }: { room: Room }) {
    const { id, shapeCount, revision } = room;
    const ref = useRef<HTMLCanvasElement>(null);
    const { theme } = useTheme();
    const [shapes, setShapes] = useState<Shape[] | null>(() => seen.get(id)?.shapes ?? null);

    useEffect(() => {
        const canvas = ref.current;
        if (!canvas || !shapeCount) return;
        if (seen.has(id) && seen.get(id)!.revision === revision) return;
        let cancelled = false;
        const observer = new IntersectionObserver(([entry]) => {
            if (!entry?.isIntersecting) return;
            observer.disconnect();
            void readCache(String(id)).then(async (cached) => {
                if (cancelled) return;
                if (cached?.shapes.length) setShapes(cached.shapes);
                // the server's fingerprint has not moved, so there is nothing to ask for
                if (cached && revision && cached.revision === revision) { seen.set(id, cached); return; }
                const fresh = await fetchContents(id);
                seen.set(id, { shapes: fresh, revision });
                void writeCache(String(id), fresh, revision);
                if (!cancelled) setShapes(fresh);
            }).catch(() => { /* the copy on this device, or an empty frame, stays */ });
        }, { rootMargin: "400px" });
        observer.observe(canvas);
        return () => { cancelled = true; observer.disconnect(); };
    }, [id, shapeCount, revision]);

    useEffect(() => {
        const canvas = ref.current;
        if (!canvas || !shapes) return;
        let cancelled = false;
        const paint = () => { if (!cancelled) paintPreview(canvas, shapes, theme); };
        // drawn at once, then again if the lettering had not arrived yet
        paint();
        if (!document.fonts.check("20px Excalifont")) document.fonts.load("20px Excalifont").then(paint, () => {});
        return () => { cancelled = true; };
    }, [shapes, theme]);

    return <canvas ref={ref} aria-hidden className={cn("block aspect-[16/10] w-full bg-board", !shapes && shapeCount > 0 && "animate-pulse")} />;
}

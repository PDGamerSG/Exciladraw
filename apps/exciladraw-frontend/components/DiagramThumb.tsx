"use client";

import { useEffect, useRef, useState } from "react";
import { readCache, writeCache } from "@/draw/cache";
import { boundsOf } from "@/draw/geometry";
import { getExistingShapes } from "@/draw/http";
import { drawShape } from "@/draw/render";
import { BOARD_PALETTES } from "@/draw/theme";
import type { Shape } from "@/draw/types";
import { useTheme } from "@/lib/theme";

// a wall of diagrams would otherwise ask the server for all of them at once
const MAX_ACTIVE = 4;
let active = 0;
const waiting: (() => void)[] = [];

async function inTurn<T>(task: () => Promise<T>): Promise<T> {
    if (active >= MAX_ACTIVE) await new Promise<void>((resolve) => waiting.push(resolve));
    active++;
    try { return await task(); } finally { active--; waiting.shift()?.(); }
}

/** Boards already fetched since the page loaded, so scrolling back is free. */
const fetched = new Map<number, Shape[]>();
export const forgetThumb = (roomId: number) => { fetched.delete(roomId); };

/** A small live picture of a diagram, drawn by the same code as the board. */
export function DiagramThumb({ roomId, count }: { roomId: number; count: number }) {
    const ref = useRef<HTMLCanvasElement>(null);
    const { theme } = useTheme();
    const [shapes, setShapes] = useState<Shape[] | null>(() => fetched.get(roomId) ?? null);

    useEffect(() => {
        const canvas = ref.current;
        if (!canvas || !count || fetched.has(roomId)) return;
        let cancelled = false;
        const observer = new IntersectionObserver(([entry]) => {
            if (!entry?.isIntersecting) return;
            observer.disconnect();
            void readCache(String(roomId)).then((cached) => {
                if (!cancelled && cached?.length && !fetched.has(roomId)) setShapes(cached);
            });
            inTurn(async () => {
                if (cancelled) return;
                const fresh = await getExistingShapes(String(roomId));
                fetched.set(roomId, fresh);
                void writeCache(String(roomId), fresh);
                if (!cancelled) setShapes(fresh);
            }).catch(() => { /* the cached picture, or an empty frame, stays */ });
        }, { rootMargin: "300px" });
        observer.observe(canvas);
        return () => { cancelled = true; observer.disconnect(); };
    }, [roomId, count]);

    useEffect(() => {
        const canvas = ref.current;
        const ctx = canvas?.getContext("2d");
        const bounds = shapes && boundsOf(shapes);
        if (!canvas || !ctx || !bounds) return;
        let cancelled = false;
        const paint = () => {
            if (cancelled) return;
            const dpr = Math.min(2, window.devicePixelRatio || 1);
            const width = canvas.width = Math.round(canvas.clientWidth * dpr);
            const height = canvas.height = Math.round(canvas.clientHeight * dpr);
            const pad = 16 * dpr;
            const scale = Math.min((width - pad * 2) / (bounds.maxX - bounds.minX || 1), (height - pad * 2) / (bounds.maxY - bounds.minY || 1), 1.2 * dpr);
            ctx.fillStyle = BOARD_PALETTES[theme].background;
            ctx.fillRect(0, 0, width, height);
            ctx.setTransform(scale, 0, 0, scale, width / 2 - ((bounds.minX + bounds.maxX) / 2) * scale, height / 2 - ((bounds.minY + bounds.maxY) / 2) * scale);
            for (const shape of shapes) drawShape(ctx, shape, theme, scale);
        };
        document.fonts.load("20px Excalifont").then(paint, paint);
        return () => { cancelled = true; };
    }, [shapes, theme]);

    return (
        <canvas ref={ref} aria-hidden
            className="block aspect-[16/10] w-full bg-board transition-opacity duration-200"
            style={{ opacity: shapes || !count ? 1 : 0.5 }} />
    );
}

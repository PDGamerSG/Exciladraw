"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { drawDiagram, parseDiagram } from "@repo/common/diagram";
import type { Shape } from "@/draw/types";
import { useTheme } from "@/lib/theme";
import { paintPreview } from "./DiagramThumb";
import { Modal } from "./ui/modal";

const EXAMPLE = `flowchart LR
  user((User)) --> web[Web app<br>Next.js]
  web --> api[API]
  api --> ok{Cached?}
  ok -->|yes| cache[Redis]
  ok -->|no| db[(Postgres)]
  api -.-> queue[Job queue]:::dashed`;

/** Turns typed or pasted Mermaid text into shapes, with the result alongside. */
export function TextDiagramDialog({ action, onSubmit, onClose }: {
    /** What the button does, such as "Add to board". */
    action: string;
    onSubmit: (shapes: Shape[], title: string) => void | Promise<void>;
    onClose: () => void;
}) {
    const { theme } = useTheme();
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [text, setText] = useState(EXAMPLE);
    const [busy, setBusy] = useState(false);

    const result = useMemo(() => {
        try {
            const diagram = parseDiagram(text);
            return { shapes: drawDiagram(diagram), title: diagram.title ?? "", error: "" };
        } catch (e) {
            return { shapes: null, title: "", error: e instanceof Error ? e.message : "This text could not be read." };
        }
    }, [text]);

    useEffect(() => {
        const canvas = canvasRef.current;
        // a half-typed line keeps the last good picture instead of blanking it
        if (!canvas || !result.shapes) return;
        const { shapes } = result;
        paintPreview(canvas, shapes, theme, 20);
        let cancelled = false;
        if (!document.fonts.check("20px Excalifont")) document.fonts.load("20px Excalifont").then(() => { if (!cancelled) paintPreview(canvas, shapes, theme, 20); }, () => {});
        return () => { cancelled = true; };
    }, [result, theme]);

    async function submit(e?: FormEvent) {
        e?.preventDefault();
        if (!result.shapes || busy) return;
        setBusy(true);
        try { await onSubmit(result.shapes, result.title); } finally { setBusy(false); }
    }

    return (
        <Modal open onClose={onClose} title="Diagram from text" className="max-h-[calc(100dvh-2rem)] max-w-4xl overflow-y-auto"
            description="Write or paste a Mermaid flowchart. It is laid out for you, and every shape stays editable.">
            <form onSubmit={submit}>
                <div className="grid gap-3 md:grid-cols-2">
                    <textarea aria-label="Diagram text" value={text} spellCheck={false} onChange={(e) => setText(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit(); }}
                        className="h-48 resize-none rounded-xl border border-ink-700 bg-ink-900 p-3.5 font-mono text-xs leading-relaxed text-chalk-100 outline-none transition-colors focus:border-chalk-500 md:h-80" />
                    <canvas ref={canvasRef} role="img" aria-label="Preview of the diagram" className="h-48 w-full rounded-xl border border-ink-700 bg-board md:h-80" />
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                    <p role={result.error ? "alert" : undefined} className={result.error ? "text-[13px] text-destructive" : "text-xs leading-relaxed text-chalk-500"}>
                        {result.error || <><code>[box]</code> <code>{"{decision}"}</code> <code>((circle))</code> <code>--&gt;|label|</code> <code>-.-&gt;</code> <code>subgraph</code></>}
                    </p>
                    <div className="ml-auto flex gap-2">
                        <button type="button" onClick={onClose} className="inline-flex h-10 items-center rounded-xl px-4 text-[13px] text-chalk-300 transition-colors hover:bg-ink-800 hover:text-chalk-100">Cancel</button>
                        <button type="submit" disabled={!result.shapes || busy} className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-[13px] font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-50">
                            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {action}
                        </button>
                    </div>
                </div>
            </form>
        </Modal>
    );
}

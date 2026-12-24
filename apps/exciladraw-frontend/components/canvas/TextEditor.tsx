"use client";

import { useCallback, useEffect, useRef } from "react";
import { useTheme } from "@/lib/theme";
import { displayStyle } from "@/draw/theme";
import { fontStack } from "@/draw/render";
import type { TextEditRequest } from "@/draw/Board";

/**
 * The caret for the text tool. A textarea is floated over the canvas at the
 * point that was clicked, so typing happens in a real text field — with the
 * platform's own IME, selection and spellcheck — and only the finished string
 * is handed back to the board.
 */
export function TextEditor({
    request,
    onCommit,
    onCancel,
}: {
    request: TextEditRequest;
    onCommit: (value: string) => void;
    onCancel: () => void;
}) {
    const { theme } = useTheme();
    const ref = useRef<HTMLTextAreaElement>(null);
    const finished = useRef(false);
    const { fontSize, wrapWidth } = request;
    const labelling = wrapWidth !== undefined;

    const resize = useCallback(
        (el: HTMLTextAreaElement) => {
            el.style.width = "0";
            el.style.height = "0";
            el.style.width = `${labelling ? wrapWidth : Math.max(el.scrollWidth + 2, fontSize)}px`;
            el.style.height = `${el.scrollHeight}px`;
        },
        [fontSize, labelling, wrapWidth]
    );

    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        finished.current = false;
        el.focus({ preventScroll: true });
        el.select();
        resize(el);
    }, [request, resize]);

    function finish(action: () => void) {
        if (finished.current) return;
        finished.current = true;
        action();
    }

    const color = displayStyle(request.style, theme).strokeColor;

    return (
        <textarea
            ref={ref}
            defaultValue={request.value}
            spellCheck={false}
            rows={1}
            aria-label="Type a label"
            onInput={(e) => resize(e.currentTarget)}
            onBlur={(e) => {
                const { value } = e.currentTarget;
                finish(() => onCommit(value));
            }}
            onKeyDown={(e) => {
                e.stopPropagation();
                const { value } = e.currentTarget;
                if (e.key === "Escape") {
                    e.preventDefault();
                    finish(value.trim() ? () => onCommit(value) : onCancel);
                    return;
                }
                // enter adds a line; the note is finished with the modifier or
                // by clicking away, the way a sticky-note editor behaves
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    finish(() => onCommit(value));
                }
            }}
            style={{
                left: request.left,
                top: request.top,
                fontSize,
                fontFamily: fontStack(request.font),
                lineHeight: request.lineHeight,
                textAlign: request.align,
                color: color === "transparent" ? undefined : color,
                caretColor: "var(--amber-400)",
                transform: labelling ? "translate(-50%, -50%)" : undefined,
                whiteSpace: labelling ? "pre-wrap" : "pre",
                overflowWrap: labelling ? "break-word" : undefined,
            }}
            className="pointer-events-auto absolute z-20 resize-none overflow-hidden border-none bg-transparent p-0 outline-none focus-visible:outline-none"
        />
    );
}

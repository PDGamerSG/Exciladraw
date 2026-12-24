"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Copy, Download } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import type { Board } from "@/draw/Board";
import type { BoardTheme } from "@/draw/theme";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

/** Inlines the handwriting face, which nobody else's computer will have. */
async function handwritingCss() {
    try {
        const bytes = new Uint8Array(await (await fetch("/fonts/excalifont-latin.woff2")).arrayBuffer());
        let binary = "";
        for (const byte of bytes) binary += String.fromCharCode(byte);
        return `@font-face{font-family:Excalifont;src:url(data:font/woff2;base64,${btoa(binary)}) format("woff2")}`;
    } catch {
        return undefined;
    }
}

export function download(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Segments<T extends string | number>({ label, value, options, onChange }: {
    label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void;
}) {
    return (
        <div className="flex items-center justify-between gap-4">
            <span className="text-[13px] text-chalk-300">{label}</span>
            <div role="group" aria-label={label} className="flex rounded-lg border border-ink-700 bg-ink-900 p-0.5">
                {options.map((option) => (
                    <button key={option.value} type="button" aria-pressed={value === option.value} onClick={() => onChange(option.value)}
                        className={cn("h-7 rounded-md px-3 text-xs text-chalk-300 transition-colors duration-150 hover:text-chalk-100",
                            value === option.value && "bg-ink-700 text-chalk-100")}>
                        {option.label}
                    </button>
                ))}
            </div>
        </div>
    );
}

export function ExportDialog({ board, name, hasSelection, onClose }: {
    board: Board; name: string; hasSelection: boolean; onClose: () => void;
}) {
    const { theme } = useTheme();
    const [scope, setScope] = useState<"all" | "selection">(hasSelection ? "selection" : "all");
    const [look, setLook] = useState<BoardTheme>(theme);
    const [background, setBackground] = useState<"on" | "off">("on");
    const [scale, setScale] = useState(2);
    const [preview, setPreview] = useState("");
    const last = useRef("");

    const options = { selectionOnly: scope === "selection", theme: look, background: background === "on" };

    useEffect(() => {
        let cancelled = false;
        board.toPng({ selectionOnly: scope === "selection", theme: look, background: background === "on", scale: 1 }).then((blob) => {
            if (cancelled || !blob) return;
            URL.revokeObjectURL(last.current);
            last.current = URL.createObjectURL(blob);
            setPreview(last.current);
        });
        return () => { cancelled = true; };
    }, [board, scope, look, background]);
    useEffect(() => () => URL.revokeObjectURL(last.current), []);

    const file = name.replace(/[^\p{L}\p{N}-]+/gu, "-").replace(/^-+|-+$/g, "") || "diagram";

    async function run(action: () => Promise<void>, failure: string) {
        try { await action(); } catch { toast.error(failure); }
    }
    const png = async () => {
        const blob = await board.toPng({ ...options, scale });
        if (!blob) throw new Error("nothing to export");
        return blob;
    };

    const secondary = "inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-ink-700 px-3.5 text-[13px] text-chalk-300 transition-colors duration-150 hover:border-ink-600 hover:bg-ink-800 hover:text-chalk-100";

    return (
        <Modal open onClose={onClose} title="Export" className="max-w-2xl">
            <div className="grid gap-5 sm:grid-cols-[1fr_260px]">
                <div className={cn("flex h-56 items-center justify-center overflow-hidden rounded-xl border border-ink-700 p-3 sm:h-72",
                    look === "dark" ? "bg-[#121212]" : "bg-[#faf9f6]")}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- a blob made on this page */}
                    {preview && <img src={preview} alt="Preview of the exported drawing" className="max-h-full max-w-full object-contain" />}
                </div>
                <div className="flex flex-col gap-3">
                    {hasSelection && <Segments label="Include" value={scope} onChange={setScope} options={[{ value: "selection", label: "Selection" }, { value: "all", label: "Board" }]} />}
                    <Segments label="Colours" value={look} onChange={setLook} options={[{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }]} />
                    <Segments label="Background" value={background} onChange={setBackground} options={[{ value: "on", label: "Filled" }, { value: "off", label: "None" }]} />
                    <Segments label="PNG size" value={scale} onChange={setScale} options={[1, 2, 3].map((value) => ({ value, label: `${value}×` }))} />
                    <div className="mt-auto grid gap-2 pt-3">
                        <button type="button" onClick={() => run(async () => { download(await png(), `${file}.png`); onClose(); }, "Couldn't make the PNG. Try a smaller size.")}
                            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-primary text-[13px] font-medium text-primary-foreground transition-colors duration-150 hover:bg-primary-hover">
                            <Download className="h-4 w-4" /> Download PNG
                        </button>
                        <button type="button" className={secondary}
                            onClick={() => run(async () => {
                                // Safari only allows this if the write starts inside the click
                                await navigator.clipboard.write([new ClipboardItem({ "image/png": png() })]);
                                toast.success("PNG copied");
                                onClose();
                            }, "This browser blocked copying images. Download the PNG instead.")}>
                            <Copy className="h-4 w-4" /> Copy PNG
                        </button>
                        <div className="grid grid-cols-2 gap-2">
                            <button type="button" className={secondary}
                                onClick={() => run(async () => {
                                    const svg = board.toSvg({ ...options, fontCss: await handwritingCss() });
                                    if (svg) download(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }), `${file}.svg`);
                                    onClose();
                                }, "Couldn't make the SVG.")}>SVG</button>
                            <button type="button" className={secondary}
                                onClick={() => run(async () => {
                                    download(new Blob([board.toExcalidraw(options.selectionOnly)], { type: "application/json" }), `${file}.excalidraw`);
                                    onClose();
                                }, "Couldn't write the file.")}>Excalidraw</button>
                        </div>
                    </div>
                </div>
            </div>
        </Modal>
    );
}

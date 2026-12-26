"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { CloudOff, Download, LayoutTemplate, Loader2, Save, Share2, Workflow } from "lucide-react";
import { toast } from "sonner";
import { diagramFromText, editDiagram, type DiagramEdit } from "@repo/common/diagram";
import { splitRoomName } from "@repo/common/types";
import { Board, type BoardSocket, type Peer, type Tool, type TextEditRequest } from "@/draw/Board";
import type { BoardConnection } from "@/draw/connection";
import { DEFAULT_STYLE, DEFAULT_TOOL_OPTIONS, NEW_SHAPE_STYLE, type Shape, type ShapeStyle, type ToolOptions } from "@/draw/types";
import { MAX_DOCUMENT_BYTES, parseDocument } from "@/draw/document";
import type { BoardTemplate } from "@/draw/templates";
import { currentUserId } from "@/lib/session";
import { useTheme } from "@/lib/theme";
import { TooltipProvider, Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { Toolbar } from "./canvas/Toolbar";
import { StylePanel, type PanelScope } from "./canvas/StylePanel";
import { ViewControls, createZoomStore } from "./canvas/ViewControls";
import { Presence } from "./canvas/Presence";
import { BoardMenu } from "./canvas/BoardMenu";
import { ShareDialog } from "./canvas/ShareDialog";
import { ShortcutsDialog } from "./canvas/ShortcutsDialog";
import { TextEditor } from "./canvas/TextEditor";
import { TemplateDialog } from "./canvas/TemplateDialog";
import { ExportDialog, download } from "./canvas/ExportDialog";
import { RenameDialog } from "./RenameDialog";
import { AccountMenu } from "./AccountMenu";
import { TextDiagramDialog } from "./TextDiagramDialog";
import { ThemeControl } from "./ThemeControl";
import { Mark } from "./Wordmark";
import type { RoomInfo } from "./RoomCanvas";

export type { Tool };

const KEY_TO_TOOL: Record<string, Tool> = {
    v: "select", "1": "select",
    h: "hand", "2": "hand",
    r: "rect", "3": "rect",
    d: "diamond", "4": "diamond",
    o: "ellipse", "5": "ellipse",
    a: "arrow", "6": "arrow",
    l: "line", "7": "line",
    p: "pencil", "8": "pencil",
    t: "text", "9": "text",
    e: "eraser", "0": "eraser",
};

const SCOPES: Partial<Record<Tool, PanelScope>> = {
    rect: { boxes: true, lines: false, arrows: false, text: false, strokes: false },
    diamond: { boxes: true, lines: false, arrows: false, text: false, strokes: false },
    ellipse: { boxes: true, lines: false, arrows: false, text: false, strokes: false },
    arrow: { boxes: false, lines: true, arrows: true, text: false, strokes: false },
    line: { boxes: false, lines: true, arrows: false, text: false, strokes: false },
    pencil: { boxes: false, lines: false, arrows: false, text: false, strokes: true },
    text: { boxes: false, lines: false, arrows: false, text: true, strokes: false },
};

/** The pen you left with is the pen you pick up again next time. */
const PEN_KEY = "exciladraw-pen";
type Pen = { style: ShapeStyle; options: ToolOptions; grid: boolean };

function readPen(): Pen {
    const fresh = { style: NEW_SHAPE_STYLE, options: DEFAULT_TOOL_OPTIONS, grid: true };
    try {
        const saved = JSON.parse(localStorage.getItem(PEN_KEY) ?? "{}") as Partial<Pen>;
        return {
            style: { ...fresh.style, ...saved.style, paperInk: undefined },
            options: { ...fresh.options, ...saved.options },
            grid: saved.grid ?? true,
        };
    } catch {
        return fresh;
    }
}

type Connection = BoardSocket & EventTarget & Pick<BoardConnection, "state" | "pending">;

function subscribeTo(socket: Connection) {
    return (listener: () => void) => {
        socket.addEventListener("state", listener);
        return () => socket.removeEventListener("state", listener);
    };
}

/** Says nothing while all is well, and what is happening when it is not. */
function ConnectionNote({ socket }: { socket: Connection }) {
    const subscribe = useMemo(() => subscribeTo(socket), [socket]);
    const status = useSyncExternalStore(subscribe, () => `${socket.state}:${socket.pending}`, () => "live:0");
    const [state, pending] = status.split(":");

    useEffect(() => {
        if (pending === "0") return;
        const warn = (e: BeforeUnloadEvent) => e.preventDefault();
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, [pending]);

    if (state === "live" || (state === "connecting" && pending === "0")) return null;
    return (
        <div role="status" className="flex h-9 items-center gap-2 whitespace-nowrap px-1.5 text-xs text-chalk-300">
            <CloudOff className="h-3.5 w-3.5 text-mark-400" aria-hidden />
            <span className="hidden xl:inline">
                {state === "denied" ? "You can't edit this board"
                    : pending === "0" ? "Reconnecting…"
                        : `${state === "connecting" ? "Connecting" : "Offline"}, ${pending} ${pending === "1" ? "change" : "changes"} waiting`}
            </span>
        </div>
    );
}

export function Canvas({ roomId, socket, room, onRenamed, onSave }: {
    roomId: string;
    socket: Connection;
    room: RoomInfo | null;
    onRenamed?: (name: string) => void;
    /** Given for a board kept only in this browser: moves it to the account, or answers false. */
    onSave?: (shapes: Shape[]) => Promise<boolean>;
}) {
    const { theme } = useTheme();
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const importRef = useRef<HTMLInputElement>(null);
    const [board, setBoard] = useState<Board | null>(null);
    const [zoomStore] = useState(createZoomStore);

    const [selectedTool, setSelectedTool] = useState<Tool>("select");
    const [locked, setLocked] = useState(false);
    const lockedRef = useRef(false);
    const [selection, setSelection] = useState<Shape[]>([]);
    const [history, setHistory] = useState({ canUndo: false, canRedo: false });
    const [peers, setPeers] = useState<Peer[]>([]);
    const [textEdit, setTextEdit] = useState<TextEditRequest | null>(null);
    const [pen, setPen] = useState<Pen>({ style: NEW_SHAPE_STYLE, options: DEFAULT_TOOL_OPTIONS, grid: true });
    const [shapeCount, setShapeCount] = useState(0);
    const [ready, setReady] = useState(false);
    const [dialog, setDialog] = useState<"share" | "shortcuts" | "templates" | "export" | "rename" | "text" | null>(null);
    const closeDialog = useCallback(() => setDialog(null), []);
    const [saving, setSaving] = useState(false);
    const home = onSave ? "/" : "/room";

    const name = room ? splitRoomName(room.slug) : null;

    const pageTitle = name && `${name.title} · Exciladraw`;
    useEffect(() => {
        if (!pageTitle) return;
        const apply = () => { if (document.title !== pageTitle) document.title = pageTitle; };
        apply();
        // the page's own title can arrive after the board has been named
        const observer = new MutationObserver(apply);
        observer.observe(document.head, { childList: true, subtree: true, characterData: true });
        return () => observer.disconnect();
    }, [pageTitle]);

    useEffect(() => { lockedRef.current = locked; }, [locked]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const next = new Board(canvas, roomId, socket, {
            onCameraChange: (camera) => zoomStore.set(camera.zoom),
            onSelectionChange: setSelection,
            onHistoryChange: setHistory,
            onPeersChange: setPeers,
            onShapeCountChange: setShapeCount,
            onTextEdit: setTextEdit,
            onNotice: (message, error) => (error ? toast.error(message) : toast(message)),
            onLoad: (error) => {
                setReady(!error);
                if (error) toast.error(error, { duration: Infinity });
            },
            // a shape tool is a one-shot: after drawing, you almost always want
            // to grab what you just made rather than draw a second one
            onToolFinished: () => { if (!lockedRef.current) setSelectedTool("select"); },
        });
        const saved = readPen();
        next.setStyle(saved.style);
        next.setOptions(saved.options);
        next.setGrid(saved.grid);
        setPen(saved);
        setBoard(next);

        const resize = () => {
            // the tools drop to a second row when there is no room beside the name
            next.setInsets({ top: (window.innerWidth < 1024 ? 104 : 56) + 52, bottom: 60 });
            next.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1);
        };
        resize();
        window.addEventListener("resize", resize);

        return () => {
            window.removeEventListener("resize", resize);
            next.destroy();
            setBoard(null);
        };
    }, [roomId, socket, zoomStore]);

    useEffect(() => { board?.setTool(selectedTool); }, [board, selectedTool]);
    useEffect(() => { board?.setTheme(theme); }, [board, theme]);

    const changePen = useCallback((patch: { style?: Partial<ShapeStyle>; options?: Partial<ToolOptions>; grid?: boolean }) => {
        if (patch.style) board?.setStyle(patch.style);
        if (patch.options) board?.setOptions(patch.options);
        if (patch.grid !== undefined) board?.setGrid(patch.grid);
        setPen((prev) => {
            const next = {
                style: { ...prev.style, ...patch.style },
                options: { ...prev.options, ...patch.options },
                grid: patch.grid ?? prev.grid,
            };
            try { localStorage.setItem(PEN_KEY, JSON.stringify(next)); } catch { /* the pen just resets next visit */ }
            return next;
        });
    }, [board]);

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement | null;
            if (target?.closest?.('[role="dialog"], [role="menu"], select, input, textarea') || target?.isContentEditable) return;
            if (!board) return;

            const run = (action: () => void) => { e.preventDefault(); action(); };
            if (e.ctrlKey || e.metaKey) {
                if (e.key === "=" || e.key === "+") run(() => board.setZoom(board.getCamera().zoom * 1.2));
                else if (e.key === "-") run(() => board.setZoom(board.getCamera().zoom / 1.2));
                else if (e.key === "0") run(() => board.setZoom(1));
                else if (e.key === "'") run(() => changePen({ grid: !pen.grid }));
                else if (e.shiftKey && e.key.toLowerCase() === "e") run(() => setDialog("export"));
                return;
            }
            if (e.altKey) return;
            if (e.shiftKey && e.code === "Digit1") return run(() => board.zoomToFit());
            if (e.key === "?") return run(() => setDialog("shortcuts"));
            if (e.shiftKey) return;
            if (e.key.toLowerCase() === "q") return setLocked((on) => !on);
            if (e.key === "Escape") return setSelectedTool("select");

            const tool = KEY_TO_TOOL[e.key.toLowerCase()];
            if (tool) setSelectedTool(tool);
        };

        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [board, changePen, pen.grid]);

    const fileName = (name?.title || `board-${roomId}`).replace(/[^\p{L}\p{N}-]+/gu, "-");

    function saveBoard(selectionOnly = false) {
        try {
            const text = board?.toDocument(selectionOnly);
            if (text) download(new Blob([text], { type: "application/json" }), `${fileName}${selectionOnly ? "-selection" : ""}.exciladraw.json`);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not save this board.");
        }
    }

    const saveToAccount = useCallback(async () => {
        if (!board || !onSave) return;
        setSaving(true);
        try {
            // cleared here and in other tabs, which would otherwise bring it back
            if (await onSave(JSON.parse(board.toDocument()).shapes as Shape[])) board.clearBoard();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not save this board.");
        } finally {
            setSaving(false);
        }
    }, [board, onSave]);

    // back from signing in to save: finish what the button started
    const resumed = useRef(false);
    useEffect(() => {
        if (!onSave || !ready || !shapeCount || resumed.current) return;
        resumed.current = true;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the address is only known in the browser
        if (currentUserId() && new URLSearchParams(window.location.search).has("save")) void saveToAccount();
    }, [onSave, ready, shapeCount, saveToAccount]);

    async function openFile(file: File) {
        if (!board) return;
        try {
            if (file.size > MAX_DOCUMENT_BYTES) throw new Error("This file is too large. Choose a drawing under 5 MB.");
            const shapes = parseDocument(await file.text());
            board.insertShapes(shapes);
            setSelectedTool("select");
            toast(`Added ${shapes.length} shapes. Undo removes them again.`);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not read this file.");
        }
    }

    function insertTemplate(template: BoardTemplate) {
        try {
            board?.insertShapes(template.shapes);
            setSelectedTool("select");
            toast(`${template.name} added. Double-click a label to edit it.`);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not add this template.");
        }
        setDialog(null);
    }

    function copyText() {
        navigator.clipboard.writeText(board?.toText(selection.length > 0) ?? "")
            .then(() => toast("Copied as Mermaid text."), () => toast.error("This browser blocked the clipboard."));
    }

    function addFromText(shapes: Shape[]) {
        try {
            board?.insertShapes(shapes);
            setSelectedTool("select");
            setDialog(null);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not add this diagram.");
        }
    }

    // an assistant driving this page can work in words instead of by dragging
    useEffect(() => {
        if (!board || !ready) return;
        const tools = {
            help: "read() returns the board as Mermaid text. draw(text) adds a flowchart. edit([{op:'set_text'|'remove'|'connect'|'disconnect'|'add_box', ...}]) changes it in place. shapes() returns the raw shapes. await png({ theme: 'light', scale: 2 }) returns a picture as a data URL.",
            read: () => board.toText(),
            draw: (text: string) => { board.insertShapes(diagramFromText(text)); return board.toText(); },
            edit: (edits: DiagramEdit[]) => { board.transform((shapes) => editDiagram(shapes, edits)); return board.toText(); },
            shapes: () => JSON.parse(board.toDocument()).shapes as Shape[],
            png: async (options: { theme?: "light" | "dark"; scale?: number; background?: boolean } = {}) => {
                await document.fonts.load("20px Excalifont");
                const blob = await board.toPng(options);
                return blob && new Promise<string>((resolve) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(String(reader.result));
                    reader.readAsDataURL(blob);
                });
            },
        };
        Object.assign(window, { exciladraw: tools });
        return () => { delete (window as { exciladraw?: unknown }).exciladraw; };
    }, [board, ready]);

    // with something selected the panel shows that shape's own settings, and
    // otherwise what the next one will be drawn with
    const scope = useMemo<PanelScope | null>(() => {
        if (!selection.length) return SCOPES[selectedTool] ?? null;
        const has = (...types: Shape["type"][]) => selection.some((shape) => types.includes(shape.type));
        return { boxes: has("rect", "diamond", "circle"), lines: has("line", "arrow"), arrows: has("arrow"), text: has("text"), strokes: has("pencil") };
    }, [selection, selectedTool]);

    const shown = useMemo(() => {
        const [first] = selection;
        if (!first) return pen;
        const text = selection.find((shape) => shape.type === "text");
        const arrow = selection.find((shape) => shape.type === "arrow");
        return {
            style: { ...DEFAULT_STYLE, ...first.style },
            options: {
                ...pen.options,
                ...(text?.type === "text" && { font: text.font ?? "sans", fontSize: text.fontSize, align: text.align ?? "left" }),
                ...(arrow?.type === "arrow" && { startHead: arrow.startHead ?? "none", endHead: arrow.endHead ?? "arrow" }),
            },
        };
    }, [selection, pen]);

    const selectedCount = selection.filter((s) => !(s.type === "text" && s.containerId && selection.some((o) => o.id === s.containerId))).length;

    const mainButton = "mx-1 inline-flex h-9 shrink-0 items-center gap-2 rounded-lg bg-primary px-3 text-[13px] font-medium text-primary-foreground transition-[background-color,transform,opacity] duration-150 hover:bg-primary-hover disabled:opacity-40";

    return (
        <TooltipProvider delayDuration={400}>
            <div
                className="relative h-dvh w-screen overflow-hidden bg-board"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                    e.preventDefault();
                    const file = e.dataTransfer.files[0];
                    if (file) void openFile(file);
                }}
            >
                <canvas
                    ref={canvasRef}
                    aria-label={name ? `Drawing board: ${name.title}` : "Drawing board"}
                    className={cn("block touch-none", saving && "pointer-events-none")}
                />
                <input ref={importRef} type="file" accept=".json,.exciladraw,.excalidraw" className="hidden" aria-label="Open a drawing"
                    onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) void openFile(file);
                    }} />

                {!ready && shapeCount === 0 && (
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3.5" role="status">
                        <span className="h-7 w-7 animate-spin rounded-full border-2 border-ink-700 border-t-mark-400" aria-hidden />
                        <p className="text-[13px] text-chalk-500">Opening the board</p>
                    </div>
                )}

                {ready && shapeCount === 0 && selectedTool === "select" && !textEdit && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6">
                        <div className="max-w-sm text-center">
                            <h1 className="font-display text-xl font-semibold tracking-tight text-chalk-100">Nothing drawn yet</h1>
                            <p className="mt-2 text-sm leading-relaxed text-chalk-300">Pick a tool above, paste from Excalidraw, or drop a drawing here.</p>
                            <button type="button" onClick={() => setDialog("templates")}
                                className="pointer-events-auto mt-5 inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors duration-150 hover:bg-primary-hover">
                                <LayoutTemplate className="h-4 w-4" /> Start from a template
                            </button>
                            <button type="button" onClick={() => setDialog("text")}
                                className="pointer-events-auto ml-2 mt-2 inline-flex h-10 items-center gap-2 rounded-xl border border-ink-700 bg-ink-900 px-4 text-sm text-chalk-100 transition-colors duration-150 hover:border-ink-600 hover:bg-ink-850">
                                <Workflow className="h-4 w-4" /> Write it as text
                            </button>
                        </div>
                    </div>
                )}

                {textEdit && (
                    <TextEditor
                        request={textEdit}
                        onCommit={(value) => {
                            board?.commitText(value);
                            if (!locked) setSelectedTool("select");
                        }}
                        onCancel={() => {
                            board?.cancelText();
                            if (!locked) setSelectedTool("select");
                        }}
                    />
                )}

                {/* One bar holds everything about the board: what it is on the left,
                    what you draw with in the middle, who and where to on the right. */}
                <header className="fixed inset-x-0 top-0 z-20 border-b border-ink-800 bg-ink-950">
                    <div className="grid h-14 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-2 sm:px-3 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
                        <div className="flex min-w-0 items-center gap-1">
                            <Link href={home} aria-label={onSave ? "Home" : "Your diagrams"} title={onSave ? "Home" : "Your diagrams"} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-chalk-100 transition-colors duration-150 hover:bg-ink-800">
                                <Mark className="h-[22px] w-[22px] text-iris" />
                            </Link>
                            <BoardMenu
                                home={home}
                                onExport={() => setDialog("export")}
                                onRename={room?.isAdmin ? () => setDialog("rename") : undefined}
                                onToggleGrid={() => changePen({ grid: !pen.grid })}
                                gridVisible={pen.grid}
                                onTemplates={() => setDialog("templates")}
                                onFromText={() => setDialog("text")}
                                onCopyText={copyText}
                                onImport={() => importRef.current?.click()}
                                onSave={() => saveBoard()}
                                onSaveSelection={() => saveBoard(true)}
                                canSaveSelection={selection.length > 0}
                                ready={ready}
                                onClearBoard={() => board?.clearBoard()}
                                onShowShortcuts={() => setDialog("shortcuts")}
                                canClear={shapeCount > 0}
                            />
                            {name && (
                                <button type="button" disabled={!room?.isAdmin} onClick={() => setDialog("rename")} title={room?.isAdmin ? `Rename ${name.title}` : name.title}
                                    className="flex h-9 min-w-0 flex-col justify-center rounded-lg px-2 text-left transition-colors duration-150 enabled:hover:bg-ink-800">
                                    <span className="w-full truncate text-[13px] font-medium leading-tight text-chalk-100">{name.title}</span>
                                    {name.section && <span className="w-full truncate text-[11px] leading-tight text-chalk-500">{name.section}</span>}
                                </button>
                            )}
                            {onSave && <span className="hidden truncate px-2 text-xs text-chalk-500 sm:block">Kept in this browser only</span>}
                        </div>

                        <div className="hidden lg:block">
                            <Toolbar selectedTool={selectedTool} setSelectedTool={setSelectedTool} locked={locked} setLocked={setLocked} />
                        </div>

                        <div className="flex items-center justify-end gap-1">
                            <ConnectionNote socket={socket} />
                            <Presence peers={peers} />
                            <ThemeControl className="hidden rounded-lg sm:inline-flex" />
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <button type="button" aria-label="Export" onClick={() => setDialog("export")} disabled={!ready || !shapeCount}
                                        className="hidden h-9 w-9 items-center justify-center rounded-lg text-chalk-300 transition-colors duration-150 hover:bg-ink-800 hover:text-chalk-100 disabled:opacity-40 sm:flex">
                                        <Download className="h-4 w-4" />
                                    </button>
                                </TooltipTrigger>
                                <TooltipContent side="bottom">Export</TooltipContent>
                            </Tooltip>
                            {onSave ? (
                                <button type="button" aria-label="Save to your diagrams" title="Save to your diagrams" onClick={() => void saveToAccount()} disabled={!ready || !shapeCount || saving} className={mainButton}>
                                    {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
                                </button>
                            ) : (
                                <button type="button" aria-label="Share board" onClick={() => setDialog("share")} className={mainButton}>
                                    <Share2 className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Share</span>
                                </button>
                            )}
                            <AccountMenu />
                        </div>
                    </div>
                    <div className="flex h-12 items-center overflow-x-auto border-t border-ink-800 px-1.5 [scrollbar-width:none] lg:hidden">
                        <div className="mx-auto"><Toolbar selectedTool={selectedTool} setSelectedTool={setSelectedTool} locked={locked} setLocked={setLocked} /></div>
                    </div>
                </header>

                {scope && !textEdit && (
                    <div className="pointer-events-none fixed inset-x-2 top-[6.75rem] z-10 flex justify-center lg:top-16">
                        <StylePanel
                            style={shown.style}
                            options={shown.options}
                            scope={scope}
                            setStyle={(style) => changePen({ style })}
                            setOptions={(options) => changePen({ options })}
                            editingCount={selectedCount}
                            grouped={selection.some((shape) => shape.groups?.length)}
                            actions={{
                                toFront: () => board?.moveLayer("front"),
                                toBack: () => board?.moveLayer("back"),
                                duplicate: () => board?.duplicateSelection(),
                                remove: () => board?.deleteSelection(),
                                group: () => board?.group(),
                                ungroup: () => board?.ungroup(),
                                arrange: (action) => board?.arrangeSelection(action),
                            }}
                        />
                    </div>
                )}

                <div className="pointer-events-none fixed bottom-3 left-3 sm:bottom-4 sm:left-4">
                    <ViewControls
                        store={zoomStore}
                        onZoomIn={() => board?.setZoom(board.getCamera().zoom * 1.2)}
                        onZoomOut={() => board?.setZoom(board.getCamera().zoom / 1.2)}
                        onZoomReset={() => board?.setZoom(1)}
                        onZoomToFit={() => board?.zoomToFit()}
                        onUndo={() => board?.undo()}
                        onRedo={() => board?.redo()}
                        canUndo={history.canUndo}
                        canRedo={history.canRedo}
                    />
                </div>

                <button
                    type="button"
                    onClick={() => setDialog("shortcuts")}
                    className="panel fixed bottom-3 right-3 hidden h-8 items-center rounded-xl px-3 font-mono text-[11px] text-chalk-500 transition-colors duration-150 hover:text-chalk-100 sm:bottom-4 sm:right-4 sm:flex"
                >
                    ? shortcuts
                </button>

                <ShareDialog open={dialog === "share"} onClose={closeDialog} inviteCode={room?.inviteCode} roomName={name?.title} />
                <ShortcutsDialog open={dialog === "shortcuts"} onClose={closeDialog} />
                <TemplateDialog open={dialog === "templates"} onClose={closeDialog} onInsert={insertTemplate} />
                {dialog === "text" && <TextDiagramDialog action="Add to board" onSubmit={addFromText} onClose={closeDialog} />}
                {dialog === "export" && board && (
                    <ExportDialog board={board} name={name?.title ?? fileName} hasSelection={selection.length > 0} onClose={closeDialog} />
                )}
                {dialog === "rename" && room && onRenamed && (
                    <RenameDialog roomId={room.id} name={room.slug} sections={name?.section ? [name.section] : []} onClose={closeDialog} onRenamed={onRenamed} />
                )}
            </div>
        </TooltipProvider>
    );
}

import { textFromDiagram } from "@repo/common/diagram";
import { ShapeSchema } from "@repo/common/types";
import { arrangeShapes, type Arrangement } from "./arrange";
import { readCache, writeCache } from "./cache";
import { isClipboardField, readClipboard } from "./clipboard";
import { prepareInsertion, serializeDocument } from "./document";
import { toExcalidraw } from "./excalidraw";
import { boundsIntersect, boundsOf, hitTest, linePoints, pointInBounds, resizeShape, shapeBounds } from "./geometry";
import { getExistingShapes } from "./http";
import { compiledPaths, moveShape } from "./path";
import {
    attachEnds, bindTarget, cloneShapes, fitLabel, followers, isBox, isLinear, middleOf, topGroup, type Measure
} from "./relations";
import {
    drawBindTarget, drawCursor, drawGrid, drawLineHandles, drawMarquee, drawSelection, drawShape,
    fontFor, handlePositions, peerColor, setFontFamily, type HandleId
} from "./render";
import { TextSprites } from "./sprites";
import { toSvg } from "./svg";
import { BOARD_PALETTES, restyle, type BoardTheme } from "./theme";
import {
    DEFAULT_STYLE, DEFAULT_TOOL_OPTIONS, MAX_ZOOM, MIN_ZOOM, NEW_SHAPE_STYLE, newShapeId,
    type Bounds, type Camera, type LinearShape, type Point, type Shape, type ShapeStyle, type TextFont, type TextShape, type ToolOptions
} from "./types";

export type Tool =
    | "select"
    | "hand"
    | "rect"
    | "diamond"
    | "ellipse"
    | "arrow"
    | "line"
    | "pencil"
    | "text"
    | "eraser";

export type Peer = { userId: string; name: string };

export type TextEditRequest = {
    value: string;
    /** Screen position of the text's corner, or of its centre inside a shape. */
    left: number;
    top: number;
    fontSize: number;
    lineHeight: number;
    font: TextFont;
    align: ToolOptions["align"];
    style: ShapeStyle;
    /** Set when labelling a shape: how wide the text may run before wrapping. */
    wrapWidth?: number;
};

export type ExportOptions = {
    selectionOnly?: boolean;
    theme?: BoardTheme;
    background?: boolean;
    scale?: number;
    fontCss?: string;
};

export type LayerMove = "front" | "back";

export type BoardCallbacks = {
    onCameraChange?: (camera: Camera) => void;
    onSelectionChange?: (shapes: Shape[]) => void;
    onHistoryChange?: (state: { canUndo: boolean; canRedo: boolean }) => void;
    onPeersChange?: (peers: Peer[]) => void;
    onShapeCountChange?: (count: number) => void;
    onTextEdit?: (request: TextEditRequest | null) => void;
    onLoad?: (error?: string) => void;
    onNotice?: (message: string, error: boolean) => void;
    /** Fires when a one-shot tool has finished, so the UI can fall back to select. */
    onToolFinished?: () => void;
};

/** What the board needs from its connection; a bare WebSocket also fits. */
export type BoardSocket = Pick<WebSocket, "readyState" | "addEventListener" | "removeEventListener"> & {
    send(data: string): void;
    /** Edits the server may not have stored yet, laid over what it returns. */
    unconfirmed?(): Map<string, Shape | null>;
    /** For a board no server knows about: the shapes kept in this browser. */
    stored?(): Promise<Shape[]>;
};

/**
 * One reversible edit, as the shapes before and after it. A shape on only one
 * side was added or removed, so undo is the same step with the sides swapped.
 */
type Op = { before: Shape[]; after: Shape[] };

type Gesture =
    | { kind: "none" }
    | { kind: "draw"; start: Point; points: Point[]; preview: Shape | null }
    | { kind: "pan"; startScroll: Point; origin: Point }
    | { kind: "move"; origin: Point; ids: Set<string>; dx: number; dy: number; attached: Shape[]; anchors: Shape[]; moved: boolean; narrowTo: string | null }
    | { kind: "resize"; handle: HandleId; from: Bounds; shapes: Shape[]; moved: boolean }
    | { kind: "line"; original: LinearShape; index: number; insert: boolean; moved: boolean }
    | { kind: "marquee"; origin: Point; box: Bounds; base: Set<string> }
    | { kind: "erase"; erased: Shape[] }
    | { kind: "pinch"; distance: number; center: Point; camera: Camera };

const HISTORY_LIMIT = 200;
const CURSOR_INTERVAL_MS = 50;
/** Below this many pixels of movement a drag is treated as a click. */
const CLICK_SLOP = 4;
/** Fewer labels than this are quick enough to letter afresh on every frame. */
const SPRITES_FROM = 150;
/** On a crowded board, outlines are drawn plainly while a zoom is under way. */
const IN_MOTION = 0.4;
/** How long after the last zoom step the view counts as settled. */
const ZOOM_SETTLE_MS = 140;
/** How close to a box, in pixels, an arrow end has to land to attach to it. */
const BIND_REACH = 14;

const TOOL_CURSORS: Partial<Record<Tool, string>> = { select: "default", hand: "grab", text: "text", eraser: "cell" };
const HANDLE_CURSORS: Record<HandleId, string> = {
    nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize",
    n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize"
};

export class Board {
    private canvas: HTMLCanvasElement;
    private ctx: CanvasRenderingContext2D;
    private roomId: string;
    private socket: BoardSocket;
    private callbacks: BoardCallbacks;

    private shapes: Shape[] = [];
    private byId = new Map<string, Shape>();
    private selected = new Set<string>();
    /** Stand-ins drawn instead of the stored shapes while a drag is going on. */
    private preview = new Map<string, Shape>();

    private camera: Camera = { scrollX: 0, scrollY: 0, zoom: 1 };
    private width = 0;
    private height = 0;
    private dpr = 1;

    /** How much of the window the bars cover, so nothing is framed behind them. */
    private insets = { top: 0, bottom: 0 };

    private theme: BoardTheme = "dark";
    private gridVisible = true;

    private tool: Tool = "select";
    private style: ShapeStyle = { ...NEW_SHAPE_STYLE };
    private options: ToolOptions = { ...DEFAULT_TOOL_OPTIONS };
    private copiedStyle: ShapeStyle | null = null;

    private undoStack: Op[] = [];
    private redoStack: Op[] = [];

    private peers = new Map<string, Peer>();
    private cursors = new Map<string, { x: number; y: number; name: string; at: number }>();
    private lastCursorSentAt = 0;

    /** What the current pointer drag is doing, if anything. */
    private gesture: Gesture = { kind: "none" };
    private touches = new Map<number, Point>();
    /** Last known pointer position on the board, where a paste lands. */
    private pointer: Point | null = null;
    private bindHint: Shape | null = null;

    private editing: { shapeId: string | null; containerId: string | null; world: Point } | null = null;

    private sprites = new TextSprites();
    private zoomTimer: ReturnType<typeof setTimeout> | null = null;
    private warmTimer: ReturnType<typeof setTimeout> | null = null;

    private spaceHeld = false;
    private frame: number | null = null;
    private destroyed = false;
    private loaded = false;
    private cursorSweep: ReturnType<typeof setInterval> | null = null;
    private saveTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(
        canvas: HTMLCanvasElement,
        roomId: string,
        socket: BoardSocket,
        callbacks: BoardCallbacks = {}
    ) {
        this.canvas = canvas;
        // the board always paints its own background, and an opaque canvas
        // spares the compositor a blend on every frame
        const ctx = canvas.getContext("2d", { alpha: false });
        if (!ctx) throw new Error("This browser cannot render a 2d canvas");
        this.ctx = ctx;
        this.roomId = roomId;
        this.socket = socket;
        this.callbacks = callbacks;

        setFontFamily(getComputedStyle(canvas).fontFamily);
        this.attach();
        void this.loadShapes();
        if (typeof document !== "undefined" && document.fonts) {
            // text painted before the face arrives uses the fallback
            void document.fonts.load("20px Excalifont").then(() => this.requestRender(), () => {});
        }

        // a collaborator who closes the tab mid-stroke leaves a cursor behind,
        // so anything that has stopped moving for a while is dropped
        this.cursorSweep = setInterval(() => {
            const cutoff = Date.now() - 8000;
            let changed = false;
            for (const [userId, cursor] of this.cursors) {
                if (cursor.at < cutoff) {
                    this.cursors.delete(userId);
                    changed = true;
                }
            }
            if (changed) this.requestRender();
        }, 4000);
    }

    /* ── lifecycle ─────────────────────────────────────────────────────── */

    private attach() {
        this.canvas.addEventListener("pointerdown", this.onPointerDown);
        this.canvas.addEventListener("pointermove", this.onPointerMove);
        this.canvas.addEventListener("pointerup", this.onPointerUp);
        this.canvas.addEventListener("pointercancel", this.onPointerUp);
        this.canvas.addEventListener("wheel", this.onWheel, { passive: false });
        this.canvas.addEventListener("dblclick", this.onDoubleClick);
        this.canvas.addEventListener("contextmenu", this.onContextMenu);
        window.addEventListener("keydown", this.onKeyDown);
        window.addEventListener("keyup", this.onKeyUp);
        window.addEventListener("blur", this.onWindowBlur);
        window.addEventListener("copy", this.onCopy);
        window.addEventListener("cut", this.onCut);
        window.addEventListener("paste", this.onPaste);
        this.socket.addEventListener("message", this.onSocketMessage as EventListener);
        this.socket.addEventListener("reconnected", this.onReconnected);
    }

    destroy() {
        this.destroyed = true;
        this.canvas.removeEventListener("pointerdown", this.onPointerDown);
        this.canvas.removeEventListener("pointermove", this.onPointerMove);
        this.canvas.removeEventListener("pointerup", this.onPointerUp);
        this.canvas.removeEventListener("pointercancel", this.onPointerUp);
        this.canvas.removeEventListener("wheel", this.onWheel);
        this.canvas.removeEventListener("dblclick", this.onDoubleClick);
        this.canvas.removeEventListener("contextmenu", this.onContextMenu);
        window.removeEventListener("keydown", this.onKeyDown);
        window.removeEventListener("keyup", this.onKeyUp);
        window.removeEventListener("blur", this.onWindowBlur);
        window.removeEventListener("copy", this.onCopy);
        window.removeEventListener("cut", this.onCut);
        window.removeEventListener("paste", this.onPaste);
        this.socket.removeEventListener("message", this.onSocketMessage as EventListener);
        this.socket.removeEventListener("reconnected", this.onReconnected);
        if (this.frame !== null) cancelAnimationFrame(this.frame);
        if (this.cursorSweep !== null) clearInterval(this.cursorSweep);
        if (this.zoomTimer !== null) clearTimeout(this.zoomTimer);
        if (this.warmTimer !== null) clearTimeout(this.warmTimer);
        this.sprites.clear();
        if (this.saveTimer !== null) {
            clearTimeout(this.saveTimer);
            void writeCache(this.roomId, this.shapes);
        }
    }

    private async loadShapes() {
        let answered = false;
        // the copy from last time goes up while the server is still answering
        const cached = readCache(this.roomId).then((entry) => {
            const shapes = entry?.shapes;
            if (answered || this.destroyed || !shapes?.length) return;
            this.setShapes(shapes);
            this.zoomToFit();
            this.loaded = true;
            this.callbacks.onLoad?.();
        });
        try {
            const shapes = await (this.socket.stored?.() ?? getExistingShapes(this.roomId));
            answered = true;
            if (this.destroyed) return;
            const opening = !this.loaded;
            this.setShapes(this.withUnconfirmed(shapes));
            // an existing board opens showing its contents rather than an
            // empty patch of canvas wherever the origin happens to be
            if (opening && shapes.length) this.zoomToFit();
            this.loaded = true;
            this.prepare();
            this.saveSoon();
            this.callbacks.onLoad?.();
        } catch (e) {
            console.error("could not load the existing shapes for this room", e);
            await cached;
            if (this.destroyed) return;
            if (this.loaded) this.callbacks.onNotice?.("Showing the last copy saved on this device. It will catch up when the server answers.", false);
            else this.callbacks.onLoad?.("Could not load this board. Reload before inserting or saving a file.");
        }
        this.requestRender();
    }

    /** Catches up on whatever collaborators did while the connection was down. */
    private onReconnected = () => {
        getExistingShapes(this.roomId).then((shapes) => {
            if (this.destroyed || this.gesture.kind !== "none") return;
            this.setShapes(this.withUnconfirmed(shapes));
            this.loaded = true;
            this.saveSoon();
            this.emitSelection();
            this.requestRender();
        }, () => { /* the next reconnect tries again */ });
    };

    private withUnconfirmed(shapes: Shape[]): Shape[] {
        const edits = this.socket.unconfirmed?.();
        if (!edits?.size) return shapes;
        const merged = shapes.flatMap((shape) => {
            const edit = edits.get(shape.id);
            edits.delete(shape.id);
            return edit === undefined ? [shape] : edit ? [edit] : [];
        });
        for (const shape of edits.values()) if (shape) merged.push(shape);
        return merged;
    }

    private setShapes(shapes: Shape[]) {
        this.shapes = [...shapes];
        this.byId = new Map(shapes.map((s) => [s.id, s]));
        for (const id of [...this.selected]) if (!this.byId.has(id)) this.selected.delete(id);
        this.sortByLayer();
        this.emitShapeCount();
    }

    /**
     * Prepares hand-drawn outlines while the browser is idle, so the first
     * zoom into a big board does not have to build hundreds of them at once.
     */
    private prepare() {
        if (typeof requestIdleCallback === "undefined") return;
        const waiting = [...this.shapes];
        const step = (deadline: IdleDeadline) => {
            while (waiting.length && deadline.timeRemaining() > 2) {
                const shape = waiting.pop()!;
                if (shape.type !== "text") compiledPaths(shape);
            }
            if (waiting.length && !this.destroyed) requestIdleCallback(step);
        };
        requestIdleCallback(step);
    }

    /** Keeps this browser's copy fresh without writing on every stroke. */
    private saveSoon() {
        if (this.saveTimer !== null || this.destroyed) return;
        this.saveTimer = setTimeout(() => {
            this.saveTimer = null;
            void writeCache(this.roomId, this.shapes);
            // with no server behind it this copy is the only one
        }, this.socket.stored ? 150 : 1200);
    }

    /* ── public API ────────────────────────────────────────────────────── */

    setTheme(theme: BoardTheme) {
        this.theme = theme;
        this.requestRender();
    }

    setInsets(insets: { top: number; bottom: number }) {
        this.insets = insets;
    }

    setGrid(visible: boolean) {
        this.gridVisible = visible;
        this.requestRender();
    }

    setTool(tool: Tool) {
        this.canvas.style.cursor = TOOL_CURSORS[tool] ?? "crosshair";
        if (this.tool === tool) return;
        this.tool = tool;
        if (tool !== "select") this.clearSelection();
        this.requestRender();
    }

    setStyle(patch: Partial<ShapeStyle>) {
        this.style = restyle(this.style, patch);
        // restyling with a selection active edits those shapes, which is what
        // reaching for the colour picker while something is selected means
        if (!this.selected.size) return;
        const before = this.selectedWithLabels();
        // a label keeps its own ink rather than turning into a filled box
        const { strokeColor, opacity } = patch;
        const forLabel: Partial<ShapeStyle> = { ...(strokeColor && strokeColor !== "transparent" && { strokeColor }), ...(opacity !== undefined && { opacity }) };
        this.edit(before, before.map((shape) => ({
            ...shape, style: restyle({ ...DEFAULT_STYLE, ...shape.style }, shape.type === "text" ? forLabel : patch)
        })));
        this.emitSelection();
    }

    /** Font, size, alignment and arrowheads, for the selection or what comes next. */
    setOptions(patch: Partial<ToolOptions>) {
        this.options = { ...this.options, ...patch };
        if (!this.selected.size) return;
        const { startHead, endHead, ...text } = patch;
        const changed = new Map<string, Shape>();
        const targets = this.selectedWithLabels();
        for (const shape of targets) {
            if (shape.type === "text" && Object.keys(text).length) {
                const next: TextShape = { ...shape, ...text };
                const container = shape.containerId ? this.byId.get(shape.containerId) : undefined;
                if (container) {
                    const fitted = fitLabel(changed.get(container.id) ?? container, next, this.measure);
                    changed.set(shape.id, fitted.label);
                    if (fitted.container !== container) changed.set(container.id, fitted.container);
                } else {
                    changed.set(shape.id, this.remeasure(shape, next));
                }
            } else if (isLinear(shape) && (startHead || endHead)) {
                changed.set(shape.id, { ...shape, ...(startHead && { startHead }), ...(endHead && { endHead }) });
            }
        }
        this.editWithFollowers(changed);
        this.emitSelection();
    }

    getCamera(): Camera {
        return { ...this.camera };
    }

    resize(width: number, height: number, dpr: number) {
        this.width = width;
        this.height = height;
        this.dpr = dpr;
        // the backing store is sized in device pixels and scaled back down in
        // the transform, which is what keeps strokes crisp on retina screens
        this.canvas.width = Math.round(width * dpr);
        this.canvas.height = Math.round(height * dpr);
        this.canvas.style.width = `${width}px`;
        this.canvas.style.height = `${height}px`;
        // resizing clears the canvas, so waiting for a frame would flash
        this.render();
    }

    setZoom(zoom: number, anchor?: Point) {
        const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
        const at = anchor ?? { x: this.width / 2, y: this.height / 2 };
        // keep the point under the anchor fixed while the scale changes
        const world = this.toWorld(at);
        this.camera.zoom = next;
        this.camera.scrollX = at.x - world.x * next;
        this.camera.scrollY = at.y - world.y * next;
        this.emitCamera();
        this.requestRender();
    }

    /** Frames the selection if there is one, otherwise everything. */
    zoomToFit() {
        const bounds = boundsOf(this.selected.size ? this.selectedShapes() : this.shapes);
        if (!bounds || !this.width || !this.height) {
            this.resetView();
            return;
        }
        const { top, bottom } = this.insets;
        const room = { width: this.width - Math.min(120, this.width * 0.1), height: this.height - top - bottom - 48 };
        const width = Math.max(bounds.maxX - bounds.minX, 1);
        const height = Math.max(bounds.maxY - bounds.minY, 1);
        const fit = Math.min(Math.max(room.width, 80) / width, Math.max(room.height, 80) / height, 1);
        const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, fit));
        this.camera = {
            zoom,
            scrollX: this.width / 2 - ((bounds.minX + bounds.maxX) / 2) * zoom,
            scrollY: (top + this.height - bottom) / 2 - ((bounds.minY + bounds.maxY) / 2) * zoom
        };
        this.emitCamera();
        this.requestRender();
    }

    resetView() {
        this.camera = { scrollX: 0, scrollY: 0, zoom: 1 };
        this.emitCamera();
        this.requestRender();
    }

    selectAll() {
        this.select(this.shapes.map((s) => s.id));
    }

    clearSelection() {
        if (!this.selected.size) return;
        this.selected.clear();
        this.emitSelection();
        this.requestRender();
    }

    deleteSelection() {
        const shapes = this.selectedWithLabels();
        if (!shapes.length) return;
        this.edit(shapes, []);
        this.selected.clear();
        this.emitSelection();
    }

    duplicateSelection() {
        const shapes = this.selectedWithLabels();
        if (!shapes.length) return;
        const copies = cloneShapes(shapes, 16, 16);
        this.edit([], copies);
        this.select(copies.map((s) => s.id));
    }

    /** One insert is one undo step, even for a complete diagram. */
    insertShapes(shapes: Shape[], at?: Point | null) {
        if (!this.loaded) throw new Error("Wait for the board to finish loading.");
        if (this.socket.readyState !== WebSocket.OPEN) throw new Error("Reconnect before inserting a diagram.");
        const center = this.toWorld({ x: this.width / 2, y: this.height / 2 });
        const copies = prepareInsertion(shapes, at ?? this.freeSpot(shapes, center));
        if (!copies.length) return;
        this.setTool("select");
        this.edit([], copies);
        this.select(copies.map((shape) => shape.id));
        const bounds = boundsOf(copies)!, view = this.viewportBounds();
        // something that already fits where it landed needs no camera move
        if (bounds.minX < view.minX || bounds.maxX > view.maxX || bounds.minY < view.minY || bounds.maxY > view.maxY) this.zoomToFit();
    }

    /** The middle of the view, or beside the drawing when that spot is taken. */
    private freeSpot(shapes: Shape[], center: Point): Point {
        const size = boundsOf(shapes), taken = boundsOf(this.shapes);
        if (!size || !taken) return center;
        const width = size.maxX - size.minX, height = size.maxY - size.minY;
        const here = { minX: center.x - width / 2, maxX: center.x + width / 2, minY: center.y - height / 2, maxY: center.y + height / 2 };
        if (!this.shapes.some((shape) => boundsIntersect(shapeBounds(shape), here))) return center;
        return { x: taken.maxX + 100 + width / 2, y: (taken.minY + taken.maxY) / 2 };
    }

    group() {
        const before = this.selectedShapes();
        if (before.length < 2) return;
        const id = newShapeId();
        this.edit(before, before.map((shape) => ({ ...shape, groups: [...(shape.groups ?? []), id] })));
        this.emitSelection();
    }

    ungroup() {
        const before = this.selectedShapes().filter((shape) => shape.groups?.length);
        this.edit(before, before.map((shape) => {
            const next = { ...shape, groups: shape.groups!.slice(0, -1) };
            if (!next.groups.length) delete (next as Shape).groups;
            return next;
        }));
        this.emitSelection();
    }

    moveLayer(to: LayerMove) {
        const before = this.selectedWithLabels();
        if (!before.length) return;
        const layers = this.shapes.map((shape) => shape.z ?? 0);
        const edge = to === "front" ? Math.max(...layers) + 1 : Math.min(...layers) - before.length;
        this.edit(before, before.map((shape, i) => ({ ...shape, z: edge + i })));
        this.emitSelection();
    }

    copyStyle() {
        const shape = this.selectedShapes()[0];
        if (!shape) return;
        this.copiedStyle = { ...DEFAULT_STYLE, ...shape.style };
        this.callbacks.onNotice?.("Style copied. Select other shapes and paste it onto them.", false);
    }

    pasteStyle() {
        const style = this.copiedStyle;
        const before = this.selectedShapes();
        if (!style || !before.length) return;
        this.edit(before, before.map((shape) => ({ ...shape, style: { ...style } })));
        this.emitSelection();
    }

    toDocument(selectionOnly = false) {
        if (!this.loaded) throw new Error("Wait for the board to finish loading.");
        return serializeDocument(this.exported(selectionOnly));
    }

    /** The board as Mermaid text, for pasting into a document or a chat. */
    toText(selectionOnly = false) {
        return textFromDiagram(this.exported(selectionOnly));
    }

    /** Runs a change over the whole board and keeps it as one undo step. */
    transform(change: (shapes: Shape[]) => Shape[]) {
        const after = change(this.shapes);
        const kept = new Map(after.map((shape) => [shape.id, shape]));
        const before = this.shapes.filter((shape) => kept.get(shape.id) !== shape);
        const next = after.filter((shape) => this.byId.get(shape.id) !== shape);
        this.edit(before, next);
        this.emitSelection();
    }

    toExcalidraw(selectionOnly = false) {
        return JSON.stringify(toExcalidraw(this.exported(selectionOnly)), null, 2);
    }

    private exported(selectionOnly = false) {
        return selectionOnly ? this.selectedWithLabels() : this.shapes;
    }

    toSvg(options: boolean | ExportOptions = {}) {
        if (!this.loaded) throw new Error("Wait for the board to finish loading.");
        const { selectionOnly, theme, background, fontCss } = typeof options === "boolean" ? { selectionOnly: options } as ExportOptions : options;
        return toSvg(this.exported(selectionOnly), {
            theme: theme ?? this.theme,
            fontFamily: getComputedStyle(this.canvas).fontFamily,
            measureText: (text, size, font) => this.measure(text, size, font),
            fontCss,
            ...(background === false && { background: null })
        });
    }

    /** Renders to a PNG blob, cropped to the drawing. */
    async toPng({ selectionOnly, theme = this.theme, background = true, scale = 2 }: ExportOptions = {}): Promise<Blob | null> {
        const shapes = this.exported(selectionOnly);
        const bounds = boundsOf(shapes);
        if (!bounds) return null;
        const padding = 32;
        const width = bounds.maxX - bounds.minX + padding * 2;
        const height = bounds.maxY - bounds.minY + padding * 2;
        // browsers refuse canvases past a size, so a huge board is scaled down
        // to fit rather than having its right-hand side cut off
        const fitted = Math.min(scale, 16384 / width, 16384 / height, Math.sqrt(180_000_000 / (width * height)));

        const target = document.createElement("canvas");
        target.width = Math.max(1, Math.round(width * fitted));
        target.height = Math.max(1, Math.round(height * fitted));
        const ctx = target.getContext("2d");
        if (!ctx) return null;

        const paper = BOARD_PALETTES[theme].background;
        if (background) {
            ctx.fillStyle = paper;
            ctx.fillRect(0, 0, target.width, target.height);
        }
        ctx.setTransform(fitted, 0, 0, fitted, -(bounds.minX - padding) * fitted, -(bounds.minY - padding) * fitted);
        for (const shape of shapes) drawShape(ctx, shape, theme, 100, background ? this.backdrop(shape, paper) : undefined);

        return new Promise((resolve) => target.toBlob(resolve, "image/png"));
    }

    private copyToClipboard(event: ClipboardEvent, cut: boolean) {
        if (isClipboardField(event.target) || !event.clipboardData || !this.selected.size) return;
        // A selected label in the surrounding UI should retain native copy.
        if (window.getSelection?.()?.toString()) return;
        event.preventDefault();
        try {
            if (cut && this.socket.readyState !== WebSocket.OPEN) throw new Error("Reconnect before cutting shapes.");
            const text = this.toDocument(true);
            event.clipboardData.setData("text/plain", text);
            if (cut) this.deleteSelection();
            this.callbacks.onNotice?.(cut ? "Selection cut. Paste it into any board, or undo to restore it." : "Selection copied. Paste it into any board.", false);
        } catch (error) {
            this.callbacks.onNotice?.(error instanceof Error ? error.message : "Could not copy the selection.", true);
        }
    }

    private onCopy = (event: ClipboardEvent) => this.copyToClipboard(event, false);
    private onCut = (event: ClipboardEvent) => this.copyToClipboard(event, true);
    private onPaste = (event: ClipboardEvent) => {
        if (isClipboardField(event.target) || !event.clipboardData || event.clipboardData.files.length) return;
        const text = event.clipboardData.getData("text/plain");
        if (!text.trim()) return;
        event.preventDefault();
        try {
            let shapes = readClipboard(text);
            const [only] = shapes;
            // a bare label takes the pen's own look and its real size
            if (shapes.length === 1 && only?.type === "text" && !only.font) {
                const { font, fontSize, align } = this.options;
                shapes = [{ ...only, font, fontSize, align, width: this.measure(only.text, fontSize, font), style: { ...this.style } }];
            }
            this.insertShapes(shapes, this.pointer);
            this.callbacks.onToolFinished?.();
            this.callbacks.onNotice?.(`Pasted ${shapes.length} ${shapes.length === 1 ? "shape" : "shapes"}. Undo removes this paste.`, false);
        } catch (error) {
            this.callbacks.onNotice?.(error instanceof Error ? error.message : "Could not paste this content.", true);
        }
    };

    arrangeSelection(action: Arrangement) {
        const before = this.selectedShapes();
        const after = arrangeShapes(before, action);
        const changed = new Map(after.flatMap((shape, i) => {
            const a = shapeBounds(shape), b = shapeBounds(before[i]!);
            return a.minX === b.minX && a.minY === b.minY ? [] : [[shape.id, shape] as const];
        }));
        if (!changed.size) return;
        this.editWithFollowers(changed);
        this.emitSelection();
    }

    /** Clears the whole board. Only offered to the room's owner in the UI. */
    clearBoard() {
        if (!this.shapes.length) return;
        this.edit(this.shapes, []);
        this.selected.clear();
        this.emitSelection();
    }

    undo() {
        const op = this.undoStack.pop();
        if (!op) return;
        this.redoStack.push(op);
        this.apply(op.after, op.before);
        this.emitHistory();
        this.emitSelection();
    }

    redo() {
        const op = this.redoStack.pop();
        if (!op) return;
        this.undoStack.push(op);
        this.apply(op.before, op.after);
        this.emitHistory();
        this.emitSelection();
    }

    /* ── text ──────────────────────────────────────────────────────────── */

    private openTextEditor(world: Point, shape: TextShape | null, container: Shape | null) {
        this.editing = { shapeId: shape?.id ?? null, containerId: container?.id ?? null, world };
        const { zoom } = this.camera;
        const fontSize = shape?.fontSize ?? this.options.fontSize;
        const lineHeight = shape?.lineHeight ?? 1.25;
        let anchor = world;
        let wrapWidth: number | undefined;
        if (container) {
            const b = shapeBounds(container);
            anchor = isLinear(container) ? middleOf(container) : { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
            const share = container.type === "diamond" ? 0.5 : container.type === "circle" ? Math.SQRT1_2 : 1;
            wrapWidth = isLinear(container) ? 600 : Math.max((b.maxX - b.minX) * share - 16, fontSize * 2) * zoom;
        }
        const screen = this.toScreen(anchor);
        this.callbacks.onTextEdit?.({
            value: shape ? shape.raw ?? shape.text : "",
            left: screen.x,
            top: screen.y,
            fontSize: fontSize * zoom,
            lineHeight,
            font: shape ? shape.font ?? "sans" : this.options.font,
            align: container ? shape?.align ?? "center" : shape?.align ?? this.options.align,
            style: { ...DEFAULT_STYLE, ...(shape?.style ?? this.style) },
            wrapWidth
        });
        this.requestRender();
    }

    /** Ends editing, keeping what was typed. Emptying a text removes it. */
    commitText(value: string) {
        const editing = this.editing;
        if (!editing) return;
        this.endTextEdit();
        const text = value.replace(/\r\n?/g, "\n").replace(/\s+$/, "").slice(0, 5000);
        const existing = editing.shapeId ? this.byId.get(editing.shapeId) : undefined;
        const container = editing.containerId ? this.byId.get(editing.containerId) : undefined;

        if (!text.trim()) {
            if (existing) this.edit([existing], []);
            return;
        }
        if (existing?.type === "text" && (existing.raw ?? existing.text) === text) return;

        const { font, fontSize, align } = this.options;
        const base: TextShape = existing?.type === "text"
            ? { ...existing, text, ...(container && { raw: text }) }
            : {
                type: "text", id: newShapeId(), x: editing.world.x, y: editing.world.y, text, font, fontSize,
                align: container ? "center" : align,
                ...(container && { containerId: container.id, raw: text }),
                style: { ...this.style, fillColor: "transparent", strokeStyle: "solid", ...(this.style.strokeColor === "transparent" && { strokeColor: DEFAULT_STYLE.strokeColor }) }
            };

        if (!container) {
            const next = existing?.type === "text" ? this.remeasure(existing, base) : { ...base, width: this.measure(text, base.fontSize, base.font) };
            this.edit(existing ? [existing] : [], [next]);
            if (!existing) this.select([next.id]);
            return;
        }
        const fitted = fitLabel(container, base, this.measure);
        const changed = new Map<string, Shape>([[fitted.label.id, fitted.label]]);
        if (fitted.container !== container) changed.set(container.id, fitted.container);
        this.editWithFollowers(changed);
        this.select([container.id]);
    }

    cancelText() {
        if (this.editing) this.endTextEdit();
    }

    private endTextEdit() {
        this.editing = null;
        this.callbacks.onTextEdit?.(null);
        this.requestRender();
    }

    /** Gives changed text its new width, growing from whichever side it hangs on. */
    private remeasure(old: TextShape, next: TextShape): TextShape {
        const width = this.measure(next.text, next.fontSize, next.font);
        const b = shapeBounds(old);
        const shift = next.align === "center" ? (b.maxX - b.minX - width) / 2 : next.align === "right" ? b.maxX - b.minX - width : 0;
        return { ...next, width, x: old.x + shift };
    }

    private measure: Measure = (text, fontSize, font) => {
        if (!this.ctx.measureText) return Math.max(...text.split("\n").map((l) => l.length)) * fontSize * 0.55;
        this.ctx.font = fontFor(fontSize, font);
        return Math.max(...text.split("\n").map((line) => this.ctx.measureText(line).width), 0);
    };

    /* ── coordinates ───────────────────────────────────────────────────── */

    private toWorld(screen: Point): Point {
        return {
            x: (screen.x - this.camera.scrollX) / this.camera.zoom,
            y: (screen.y - this.camera.scrollY) / this.camera.zoom
        };
    }

    toScreen(world: Point): Point {
        return {
            x: world.x * this.camera.zoom + this.camera.scrollX,
            y: world.y * this.camera.zoom + this.camera.scrollY
        };
    }

    private eventPoint(e: PointerEvent | MouseEvent | WheelEvent): Point {
        // the canvas is not always flush with the viewport origin, so the
        // element's own box is what client coordinates are measured against
        const rect = this.canvas.getBoundingClientRect();
        return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }

    /** Marks a zoom under way, and redraws sharply once it has stopped. */
    private markZooming() {
        if (this.zoomTimer !== null) clearTimeout(this.zoomTimer);
        this.zoomTimer = setTimeout(() => {
            this.zoomTimer = null;
            this.requestRender();
        }, ZOOM_SETTLE_MS);
    }

    /** Takes pictures of the labels once the view has been still for a moment. */
    private warmSprites(scale: number) {
        if (this.warmTimer !== null) clearTimeout(this.warmTimer);
        if (this.sprites.matches(this.theme, scale) || typeof requestIdleCallback === "undefined") return;
        this.warmTimer = setTimeout(() => requestIdleCallback(() => {
            this.warmTimer = null;
            const now = this.dpr * this.camera.zoom;
            if (this.destroyed || this.zoomTimer !== null || this.gesture.kind !== "none" || now !== scale) return;
            const view = this.viewportBounds();
            const texts = this.shapes.filter((s): s is TextShape => s.type === "text" && boundsIntersect(shapeBounds(s), view));
            if (texts.length >= SPRITES_FROM) this.sprites.take(texts, this.theme, scale); else this.sprites.clear();
        }), 250);
    }

    private viewportBounds(): Bounds {
        const topLeft = this.toWorld({ x: 0, y: 0 });
        const bottomRight = this.toWorld({ x: this.width, y: this.height });
        return {
            minX: topLeft.x,
            minY: topLeft.y,
            maxX: bottomRight.x,
            maxY: bottomRight.y
        };
    }

    /* ── rendering ─────────────────────────────────────────────────────── */

    requestRender() {
        if (this.frame !== null || this.destroyed) return;
        // coalescing into one animation frame keeps a fast drag from queuing
        // a full repaint per pointer sample
        this.frame = requestAnimationFrame(() => {
            this.frame = null;
            this.render();
        });
    }

    /** Text sitting on an arrow blanks out the line behind it. */
    private backdrop(shape: Shape, paper: string) {
        if (shape.type !== "text" || !shape.containerId) return undefined;
        const container = this.byId.get(shape.containerId);
        return container && isLinear(container) ? paper : undefined;
    }

    private render() {
        if (!this.width || !this.height || !this.ctx.fillRect) return;
        const { ctx, camera, gesture } = this;
        const scale = this.dpr * camera.zoom;
        const paper = BOARD_PALETTES[this.theme].background;

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        ctx.fillStyle = paper;
        ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

        ctx.setTransform(scale, 0, 0, scale, camera.scrollX * this.dpr, camera.scrollY * this.dpr);
        const viewport = this.viewportBounds();
        if (this.gridVisible) drawGrid(ctx, viewport, camera.zoom, this.theme);

        const moving = gesture.kind === "move" && gesture.moved ? gesture : null;
        // strokes and the ends of letters reach a little outside their box
        const margin = 24;
        const view = { minX: viewport.minX - margin, minY: viewport.minY - margin, maxX: viewport.maxX + margin, maxY: viewport.maxY + margin };
        const shifted = moving && { minX: view.minX - moving.dx, minY: view.minY - moving.dy, maxX: view.maxX - moving.dx, maxY: view.maxY - moving.dy };

        const zooming = this.zoomTimer !== null && !moving && !this.preview.size;
        const pictured = zooming && this.sprites.ready && !this.sprites.outgrown(scale);
        if (this.zoomTimer === null) this.warmSprites(scale);

        for (const stored of this.shapes) {
            if (stored.id === this.editing?.shapeId) continue;
            if (moving?.ids.has(stored.id)) {
                if (!boundsIntersect(shapeBounds(stored), shifted!)) continue;
                // dragged shapes are painted at an offset and only rewritten
                // when dropped, so moving a thousand costs the same as looking
                ctx.translate(moving.dx, moving.dy);
                drawShape(ctx, stored, this.theme, scale, this.backdrop(stored, paper));
                ctx.translate(-moving.dx, -moving.dy);
                continue;
            }
            const shape = this.preview.size ? this.preview.get(stored.id) ?? stored : stored;
            if (!boundsIntersect(shapeBounds(shape), view)) continue;
            const backdrop = this.backdrop(shape, paper);
            if (pictured && !backdrop && shape.type === "text" && this.sprites.draw(ctx, shape)) continue;
            drawShape(ctx, shape, this.theme, pictured ? Math.min(scale, IN_MOTION) : scale, backdrop);
        }

        if (gesture.kind === "draw" && gesture.preview) drawShape(ctx, gesture.preview, this.theme, scale);
        if (this.bindHint) drawBindTarget(ctx, shapeBounds(this.bindHint), camera.zoom, this.theme);

        if (this.tool === "select" && this.selected.size) this.renderSelection(moving);

        if (gesture.kind === "marquee") drawMarquee(ctx, gesture.box, camera.zoom, this.theme);

        for (const [userId, cursor] of this.cursors) {
            drawCursor(ctx, cursor.x, cursor.y, cursor.name, peerColor(userId), camera.zoom, this.theme);
        }
    }

    private renderSelection(moving: { dx: number; dy: number } | null) {
        const { ctx, camera } = this;
        const shapes = this.selectedShapes().map((shape) => this.preview.get(shape.id) ?? shape);
        if (moving) ctx.translate(moving.dx, moving.dy);
        const [only] = shapes;
        if (shapes.length === 1 && only && isLinear(only)) drawLineHandles(ctx, only, camera.zoom, this.theme);
        else drawSelection(ctx, shapes.map(shapeBounds), camera.zoom, this.theme);
        if (moving) ctx.translate(-moving.dx, -moving.dy);
    }

    /* ── shape bookkeeping ─────────────────────────────────────────────── */

    private addShapes(shapes: Shape[]) {
        for (const shape of shapes) {
            if (this.byId.has(shape.id)) continue;
            this.shapes.push(shape);
            this.byId.set(shape.id, shape);
        }
        this.sortByLayer();
        this.emitShapeCount();
    }

    private removeShapes(ids: string[]) {
        const doomed = new Set(ids);
        this.shapes = this.shapes.filter((s) => !doomed.has(s.id));
        for (const id of doomed) {
            this.byId.delete(id);
            this.selected.delete(id);
        }
        this.emitShapeCount();
    }

    private replaceShapes(after: Shape[]) {
        const replacements = new Map(after.map((s) => [s.id, s]));
        this.shapes = this.shapes.map((s) => replacements.get(s.id) ?? s);
        for (const shape of after) this.byId.set(shape.id, shape);
        this.sortByLayer();
    }

    /** Layers are rare, so a board that has none skips the sort entirely. */
    private sortByLayer() {
        if (this.shapes.some((shape) => shape.z)) this.shapes.sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
    }

    private select(ids: Iterable<string>) {
        this.selected = this.expand(ids);
        this.emitSelection();
        this.requestRender();
    }

    /** Grows a set of ids to whole groups, and swaps labels for their boxes. */
    private expand(ids: Iterable<string>): Set<string> {
        const result = new Set<string>();
        const groups = new Set<string>();
        for (const id of ids) {
            let shape = this.byId.get(id);
            if (shape?.type === "text" && shape.containerId) shape = this.byId.get(shape.containerId) ?? shape;
            if (!shape) continue;
            result.add(shape.id);
            const group = topGroup(shape);
            if (group) groups.add(group);
        }
        if (groups.size) {
            for (const shape of this.shapes) {
                if (!groups.has(topGroup(shape) ?? "")) continue;
                const label = shape.type === "text" && shape.containerId && this.byId.has(shape.containerId);
                if (!label) result.add(shape.id);
            }
        }
        return result;
    }

    private selectedShapes(): Shape[] {
        if (!this.selected.size) return [];
        // iterating shapes rather than the id set keeps z-order stable
        return this.shapes.filter((s) => this.selected.has(s.id));
    }

    /** The selection plus the labels inside it, which go wherever it goes. */
    private selectedWithLabels(): Shape[] {
        return this.shapes.filter((s) => this.selected.has(s.id)
            || (s.type === "text" && s.containerId !== undefined && this.selected.has(s.containerId)));
    }

    private labelOf(container: Shape): TextShape | undefined {
        return this.shapes.find((s): s is TextShape => s.type === "text" && s.containerId === container.id);
    }

    private shapeAt(world: Point): Shape | null {
        const tolerance = 8 / this.camera.zoom;
        const labelled = new Set<string>();
        for (const s of this.shapes) if (s.type === "text" && s.containerId) labelled.add(s.containerId);
        // topmost first, so a click picks what is visually on top
        for (let i = this.shapes.length - 1; i >= 0; i--) {
            const shape = this.shapes[i]!;
            // a box with a label in it is picked up from anywhere inside
            if (hitTest(shape, world, tolerance, labelled.has(shape.id) && isBox(shape))) return shape;
        }
        return null;
    }

    /* ── edits and history ─────────────────────────────────────────────── */

    /** Makes a change, records it for undo and tells the room. */
    private edit(before: Shape[], after: Shape[]) {
        if (!before.length && !after.length) return;
        this.apply(before, after);
        this.undoStack.push({ before, after });
        if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
        this.redoStack = [];
        this.emitHistory();
    }

    /** An edit whose attached arrows and labels come along in the same step. */
    private editWithFollowers(changed: Map<string, Shape>) {
        if (!changed.size) return;
        const all = followers(this.shapes, this.byId, changed, this.measure);
        const before: Shape[] = [];
        for (const id of all.keys()) {
            const old = this.byId.get(id);
            if (old) before.push(old);
        }
        this.edit(before, [...all.values()]);
    }

    private apply(from: Shape[], to: Shape[]) {
        const staying = new Set(to.map((shape) => shape.id));
        const removed = from.filter((shape) => !staying.has(shape.id)).map((shape) => shape.id);
        const changed = to.filter((shape) => this.byId.has(shape.id));
        const added = to.filter((shape) => !this.byId.has(shape.id));
        if (removed.length) {
            this.removeShapes(removed);
            this.send({ type: "erase", roomId: this.roomId, shapeIds: removed });
        }
        if (changed.length) {
            this.replaceShapes(changed);
            this.send({ type: "update", roomId: this.roomId, shapes: changed });
        }
        if (added.length) {
            this.addShapes(added);
            // an update stores shapes it has not seen, and carries up to 200
            // at a time where draw takes one
            if (added.length === 1) this.send({ type: "draw", roomId: this.roomId, shape: added[0]! });
            else this.send({ type: "update", roomId: this.roomId, shapes: added });
        }
        this.saveSoon();
        this.requestRender();
    }

    /* ── networking ────────────────────────────────────────────────────── */

    private send(payload: Record<string, unknown>) {
        if (this.socket.readyState !== WebSocket.OPEN) return;
        // Imported boards can exceed both the protocol's 200-item limit and
        // the server's 1 MB frame limit. Keep undo, move and restyle valid too.
        const field = payload.type === "update" ? "shapes" : payload.type === "erase" ? "shapeIds" : null;
        if (field && Array.isArray(payload[field])) {
            let batch: unknown[] = [];
            let bytes = 0;
            for (const item of payload[field]) {
                const size = new TextEncoder().encode(JSON.stringify(item)).length;
                if (batch.length && (batch.length === 200 || bytes + size > 900_000)) {
                    this.socket.send(JSON.stringify({ ...payload, [field]: batch }));
                    batch = [];
                    bytes = 0;
                }
                batch.push(item);
                bytes += size;
            }
            if (batch.length) this.socket.send(JSON.stringify({ ...payload, [field]: batch }));
            return;
        }
        this.socket.send(JSON.stringify(payload));
    }

    private onSocketMessage = (event: MessageEvent) => {
        let message: unknown;
        try {
            message = JSON.parse(event.data);
        } catch {
            return;
        }
        if (typeof message !== "object" || message === null) return;
        const data = message as Record<string, unknown>;

        if (data.type === "draw" || data.type === "update") {
            const incoming = data.type === "draw" ? [data.shape] : data.shapes;
            if (!Array.isArray(incoming)) {
                if (data.type !== "draw") return;
            }
            const list = Array.isArray(incoming) ? incoming : [incoming];
            // a peer's payload is parsed with the same schema the server uses,
            // so a bad frame cannot wedge the renderer
            const shapes = list.flatMap((raw) => {
                const parsed = ShapeSchema.safeParse(raw);
                return parsed.success ? [parsed.data] : [];
            });
            if (!shapes.length) return;
            const fresh = shapes.filter((s) => !this.byId.has(s.id));
            const changed = shapes.filter((s) => this.byId.has(s.id));
            if (fresh.length) this.addShapes(fresh);
            if (changed.length) this.replaceShapes(changed);
            this.saveSoon();
            this.requestRender();
            return;
        }

        if (data.type === "erase" && Array.isArray(data.shapeIds)) {
            this.removeShapes(data.shapeIds.filter((id): id is string => typeof id === "string"));
            this.saveSoon();
            this.emitSelection();
            this.requestRender();
            return;
        }

        if (data.type === "presence" && Array.isArray(data.users)) {
            this.peers = new Map(
                data.users
                    .filter((u): u is Peer => typeof u?.userId === "string" && typeof u?.name === "string")
                    .map((u) => [u.userId, u])
            );
            for (const userId of [...this.cursors.keys()]) {
                if (!this.peers.has(userId)) this.cursors.delete(userId);
            }
            this.callbacks.onPeersChange?.([...this.peers.values()]);
            this.requestRender();
            return;
        }

        if (data.type === "cursor" && typeof data.userId === "string") {
            const x = Number(data.x);
            const y = Number(data.y);
            if (!Number.isFinite(x) || !Number.isFinite(y)) return;
            this.cursors.set(data.userId, {
                x, y,
                name: typeof data.name === "string" ? data.name : "",
                at: Date.now()
            });
            this.requestRender();
        }
    };

    private sendCursor(world: Point) {
        const now = Date.now();
        // pointermove fires far more often than anyone needs to see a cursor
        if (now - this.lastCursorSentAt < CURSOR_INTERVAL_MS) return;
        this.lastCursorSentAt = now;
        this.send({ type: "cursor", roomId: this.roomId, x: world.x, y: world.y });
    }

    /* ── input ─────────────────────────────────────────────────────────── */

    private isPanGesture(e: PointerEvent) {
        return this.tool === "hand" || this.spaceHeld || e.button === 1;
    }

    /** The resize handle or line point under the pointer, if any. */
    private handleAt(world: Point): { handle: HandleId } | { line: LinearShape; index: number; insert: boolean } | null {
        if (this.tool !== "select" || !this.selected.size) return null;
        const shapes = this.selectedShapes();
        const reach = 9 / this.camera.zoom;
        const near = (p: Point) => Math.abs(p.x - world.x) <= reach && Math.abs(p.y - world.y) <= reach;
        const [only] = shapes;

        if (shapes.length === 1 && only && isLinear(only)) {
            const points = linePoints(only);
            const index = points.findIndex(near);
            if (index >= 0) return { line: only, index, insert: false };
            for (let i = 1; i < points.length; i++) {
                const a = points[i - 1]!, b = points[i]!;
                if (Math.hypot(b.x - a.x, b.y - a.y) * this.camera.zoom < 40) continue;
                if (near({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })) return { line: only, index: i, insert: true };
            }
            return null;
        }

        const bounds = boundsOf(shapes);
        if (!bounds) return null;
        for (const [handle, p] of handlePositions(bounds, this.camera.zoom)) {
            // stretching letters sideways only distorts them
            if (handle.length === 1 && shapes.every((shape) => shape.type === "text")) continue;
            if (near(p)) return { handle };
        }
        // the whole edge grabs, not only its midpoint
        if (shapes.some((shape) => shape.type !== "text")) {
            const pad = 6 / this.camera.zoom, slop = 4 / this.camera.zoom;
            const x0 = bounds.minX - pad, x1 = bounds.maxX + pad, y0 = bounds.minY - pad, y1 = bounds.maxY + pad;
            if (world.y > y0 && world.y < y1) {
                if (Math.abs(world.x - x0) < slop) return { handle: "w" };
                if (Math.abs(world.x - x1) < slop) return { handle: "e" };
            }
            if (world.x > x0 && world.x < x1) {
                if (Math.abs(world.y - y0) < slop) return { handle: "n" };
                if (Math.abs(world.y - y1) < slop) return { handle: "s" };
            }
        }
        return null;
    }

    private onPointerDown = (e: PointerEvent) => {
        if (e.button !== 0 && e.button !== 1) return;
        // leaves any menu or field the user was in, committing open text. the
        // click that finishes a text only finishes it, and starts nothing new
        const wasEditing = this.editing !== null;
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        if (wasEditing) return;
        this.canvas.setPointerCapture(e.pointerId);
        const screen = this.eventPoint(e);
        const world = this.toWorld(screen);

        if (e.pointerType === "touch") {
            this.touches.set(e.pointerId, screen);
            if (this.touches.size === 2) { this.startPinch(); return; }
            if (this.touches.size > 2) return;
        }

        if (this.isPanGesture(e)) {
            this.gesture = {
                kind: "pan",
                startScroll: { x: this.camera.scrollX, y: this.camera.scrollY },
                origin: screen
            };
            this.canvas.style.cursor = "grabbing";
            return;
        }

        if (this.tool === "eraser") {
            this.gesture = { kind: "erase", erased: [] };
            this.eraseAt(world);
            return;
        }

        if (this.tool === "text") {
            // the browser would otherwise move focus to the canvas and close
            // the field as soon as it opened
            e.preventDefault();
            this.editTextAt(world);
            return;
        }

        if (this.tool === "select") {
            this.startSelectGesture(e, world);
            return;
        }

        this.gesture = { kind: "draw", start: world, points: [world], preview: null };
    };

    private startSelectGesture(e: PointerEvent, world: Point) {
        const grip = this.handleAt(world);
        if (grip && "line" in grip) {
            this.gesture = { kind: "line", original: grip.line, index: grip.index, insert: grip.insert, moved: false };
            return;
        }
        if (grip) {
            const shapes = this.selectedShapes();
            this.gesture = { kind: "resize", handle: grip.handle, from: boundsOf(shapes)!, shapes, moved: false };
            return;
        }

        const hit = this.shapeAt(world);
        // the gap inside a selection still belongs to it, so several shapes
        // can be dragged from anywhere between them
        const area = this.selected.size > 1 && !e.shiftKey ? boundsOf(this.selectedShapes()) : null;
        const inside = area !== null && pointInBounds(world, area, 0);
        if (!hit && !inside) {
            if (!e.shiftKey) this.clearSelection();
            this.gesture = {
                kind: "marquee",
                origin: world,
                box: { minX: world.x, minY: world.y, maxX: world.x, maxY: world.y },
                base: new Set(e.shiftKey ? this.selected : [])
            };
            return;
        }

        let narrowTo: string | null = null;
        if (hit) {
            const family = this.expand([hit.id]);
            const already = [...family].every((id) => this.selected.has(id));
            if (e.shiftKey) {
                const next = new Set(this.selected);
                for (const id of family) if (already) next.delete(id); else next.add(id);
                this.selected = next;
                this.emitSelection();
            } else if (!already) {
                this.selected = family;
                this.emitSelection();
            } else if (this.selected.size > family.size) {
                // a plain click on one of several narrows down to it, but only
                // once it is clear this was not the start of a drag
                narrowTo = hit.id;
            }
        }

        if (e.altKey && this.selected.size) {
            const copies = cloneShapes(this.selectedWithLabels(), 0, 0);
            this.edit([], copies);
            this.selected = this.expand(copies.map((s) => s.id));
            this.emitSelection();
        }

        const moving = this.selectedWithLabels();
        const ids = new Set(moving.map((shape) => shape.id));
        const attached = this.shapes.filter((s) => !ids.has(s.id) && isLinear(s) && (ids.has(s.startId ?? "") || ids.has(s.endId ?? "")));
        const lines = new Set(attached.map((s) => s.id));
        const labels = this.shapes.filter((s) => s.type === "text" && s.containerId && lines.has(s.containerId));
        const wanted = new Set(attached.flatMap((s) => (isLinear(s) ? [s.startId, s.endId] : [])));
        this.gesture = {
            kind: "move", origin: world, ids, dx: 0, dy: 0, moved: false, narrowTo,
            attached: [...attached, ...labels], anchors: moving.filter((shape) => wanted.has(shape.id))
        };
        this.requestRender();
    }

    private startPinch() {
        const [a, b] = [...this.touches.values()] as [Point, Point];
        // the first finger may have begun a stroke; two fingers mean the view
        this.preview.clear();
        this.gesture = {
            kind: "pinch", camera: { ...this.camera },
            distance: Math.hypot(a.x - b.x, a.y - b.y) || 1, center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
        };
        this.requestRender();
    }

    private onPointerMove = (e: PointerEvent) => {
        const screen = this.eventPoint(e);
        const world = this.toWorld(screen);
        this.pointer = world;
        this.sendCursor(world);
        if (this.touches.has(e.pointerId)) this.touches.set(e.pointerId, screen);

        const gesture = this.gesture;
        switch (gesture.kind) {
            case "none": {
                this.hover(world);
                return;
            }
            case "pinch": {
                if (this.touches.size < 2) return;
                const [a, b] = [...this.touches.values()] as [Point, Point];
                const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
                const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, gesture.camera.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / gesture.distance)));
                const ratio = zoom / gesture.camera.zoom;
                this.markZooming();
                this.camera = {
                    zoom,
                    scrollX: center.x - (gesture.center.x - gesture.camera.scrollX) * ratio,
                    scrollY: center.y - (gesture.center.y - gesture.camera.scrollY) * ratio
                };
                this.emitCamera();
                break;
            }
            case "pan": {
                this.camera.scrollX = gesture.startScroll.x + (screen.x - gesture.origin.x);
                this.camera.scrollY = gesture.startScroll.y + (screen.y - gesture.origin.y);
                this.emitCamera();
                break;
            }
            case "draw": {
                if (this.tool === "pencil") {
                    // fast strokes arrive bundled into one event; reading them
                    // all is what keeps a quick curve from turning into corners
                    const samples = e.getCoalescedEvents?.() ?? [];
                    for (const sample of samples.length ? samples : [e]) gesture.points.push(this.toWorld(this.eventPoint(sample)));
                }
                gesture.preview = this.buildShape(gesture, world, e.shiftKey);
                this.bindHint = this.tool === "arrow" ? bindTarget(this.shapes, world, BIND_REACH / this.camera.zoom) : null;
                break;
            }
            case "move": {
                gesture.dx = world.x - gesture.origin.x;
                gesture.dy = world.y - gesture.origin.y;
                if (e.shiftKey) {
                    if (Math.abs(gesture.dx) > Math.abs(gesture.dy)) gesture.dy = 0; else gesture.dx = 0;
                }
                if (!gesture.moved && Math.hypot(gesture.dx, gesture.dy) * this.camera.zoom < CLICK_SLOP) return;
                gesture.moved = true;
                if (gesture.attached.length) {
                    const moved = new Map(gesture.anchors.map((s) => [s.id, moveShape(s, gesture.dx, gesture.dy)] as const));
                    const result = followers(gesture.attached, this.byId, moved, this.measure);
                    for (const shape of gesture.attached) {
                        const next = result.get(shape.id);
                        if (next) this.preview.set(shape.id, next);
                    }
                }
                break;
            }
            case "resize": {
                gesture.moved = true;
                const to = this.resizedBounds(gesture, world, e.shiftKey);
                const changed = new Map(gesture.shapes.map((s) => [s.id, resizeShape(s, gesture.from, to)] as const));
                this.preview = followers(this.shapes, this.byId, changed, this.measure);
                break;
            }
            case "line": {
                gesture.moved = true;
                const line = this.bentLine(gesture, world, e.shiftKey);
                const last = linePoints(line).length - 1;
                const end = !gesture.insert && (gesture.index === 0 || gesture.index === last);
                this.bindHint = end && line.type === "arrow" ? bindTarget(this.shapes, world, BIND_REACH / this.camera.zoom) : null;
                const labels = this.shapes.filter((s) => s.type === "text" && s.containerId === line.id);
                this.preview = followers(labels, this.byId, new Map([[line.id, line]]), this.measure);
                break;
            }
            case "marquee": {
                gesture.box = {
                    minX: Math.min(gesture.origin.x, world.x),
                    minY: Math.min(gesture.origin.y, world.y),
                    maxX: Math.max(gesture.origin.x, world.x),
                    maxY: Math.max(gesture.origin.y, world.y)
                };
                break;
            }
            case "erase": {
                this.eraseAt(world);
                return;
            }
        }
        this.requestRender();
    };

    /** Shows what a click would do before it is made. */
    private hover(world: Point) {
        if (this.tool === "arrow") {
            const target = bindTarget(this.shapes, world, BIND_REACH / this.camera.zoom);
            if (target !== this.bindHint) {
                this.bindHint = target;
                this.requestRender();
            }
            return;
        }
        if (this.tool !== "select" || this.spaceHeld) return;
        const grip = this.handleAt(world);
        this.canvas.style.cursor = grip ? ("line" in grip ? "pointer" : HANDLE_CURSORS[grip.handle]) : this.shapeAt(world) ? "move" : "default";
    }

    private onPointerUp = (e: PointerEvent) => {
        if (this.canvas.hasPointerCapture(e.pointerId)) {
            this.canvas.releasePointerCapture(e.pointerId);
        }
        this.touches.delete(e.pointerId);
        const world = this.toWorld(this.eventPoint(e));
        const gesture = this.gesture;
        // lifting one finger of a pinch must not turn the other into a stroke
        if (gesture.kind === "pinch" && this.touches.size) return;
        this.gesture = { kind: "none" };
        this.bindHint = null;
        const preview = this.preview;
        this.preview = new Map();
        const reach = BIND_REACH / this.camera.zoom;

        switch (gesture.kind) {
            case "pan": {
                this.canvas.style.cursor = this.spaceHeld ? "grab" : TOOL_CURSORS[this.tool] ?? "crosshair";
                break;
            }
            case "draw": {
                let shape = this.buildShape(gesture, world, e.shiftKey);
                if (!shape) break;
                if (isLinear(shape)) shape = attachEnds(shape, this.shapes, reach);
                this.edit([], [shape]);
                // only a drag that produced something counts as finishing
                // the tool; a stray click should leave it armed
                this.callbacks.onToolFinished?.();
                break;
            }
            case "move": {
                if (!gesture.moved) {
                    if (gesture.narrowTo) this.select([gesture.narrowTo]);
                    break;
                }
                const before: Shape[] = [];
                const after: Shape[] = [];
                for (const stored of this.shapes) {
                    if (!gesture.ids.has(stored.id)) continue;
                    let moved: Shape = moveShape(stored, gesture.dx, gesture.dy);
                    // an arrow dragged by itself lets go of what it leaves
                    // behind and takes hold of what it lands on
                    if (isLinear(moved) && this.selected.size === 1) moved = attachEnds(moved, this.shapes, reach);
                    before.push(stored);
                    after.push(moved);
                }
                for (const [id, shape] of preview) {
                    const stored = this.byId.get(id);
                    if (stored) { before.push(stored); after.push(shape); }
                }
                this.edit(before, after);
                this.emitSelection();
                break;
            }
            case "resize": {
                if (!gesture.moved) break;
                this.edit([...preview.keys()].flatMap((id) => this.byId.get(id) ?? []), [...preview.values()]);
                this.emitSelection();
                break;
            }
            case "line": {
                if (!gesture.moved) break;
                const bent = this.bentLine(gesture, world, e.shiftKey);
                const last = linePoints(bent).length - 1;
                const end = gesture.insert ? null : gesture.index === 0 ? "start" as const : gesture.index === last ? "end" as const : null;
                const line = end ? attachEnds(bent, this.shapes, reach, [end]) : bent;
                this.editWithFollowers(new Map([[line.id, line]]));
                this.emitSelection();
                break;
            }
            case "marquee": {
                const { box } = gesture;
                const dragged = Math.max(box.maxX - box.minX, box.maxY - box.minY) * this.camera.zoom;
                if (dragged < CLICK_SLOP) break;
                // a shape has to be wholly inside, so a lane or a frame around
                // a diagram is not swept up along with what it holds
                const caught = this.shapes.filter((shape) => {
                    const b = shapeBounds(shape);
                    return b.minX >= box.minX && b.maxX <= box.maxX && b.minY >= box.minY && b.maxY <= box.maxY
                        && !(shape.type === "text" && shape.containerId && this.byId.has(shape.containerId));
                });
                this.select([...gesture.base, ...caught.map((shape) => shape.id)]);
                break;
            }
            case "erase": {
                if (!gesture.erased.length) break;
                const before = gesture.erased;
                this.addShapes(before);
                this.edit(before, []);
                break;
            }
        }

        this.requestRender();
    };

    /** Opens whatever text belongs at a point: a label, loose text, or new text. */
    private editTextAt(world: Point) {
        const hit = this.shapeAt(world);
        if (hit?.type === "text") {
            const container = hit.containerId ? this.byId.get(hit.containerId) ?? null : null;
            this.openTextEditor({ x: hit.x, y: hit.y }, hit, container);
            return;
        }
        // inside a box, or on an arrow, text becomes that shape's label
        const container = hit && (isBox(hit) || hit.type === "arrow") ? hit : bindTarget(this.shapes, world, 0);
        const roomy = container && isBox(container) && this.holdsOthers(container) ? null : container;
        this.openTextEditor({ x: world.x, y: world.y - (this.options.fontSize * 1.25) / 2 }, roomy ? this.labelOf(roomy) ?? null : null, roomy);
    }

    /** A lane drawn round other boxes is a frame, not something to label. */
    private holdsOthers(container: Shape) {
        const b = shapeBounds(container);
        return this.shapes.some((shape) => {
            if (shape === container || (shape.type === "text" && shape.containerId === container.id)) return false;
            const s = shapeBounds(shape);
            return s.minX > b.minX && s.maxX < b.maxX && s.minY > b.minY && s.maxY < b.maxY;
        });
    }

    private onDoubleClick = (e: MouseEvent) => {
        if (this.tool !== "select") return;
        this.editTextAt(this.toWorld(this.eventPoint(e)));
    };

    private onContextMenu = (e: MouseEvent) => {
        // the middle/right drag pan would otherwise open the browser menu
        if (this.spaceHeld || this.tool === "hand") e.preventDefault();
    };

    private onWheel = (e: WheelEvent) => {
        e.preventDefault();
        const at = this.eventPoint(e);

        // ctrl/cmd + wheel is the platform gesture for zoom, and trackpad
        // pinches arrive as a ctrl-modified wheel event too. a mouse wheel
        // reports far bigger steps than a trackpad, so both are capped
        if (e.ctrlKey || e.metaKey) {
            const step = Math.max(-24, Math.min(24, e.deltaY));
            this.markZooming();
            this.setZoom(this.camera.zoom * Math.exp(-step * 0.01), at);
            return;
        }

        const scale = e.deltaMode === 1 ? 16 : 1;
        const sideways = e.shiftKey && !e.deltaX;
        this.camera.scrollX -= (sideways ? e.deltaY : e.deltaX) * scale;
        this.camera.scrollY -= (sideways ? 0 : e.deltaY) * scale;
        this.emitCamera();
        this.requestRender();
    };

    private onKeyDown = (e: KeyboardEvent) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest?.('[role="dialog"], [role="menu"], select')) return;
        if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
            return;
        }
        const onControl = !!target?.closest?.("button, a");

        if (e.code === "Space") {
            // space presses a focused button; anywhere else it is the pan key
            if (onControl) return;
            e.preventDefault();
            if (!this.spaceHeld) {
                this.spaceHeld = true;
                if (this.gesture.kind === "none") this.canvas.style.cursor = "grab";
            }
            return;
        }

        const mod = e.ctrlKey || e.metaKey;
        const key = e.key.toLowerCase();
        const run = (action: () => void) => { e.preventDefault(); action(); };

        if (mod && e.altKey) {
            // alt changes the character on a Mac, so the physical key is read
            if (e.code === "KeyC") run(() => this.copyStyle());
            else if (e.code === "KeyV") run(() => this.pasteStyle());
            return;
        }
        if (mod) {
            if (key === "z") run(() => (e.shiftKey ? this.redo() : this.undo()));
            else if (key === "y") run(() => this.redo());
            else if (key === "a") run(() => this.selectAll());
            else if (key === "d") run(() => this.duplicateSelection());
            else if (key === "g") run(() => (e.shiftKey ? this.ungroup() : this.group()));
            else if (e.code === "BracketRight") run(() => this.moveLayer("front"));
            else if (e.code === "BracketLeft") run(() => this.moveLayer("back"));
            return;
        }

        if (e.key === "Delete" || e.key === "Backspace") {
            run(() => this.deleteSelection());
            return;
        }
        if (e.key === "Escape") {
            this.preview.clear();
            this.bindHint = null;
            this.gesture = { kind: "none" };
            this.clearSelection();
            this.requestRender();
            return;
        }
        if (e.key === "Enter" && !onControl && this.selected.size === 1) {
            const shape = this.selectedShapes()[0]!;
            run(() => {
                if (shape.type === "text") this.openTextEditor({ x: shape.x, y: shape.y }, shape, null);
                else if (shape.type !== "pencil" && shape.type !== "line") this.openTextEditor({ x: 0, y: 0 }, this.labelOf(shape) ?? null, shape);
            });
            return;
        }
        if (e.key.startsWith("Arrow") && this.selected.size) {
            const step = e.shiftKey ? 10 : 1;
            const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
            const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
            run(() => {
                this.editWithFollowers(new Map(this.selectedWithLabels().map((s) => [s.id, moveShape(s, dx, dy)] as const)));
                this.emitSelection();
            });
        }
    };

    private onKeyUp = (e: KeyboardEvent) => {
        if (e.code === "Space" && this.spaceHeld) this.releaseSpace();
    };

    // a tab switch mid-pan otherwise leaves space stuck down
    private onWindowBlur = () => { if (this.spaceHeld) this.releaseSpace(); };

    private releaseSpace() {
        this.spaceHeld = false;
        this.canvas.style.cursor = TOOL_CURSORS[this.tool] ?? "crosshair";
    }

    /* ── gesture helpers ───────────────────────────────────────────────── */

    private eraseAt(world: Point) {
        if (this.gesture.kind !== "erase") return;
        const hit = this.shapeAt(world);
        if (!hit) return;
        const label = this.labelOf(hit);
        const doomed = label ? [hit, label] : [hit];
        this.gesture.erased.push(...doomed);
        this.removeShapes(doomed.map((shape) => shape.id));
        this.requestRender();
    }

    private resizedBounds({ handle, from, shapes }: { handle: HandleId; from: Bounds; shapes: Shape[] }, world: Point, keepRatio: boolean): Bounds {
        const pad = 6 / this.camera.zoom;
        const min = 4;
        const to = { ...from };
        if (handle.includes("w")) to.minX = Math.min(world.x + pad, from.maxX - min);
        if (handle.includes("e")) to.maxX = Math.max(world.x - pad, from.minX + min);
        if (handle.includes("n")) to.minY = Math.min(world.y + pad, from.maxY - min);
        if (handle.includes("s")) to.maxY = Math.max(world.y - pad, from.minY + min);
        // letters keep their proportions whether or not shift is held
        const lettered = shapes.some((shape) => shape.type === "text");
        if (handle.length === 2 && (keepRatio || lettered)) {
            const width = from.maxX - from.minX || 1, height = from.maxY - from.minY || 1;
            const ratio = Math.max((to.maxX - to.minX) / width, (to.maxY - to.minY) / height);
            if (handle.includes("w")) to.minX = to.maxX - width * ratio; else to.maxX = to.minX + width * ratio;
            if (handle.includes("n")) to.minY = to.maxY - height * ratio; else to.maxY = to.minY + height * ratio;
        }
        return to;
    }

    private bentLine({ original, index, insert }: { original: LinearShape; index: number; insert: boolean }, world: Point, snap: boolean): LinearShape {
        const points = linePoints(original).map((p) => ({ ...p }));
        if (insert) points.splice(index, 0, world); else points[index] = world;
        if (snap) {
            const anchor = points[index === 0 ? 1 : index - 1]!;
            points[index] = snapAngle(anchor, world);
        }
        const first = points[0]!, last = points[points.length - 1]!;
        const mid = points.slice(1, -1);
        const next: LinearShape = { ...original, startX: first.x, startY: first.y, endX: last.x, endY: last.y, mid };
        if (!mid.length) delete next.mid;
        return next;
    }

    private buildShape(
        gesture: { start: Point; points: Point[] },
        end: Point,
        constrain: boolean
    ): Shape | null {
        const { start } = gesture;
        const style = { ...this.style };
        let { x: endX, y: endY } = end;

        // holding shift squares off boxes and snaps lines to 15° increments,
        // which is what makes tidy diagrams possible without a grid snap
        if (constrain && this.tool !== "pencil") {
            if (this.tool === "line" || this.tool === "arrow") {
                ({ x: endX, y: endY } = snapAngle(start, end));
            } else {
                const dx = endX - start.x;
                const dy = endY - start.y;
                const size = Math.max(Math.abs(dx), Math.abs(dy));
                endX = start.x + Math.sign(dx || 1) * size;
                endY = start.y + Math.sign(dy || 1) * size;
            }
        }

        const width = Math.abs(endX - start.x);
        const height = Math.abs(endY - start.y);
        const x = Math.min(start.x, endX);
        const y = Math.min(start.y, endY);
        if (this.tool !== "pencil" && width < 2 && height < 2) return null;
        // the same id for the whole drag keeps the hand-drawn wobble steady
        const id = this.draftId(gesture);

        switch (this.tool) {
            case "rect":
            case "diamond":
                return { type: this.tool, id, x, y, width, height, style };
            case "ellipse":
                return { type: "circle", id, centerX: x + width / 2, centerY: y + height / 2, radiusX: width / 2, radiusY: height / 2, style };
            case "line":
                return { type: "line", id, startX: start.x, startY: start.y, endX, endY, style };
            case "arrow": {
                const { startHead, endHead } = this.options;
                return { type: "arrow", id, startX: start.x, startY: start.y, endX, endY, startHead, endHead, style };
            }
            case "pencil": {
                if (gesture.points.length < 2) return null;
                // long strokes are thinned out so a slow drag does not store
                // thousands of samples a millimetre apart
                const points = simplify(gesture.points, 0.6 / this.camera.zoom).slice(0, 5000);
                if (points.length < 2) return null;
                return { type: "pencil", id, points, style };
            }
            default:
                return null;
        }
    }

    private drafts = new WeakMap<object, string>();
    private draftId(gesture: object) {
        let id = this.drafts.get(gesture);
        if (!id) this.drafts.set(gesture, (id = newShapeId()));
        return id;
    }

    /* ── callbacks ─────────────────────────────────────────────────────── */

    private emitCamera() {
        this.callbacks.onCameraChange?.({ ...this.camera });
    }

    private emitSelection() {
        this.callbacks.onSelectionChange?.(this.selectedWithLabels());
    }

    private emitShapeCount() {
        this.callbacks.onShapeCountChange?.(this.shapes.length);
    }

    private emitHistory() {
        this.callbacks.onHistoryChange?.({
            canUndo: this.undoStack.length > 0,
            canRedo: this.redoStack.length > 0
        });
    }
}

function snapAngle(from: Point, to: Point): Point {
    const angle = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 12)) * (Math.PI / 12);
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    return { x: from.x + Math.cos(angle) * length, y: from.y + Math.sin(angle) * length };
}

/**
 * Ramer–Douglas–Peucker, run iteratively so a very long stroke cannot blow the
 * call stack the way the textbook recursive version does.
 */
function simplify(points: Point[], tolerance: number): Point[] {
    if (points.length < 3 || tolerance <= 0) return points;

    const keep = new Uint8Array(points.length);
    keep[0] = 1;
    keep[points.length - 1] = 1;
    const stack: [number, number][] = [[0, points.length - 1]];

    while (stack.length) {
        const [start, end] = stack.pop()!;
        const a = points[start]!;
        const b = points[end]!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const lengthSq = dx * dx + dy * dy;

        let worst = -1;
        let worstIndex = -1;
        for (let i = start + 1; i < end; i++) {
            const p = points[i]!;
            let distance: number;
            if (lengthSq === 0) {
                distance = Math.hypot(p.x - a.x, p.y - a.y);
            } else {
                let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq;
                t = Math.max(0, Math.min(1, t));
                distance = Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
            }
            if (distance > worst) {
                worst = distance;
                worstIndex = i;
            }
        }

        if (worst > tolerance && worstIndex > 0) {
            keep[worstIndex] = 1;
            stack.push([start, worstIndex], [worstIndex, end]);
        }
    }

    return points.filter((_, i) => keep[i]);
}

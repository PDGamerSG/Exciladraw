"use client";

import {
    AlignCenter, AlignLeft, AlignRight, BringToFront, Copy, Group, SendToBack, Trash2, Ungroup
} from "lucide-react";
import { useTheme } from "@/lib/theme";
import { displayStyle } from "@/draw/theme";
import { fontStack } from "@/draw/render";
import { cn } from "@/lib/utils";
import type { Arrowhead, ShapeStyle, ToolOptions } from "@/draw/types";

/** The pen tray. These are the inks the board draws with. */
const STROKE_COLORS = [
    { value: "#e3e7f0", name: "Graphite" },
    { value: "#ff6b6b", name: "Red" },
    { value: "#4ade80", name: "Green" },
    { value: "#60a5fa", name: "Blue" },
    { value: "#fbbf24", name: "Amber" },
    { value: "#a78bfa", name: "Violet" },
];

const FILL_COLORS = [
    { value: "transparent", name: "None" },
    { value: "#4a2632", name: "Red" },
    { value: "#1f3a2c", name: "Green" },
    { value: "#1e3252", name: "Blue" },
    { value: "#453113", name: "Amber" },
    { value: "#332a52", name: "Violet" },
];

const STROKE_WIDTHS = [
    { value: 1, name: "Thin" },
    { value: 2, name: "Medium" },
    { value: 4, name: "Bold" },
];

const STROKE_STYLES = [
    { value: "solid", name: "Solid", dash: "" },
    { value: "dashed", name: "Dashed", dash: "7 5" },
    { value: "dotted", name: "Dotted", dash: "1.5 5" },
] as const;

const FILL_STYLES = [
    { value: "solid", name: "Solid fill" },
    { value: "hachure", name: "Hatched fill" },
    { value: "cross-hatch", name: "Cross-hatched fill" },
] as const;

const SKETCHINESS = [
    { value: 0, name: "Clean lines", d: "M2 6 H22" },
    { value: 1, name: "Hand-drawn", d: "M2 7 C7 4 10 8 14 6 S20 5 22 6" },
    { value: 2, name: "Loose sketch", d: "M2 8 C6 1 9 11 13 5 S18 10 22 3" },
];

const EDGES = [
    { value: "sharp", name: "Sharp" },
    { value: "round", name: "Round" },
] as const;

const FONTS = [
    { value: "hand", name: "Handwriting" },
    { value: "sans", name: "Plain" },
    { value: "mono", name: "Code" },
] as const;

const FONT_SIZES = [
    { value: 16, name: "S" },
    { value: 20, name: "M" },
    { value: 28, name: "L" },
    { value: 36, name: "XL" },
];

const ALIGNMENTS = [
    { value: "left", name: "Align left", icon: AlignLeft },
    { value: "center", name: "Align centre", icon: AlignCenter },
    { value: "right", name: "Align right", icon: AlignRight },
] as const;

const HEADS: { value: Arrowhead; name: string }[] = [
    { value: "none", name: "No head" },
    { value: "arrow", name: "Arrow" },
    { value: "triangle", name: "Triangle" },
    { value: "dot", name: "Dot" },
    { value: "bar", name: "Bar" },
];

const OPACITIES = [25, 50, 75, 100];

/** Which controls make sense for what is selected or about to be drawn. */
export type PanelScope = { boxes: boolean; lines: boolean; arrows: boolean; text: boolean; strokes: boolean };

function Field({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div role="group" aria-label={label}>
            <div className="mb-1.5 text-[11px] text-chalk-500">{label}</div>
            <div className="flex flex-wrap items-center gap-1.5">{children}</div>
        </div>
    );
}

function Swatch({ color, paint, name, selected, onClick }: {
    color: string; paint: string; name: string; selected: boolean; onClick: () => void;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            title={name}
            aria-label={name}
            aria-pressed={selected}
            className={cn(
                "relative h-6 w-6 rounded-md border border-ink-600/40 transition-[transform,border-color] duration-150 hover:border-chalk-500",
                selected && "border-amber-400 ring-2 ring-amber-400/35"
            )}
            style={color === "transparent" ? undefined : { backgroundColor: paint }}
        >
            {color === "transparent" && (
                // a diagonal rule reads as "no fill" faster than a checkerboard
                <svg viewBox="0 0 24 24" className="h-full w-full" aria-hidden>
                    <line x1="4" y1="20" x2="20" y2="4" stroke="var(--chalk-500)" strokeWidth="1.5" />
                </svg>
            )}
        </button>
    );
}

function Palette({ label, colors, value, style, channel, onPick }: {
    label: string; colors: { value: string; name: string }[]; value: string; style: ShapeStyle;
    channel: "strokeColor" | "fillColor"; onPick: (color: string) => void;
}) {
    const { theme } = useTheme();
    const paint = (color: string) => displayStyle({ ...style, paperInk: undefined, [channel]: color }, theme)[channel];
    // "#e3e3e8" is what the same graphite was called on older boards
    const known = colors.some((c) => c.value === value) || value === "#e3e3e8";
    const current = displayStyle(style, theme)[channel];
    return (
        <Field label={label}>
            {colors.map(({ value: color, name }) => (
                <Swatch key={color} color={color} paint={paint(color)} name={name}
                    selected={value === color || (color === "#e3e7f0" && value === "#e3e3e8")} onClick={() => onPick(color)} />
            ))}
            <label title="Any colour"
                className={cn("relative h-6 w-6 cursor-pointer overflow-hidden rounded-md border border-ink-600/40 transition-colors duration-150 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-amber-400 hover:border-chalk-500",
                    !known && "border-amber-400 ring-2 ring-amber-400/35")}
                style={{ background: known || current === "transparent" ? "conic-gradient(#ff6b6b, #fbbf24, #4ade80, #60a5fa, #a78bfa, #ff6b6b)" : current }}>
                <input type="color" aria-label={`Any ${label.toLowerCase()} colour`} value={/^#[0-9a-f]{6}$/i.test(current) ? current : "#888888"}
                    onChange={(e) => onPick(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" />
            </label>
        </Field>
    );
}

function Choice({ selected = false, onClick, label, children, className }: {
    selected?: boolean; onClick: () => void; label: string; children: React.ReactNode; className?: string;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            title={label}
            aria-label={label}
            aria-pressed={selected}
            className={cn(
                "flex h-7 w-9 items-center justify-center rounded-md border border-transparent bg-ink-800 text-chalk-300 transition-[color,background-color,transform] duration-150 hover:bg-ink-750 hover:text-chalk-100 [&_svg]:shrink-0",
                selected && "border-amber-400/45 bg-amber-400/12 text-amber-300 hover:text-amber-300",
                className
            )}
        >
            {children}
        </button>
    );
}

function HeadIcon({ head, flip }: { head: Arrowhead; flip?: boolean }) {
    return (
        <svg viewBox="0 0 24 12" className={cn("w-5", flip && "-scale-x-100")} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d={head === "dot" ? "M2 6H16" : "M2 6H22"} />
            {head === "arrow" && <path d="M17 2l5 4-5 4" />}
            {head === "triangle" && <path d="M16 2l6 4-6 4z" fill="currentColor" />}
            {head === "dot" && <circle cx="19" cy="6" r="2.6" fill="currentColor" />}
            {head === "bar" && <path d="M22 1.5v9" />}
        </svg>
    );
}

export type SelectionActions = {
    toFront: () => void; toBack: () => void; duplicate: () => void; remove: () => void; group: () => void; ungroup: () => void;
};

export function StylePanel({ style, options, scope, setStyle, setOptions, editingCount = 0, grouped = false, actions }: {
    style: ShapeStyle;
    options: ToolOptions;
    scope: PanelScope;
    setStyle: (patch: Partial<ShapeStyle>) => void;
    setOptions: (patch: Partial<ToolOptions>) => void;
    /** Set when the panel is editing a selection rather than the next shape. */
    editingCount?: number;
    grouped?: boolean;
    actions: SelectionActions;
}) {
    const drawn = scope.boxes || scope.lines || scope.strokes;
    return (
        <section
            aria-label="Shape styles"
            className="panel pointer-events-auto flex w-[246px] flex-col gap-3.5 rounded-xl p-3.5"
        >
            <header className="flex items-baseline justify-between">
                <h2 className="font-display text-[13px] font-semibold tracking-tight text-chalk-100">
                    {editingCount > 0 ? "Selection" : "Next shape"}
                </h2>
                {editingCount > 0 && (
                    <span className="font-mono text-[10px] text-chalk-500">{editingCount} selected</span>
                )}
            </header>

            <Palette label="Stroke" colors={STROKE_COLORS} value={style.strokeColor} style={style} channel="strokeColor"
                onPick={(strokeColor) => setStyle({ strokeColor })} />

            {scope.boxes && (
                <Palette label="Fill" colors={FILL_COLORS} value={style.fillColor} style={style} channel="fillColor"
                    onPick={(fillColor) => setStyle({ fillColor })} />
            )}

            {scope.boxes && style.fillColor !== "transparent" && (
                <Field label="Fill pattern">
                    {FILL_STYLES.map(({ value, name }) => (
                        <Choice key={value} label={name} selected={(style.fillStyle ?? "solid") === value} onClick={() => setStyle({ fillStyle: value })}>
                            <svg viewBox="0 0 18 14" className="w-[18px]" stroke="currentColor" strokeWidth="1.2" aria-hidden>
                                <rect x="1" y="1" width="16" height="12" rx="2" fill={value === "solid" ? "currentColor" : "none"} />
                                {value !== "solid" && <path d="M3 12L13 2M7 12.5L16 4M2 8L8 2" />}
                                {value === "cross-hatch" && <path d="M15 12L5 2M11 12.5L2 4M16 8L10 2" />}
                            </svg>
                        </Choice>
                    ))}
                </Field>
            )}

            {drawn && (
                <>
                    <Field label="Width">
                        {STROKE_WIDTHS.map(({ value, name }) => (
                            <Choice key={value} label={name} selected={style.strokeWidth === value} onClick={() => setStyle({ strokeWidth: value })}>
                                <svg viewBox="0 0 24 12" className="w-5" aria-hidden>
                                    <line x1="2" y1="6" x2="22" y2="6" stroke="currentColor" strokeWidth={value} strokeLinecap="round" />
                                </svg>
                            </Choice>
                        ))}
                    </Field>
                    <Field label="Line">
                        {STROKE_STYLES.map(({ value, name, dash }) => (
                            <Choice key={value} label={name} selected={style.strokeStyle === value} onClick={() => setStyle({ strokeStyle: value })}>
                                <svg viewBox="0 0 24 12" className="w-5" aria-hidden>
                                    <line x1="2" y1="6" x2="22" y2="6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray={dash || undefined} />
                                </svg>
                            </Choice>
                        ))}
                    </Field>
                </>
            )}

            {(scope.boxes || scope.lines) && (
                <div className="flex justify-between gap-2">
                    <Field label="Sketchiness">
                        {SKETCHINESS.map(({ value, name, d }) => (
                            <Choice key={value} label={name} className="w-8" selected={(style.roughness ?? 0) === value} onClick={() => setStyle({ roughness: value })}>
                                <svg viewBox="0 0 24 12" className="w-5" aria-hidden>
                                    <path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                                </svg>
                            </Choice>
                        ))}
                    </Field>
                    <Field label="Corners">
                        {EDGES.map(({ value, name }) => (
                            <Choice key={value} label={name} className="w-8" selected={style.edges === value} onClick={() => setStyle({ edges: value })}>
                                <svg viewBox="0 0 24 24" className="w-4" aria-hidden>
                                    <path d={value === "round" ? "M5 20 V11 a6 6 0 0 1 6 -6 h9" : "M5 20 V5 h15"} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                                </svg>
                            </Choice>
                        ))}
                    </Field>
                </div>
            )}

            {scope.arrows && (
                <div className="flex flex-col gap-1.5">
                    <Field label="Arrowheads">
                        {HEADS.map(({ value, name }) => (
                            <Choice key={value} label={`Start: ${name}`} selected={options.startHead === value} onClick={() => setOptions({ startHead: value })}>
                                <HeadIcon head={value} flip />
                            </Choice>
                        ))}
                        {HEADS.map(({ value, name }) => (
                            <Choice key={value} label={`End: ${name}`} selected={options.endHead === value} onClick={() => setOptions({ endHead: value })}>
                                <HeadIcon head={value} />
                            </Choice>
                        ))}
                    </Field>
                </div>
            )}

            {scope.text && (
                <>
                    <div className="flex justify-between gap-2">
                        <Field label="Font">
                            {FONTS.map(({ value, name }) => (
                                <Choice key={value} label={name} className="w-8" selected={options.font === value} onClick={() => setOptions({ font: value })}>
                                    <span className="text-sm leading-none" style={{ fontFamily: fontStack(value) }}>Aa</span>
                                </Choice>
                            ))}
                        </Field>
                        <Field label="Align">
                            {ALIGNMENTS.map(({ value, name, icon: Icon }) => (
                                <Choice key={value} label={name} className="w-7" selected={options.align === value} onClick={() => setOptions({ align: value })}>
                                    <Icon className="size-3.5" />
                                </Choice>
                            ))}
                        </Field>
                    </div>
                    <Field label="Text size">
                        {FONT_SIZES.map(({ value, name }) => (
                            <Choice key={value} label={`${name}, ${value} pixels`} selected={Math.round(options.fontSize) === value} onClick={() => setOptions({ fontSize: value })}>
                                <span className="text-[11px]">{name}</span>
                            </Choice>
                        ))}
                        {!FONT_SIZES.some(({ value }) => value === Math.round(options.fontSize)) && (
                            <span className="pl-1 font-mono text-[10px] text-chalk-500">{Math.round(options.fontSize)}</span>
                        )}
                    </Field>
                </>
            )}

            <Field label="Opacity">
                {OPACITIES.map((value) => (
                    <Choice key={value} label={`${value}%`} selected={style.opacity === value} onClick={() => setStyle({ opacity: value })}>
                        <span className="font-mono text-[10px]">{value}</span>
                    </Choice>
                ))}
            </Field>

            {editingCount > 0 && (
                <div className="flex justify-between border-t border-ink-700 pt-3">
                    <Choice label="Send to back" onClick={actions.toBack} className="w-8"><SendToBack className="size-4" /></Choice>
                    <Choice label="Bring to front" onClick={actions.toFront} className="w-8"><BringToFront className="size-4" /></Choice>
                    {grouped
                        ? <Choice label="Ungroup" onClick={actions.ungroup} className="w-8"><Ungroup className="size-4" /></Choice>
                        : editingCount > 1 && <Choice label="Group" onClick={actions.group} className="w-8"><Group className="size-4" /></Choice>}
                    <Choice label="Duplicate" onClick={actions.duplicate} className="w-8"><Copy className="size-4" /></Choice>
                    <Choice label="Delete" onClick={actions.remove} className="w-8 hover:bg-destructive/12 hover:text-destructive"><Trash2 className="size-4" /></Choice>
                </div>
            )}
        </section>
    );
}

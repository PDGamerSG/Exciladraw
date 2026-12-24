import type { ShapeStyle } from "./types";

export type BoardTheme = "light" | "dark";

export const BOARD_PALETTES = {
    light: { background: "#faf9f6", grid: "rgba(45,42,36,0.055)", majorGrid: "rgba(45,42,36,0.1)", accent: "#97612b" },
    dark: { background: "#121212", grid: "rgba(255,255,255,0.04)", majorGrid: "rgba(255,255,255,0.075)", accent: "#ffb35c" },
} as const;

// Stored inks stay stable across collaborators and file round-trips. Only the
// built-in palette adapts; custom imported colours retain their exact values.
const LIGHT_INKS: Record<string, string> = {
    "#e3e3e8": "#303431", "#e3e7f0": "#303431",
    "#ff6b6b": "#b13d42", "#4ade80": "#28704b", "#60a5fa": "#326baf",
    "#fbbf24": "#956514", "#a78bfa": "#7654aa", "#ff8fb1": "#aa456b",
    "#4a2632": "#f6dfe0", "#1f3a2c": "#deeddf", "#1e3252": "#dce8f5",
    "#453113": "#f4e8c9", "#332a52": "#e9e1f4",
};

export function displayColor(color: string, theme: BoardTheme) {
    return theme === "light" ? LIGHT_INKS[color.toLowerCase()] ?? color : color;
}

const darkened = new Map<string, string>();

/**
 * Turns a colour chosen for white paper into its dark-board twin: lightness is
 * flipped while the hue stays put, so black ink reads as chalk and a pale blue
 * box becomes a deep blue one. It is the same transform Excalidraw's dark mode
 * applies (`invert(93%) hue-rotate(180deg)`), so an imported diagram looks the
 * way it did there.
 */
export function paperToDark(color: string): string {
    if (color === "transparent") return color;
    const known = darkened.get(color);
    if (known) return known;
    let hex = color.slice(1);
    if (hex.length === 3 || hex.length === 4) hex = Array.from(hex, (c) => c + c).join("");
    if (hex.length < 6) return color;
    const [r, g, b] = [0, 2, 4].map((i) => 0.93 - 0.86 * (parseInt(hex.slice(i, i + 2), 16) / 255)) as [number, number, number];
    // the hue-rotate(180deg) matrix from the CSS filter effects spec
    const rotated = [
        -0.574 * r + 1.43 * g + 0.144 * b,
        0.426 * r + 0.43 * g + 0.144 * b,
        0.426 * r + 1.43 * g - 0.856 * b,
    ];
    const result = `#${rotated.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("")}${hex.slice(6)}`;
    darkened.set(color, result);
    return result;
}

export function displayStyle(style: ShapeStyle, theme: BoardTheme): ShapeStyle {
    const paper = style.paperInk;
    const ink = (color: string, channel: "stroke" | "fill") => {
        if (paper !== "both" && paper !== channel) return displayColor(color, theme);
        return theme === "dark" ? paperToDark(color) : color;
    };
    return { ...style, strokeColor: ink(style.strokeColor, "stroke"), fillColor: ink(style.fillColor, "fill") };
}

/** Applies a style change, marking recoloured channels as the app's own inks. */
export function restyle(style: ShapeStyle, patch: Partial<ShapeStyle>): ShapeStyle {
    const next = { ...style, ...patch };
    if (!style.paperInk || "paperInk" in patch) return next;
    const stroke = style.paperInk !== "fill" && !("strokeColor" in patch);
    const fill = style.paperInk !== "stroke" && !("fillColor" in patch);
    if (stroke || fill) next.paperInk = stroke && fill ? "both" : stroke ? "stroke" : "fill";
    else delete next.paperInk;
    return next;
}

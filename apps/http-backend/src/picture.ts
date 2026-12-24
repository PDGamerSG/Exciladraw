import { join } from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { Resvg } from "@resvg/resvg-js";
import type { Shape } from "@repo/common/types";

export type Look = { theme?: "light" | "dark"; scale?: number };

// the board's own drawing code, bundled by this package's build script, so a
// picture made here and one exported from the board come from the same lines
type ToSvg = (shapes: Shape[], options: { theme?: "light" | "dark"; fontFamily?: string }) => string | null;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { toSvg } = require("./draw.js") as { toSvg: ToSvg };

const FONT = join(__dirname, "../assets/excalifont-latin.ttf");
/** Enough to read every label, and small enough to send. */
const MAX_PIXELS = 6_000_000;

// a finished picture's pixels live outside the JavaScript heap, where the
// collector neither sees nor hurries to free them. on a server with half a
// gigabyte a few dozen pictures would be the end of it, so it is asked to
setFlagsFromString("--expose-gc");
const collect = runInNewContext("gc") as () => void;

export function svgOf(shapes: Shape[], { theme = "light" }: Look = {}) {
    return toSvg(shapes, { theme, fontFamily: "Excalifont, sans-serif" });
}

export function pngOf(shapes: Shape[], { theme, scale = 2 }: Look = {}): Buffer | null {
    const svg = svgOf(shapes, { theme });
    if (!svg) return null;
    const [width, height] = [/ width="([\d.]+)"/, / height="([\d.]+)"/].map((size) => Number(size.exec(svg)?.[1] ?? 1)) as [number, number];
    const zoom = Math.min(scale, Math.sqrt(MAX_PIXELS / (width * height)));
    try {
        return new Resvg(svg, {
            font: { fontFiles: [FONT], loadSystemFonts: false, defaultFontFamily: "Excalifont" },
            fitTo: { mode: "zoom", value: zoom }
        }).render().asPng();
    } finally {
        setImmediate(collect);
    }
}

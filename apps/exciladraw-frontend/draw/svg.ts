import { BOARD_PALETTES, displayStyle, type BoardTheme } from "./theme";
import { LINE_HEIGHT, boundsOf, shapeBounds } from "./geometry";
import { cornerRadius, pencilPath, shapePaths } from "./path";
import { baselineOffset, dashPattern, fontStack } from "./render";
import { DEFAULT_STYLE, type Shape, type TextFont } from "./types";

/** Escape text/attributes, including invalid XML control characters. */
function xml(value: string) {
    return Array.from(value).filter((char) => {
        const code = char.codePointAt(0)!;
        return code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 0xd7ff)
            || (code >= 0xe000 && code <= 0xfffd) || code >= 0x10000;
    }).join("").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

export function toSvg(shapes: Shape[], options: {
    theme?: BoardTheme;
    fontFamily?: string;
    measureText?: (text: string, size: number, font?: TextFont) => number;
    /** An `@font-face` rule, so hand-drawn text survives leaving the browser. */
    fontCss?: string;
    /** Paint behind the drawing; null leaves it transparent. */
    background?: string | null;
} = {}): string | null {
    const bounds = boundsOf(shapes);
    if (!bounds) return null;
    let padding = 32;
    for (const shape of shapes) {
        padding = Math.max(padding, 32 + (shape.style?.strokeWidth ?? 2) * 2);
        if (shape.type === "text" && options.measureText) {
            bounds.maxX = Math.max(bounds.maxX, shape.x + options.measureText(shape.text, shape.fontSize, shape.font));
        }
    }
    const x = bounds.minX - padding, y = bounds.minY - padding;
    const width = Math.max(1, bounds.maxX - bounds.minX + padding * 2);
    const height = Math.max(1, bounds.maxY - bounds.minY + padding * 2);
    const elements = shapes.map((shape) => {
        const style = displayStyle({ ...DEFAULT_STYLE, ...shape.style }, options.theme ?? "dark");
        const dash = dashPattern(style).join(" ") || "none";
        const attrs = `stroke="${xml(style.strokeColor)}" stroke-width="${style.strokeWidth}" stroke-dasharray="${dash}" stroke-linecap="round" stroke-linejoin="round" fill="${xml(style.fillColor === "transparent" ? "none" : style.fillColor)}"`;
        const outer = (element: string) => `<g opacity="${style.opacity / 100}">${element}</g>`;
        const sketched = (style.roughness ?? 0) > 0 || (style.fillStyle ?? "solid") !== "solid";

        if (shape.type === "text") {
            const lineHeight = shape.lineHeight ?? LINE_HEIGHT;
            const b = shapeBounds(shape);
            const align = shape.align ?? "left";
            const x = align === "center" ? (b.minX + b.maxX) / 2 : align === "right" ? b.maxX : shape.x;
            const anchor = align === "center" ? "middle" : align === "right" ? "end" : "start";
            const family = shape.font && shape.font !== "sans" ? fontStack(shape.font) : options.fontFamily || "sans-serif";
            const lines = shape.text.split("\n").map((line, i) => `<tspan x="${x}" y="${shape.y + i * shape.fontSize * lineHeight}">${xml(line)}</tspan>`).join("");
            return outer(`<text transform="translate(0 ${+(baselineOffset(shape.font, lineHeight) * shape.fontSize).toFixed(2)})" fill="${xml(style.strokeColor)}" font-family="${xml(family)}" font-size="${shape.fontSize}" text-anchor="${anchor}" xml:space="preserve">${lines}</text>`);
        }
        if (shape.type === "pencil") {
            return outer(`<path d="${pencilPath(shape.points)}" ${attrs.replace(/fill="[^"]*"/, 'fill="none"')}/>`);
        }
        if (!sketched && shape.type === "rect") {
            const b = shapeBounds(shape);
            return outer(`<rect x="${b.minX}" y="${b.minY}" width="${Math.abs(shape.width)}" height="${Math.abs(shape.height)}" rx="${cornerRadius(style, shape.width, shape.height)}" ${attrs}/>`);
        }
        if (!sketched && shape.type === "diamond") {
            return outer(`<polygon points="${shape.x + shape.width / 2},${shape.y} ${shape.x + shape.width},${shape.y + shape.height / 2} ${shape.x + shape.width / 2},${shape.y + shape.height} ${shape.x},${shape.y + shape.height / 2}" ${attrs}/>`);
        }
        if (!sketched && shape.type === "circle") {
            return outer(`<ellipse cx="${shape.centerX}" cy="${shape.centerY}" rx="${Math.abs(shape.radiusX)}" ry="${Math.abs(shape.radiusY)}" ${attrs}/>`);
        }

        const paths = shapePaths(shape);
        const ink = `stroke="${xml(style.strokeColor === "transparent" ? "none" : style.strokeColor)}" stroke-width="${style.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"`;
        const paint = xml(style.fillColor);
        const parts = [
            paths.fill && style.fillColor !== "transparent" && `<path d="${paths.fill}" fill="${paint}" fill-rule="evenodd"/>`,
            paths.hatch && `<path d="${paths.hatch}" fill="none" stroke="${paint}" stroke-width="${Math.max(0.5, style.strokeWidth / 2)}"/>`,
            paths.stroke && `<path d="${paths.stroke}" fill="none" ${ink} stroke-dasharray="${dash}"/>`,
            paths.heads && `<path d="${paths.heads}" fill="none" ${ink}/>`,
            paths.solidHeads && `<path d="${paths.solidHeads}" fill="${xml(style.strokeColor)}" ${ink}/>`,
        ];
        return outer(`<g transform="translate(${paths.x} ${paths.y})">${parts.filter(Boolean).join("")}</g>`);
    });
    const background = options.background === undefined ? BOARD_PALETTES[options.theme ?? "dark"].background : options.background;
    const defs = options.fontCss ? `<defs><style>${options.fontCss}</style></defs>` : "";
    const paper = background ? `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${background}"/>` : "";
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}">${defs}${paper}${elements.join("")}</svg>`;
}

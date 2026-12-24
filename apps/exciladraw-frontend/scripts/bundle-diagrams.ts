/**
 * Gathers drawings from this computer into one library file, ready for
 * Import on the diagrams page.
 *
 *   pnpm bundle-diagrams out.library.json ~/Projects "~/Work=Work" --canvas scene.json
 *
 * Each folder's immediate subfolders become sections; `folder=Name` files
 * everything in it under one name. `--canvas` takes a saved Excalidraw canvas
 * and splits it into the separate diagrams drawn on it.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { shapeBounds, boundsOf } from "../draw/geometry";
import { readDiagrams, serializeLibrary, titleFromFile, type Diagram } from "../draw/library";
import type { Shape } from "../draw/types";

const SKIP = new Set(["node_modules", ".git", ".next", "dist", "build", "venv", ".venv", "Library"]);

function* drawings(folder: string): Generator<string> {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
        const path = join(folder, entry.name);
        if (entry.isDirectory()) { if (!SKIP.has(entry.name)) yield* drawings(path); }
        else if (entry.name.endsWith(".excalidraw")) yield path;
    }
}

/** Two copies of a drawing match when their contents do, wherever they sit. */
function fingerprint(shapes: Shape[]) {
    const origin = boundsOf(shapes)!;
    return shapes.map((shape) => {
        const b = shapeBounds(shape);
        return `${shape.type}:${Math.round(b.minX - origin.minX)}:${Math.round(b.minY - origin.minY)}:${shape.type === "text" ? shape.text : ""}`;
    }).sort().join("|");
}

const [out, ...rest] = process.argv.slice(2);
if (!out || !rest.length) throw new Error("usage: bundle-diagrams <out> <folder[=Section]>... [--canvas <scene.json>]...");

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const diagrams: Diagram[] = [];
const seen = new Set<string>();
let repeated = 0;
const add = (diagram: Diagram) => {
    const print = fingerprint(diagram.shapes);
    if (seen.has(print)) { repeated++; return; }
    seen.add(print);
    let title = diagram.title;
    for (let n = 2; diagrams.some((d) => d.section === diagram.section && d.title === title); n++) title = `${diagram.title} ${n}`;
    diagrams.push({ ...diagram, title });
};

const sources: { path: string; canvas: boolean }[] = [];
for (let i = 0; i < rest.length; i++) sources.push(rest[i] === "--canvas" ? { path: rest[++i]!, canvas: true } : { path: rest[i]!, canvas: false });

for (const { path, canvas } of sources.sort((a, b) => Number(a.canvas) - Number(b.canvas))) {
    const [folder, name] = path.split("=") as [string, string?];
    if (canvas) {
        const text = readFileSync(folder, "utf8");
        for (const diagram of readDiagrams(text, { section: name ?? "Excalidraw canvas", title: "Untitled" }, true)) add(diagram);
        continue;
    }
    for (const file of [...drawings(folder)].sort()) {
        const parts = relative(folder, dirname(file)).split("/").filter(Boolean);
        const inner = basename(dirname(file));
        const title = titleFromFile(basename(file));
        const grouped = parts.length > 1 && /-|wireframes/.test(inner) && !/src$/.test(inner);
        for (const diagram of readDiagrams(readFileSync(file, "utf8"), {
            section: name ?? capital(parts[0] ?? basename(folder)),
            title: grouped ? `${titleFromFile(inner)}: ${title}` : title
        })) add(diagram);
    }
}

writeFileSync(out, serializeLibrary(diagrams));
const sections = new Map<string, number>();
for (const d of diagrams) sections.set(d.section, (sections.get(d.section) ?? 0) + 1);
console.log(`${diagrams.length} diagrams, ${diagrams.reduce((n, d) => n + d.shapes.length, 0)} shapes, ${repeated} repeats left out`);
for (const [section, count] of sections) console.log(`  ${section}: ${count}`);

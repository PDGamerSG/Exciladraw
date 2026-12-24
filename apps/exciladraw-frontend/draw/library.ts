import { joinRoomName } from "@repo/common/types";
import { parseDocument } from "./document";
import { splitDiagrams, titleOf } from "./excalidraw";
import type { Shape } from "./types";

/** Several diagrams in one file, each with the section it is filed under. */
export type Diagram = { section: string; title: string; shapes: Shape[] };

const FORMAT = "exciladraw-library";

export function serializeLibrary(diagrams: Diagram[]) {
    return JSON.stringify({ type: FORMAT, version: 1, diagrams });
}

const GENERIC = /^(docs?|diagrams?|diagrams-src|src|assets|submission|proposal|pitch|exports?|files?)$/i;

/**
 * The project a file belongs to, from where it was kept. A file under
 * `Untangle/docs/diagrams` belongs to Untangle, not to "diagrams"; choosing a
 * folder of projects makes each project its own section.
 */
export function sectionFromPath(path: string) {
    const folders = path.split("/").slice(0, -1);
    const telling = folders.filter((folder) => !GENERIC.test(folder));
    return (telling.length >= 3 ? telling[1] : telling[0]) ?? folders[0] ?? "";
}

/** `01-order_flow.excalidraw` reads better as "Order flow". */
export function titleFromFile(name: string) {
    const base = name.replace(/\.(exciladraw\.json|excalidraw|json)$/i, "").replace(/^[a-z]?\d+[\s._-]+(?=\p{L})/iu, "").replace(/[-_]+/g, " ").trim();
    const title = base || name;
    return title.charAt(0).toUpperCase() + title.slice(1);
}

/** Reads a drawing or a whole library, naming whatever has no name of its own. */
export function readDiagrams(text: string, fallback: { section: string; title: string }, split = false): Diagram[] {
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { throw new Error("This file is not a drawing."); }
    if (raw && typeof raw === "object" && "type" in raw && raw.type === FORMAT && "diagrams" in raw && Array.isArray(raw.diagrams)) {
        return raw.diagrams.map((entry: Partial<Diagram>, i) => ({
            section: typeof entry.section === "string" ? entry.section : fallback.section,
            title: typeof entry.title === "string" && entry.title ? entry.title : `${fallback.title} ${i + 1}`,
            shapes: parseDocument(JSON.stringify({ type: "exciladraw", version: 1, shapes: entry.shapes ?? [] }))
        }));
    }
    const shapes = parseDocument(text);
    const parts = split ? splitDiagrams(shapes) : [shapes];
    if (parts.length === 1) return [{ ...fallback, shapes }];
    return parts.map((part, i) => ({ section: fallback.section, title: titleOf(part) || `${fallback.title} ${i + 1}`, shapes: part }));
}

/** The name a diagram is stored under, trimmed to what the server accepts. */
export function roomNameOf({ section, title }: { section: string; title: string }) {
    const name = joinRoomName(section.slice(0, 40), title.slice(0, 75));
    return name.length < 3 ? `${name} diagram` : name;
}

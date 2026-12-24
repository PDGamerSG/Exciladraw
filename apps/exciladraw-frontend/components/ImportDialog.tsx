"use client";

import { useRef, useState } from "react";
import { Check, FileUp, FolderUp, Loader2, X } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { readDiagrams, roomNameOf, sectionFromPath, titleFromFile, type Diagram } from "@/draw/library";
import { cn } from "@/lib/utils";
import { Modal } from "./ui/modal";
import { Input } from "./ui/input";

type Item = Diagram & { key: string; status: "waiting" | "saving" | "done" | "exists" | "failed"; note?: string };

/** Brings many drawings in at once, each as its own diagram. */
export function ImportDialog({ existing, initial, onClose, onDone }: {
    existing: string[];
    initial?: File[];
    onClose: () => void;
    onDone: () => void;
}) {
    const filesRef = useRef<HTMLInputElement>(null);
    const folderRef = useRef<HTMLInputElement>(null);
    const started = useRef(false);
    const [items, setItems] = useState<Item[]>([]);
    const [problems, setProblems] = useState<string[]>([]);
    const [section, setSection] = useState("");
    const [split, setSplit] = useState(false);
    const [saving, setSaving] = useState(false);
    const [over, setOver] = useState(false);

    async function add(files: Iterable<File>) {
        const found: Item[] = [];
        const failed: string[] = [];
        for (const file of files) {
            if (!/\.(excalidraw|json|exciladraw)$/i.test(file.name)) continue;
            try {
                const path = file.webkitRelativePath;
                const diagrams = readDiagrams(await file.text(), { section: path ? sectionFromPath(path) : "", title: titleFromFile(file.name) }, split);
                for (const diagram of diagrams) found.push({ ...diagram, key: `${path || file.name}#${found.length}`, status: "waiting" });
            } catch (error) {
                // a folder is full of other JSON; only a drawing that fails to
                // read is worth mentioning
                if (/\.excalidraw$/i.test(file.name)) failed.push(`${file.name}: ${error instanceof Error ? error.message : "could not be read"}`);
            }
        }
        setItems((prev) => [...prev.filter((p) => !found.some((f) => f.key === p.key)), ...found]);
        setProblems(failed.length || found.length ? failed : ["No drawings found in there."]);
    }

    // files dropped on the page itself are read as soon as the dialog opens
    function begin(node: HTMLDivElement | null) {
        if (!node || started.current) return;
        started.current = true;
        if (initial?.length) void add(initial);
    }

    async function save() {
        setSaving(true);
        const taken = new Set(existing);
        const queue = items.filter((item) => item.status !== "done" && item.status !== "exists");
        const mark = (key: string, patch: Partial<Item>) => setItems((prev) => prev.map((item) => (item.key === key ? { ...item, ...patch } : item)));
        let failures = 0;
        // one at a time keeps them in order, newest section last
        for (const item of queue) {
            const name = roomNameOf({ section: item.section || section, title: item.title });
            if (taken.has(name)) { mark(item.key, { status: "exists" }); continue; }
            mark(item.key, { status: "saving", note: undefined });
            try {
                await api.post("/room/import", { name, shapes: item.shapes });
                taken.add(name);
                mark(item.key, { status: "done" });
            } catch (err) {
                failures++;
                mark(item.key, { status: "failed", note: errorMessage(err, "Couldn't save this one.") });
            }
        }
        setSaving(false);
        onDone();
        if (!failures) onClose();
    }

    const waiting = items.filter((item) => item.status === "waiting" || item.status === "failed").length;
    const pick = "inline-flex h-10 items-center gap-2 rounded-xl border border-ink-700 px-3.5 text-[13px] text-chalk-300 transition-colors duration-150 hover:border-ink-600 hover:bg-ink-800 hover:text-chalk-100 disabled:opacity-50";

    return (
        <Modal open onClose={() => { if (!saving) onClose(); }} title="Import drawings" className="max-w-xl"
            description="Bring in .excalidraw files or a saved board. Each one becomes its own diagram.">
            <div ref={begin}
                onDragOver={(e) => { e.preventDefault(); setOver(true); }}
                onDragLeave={() => setOver(false)}
                onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); void add(e.dataTransfer.files); }}
                className={cn("flex flex-wrap items-center justify-center gap-2 rounded-xl border border-dashed border-ink-600 px-4 py-6 transition-colors duration-150", over && "border-amber-400 bg-amber-400/5")}>
                <button type="button" className={pick} disabled={saving} onClick={() => filesRef.current?.click()}><FileUp className="h-4 w-4" /> Choose files</button>
                <button type="button" className={pick} disabled={saving} onClick={() => folderRef.current?.click()}><FolderUp className="h-4 w-4" /> Choose a folder</button>
                <p className="w-full text-center text-xs text-chalk-500">or drop files here</p>
                <input ref={filesRef} type="file" multiple accept=".excalidraw,.json,.exciladraw" aria-label="Choose drawings" className="hidden"
                    onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; void add(files); }} />
                <input ref={(node) => { folderRef.current = node; node?.setAttribute("webkitdirectory", ""); }} type="file" multiple aria-label="Choose a folder of drawings" className="hidden"
                    onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; void add(files); }} />
            </div>

            <label className="mt-3 flex items-center gap-2.5 text-[13px] text-chalk-300">
                <input type="checkbox" checked={split} disabled={saving || items.length > 0} onChange={(e) => setSplit(e.target.checked)} className="h-4 w-4 accent-[var(--amber-400)]" />
                Split a canvas that holds several diagrams
            </label>

            {items.length > 0 && (
                <>
                    {items.some((item) => !item.section) && (
                        <div className="mt-4">
                            <label htmlFor="import-section" className="mb-2 block text-[13px] text-chalk-300">Section for the ones without a folder</label>
                            <Input id="import-section" value={section} maxLength={40} disabled={saving} placeholder="No section" onChange={(e) => setSection(e.target.value)} />
                        </div>
                    )}
                    <ul aria-label="Drawings to import" className="mt-4 max-h-64 divide-y divide-ink-800 overflow-y-auto rounded-xl border border-ink-700">
                        {items.map((item) => (
                            <li key={item.key} className="flex items-center gap-3 px-3.5 py-2 text-[13px]">
                                <span className="min-w-0 flex-1 truncate text-chalk-100">
                                    {(item.section || section) && <span className="text-chalk-500">{item.section || section} / </span>}{item.title}
                                </span>
                                <span className={cn("shrink-0 text-xs text-chalk-500", item.status === "failed" && "text-destructive")}>
                                    {item.status === "saving" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-label="Saving" />
                                        : item.status === "done" ? <Check className="h-3.5 w-3.5 text-pen-green" aria-label="Imported" />
                                            : item.status === "exists" ? "Already here"
                                                : item.status === "failed" ? item.note : `${item.shapes.length} shapes`}
                                </span>
                                {!saving && item.status === "waiting" && (
                                    <button type="button" aria-label={`Leave out ${item.title}`} onClick={() => setItems((prev) => prev.filter((i) => i.key !== item.key))}
                                        className="flex h-6 w-6 items-center justify-center rounded-md text-chalk-500 hover:bg-ink-800 hover:text-chalk-100"><X className="h-3.5 w-3.5" /></button>
                                )}
                            </li>
                        ))}
                    </ul>
                </>
            )}
            {problems.length > 0 && <ul role="alert" className="mt-3 space-y-1 text-[13px] text-destructive">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}

            <div className="mt-5 flex justify-end gap-2">
                <button type="button" onClick={onClose} disabled={saving} className="inline-flex h-10 items-center rounded-xl px-4 text-[13px] text-chalk-300 transition-colors hover:bg-ink-800 hover:text-chalk-100 disabled:opacity-50">
                    {items.some((item) => item.status === "done") ? "Close" : "Cancel"}
                </button>
                <button type="button" onClick={save} disabled={saving || !waiting}
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-[13px] font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-50">
                    {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {saving ? "Importing…" : waiting ? `Import ${waiting} ${waiting === 1 ? "diagram" : "diagrams"}` : "Import"}
                </button>
            </div>
        </Modal>
    );
}

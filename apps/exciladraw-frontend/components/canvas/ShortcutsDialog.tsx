"use client";

import { Modal } from "@/components/ui/modal";
import { TOOLS } from "./Toolbar";

const EDITING: [string, string][] = [
    ["Label a box or arrow", "Enter · double-click"],
    ["Undo / redo", "Ctrl Z / Ctrl ⇧ Z"],
    ["Select everything", "Ctrl A"],
    ["Duplicate", "Ctrl D · Alt drag"],
    ["Copy / cut / paste", "Ctrl C / X / V"],
    ["Copy / paste style", "Ctrl Alt C / V"],
    ["Group / ungroup", "Ctrl G / Ctrl ⇧ G"],
    ["Bring to front / send to back", "Ctrl ] / Ctrl ["],
    ["Delete", "Delete"],
    ["Nudge / nudge further", "Arrows / ⇧ Arrows"],
    ["Square off, snap angle, keep shape", "Hold ⇧"],
    ["Keep the tool selected", "Q"],
];

const VIEW: [string, string][] = [
    ["Pan", "Space drag · scroll"],
    ["Zoom", "Ctrl scroll · pinch"],
    ["Zoom in / out / 100%", "Ctrl + / − / 0"],
    ["Fit drawing to screen", "⇧ 1"],
    ["Show or hide the grid", "Ctrl '"],
    ["Export", "Ctrl ⇧ E"],
];

function Row({ label, keys }: { label: string; keys: string }) {
    return (
        <div className="flex items-baseline justify-between gap-4 py-1.5">
            <span className="text-[13px] text-chalk-300">{label}</span>
            <kbd className="shrink-0 font-mono text-[11px] text-chalk-500">{keys}</kbd>
        </div>
    );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <section>
            <h3 className="eyebrow mb-1 border-b border-ink-700 pb-2">{title}</h3>
            <div className="divide-y divide-ink-800">{children}</div>
        </section>
    );
}

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
    return (
        <Modal
            open={open}
            onClose={onClose}
            title="Keyboard shortcuts"
            className="max-w-2xl"
        >
            <p className="mb-4 text-xs text-chalk-300">On a Mac, use Command for Ctrl and Option for Alt. Copy and paste work between boards, and from Excalidraw.</p>
            <div className="grid max-h-[70vh] gap-6 overflow-y-auto pr-1 sm:grid-cols-2">
                <Group title="Tools">
                    {TOOLS.map(({ label, digit, letter }) => (
                        <Row key={label} label={label} keys={`${letter} · ${digit}`} />
                    ))}
                </Group>
                <div className="flex flex-col gap-6">
                    <Group title="Editing">
                        {EDITING.map(([label, keys]) => (
                            <Row key={label} label={label} keys={keys} />
                        ))}
                    </Group>
                    <Group title="Getting around">
                        {VIEW.map(([label, keys]) => (
                            <Row key={label} label={label} keys={keys} />
                        ))}
                    </Group>
                </div>
            </div>
        </Modal>
    );
}

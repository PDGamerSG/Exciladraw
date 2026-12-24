"use client";

import { useId, useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { joinRoomName, splitRoomName } from "@repo/common/types";
import { api, errorMessage } from "@/lib/api";
import { Modal } from "./ui/modal";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

/** Renames a diagram, and files it under a section. */
export function RenameDialog({ roomId, name, sections, onClose, onRenamed }: {
    roomId: number;
    name: string;
    sections: string[];
    onClose: () => void;
    onRenamed: (name: string) => void;
}) {
    const listId = useId();
    const [title, setTitle] = useState(() => splitRoomName(name).title);
    const [section, setSection] = useState(() => splitRoomName(name).section);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const next = joinRoomName(section, title);

    async function submit(e: FormEvent) {
        e.preventDefault();
        if (next === name) { onClose(); return; }
        setSaving(true);
        setError("");
        try {
            await api.patch(`/room/${roomId}`, { name: next });
            onRenamed(next);
            onClose();
        } catch (err) {
            setError(errorMessage(err, "Couldn't rename this diagram. Try again."));
            setSaving(false);
        }
    }

    return (
        <Modal open onClose={onClose} title="Rename or move">
            <form onSubmit={submit} className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                    <Label htmlFor={`${listId}-title`} className="text-[13px] text-chalk-300">Name</Label>
                    <Input id={`${listId}-title`} value={title} maxLength={75} required onChange={(e) => setTitle(e.target.value)} />
                </div>
                <div className="flex flex-col gap-2">
                    <Label htmlFor={`${listId}-section`} className="text-[13px] text-chalk-300">Section</Label>
                    <Input id={`${listId}-section`} value={section} maxLength={40} list={listId} autoComplete="off"
                        placeholder="Leave empty for no section" onChange={(e) => setSection(e.target.value)} />
                    <datalist id={listId}>{sections.map((s) => <option key={s} value={s} />)}</datalist>
                </div>
                {error && <p role="alert" className="text-[13px] text-destructive">{error}</p>}
                <div className="flex justify-end gap-2">
                    <button type="button" onClick={onClose} className="inline-flex h-10 items-center rounded-xl px-4 text-[13px] text-chalk-300 transition-colors hover:bg-ink-800 hover:text-chalk-100">Cancel</button>
                    <button type="submit" disabled={saving || next.length < 3} className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-[13px] font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-50">
                        {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save
                    </button>
                </div>
            </form>
        </Modal>
    );
}

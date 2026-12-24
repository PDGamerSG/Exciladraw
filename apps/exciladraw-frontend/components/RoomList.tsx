"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileUp, Loader2, MoreHorizontal, Pencil, Plus, Search, Share2, Trash2, Workflow } from "lucide-react";
import { joinRoomName, splitRoomName } from "@repo/common/types";
import { api, errorMessage, isAuthError } from "@/lib/api";
import { dropCache } from "@/draw/cache";
import { roomNameOf } from "@/draw/library";
import { fetchRooms, saveRooms, savedRooms, type Room } from "@/lib/rooms";
import { currentUserId, signOut } from "@/lib/session";
import type { Shape } from "@/draw/types";
import { wakeServers } from "@/lib/wake";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ShareDialog } from "@/components/canvas/ShareDialog";
import { Backdrop } from "@/components/Backdrop";
import { DiagramThumb } from "@/components/DiagramThumb";
import { ImportDialog } from "@/components/ImportDialog";
import { RenameDialog } from "@/components/RenameDialog";
import { SiteHeader } from "@/components/SiteHeader";
import { TextDiagramDialog } from "@/components/TextDiagramDialog";

const UNFILED = "Not in a section";

const menuClass = "panel w-52 rounded-xl border-ink-700 bg-ink-850 p-1.5 text-chalk-100";
const itemClass = "gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-chalk-300 focus:bg-ink-750 focus:text-chalk-100 [&_svg]:size-4 [&_svg]:text-chalk-500";

function plural(count: number, one: string, many: string) {
    return `${count} ${count === 1 ? one : many}`;
}

function DiagramCard({ room, onRename, onShare, onRemove }: { room: Room; onRename: () => void; onShare: () => void; onRemove: () => void }) {
    const router = useRouter();
    const { title } = splitRoomName(room.slug);
    const href = `/canvas/${room.id}`;
    return (
        <li onPointerEnter={() => router.prefetch(href)} className="group relative overflow-hidden rounded-xl border border-ink-800 bg-ink-900 transition-[border-color,transform] duration-200 ease-[var(--ease-out)] focus-within:border-ink-600 hover:border-ink-600">
            <DiagramThumb room={room} />
            <div className="flex items-center gap-2 border-t border-ink-800 py-2.5 pl-3.5 pr-2">
                <div className="min-w-0 flex-1">
                    {/* the link covers the whole card, and the menu sits above it */}
                    <Link href={href} prefetch={false} className="block truncate text-[13px] font-medium text-chalk-100 after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-mark-400" title={title}>
                        {title}
                    </Link>
                    <p className="mt-0.5 text-xs text-chalk-500">
                        {room.shapeCount ? plural(room.shapeCount, "shape", "shapes") : "Empty"}
                        {room.memberCount > 1 && `, ${plural(room.memberCount, "person", "people")}`}
                        {!room.isAdmin && <span className="text-mark-400">, shared with you</span>}
                    </p>
                </div>
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <button type="button" aria-label={`Options for ${title}`}
                            className="relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-chalk-500 transition-colors duration-150 hover:bg-ink-750 hover:text-chalk-100 data-[state=open]:bg-ink-750 data-[state=open]:text-chalk-100">
                            <MoreHorizontal className="h-4 w-4" />
                        </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" sideOffset={6} className={menuClass}>
                        {room.isAdmin && (
                            <>
                                <DropdownMenuItem onSelect={onRename} className={itemClass}><Pencil /> Rename or move</DropdownMenuItem>
                                <DropdownMenuItem onSelect={onShare} className={itemClass}><Share2 /> Invite people</DropdownMenuItem>
                                <DropdownMenuSeparator className="my-1.5 bg-ink-700" />
                            </>
                        )}
                        <DropdownMenuItem onSelect={onRemove} className={cn(itemClass, "focus:bg-destructive/12 focus:text-destructive [&_svg]:focus:text-destructive")}>
                            <Trash2 /> {room.isAdmin ? "Delete" : "Leave"}
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            </div>
        </li>
    );
}

export function RoomList() {
    const router = useRouter();
    const [rooms, setRooms] = useState<Room[]>([]);
    const [roomName, setRoomName] = useState("");
    const [loading, setLoading] = useState(true);
    const [slow, setSlow] = useState(false);
    const [creating, setCreating] = useState(false);
    const [error, setError] = useState("");
    const [query, setQuery] = useState("");
    const [section, setSection] = useState<string | null>(null);
    const [sharing, setSharing] = useState<Room | null>(null);
    const [renaming, setRenaming] = useState<Room | null>(null);
    const [confirming, setConfirming] = useState<Room | null>(null);
    const [removing, setRemoving] = useState(false);
    const [importing, setImporting] = useState<{ files?: File[] } | null>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    const [fromText, setFromText] = useState(false);

    const leave = useCallback(() => {
        signOut();
        router.replace("/signin");
    }, [router]);

    const load = useCallback(async () => {
        try {
            setRooms(await fetchRooms());
            setError("");
        } catch (err) {
            // an expired or rejected token should send you back to sign in
            // rather than leaving you on an empty list
            if (isAuthError(err)) leave();
            else setError(errorMessage(err, "Couldn't load your diagrams."));
        } finally {
            setLoading(false);
        }
    }, [leave]);

    useEffect(() => {
        const userId = currentUserId();
        if (!userId) {
            router.replace("/signin");
            return;
        }
        wakeServers();
        // last time's list goes up at once and is corrected when the server answers
        const saved = savedRooms(userId);
        if (saved) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- storage can only be read in the browser
            setRooms(saved);
            setLoading(false);
        }
        void load();
        const timer = setTimeout(() => setSlow(true), 4000);
        return () => clearTimeout(timer);
    }, [router, load]);

    // the board's code is fetched while the list is being looked over, so a
    // click only has to draw
    useEffect(() => {
        const load = () => { void import("@/components/Canvas"); };
        if (typeof requestIdleCallback === "undefined") { const timer = setTimeout(load, 800); return () => clearTimeout(timer); }
        const idle = requestIdleCallback(load, { timeout: 2500 });
        return () => cancelIdleCallback(idle);
    }, []);

    useEffect(() => {
        if (!loading) saveRooms(currentUserId(), rooms);
    }, [rooms, loading]);

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement | null;
            if (e.key !== "/" || e.metaKey || e.ctrlKey || target?.closest?.("input, textarea, [role=dialog], [role=menu]")) return;
            e.preventDefault();
            searchRef.current?.focus();
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, []);

    const sections = useMemo(() => {
        const counts = new Map<string, number>();
        for (const room of rooms) {
            const name = splitRoomName(room.slug).section || UNFILED;
            counts.set(name, (counts.get(name) ?? 0) + 1);
        }
        return [...counts].sort(([a], [b]) => (a === UNFILED ? 1 : b === UNFILED ? -1 : a.localeCompare(b)));
    }, [rooms]);
    const named = sections.map(([name]) => name).filter((name) => name !== UNFILED);
    // the last diagram in a section can be moved or deleted while it is open
    const current = section !== null && sections.some(([name]) => name === section) ? section : null;

    const groups = useMemo(() => {
        const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const shown = rooms.filter((room) => {
            if (current && (splitRoomName(room.slug).section || UNFILED) !== current) return false;
            return words.every((word) => room.slug.toLowerCase().includes(word));
        });
        const order = new Map(sections.map(([name], i) => [name, i]));
        const grouped = new Map<string, Room[]>();
        for (const room of shown) {
            const name = splitRoomName(room.slug).section || UNFILED;
            grouped.set(name, [...(grouped.get(name) ?? []), room]);
        }
        // a section reads like a contents page; loose diagrams stay newest first
        for (const [name, list] of grouped) {
            if (name !== UNFILED) list.sort((a, b) => a.slug.localeCompare(b.slug, undefined, { numeric: true }));
        }
        return [...grouped].sort(([a], [b]) => order.get(a)! - order.get(b)!);
    }, [rooms, query, current, sections]);

    async function createRoom(e: FormEvent) {
        e.preventDefault();
        const title = roomName.trim();
        if (!title) return;
        setError("");
        setCreating(true);
        try {
            const name = joinRoomName(current && current !== UNFILED ? current : "", title);
            const res = await api.post<{ roomId: number }>("/room", { name });
            router.push(`/canvas/${res.data.roomId}`);
        } catch (err) {
            setError(errorMessage(err, "Couldn't create that diagram. Try another name."));
            setCreating(false);
        }
    }

    async function createFromText(shapes: Shape[], title: string) {
        try {
            const name = roomNameOf({ section: current && current !== UNFILED ? current : "", title: roomName.trim() || title || "Untitled diagram" });
            const res = await api.post<{ roomId: number }>("/room/import", { name, shapes });
            router.push(`/canvas/${res.data.roomId}`);
        } catch (err) {
            setFromText(false);
            setError(errorMessage(err, "Couldn't create that diagram. Try again."));
        }
    }

    async function removeRoom(room: Room) {
        setRemoving(true);
        try {
            await api.delete(`/room/${room.id}`);
            void dropCache(String(room.id));
            setRooms((prev) => prev.filter((r) => r.id !== room.id));
        } catch (err) {
            setError(errorMessage(err, "Couldn't remove that diagram."));
        } finally {
            setConfirming(null);
            setRemoving(false);
        }
    }

    const quiet = "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-ink-700 px-3.5 text-[13px] text-chalk-300 transition-colors duration-150 hover:border-ink-600 hover:bg-ink-850 hover:text-chalk-100";
    const sectionButton = (active: boolean) => cn(
        "flex h-9 shrink-0 items-center justify-between gap-3 rounded-lg px-3 text-left text-[13px] text-chalk-300 transition-colors duration-150 hover:bg-ink-850 hover:text-chalk-100",
        active && "bg-ink-800 text-chalk-100"
    );
    const confirmTitle = confirming && splitRoomName(confirming.slug).title;

    return (
        <TooltipProvider delayDuration={400}>
            <div className="relative isolate min-h-dvh"
                onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
                onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files.length) setImporting({ files: [...e.dataTransfer.files] }); }}>
                <Backdrop className="h-[520px]" />
                <SiteHeader wide />

                <div className="mx-auto w-full max-w-[1400px] px-4 sm:px-8">
                    <div className="mt-8 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                        <h1 className="font-display text-2xl font-semibold tracking-tight text-chalk-100">Your diagrams</h1>
                        <div className="flex flex-wrap gap-2 lg:flex-nowrap">
                            <button type="button" onClick={() => setImporting({})} className={quiet}><FileUp className="h-4 w-4" /> Import</button>
                            <button type="button" onClick={() => setFromText(true)} className={quiet}><Workflow className="h-4 w-4" /> From text</button>
                            <form onSubmit={createRoom} className="flex min-w-0 flex-1 basis-72 gap-2 lg:w-96 lg:flex-none lg:basis-auto">
                                <Input type="text" aria-label="Name for a new diagram"
                                    placeholder={current && current !== UNFILED ? `New diagram in ${current}` : "Name a new diagram"}
                                    value={roomName} onChange={(e) => setRoomName(e.target.value)} minLength={3} maxLength={75} className="h-10 min-w-0" />
                                <button type="submit" disabled={creating || roomName.trim().length < 3}
                                    className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-[13px] font-medium text-primary-foreground transition-[background-color,transform,opacity] duration-150 hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-40">
                                    {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Create
                                </button>
                            </form>
                        </div>
                    </div>

                    {error && (
                        <p role="alert" className="mt-5 flex items-center justify-between gap-4 rounded-xl border border-destructive/25 bg-destructive/10 px-3.5 py-2.5 text-[13px] text-destructive">
                            {error}
                            {!rooms.length && <button type="button" onClick={() => { setLoading(true); void load(); }} className="shrink-0 underline underline-offset-4">Try again</button>}
                        </p>
                    )}

                    <div className="mt-7 grid gap-6 pb-20 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-10">
                        <aside className="min-w-0 lg:sticky lg:top-[4.5rem] lg:max-h-[calc(100dvh-5rem)] lg:self-start lg:overflow-y-auto">
                            <div className="relative mb-3">
                                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-chalk-500" aria-hidden />
                                <input ref={searchRef} type="search" aria-label="Search diagrams" placeholder="Search" value={query}
                                    onChange={(e) => setQuery(e.target.value)}
                                    onKeyDown={(e) => { if (e.key === "Escape") { setQuery(""); e.currentTarget.blur(); } }}
                                    className="peer h-9 w-full rounded-lg border border-ink-700 bg-ink-900 pl-9 pr-8 text-[13px] text-chalk-100 outline-none transition-colors placeholder:text-chalk-500 focus:border-mark-400" />
                                <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-ink-700 px-1.5 font-mono text-[10px] text-chalk-500 peer-focus:hidden lg:block">/</kbd>
                            </div>
                            {sections.length > 0 && (
                                <nav aria-label="Sections" className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
                                    <button type="button" aria-pressed={current === null} onClick={() => setSection(null)} className={sectionButton(current === null)}>
                                        All diagrams <span className="font-mono text-[11px] tabular-nums text-chalk-500">{rooms.length}</span>
                                    </button>
                                    {sections.map(([name, count]) => (
                                        <button key={name} type="button" aria-pressed={current === name} onClick={() => setSection(name)} className={sectionButton(current === name)}>
                                            <span className="truncate">{name}</span> <span className="font-mono text-[11px] tabular-nums text-chalk-500">{count}</span>
                                        </button>
                                    ))}
                                </nav>
                            )}
                        </aside>

                        <main className="min-w-0">
                            {loading ? (
                                <div role="status">
                                    <p className="mb-4 flex items-center gap-2.5 text-[13px] text-chalk-500">
                                        <Loader2 className="h-4 w-4 animate-spin" />
                                        {slow ? "Waking the server. This can take up to a minute after a quiet spell." : "Loading your diagrams"}
                                    </p>
                                    <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-4" aria-hidden>
                                        {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="aspect-[16/12.5] animate-pulse rounded-xl border border-ink-800 bg-ink-900" />)}
                                    </div>
                                </div>
                            ) : rooms.length === 0 ? (
                                <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed border-ink-700 px-6 py-20 text-center">
                                    <h2 className="font-display text-lg font-semibold tracking-tight text-chalk-100">No diagrams yet</h2>
                                    <p className="max-w-sm text-sm leading-relaxed text-chalk-300">Name one above to start drawing, or bring over the ones you already have in Excalidraw.</p>
                                    <button type="button" onClick={() => setImporting({})}
                                        className="inline-flex h-10 items-center gap-2 rounded-xl border border-ink-700 bg-ink-900 px-4 text-[13px] text-chalk-100 transition-colors hover:border-ink-600 hover:bg-ink-850">
                                        <FileUp className="h-4 w-4" /> Import drawings
                                    </button>
                                </div>
                            ) : groups.length === 0 ? (
                                <p role="status" className="py-16 text-center text-sm text-chalk-300">Nothing matches “{query}”{current && ` in ${current}`}.</p>
                            ) : (
                                <div className="flex flex-col gap-10">
                                    {groups.map(([name, list]) => (
                                        <section key={name} aria-label={name}>
                                            {(sections.length > 1 || name !== UNFILED) && (
                                                <h2 className="mb-3.5 flex items-baseline gap-2.5 font-display text-base font-semibold tracking-tight text-chalk-100">
                                                    {name} <span className="font-mono text-[11px] font-normal tabular-nums text-chalk-500">{list.length}</span>
                                                </h2>
                                            )}
                                            <ul className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-4">
                                                {list.map((room) => (
                                                    <DiagramCard key={room.id} room={room} onRename={() => setRenaming(room)} onShare={() => setSharing(room)} onRemove={() => setConfirming(room)} />
                                                ))}
                                            </ul>
                                        </section>
                                    ))}
                                </div>
                            )}
                        </main>
                    </div>
                </div>

                {fromText && <TextDiagramDialog action="Create diagram" onSubmit={createFromText} onClose={() => setFromText(false)} />}
                {importing && (
                    <ImportDialog existing={rooms.map((room) => room.slug)} initial={importing.files} onClose={() => setImporting(null)} onDone={load} />
                )}
                {renaming && (
                    <RenameDialog roomId={renaming.id} name={renaming.slug} sections={named} onClose={() => setRenaming(null)}
                        onRenamed={(slug) => setRooms((prev) => prev.map((room) => (room.id === renaming.id ? { ...room, slug } : room)))} />
                )}
                <ShareDialog
                    open={sharing !== null}
                    onClose={() => setSharing(null)}
                    inviteCode={sharing?.inviteCode}
                    roomName={sharing ? splitRoomName(sharing.slug).title : undefined}
                />

                <Modal
                    open={confirming !== null}
                    onClose={() => setConfirming(null)}
                    title={confirming?.isAdmin ? `Delete ${confirmTitle}?` : `Leave ${confirmTitle}?`}
                    description={
                        confirming?.isAdmin
                            ? "The diagram and everything drawn on it is deleted for everyone. This can't be undone."
                            : "The diagram stays for everyone else. You'll need a new invite link to come back."
                    }
                >
                    <div className="flex justify-end gap-2">
                        <button
                            type="button"
                            onClick={() => setConfirming(null)}
                            className="inline-flex h-10 items-center rounded-xl px-4 text-[13px] text-chalk-300 transition-colors hover:bg-ink-800 hover:text-chalk-100"
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            disabled={removing}
                            onClick={() => confirming && removeRoom(confirming)}
                            className="inline-flex h-10 items-center gap-2 rounded-xl bg-destructive px-4 text-[13px] font-medium text-destructive-foreground transition-colors hover:opacity-90 disabled:opacity-60"
                        >
                            {removing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                            {confirming?.isAdmin ? "Delete" : "Leave"}
                        </button>
                    </div>
                </Modal>
            </div>
        </TooltipProvider>
    );
}

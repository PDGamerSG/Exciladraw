"use client";

import Link from "next/link";
import { useRef } from "react";
import { ArrowLeft, Check, Download, ClipboardList, FolderOpen, Grid3x3, House, Keyboard, LayoutTemplate, Menu, Pencil, Save, Trash2, Workflow } from "lucide-react";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { setStartPage, useStartPage } from "@/lib/start";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const itemClass =
    "gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-chalk-300 focus:bg-ink-750 focus:text-chalk-100 [&_svg]:size-4 [&_svg]:text-chalk-500";

export function BoardMenu({
    home,
    onExport,
    onRename,
    onToggleGrid,
    gridVisible,
    onTemplates,
    onFromText,
    onCopyText,
    onImport,
    onSave,
    onSaveSelection,
    canSaveSelection,
    ready,
    onClearBoard,
    onShowShortcuts,
    canClear,
}: {
    /** Where leaving the board leads: the diagrams, or the front page. */
    home: "/" | "/room";
    onExport: () => void;
    /** Absent for guests, who cannot rename someone else's board. */
    onRename?: () => void;
    onToggleGrid: () => void;
    gridVisible: boolean;
    onTemplates: () => void;
    onFromText: () => void;
    onCopyText: () => void;
    onImport: () => void;
    onSave: () => void;
    onSaveSelection: () => void;
    canSaveSelection: boolean;
    ready: boolean;
    onClearBoard: () => void;
    onShowShortcuts: () => void;
    canClear: boolean;
}) {
    const start = useStartPage();
    const triggerRef = useRef<HTMLButtonElement>(null);
    const pendingDialog = useRef<(() => void) | null>(null);
    return (
        <DropdownMenu>
            <Tooltip>
                <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                        <button
                            ref={triggerRef}
                            type="button"
                            aria-label="Board menu"
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-chalk-300 transition-colors duration-150 hover:bg-ink-800 hover:text-chalk-100 data-[state=open]:bg-ink-800"
                        >
                            <Menu className="h-[18px] w-[18px]" />
                        </button>
                    </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent side="bottom">Board menu</TooltipContent>
            </Tooltip>

            <DropdownMenuContent
                align="start"
                sideOffset={8}
                className="panel max-h-[calc(100dvh-5rem)] w-56 overflow-y-auto rounded-xl border-ink-700 bg-ink-850 p-1.5 text-chalk-100"
                onCloseAutoFocus={(event) => {
                    const openDialog = pendingDialog.current;
                    if (!openDialog) return;
                    event.preventDefault();
                    pendingDialog.current = null;
                    triggerRef.current?.focus();
                    openDialog();
                }}
            >
                <DropdownMenuItem asChild className={itemClass}>
                    <Link href={home}>
                        <ArrowLeft />
                        {home === "/" ? "Back to home" : "Back to your diagrams"}
                    </Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator className="my-1.5 bg-ink-700" />
                <DropdownMenuItem onSelect={() => { pendingDialog.current = onTemplates; }} disabled={!ready} className={itemClass}>
                    <LayoutTemplate /> Browse templates
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { pendingDialog.current = onFromText; }} disabled={!ready} className={itemClass}>
                    <Workflow /> Diagram from text
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onImport} disabled={!ready} className={itemClass}>
                    <FolderOpen /> Open a drawing
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onSave} disabled={!ready || !canClear} className={itemClass}>
                    <Save /> Save board file
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onSaveSelection} disabled={!ready || !canSaveSelection} className={itemClass}>
                    <Save /> Save selection as file
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { pendingDialog.current = onExport; }} disabled={!ready || !canClear} className={itemClass}>
                    <Download /> Export image
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onCopyText} disabled={!ready || !canClear} className={itemClass}>
                    <ClipboardList /> Copy as text
                </DropdownMenuItem>
                <DropdownMenuSeparator className="my-1.5 bg-ink-700" />
                {onRename && (
                    <DropdownMenuItem onSelect={() => { pendingDialog.current = onRename; }} className={itemClass}>
                        <Pencil /> Rename or move
                    </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={onToggleGrid} className={itemClass}>
                    <Grid3x3 /> {gridVisible ? "Hide grid" : "Show grid"}
                </DropdownMenuItem>
                {home === "/" && (
                    <DropdownMenuItem onSelect={(e) => { e.preventDefault(); setStartPage(start === "board" ? "home" : "board"); }} className={itemClass}>
                        <House /> <span className="flex-1">Always open here</span> {start === "board" && <><Check aria-hidden /><span className="sr-only">On</span></>}
                    </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => { pendingDialog.current = onShowShortcuts; }} className={itemClass}>
                    <Keyboard />
                    Keyboard shortcuts
                </DropdownMenuItem>

                <DropdownMenuSeparator className="my-1.5 bg-ink-700" />

                <DropdownMenuItem
                    onSelect={onClearBoard}
                    disabled={!canClear}
                    className="gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-chalk-300 focus:bg-destructive/12 focus:text-destructive data-[disabled]:opacity-40 [&_svg]:size-4 [&_svg]:text-chalk-500 [&_svg]:focus:text-destructive"
                >
                    <Trash2 />
                    Erase everything
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

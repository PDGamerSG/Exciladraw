"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bot, KeyRound, LayoutGrid, LogOut } from "lucide-react";
import { refreshSession, signOut, useUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { AgentAccessDialog } from "./AgentAccessDialog";
import { ChangePasswordDialog } from "./ChangePasswordDialog";

const itemClass = "gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-chalk-300 focus:bg-ink-750 focus:text-chalk-100 [&_svg]:size-4 [&_svg]:text-chalk-500";

/** Who you are signed in as, and what you can do about it. Same on every page. */
export function AccountMenu({ showName = false }: { showName?: boolean }) {
    const router = useRouter();
    const user = useUser();
    const [dialog, setDialog] = useState<"agents" | "password" | null>(null);
    const close = useCallback(() => setDialog(null), []);

    useEffect(() => { void refreshSession(); }, []);

    if (!user) return null;
    const name = user.name || user.email?.split("@")[0] || "Account";

    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <button type="button" aria-label={`Account: signed in as ${name}`}
                        className={cn("pointer-events-auto flex h-9 shrink-0 items-center gap-2 rounded-full text-[13px] text-chalk-100 transition-colors duration-150 hover:bg-ink-800 data-[state=open]:bg-ink-800", showName ? "sm:pr-3" : "")}>
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-ink-700 font-display text-[13px] font-semibold uppercase text-chalk-100" aria-hidden>{name.charAt(0)}</span>
                        {showName && <span className="hidden max-w-32 truncate sm:inline">{name}</span>}
                    </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" sideOffset={8} className="panel w-60 rounded-xl border-ink-700 bg-ink-850 p-1.5 text-chalk-100">
                    <div className="px-2.5 pb-2 pt-1.5">
                        <p className="truncate text-[13px] font-medium text-chalk-100">{name}</p>
                        {user.email && <p className="truncate text-xs text-chalk-500">{user.email}</p>}
                    </div>
                    <DropdownMenuSeparator className="my-1.5 bg-ink-700" />
                    <DropdownMenuItem asChild className={itemClass}><Link href="/room"><LayoutGrid /> Your diagrams</Link></DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setDialog("agents")} className={itemClass}><Bot /> Agent access</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setDialog("password")} className={itemClass}><KeyRound /> Change password</DropdownMenuItem>
                    <DropdownMenuSeparator className="my-1.5 bg-ink-700" />
                    <DropdownMenuItem onSelect={() => { signOut(); router.push("/signin"); }} className={itemClass}><LogOut /> Sign out</DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
            {dialog === "agents" && <AgentAccessDialog onClose={close} />}
            {dialog === "password" && <ChangePasswordDialog onClose={close} />}
        </>
    );
}

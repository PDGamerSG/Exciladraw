"use client";

import { useState, type MouseEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Pencil } from "lucide-react";
import { toast } from "sonner";
import { errorMessage, isAuthError } from "@/lib/api";
import { createBoard } from "@/lib/rooms";
import { signOut, useUser } from "@/lib/session";

/** The landing page's buttons. Drawing comes first, with or without an account. */
export function HomeActions({ closing = false }: { closing?: boolean }) {
    const router = useRouter();
    const user = useUser();
    const [opening, setOpening] = useState(false);
    const primary = "inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-6 text-sm font-medium text-primary-foreground transition-colors duration-200 hover:bg-primary-hover sm:w-auto";
    const secondary = "inline-flex h-11 w-full items-center justify-center rounded-xl border border-ink-700 px-6 text-sm text-chalk-300 transition-colors duration-200 hover:border-ink-600 hover:bg-ink-850 hover:text-chalk-100 sm:w-auto";

    // someone signed in gets a board of their own, saved from the first stroke.
    // everyone else follows the link to the one kept in their browser
    async function start(e: MouseEvent) {
        if (!user || e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        if (opening) return;
        setOpening(true);
        try {
            router.push(`/canvas/${await createBoard()}`);
        } catch (err) {
            if (isAuthError(err)) {
                signOut();
                router.push("/draw");
                return;
            }
            toast.error(errorMessage(err, "Couldn't open a new board. Try again."));
            setOpening(false);
        }
    }

    return (
        <div className={closing ? "mt-8 flex justify-center" : "mt-9 flex flex-col items-center justify-center gap-2.5 sm:flex-row"}>
            <Link href="/draw" onClick={start} aria-busy={opening} className={primary}>
                {opening ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pencil className="h-4 w-4" />}
                Start drawing
            </Link>
            {!closing && <Link href={user ? "/room" : "/signin"} className={secondary}>{user ? "Your diagrams" : "Sign in"}</Link>}
            {!closing && user && <Link href="/agents" className={secondary}>Connect an agent</Link>}
        </div>
    );
}

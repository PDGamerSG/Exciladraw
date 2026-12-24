"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useUser } from "@/lib/session";

/** The landing page's buttons, which should not invite someone in twice. */
export function HomeActions({ closing = false }: { closing?: boolean }) {
    const user = useUser();
    const primary = "group inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-6 text-sm font-medium text-primary-foreground transition-colors duration-200 hover:bg-primary-hover sm:w-auto";
    const secondary = "inline-flex h-11 w-full items-center justify-center rounded-xl border border-ink-700 px-6 text-sm text-chalk-300 transition-colors duration-200 hover:border-ink-600 hover:bg-ink-850 hover:text-chalk-100 sm:w-auto";
    return (
        <div className={closing ? "mt-8 flex justify-center" : "mt-9 flex flex-col items-center justify-center gap-2.5 sm:flex-row"}>
            <Link href={user ? "/room" : "/signup"} className={primary}>
                {user ? "Open your diagrams" : closing ? "Start drawing, it's free" : "Start a board"}
                <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" />
            </Link>
            {!closing && <Link href={user ? "/agents" : "/signin"} className={secondary}>{user ? "Connect an agent" : "Sign in"}</Link>}
        </div>
    );
}

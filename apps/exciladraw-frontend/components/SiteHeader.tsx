"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { AccountMenu } from "./AccountMenu";
import { ThemeControl } from "./ThemeControl";
import { Wordmark } from "./Wordmark";

/** The bar across the top of every page except the board. */
export function SiteHeader({ wide = false }: { wide?: boolean }) {
    const user = useUser();
    const pathname = usePathname();
    const link = (href: string) => cn(
        "hidden h-9 items-center rounded-lg px-3 text-[13px] text-chalk-300 transition-colors duration-150 hover:bg-ink-800 hover:text-chalk-100 sm:inline-flex",
        pathname === href && "text-chalk-100"
    );

    return (
        <header className="sticky top-0 z-30 border-b border-ink-800/80 bg-ink-950/90 supports-[backdrop-filter]:bg-ink-950/55 supports-[backdrop-filter]:backdrop-blur-xl">
            <div className={cn("mx-auto flex h-14 items-center gap-1 px-4 sm:px-8", wide ? "max-w-[1400px]" : "max-w-6xl")}>
                <Wordmark className="mr-3 shrink-0" />
                <nav aria-label="Main" className="flex items-center gap-0.5">
                    <Link href="/room" aria-current={pathname === "/room" ? "page" : undefined} className={link("/room")}>Your diagrams</Link>
                    <Link href="/agents" aria-current={pathname === "/agents" ? "page" : undefined} className={link("/agents")}>For agents</Link>
                </nav>
                {/* the width is held while the page finds out who is here, so nothing jumps */}
                <div className={cn("ml-auto flex min-w-[8.5rem] items-center justify-end gap-1.5 transition-opacity duration-150", user === undefined && "opacity-0")}>
                    <ThemeControl />
                    {user ? <AccountMenu showName /> : (
                        <>
                            <Link href="/signin" className="inline-flex h-9 items-center whitespace-nowrap rounded-lg px-3 text-[13px] text-chalk-300 transition-colors duration-150 hover:bg-ink-800 hover:text-chalk-100">Sign in</Link>
                            <Link href="/signup" className="hidden h-9 items-center whitespace-nowrap rounded-lg bg-primary px-3.5 text-[13px] font-medium text-primary-foreground transition-colors duration-150 hover:bg-primary-hover min-[420px]:inline-flex">Create account</Link>
                        </>
                    )}
                </div>
            </div>
        </header>
    );
}

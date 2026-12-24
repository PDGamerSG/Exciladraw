"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

export function ThemeControl({ className }: { className?: string }) {
    const { theme, setPreference } = useTheme();
    const dark = theme === "dark";
    return (
        <button
            type="button"
            role="switch"
            aria-label="Dark mode"
            aria-checked={dark}
            title={dark ? "Switch to light mode" : "Switch to dark mode"}
            onClick={() => setPreference(dark ? "light" : "dark")}
            className={cn(
                "pointer-events-auto inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-chalk-300 transition-[color,background-color,transform] duration-150 hover:bg-ink-800 hover:text-chalk-100",
                className
            )}
        >
            <Sun className="hidden h-4 w-4 dark:block" aria-hidden />
            <Moon className="h-4 w-4 dark:hidden" aria-hidden />
        </button>
    );
}

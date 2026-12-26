"use client";

import { toast } from "sonner";
import { setStartPage, useStartPage, type StartPage } from "@/lib/start";

const CHOICES: { page: StartPage; label: string }[] = [
    { page: "home", label: "This page" },
    { page: "board", label: "Whiteboard" },
    { page: "diagrams", label: "Your diagrams" },
];

/** Lets a regular visitor skip the landing page. */
export function StartPageChoice() {
    const start = useStartPage();
    return (
        <fieldset className="mt-7 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-[13px] text-chalk-500">
            <legend className="sr-only">What Exciladraw opens with</legend>
            <span aria-hidden>Exciladraw opens with</span>
            <span className="inline-flex rounded-lg border border-ink-700 bg-ink-900 p-0.5">
                {CHOICES.map(({ page, label }) => (
                    <label key={page} className="flex h-8 cursor-pointer items-center rounded-md px-3 text-chalk-300 transition-colors duration-150 hover:text-chalk-100 has-checked:bg-ink-700 has-checked:text-chalk-100 has-focus-visible:outline-2 has-focus-visible:outline-mark-400">
                        <input type="radio" name="start-page" className="sr-only" checked={start === page}
                            onChange={() => { if (!setStartPage(page)) toast.error("This browser blocked saving that choice."); }} />
                        {label}
                    </label>
                ))}
            </span>
        </fieldset>
    );
}

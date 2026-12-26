"use client";

import { useSyncExternalStore } from "react";

/** What the site's own address opens. The redirect itself is in app/layout.tsx. */
export type StartPage = "home" | "board" | "diagrams";

const KEY = "exciladraw-start";
const EVENT = "exciladraw-start";

function read(): StartPage {
    try {
        const saved = localStorage.getItem(KEY);
        return saved === "board" || saved === "diagrams" ? saved : "home";
    } catch {
        return "home";
    }
}

/** False when the browser refuses to remember it. */
export function setStartPage(page: StartPage) {
    try { localStorage.setItem(KEY, page); } catch { return false; }
    window.dispatchEvent(new Event(EVENT));
    return true;
}

function subscribe(listener: () => void) {
    window.addEventListener("storage", listener);
    window.addEventListener(EVENT, listener);
    return () => {
        window.removeEventListener("storage", listener);
        window.removeEventListener(EVENT, listener);
    };
}

export function useStartPage(): StartPage {
    return useSyncExternalStore(subscribe, read, () => "home");
}

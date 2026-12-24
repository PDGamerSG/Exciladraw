"use client";

import { useSyncExternalStore } from "react";
import { clearCache } from "@/draw/cache";
import { api, clearToken, getToken, setToken } from "./api";
import { forgetRooms } from "./rooms";

/** Who is signed in. Kept beside the token so every page knows at once. */
export type User = { name: string; email: string };

const USER_KEY = "exciladraw-user";
const EVENT = "exciladraw-session";

function claims(token: string | null): { userId?: string; exp?: number } | null {
    try {
        return token ? JSON.parse(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) : null;
    } catch {
        return null;
    }
}

/** The signed-in person's id, or null once their session has run out. */
export function currentUserId() {
    const read = claims(getToken());
    return read?.userId && (read.exp ?? 0) * 1000 > Date.now() ? read.userId : null;
}

// strings compare by value, which is what keeps React from re-rendering
function snapshot() {
    if (!currentUserId()) return "out";
    try { return localStorage.getItem(USER_KEY) ?? "{}"; } catch { return "{}"; }
}

function subscribe(listener: () => void) {
    window.addEventListener("storage", listener);
    window.addEventListener(EVENT, listener);
    return () => {
        window.removeEventListener("storage", listener);
        window.removeEventListener(EVENT, listener);
    };
}

function save(user: Partial<User>) {
    try { localStorage.setItem(USER_KEY, JSON.stringify(user)); } catch { /* the name just loads again next time */ }
    window.dispatchEvent(new Event(EVENT));
}

let checked = false;

/** Fills in the name after a sign-in, and swaps an ageing session for a new one. */
export async function refreshSession() {
    if (checked || !currentUserId()) return;
    checked = true;
    try {
        const { data } = await api.get<{ user: User; token?: string }>("/me");
        if (data.token) setToken(data.token);
        save({ name: data.user.name, email: data.user.email });
    } catch {
        // offline or asleep: what is stored already is good enough
        checked = false;
    }
}

export function signIn(token: string, user: Partial<User>) {
    setToken(token);
    checked = false;
    save(user);
    void refreshSession();
}

export function signOut() {
    void clearCache();
    forgetRooms();
    clearToken();
    checked = false;
    try { localStorage.removeItem(USER_KEY); } catch { /* nothing stored */ }
    window.dispatchEvent(new Event(EVENT));
}

/** `undefined` while the page is still being put together, null when signed out. */
export function useUser(): Partial<User> | null | undefined {
    const value = useSyncExternalStore(subscribe, snapshot, () => "unknown");
    if (value === "unknown") return undefined;
    if (value === "out") return null;
    try { return JSON.parse(value); } catch { return {}; }
}

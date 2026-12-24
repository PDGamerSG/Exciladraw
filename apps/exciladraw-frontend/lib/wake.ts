import { HTTP_BACKEND, WS_URL } from "@/config";

let woken = false;

/**
 * The servers sleep when nobody is drawing and take most of a minute to come
 * back. Knocking as soon as someone reaches the site means they are usually up
 * by the time a form has been filled in.
 */
export function wakeServers() {
    if (woken) return;
    woken = true;
    for (const url of [HTTP_BACKEND, WS_URL.replace(/^ws/, "http")]) {
        fetch(`${url.replace(/\/$/, "")}/health`, { mode: "no-cors", cache: "no-store" }).catch(() => { woken = false; });
    }
}

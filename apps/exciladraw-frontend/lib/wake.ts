import { HTTP_BACKEND } from "@/config";

let woken = false;

/**
 * The server sleeps when nobody is drawing and takes most of a minute to come
 * back. Knocking as soon as someone reaches the site means it is usually up
 * by the time a form has been filled in.
 */
export function wakeServers() {
    if (woken) return;
    woken = true;
    fetch(`${HTTP_BACKEND}/health`, { mode: "no-cors", cache: "no-store" }).catch(() => { woken = false; });
}

"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Check, Copy, Loader2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { Modal } from "./ui/modal";

function Snippet({ label, text }: { label: string; text: string }) {
    const ref = useRef<HTMLPreElement>(null);
    const [state, setState] = useState<"idle" | "copied" | "blocked">("idle");

    async function copy() {
        try {
            await navigator.clipboard.writeText(text);
            setState("copied");
            setTimeout(() => setState("idle"), 2000);
        } catch {
            // the browser refused, so the text is selected ready for the keyboard
            if (ref.current) window.getSelection()?.selectAllChildren(ref.current);
            setState("blocked");
        }
    }

    return (
        <div>
            <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[13px] text-chalk-300">{label}</span>
                <button type="button" aria-label={`Copy: ${label}`} onClick={copy}
                    className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2 text-xs text-chalk-300 transition-colors hover:bg-ink-800 hover:text-chalk-100">
                    {state === "copied" ? <Check className="h-3.5 w-3.5 text-pen-green" /> : <Copy className="h-3.5 w-3.5" />}
                    <span role="status">{state === "copied" ? "Copied" : state === "blocked" ? "Selected. Press Cmd or Ctrl C" : "Copy"}</span>
                </button>
            </div>
            <pre ref={ref} className="max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-ink-700 bg-ink-900 p-3 font-mono text-[11px] leading-relaxed text-chalk-300">{text}</pre>
        </div>
    );
}

/** Makes a key an assistant can draw with, and shows where to put it. */
export function AgentAccessDialog({ onClose }: { onClose: () => void }) {
    const [key, setKey] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const url = `${window.location.origin}/api/mcp`;

    async function create() {
        setBusy(true);
        setError("");
        try {
            setKey((await api.post<{ key: string }>("/me/agent-key")).data.key);
        } catch (err) {
            setError(errorMessage(err, "Couldn't make a key. Try again."));
        } finally {
            setBusy(false);
        }
    }

    return (
        <Modal open onClose={onClose} title="Agent access" className="max-h-[calc(100dvh-2rem)] max-w-xl overflow-y-auto"
            description="Let Claude or another assistant list, read, draw and edit your diagrams.">
            {key ? (
                <div className="flex flex-col gap-4">
                    <p className="rounded-lg border border-ink-700 bg-ink-900 px-3 py-2.5 text-[13px] leading-relaxed text-chalk-300">
                        Copy this now. It is shown only once, and it works like a password for your diagrams.
                    </p>
                    <Snippet label="Claude Code" text={`claude mcp add --transport http exciladraw ${url} --header "Authorization: Bearer ${key}"`} />
                    <Snippet label="Other MCP apps" text={JSON.stringify({ mcpServers: { exciladraw: { type: "http", url, headers: { Authorization: `Bearer ${key}` } } } }, null, 2)} />
                    <Snippet label="Key only" text={key} />
                    <button type="button" onClick={onClose} className="h-10 rounded-xl bg-primary text-[13px] font-medium text-primary-foreground transition-colors hover:bg-primary-hover">Done</button>
                </div>
            ) : (
                <div className="flex flex-col gap-4 text-[13px] leading-relaxed text-chalk-300">
                    <ul className="list-disc space-y-1.5 pl-5">
                        <li>A key can see and change every diagram you can open.</li>
                        <li>It cannot delete a diagram, sign in, or change your account.</li>
                        <li>It lasts a year. Changing your password turns off every key.</li>
                    </ul>
                    {error && <p role="alert" className="text-destructive">{error}</p>}
                    <div className="flex items-center justify-between gap-3">
                        <Link href="/agents" className="underline decoration-ink-600 underline-offset-4 transition-colors hover:text-chalk-100">What agents can do</Link>
                        <button type="button" onClick={create} disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-60">
                            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Make a key
                        </button>
                    </div>
                </div>
            )}
        </Modal>
    );
}

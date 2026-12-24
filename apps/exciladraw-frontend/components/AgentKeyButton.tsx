"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { useUser } from "@/lib/session";
import { AgentAccessDialog } from "./AgentAccessDialog";

export function AgentKeyButton() {
    const user = useUser();
    const [open, setOpen] = useState(false);
    const close = useCallback(() => setOpen(false), []);
    const className = "mt-7 inline-flex h-11 items-center rounded-xl bg-primary px-6 text-sm font-medium text-primary-foreground transition-colors duration-200 hover:bg-primary-hover";
    return user === null
        ? <Link href="/signin?next=/agents" className={className}>Sign in to make a key</Link>
        : <><button type="button" onClick={() => setOpen(true)} className={className}>Make a key</button>{open && <AgentAccessDialog onClose={close} />}</>;
}

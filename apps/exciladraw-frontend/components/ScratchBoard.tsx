"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { SCRATCH, ScratchConnection } from "@/draw/scratch";
import type { Shape } from "@/draw/types";
import { errorMessage, isAuthError } from "@/lib/api";
import { createBoard } from "@/lib/rooms";
import { currentUserId, signOut } from "@/lib/session";
import { wakeServers } from "@/lib/wake";
import { Canvas } from "./Canvas";

/** A board that needs no account. It lives in this browser until it is saved. */
export function ScratchBoard() {
    const router = useRouter();
    const [connection, setConnection] = useState<ScratchConnection | null>(null);

    useEffect(() => {
        wakeServers();
        const next = new ScratchConnection();
        // eslint-disable-next-line react-hooks/set-state-in-effect -- other tabs can only be reached from the browser
        setConnection(next);
        return () => next.close();
    }, []);

    const save = useCallback(async (shapes: Shape[]) => {
        // the drawing stays in this browser, and is saved on the way back
        const back = `?next=${encodeURIComponent("/draw?save=1")}`;
        if (!currentUserId()) {
            router.push(`/signup${back}`);
            return false;
        }
        try {
            router.replace(`/canvas/${await createBoard({ shapes })}`);
            return true;
        } catch (err) {
            if (isAuthError(err)) {
                signOut();
                router.push(`/signin${back}`);
                return false;
            }
            // a reload should not try again on its own
            window.history.replaceState(null, "", "/draw");
            toast.error(errorMessage(err, "Couldn't save this drawing. It is still here in this browser."));
            return false;
        }
    }, [router]);

    if (!connection) return <div className="h-dvh w-screen bg-board" />;
    return <Canvas roomId={SCRATCH} socket={connection} room={null} onSave={save} />;
}

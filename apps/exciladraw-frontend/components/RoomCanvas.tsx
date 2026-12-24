"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { WS_URL } from "@/config";
import { BoardConnection } from "@/draw/connection";
import { api, clearToken, errorMessage, getToken, isAuthError } from "@/lib/api";
import { Canvas } from "./Canvas";

export type RoomInfo = { id: number; slug: string; isAdmin: boolean; inviteCode?: string };

export function RoomCanvas({ roomId }: { roomId: string }) {
    const router = useRouter();
    const [connection, setConnection] = useState<BoardConnection | null>(null);
    const [room, setRoom] = useState<RoomInfo | null>(null);
    const [error, setError] = useState("");

    // the room's name and invite link come from the API, so the board can be
    // titled and shared without the websocket having to carry that
    useEffect(() => {
        let cancelled = false;
        api
            .get<{ room: RoomInfo }>(`/room/${roomId}`)
            .then((res) => {
                if (!cancelled) setRoom(res.data.room);
            })
            .catch((err) => {
                if (cancelled) return;
                if (isAuthError(err)) {
                    clearToken();
                    router.push("/signin");
                    return;
                }
                // a server that is merely slow or away must not close a board
                // that is already open from this browser's own copy
                if ((err as { response?: unknown }).response) {
                    setError(errorMessage(err, "This board doesn't exist, or you're not a member of it."));
                }
            });
        return () => {
            cancelled = true;
        };
    }, [roomId, router]);

    useEffect(() => {
        if (!getToken()) {
            router.push("/signin");
            return;
        }
        const next = new BoardConnection(() => {
            const token = getToken();
            return token && `${WS_URL}?token=${encodeURIComponent(token)}`;
        }, roomId);
        const onState = () => {
            if (next.state === "denied" && !getToken()) router.push("/signin");
        };
        next.addEventListener("state", onState);
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the socket exists only while mounted
        setConnection(next);
        return () => {
            next.removeEventListener("state", onState);
            next.close();
        };
    }, [roomId, router]);

    if (error) {
        return (
            <div className="flex h-dvh w-screen flex-col items-center justify-center gap-5 bg-board px-6 text-center">
                <p className="max-w-sm text-sm leading-relaxed text-chalk-300">{error}</p>
                <Link
                    href="/room"
                    className="inline-flex h-9 items-center rounded-xl bg-primary px-4 text-[13px] font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
                >
                    Back to your diagrams
                </Link>
            </div>
        );
    }

    if (!connection) return <div className="h-dvh w-screen bg-board" />;

    return <Canvas key={roomId} roomId={roomId} socket={connection} room={room} onRenamed={(slug) => setRoom((r) => r && { ...r, slug })} />;
}

"use client";

import { useEffect } from "react";
import { wakeServers } from "@/lib/wake";

export function WakeServers() {
    useEffect(() => wakeServers(), []);
    return null;
}

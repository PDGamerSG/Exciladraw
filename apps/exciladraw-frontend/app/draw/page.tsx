import type { Metadata } from "next";
import { ScratchBoard } from "@/components/ScratchBoard";

export const metadata: Metadata = { title: "Draw" };

export default function DrawPage() {
    return <ScratchBoard />;
}

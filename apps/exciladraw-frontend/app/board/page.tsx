import { RoomCanvas } from "@/components/RoomCanvas";

// one prebuilt page serves every /canvas/:id (see the rewrite in
// next.config.ts). which board it is only matters in the browser, so there is
// nothing to build, or wait for, per board
export default function BoardPage() {
    return <RoomCanvas />;
}

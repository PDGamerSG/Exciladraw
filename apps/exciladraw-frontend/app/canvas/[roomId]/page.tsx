import { RoomCanvas } from "@/components/RoomCanvas";

// the page is the same for every board; what is on it comes from the browser.
// building it once lets it be fetched ahead of the click
export const dynamic = "force-static";

export default async function CanvasPage({ params }: {
    params: Promise<{
        roomId: string
    }>
}) {
    const { roomId } = await params;
    return <RoomCanvas roomId={roomId} />;
}

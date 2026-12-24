import { cn } from "@/lib/utils";

/** The coloured light and faint grid at the top of a page, behind everything. */
export function Backdrop({ className }: { className?: string }) {
    return (
        <div aria-hidden className={cn("pointer-events-none absolute inset-x-0 top-0 -z-10 h-[720px] overflow-hidden [mask-image:linear-gradient(to_bottom,black_40%,transparent)]", className)}>
            <div className="aura absolute inset-0" />
            <div className="grid-paper absolute inset-0" />
        </div>
    );
}

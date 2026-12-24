import type { Metadata } from "next";
import { AgentKeyButton } from "@/components/AgentKeyButton";
import { Backdrop } from "@/components/Backdrop";
import { SiteHeader } from "@/components/SiteHeader";

export const metadata: Metadata = {
    title: "For agents",
    description: "Connect Claude or any MCP assistant to Exciladraw. Draw from Mermaid text, read a diagram back, and edit it without breaking its layout.",
};

const TOOLS = [
    ["list_diagrams", "Every diagram with its id, section and link. Search by words."],
    ["read_diagram", "One diagram as Mermaid text: boxes, groups, arrows, notes."],
    ["view_diagram", "A picture of it, to check the layout by eye."],
    ["create_diagram", "A new diagram from Mermaid text. Layout is automatic."],
    ["edit_diagram", "Change a label, add, connect or remove boxes. Everything else stays put."],
    ["replace_diagram", "Redraw a whole diagram from new text."],
    ["rename_diagram", "Rename it or move it to another section."],
];

const REST = `# list
curl https://exciladraw.pallabdas.me/api/diagrams?search=payments \\
  -H "Authorization: Bearer $EXCILADRAW_KEY"

# draw
curl https://exciladraw.pallabdas.me/api/diagrams \\
  -H "Authorization: Bearer $EXCILADRAW_KEY" -H "Content-Type: application/json" \\
  -d '{"title":"Checkout","section":"Payments","text":"flowchart LR\\n a[Cart] --> b[API] --> c[(Orders)]"}'

# read it back as text
curl https://exciladraw.pallabdas.me/api/diagrams/42?format=text \\
  -H "Authorization: Bearer $EXCILADRAW_KEY"

# get a picture
curl "https://exciladraw.pallabdas.me/api/diagrams/42?format=png" -o diagram.png \\
  -H "Authorization: Bearer $EXCILADRAW_KEY"

# change it in place
curl https://exciladraw.pallabdas.me/api/diagrams/42/edits \\
  -H "Authorization: Bearer $EXCILADRAW_KEY" -H "Content-Type: application/json" \\
  -d '{"edits":[{"op":"add_box","text":"Cache","near":"API","side":"below"},
               {"op":"connect","from":"API","to":"Cache","label":"reads"}]}'`;

const TEXT = `flowchart LR
  user((User)) --> web[Web app<br>Next.js]
  web --> ok{Signed in?}
  ok -->|yes| api[API]
  ok -->|no| login[Sign in]
  subgraph data [Storage]
    db[(Postgres)]
    cache[Redis]
  end
  api --> db
  api -.-> queue[Job queue]:::dashed`;

function Code({ children }: { children: string }) {
    return <pre className="overflow-x-auto rounded-xl border border-ink-700 bg-ink-900 p-4 font-mono text-xs leading-relaxed text-chalk-300">{children}</pre>;
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <section className="mt-12">
            <h2 className="font-display text-lg font-semibold tracking-tight text-chalk-100">{title}</h2>
            <div className="mt-3 space-y-4 text-sm leading-relaxed text-chalk-300">{children}</div>
        </section>
    );
}

export default function AgentsPage() {
    return (
        <div className="relative isolate min-h-dvh">
            <Backdrop />
            <SiteHeader />
            <main className="mx-auto max-w-3xl px-5 pb-24 pt-14 sm:px-8">
                <h1 className="font-display text-3xl font-semibold tracking-tight text-chalk-100 sm:text-4xl">Let an agent draw with you</h1>
                <p className="mt-4 max-w-[60ch] text-[15px] leading-relaxed text-chalk-300">
                    Your assistant writes a few lines of text and a hand-drawn diagram appears on your board, laid out and ready to edit.
                    It can read what you drew, too. If the board is open, you watch the change happen.
                </p>
                <AgentKeyButton />

                <Part title="Connect Claude Code">
                    <p>Make a key above, then run this once. The dialog fills the key in for you.</p>
                    <Code>{`claude mcp add --transport http exciladraw https://exciladraw.pallabdas.me/api/mcp \\\n  --header "Authorization: Bearer <your key>"`}</Code>
                    <p>Then ask for a diagram: “Draw how a checkout request moves through this repo, and put it in the Payments section.”</p>
                </Part>

                <Part title="What it can do">
                    <dl className="divide-y divide-ink-800 border-y border-ink-800">
                        {TOOLS.map(([name, what]) => (
                            <div key={name} className="grid gap-1 py-3 sm:grid-cols-[170px_1fr] sm:gap-4">
                                <dt className="font-mono text-[13px] text-chalk-100">{name}</dt>
                                <dd>{what}</dd>
                            </div>
                        ))}
                    </dl>
                    <p>A key cannot delete diagrams, sign in, or change your account. Changing your password turns off every key.</p>
                </Part>

                <Part title="How to write a diagram">
                    <p>Text is Mermaid’s flowchart syntax. You can use it yourself: choose <strong className="font-medium text-chalk-100">From text</strong> on the diagrams page, or <strong className="font-medium text-chalk-100">Diagram from text</strong> in a board’s menu.</p>
                    <Code>{TEXT}</Code>
                </Part>

                <Part title="Without MCP">
                    <p>The same operations work over plain HTTP. Errors say what to fix, and a failed edit changes nothing.</p>
                    <Code>{REST}</Code>
                </Part>

                <Part title="Agents in a browser">
                    <p>An open board has <code className="font-mono text-[13px] text-chalk-100">window.exciladraw</code>, so nothing needs dragging:</p>
                    <Code>{`exciladraw.read()            // the board as text\nexciladraw.draw("flowchart LR\\n a[One] --> b[Two]")\nexciladraw.edit([{ op: "set_text", find: "One", text: "First" }])`}</Code>
                </Part>
            </main>
        </div>
    );
}

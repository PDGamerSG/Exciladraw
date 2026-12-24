import type { Request, Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { applyEdits, changeDiagram, createDiagram, EditSchema, listDiagrams, pictureOf, readDiagram, RequestError } from "./diagrams";

export const GUIDE = `Exciladraw is a whiteboard for hand-drawn architecture and flow diagrams.

Write a diagram as a Mermaid flowchart. Layout is automatic, so never work out coordinates.
  flowchart LR            direction: LR, RL, TB or BT
  a[Box]  b{Decision}  c((Circle))  d[Planned part]:::dashed
  a --> b   a -.-> b (dashed)   a ==> b (thick)   a -->|label| b   a <--> b
  subgraph s [Group title] ... end
  <br> starts a new line inside a label.
Only flowcharts are supported, not sequence or class diagrams.

Aim for about 7 boxes and at most 12, with up to three short lines in each.
To change a diagram a person may have arranged by hand, use edit_diagram: it keeps every position. replace_diagram lays everything out again.
Use view_diagram to look at the result. Give the person the url afterwards. Open boards update live.`;

const id = z.number().int().describe("The diagram's id, from list_diagrams or its url");
const text = z.string().max(100_000).describe("A Mermaid flowchart");
const title = z.string().min(1).max(75);
const section = z.string().max(40).describe("The section to file it under, such as a project name");

function build(userId: string) {
    const server = new McpServer({ name: "exciladraw", version: "1.0.0" }, { instructions: GUIDE });
    const answer = (work: () => Promise<unknown>) => async () => {
        try {
            const result = await work();
            return { content: [{ type: "text" as const, text: typeof result === "string" ? result : JSON.stringify(result, null, 1) }] };
        } catch (e) {
            if (!(e instanceof RequestError)) console.error(e);
            const message = e instanceof RequestError ? e.message : "Something went wrong on the server. Try again.";
            return { isError: true, content: [{ type: "text" as const, text: message }] };
        }
    };

    server.registerTool("list_diagrams", {
        description: "List diagrams with their id, title, section and url.",
        inputSchema: { search: z.string().max(200).optional().describe("Words from the title or section"), section: section.optional() },
        annotations: { readOnlyHint: true, openWorldHint: false }
    }, (input) => answer(() => listDiagrams(userId, input))());

    server.registerTool("read_diagram", {
        description: "Read a diagram as Mermaid text: its boxes, groups, arrows and notes.",
        inputSchema: { id }, annotations: { readOnlyHint: true, openWorldHint: false }
    }, (input) => answer(async () => {
        const d = await readDiagram(userId, input.id);
        return `${d.section ? `${d.section} / ` : ""}${d.title}\n${d.url}\n\n${d.text || "(empty)"}`;
    })());

    server.registerTool("view_diagram", {
        description: "See a diagram as a picture. Use it to check the layout after drawing or editing.",
        inputSchema: { id, theme: z.enum(["light", "dark"]).optional() }, annotations: { readOnlyHint: true, openWorldHint: false }
    }, async (input) => {
        try {
            const png = await pictureOf(userId, input.id, "png", { theme: input.theme, scale: 1.5 });
            return { content: [{ type: "image" as const, data: Buffer.from(png).toString("base64"), mimeType: "image/png" }] };
        } catch (e) {
            return answer(() => Promise.reject(e))();
        }
    });

    server.registerTool("create_diagram", {
        description: "Draw a new diagram from a Mermaid flowchart. Layout is automatic. Returns its url.",
        inputSchema: { title, section: section.optional(), text }, annotations: { destructiveHint: false, openWorldHint: false }
    }, (input) => answer(() => createDiagram(userId, input))());

    server.registerTool("edit_diagram", {
        description: "Make small changes and keep the layout. `find`, `from`, `to` and `near` are the text in a box, or a part of it that no other box has. Edits run in order, and either all are made or none.",
        inputSchema: { id, edits: z.array(EditSchema).min(1).max(100) }, annotations: { destructiveHint: true, openWorldHint: false }
    }, (input) => answer(() => applyEdits(userId, input.id, input.edits))());

    server.registerTool("replace_diagram", {
        description: "Redraw a whole diagram from new Mermaid text. This discards the current drawing and its layout.",
        inputSchema: { id, text }, annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false }
    }, (input) => answer(() => changeDiagram(userId, input.id, { text: input.text }))());

    server.registerTool("rename_diagram", {
        description: "Rename a diagram or move it to another section.",
        inputSchema: { id, title: title.optional(), section: section.optional() }, annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false }
    }, (input) => answer(() => changeDiagram(userId, input.id, { title: input.title, section: input.section }))());

    return server;
}

/** One request, one server: nothing is remembered between calls. */
export async function handleMcp(req: Request, res: Response) {
    const server = build(req.userId!);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
}

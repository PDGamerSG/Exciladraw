import assert from "node:assert/strict";
import { test } from "node:test";
import { ShapeSchema, type Shape } from "@repo/common/types";
import { boxOf, diagramFromText, editDiagram, outlineOf, parseDiagram, textFromDiagram } from "@repo/common/diagram";

const SOURCE = `---
title: Order flow
---
flowchart LR
  %% a comment
  user((Customer)) -->|places order| api["API (v2)<br/>FastAPI"]
  api --> ok{In stock?}
  ok -- yes --> pay[Payment] & ship[Shipping]
  ok -. no .-> wait[Backorder]:::dashed
  subgraph data [Storage]
    db[(Postgres)] <--> cache[Redis]
  end
  api ==> db
  style api fill:#fff`;

test("reads the flowchart syntax people and agents already write", () => {
    const d = parseDiagram(SOURCE);
    assert.equal(d.title, "Order flow");
    assert.equal(d.direction, "LR");
    assert.deepEqual(d.nodes.map((n) => [n.id, n.text, n.shape]), [
        ["user", "Customer", "circle"], ["api", "API (v2)\nFastAPI", "rect"], ["ok", "In stock?", "diamond"], ["pay", "Payment", "rect"],
        ["ship", "Shipping", "rect"], ["wait", "Backorder", "rect"], ["db", "Postgres", "round"], ["cache", "Redis", "rect"]]);
    assert.deepEqual(d.edges.map((e) => [e.from, e.to, e.label ?? "", !!e.dashed, !!e.thick, !!e.startHead]), [
        ["user", "api", "places order", false, false, false], ["api", "ok", "", false, false, false], ["ok", "pay", "yes", false, false, false],
        ["ok", "ship", "yes", false, false, false], ["ok", "wait", "no", true, false, false], ["db", "cache", "", false, false, true], ["api", "db", "", false, true, false]]);
    assert.equal(d.nodes.find((n) => n.id === "wait")!.dashed, true);
    assert.equal(d.nodes.find((n) => n.id === "db")!.group, "data");
    assert.deepEqual(parseDiagram("a -> b --> c").edges.length, 2);
    assert.deepEqual(parseDiagram("```mermaid\ngraph TD\n a-->b\n```").edges.length, 1);
});

test("mistakes are reported with the line they are on", () => {
    assert.throws(() => parseDiagram("flowchart LR\n a[Open --> b"), /Line 2: "\[" is never closed/);
    assert.throws(() => parseDiagram("a -->"), /Line 1: this arrow points at nothing/);
    assert.throws(() => parseDiagram("a b"), /Line 1: expected an arrow/);
    assert.throws(() => parseDiagram("sequenceDiagram\n a->>b: hi"), /only flowcharts/);
    assert.throws(() => parseDiagram("subgraph x\n a-->b"), /never closed/);
    assert.throws(() => parseDiagram("  \n"), /nothing to draw/);
});

test("draws valid shapes with no box on top of another and labels inside their boxes", () => {
    const shapes = diagramFromText(SOURCE);
    for (const shape of shapes) assert.ok(ShapeSchema.safeParse(shape).success, JSON.stringify(shape));
    const { nodes, groups, links } = outlineOf(shapes);
    assert.equal(nodes.length, 8);
    assert.equal(groups.length, 1);
    assert.ok(links.every((l) => l.from && l.to));
    nodes.forEach((a, i) => nodes.slice(i + 1).forEach((b) => {
        const apart = a.box.x + a.box.width <= b.box.x || b.box.x + b.box.width <= a.box.x || a.box.y + a.box.height <= b.box.y || b.box.y + b.box.height <= a.box.y;
        assert.ok(apart, "boxes must not overlap");
    }));
    for (const s of shapes) {
        if (s.type !== "text" || !s.containerId) continue;
        const owner = shapes.find((o) => o.id === s.containerId)!;
        if (owner.type === "arrow") continue;
        const b = boxOf(owner as Extract<Shape, { type: "rect" }>);
        assert.ok(s.x >= b.x && s.x + s.width! <= b.x + b.width, `${s.text} fits its box`);
    }
});

test("a drawing reads back as text that draws the same graph", () => {
    const text = textFromDiagram(diagramFromText(SOURCE));
    assert.match(text, /^flowchart LR\n {2}%% title: Order flow/);
    const again = parseDiagram(text);
    assert.equal(again.title, "Order flow");
    assert.equal(again.nodes.length, 8);
    assert.equal(again.edges.length, 7);
    assert.ok(again.edges.some((e) => e.label === "places order"));
    assert.equal(again.groups[0]!.title, "Storage");
});

test("edits change what they name and leave everything else where it was", () => {
    const before = diagramFromText("flowchart LR\n a[Browser] --> b[API] --> c[Database]");
    const place = (shapes: Shape[], text: string) => { const o = outlineOf(shapes); return o.nodes.find((n) => o.textOf(n.shape.id) === text)?.box; };
    const after = editDiagram(before, [
        { op: "set_text", find: "api", text: "API gateway with a much longer description of itself" },
        { op: "add_box", text: "Cache", near: "Database", side: "below" },
        { op: "connect", from: "API gateway", to: "Cache", label: "reads", dashed: true },
        { op: "disconnect", from: "Browser", to: "API gateway" }
    ]);
    assert.deepEqual(place(after, "Browser"), place(before, "Browser"));
    assert.deepEqual(place(after, "Database"), place(before, "Database"));
    assert.ok(place(after, "Cache")!.y > place(before, "Database")!.y);
    const text = textFromDiagram(after);
    assert.match(text, /-\.->\|"reads"\|/);
    assert.equal(parseDiagram(text).edges.length, 2);
    for (const shape of after) assert.ok(ShapeSchema.safeParse(shape).success);
    const removed = editDiagram(after, [{ op: "remove", find: "Cache" }]);
    assert.equal(place(removed, "Cache"), undefined);
    assert.throws(() => editDiagram(before, [{ op: "remove", find: "Queue" }]), /No box says "Queue".*"browser"/);
});

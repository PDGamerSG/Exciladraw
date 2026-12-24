import assert from "node:assert/strict";
import { test } from "node:test";
import { ShapeSchema } from "@repo/common/types";
import { readClipboard } from "../draw/clipboard";
import { parseDocument } from "../draw/document";
import { fromExcalidraw, splitDiagrams, titleOf, toExcalidraw } from "../draw/excalidraw";
import { linePoints, resizeShape, shapeBounds } from "../draw/geometry";
import { attachEnds, cloneShapes, fitLabel, followers, wrapText } from "../draw/relations";
import { paperToDark, restyle } from "../draw/theme";
import { DEFAULT_STYLE, type LinearShape, type Shape, type TextShape } from "../draw/types";

const common = { strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], roundness: null };
const scene = {
    type: "excalidraw" as const, version: 2,
    elements: [
        { ...common, id: "box", type: "rectangle", x: 0, y: 0, width: 200, height: 100, roundness: { type: 3 } },
        { ...common, id: "label", type: "text", x: 60, y: 37, width: 80, height: 25, text: "1. Order\nin", originalText: "1. Order in", fontSize: 20, fontFamily: 5, textAlign: "center", containerId: "box", lineHeight: 1.25 },
        { ...common, id: "next", type: "diamond", x: 400, y: 0, width: 200, height: 100, backgroundColor: "#a5d8ff" },
        { ...common, id: "arrow", type: "arrow", x: 205, y: 50, width: 190, height: 0, points: [[0, 0], [95, 20], [190, 0]], startBinding: { elementId: "box" }, endBinding: { elementId: "next" }, startArrowhead: null, endArrowhead: "arrow", strokeStyle: "dashed", groupIds: ["g"] },
        { ...common, id: "gone", type: "ellipse", x: 0, y: 0, width: 5, height: 5, isDeleted: true },
        { ...common, id: "photo", type: "image", x: 0, y: 0, width: 5, height: 5 },
    ],
};
const measure = (text: string, size: number) => text.length * size * 0.5;

test("an Excalidraw drawing arrives with its labels, bends, links and styles", () => {
    const { shapes, skipped } = fromExcalidraw(scene);
    assert.equal(skipped, 1, "images are counted rather than dropped silently");
    assert.deepEqual(shapes.map((s) => s.type), ["rect", "text", "diamond", "arrow"]);
    for (const shape of shapes) assert.ok(ShapeSchema.safeParse(shape).success);
    const [box, label, , arrow] = shapes as [Shape, TextShape, Shape, LinearShape];
    assert.equal(box.style?.edges, "round");
    assert.equal(label.font, "hand");
    assert.equal(label.containerId, "box");
    assert.equal(label.raw, "1. Order in");
    assert.deepEqual(linePoints(arrow).map((p) => [p.x, p.y]), [[205, 50], [300, 70], [395, 50]]);
    assert.equal(arrow.startId, "box");
    assert.equal(arrow.endId, "next");
    assert.equal(arrow.style?.strokeStyle, "dashed");
    assert.deepEqual(arrow.groups, ["g"]);
    assert.deepEqual(parseDocument(JSON.stringify(scene)), shapes);
    assert.deepEqual(readClipboard(JSON.stringify({ ...scene, type: "excalidraw/clipboard" })), shapes);
    const back = fromExcalidraw(JSON.parse(JSON.stringify(toExcalidraw(shapes)))).shapes;
    assert.deepEqual(back, shapes, "a drawing survives the trip out and back");
});

test("ink chosen for white paper is flipped on the dark board and restyling stops that", () => {
    assert.equal(paperToDark("#ffffff"), "#121212");
    assert.equal(paperToDark("#1e1e1e"), "#d3d3d3");
    assert.equal(paperToDark("transparent"), "transparent");
    const style = { ...DEFAULT_STYLE, paperInk: "both" as const };
    assert.equal(restyle(style, { strokeColor: "#ff6b6b" }).paperInk, "fill");
    assert.equal(restyle(style, { strokeColor: "#ff6b6b", fillColor: "#1e3252" }).paperInk, undefined);
    assert.equal(restyle(style, { opacity: 50 }).paperInk, "both");
});

test("moving a box brings its label and attached arrow, and leaves the far end alone", () => {
    const { shapes } = fromExcalidraw(scene);
    const byId = new Map(shapes.map((s) => [s.id, s]));
    const box = shapes[0]!;
    const moved = resizeShape(box, shapeBounds(box), { minX: 0, minY: 300, maxX: 200, maxY: 400 });
    const result = followers(shapes, byId, new Map([[box.id, moved]]), measure);
    const label = result.get("label") as TextShape, arrow = result.get("arrow") as LinearShape;
    const b = shapeBounds(label);
    assert.equal((b.minX + b.maxX) / 2, 100);
    assert.equal((b.minY + b.maxY) / 2, 350);
    assert.ok(Math.abs(arrow.startX - 205) < 1e-6);
    assert.ok(Math.abs(arrow.startY - 350) < 1e-6);
    assert.deepEqual([arrow.endX, arrow.endY], [395, 50]);
    assert.equal(result.has("next"), false);
});

test("arrow ends attach to the box they land in and stop at its edge", () => {
    const a: Shape = { type: "rect", id: "a", x: 0, y: 0, width: 100, height: 100 };
    const lane: Shape = { type: "rect", id: "lane", x: -50, y: -50, width: 600, height: 200 };
    const c: Shape = { type: "circle", id: "c", centerX: 350, centerY: 50, radiusX: 50, radiusY: 50 };
    const drawn: LinearShape = { type: "arrow", id: "x", startX: 50, startY: 50, endX: 350, endY: 50 };
    const arrow = attachEnds(drawn, [lane, a, c], 10);
    assert.equal(arrow.startId, "a", "the box is meant, not the lane around it");
    assert.equal(arrow.endId, "c");
    assert.ok(Math.abs(arrow.startX - 105) < 1e-6);
    assert.ok(Math.abs(arrow.endX - 295) < 1e-6);
});

test("labels wrap to their box and a short box grows to hold them", () => {
    assert.equal(wrapText("one two three", 7, (t) => t.length), "one two\nthree");
    assert.equal(wrapText("abcdefghij", 4, (t) => t.length), "abcd\nefgh\nij");
    const box: Shape = { type: "rect", id: "b", x: 0, y: 0, width: 116, height: 30 };
    const label: TextShape = { type: "text", id: "t", x: 0, y: 0, text: "alpha beta gamma delta", fontSize: 20, containerId: "b" };
    const fitted = fitLabel(box, label, measure);
    assert.equal(fitted.label.text, "alpha beta\ngamma\ndelta");
    const outer = shapeBounds(fitted.container), inner = shapeBounds(fitted.label);
    assert.ok(inner.minY >= outer.minY && inner.maxY <= outer.maxY);
});

test("copies are wired to each other and never to the originals", () => {
    const { shapes } = fromExcalidraw(scene);
    const copies = cloneShapes(shapes, 10, 0);
    const ids = new Set(copies.map((s) => s.id));
    const arrow = copies[3] as LinearShape, label = copies[1] as TextShape;
    assert.ok(ids.has(arrow.startId!) && ids.has(arrow.endId!) && ids.has(label.containerId!));
    assert.notEqual(arrow.groups![0], "g");
    const alone = cloneShapes([shapes[3]!], 0, 0)[0] as LinearShape;
    assert.equal(alone.startId, undefined);
});

test("a crowded canvas splits into its separate diagrams without losing a shape", () => {
    const { shapes } = fromExcalidraw(scene);
    const far = cloneShapes(shapes, 5000, 0);
    const parts = splitDiagrams([...shapes, ...far]);
    assert.equal(parts.length, 2);
    assert.equal(parts.flat().length, shapes.length * 2);
    assert.equal(titleOf(parts[0]!), "1. Order in");
});

test("diagrams pasted on top of each other are pulled apart at their titles", () => {
    const pile: Shape[] = [0, 1].flatMap((n): Shape[] => [
        { type: "text", id: `title${n}`, x: n * 20, y: 0, text: `Diagram ${n}`, fontSize: 32 },
        ...Array.from({ length: 6 }, (_, i): Shape => ({ type: "rect", id: `b${n}-${i}`, x: n * 20 + i * 60, y: 60, width: 50, height: 30 })),
    ]);
    assert.deepEqual(splitDiagrams(pile).map((part) => [titleOf(part), part.length]), [["Diagram 0", 7], ["Diagram 1", 7]]);
    const linked: Shape[] = [...pile, { type: "arrow", id: "link", startX: 0, startY: 0, endX: 9, endY: 9, startId: "b0-0", endId: "b1-0" }];
    assert.equal(splitDiagrams(linked).length, 1, "a drawing that is joined up stays whole");
});

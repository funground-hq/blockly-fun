// BF-17: one block, more than one Python form. fill, background and outline in a colour, r g b or r g b a; a rectangle with square or
// round corners; text_align with one word or two; the canvas size with title=, fps= and margin= in the order written.
// The generator writes the form's Python from the block's extra state; the phone offers the other forms as buttons of the gear and the
// desktop as entries of the block's context menu, and a change that would drop a slot with something in it is off, never missing.

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import * as Blockly from "blockly";

import { createBlocksEditor, toPython } from "../editor/index.js";
import { registerBlocks, typeOf, toolboxBlock } from "../editor/blocks/register.js";
import { BY_TYPE } from "../editor/blocks/table.js";
import { gearFor, applyGear } from "../editor/phone/gear.js";
import { program } from "./dsl.js";

const later = () => new Promise((resolve) => setTimeout(resolve, 50));
/** Waits until the bar shows what a change of the blocks should have made it show (on a busy machine a fixed wait is not enough). */
async function waitFor(done) {
  for (let i = 0; i < 100 && !done(); i++) await later();
}

// -- the blocks, as JSON -----------------------------------------------------------------------------------------------
// A number the toolbox gives (a shadow) is "untouched" until it is typed over; a block (a variable) is the learner's own work.
const shadow = (value) => ({ shadow: { type: "bf_number", fields: { NUM: String(value) } } });
const word = (value) => ({ shadow: { type: "bf_text", fields: { TEXT: value } } });
const variable = (name) => ({ block: { type: "bf_variable", fields: { VAR: name } } });
const block = (type, { extra, fields, inputs } = {}) => ({
  type: "bf_" + type,
  ...(extra ? { extraState: extra } : {}),
  ...(fields ? { fields } : {}),
  ...(inputs ? { inputs } : {}),
});

/** The Python of a program of one statement: the import, the statement, and the f.show() the generator adds. */
const sketch = (statement) => `import funground as f\n\n${statement}f.show()\n`;
const codeOf = (json) => toPython(program([json]));

// -- the generator -----------------------------------------------------------------------------------------------------

test("a colour block writes f.fill, f.background and f.stroke in each of its three forms", () => {
  const rgb = { R: shadow(255), G: shadow(128), B: shadow(0) };
  const rgba = { ...rgb, A: shadow(200) };
  for (const [type, call] of [["fill", "fill"], ["background", "background"], ["outline", "stroke"]]) {
    assert.equal(codeOf(block(type, { inputs: { COLOR: word("tomato") } })), sketch(`f.${call}("tomato")\n`));
    assert.equal(codeOf(block(type, { extra: { form: "rgb" }, inputs: rgb })), sketch(`f.${call}(255, 128, 0)\n`));
    assert.equal(codeOf(block(type, { extra: { form: "rgba" }, inputs: rgba })), sketch(`f.${call}(255, 128, 0, 200)\n`));
  }
});

test("a rectangle with round corners writes the radius; a text_align with two words writes both", () => {
  const four = { X: shadow(1), Y: shadow(2), W: shadow(3), H: shadow(4) };
  assert.equal(codeOf(block("rectangle", { inputs: four })), sketch("f.rect(1, 2, 3, 4)\n"));
  assert.equal(codeOf(block("rectangle", { extra: { form: "corners" }, inputs: { ...four, R: variable("r") } })), sketch("f.rect(1, 2, 3, 4, r)\n"));
  assert.equal(codeOf(block("text_align", { fields: { ALIGN: "right" } })), sketch("f.text_align(\"right\")\n"));
  assert.equal(codeOf(block("text_align", { extra: { form: "vertical" }, fields: { ALIGN: "left", VALIGN: "baseline" } })),
    sketch("f.text_align(\"left\", \"baseline\")\n"));
});

test("a canvas size writes its keywords in the order of its state, whatever the alphabet says", () => {
  const size = { W: shadow(400), H: shadow(300) };
  const size2 = (options, inputs) => codeOf(block("canvas_size", { extra: { options }, inputs: { ...size, ...inputs } }));
  assert.equal(codeOf(block("canvas_size", { inputs: size })), sketch("f.size(400, 300)\n"));
  assert.equal(size2(["title"], { TITLE: word("Dots") }), sketch("f.size(400, 300, title=\"Dots\")\n"));
  assert.equal(size2(["fps"], { FPS: shadow(30) }), sketch("f.size(400, 300, fps=30)\n"));
  assert.equal(size2(["margin"], { MARGIN: shadow(20) }), sketch("f.size(400, 300, margin=20)\n"));
  assert.equal(size2(["fps", "title"], { FPS: shadow(30), TITLE: word("A") }), sketch("f.size(400, 300, fps=30, title=\"A\")\n"));
  assert.equal(size2(["margin", "title", "fps"], { FPS: shadow(1), TITLE: word("A"), MARGIN: shadow(2) }),
    sketch("f.size(400, 300, margin=2, title=\"A\", fps=1)\n"));
});

test("a text in a slot with {X} or [Y] or $& in it is written as it is", () => {
  assert.equal(codeOf(block("fill", { inputs: { COLOR: word("{R} [ALIGN] $&") } })), sketch("f.fill(\"{R} [ALIGN] $&\")\n"));
  assert.equal(codeOf(block("canvas_size", { extra: { options: ["title"] }, inputs: { W: shadow(1), H: shadow(2), TITLE: word("$&") } })),
    sketch("f.size(1, 2, title=\"$&\")\n"));
});

test("the first form saves exactly what it did: no state, and nothing new in the JSON", () => {
  const workspace = new Blockly.Workspace();
  Blockly.serialization.workspaces.load(program([block("fill", { inputs: { COLOR: word("red") } })]), workspace);
  const saved = Blockly.serialization.workspaces.save(workspace).blocks.blocks[0];
  assert.equal(saved.extraState, undefined);
  assert.equal(saved.inputs.COLOR.shadow.type, "bf_text");
  assert.equal(saved.inputs.COLOR.shadow.fields.TEXT, "red");
  assert.deepEqual(toolboxBlock("text_align"), { type: "bf_text_align" });
  workspace.dispose();
});

test("every form of the table has what the block needs to show and write it", () => {
  for (const def of Object.values(BY_TYPE)) {
    for (const form of def.forms ?? []) {
      assert.ok(form.id && form.label && form.scratch && form.python && form.line, `${def.type}.${form.id}`);
      assert.ok(def.formLabel, `${def.type} says what its first form is called`);
    }
    for (const option of def.options ?? []) assert.match(option.scratch, new RegExp(`\\{${option.slot}\\}`));
  }
});

// -- the desktop: the block's context menu -----------------------------------------------------------------------------

/** A workspace of one block, for the desktop's checks; fn gets the workspace and the block. */
async function withBlock(json, fn) {
  registerBlocks({ words: "scratch", pythonLine: false });
  const workspace = new Blockly.Workspace();
  Blockly.serialization.workspaces.load(program([json]), workspace);
  try {
    return await fn(workspace, workspace.getTopBlocks(false)[0]);
  } finally {
    workspace.dispose();
    registerBlocks({ words: "scratch", pythonLine: true });
  }
}

const menu = (target) => {
  const options = [];
  target.customContextMenu(options);
  return Object.fromEntries(options.filter((o) => /^(Use |Add the |Take away the )/.test(o.text)).map((o) => [o.text, o]));
};

const pythonOf = (workspace) => toPython(Blockly.serialization.workspaces.save(workspace));

test("the context menu offers the other forms, off where a slot with work would be lost, and one choice is one undo step", async () => {
  await withBlock(block("fill", { inputs: { COLOR: word("tomato") } }), async (workspace, fill) => {
    assert.deepEqual(Object.keys(menu(fill)), ["Use red green blue", "Use red green blue alpha"]);
    assert.ok(menu(fill)["Use red green blue"].enabled, "tomato is the toolbox's colour, not the learner's");
    menu(fill)["Use red green blue"].callback();
    assert.deepEqual(fill.saveExtraState(), { form: "rgb" });
    assert.equal(pythonOf(workspace), sketch("f.fill(0, 0, 0)\n"));
    assert.deepEqual(Object.keys(menu(fill)), ["Use colour", "Use red green blue alpha"], "the form it is in is not offered");
    await later();                                          // Blockly tells its events a moment later
    workspace.undo(false);
    assert.equal(fill.saveExtraState(), null, "one step brings the first form back");
    // undo brings back a shadow's place, not its value, as the gear's "- input" does
    assert.notEqual(fill.getInput("COLOR"), null, "with its colour slot");
    assert.equal(fill.getInput("R"), null);
  });
  await withBlock(block("fill", { inputs: { COLOR: variable("c") } }), (workspace, fill) => {
    assert.equal(menu(fill)["Use red green blue"].enabled, false, "a colour the learner made is not dropped by a tap");
    assert.equal(menu(fill)["Use red green blue alpha"].enabled, false);
  });
});

test("the context menu of a canvas size adds a keyword at the end and takes it away again", async () => {
  await withBlock(block("canvas_size", { inputs: { W: shadow(400), H: shadow(300) } }), async (workspace, size) => {
    assert.deepEqual(Object.keys(menu(size)), ["Add the title", "Add the frames per second", "Add the margin"]);
    menu(size)["Add the frames per second"].callback();
    menu(size)["Add the title"].callback();
    assert.deepEqual(size.saveExtraState(), { options: ["fps", "title"] }, "in the order they were added");
    assert.equal(pythonOf(workspace), sketch("f.size(400, 300, fps=60, title=\"\")\n"));
    size.getInputTargetBlock("TITLE").setFieldValue("Dots", "TEXT");
    assert.equal(menu(size)["Take away the title"].enabled, false, "a title was typed");
    assert.equal(menu(size)["Take away the frames per second"].enabled, true, "the rate is still the one it came with");
    menu(size)["Take away the frames per second"].callback();
    assert.deepEqual(size.saveExtraState(), { options: ["title"] });
    assert.equal(size.getInputTargetBlock("TITLE").getFieldValue("TEXT"), "Dots", "the title stayed");
    await later();
    workspace.undo(false);
    assert.deepEqual(size.saveExtraState(), { options: ["fps", "title"] }, "one step");
  });
});

test("blank lines survive a change of form, and a slot both forms have keeps its block", async () => {
  await withBlock(block("rectangle", { extra: { blank: 2 }, inputs: { X: variable("a"), Y: shadow(2), W: shadow(3), H: shadow(4) } }), (workspace, rect) => {
    menu(rect)["Use round corners"].callback();
    assert.deepEqual(rect.saveExtraState(), { form: "corners", blank: 2 });
    assert.equal(rect.getInputTargetBlock("X").type, typeOf("variable"), "X keeps its block");
  });
});

// -- the phone: the gear's buttons ---------------------------------------------------------------------------------------

async function withEditor(fn) {
  const dom = new JSDOM("<!doctype html><body></body>");
  globalThis.document = dom.window.document;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  const element = document.createElement("div");
  document.body.append(element);
  const editor = createBlocksEditor({ element, layout: "phone" });
  try {
    return await fn(editor, element);
  } finally {
    await later();
    editor.workspace.dispose();
    delete globalThis.document;
    delete globalThis.requestAnimationFrame;
  }
}

const blockOf = (editor, type) => editor.workspace.getBlocksByType(typeOf(type), false)[0];
const bf = (element, name) => element.querySelector(`[data-bf="${name}"]`);
const gearState = (element) => Object.fromEntries([...element.querySelectorAll('[data-bf^="gear-"]')].map((b) => [b.dataset.bf.slice(5), !b.disabled]));
const gearLabels = (element) => [...element.querySelectorAll('[data-bf^="gear-"]')].map((b) => b.textContent.trim());

async function pick(element, target) {
  element.querySelector(`.bfl-row[data-block="${target.id}"]`).click();
  await later();
}

async function tap(element, name) {
  const button = bf(element, `gear-${name}`);
  assert.ok(button, `the bar has a ${name} button`);
  assert.equal(button.disabled, false, `${name} is on`);
  button.click();
  await later();
}

test("a colour block offers the other two forms by their words; a tap changes the form, and back, one step each", async () => {
  await withEditor(async (editor, element) => {
    editor.load(program([block("fill", { inputs: { COLOR: word("tomato") } })]));
    await later();
    await pick(element, blockOf(editor, "fill"));
    assert.deepEqual(gearLabels(element), ["red green blue", "red green blue alpha"]);
    assert.deepEqual(gearState(element), { "form-rgb": true, "form-rgba": true }, "tomato is the toolbox's colour, not the learner's");

    await tap(element, "form-rgb");
    assert.equal(editor.toPython(), sketch("f.fill(0, 0, 0)\n"));
    assert.deepEqual(gearLabels(element), ["colour", "red green blue alpha"]);
    await tap(element, "form-rgba");
    assert.equal(editor.toPython(), sketch("f.fill(0, 0, 0, 255)\n"), "red, green and blue stayed; alpha starts opaque");
    assert.deepEqual(blockOf(editor, "fill").saveExtraState(), { form: "rgba" });
    assert.equal(gearState(element)["form-rgb"], true, "alpha is still the 255 it started with");

    blockOf(editor, "fill").getInputTargetBlock("A").setFieldValue("100", "NUM");
    await waitFor(() => gearState(element)["form-rgb"] === false);
    assert.equal(gearState(element)["form-rgb"], false, "alpha has a number the learner typed");
    assert.equal(gearState(element)["form-first"], false);
    assert.equal(applyGear(blockOf(editor, "fill"), "form-rgb"), "That cannot be done to this block now.");
    assert.equal(editor.toPython(), sketch("f.fill(0, 0, 0, 100)\n"));

    editor.undo();                                          // the typed 100
    editor.undo();                                          // rgb -> rgba is one step
    assert.deepEqual(blockOf(editor, "fill").saveExtraState(), { form: "rgb" });
    assert.equal(editor.toPython(), sketch("f.fill(0, 0, 0)\n"));
    editor.undo();
    assert.equal(blockOf(editor, "fill").saveExtraState(), null);
    assert.equal(editor.toPython(), sketch("f.fill(None)\n"), "the colour slot is back, empty: undo brings back a shadow's place, not its value");
    assert.equal(editor.canUndo(), false);
  });
});

test("a colour the learner chose is not dropped by a tap; the buttons are there and off", async () => {
  await withEditor(async (editor, element) => {
    editor.load(program([block("background", { inputs: { COLOR: variable("sky") } })]));
    await later();
    await pick(element, blockOf(editor, "background"));
    assert.deepEqual(gearState(element), { "form-rgb": false, "form-rgba": false });
    editor.load(program([block("background", { extra: { form: "rgb" }, inputs: { R: variable("r"), G: shadow(0), B: shadow(0) } })]));
    await later();
    await pick(element, blockOf(editor, "background"));
    assert.deepEqual(gearState(element), { "form-first": false, "form-rgba": true }, "colour would drop r; alpha drops nothing");
    await tap(element, "form-rgba");
    assert.equal(blockOf(editor, "background").getInputTargetBlock("R").type, typeOf("variable"), "r kept its block");
  });
});

test("BF-18: draw picture changes between its own size and a width and height, and the eight new blocks write their Python", async () => {
  const p = variable("pic");
  assert.equal(codeOf(block("ellipse", { inputs: { X: shadow(1), Y: shadow(2), W: shadow(3), H: shadow(4) } })), sketch("f.ellipse(1, 2, 3, 4)\n"));
  assert.equal(codeOf(block("dot", { inputs: { X: shadow(1), Y: shadow(2) } })), sketch("f.point(1, 2)\n"));
  assert.equal(codeOf(block("move_origin", { inputs: { X: shadow(1), Y: shadow(2) } })), sketch("f.translate(1, 2)\n"));
  assert.equal(codeOf(block("turn", { inputs: { DEGREES: shadow(45) } })), sketch("f.rotate(45)\n"));
  assert.equal(codeOf(block("opacity", { inputs: { N: shadow(9) } })), sketch("f.opacity(9)\n"));
  assert.equal(codeOf(block("remember_style")), sketch("f.push()\n"));
  assert.equal(codeOf(block("back_to_style")), sketch("f.pop()\n"));
  await withEditor(async (editor, element) => {
    editor.load(program([block("draw_picture", { inputs: { PICTURE: p, X: shadow(1), Y: shadow(2) } })]));
    await later();
    await pick(element, blockOf(editor, "draw_picture"));
    assert.deepEqual(gearLabels(element), ["with a size"]);
    await tap(element, "form-size");
    assert.equal(editor.toPython(), sketch("f.image(pic, 1, 2, 100, 100)\n"));
    assert.deepEqual(gearLabels(element), ["its own size"]);
    await tap(element, "form-first");
    assert.equal(editor.toPython(), sketch("f.image(pic, 1, 2)\n"));
  });
});

test("a rectangle keeps x, y, width and height across the change, and the corner is blank until it is typed", async () => {
  await withEditor(async (editor, element) => {
    editor.load(program([block("rectangle", { inputs: { X: variable("a"), Y: shadow(20), W: variable("w"), H: shadow(40) } })]));
    await later();
    await pick(element, blockOf(editor, "rectangle"));
    assert.deepEqual(gearLabels(element), ["round corners"]);
    await tap(element, "form-corners");
    assert.equal(editor.toPython(), sketch("f.rect(a, 20, w, 40, 0)\n"));
    assert.deepEqual(gearLabels(element), ["square corners"]);
    assert.equal(gearState(element)["form-first"], true, "a corner of 0 is nothing to lose");
    blockOf(editor, "rectangle").getInputTargetBlock("R").setFieldValue("8", "NUM");
    await waitFor(() => gearState(element)["form-first"] === false);
    assert.equal(gearState(element)["form-first"], false);
    assert.equal(editor.toPython(), sketch("f.rect(a, 20, w, 40, 8)\n"));
  });
});

test("text_align: side to side only, or up and down with a second word (top, as funground's own default)", async () => {
  await withEditor(async (editor, element) => {
    editor.load(program([block("text_align", { fields: { ALIGN: "right" } })]));
    await later();
    await pick(element, blockOf(editor, "text_align"));
    assert.deepEqual(gearLabels(element), ["up and down"]);
    await tap(element, "form-vertical");
    assert.equal(blockOf(editor, "text_align").getFieldValue("VALIGN"), "top");
    assert.equal(editor.toPython(), sketch("f.text_align(\"right\", \"top\")\n"));
    assert.deepEqual(gearLabels(element), ["side to side only"]);
    assert.equal(gearState(element)["form-first"], true, "the second word is still the one it started with");
    blockOf(editor, "text_align").setFieldValue("bottom", "VALIGN");
    await waitFor(() => gearState(element)["form-first"] === false);
    assert.equal(gearState(element)["form-first"], false, "bottom is the learner's choice");
    blockOf(editor, "text_align").setFieldValue("top", "VALIGN");
    await waitFor(() => gearState(element)["form-first"] === true);
    await tap(element, "form-first");
    assert.equal(editor.toPython(), sketch("f.text_align(\"right\")\n"));
    assert.equal(blockOf(editor, "text_align").getField("VALIGN"), null);
  });
});

test("a canvas size adds title, frames per second and margin, takes each away again, and keeps the order they were added in", async () => {
  await withEditor(async (editor, element) => {
    editor.load(program([block("canvas_size", { inputs: { W: shadow(400), H: shadow(300) } })]));
    await later();
    await pick(element, blockOf(editor, "canvas_size"));
    assert.deepEqual(gearLabels(element), ["+ title", "+ frames per second", "+ margin"]);
    await tap(element, "add-fps");
    await tap(element, "add-title");
    assert.deepEqual(gearLabels(element), ["− title", "− frames per second", "+ margin"], "the table's order, with a minus where it is there");
    assert.deepEqual(blockOf(editor, "canvas_size").saveExtraState(), { options: ["fps", "title"] });
    assert.equal(editor.toPython(), sketch("f.size(400, 300, fps=60, title=\"\")\n"));
    assert.deepEqual(gearState(element), { "remove-title": true, "remove-fps": true, "add-margin": true });

    blockOf(editor, "canvas_size").getInputTargetBlock("FPS").setFieldValue("24", "NUM");
    await waitFor(() => gearState(element)["remove-fps"] === false);
    assert.equal(gearState(element)["remove-fps"], false, "24 is the learner's");
    await tap(element, "remove-title");
    assert.equal(editor.toPython(), sketch("f.size(400, 300, fps=24)\n"));
    await tap(element, "add-margin");
    assert.equal(editor.toPython(), sketch("f.size(400, 300, fps=24, margin=0)\n"));
    assert.equal(editor.toPython(), toPython(editor.save()));

    editor.undo();
    assert.equal(editor.toPython(), sketch("f.size(400, 300, fps=24)\n"), "adding the margin was one step");
    editor.undo();
    assert.equal(editor.toPython(), sketch("f.size(400, 300, fps=24, title=None)\n"), "so was taking the title away (its slot back, empty)");
  });
});

test("a block with no forms has the gear it had; a block with forms has its forms", async () => {
  await withEditor(async (editor) => {
    editor.load(program([block("circle", { inputs: { X: shadow(1), Y: shadow(2), D: shadow(3) } }), block("fill", { inputs: { COLOR: word("red") } })]));
    await later();
    assert.deepEqual(gearFor(blockOf(editor, "circle")), []);
    assert.deepEqual(gearFor(blockOf(editor, "fill")).map((b) => b.id), ["form-rgb", "form-rgba"]);
  });
});

test("keep_style writes f.push(), its body at the same indent, f.pop(); an empty one writes no pass", () => {
  const turn = block("turn", { inputs: { DEGREES: shadow(45) } });
  const dot = block("dot", { inputs: { X: shadow(1), Y: shadow(2) } });
  turn.next = { block: dot };
  assert.equal(codeOf(block("keep_style", { inputs: { DO: { block: turn } } })), sketch("f.push()\nf.rotate(45)\nf.point(1, 2)\nf.pop()\n"));
  assert.equal(codeOf(block("keep_style")), sketch("f.push()\nf.pop()\n"));
  // one inside another, and inside a C: the body is indented by the C it is in, not by itself
  const inner = block("keep_style", { inputs: { DO: { block: turn } } });
  const outer = block("repeat", { inputs: { N: shadow(3), DO: { block: block("keep_style", { inputs: { DO: { block: inner } } }) } } });
  assert.equal(codeOf(outer), sketch("for _ in range(3):\n    f.push()\n    f.push()\n    f.rotate(45)\n    f.point(1, 2)\n    f.pop()\n    f.pop()\n"));
});

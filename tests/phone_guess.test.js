// S-314: the guess in the phone's add list (editor/phone/guess.js) and the recency in the slot sheet (editor/phone/recent_names.js).
//
// The two sides must agree: python/blockly_fun/next_blocks.py makes the table from the converter's blocks, and guess.js works out the same
// context from live blocks. tests/fixtures/next_blocks/programs.json holds, for each program of contract/programs and of sources/, the
// converter's workspace and the Python's events. To make it again (after the converter or next_blocks.py changes):
//
//   C:/Projects/playground/.venv/Scripts/python.exe tests/fixtures/next_blocks/regenerate.py

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import * as Blockly from "blockly";

import { createBlocksEditor } from "../editor/index.js";
import { BY_TYPE } from "../editor/blocks/table.js";
import { registerBlocks, registeredSettings, typeOf } from "../editor/blocks/register.js";
import { checkTable, contextAt, orderRows, topSequence } from "../editor/phone/guess.js";
import { matching, rowsFor } from "../editor/phone/blocklist.js";
import { recentBefore } from "../editor/phone/recent_names.js";
import { variablesInScope } from "../editor/phone/slots.js";
import { tierOf } from "../editor/find.js";
import { stmt as s, val as v, name as x, num as n, program } from "./dsl.js";
import timeBased from "./phone_fixtures/time_based.js";

const PROGRAMS = JSON.parse(readFileSync(new URL("./fixtures/next_blocks/programs.json", import.meta.url), "utf8"));

function withWorkspace(json, fn) {
  if (!registeredSettings()) registerBlocks();
  const workspace = new Blockly.Workspace();
  try {
    Blockly.serialization.workspaces.load(json, workspace);
    return fn(workspace);
  } finally {
    workspace.dispose();
  }
}

const STATEMENT = Blockly.inputs.inputTypes.STATEMENT;
const place = ({ parent, p1, p2 }) => ({ parent, p1, p2 });

/** The statements of a workspace in the order the Python lists their events: the top level, each statement followed by what is in it. */
function liveStatements(workspace) {
  const out = [];
  const walk = (block) => {
    out.push(block);
    for (const input of block.inputList) if (input.type === STATEMENT) for (let b = input.connection.targetBlock(); b; b = b.getNextBlock()) walk(b);
  };
  for (const block of topSequence(workspace)) walk(block);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The contract between the two sides

test("every body the Python's events name is a body of the blocks table (or an if's)", () => {
  const bodies = Object.fromEntries(Object.values(BY_TYPE).filter((b) => b.body).map((b) => [b.type, b.body]));
  const owners = new Set(Object.values(PROGRAMS).flatMap((p) => p.events.map((e) => e.parent.split(".")[0])));
  for (const owner of owners) if (owner !== "TOP" && owner !== "if") assert.ok(bodies[owner], `${owner} has a body in the table`);
  assert.ok(owners.has("if"), "the programs have an if with a body");
});

for (const [name, { workspace: json, events }] of Object.entries(PROGRAMS)) {
  test(`the context of every place in ${name} is the Python's event`, () => {
    withWorkspace(json, (workspace) => {
      const statements = liveStatements(workspace);
      assert.equal(statements.length, events.length, "the same statements, in the same order");
      statements.forEach((block, i) => {
        const e = events[i];
        assert.equal(block.type, typeOf(e.type), `statement ${i}`);
        if (block.nextConnection) {
          // a block added just after this one is the event with this block as p1 and its own p1 as p2
          const here = contextAt(workspace, { kind: "below", block });
          assert.deepEqual(place(here), { parent: e.parent, p1: e.type, p2: e.p1 }, `below ${e.type} (${i})`);
          assert.equal(here.scope, e.scope, `the scope below ${e.type} (${i}) is the scope of ${e.type}`);
          // and when a statement follows, that statement's event is the same context
          const after = block.getNextBlock();
          if (after) {
            const next = events[statements.indexOf(after)];
            assert.deepEqual(next, { ...next, ...here }, `the statement after ${e.type} (${i}): place, mode and scope`);
          }
        }
        // the first statement of a body: a block added inside is the event with nothing before it
        const above = block.previousConnection?.targetConnection;
        if (e.parent !== "TOP" && above && above.getSourceBlock().nextConnection !== above) {
          const first = contextAt(workspace, { kind: "inside", conn: above });
          assert.deepEqual(place(first), { parent: e.parent, p1: "^", p2: "^" }, `inside ${e.parent}`);
          assert.deepEqual([first.mode, first.scope], [e.mode, e.scope], `the mode and scope inside ${e.parent}`);
          assert.equal(e.p1, "^");
        }
      });
    });
  });

  test(`the end of the sketch in ${name} is where the block lands`, () => {
    withWorkspace(json, (workspace) => {
      const got = place(contextAt(workspace, { kind: "end" }));
      if (events.some((e) => e.type === "sketch_frame")) {
        const last = events.filter((e) => e.parent === "sketch_frame.DO").at(-1);
        // a last statement nothing can follow (a `break`) sends the block to the foot, the top level
        if (last && ["break", "continue", "return"].includes(last.type)) return;
        assert.deepEqual(got, last ? { parent: "sketch_frame.DO", p1: last.type, p2: last.p1 } : { parent: "sketch_frame.DO", p1: "^", p2: "^" });
      } else if (!events.some((e) => ["sketch_start", "key_pressed", "mouse_pressed"].includes(e.type))) {
        const last = events.filter((e) => e.parent === "TOP").at(-1);
        assert.deepEqual(got, last ? { parent: "TOP", p1: last.type, p2: last.p1 } : { parent: "TOP", p1: "^", p2: "^" });
      }
    });
  });
}

test("a docstring stands outside the top level's sequence", () => {
  const doc = { type: "bf_code", fields: { TEXT: '"""Title."""' }, x: 0, y: 0, next: { block: { type: "bf_set", fields: { VAR: "a" } } } };
  withWorkspace({ blocks: { languageVersion: 0, blocks: [doc] } }, (workspace) => {
    assert.deepEqual(topSequence(workspace).map((b) => b.type), ["bf_set"]);
    assert.deepEqual(contextAt(workspace, { kind: "end" }), { parent: "TOP", p1: "set", p2: "^", mode: "unknown", scope: "TOP" });
  });
});

// Mode and scope of a place, by hand (the parity tests above cover the programs).
const modeScope = (workspace, where) => {
  const c = contextAt(workspace, where);
  return [c.mode, c.scope];
};
const find = (workspace, type, nth = 0) => workspace.getBlocksByType(typeOf(type), true)[nth];

test("an empty workspace is unknown mode, in no scope", () => {
  withWorkspace({ blocks: { languageVersion: 0, blocks: [] } }, (workspace) => {
    assert.deepEqual(modeScope(workspace, { kind: "end" }), ["unknown", "TOP"]);
  });
});

test("after a drawing statement at the top level it is a script; after a hat, a sketch with no scope", () => {
  const circle = { type: "bf_circle", x: 0, y: 0 };
  withWorkspace({ blocks: { languageVersion: 0, blocks: [circle] } }, (workspace) => {
    assert.deepEqual(modeScope(workspace, { kind: "below", block: find(workspace, "circle") }), ["script", "TOP"]);
    assert.deepEqual(modeScope(workspace, { kind: "end" }), ["script", "TOP"]);
  });
  // a hat has no next connection: a stack placed after it (by y) is after the hat at the top level
  const blocks = [{ type: "bf_sketch_start", x: 0, y: 0 }, { type: "bf_circle", x: 0, y: 100 }];
  withWorkspace({ blocks: { languageVersion: 0, blocks } }, (workspace) => {
    assert.deepEqual(modeScope(workspace, { kind: "below", block: find(workspace, "circle") }), ["sketch", "TOP"]);
    assert.deepEqual(modeScope(workspace, { kind: "below", block: find(workspace, "sketch_start") }), ["sketch", "sketch_start"], "below a hat is inside it");
  });
});

test("inside a hat the place is a sketch in the scope of the hat; inside a repeat in a def, the scope is the def", () => {
  withWorkspace(program([s.sketchFrame([s.set("a", n(0)), s.circle(n(1), n(2), n(3))])]), (workspace) => {
    const frame = find(workspace, "sketch_frame");
    assert.deepEqual(modeScope(workspace, { kind: "inside", conn: frame.getInput("DO").connection }), ["sketch", "sketch_frame"]);
    assert.deepEqual(modeScope(workspace, { kind: "below", block: find(workspace, "circle") }), ["sketch", "sketch_frame"]);
  });
  const repeat = { type: "bf_repeat", inputs: { DO: { block: { type: "bf_set", fields: { VAR: "a" } } } } };
  const def = { type: "bf_def", x: 0, y: 0, fields: { NAME: "f" }, inputs: { DO: { block: repeat } } };
  withWorkspace({ blocks: { languageVersion: 0, blocks: [def] } }, (workspace) => {
    assert.deepEqual(modeScope(workspace, { kind: "inside", conn: find(workspace, "repeat").getInput("DO").connection }), ["unknown", "def"]);
    assert.deepEqual(modeScope(workspace, { kind: "below", block: find(workspace, "set") }), ["unknown", "def"]);
    assert.deepEqual(modeScope(workspace, { kind: "below", block: find(workspace, "repeat") }), ["unknown", "def"]);
  });
});

test("a repeat at the top level is no scope; a drawing statement in it makes what follows a script", () => {
  const repeat = { type: "bf_repeat", x: 0, y: 0, inputs: { DO: { block: { type: "bf_circle" } } } };
  withWorkspace({ blocks: { languageVersion: 0, blocks: [repeat] } }, (workspace) => {
    assert.deepEqual(modeScope(workspace, { kind: "below", block: find(workspace, "circle") }), ["script", "TOP"]);
    assert.deepEqual(modeScope(workspace, { kind: "below", block: find(workspace, "repeat") }), ["script", "TOP"]);
  });
});

test("levels M and S read the mode and the scope; a context without them skips those levels", () => {
  const table = { ...TABLE, counts: { M1: { "sketch|TOP": { circle: 2 } }, S3: { "def|TOP|^": { line: 2 } } } };
  const given = rows("line", "circle", "say");
  assert.deepEqual(types(orderRows(given, table, { parent: "TOP", p1: "^", p2: "^", mode: "sketch", scope: "TOP" })), ["circle", "line", "say"]);
  assert.deepEqual(types(orderRows(given, table, { parent: "TOP", p1: "^", p2: "^", mode: "unknown", scope: "def" })), ["line", "circle", "say"]);
  assert.deepEqual(types(orderRows(given, table, { parent: "TOP", p1: "^", p2: "^" })), ["line", "circle", "say"]);
  assert.deepEqual(types(orderRows(given, { ...TABLE, counts: { L0: TABLE.counts.L0 } }, { parent: "TOP", p1: "^", p2: "^", mode: "sketch", scope: "def" })), ["say", "line", "circle"], "a table with only older levels");
});

// ---------------------------------------------------------------------------------------------------------------
// The table and the order

const TABLE = {
  format: "blockly-fun next-blocks",
  version: 1,
  weights: { L0: 1, L1: 2, L2: 4, L3: 8, L4: 8, L5: 16 },
  counts: {
    L0: { "": { say: 5, canvas_size: 3, background: 2 } },
    L1: { "sketch_start.DO": { canvas_size: 6, background: 2 } },
    L2: { "^": { canvas_size: 4, say: 1 } },
  },
};

const rows = (...kinds) => kinds.map((type) => ({ type }));
const types = (list) => list.map((r) => r.type);

test("checkTable takes only the format and version it reads", () => {
  assert.equal(checkTable(TABLE), TABLE);
  assert.equal(checkTable({ ...TABLE, format: "something else" }), null);
  assert.equal(checkTable({ ...TABLE, version: 2 }), null);
  assert.equal(checkTable({ ...TABLE, counts: undefined }), null);
  assert.equal(checkTable(null), null);
  assert.equal(checkTable("text"), null);
});

test("an empty setup body puts canvas size first; rows with no score keep their order after the scored ones", () => {
  const context = { parent: "sketch_start.DO", p1: "^", p2: "^" };
  const given = rows("circle", "say", "fill", "background", "canvas_size", "line");
  assert.deepEqual(types(orderRows(given, TABLE, context)), ["canvas_size", "say", "background", "circle", "fill", "line"]);
  assert.deepEqual(types(given), ["circle", "say", "fill", "background", "canvas_size", "line"], "the given list is not changed");
});

test("with no table, or one that is not read, the rows are as they were", () => {
  const given = rows("circle", "say", "canvas_size");
  const context = { parent: "sketch_start.DO", p1: "^", p2: "^" };
  assert.deepEqual(orderRows(given, null, context), given);
  assert.deepEqual(orderRows(given, { ...TABLE, version: 9 }, context), given);
  assert.deepEqual(types(orderRows(given, TABLE, { parent: "nowhere", p1: "zzz", p2: "zzz" })).slice(0, 2), ["say", "canvas_size"], "only L0 knows this place");
});

test("a search keeps the guessed order as the tie-break", () => {
  const all = rowsFor(null, (def) => def.kind === "statement");
  const query = "o";
  const found = matching(all, query);
  const a = found.find((row, i) => found.slice(i + 1).some((other) => tierOf(row.hay, query) === tierOf(other.hay, query)));
  const b = found.slice(found.indexOf(a) + 1).find((other) => tierOf(a.hay, query) === tierOf(other.hay, query));
  assert.ok(a && b, "two rows of the same tier");
  const likes = { ...TABLE, counts: { L0: { "": { [b.type]: 3, [a.type]: 1 } } } };
  const ordered = orderRows(all, likes, { parent: "TOP", p1: "^", p2: "^" });
  const after = matching(ordered, query);
  assert.ok(after.findIndex((r) => r.type === b.type) < after.findIndex((r) => r.type === a.type), "the likelier row of the same tier is first");
  assert.ok(found.findIndex((r) => r.type === a.type) < found.findIndex((r) => r.type === b.type), "and it was not before");
  assert.deepEqual(types(after).sort(), types(found).sort(), "the same rows match");
});

// ---------------------------------------------------------------------------------------------------------------
// In a live phone editor

const later = () => new Promise((resolve) => setTimeout(resolve, 50));

async function withEditor(fn, options = {}) {
  const dom = new JSDOM("<!doctype html><body></body>");
  globalThis.document = dom.window.document;
  globalThis.requestAnimationFrame = (f) => setTimeout(f, 0);
  const element = document.createElement("div");
  document.body.append(element);
  const editor = createBlocksEditor({ element, layout: "phone", ...options });
  try {
    return await fn(editor, element);
  } finally {
    await later();
    editor.workspace.dispose();
    delete globalThis.document;
    delete globalThis.requestAnimationFrame;
  }
}

const listed = (element) => [...element.querySelectorAll('.bfp-list [data-bf^="block-"]')].map((b) => b.dataset.bf.slice(6));

async function addListWith(options) {
  return withEditor(async (editor, element) => {
    editor.load(timeBased);
    await later();
    element.querySelector('[data-bf="add"]').click();
    await later();
    return listed(element);
  }, options);
}

test("the add list with a table puts the likely block first; without one, or with one that is not read, it is as it was", async () => {
  const plain = await addListWith({});
  assert.notEqual(plain[0], "say");
  // the end of the sketch in the time-based example is the end of draw(): after `if`, which follows the change of x
  const guess = { ...TABLE, counts: { L3: { "sketch_frame.DO|if": { say: 3 } }, L0: { "": { circle: 1 } } } };
  const guessed = await addListWith({ guess });
  assert.equal(guessed[0], "say");
  assert.deepEqual([...guessed].sort(), [...plain].sort(), "the same rows");
  assert.deepEqual(await addListWith({ guess: { ...guess, format: "x" } }), plain);
});

// ---------------------------------------------------------------------------------------------------------------
// Recency in the slot sheet

test("variablesInScope puts the keys of recent first, in that order; with none it is as it was", () => {
  const base = variablesInScope({ loops: ["i"], params: ["n"], globals: ["a", "b"] });
  assert.deepEqual(variablesInScope({ loops: ["i"], params: ["n"], globals: ["a", "b"], recent: [] }), base);
  const keys = (list) => list.map((e) => `${e.group === "sketch" ? "s" : "v"}:${e.name}`);
  const got = keys(variablesInScope({ loops: ["i"], params: ["n"], globals: ["a", "b"], recent: ["s:height", "v:b", "v:zzz", "v:n"] }));
  assert.deepEqual(got.slice(0, 3), ["s:height", "v:b", "v:n"]);
  assert.deepEqual(got.slice(3), keys(base).filter((k) => !got.slice(0, 3).includes(k)), "the rest keep their order");
  assert.equal(got.length, base.length);
});

test("recentBefore: what is read, set or looped over before the slot, nearest first, each once", () => {
  const body = [
    s.set("a", n(0)),
    s.count("i", n(0), n(3), [s.set("b", v.add(x("a"), v.sketch("width"))), s.change("a", x("i"))]),
    s.change("c", n(1)),
  ];
  withWorkspace(program(body, [s.set("zzz", n(9))]), (workspace) => {
    const find = (type, name) => workspace.getBlocksByType(typeOf(type), false).find((b) => b.getFieldValue("VAR") === name);
    const change = find("change", "c");
    // before `change c by 1`: a set, i looped over, b set, a and width read, a changed by i; c is the statement's own name
    assert.deepEqual(recentBefore(workspace, { block: change.getInputTargetBlock("VALUE") }), ["v:c", "v:i", "v:a", "s:width", "v:b"]);
    assert.deepEqual(recentBefore(workspace, { block: change }), ["v:i", "v:a", "s:width", "v:b"], "a statement's own name is not yet used");
    assert.deepEqual(recentBefore(workspace, { block: find("set", "a").getInputTargetBlock("VALUE") }), ["v:a"]);
    assert.deepEqual(recentBefore(workspace, { block: find("set", "a") }), []);
    assert.deepEqual(recentBefore(workspace, { input: change.getInput("VALUE") }), ["v:c", "v:i", "v:a", "s:width", "v:b"]);
  });
});

test("recentBefore leaves out a module (f in f.width) and keeps at most eight names", () => {
  const sets = ["a", "b", "c", "d", "e", "f2", "g", "h", "i2", "j"].map((nm) => s.set(nm, n(1)));
  const width = { type: "bf_attribute", fields: { NAME: "width" }, inputs: { OBJ: { block: { type: "bf_variable", fields: { VAR: "f" } } } } };
  withWorkspace(program([...sets, s.set("k", width)]), (workspace) => {
    const last = workspace.getBlocksByType(typeOf("set"), false).find((b) => b.getFieldValue("VAR") === "k");
    const recent = recentBefore(workspace, { block: last.getInputTargetBlock("VALUE") });
    assert.equal(recent.length, 8);
    assert.deepEqual(recent.slice(0, 2), ["v:k", "v:j"]);
    assert.ok(!recent.includes("v:f"));
  });
});

test("the slot sheet lists the variable used last first", async () => {
  await withEditor(async (editor, element) => {
    editor.load(program([s.set("a", n(0)), s.set("b", n(0)), s.set("c", n(0)), s.change("b", n(1))]));
    await later();
    const change = editor.workspace.getBlocksByType(typeOf("change"), false)[0];
    element.querySelector(`.bfl-chip[data-block="${change.getInputTargetBlock("VALUE").id}"]`).click();
    await later();
    const got = [...element.querySelectorAll('.bfp-sheet [data-bf^="var-"]')].map((b) => b.dataset.bf.slice(4));
    assert.deepEqual(got.slice(0, 3), ["global-b", "global-c", "global-a"], "b was changed last, c was set before it, then a");
  });
});

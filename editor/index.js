// The host API (Architecture section 7).
//
//   import { createBlocksEditor, toPython } from "./editor/index.js";
//   const editor = createBlocksEditor({ element, words: "scratch", pythonLine: true, onChange, convert });
//   editor.toPython();                                      // the program's text
//   await editor.fromPython(source);                        // {ok, raw, tidied} or {ok: false, line, message}
//   editor.settings({ words: "python", pythonLine: false }); // redraws the blocks; the Python stays the same
//   editor.layout("phone");                                  // the list of lines for a phone (BF-D-053); "wide" is Blockly's own page
//   editor.undo(); editor.redo();                            // take back, and do again; true if there was something to do
//   editor.canUndo(); editor.canRedo();                      // for the host's two buttons; onHistory() says when to ask again
//   editor.look(); editor.look("code");                      // phone layout: how the lines are shown, "blocks" or "code"
//   editor.markError(line, message); editor.clearErrors();   // phone layout: the line of the Python that went wrong, marked on its row
//   toPython(workspaceJson);                                 // the same, with no page (tests, tools)
//
// `convert(source)` is how the editor reaches Python (python_bridge.js: blockly_fun.convert in funground-web's runner);
// without it, fromPython says so.
//
// `catalogue` is funground's catalogue (completions.json, parsed) and `helpBase` the address its relative `url`s are
// read against, or a function url -> address. With a catalogue the two general call blocks get a searchable name list, labelled slots, a tooltip and
// Help (Funground_Calls_Note.md), and a number or colour slot gets a dial, a slider or a grid of colours (editor/editors/);
// without a catalogue the editor is exactly what it was. blockly-fun never fetches it.
//
// `guess` is a table of which block follows which (python/blockly_fun/next_blocks.py makes it from sketches; parsed JSON, like `catalogue`,
// and never fetched here). In the phone layout the add list then puts the blocks most likely to come next first. A table in a format or
// version this editor does not read is ignored; without one the list is exactly what it was.
//
// `layout` is "wide" (the default) or "phone". The host decides from the screen: BF-D-049 says a phone is a screen whose narrow side is
// under 600 CSS px (`isPhoneScreen()` below asks). `editor.layout(next)` changes it on an open editor: the program is saved and loaded
// again, so it is kept; the undo history is not (it belongs to the old workspace).
//
//   wide:  Blockly's own page. The kinds of blocks are a column of icons on the left; blocks are dragged. A first item in the toolbox,
//          "Find a block" (find.js), and undo and redo, Python code blocks that fold (fold.js) and the stacks always in one column
//          (column.js; BF-D-051).
//   phone: no Blockly page (list.js). The program is a list of rows drawn as HTML, over a plain Blockly workspace that holds the model,
//          the undo history and the Python generator. A tap picks a row (a bar at the foot moves, copies, pastes, deletes, wraps and changes
//          the block's inputs) or opens a sheet for a value; nothing is dragged and the page scrolls. The rows have two looks, Blocks
//          (colours, Scratch's words) and Code (the Python line); the host chooses with editor.look().

import * as Blockly from "blockly";
import {
  registerBlocks, registeredSettings, toolbox, watchLines, forgetOrderOnEdit, ownBlocks, ownStaticBlocks, OWN_CATEGORY,
} from "./blocks/register.js";
import { generator } from "./generator/python.js";
import { createCatalogue } from "./catalogue/index.js";
import { checkTable } from "./phone/guess.js";
import { TypeTracker } from "./catalogue/types.js";
import { refreshCall } from "./catalogue/call_block.js";
import { EditorTracker } from "./editors/index.js";
import { attach } from "./attach.js";
import { makeListFrame } from "./list.js";

export const LAYOUTS = ["wide", "phone"];

/** The screen size rule of BF-D-049: a phone is a screen whose narrow side is under 600 CSS px. */
export function isPhoneScreen(width, height) {
  return Math.min(width, height) < 600;
}

/** Refuses a name that is not a layout. */
function checkLayout(layout) {
  if (!LAYOUTS.includes(layout)) throw new Error(`layout must be "wide" or "phone", not ${layout}`);
}

function ensureRegistered() {
  if (!registeredSettings()) registerBlocks();
}

/** Python for a workspace's JSON (Blockly's serialisation), with no page needed. */
export function toPython(workspaceJson) {
  ensureRegistered();
  const workspace = new Blockly.Workspace();
  try {
    Blockly.serialization.workspaces.load(workspaceJson, workspace);
    return generator.workspaceToCode(workspace);
  } finally {
    workspace.dispose();
  }
}

/**
 * How many lines of `after` are not in `before`, counted as a multiset: the lines switching tidied (BF-D-012).
 * Lines only moved count as unchanged; that is all the note needs.
 */
export function tidiedLines(before, after) {
  const left = new Map();
  for (const line of before.split("\n")) left.set(line, (left.get(line) ?? 0) + 1);
  let changed = 0;
  for (const line of after.split("\n")) {
    const n = left.get(line) ?? 0;
    if (n) left.set(line, n - 1);
    else changed += 1;
  }
  return changed;
}

/**
 * `media` is the folder of Blockly's icons and sounds (node_modules/blockly/media/, or dist/media/ beside the bundle).
 */
export function createBlocksEditor({
  element, words = "scratch", pythonLine = true, onChange = () => {}, onHistory = () => {}, convert = null, media,
  catalogue = null, helpBase = null, guess = null, layout = "wide",
}) {
  checkLayout(layout);                 // refuses a name that is not a layout, before anything is drawn
  let settings = { words, pythonLine };
  let workspace = null;
  let touch = null;                    // the parts of the layout (attach.js)
  let look = "blocks";                 // the phone layout's look (rows.js); kept when the workspace is made again
  const index = catalogue ? createCatalogue(catalogue, { helpBase }) : null;
  const guessTable = checkTable(guess);   // a table this editor does not read is ignored

  /** Works the types of objects out again, and brings the call blocks' labels up to date (after a load). */
  const refreshCalls = () => {
    if (!index) return;
    workspace.bfTypes.update();
    for (const block of workspace.getAllBlocks(false)) if (block.bfCatalogue) refreshCall(block);
    workspace.bfEditors?.update();
    touch?.list?.refresh();                       // the phone layout draws the new labels
  };

  const changed = (event) => {
    if (event.isUiEvent) return;
    onChange(generator.workspaceToCode(workspace));
    onHistory();
  };

  /** A program that was just put in is the start, not a step: there is nothing to undo, and nothing waiting to be. */
  const startHere = () => {
    workspace.clearUndo();
    onHistory();
  };

  function open(json) {
    registerBlocks({ ...settings, catalogue: index });
    element.replaceChildren();
    let frame = null;
    let scroller = null;
    let rows = null;
    if (layout === "phone") {
      ({ frame, scroller, list: rows } = makeListFrame(element));
      workspace = new Blockly.Workspace();           // the model, the undo history and the Python: nothing is drawn by Blockly
    } else {
      workspace = Blockly.inject(element, {
        toolbox: toolbox(),
        ...(media ? { media } : {}),
        renderer: "zelos",
        trashcan: true,
        zoom: { controls: true, wheel: true, startScale: 0.9 },
        move: { scrollbars: true, drag: true, wheel: true },
      });
      Blockly.config.dragRadius = 5;
      workspace.registerToolboxCategoryCallback(OWN_CATEGORY, (ws) => [...ownStaticBlocks(), ...ownBlocks(ws)]);
    }
    // the type rule (section 4): worked out again on change events, at most once per frame
    if (index) workspace.bfTypes = new TypeTracker(workspace, index, () => refreshCalls());
    // the editors of slots (section 6): a dial, a slider, a grid of colours; worked out again on change events too
    if (index && layout === "wide") workspace.bfEditors = new EditorTracker(workspace, index);     // the phone layout has sheets of its own (list.js)
    if (json) Blockly.serialization.workspaces.load(json, workspace);
    refreshCalls();
    if (layout === "wide") watchLines(workspace);        // the grey Python line under a block: the phone layout has none
    forgetOrderOnEdit(workspace);
    touch = attach(workspace, { layout, frame, scroller, rows, look, catalogue: index, guess: guessTable, onLook: (next) => { look = next; } });
    workspace.addChangeListener(changed);
    onChange(generator.workspaceToCode(workspace));
    startHere();
  }

  const close = () => {
    touch?.dispose();
    touch = null;
    workspace.dispose();
  };

  open(null);

  return {
    get workspace() {
      return workspace;
    },
    toPython: () => generator.workspaceToCode(workspace),
    /** Measures the page again: call it after the editor's element is shown or changes size. */
    resize: () => {
      if (layout === "phone") return;                 // the rows are HTML: the page measures them itself
      Blockly.svgResize(workspace);
      touch?.dock?.place();
    },
    /** The program as Blockly JSON, to keep. */
    save: () => Blockly.serialization.workspaces.save(workspace),
    /** Replaces the program with this JSON. */
    load(json) {
      Blockly.serialization.workspaces.load(json, workspace);
      refreshCalls();
      touch.column?.schedule();
      onChange(generator.workspaceToCode(workspace));
      startHere();
    },
    /** Takes back the last step (a move, an add, a delete, a value changed: one action is one step). True if there was one. */
    undo() {
      const had = workspace.getUndoStack().length > 0;
      workspace.undo(false);
      return had;
    },
    /** Does again what undo took back. True if there was something to do. */
    redo() {
      const had = workspace.getRedoStack().length > 0;
      workspace.undo(true);
      return had;
    },
    canUndo: () => workspace.getUndoStack().length > 0,
    canRedo: () => workspace.getRedoStack().length > 0,
    /**
     * Phone layout: marks the block that wrote line `line` of the Python as having an error, and keeps `message` for it (a tap on the
     * row shows it in the bar). Gives the block's id, or null when there is no such line or the layout is wide.
     */
    markError: (line, message) => touch?.list?.markError(line, message)?.id ?? null,
    clearErrors: () => touch?.list?.clearErrors(),
    /** Phone layout: how many times the rows were drawn and how long the last and the longest took, in ms; null in wide. */
    renderStats: () => touch?.list?.stats() ?? null,
    /**
     * Phone layout: how the rows are shown, "blocks" (colours and Scratch's words) or "code" (the Python line); with a name, changes it
     * (the host's own control: the list has none). Gives null in the wide layout.
     */
    look(next) {
      if (layout !== "phone") return null;
      if (next !== undefined) touch.list.look(next);
      look = touch.list.look();
      return look;
    },
    /**
     * Replaces the program with the blocks `source` becomes (Architecture section 4, "Switch to blocks"). Text that does
     * not parse leaves the blocks as they are and says which line. `tidied` counts the lines the plain style rewrote.
     */
    async fromPython(source) {
      if (!convert) return { ok: false, line: 0, message: "Python is not available on this page, so text cannot become blocks." };
      const result = await convert(source);
      if (!result.ok) return result;
      Blockly.serialization.workspaces.load(result.workspace, workspace);
      refreshCalls();
      await touch.column?.settle();       // the converter's positions give the order; the column stacks them by drawn height
      const text = generator.workspaceToCode(workspace);
      onChange(text);
      startHere();
      return { ok: true, raw: result.raw, tidied: tidiedLines(source, text) };
    },
    /**
     * The layout ("wide" or "phone"); with a name, changes it. The program is saved and loaded into a new workspace, so it
     * stays and the Python does not change. The undo history does not: it goes with the old workspace.
     */
    layout(next) {
      if (next === undefined) return layout;
      checkLayout(next);
      if (next === layout) return layout;
      const json = Blockly.serialization.workspaces.save(workspace);
      layout = next;
      close();
      open(json);
      return layout;
    },
    /** Changes what blocks show. The program is saved, the blocks are drawn again, the Python does not change. */
    settings(next) {
      if (next === undefined) return { ...settings };
      const json = Blockly.serialization.workspaces.save(workspace);
      settings = { ...settings, ...next };
      close();
      open(json);
      return { ...settings };
    },
  };
}

// The add list's guess (S-314): the blocks a learner most likely adds next stand first. A table of counts (made from sketches by
// python/blockly_fun/next_blocks.py, given to the editor as the `guess` setting) says which block followed which. This file reads the
// table, works out the context of the place a block is added to, and orders the rows. The context is worked out exactly as the Python
// side works out the context of each statement: the same strings, `bf_` left off.
//
//   parent   "<type>.<INPUT>" for a body ("count.DO", "if.ELSE"), "TOP" at the top level
//   p1, p2   the type of the one and the two statements before, in the same sequence; "^" when there is none
//
//   mode     "sketch" inside a hat or after one; "script" after a drawing statement with no hat before; else "unknown"
//   scope    the outermost hat or def the place is inside, "TOP" when it is inside none
//
// The top level is one sequence: the stacks in order of their place, each stack's chain after its head. A docstring stands outside it.
// Mode and scope go by reading order: the top sequence, each statement followed by the statements of its bodies, depth first.
//
// The table has eleven levels: L0 to L5, then M1, M3, M5 (with the mode) and S3, S5 (with the scope). The last five were added without a
// new VERSION: this file takes only the levels it knows, so an older table is read as before, and an older file reads a newer table
// by its own levels. A level the table lacks is skipped, and so is one the context has no field for.

import * as Blockly from "blockly";
import { BLOCKS, PREFIX } from "../blocks/table.js";
import { typeOf } from "../blocks/register.js";
import { belowOf, endOfSketch } from "./moves.js";

export const FORMAT = "blockly-fun next-blocks";
export const VERSION = 1;
export const WEIGHTS = { L0: 1, L1: 2, L2: 4, L3: 8, L4: 8, L5: 16, M1: 2, M3: 8, M5: 16, S3: 8, S5: 16 };

const KEYS = {
  L0: () => "",
  L1: (c) => c.parent,
  L2: (c) => c.p1,
  L3: (c) => `${c.parent}|${c.p1}`,
  L4: (c) => `${c.p1}|${c.p2}`,
  L5: (c) => `${c.parent}|${c.p1}|${c.p2}`,
  M1: (c) => `${c.mode}|${c.parent}`,
  M3: (c) => `${c.mode}|${c.parent}|${c.p1}`,
  M5: (c) => `${c.mode}|${c.parent}|${c.p1}|${c.p2}`,
  S3: (c) => `${c.scope}|${c.parent}|${c.p1}`,
  S5: (c) => `${c.scope}|${c.parent}|${c.p1}|${c.p2}`,
};
// The field a level reads besides the statements; a context without it (an older caller) skips the level.
const NEEDS = { M1: "mode", M3: "mode", M5: "mode", S3: "scope", S5: "scope" };

/** The table when it is one this editor reads, else null (a table that is not understood is left alone, never an error). */
export function checkTable(table) {
  if (!table || typeof table !== "object" || table.format !== FORMAT || table.version !== VERSION) return null;
  if (!table.counts || typeof table.counts !== "object") return null;
  return table;
}

/**
 * The rows, ordered by the table for `context` ({parent, p1, p2, mode, scope}). A row's score is, over the levels, the level's weight times the
 * share of the row's type among what followed that context there. Stable: rows with the same score keep their order, and a row the
 * table has nothing on comes after the scored ones, in the order it was given. No table, no change.
 */
export function orderRows(rows, table, context) {
  const known = checkTable(table);
  if (!known || !context) return rows;
  const weights = { ...WEIGHTS, ...(known.weights ?? {}) };
  const score = new Map();
  for (const level of Object.keys(KEYS)) {
    if (NEEDS[level] && context[NEEDS[level]] === undefined) continue;
    const row = known.counts[level]?.[KEYS[level](context)];
    if (!row) continue;
    let total = 0;
    for (const type in row) total += row[type];
    if (!total) continue;
    for (const type in row) score.set(type, (score.get(type) ?? 0) + (weights[level] * row[type]) / total);
  }
  return rows.map((row, i) => [row, i]).sort((a, b) => (score.get(b[0].type) ?? 0) - (score.get(a[0].type) ?? 0) || a[1] - b[1]).map(([row]) => row);
}

// ---- the context of a place in the live blocks --------------------------------------------------------------------------

const strip = (block) => (block.type.startsWith(PREFIX) ? block.type.slice(PREFIX.length) : block.type);
const DOCSTRING = /^\s*("""|')/;
const STATEMENT = Blockly.inputs.inputTypes.STATEMENT;
const HATS = new Set(BLOCKS.filter((b) => b.hat).map((b) => b.type));
const OWN = new Set(["def"]);
// The canvas and shape statements: drawn with no hat, they mean a script. `show` is absent: it has no block of its own (a `call` block
// would hide it). The same list as DRAWING in next_blocks.py.
const DRAWING = new Set(["canvas_size", "background", "fill", "outline", "no_outline", "no_fill", "outline_width",
  "circle", "rectangle", "line", "write", "text_size", "text_align",
  "ellipse", "dot", "draw_picture", "move_origin", "turn", "keep_style", "remember_style", "back_to_style", "opacity"]);

/** The statements of the top level in program order: the stacks by place, each head followed by its chain; a leading docstring left out. */
export function topSequence(workspace) {
  const heads = workspace.getTopBlocks(false)
    .filter((block) => !block.outputConnection && !block.isInsertionMarker())
    .map((block) => ({ block, at: block.getRelativeToSurfaceXY() }))
    .sort((a, b) => a.at.y - b.at.y || a.at.x - b.at.x)
    .map(({ block }) => block);
  const out = [];
  for (const head of heads) for (let b = head; b; b = b.getNextBlock()) out.push(b);
  if (out[0] && out[0].type === typeOf("code") && DOCSTRING.test(out[0].getFieldValue("TEXT") ?? "")) out.shift();
  return out;
}

const inside = (block, input) => ({ parent: `${strip(block)}.${input}`, p1: "^", p2: "^" });
/** The block this one hangs under in its chain, or null (Blockly's getPreviousBlock also answers the block a first statement is inside of). */
const siblingAbove = (block) => {
  const connection = block.previousConnection?.targetConnection;
  return connection && connection.getSourceBlock().nextConnection === connection ? connection.getSourceBlock() : null;
};

/** The sequence a statement stands in: its parent ("TOP" or "<type>.<INPUT>") and the statements of it in order. */
const sequence = (workspace, block) => {
  let head = block;
  for (let up = siblingAbove(head); up; up = siblingAbove(head)) head = up;
  const owner = head.getParent();
  if (!owner) return { parent: "TOP", list: topSequence(workspace) };
  const list = [];
  for (let b = head; b; b = b.getNextBlock()) list.push(b);
  return { parent: `${strip(owner)}.${owner.getInputWithBlock(head).name}`, list };
};

/** The context of a block added just after `block`. */
function after(workspace, block) {
  const { parent, list } = sequence(workspace, block);
  const at = list.indexOf(block);
  if (at < 0) return { parent, p1: "^", p2: "^" };           // the docstring: what follows it starts the program
  return { parent, p1: strip(block), p2: at ? strip(list[at - 1]) : "^" };
}

/** The context of a block added at a connection: the end of a block's chain ("after it"), or the start of a C ("inside"). */
function atConnection(workspace, connection) {
  const owner = connection.getSourceBlock();
  if (owner.nextConnection === connection) return after(workspace, owner);
  return inside(owner, connection.getParentInput().name);
}

/**
 * The statements before a place, in reading order. `target` is the connection the block lands on: the marker stands where it is (before
 * the body for a C's connection, after the bodies for a next connection). With none, the place is after everything. A connection the
 * order does not reach (after a docstring) is before everything.
 */
function statementsBefore(workspace, target) {
  const before = [];
  let reached = false;
  const walk = (block) => {
    if (!reached) before.push(strip(block));
    for (const input of block.inputList) {
      if (input.type !== STATEMENT || !input.connection) continue;
      if (input.connection === target) reached = true;
      for (let b = input.connection.targetBlock(); b; b = b.getNextBlock()) walk(b);
    }
    if (block.nextConnection && block.nextConnection === target) reached = true;
  };
  for (const block of topSequence(workspace)) walk(block);
  return target && !reached ? [] : before;
}

/** The mode and the scope of a place: `surround` is the blocks the place is inside, the nearest first. */
function modeAndScope(before, surround) {
  const types = surround.map(strip);
  const scope = types.findLast((type) => HATS.has(type) || OWN.has(type)) ?? "TOP";
  if (types.some((type) => HATS.has(type)) || before.some((type) => HATS.has(type))) return { mode: "sketch", scope };
  return { mode: before.some((type) => DRAWING.has(type)) ? "script" : "unknown", scope };
}

/** The blocks the place is inside, the nearest first: for "after X", those X is inside; for "inside owner", the owner and those it is inside. */
function surroundOf(connection) {
  const out = [];
  const owner = connection.getSourceBlock();
  for (let b = owner.nextConnection === connection ? owner.getSurroundParent() : owner; b; b = b.getSurroundParent()) out.push(b);
  return out;
}

/**
 * The context of the place the add list is opened for, `where` as list.js has it: {kind: "below", block}, {kind: "inside", conn} or
 * {kind: "end"}. It follows where the block will land: "end" is the end of the "every frame" block's C (else the first hat's), and
 * with no hat the end of the top level.
 */
export function contextAt(workspace, where) {
  const connection = where.kind === "inside" ? where.conn : where.kind === "below" ? belowOf(where.block) : endOfSketch(workspace);
  if (connection) {
    return { ...atConnection(workspace, connection), ...modeAndScope(statementsBefore(workspace, connection), surroundOf(connection)) };
  }
  const list = topSequence(workspace);
  const [p1, p2] = [list.at(-1), list.at(-2)];
  return { parent: "TOP", p1: p1 ? strip(p1) : "^", p2: p2 ? strip(p2) : "^", ...modeAndScope(statementsBefore(workspace, null), []) };
}

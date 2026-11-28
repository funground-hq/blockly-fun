// The add list's guess (S-314): the blocks a learner most likely adds next stand first. A table of counts (made from sketches by
// python/blockly_fun/next_blocks.py, given to the editor as the `guess` setting) says which block followed which. This file reads the
// table, works out the context of the place a block is added to, and orders the rows. The context is worked out exactly as the Python
// side works out the context of each statement: the same strings, `bf_` left off.
//
//   parent   "<type>.<INPUT>" for a body ("count.DO", "if.ELSE"), "TOP" at the top level
//   p1, p2   the type of the one and the two statements before, in the same sequence; "^" when there is none
//
// The top level is one sequence: the stacks in order of their place, each stack's chain after its head. A docstring stands outside it.

import { PREFIX } from "../blocks/table.js";
import { typeOf } from "../blocks/register.js";
import { belowOf, endOfSketch } from "./moves.js";

export const FORMAT = "blockly-fun next-blocks";
export const VERSION = 1;
export const WEIGHTS = { L0: 1, L1: 2, L2: 4, L3: 8, L4: 8, L5: 16 };

const KEYS = {
  L0: () => "",
  L1: (c) => c.parent,
  L2: (c) => c.p1,
  L3: (c) => `${c.parent}|${c.p1}`,
  L4: (c) => `${c.p1}|${c.p2}`,
  L5: (c) => `${c.parent}|${c.p1}|${c.p2}`,
};

/** The table when it is one this editor reads, else null (a table that is not understood is left alone, never an error). */
export function checkTable(table) {
  if (!table || typeof table !== "object" || table.format !== FORMAT || table.version !== VERSION) return null;
  if (!table.counts || typeof table.counts !== "object") return null;
  return table;
}

/**
 * The rows, ordered by the table for `context` ({parent, p1, p2}). A row's score is, over the levels, the level's weight times the
 * share of the row's type among what followed that context there. Stable: rows with the same score keep their order, and a row the
 * table has nothing on comes after the scored ones, in the order it was given. No table, no change.
 */
export function orderRows(rows, table, context) {
  const known = checkTable(table);
  if (!known || !context) return rows;
  const weights = { ...WEIGHTS, ...(known.weights ?? {}) };
  const score = new Map();
  for (const level of Object.keys(KEYS)) {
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
 * The context of the place the add list is opened for, `where` as list.js has it: {kind: "below", block}, {kind: "inside", conn} or
 * {kind: "end"}. It follows where the block will land: "end" is the end of the "every frame" block's C (else the first hat's), and
 * with no hat the end of the top level.
 */
export function contextAt(workspace, where) {
  const connection = where.kind === "inside" ? where.conn : where.kind === "below" ? belowOf(where.block) : endOfSketch(workspace);
  if (connection) return atConnection(workspace, connection);
  const list = topSequence(workspace);
  const [p1, p2] = [list.at(-1), list.at(-2)];
  return { parent: "TOP", p1: p1 ? strip(p1) : "^", p2: p2 ? strip(p2) : "^" };
}

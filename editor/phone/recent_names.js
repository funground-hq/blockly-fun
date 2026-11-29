// What the sketch used last before a slot (S-314): the variables and sketch values the slot sheet puts first. The walk is the order the
// program runs in as the Python is read: the top stacks by their place, then each statement, its value inputs and bodies (in the order
// the block has them), then the statement after it. A name is noted when it is read (a `variable` or `sketch_value` block) or, in a
// statement, when it is set or looped over (set, change, subtract, count, count by, for each: before the statement's own inputs).
// No page: it reads Blockly blocks and gives plain keys, "v:<name>" for a variable and "s:<name>" for a sketch value, nearest first.

import * as Blockly from "blockly";
import { typeOf } from "../blocks/register.js";
import { topStacks } from "./variables.js";

const STATEMENT = Blockly.inputs.inputTypes.STATEMENT;

/** A variable block that is a module (`f` in f.circle, `math`, ...) is the receiver of a call, never a name a learner picks. */
export const MODULE_NAMES = new Set(["f", "math", "random", "time", "sound", "ml", "camera", "sangeet"]);

export const RECENT_NAMES_MAX = 8;

const NAMING = ["set", "change", "subtract", "count", "count_by", "for_each"].map(typeOf);

/**
 * The keys used before `stop`, nearest first, each once, at most `max`. `stop` is `{block}` (a value block in a slot, or a statement
 * whose name is being chosen: stops just before it) or `{input}` (an empty value input: stops just before it).
 */
export function recentBefore(workspace, stop, max = RECENT_NAMES_MAX) {
  const recent = [];
  const note = (key) => {
    const i = recent.indexOf(key);
    if (i >= 0) recent.splice(i, 1);
    recent.unshift(key);
  };

  const walkValue = (block) => {
    if (!block) return false;
    if (block === stop.block) return true;
    if (block.type === typeOf("variable")) {
      const name = block.getFieldValue("VAR");
      if (!MODULE_NAMES.has(name)) note(`v:${name}`);
    } else if (block.type === typeOf("sketch_value")) note(`s:${block.getFieldValue("WHAT")}`);
    return walkInputs(block);
  };

  const walkInputs = (block) => {
    for (const input of block.inputList) {
      if (input === stop.input) return true;
      const target = input.connection?.targetBlock();
      if (input.type === STATEMENT ? walkStack(target) : walkValue(target)) return true;
    }
    return false;
  };

  const walkStack = (first) => {
    for (let block = first; block; block = block.getNextBlock()) {
      if (block === stop.block) return true;
      if (NAMING.includes(block.type)) note(`v:${block.getFieldValue("VAR")}`);
      if (walkInputs(block)) return true;
    }
    return false;
  };

  for (const { block } of topStacks(workspace)) if (walkStack(block)) break;
  return recent.slice(0, max);
}

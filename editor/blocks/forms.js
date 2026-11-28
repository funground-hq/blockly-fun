// One block, more than one Python form (BF-17). A row of table.js has its own shape (its scratch/python/line: the first form)
// and may list `forms` (further shapes) or `options` (keyword arguments the call may add). This file reads those, so the
// block (register.js), the generator, the gear on the phone and the menu on the desktop all agree on what a shape is.
//
// A block's state: {form: id} for a form other than the first (none for the first), {options: [kw, ...]} for the keywords
// a call has, in the order they are written (none when it has none).

import { BY_TYPE, DEFAULTS, FORM_DEFAULTS, PREFIX } from "./table.js";

/** The names of the value slots in a template, in order: "f.fill({R}, {G}, {B})" gives R G B. */
export const slotsIn = (template) => [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
/** The names of the fields in a template, in order. */
export const fieldsIn = (template) => [...template.matchAll(/\[(\w+)\]/g)].map((m) => m[1]);

export const hasShapes = (def) => !!(def.forms || def.options);

/** The def of a block of the editor (bf_fill), by the block. */
export const defOf = (block) => BY_TYPE[block.type.slice(PREFIX.length)];

/** The form a state names: the row itself for the first form (no `form`), else the entry of `forms`. */
export function formOf(def, state) {
  return (state?.form && def.forms?.find((f) => f.id === state.form)) || def;
}

/** The options a state has, as table entries, in the order written. */
export function optionsOf(def, state) {
  return (state?.options ?? []).map((kw) => def.options.find((o) => o.kw === kw)).filter(Boolean);
}

/** The label of a shape in the words asked for ("scratch" | "python"), with the options' words added after it. */
export function wordsOf(def, state, words) {
  const form = formOf(def, state);
  let text = form[words];
  const options = optionsOf(def, state);
  if (!options.length) return text;
  if (words === "scratch") return [text, ...options.map((o) => o.scratch)].join(" ");
  // in Python: before the closing bracket, `, kw={SLOT}`
  return text.replace(/\)$/, "") + options.map((o) => `, ${o.kw}={${o.slot}}`).join("") + ")";
}

/** The Python line template under a block (a grey line): the form's own, options not counted (the generator gives the real one). */
export const lineOf = (def, state) => formOf(def, state).line;

/** Every value slot of the shape a state gives, in order. */
export function slotsOfShape(def, state) {
  return [...slotsIn(formOf(def, state).python), ...optionsOf(def, state).map((o) => o.slot)];
}

/** Every field the shape a state gives has, in order (a form may add a dropdown). */
export const fieldsOfShape = (def, state) => fieldsIn(formOf(def, state).python);

/** What a slot holds when it is new: from the form or option that adds it, else from the toolbox's values. */
export function startOf(def, state, slot) {
  const added = [state?.form, ...(state?.options ?? [])];
  for (const id of added) {
    const spec = FORM_DEFAULTS[def.type]?.[id]?.[slot];
    if (spec) return spec;
  }
  return DEFAULTS[def.type]?.[slot];
}

/** Whether an input holds nothing the learner made: no block, a blank shadow, or the shadow the slot started with. */
export function isUntouched(input, start) {
  const target = input?.connection?.targetBlock();
  if (!target) return true;
  if (!target.isShadow()) return false;
  if (target.type === PREFIX + "number") {
    const value = String(target.getFieldValue("NUM"));
    return ["", "0"].includes(value) || (start?.number !== undefined && value === String(start.number));
  }
  if (target.type === PREFIX + "text") {
    const value = target.getFieldValue("TEXT");
    return value === "" || (start?.text !== undefined && value === start.text);
  }
  return false;
}

/** Whether a field holds the value it starts with (a dropdown the learner has not touched). */
const isStartField = (def, name, block) => block.getFieldValue(name) === def.fields[name].default;

/** The state a block with this id of form would have: none (null) for the first form. */
const stateOfForm = (id) => (id === null ? null : { form: id });

/**
 * What the block can be changed to now: [{id, label, menu, enabled, state}]; `menu` is the words of the desktop context menu, one entry for each other form, or for each option
 * (to add or take away). A change that drops a slot is enabled only if every slot it drops is untouched, so it never
 * loses work. `state` is what the block's bfState becomes.
 */
export function shapeChoices(block) {
  const def = defOf(block);
  if (!def || !hasShapes(def)) return [];
  const state = block.bfState ?? null;
  const droppable = (from, to) => {
    const kept = new Set(slotsOfShape(def, to));
    const slotsGone = slotsOfShape(def, from).filter((slot) => !kept.has(slot));
    const fieldsKept = new Set(fieldsOfShape(def, to));
    const fieldsGone = fieldsOfShape(def, from).filter((name) => !fieldsKept.has(name));
    return slotsGone.every((slot) => isUntouched(block.getInput(slot), startOf(def, from, slot)))
      && fieldsGone.every((name) => isStartField(def, name, block));
  };
  const choices = [];
  if (def.forms) {
    const now = state?.form ?? null;
    for (const form of [{ id: null, label: def.formLabel }, ...def.forms]) {
      if (form.id === now) continue;
      const next = stateOfForm(form.id);
      choices.push({ id: `form-${form.id ?? "first"}`, label: form.label, menu: `Use ${form.label}`, enabled: droppable(state, next), state: next });
    }
  }
  if (def.options) {
    const have = state?.options ?? [];
    for (const option of def.options) {
      const word = option.scratch.replace(/\s*\{\w+\}$/, "");
      if (have.includes(option.kw)) {
        const left = have.filter((kw) => kw !== option.kw);
        const next = left.length ? { options: left } : null;
        choices.push({ id: `remove-${option.kw}`, label: `− ${word}`, menu: `Take away the ${word}`, enabled: droppable(state, next), state: next });
      } else {
        choices.push({ id: `add-${option.kw}`, label: `+ ${word}`, menu: `Add the ${word}`, enabled: true, state: { options: [...have, option.kw] } });
      }
    }
  }
  return choices;
}

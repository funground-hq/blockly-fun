"""The next-block table (BF S-314): which block a learner adds after which, counted over sketches.

A *statement event* is a statement standing in a program: its type, where it stands (`parent`: `"<type>.<INPUT>"` for a
body, `"TOP"` at the top level) and the one and two statements before it in the same sequence (`"^"` when there is none).
Each event also has a `mode` and a `scope`, both by reading order (the top sequence, each statement followed by its
bodies): `mode` is "sketch" inside a hat or after one, "script" after a drawing statement with no hat, else "unknown";
`scope` is the outermost hat or `def` the statement stands in, else "TOP".
The table counts, at eleven levels of context, which type follows: L0 to L5, M1, M3, M5 (with the mode) and S3, S5 (with
the scope). The five were added without a new VERSION: a reader takes only the levels it knows and skips a level the
table lacks. The phone's add list orders its rows by the table
(editor/phone/guess.js reads the table and works out the same context from the live blocks: the two must agree).

    python -m blockly_fun.next_blocks OUT.json FILE_OR_DIR...

The top level is one sequence: the stacks in order of `y`, each stack's chain after its head. A leading docstring block
(a `code` block that starts with a triple quote or a quote) is left out. Statements inside an `if` are in the bodies
`DO0`, `DO1` ... and `ELSE`.
"""

import json
import re
import sys
from collections import Counter
from collections.abc import Iterable
from pathlib import Path

from .to_blocks import PREFIX, convert

FORMAT = "blockly-fun next-blocks"
VERSION = 1
WEIGHTS = {"L0": 1, "L1": 2, "L2": 4, "L3": 8, "L4": 8, "L5": 16, "M1": 2, "M3": 8, "M5": 16, "S3": 8, "S5": 16}

# Hats (`hat: true` in editor/blocks/table.js) and the own stack (`def`).
HATS = frozenset({"sketch_start", "sketch_frame", "key_pressed", "mouse_pressed"})
OWN = frozenset({"def"})
# The canvas and shape statements: drawn with no hat, they mean a script. `show` is absent: it has no block of its own
# (a `call` block would hide it).
DRAWING = frozenset({"canvas_size", "background", "fill", "outline", "no_outline", "no_fill", "outline_width",
                     "circle", "rectangle", "line", "write", "text_size", "text_align",
                     "ellipse", "dot", "draw_picture", "move_origin", "turn", "keep_style", "remember_style", "back_to_style", "opacity"})

# The statement inputs of each block that has bodies (the `body` lists of editor/blocks/table.js; a test keeps the two
# the same). An `if` has DO0, DO1 ... and ELSE (see `body_inputs`).
BODIES = {
    "repeat": ("DO",), "count": ("DO",), "count_by": ("DO",), "for_each": ("DO",), "forever": ("DO",),
    "while": ("DO",), "until": ("DO",), "def": ("DO",), "keep_style": ("DO",),
    "sketch_start": ("DO",), "sketch_frame": ("DO",), "key_pressed": ("DO",), "mouse_pressed": ("DO",),
}
_IF_BODY = re.compile(r"DO\d+|ELSE")
_DOCSTRING = re.compile(r'\s*("""|\')')


def strip(block_type: str) -> str:
    return block_type[len(PREFIX):] if block_type.startswith(PREFIX) else block_type


def body_inputs(kind: str, block: dict) -> list[str]:
    """The names of the block's inputs that hold statements, in the block's own order."""
    if kind == "if":
        return [name for name in block.get("inputs", {}) if _IF_BODY.fullmatch(name)]
    return [name for name in block.get("inputs", {}) if name in BODIES.get(kind, ())]


def _event(kind: str, parent: str, p1: str, p2: str) -> dict:
    return {"type": kind, "parent": parent, "p1": p1, "p2": p2}


class _Reading:
    """What the reading order has met so far: a hat, a drawing statement outside every hat."""

    def __init__(self) -> None:
        self.hat = False
        self.draw = False

    def event(self, kind: str, parent: str, p1: str, p2: str, scope: str, in_hat: bool) -> dict:
        if in_hat or self.hat:
            mode = "sketch"
        else:
            mode = "script" if self.draw else "unknown"
        if kind in HATS:
            self.hat = True
        if kind in DRAWING and not self.hat and not in_hat:
            self.draw = True
        return {**_event(kind, parent, p1, p2), "mode": mode, "scope": scope}


def _stack(first: dict | None, parent: str, scope: str, in_hat: bool, reading: _Reading, out: list[dict]) -> None:
    p1 = p2 = "^"
    block = first
    while block:
        kind = strip(block["type"])
        out.append(reading.event(kind, parent, p1, p2, scope, in_hat))
        _bodies(block, kind, scope, in_hat, reading, out)
        p2, p1 = p1, kind
        block = block.get("next", {}).get("block")


def _bodies(block: dict, kind: str, scope: str, in_hat: bool, reading: _Reading, out: list[dict]) -> None:
    inner = scope if scope != "TOP" else (kind if kind in HATS | OWN else "TOP")   # the outermost hat or def
    for name in body_inputs(kind, block):
        _stack(block["inputs"][name].get("block"), f"{kind}.{name}", inner, in_hat or kind in HATS, reading, out)


def top_sequence(workspace: dict) -> list[dict]:
    """The top level's statements in program order: stacks by `y`, each head followed by its chain."""
    heads = sorted(workspace["blocks"]["blocks"], key=lambda b: b.get("y", 0))
    sequence = []
    for head in heads:
        block = head
        while block:
            sequence.append(block)
            block = block.get("next", {}).get("block")
    if sequence and sequence[0]["type"] == PREFIX + "code" and _DOCSTRING.match(sequence[0].get("fields", {}).get("TEXT", "")):
        sequence = sequence[1:]
    return sequence


def statement_events(workspace: dict) -> list[dict]:
    """Every statement of a workspace (Blockly's JSON), as an event, the top level first in program order, each statement
    followed by what is inside it."""
    out: list[dict] = []
    reading = _Reading()
    p1 = p2 = "^"
    for block in top_sequence(workspace):
        kind = strip(block["type"])
        out.append(reading.event(kind, "TOP", p1, p2, "TOP", False))
        _bodies(block, kind, "TOP", False, reading, out)
        p2, p1 = p1, kind
    return out


_LEVELS = {
    "L0": lambda e: "",
    "L1": lambda e: e["parent"],
    "L2": lambda e: e["p1"],
    "L3": lambda e: f"{e['parent']}|{e['p1']}",
    "L4": lambda e: f"{e['p1']}|{e['p2']}",
    "L5": lambda e: f"{e['parent']}|{e['p1']}|{e['p2']}",
    "M1": lambda e: f"{e['mode']}|{e['parent']}",
    "M3": lambda e: f"{e['mode']}|{e['parent']}|{e['p1']}",
    "M5": lambda e: f"{e['mode']}|{e['parent']}|{e['p1']}|{e['p2']}",
    "S3": lambda e: f"{e['scope']}|{e['parent']}|{e['p1']}",
    "S5": lambda e: f"{e['scope']}|{e['parent']}|{e['p1']}|{e['p2']}",
}


def build_table(workspaces: Iterable[dict], min_count: int = 2) -> dict:
    """Counts of what follows each context, at every level of `_LEVELS`. Counts below `min_count` are dropped (L0 keeps all)."""
    counts: dict[str, dict[str, Counter]] = {level: {} for level in _LEVELS}
    for workspace in workspaces:
        for event in statement_events(workspace):
            for level, key_of in _LEVELS.items():
                counts[level].setdefault(key_of(event), Counter())[event["type"]] += 1
    table: dict[str, dict] = {}
    for level, rows in counts.items():
        kept = {}
        for key in sorted(rows):
            row = {kind: n for kind, n in sorted(rows[key].items()) if level == "L0" or n >= min_count}
            if row:
                kept[key] = row
        table[level] = kept
    return {"format": FORMAT, "version": VERSION, "weights": dict(WEIGHTS), "counts": table}


def _sources(paths: Iterable[str]) -> list[Path]:
    files: list[Path] = []
    for path in map(Path, paths):
        files.extend(sorted(path.rglob("*.py")) if path.is_dir() else [path])
    return files


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        print("usage: python -m blockly_fun.next_blocks OUT.json FILE_OR_DIR...", file=sys.stderr)
        return 2
    workspaces, failed = [], 0
    for file in _sources(argv[1:]):
        try:
            answer = convert(file.read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError):
            answer = {"ok": False}
        if answer["ok"]:
            workspaces.append(answer["workspace"])
        else:   # a sketch the converter cannot read has no blocks to count
            failed += 1
    table = build_table(workspaces)
    Path(argv[0]).write_text(json.dumps(table, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    print(f"{len(workspaces)} sketches converted, {failed} skipped; wrote {argv[0]}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

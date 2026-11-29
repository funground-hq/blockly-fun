"""next_blocks: the events of a program and the table of counts (the page's side is tests/phone_guess.test.js)."""

import importlib.util
import json
import re
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from blockly_fun import next_blocks, to_blocks  # noqa: E402
from blockly_fun.next_blocks import BODIES, build_table, statement_events  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]

PROGRAM = '''"""A title."""
import funground as f

size = 10
speed = 2


def spin(n):
    for i in range(n):
        f.circle(i, i, size)
        if i > 3:
            f.text("a", 0, 0)
        else:
            f.text("b", 0, 0)


def setup():
    f.size(400, 400)


def draw():
    spin(5)
    f.circle(1, 2, 3)


f.run()
'''


def events(source):
    return [(e["type"], e["parent"], e["p1"], e["p2"]) for e in statement_events(to_blocks(source))]


def test_events_of_a_small_program():
    assert events(PROGRAM) == [
        ("set", "TOP", "^", "^"), ("set", "TOP", "set", "^"),                  # one stack, two statements
        ("def", "TOP", "set", "set"), ("count", "def.DO", "^", "^"),
        ("circle", "count.DO", "^", "^"), ("if", "count.DO", "circle", "^"),
        ("write", "if.DO0", "^", "^"), ("write", "if.ELSE", "^", "^"),
        ("sketch_start", "TOP", "def", "set"), ("canvas_size", "sketch_start.DO", "^", "^"),
        ("sketch_frame", "TOP", "sketch_start", "def"),
        ("own_call", "sketch_frame.DO", "^", "^"), ("circle", "sketch_frame.DO", "own_call", "^"),
    ]


def test_a_docstring_is_left_out_and_the_stacks_go_by_y():
    workspace = {"blocks": {"blocks": [
        {"type": "bf_set", "y": 50, "next": {"block": {"type": "bf_change"}}},
        {"type": "bf_code", "y": 0, "fields": {"TEXT": '"""Title."""'}},
        {"type": "bf_say", "y": 90},
    ]}}
    assert [(e["type"], e["p1"], e["p2"]) for e in statement_events(workspace)] == [
        ("set", "^", "^"), ("change", "set", "^"), ("say", "change", "set")]


def test_min_count_prunes_every_level_but_the_first():
    a = {"blocks": {"blocks": [{"type": "bf_set", "y": 0, "next": {"block": {"type": "bf_say"}}}]}}
    b = {"blocks": {"blocks": [{"type": "bf_set", "y": 0, "next": {"block": {"type": "bf_change"}}}]}}
    table = build_table([a, b, b], min_count=2)
    assert table["counts"]["L0"][""] == {"change": 2, "say": 1, "set": 3}
    assert table["counts"]["L2"] == {"^": {"set": 3}, "set": {"change": 2}}
    assert table["counts"]["L1"]["TOP"] == {"change": 2, "set": 3}
    assert build_table([a, b, b], min_count=1)["counts"]["L2"]["set"] == {"change": 2, "say": 1}
    assert table["format"] == "blockly-fun next-blocks" and table["version"] == 1
    assert table["weights"] == {"L0": 1, "L1": 2, "L2": 4, "L3": 8, "L4": 8, "L5": 16, "M1": 2, "M3": 8, "M5": 16, "S3": 8, "S5": 16}
    assert list(table["counts"]) == list(table["weights"])


def test_the_table_is_the_same_every_time():
    spaces = [to_blocks(PROGRAM), to_blocks(PROGRAM)]
    one = json.dumps(build_table(spaces), separators=(",", ":"))
    two = json.dumps(build_table(list(reversed(spaces))), separators=(",", ":"))
    assert one == two
    counts = json.loads(one)["counts"]
    for rows in counts.values():
        assert list(rows) == sorted(rows)
        for row in rows.values():
            assert list(row) == sorted(row)


def test_the_command_writes_a_table_and_counts_what_it_could_not_read(tmp_path):
    (tmp_path / "sub").mkdir()
    (tmp_path / "a.py").write_text(PROGRAM, encoding="utf-8")
    (tmp_path / "sub" / "b.py").write_text(PROGRAM, encoding="utf-8")
    (tmp_path / "bad.py").write_text("def (:\n", encoding="utf-8")
    out = tmp_path / "out.json"
    run = subprocess.run([sys.executable, "-m", "blockly_fun.next_blocks", str(out), str(tmp_path)],
                         cwd=ROOT / "python", capture_output=True, text=True, check=True)
    assert "2 sketches converted, 1 skipped" in run.stdout
    text = out.read_text(encoding="utf-8")
    assert ", " not in text and '": ' not in text   # compact
    table = json.loads(text)
    assert table["counts"]["L0"][""]["set"] == 4
    assert table == build_table([to_blocks(PROGRAM)] * 2)


def test_the_body_inputs_are_the_ones_of_the_blocks_table():
    """editor/blocks/table.js is the one table of blocks; its `body` lists are what BODIES repeats."""
    text = (ROOT / "editor" / "blocks" / "table.js").read_text(encoding="utf-8")
    found = {}
    for match in re.finditer(r'type: "(\w+)",[^\n]*?body: \[([^\]]*)\]', text):
        found[match.group(1)] = tuple(re.findall(r'"(\w+)"', match.group(2)))
    assert found == BODIES
    assert next_blocks.body_inputs("if", {"inputs": {"IF0": {}, "DO0": {}, "DO1": {}, "ELSE": {}}}) == ["DO0", "DO1", "ELSE"]


def block(kind, *, body=None, nxt=None, y=0):
    """A converted block, for the cases below: `body` is the first block of its DO, `nxt` the block after it."""
    out = {"type": "bf_" + kind, "y": y}
    if body is not None:
        out["inputs"] = {"DO": {"block": body}}
    if nxt is not None:
        out["next"] = {"block": nxt}
    return out


def chain(*kinds):
    """Blocks in one chain, by type."""
    first = None
    for kind in reversed(kinds):
        first = block(kind, nxt=first)
    return first


def space(*stacks):
    return {"blocks": {"blocks": [{**stack, "y": i * 100} for i, stack in enumerate(stacks)]}}


def mode_scope(workspace):
    return [(e["type"], e["mode"], e["scope"]) for e in statement_events(workspace)]


def test_mode_is_unknown_script_or_sketch():
    assert mode_scope(space(chain("set", "circle", "say", "line"))) == [
        ("set", "unknown", "TOP"), ("circle", "unknown", "TOP"), ("say", "script", "TOP"), ("line", "script", "TOP")]
    # a drawing statement is not what makes it a script when it is inside a hat; a hat before makes everything after a sketch
    hat = block("sketch_frame", body=chain("circle", "say"), nxt=block("circle"))
    assert mode_scope(space(block("set", nxt=hat))) == [
        ("set", "unknown", "TOP"), ("sketch_frame", "unknown", "TOP"),
        ("circle", "sketch", "sketch_frame"), ("say", "sketch", "sketch_frame"), ("circle", "sketch", "TOP")]
    # the reading order, not the stack, says what is before: a stack that stands later by y
    assert mode_scope(space(block("sketch_start", body=chain("canvas_size")), chain("circle"))) == [
        ("sketch_start", "unknown", "TOP"), ("canvas_size", "sketch", "sketch_start"), ("circle", "sketch", "TOP")]
    # show is not drawing (it has no block), and a draw before the hat makes the hat's own mode a script
    assert mode_scope(space(chain("circle"), block("sketch_frame"))) == [("circle", "unknown", "TOP"), ("sketch_frame", "script", "TOP")]


def test_scope_is_the_outermost_hat_or_def():
    inner_repeat = block("repeat", body=chain("circle"))
    assert mode_scope(space(block("sketch_frame", body=block("repeat", body=chain("set"), nxt=block("if", nxt=None) | {"inputs": {"DO0": {"block": inner_repeat}}})))) == [
        ("sketch_frame", "unknown", "TOP"), ("repeat", "sketch", "sketch_frame"), ("set", "sketch", "sketch_frame"),
        ("if", "sketch", "sketch_frame"), ("repeat", "sketch", "sketch_frame"), ("circle", "sketch", "sketch_frame")]
    assert mode_scope(space(block("def", body=block("repeat", body=chain("set"))))) == [
        ("def", "unknown", "TOP"), ("repeat", "unknown", "def"), ("set", "unknown", "def")]
    # a repeat at the top level is in no scope
    assert [s for _, _, s in mode_scope(space(block("repeat", body=chain("set", "say"))))] == ["TOP", "TOP", "TOP"]


def test_the_table_has_the_mode_and_scope_levels():
    program = space(block("sketch_frame", body=chain("circle", "say")))
    table = build_table([program, program], min_count=2)
    assert table["counts"]["M1"]["sketch|sketch_frame.DO"] == {"circle": 2, "say": 2}
    assert table["counts"]["M3"]["sketch|sketch_frame.DO|circle"] == {"say": 2}
    assert table["counts"]["M5"]["sketch|sketch_frame.DO|circle|^"] == {"say": 2}
    assert table["counts"]["S3"]["sketch_frame|sketch_frame.DO|^"] == {"circle": 2}
    assert table["counts"]["S5"]["sketch_frame|sketch_frame.DO|circle|^"] == {"say": 2}
    assert build_table([program], min_count=2)["counts"]["M1"] == {}


def test_events_agree_with_the_s359_reference():
    """The spike's with_context is the reference for mode and scope; this runs when the records folder is next to the repository."""
    path = ROOT.parent / "lekhagar" / "funground" / "spikes" / "28_next_guess" / "s359_context" / "events_359.py"
    if not path.is_file():
        pytest.skip("the S-359 spike is not here")
    spec = importlib.util.spec_from_file_location("events_359", path)
    reference = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(reference)
    programs = json.loads((ROOT / "tests" / "fixtures" / "next_blocks" / "programs.json").read_text(encoding="utf-8"))
    assert programs
    for name, program in programs.items():
        got = [(e["type"], e["parent"], e["p1"], e["p2"], e["mode"], e["scope"]) for e in statement_events(program["workspace"])]
        want = [(e["type"], e["parent"], e["p1"], e["p2"], e["mode"], e["scope"]) for e in reference.with_context(program["workspace"])]
        assert got == want, name

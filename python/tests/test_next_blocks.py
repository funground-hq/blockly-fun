"""next_blocks: the events of a program and the table of counts (the page's side is tests/phone_guess.test.js)."""

import json
import re
import subprocess
import sys
from pathlib import Path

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
    assert table["weights"] == {"L0": 1, "L1": 2, "L2": 4, "L3": 8, "L4": 8, "L5": 16}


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

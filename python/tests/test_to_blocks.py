"""to_blocks: the blocks a piece of Python becomes (the JSON side; tests/roundtrip.test.js checks the text side)."""

import sys
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from blockly_fun import SourceError, convert, count_code_blocks, is_name, to_blocks  # noqa: E402


def tops(source):
    return to_blocks(source)["blocks"]["blocks"]


def first(source):
    return tops(source)[0]


def chain(block):
    while block:
        yield block
        block = block.get("next", {}).get("block")


def kinds(source):
    return [b["type"][3:] for top in tops(source) for b in chain(top)]


def slot(block, name):
    value = block["inputs"][name]
    return value.get("block") or value.get("shadow")


# -- values --------------------------------------------------------------------------------------------------------

def test_literals_in_slots_are_shadows_and_others_blocks():
    block = first("x = 3\n")
    assert block["inputs"]["VALUE"] == {"shadow": {"type": "bf_number", "fields": {"NUM": "3"}}}
    block = first("x = y\n")
    assert block["inputs"]["VALUE"] == {"block": {"type": "bf_variable", "fields": {"VAR": "y"}}}


def test_numbers_keep_their_text_and_odd_ones_are_python_code():
    assert slot(first("x = 1.50\n"), "VALUE")["fields"]["NUM"] == "1.50"
    assert slot(first("x = -5\n"), "VALUE") == {"type": "bf_number", "fields": {"NUM": "-5"}}
    assert slot(first("x = -y\n"), "VALUE")["type"] == "bf_negate"
    hexa = slot(first("x = 0xff\n"), "VALUE")
    assert hexa["type"] == "bf_code_value" and hexa["fields"]["TEXT"] == "0xff"


def test_none_is_an_empty_slot_except_where_empty_means_something_else():
    assert "inputs" not in first("x = None\n")
    assert "inputs" not in first("def f():\n    return\n")["inputs"]["DO"]["block"]
    returned = first("def f():\n    return None\n")["inputs"]["DO"]["block"]
    assert slot(returned, "VALUE")["fields"]["TEXT"] == "None"


def test_code_values_say_how_tightly_they_bind():
    def order(expression):
        return slot(first(f"x = {expression}\n"), "VALUE")["extraState"]["order"]

    assert order("a[1:2]") == "CALL"
    assert order("a if b else c") == "CONDITIONAL"
    assert order("a | b") == "BITWISE_OR"
    assert order("a is None") == "RELATIONAL"
    assert order("1, 2") == "LOWEST"
    assert order("(1, 2)") == "ATOMIC"
    assert order('f"{a}"') == "ATOMIC"
    assert order("lambda: 1") == "LOWEST"


def test_and_or_chains_lean_left():
    block = slot(first("x = a and b and c\n"), "VALUE")
    assert block["type"] == "bf_logic"
    assert slot(block, "A")["type"] == "bf_logic"
    assert slot(block, "B")["fields"]["VAR"] == "c"


def test_named_blocks_win_over_general_calls():
    assert slot(first("x = round(y)\n"), "VALUE")["type"] == "bf_round"
    assert slot(first("x = round(y, 2)\n"), "VALUE")["type"] == "bf_call_value"
    assert slot(first("x = len(y)\n"), "VALUE")["type"] == "bf_length"
    assert slot(first("x = input()\n"), "VALUE") == {"type": "bf_ask"}


def test_a_call_of_the_programs_own_function_is_its_own_block():
    source = "def greet(name):\n    print(name)\n\ngreet(\"Mia\")\nx = greet(\"Jo\")\ngreet(name=\"Al\")\n"
    statements = list(chain(tops(source)[1]))
    assert statements[0]["type"] == "bf_own_call"
    assert statements[0]["fields"] == {"NAME": "greet"} and statements[0]["extraState"]["args"] == 1
    assert slot(statements[1], "VALUE")["type"] == "bf_own_call_value"
    assert statements[2]["type"] == "bf_call"  # with a keyword: the general block


def test_general_calls_keep_keyword_arguments():
    block = first('print("a", end="")\n')
    assert block["type"] == "bf_call"
    assert block["extraState"] == {"args": ["p", "k"]}
    assert block["fields"] == {"NAME": "print", "KW1": "end"}


def test_awkward_calls_are_python_code():
    assert first("print(*items)\n")["type"] == "bf_code"
    assert slot(first("x = sum(n for n in y)\n"), "VALUE")["type"] == "bf_code_value"


# -- statements ----------------------------------------------------------------------------------------------------

def test_range_loops():
    assert first("for _ in range(3):\n    pass\n")["type"] == "bf_repeat"
    count = first("for i in range(5):\n    pass\n")
    assert count["type"] == "bf_count" and "A" not in count["inputs"]
    assert first("for i in range(1, 5):\n    pass\n")["type"] == "bf_count"
    assert first("for i in range(1, 5, 2):\n    pass\n")["type"] == "bf_count_by"
    assert first("for x in things:\n    pass\n")["type"] == "bf_for_each"
    assert first("for a, b in pairs:\n    pass\n")["type"] == "bf_code"


def test_while_forms():
    assert first("while True:\n    pass\n")["type"] == "bf_forever"
    assert first("while not done:\n    pass\n")["type"] == "bf_until"
    assert first("while x < 3:\n    pass\n")["type"] == "bf_while"
    assert first("while x:\n    pass\nelse:\n    pass\n")["type"] == "bf_code"


def test_elif_is_one_block_and_else_if_is_two():
    elif_block = first("if a:\n    pass\nelif b:\n    pass\nelse:\n    pass\n")
    assert elif_block["extraState"] == {"elifs": 1, "else": True}
    nested = first("if a:\n    pass\nelse:\n    if b:\n        pass\n")
    assert nested["extraState"] == {"elifs": 0, "else": True}
    assert nested["inputs"]["ELSE"]["block"]["type"] == "bf_if"


def test_a_body_of_only_pass_is_empty_and_a_pass_with_a_comment_stays():
    assert "inputs" not in first("while True:\n    pass\n")
    kept = first("while True:\n    pass  # later\n")["inputs"]["DO"]["block"]
    assert kept == {"type": "bf_code", "fields": {"TEXT": "pass  # later"}}


def test_list_statements():
    assert kinds("items.append(3)\nitems.pop(0)\nitems[0] = 1\n") == ["add_to", "remove_item", "set_item"]
    assert first("items.pop()\n")["type"] == "bf_method"


def test_a_code_block_holds_the_exact_text_without_its_indentation():
    source = "while True:\n    try:\n        x = 1\n    except ValueError:  # oops\n        pass\n"
    inner = first(source)["inputs"]["DO"]["block"]
    assert inner["fields"]["TEXT"] == "try:\n    x = 1\nexcept ValueError:  # oops\n    pass"


def test_decorated_and_nested_defs_are_python_code():
    assert first("@cache\ndef f():\n    pass\n")["fields"]["TEXT"] == "@cache\ndef f():\n    pass"
    outer = first("def f():\n    def g():\n        pass\n")
    assert outer["inputs"]["DO"]["block"]["type"] == "bf_code"
    assert first("def f(a=1):\n    pass\n")["type"] == "bf_code"


def test_semicolons_make_two_blocks():
    assert kinds("a = 1; b = 2\n") == ["set", "set"]


# -- imports, stacks, layout ---------------------------------------------------------------------------------------

def test_imports_a_block_needs_are_taken_in_and_others_kept():
    assert kinds("import random\n\nx = random.randint(1, 6)\n") == ["set"]
    assert kinds("import random\n\nx = random.choice(y)\n") == ["set"]  # a call on the module needs it too
    assert kinds("import math\n\nx = math.pi\n") == ["set"]   # an attribute of the module needs it too (BF-D-037)
    assert kinds("import os\n\nx = 1\n") == ["code", "set"]


def test_a_library_import_is_taken_in_only_when_the_generator_writes_it_back_as_it_stands():
    call = "sound.melody(\"c d e\")\n"
    assert kinds("from funground import sound\n\n" + call) == ["method"]
    source = "import random\n\nfrom funground import ml\nfrom funground import sound\n\nml.a()\nsound.b()\nx = random.randint(1, 6)\n"
    assert kinds(source) == ["method", "method", "set"]
    both = "import funground as f\nfrom funground import sound\n\nf.circle(1, 2, 3)\nsound.b()\nf.show()\n"
    assert kinds(both) == ["circle", "method"]
    # kept as written, as Python code: two names on a line, another order, a comment, a rename, a second copy,
    # a blank line missing or in the wrong place, an import the program does not use (and the lines after it)
    for source in [
        "from funground import ml, sound\n\nml.a()\nsound.b()\n",
        "from funground import sound\nfrom funground import ml\n\nml.a()\nsound.b()\n",
        "# mine\nfrom funground import sound\n\n" + call,
        "from funground import sound  # play\n\n" + call,
        "from funground import sound as s\n\ns.b()\n",
        "from funground import sound\nfrom funground import sound\n\n" + call,
        "from funground import sound\n" + call,
        "from funground import sound\n# play\n" + call,
        "import random\nfrom funground import sound\n\n" + call,
        "from funground import sound\n\nfrom funground import ml\n\nml.a()\n" + call,
        "from funground import ml\nfrom funground import sound\n\n" + call,
        "from funground import sound\n\nx = 1\n",
        "import math\n\nfrom funground import sound\n\n" + call,
    ]:
        assert "code" in kinds(source), source
    # a library name the program does not import is its own: the call is a block, its object Python code, so no import is made
    play = list(chain(first("sound = load()\nsound.play()\n")))[1]
    assert (play["type"], slot(play, "OBJ")["type"]) == ("bf_method", "bf_code_value")
    # an unused last line is left out, and so is the line above it: no blank line would follow it
    assert kinds("from funground import ml\nfrom funground import sound\n\nml.a()\nx = 1\n") == ["code", "code", "method", "set"]
    # with a blank line after it the line above stays taken in
    assert kinds("from funground import ml\n\nfrom funground import sound\n\nml.a()\nx = 1\n") == ["code", "method", "set"]


def test_each_def_is_a_stack_of_its_own_in_the_order_written():
    source = "x = 1\n\ndef f():\n    pass\n\ny = 2\nz = 3\n"
    stacks = tops(source)
    assert [[b["type"][3:] for b in chain(top)] for top in stacks] == [["set"], ["def"], ["set", "set"]]
    assert [top["y"] for top in stacks] == sorted(top["y"] for top in stacks)


def test_empty_text_is_an_empty_workspace():
    assert to_blocks("") == {}
    assert to_blocks("\n\n") == {}


# -- comments and blank lines --------------------------------------------------------------------------------------

def test_blank_lines_are_counted_on_the_next_block():
    statements = list(chain(first("a = 1\n\n\nb = 2\n")))
    assert statements[1]["extraState"] == {"blank": 2}
    assert "extraState" not in statements[0]


def test_comments_above_and_at_the_end_of_a_line():
    block = first("# one\n# two\nx = 1\n")
    assert block["icons"]["comment"]["text"] == "one\ntwo"
    block = first("x = 1  # one\n")
    assert block["icons"]["comment"]["text"] == "one" and block["extraState"] == {"trailing": True}


def test_a_comment_followed_by_a_blank_line_is_its_own_code_block():
    statements = list(chain(first("# alone\n\nx = 1\n")))
    assert (statements[0]["type"], statements[0]["fields"]) == ("bf_code", {"TEXT": "# alone"})
    assert statements[1]["extraState"] == {"blank": 1}


def test_a_block_with_an_end_of_line_comment_leaves_the_one_above_as_code():
    statements = list(chain(first("# above\nx = 1  # after\n")))
    assert statements[0]["fields"]["TEXT"] == "# above"
    assert statements[1]["icons"]["comment"]["text"] == "after"


def test_a_comment_inside_a_statement_of_several_lines_makes_it_code():
    block = first("x = [\n    1,  # one\n    2,\n]\n")
    assert block["type"] == "bf_code" and "# one" in block["fields"]["TEXT"]


def test_a_comment_on_an_else_line_makes_the_if_code():
    assert first("if a:\n    pass\nelse:  # otherwise\n    pass\n")["type"] == "bf_code"


def test_comments_at_the_end_of_a_body_stay_in_it():
    loop = first("for i in x:\n    y = i\n    # done\nz = 1\n")
    body = list(chain(loop["inputs"]["DO"]["block"]))
    assert body[-1] == {"type": "bf_code", "fields": {"TEXT": "# done"}}


def test_every_comment_has_a_place():
    source = ("# top\n\nimport random\n\n# a\nx = 1  # b\nif x:\n    # c\n    y = 2  # d\n    # e\n# f\nelse:\n"
              "    pass\n\n# g\n")
    text = repr(to_blocks(source))
    for letter in "abcdefg":
        assert f"'{letter}'" in text or f"# {letter}" in text, letter


# -- names, errors, the host's call --------------------------------------------------------------------------------

def test_names_the_editor_accepts():
    assert is_name("score") and is_name("_") and is_name("é2")
    assert not is_name("2x") and not is_name("for") and not is_name("")


def test_text_that_does_not_parse_says_which_line():
    with pytest.raises(SourceError) as error:
        to_blocks("x = 1\nif x\n")
    assert error.value.line == 2
    assert convert("print(\n")["ok"] is False


def test_convert_counts_the_python_code_blocks():
    result = convert("x = [i for i in y]\nprint(x)\n")
    assert result["ok"] and result["raw"] == 1 == count_code_blocks(result["workspace"])


def test_a_200_line_program_converts_quickly():
    programs = sorted((Path(__file__).resolve().parents[2] / "contract" / "programs").glob("*.py"))
    text = ""
    while text.count("\n") < 200:
        text += "\n".join(p.read_text(encoding="utf-8") for p in programs)
    started = time.perf_counter()
    to_blocks(text)
    elapsed = time.perf_counter() - started
    print(f"\n{text.count(chr(10))} lines in {elapsed * 1000:.1f} ms")
    assert elapsed < 1.0


# -- a sketch: the drawing kit (phase C+, BF-D-022) ----------------------------------------------------------------

SKETCH = "import funground as f\n\nx = 0\n\n\ndef draw():\n    global x\n\n    f.circle(x, 200, 40)\n    x += 1\n\n\nf.run()\n"


def test_a_sketch_has_hats_and_drawing_blocks_and_the_generator_writes_import_and_run():
    assert kinds(SKETCH) == ["set", "sketch_frame"]
    frame = tops(SKETCH)[1]
    body = list(chain(frame["inputs"]["DO"]["block"]))
    assert [b["type"] for b in body] == ["bf_circle", "bf_change"]
    assert body[0]["extraState"] == {"blank": 1}   # the blank line after `global x`


def test_the_kit_needs_import_funground_as_f():
    assert first("f.circle(1, 2, 3)\n")["type"] == "bf_method"
    assert first("import funground as f\nf.circle(1, 2, 3)\nf.show()\n")["type"] == "bf_circle"
    assert first("import funground\nfunground.circle(1, 2, 3)\n")["type"] == "bf_code"


def test_sketch_values_and_other_attributes():
    source = "import funground as f\n\nx = f.mouse_x\ny = f.key\nz = f.is_key_pressed\nf.show()\n"
    statements = list(chain(tops(source)[0]))
    assert slot(statements[0], "VALUE") == {"type": "bf_sketch_value", "fields": {"WHAT": "mouse_x"}}
    assert slot(statements[1], "VALUE") == {"type": "bf_sketch_value", "fields": {"WHAT": "key"}}   # BF-D-034
    other = slot(statements[2], "VALUE")   # not in the kit: the general attribute block
    assert other["type"] == "bf_attribute" and other["fields"] == {"NAME": "is_key_pressed"}
    assert slot(other, "OBJ") == {"type": "bf_variable", "fields": {"VAR": "f"}}


def test_a_global_line_other_than_the_generators_keeps_an_ordinary_def():
    # y is set in draw but used nowhere else: the generator would write `global x` only
    source = "import funground as f\n\nx = 0\n\n\ndef draw():\n    global x, y\n\n    x += 1\n    y = 2\n\n\nf.run()\n"
    assert "sketch_frame" not in kinds(source)
    assert kinds(source) == ["code", "set", "def", "method"]   # nothing needs funground: its import stays code


def test_an_ending_the_generator_would_not_write_stays_as_written():
    # f.run() with no draw hat: the import stays Python code at the top, the ending a block of its own
    source = "import funground as f\n\nf.circle(1, 2, 3)\nf.run()\n"
    assert kinds(source) == ["code", "circle", "method"]
    with_frames = "import funground as f\n\nf.circle(1, 2, 3)\nf.run(max_frames=5)\n"
    assert kinds(with_frames)[-1] == "method"


def test_a_comment_above_the_imports_is_a_header_and_a_blank_line_after_it_keeps_them_as_written():
    # BF-7: straight under the comment the imports are taken in (the comment is a stack of its own); a blank line in
    # between would be lost in the round trip, so they stay as written, the comment above them
    assert stack_kinds("# my sketch\nimport funground as f\n\nf.circle(1, 2, 3)\nf.show()\n") == [["code"], ["circle"]]
    source = "# my sketch\n\nimport funground as f\n\nf.circle(1, 2, 3)\nf.show()\n"
    assert kinds(source) == ["code", "code", "circle", "method"]
    assert tops(source)[0]["fields"]["TEXT"] == "# my sketch"


def stack_kinds(source):
    """The kinds of blocks in each stack."""
    return [[b["type"][3:] for b in chain(top)] for top in tops(source)]


def test_imports_after_a_header_are_taken_in_and_the_header_is_a_stack_of_its_own():
    # BF-7: a docstring and/or comment lines, then the imports on the next line
    roll = "x = random.randint(1, 6)\n"
    assert stack_kinds('"""A."""\nimport random\n\n' + roll) == [["code"], ["set"]]
    assert stack_kinds("# A.\n# B.\nimport random\n\n" + roll) == [["code"], ["set"]]
    # (a comment straight above the docstring is the docstring's own)
    assert stack_kinds('# A.\n"""B."""\n# C.\nimport random\n\n' + roll) == [["code", "code"], ["set"]]
    assert stack_kinds('"""A."""\nfrom funground import sound\n\nsound.b()\n') == [["code"], ["method"]]
    # the blank lines after the imports stay on the first block of the code, less the one the generator writes
    assert first_blank('"""A."""\nimport random\n\n\n' + roll) == 1
    assert first_blank('"""A."""\nimport random\n\n' + roll) == 0
    # the kit applies below a header, and its import is taken in
    sketch = '"""A."""\nimport funground as f\n\nf.circle(1, 2, 3)\nf.show()\n'
    assert stack_kinds(sketch) == [["code"], ["circle"]]
    # kept as written (the imports are Python code): two blank lines, none, a note on the docstring's line, two strings,
    # a string that is a call, an import no block uses
    for source in [
        '"""A."""\n\nimport random\n\n' + roll,
        '"""A."""\n\n\nimport random\n\n' + roll,
        "# A.\n\nimport random\n\n" + roll,
        '"""A."""  # note\nimport random\n\n' + roll,
        '"A" "B"\nimport random\n\n' + roll,
        '"""A."""\n"""B."""\nimport random\n\n' + roll,
        '"{}".format(1)\nimport random\n\n' + roll,
        '"""A."""\nimport random\n\nx = 1\n',
    ]:
        assert "import random" in code_texts(source), source
    # the kit's blocks apply when its import stays as written, too
    kit = '"""A."""\nimport funground as f\n\nf.circle(1, 2, 3)\n'
    assert "circle" in [kind for stack in stack_kinds(kit) for kind in stack]
    # with no header the program is one stack, as before; a lone comment before a def would look like a header to the
    # generator, so the imports are kept
    assert stack_kinds("import random\n\n# Roll.\n" + roll) == [["set"]]
    assert "import random" in code_texts("import random\n\n# Roll.\n\ndef f():\n    return random.random()\n")


def code_texts(source):
    return [b["fields"]["TEXT"] for top in tops(source) for b in chain(top) if b["type"] == "bf_code"]


def first_blank(source):
    """The blank lines on the first block of the code, under a header."""
    return tops(source)[1].get("extraState", {}).get("blank", 0)


# -- the drawing kit, part 2 (BF-D-033) ------------------------------------------------------------------------------

KIT = "import funground as f\n\n"


def test_five_more_drawing_blocks():
    source = KIT + "f.no_stroke()\nf.no_fill()\nf.stroke_width(3)\nf.text_size(24)\nf.text_align(\"right\")\nf.show()\n"
    assert kinds(source) == ["no_outline", "no_fill", "outline_width", "text_size", "text_align"]
    blocks = list(chain(tops(source)[0]))
    assert slot(blocks[2], "N") == {"type": "bf_number", "fields": {"NUM": "3"}}
    assert blocks[4]["fields"] == {"ALIGN": "right"}


def test_a_call_with_other_arguments_stays_a_call_block():
    for call in ["f.text_align(\"centre\")",   # not one of the three words
                 "f.text_align(where)", "f.text_align(\"left\", vertical=\"top\")", "f.text_align(\"left\", \"top\", 1)",
                 "f.no_stroke(1)", "f.stroke_width(1, 2)"]:
        assert first(KIT + call + "\n")["type"] == "bf_code"   # the import is kept: no block needs it
        assert kinds(KIT + call + "\n") == ["code", "method"], call


# -- the events kit (BF-D-034) ---------------------------------------------------------------------------------------

EVENTS = (KIT + "score = 0\n\n\ndef key_pressed():\n    global score\n\n    score += 1\n\n\n"
          "def mouse_pressed():\n    f.circle(f.mouse_x, f.mouse_y, 20)\n\n\nf.run()\n")


def test_event_hats_are_stacks_of_their_own_and_a_program_with_one_ends_with_run():
    assert kinds(EVENTS) == ["set", "key_pressed", "mouse_pressed"]
    assert [len(list(chain(top))) for top in tops(EVENTS)] == [1, 1, 1]


def test_an_event_hat_keeps_the_generators_global_rule():
    # `global score, other`: the generator would write `global score` only, so the def stays an ordinary def
    source = EVENTS.replace("global score", "global score, other")
    assert kinds(source) == ["set", "def", "mouse_pressed"]
    # with arguments it is not an event hat
    assert "key_pressed" not in kinds(KIT + "def key_pressed(key):\n    pass\n\n\nf.run()\n")


def last(source):
    """The last block of the first stack (the imports kept as code come before it)."""
    return list(chain(tops(source)[0]))[-1]


# -- the sound, camera and ml kits (BF-D-035, BF-D-036) ----------------------------------------------------------------

def test_library_calls_with_exactly_the_blocks_arguments_are_blocks_when_the_program_imports_the_library():
    source = ("from funground import camera\nfrom funground import ml\nfrom funground import sound\n\n\n"
              "cam = camera.open()\nbody = ml.pose(cam)\nhand = ml.hand(cam)\nguess = ml.guess(cam)\nwords = ml.words(mic)\n"
              "heard = ml.sound(mic)\nml.teach(\"fist\", cam)\nsong = sound.melody(\"C D E\")\n"
              "a = sound.note(\"C4\", 1)\nb = sound.tone(440, 1)\nmic = sound.microphone()\n")
    top = tops(source)[0]
    assert [b["type"][3:] for b in chain(top)] == ["set"] * 6 + ["ml_teach"] + ["set"] * 4
    values = [slot(b, "VALUE")["type"][3:] for b in chain(top) if b["type"] == "bf_set"]
    assert values == ["camera_open", "ml_pose", "ml_hand", "ml_guess", "ml_words", "ml_sound", "sound_melody",
                      "sound_note", "sound_tone", "sound_microphone"]
    body = slot(list(chain(top))[1], "VALUE")
    assert slot(body, "SRC") == {"type": "bf_variable", "fields": {"VAR": "cam"}}


def test_library_calls_need_the_import_and_the_exact_arguments():
    # no import: the name is the program's own
    assert slot(first("body = ml.pose(cam)\n"), "VALUE")["type"] == "bf_method_value"
    assert slot(first("song = sound.melody(\"c\")\n"), "VALUE")["type"] == "bf_method_value"
    imported = "from funground import ml\nfrom funground import sound\n\n"
    for text in ["ml.pose(cam, 2)", "ml.pose()", "ml.pose(cam, count=2)", "ml.guess(cam, k=3)", "ml.pose(*cams)",
                 "sound.melody(\"c\", tempo=90)", "sound.tone(440)", "sound.note(\"C\", 1, wave=\"saw\")",
                 "sound.microphone(\"usb\")"]:
        value = slot(last(imported + "x = " + text + "\n"), "VALUE")
        assert value["type"] in ("bf_method_value", "bf_code_value"), text
    # a value block is not a statement, and a statement block is not a value
    assert last(imported + "sound.melody(\"c\")\n")["type"] == "bf_method"
    assert slot(last(imported + "x = ml.teach(\"a\", cam)\n"), "VALUE")["type"] == "bf_method_value"
    assert last(imported + "ml.teach(\"a\", cam)\n")["type"] == "bf_ml_teach"


def test_methods_are_never_kit_blocks():
    imported = "from funground import sound\n\n"
    assert slot(last(imported + "x = song.melody(\"c\")\n"), "VALUE")["type"] == "bf_method_value"
    assert last(imported + "tune.play()\n")["type"] == "bf_method"


# -- an attribute as a block (BF-D-037) -----------------------------------------------------------------------------

def test_an_attribute_read_is_a_value_block_and_chains_nest():
    value = slot(first("x = body.nose.x\n"), "VALUE")
    assert value["type"] == "bf_attribute" and value["fields"] == {"NAME": "x"}
    inner = slot(value, "OBJ")
    assert inner["type"] == "bf_attribute" and inner["fields"] == {"NAME": "nose"}
    assert slot(inner, "OBJ") == {"type": "bf_variable", "fields": {"VAR": "body"}}


def test_an_attribute_is_the_object_of_a_call_and_a_call_the_object_of_an_attribute():
    call = first("snap.size.count(1)\n")
    assert call["type"] == "bf_method" and slot(call, "OBJ")["type"] == "bf_attribute"
    value = slot(first("w = cam.picture().width\n"), "VALUE")
    assert value["type"] == "bf_attribute"
    assert slot(value, "OBJ")["type"] == "bf_method_value"


def test_setting_an_attribute_stays_python_code():
    assert kinds("body.score = 1\nbody.score += 1\ndel body.score\n") == ["code", "code", "code"]
    assert kinds("body.points[0] = 1\n") == ["set_item"]   # the list is an attribute read
    assert slot(first("body.points[0] = 1\n"), "LIST")["type"] == "bf_attribute"


def test_an_attribute_of_a_module_needs_its_import_and_a_library_name_with_no_import_is_code():
    assert kinds("import time\n\nx = time.time\n") == ["set"]
    assert kinds("import os\n\nx = os.path\n") == ["code", "set"]
    assert slot(slot(first("x = sound.something\n"), "VALUE"), "OBJ")["type"] == "bf_code_value"   # no import, no line
    assert kinds("from funground import sound\n\nx = sound.something\n") == ["set"]


# -- one block, more than one Python form (BF-17) ------------------------------------------------------------------

def drawing(call):
    """The first statement of a sketch that makes this one call (without its place on the page)."""
    block = first(f"import funground as f\n\n{call}\nf.show()\n")
    return {key: value for key, value in block.items() if key not in ("x", "y")}


def form_of(block):
    return block.get("extraState", {}).get("form")


@pytest.mark.parametrize("call, kind, form, slots", [
    ("f.fill(\"red\")", "fill", None, ["COLOR"]),
    ("f.fill(1, 2, 3)", "fill", "rgb", ["R", "G", "B"]),
    ("f.fill(1, 2, 3, 4)", "fill", "rgba", ["R", "G", "B", "A"]),
    ("f.background(1, 2, 3)", "background", "rgb", ["R", "G", "B"]),
    ("f.background(1, 2, 3, 4)", "background", "rgba", ["R", "G", "B", "A"]),
    ("f.stroke(1, 2, 3)", "outline", "rgb", ["R", "G", "B"]),
    ("f.stroke(1, 2, 3, 4)", "outline", "rgba", ["R", "G", "B", "A"]),
    ("f.rect(1, 2, 3, 4)", "rectangle", None, ["X", "Y", "W", "H"]),
    ("f.rect(1, 2, 3, 4, 5)", "rectangle", "corners", ["X", "Y", "W", "H", "R"]),
])
def test_a_shape_with_forms_opens_as_the_named_block_in_its_form(call, kind, form, slots):
    block = drawing(call)
    assert block["type"] == "bf_" + kind
    assert form_of(block) == form
    assert list(block["inputs"]) == slots
    assert "extraState" not in block or set(block["extraState"]) == {"form"}   # the first form saves exactly what it did


@pytest.mark.parametrize("call, kind, form, slots", [
    ("f.ellipse(1, 2, 3, 4)", "ellipse", None, ["X", "Y", "W", "H"]),
    ("f.point(1, 2)", "dot", None, ["X", "Y"]),
    ("f.image(pic, 1, 2)", "draw_picture", None, ["PICTURE", "X", "Y"]),
    ("f.image(pic, 1, 2, 3, 4)", "draw_picture", "size", ["PICTURE", "X", "Y", "W", "H"]),
    ("f.translate(1, 2)", "move_origin", None, ["X", "Y"]),
    ("f.rotate(45)", "turn", None, ["DEGREES"]),
    ("f.push()", "remember_style", None, []),
    ("f.pop()", "back_to_style", None, []),
    ("f.opacity(128)", "opacity", None, ["N"]),
])
def test_the_eight_drawing_blocks_of_bf_18(call, kind, form, slots):
    block = drawing(call)
    assert block["type"] == "bf_" + kind
    assert form_of(block) == form
    assert list(block.get("inputs", {})) == slots


@pytest.mark.parametrize("call", [
    "f.image(pic, 1, 2, 3, 4, 5, 6, 7, 8, 9)", "f.image(pic, 1)", "f.image(pic, 1, 2, 3)", "f.point(1, 2, 3)", "f.point(1)",
    "f.rotate()", "f.rotate(1, 2)", "f.push(1)", "f.pop(1)", "f.translate(1)", "f.opacity()", "f.ellipse(1, 2, 3)",
    "f.opacity(amount=5)", "f.image(pic, 1, 2, w=3, h=4)",
])
def test_the_calls_the_eight_blocks_do_not_fit_stay_call_blocks(call):
    assert drawing(call)["type"] in ("bf_method", "bf_code")


def test_text_align_with_two_words_is_its_second_form():
    one = drawing("f.text_align(\"right\")")
    assert one == {"type": "bf_text_align", "fields": {"ALIGN": "right"}}
    two = drawing("f.text_align(\"left\", \"baseline\")")
    assert two == {"type": "bf_text_align", "extraState": {"form": "vertical"}, "fields": {"ALIGN": "left", "VALIGN": "baseline"}}


def test_canvas_size_keeps_its_keywords_in_the_order_written():
    assert "extraState" not in drawing("f.size(400, 300)")
    block = drawing("f.size(400, 300, fps=30, title=\"Dots\")")
    assert block["type"] == "bf_canvas_size"
    assert block["extraState"] == {"options": ["fps", "title"]}
    assert list(block["inputs"]) == ["W", "H", "FPS", "TITLE"]
    assert slot(block, "TITLE") == {"type": "bf_text", "fields": {"TEXT": "Dots"}}
    assert drawing("f.size(1, 2, margin=3, title=\"A\", fps=4)")["extraState"] == {"options": ["margin", "title", "fps"]}


@pytest.mark.parametrize("call", [
    "f.rect(1, 2, 3, 4, 5, 6, 7, 8)", "f.rect(1, 2, 3)", "f.rect(1, 2, 3, 4, radius=5)",
    "f.fill(1, 2)", "f.fill(1, 2, 3, 4, 5)", "f.fill(r=1, g=2, b=3)", "f.fill(*rgb)", "f.stroke(1, 2)",
    "f.size(400)", "f.size(400, 300, landscape=True)", "f.size(400, 300, fps=30, landscape=True)", "f.size(*xy, fps=30)",
    "f.size(400, 300, **options)", "f.size(400, h=300, fps=30)", "f.size(400, 300, 30)", "f.size(400, 300, fps=30, fps=60)",
    "f.text_align(\"left\", \"top\", \"x\")", "f.text_align(\"justify\")", "f.text_align(\"left\", \"middle\")",
    "f.text_align(\"left\", vertical=\"top\")", "f.text_align(where, \"top\")", "f.text_align(\"left\", where)",
])
def test_the_shapes_left_out_stay_call_blocks(call):
    # `fps=30, fps=60` is not Python (a repeated keyword): the whole statement is Python code, which is still no named block
    assert drawing(call)["type"] in ("bf_method", "bf_code")


def test_a_call_block_keeps_working_beside_the_new_forms():
    kinds_ = kinds("import funground as f\n\nf.fill(1, 2)\nf.fill(1, 2, 3)\nf.size(1, 2, landscape=True)\nf.size(1, 2, fps=3)\nf.show()\n")
    assert kinds_[:4] == ["method", "fill", "method", "canvas_size"]


def test_the_drawing_shapes_are_the_ones_of_the_blocks_table():
    """editor/blocks/table.js is the one table of blocks. The converter keeps a copy of its shapes (_DRAWING, _TEXT_ALIGN, _TEXT_VALIGN,
    _SIZE_OPTIONS); this reads the table, with node, and says where they differ."""
    import json
    import re
    import shutil
    import subprocess

    import importlib

    converter = importlib.import_module("blockly_fun.to_blocks")

    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not on the PATH")
    root = Path(__file__).resolve().parents[2]
    script = "import { BLOCKS } from './editor/blocks/table.js'; console.log(JSON.stringify(BLOCKS));"
    run = subprocess.run([node, "--input-type=module", "-e", script], cwd=root, capture_output=True, text=True, check=True)
    rows = {row["type"]: row for row in json.loads(run.stdout)}

    expected = {}
    for row in rows.values():
        if not row.get("call", "").startswith("f.") or row["kind"] != "statement" or row.get("body"):   # a C (keep_style) is not in _DRAWING
            continue
        shapes = [(None, row["python"])] + [(form["id"], form["python"]) for form in row.get("forms", [])]
        for form, python in shapes:
            match = re.fullmatch(r"f\.(\w+)\((.*)\)", python)
            slots = tuple(re.findall(r"\{(\w+)\}", match.group(2)))
            if row["type"] == "text_align":
                continue                                    # dropdowns, not slots: checked below
            expected[match.group(1), len(slots)] = (row["type"], form, slots)
    assert converter._DRAWING == expected

    align = rows["text_align"]["fields"]
    assert converter._TEXT_ALIGN == tuple(o["value"] for o in align["ALIGN"]["options"])
    assert converter._TEXT_VALIGN == tuple(o["value"] for o in align["VALIGN"]["options"])
    assert [form["id"] for form in rows["text_align"]["forms"]] == ["vertical"]
    assert converter._SIZE_OPTIONS == {o["kw"]: o["slot"] for o in rows["canvas_size"]["options"]}


# -- push and pop as one block (keep_style) ---------------------------------------------------------------------------

def sketch_kinds(body):
    """The block types of a sketch's top stack, one chain, each with its body's types under it (a flat description)."""
    def walk(block):
        out = [block["type"][3:]]
        for name, value in block.get("inputs", {}).items():
            if name == "DO":
                out.append([t for b in chain(value["block"]) for t in walk(b)])
        return out
    return [t for b in chain(first(f"import funground as f\n\n{body}\nf.show()\n")) for t in walk(b)]


def test_a_push_and_its_pop_in_one_list_are_one_keep_style_with_the_body_between():
    block = first("import funground as f\n\nf.push()\nf.translate(1, 2)\nf.rotate(3)\nf.pop()\nf.circle(1, 2, 3)\nf.show()\n")
    assert block["type"] == "bf_keep_style"
    assert [b["type"] for b in chain(block["inputs"]["DO"]["block"])] == ["bf_move_origin", "bf_turn"]
    assert [b["type"] for b in chain(block)] == ["bf_keep_style", "bf_circle"]


def test_pairs_nest_and_an_empty_pair_has_no_body():
    block = first("import funground as f\n\nf.push()\nf.push()\nf.pop()\nf.rotate(1)\nf.pop()\nf.show()\n")
    assert block["type"] == "bf_keep_style"
    inner, turn = chain(block["inputs"]["DO"]["block"])
    assert (inner["type"], turn["type"]) == ("bf_keep_style", "bf_turn")
    assert "inputs" not in inner


def test_the_comments_and_blank_lines_of_a_pair_go_where_any_statement_and_body_have_them():
    block = first("import funground as f\n\nf.push()  # kept\n\nf.rotate(1)\n# end of the body\nf.pop()\nf.show()\n")
    assert block["type"] == "bf_keep_style"
    assert block["icons"]["comment"]["text"] == "kept"
    assert block["extraState"] == {"trailing": True}
    turn, tail = chain(block["inputs"]["DO"]["block"])
    assert turn["extraState"] == {"blank": 1}
    assert (tail["type"], tail["fields"]["TEXT"]) == ("bf_code", "# end of the body")


def test_a_comment_on_the_pop_line_becomes_the_last_line_of_the_body():
    source = "import funground as f\n\nf.push()\nf.rotate(1)\nf.pop()  # back\nf.show()\n"
    block = next(top for top in tops(source) if top["type"] == "bf_keep_style")
    turn, comment = chain(block["inputs"]["DO"]["block"])
    assert (turn["type"], comment["type"], comment["fields"]["TEXT"]) == ("bf_turn", "bf_code", "# back")


@pytest.mark.parametrize("body", [
    "f.push()\nf.rotate(1)\n\nf.pop()",                # a blank line above the pop
    "f.push()\n\nf.pop()",                             # ... in an empty pair
    "f.push()\nf.rotate(1)\n    # off\nf.pop()",       # a comment above the pop at another indent
    "f.push(); f.rotate(1)\nf.pop()",                  # the push shares its line
    "f.push()\nf.rotate(1); f.pop()",                  # the pop shares its line
    "f.push()\nf.rotate(1)",                           # no pop
    "f.rotate(1)\nf.pop()",                            # no push
])
def test_a_pair_that_would_not_come_back_exactly_stays_two_blocks(body):
    kinds_made = sketch_kinds(body)
    assert "keep_style" not in kinds_made


def test_a_push_and_a_pop_in_other_lists_are_not_paired():
    source = "import funground as f\n\ndef a():\n    f.push()\n\n\ndef b():\n    f.pop()\n"
    assert "bf_keep_style" not in str(to_blocks(source))
    assert "bf_remember_style" in str(to_blocks(source)) and "bf_back_to_style" in str(to_blocks(source))


def test_a_pair_inside_a_body_is_a_keep_style_of_that_body():
    block = first("import funground as f\n\nfor _ in range(3):\n    f.push()\n    f.rotate(1)\n    f.pop()\nf.show()\n")
    assert block["type"] == "bf_repeat"
    assert block["inputs"]["DO"]["block"]["type"] == "bf_keep_style"


def test_a_pass_between_a_pair_stays_python_code():
    block = first("import funground as f\n\nf.push()\npass\nf.pop()\nf.show()\n")
    assert block["type"] == "bf_keep_style"
    assert block["inputs"]["DO"]["block"]["fields"]["TEXT"] == "pass"

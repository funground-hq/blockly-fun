"""Writes programs.json: for each program in contract/programs and sources/, the workspace blockly-fun's converter makes and the
statement events the next-block builder reads from it. tests/phone_guess.test.js checks the page's context against these.

    C:/Projects/playground/.venv/Scripts/python.exe tests/fixtures/next_blocks/regenerate.py
"""

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(ROOT / "python"))

from blockly_fun import to_blocks  # noqa: E402
from blockly_fun.next_blocks import statement_events  # noqa: E402

out = {}
for file in sorted((ROOT / "contract" / "programs").glob("*.py")) + sorted((HERE / "sources").glob("*.py")):
    workspace = to_blocks(file.read_text(encoding="utf-8"))
    out[file.stem] = {"workspace": workspace, "events": statement_events(workspace)}
(HERE / "programs.json").write_text(json.dumps(out, indent=None, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")
print(len(out), "programs")

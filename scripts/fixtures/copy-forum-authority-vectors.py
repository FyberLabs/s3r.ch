"""Copy the pinned forum group-admission cases without importing its runtime.
Usage: python3 scripts/fixtures/copy-forum-authority-vectors.py /path/to/SociACL
"""
import json
import subprocess
import sys
from pathlib import Path

PIN = "4f976e39ec42878050f28bcf33ce9d672521ba04"
SOURCE = "vectors/mesh/v2/group.json"
source = json.loads(subprocess.check_output(["git", "-C", sys.argv[1], "show", f"{PIN}:{SOURCE}"]))  # NOSONAR: fixed git argv without a shell; the repo path is the operator's own checkout
output = {"source": f"FyberLabs/SociACL {PIN} {SOURCE}", "context": source["context"],
          "cases": [row for row in source["accept"] if row["name"].startswith("forum-")]}
Path("lib/identity/vectors/forum-authority.json").write_text(json.dumps(output, indent=2) + "\n")

"""ETag-conditional Azure Blob journal, scoped to the dedicated canary container."""

import json
import tempfile
from pathlib import Path


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


class Journal:
    def __init__(self, account, container, run):
        require(container == "production-canary", "undeclared-journal-container")
        self.args = [
            "--account-name",
            account,
            "--container-name",
            container,
            "--name",
            "s3rch.json",
            "--auth-mode",
            "login",
        ]
        self.run, self.etag = run, None

    def read(self):
        exists = json.loads(
            self.run("az", "storage", "blob", "exists", *self.args, "-o", "json")
        )
        if exists["exists"] is False:
            return None
        metadata = json.loads(
            self.run("az", "storage", "blob", "show", *self.args, "-o", "json")
        )
        self.etag = metadata["properties"]["etag"]
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "state.json"
            self.run(
                "az",
                "storage",
                "blob",
                "download",
                *self.args,
                "--file",
                str(path),
                "--if-match",
                self.etag,
                "--no-progress",
                "-o",
                "none"
            )
            require(path.stat().st_size < 65536, "oversized-journal")
            state = json.loads(path.read_text())
        require(state["schema_version"] == 1, "unknown-journal-schema")
        return state

    def write(self, state):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "state.json"
            path.write_text(json.dumps(state))
            path.chmod(0o600)
            condition = (
                ["--if-match", self.etag] if self.etag else ["--if-none-match", "*"]
            )
            result = json.loads(
                self.run(
                    "az",
                    "storage",
                    "blob",
                    "upload",
                    *self.args,
                    "--file",
                    str(path),
                    "--overwrite",
                    "true",
                    *condition,
                    "--no-progress",
                    "-o",
                    "json"
                )
            )
            self.etag = result["etag"]

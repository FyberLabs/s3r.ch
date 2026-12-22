import json
import unittest
from pathlib import Path
from journal import Journal


class Tests(unittest.TestCase):
    def test_create_is_conditional_and_followup_uses_returned_etag(self):
        calls = []

        def run(*args):
            calls.append(args)
            if "exists" in args:
                return '{"exists":false}'
            if "upload" in args:
                data = json.loads(Path(args[args.index("--file") + 1]).read_text())
                self.assertEqual(data, {"schema_version": 1, "phase": "canary-intent"})
                return '{"etag":"accepted"}'
            raise AssertionError(args)

        j = Journal("account", "production-canary", run)
        self.assertIsNone(j.read())
        j.write({"schema_version": 1, "phase": "canary-intent"})
        j.write({"schema_version": 1, "phase": "canary-intent"})
        self.assertIn("--if-none-match", calls[1])
        self.assertIn("*", calls[1])
        self.assertIn("--if-match", calls[2])
        self.assertIn("accepted", calls[2])

    def test_download_uses_metadata_etag_and_preserves_it_for_write(self):
        calls = []

        def run(*args):
            calls.append(args)
            if "exists" in args:
                return '{"exists":true}'
            if "show" in args:
                return '{"properties":{"etag":"original"}}'
            if "download" in args:
                self.assertIn("original", args)
                Path(args[args.index("--file") + 1]).write_text(
                    '{"schema_version":1,"phase":"swap-intent"}'
                )
                return ""
            if "upload" in args:
                self.assertIn("original", args)
                return '{"etag":"next"}'

        j = Journal("account", "production-canary", run)
        state = j.read()
        self.assertEqual(state["phase"], "swap-intent")
        j.write(state)


if __name__ == "__main__":
    unittest.main()

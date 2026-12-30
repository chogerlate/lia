import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from lia import artifacts, sources


class Artifacts(unittest.TestCase):
    def test_repository_links(self):
        base = "https://github.com/team/app/blob/"
        body = " ".join(
            [
                base + "main/test%20case.PNG?raw=true",
                base + "main/test%20case.PNG",
                base + "main/%2e%2e/secret.png",
                base + "main/file.exe",
                base + "main/%00.pdf",
                base + "evidence/run/clip.mp4",
                "https://github.com/other/app/raw/main/a.md",
                "https://github.com/team/app/raw/main/proof.pdf",
            ]
        )
        files = sources.repo_files("team/app", body)
        self.assertEqual(
            files, ["main/test case.PNG", "evidence/run/clip.mp4", "main/proof.pdf"]
        )
        rows = [
            {"profile": x, "repo": "team/app", "artifact_paths": files}
            for x in ["a", "b"]
        ]
        self.assertEqual(len(artifacts.index(rows)), 6)
        self.assertNotIn("artifact_paths", rows[0])
        self.assertEqual(rows[0]["artifacts"][0]["name"], "test case.PNG")

    def test_ranges(self):
        self.assertEqual(artifacts.byte_range(None, 10), (0, 9))
        self.assertEqual(artifacts.byte_range("bytes=3-20", 10), (3, 9))
        self.assertEqual(artifacts.byte_range("bytes=5-", 10), (5, 9))
        self.assertEqual(artifacts.byte_range("bytes=-4", 10), (6, 9))
        for invalid in [
            "bytes=-",
            "bytes=10-",
            "bytes=3-2",
            "bytes=0-1,4-6",
            "bytes=-0",
        ]:
            with self.assertRaises(ValueError):
                artifacts.byte_range(invalid, 10)

    def test_incomplete_and_oversize_files(self):
        with (
            tempfile.TemporaryDirectory() as d,
            patch.object(artifacts, "ROOT", Path(d)),
            patch.object(artifacts, "MAX_SIZE", 3),
        ):
            for data, size in [(b"ab", 3), (b"", None), (b"abcd", 4), (b"abcd", None)]:
                with self.assertRaises(ValueError):
                    artifacts.store(BytesIO(data), size, "file")
                self.assertFalse((Path(d) / "file").exists())
            self.assertEqual(
                artifacts.store(BytesIO(b"abc"), None, "file").read_bytes(), b"abc"
            )
